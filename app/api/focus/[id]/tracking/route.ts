import { after } from "next/server";
import { requireViewer } from "@/lib/auth";
import { getThread, insertMessage, recentMessages, updateThread } from "@/lib/focus";
import { dataStage } from "@/lib/stage";
import { getTrackingTable, markTrackingSeen } from "@/lib/tracking-store";
import { errorJson, isUuid, json } from "@/lib/validate";
import { notifyCodingManager, webhookLinked } from "@/lib/webhook";
import type { ChatMessage, FocusThread } from "@/lib/types";
import type { DataStage } from "@/lib/stage";

const CREATE_TRACKING_MESSAGE = "Create tracking table";

function scheduleWebhook(input: {
  stage: DataStage;
  thread: FocusThread;
  message: ChatMessage;
}) {
  after(async () => {
    try {
      const recent = await recentMessages(input.stage, input.thread.id, 12);
      await notifyCodingManager({
        thread: input.thread,
        message: input.message,
        recentMessages: recent,
        replyTo: null,
      });
    } catch {
      // The message is already stored; webhook delivery is best-effort after the response.
    }
  });
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const identity = await requireViewer(request);
  if (identity instanceof Response) return identity;
  const stage = dataStage(identity.stage);
  const { id } = await params;
  if (!isUuid(id)) return errorJson("Focus column not found", 404);
  try {
    const thread = await getThread(stage, id);
    if (!thread) return errorJson("Focus column not found", 404);
    const table = await getTrackingTable(stage, id);
    return json({ table });
  } catch {
    return errorJson("Could not load the tracking table", 502);
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const identity = await requireViewer(request);
  if (identity instanceof Response) return identity;
  const stage = dataStage(identity.stage);
  const { id } = await params;
  if (!isUuid(id)) return errorJson("Focus column not found", 404);

  let body: Record<string, unknown> = {};
  try {
    const text = await request.text();
    if (text.trim()) body = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return errorJson("Expected JSON body", 400);
  }

  try {
    const thread = await getThread(stage, id);
    if (!thread) return errorJson("Focus column not found", 404);
    if (thread.archived) return errorJson("Restore this Focus column before sending", 409);

    if (body.seen === true) {
      const table = await markTrackingSeen(stage, id);
      if (!table) return errorJson("Tracking table not found", 404);
      return json({ table });
    }

    const existing = await getTrackingTable(stage, id);
    if (existing) return json({ table: existing });

    const message = await insertMessage(stage, {
      focusId: id,
      sender: "user",
      content: CREATE_TRACKING_MESSAGE,
    });
    const updated = await updateThread(stage, id, { hasUnreadPulse: false });
    const nextThread = updated ?? thread;
    scheduleWebhook({ stage, thread: nextThread, message });
    return json(
      {
        message,
        thread: nextThread,
        pending: true,
        webhook: webhookLinked() ? { ok: true, queued: true } : { ok: false, error: "Webhook is not linked" },
      },
      201,
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not update the tracking table";
    return errorJson(message, message === "Focus store is read-only" ? 503 : 502);
  }
}
