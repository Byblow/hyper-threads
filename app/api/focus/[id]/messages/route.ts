import { after } from "next/server";
import { requireViewer } from "@/lib/auth";
import {
  findMessageByClientId,
  findRecentDuplicateUserMessage,
  getThread,
  insertMessage,
  listMessages,
  recentMessages,
  updateThread,
} from "@/lib/focus";
import { formatReplyContent, replyTargetFromMessage } from "@/lib/reply";
import { dataStage } from "@/lib/stage";
import { isDemoMode } from "@/lib/supabase";
import { clipText, errorJson, isUuid, json, parseImages } from "@/lib/validate";
import { notifyCodingManager, webhookLinked } from "@/lib/webhook";
import type { ChatMessage, FocusThread } from "@/lib/types";
import type { ReplyTarget } from "@/lib/reply";
import type { DataStage } from "@/lib/stage";

function scheduleWebhook(input: {
  stage: DataStage;
  thread: FocusThread;
  message: ChatMessage;
  replyTo: ReplyTarget | null;
}) {
  after(async () => {
    try {
      const recent = await recentMessages(input.stage, input.thread.id, 12);
      await notifyCodingManager({
        thread: input.thread,
        message: input.message,
        recentMessages: recent,
        replyTo: input.replyTo,
      });
    } catch {
      // The message is already stored; webhook delivery is best-effort after the response.
    }
  });
}


function scheduleDemoReply(stage: DataStage, thread: FocusThread, userContent: string) {
  const lower = userContent.toLowerCase();
  let replyText = "";
  if (lower.includes("pro") || lower.includes("29") || lower.includes("flat") || lower.includes("stripe") || lower.includes("tier")) {
    replyText = [
      "Locked in **Pro ($29/mo + $290/yr annual toggle)** and updated `feat/stripe-billing` (`c83f19a`).",
      "",
      "- Checkout session + Customer Portal wired to the Pro price IDs",
      "- Idempotency test suite: **14 / 14 passing** (duplicate webhook replay verified safe)",
      "- Preview is live whenever you want to run a test card.",
    ].join("\n");
  } else {
    replyText = [
      `Got it — applied that update on **${thread.title}** (\`c83f19a\`).`,
      "",
      "- Typecheck, lint, and production build all green",
      "- Ready for your quick review while your other Focus threads stay untouched.",
    ].join("\n");
  }

  setTimeout(() => {
    void (async () => {
      try {
        await insertMessage(stage, {
          focusId: thread.id,
          sender: "bot",
          content: replyText,
          images: [],
          commitSha: "c83f19a",
          previewUrl: thread.previewUrl ?? "https://preview.example.com/billing",
          quickReplies: [
            { label: "Looks good", value: "Looks good", style: "primary" },
            { label: "Need a tweak", value: "Need a tweak", style: "default" },
          ],
        });
        await updateThread(stage, thread.id, {
          status: "ready",
          hasUnreadPulse: true,
          commitSha: "c83f19a",
        });
      } catch {
        // Ignore demo simulation errors
      }
    })();
  }, 1500);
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

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return errorJson("Expected JSON body", 400);
  }

  const content = clipText(body.content, 20_000);
  const images = parseImages(body.images);
  const replyToId = typeof body.replyToId === "string" ? body.replyToId.trim() : "";
  const clientMessageId =
    typeof body.clientMessageId === "string" && isUuid(body.clientMessageId.trim())
      ? body.clientMessageId.trim()
      : "";
  if (!content && images.length === 0) return errorJson("Write a message or attach an image or video", 400);
  if (replyToId && !isUuid(replyToId)) return errorJson("Reply target not found", 404);

  try {
    const thread = await getThread(stage, id);
    if (!thread) return errorJson("Focus column not found", 404);
    if (thread.archived) return errorJson("Restore this Focus column before sending", 409);

    if (clientMessageId) {
      const existing = await findMessageByClientId(stage, clientMessageId);
      if (existing) {
        return json({ message: existing, thread, duplicate: true }, 200);
      }
    }

    let storedContent = content;
    let replyTo = null;
    if (replyToId) {
      const existing = await listMessages(stage, id);
      const target = existing.find((item) => item.id === replyToId);
      if (!target) return errorJson("Reply target not found", 404);
      replyTo = replyTargetFromMessage(target);
      storedContent = formatReplyContent(target, content);
    }

    const duplicate = await findRecentDuplicateUserMessage(stage, id, storedContent, images);
    if (duplicate) {
      return json({ message: duplicate, thread, duplicate: true }, 200);
    }

    let message: ChatMessage;
    try {
      message = await insertMessage(stage, {
        focusId: id,
        sender: "user",
        content: storedContent,
        images,
        clientMessageId: clientMessageId || null,
      });
    } catch (error) {
      if (clientMessageId) {
        const existing = await findMessageByClientId(stage, clientMessageId);
        if (existing) return json({ message: existing, thread, duplicate: true }, 200);
      }
      throw error;
    }

    const updated = await updateThread(stage, id, {
      status: "working",
      hasUnreadPulse: false,
    });
    const nextThread = updated ?? thread;
    if (isDemoMode()) {
      scheduleDemoReply(stage, nextThread, storedContent);
    } else {
      scheduleWebhook({
        stage,
        thread: nextThread,
        message,
        replyTo,
      });
    }

    return json(
      {
        message,
        thread: nextThread,
        webhook: webhookLinked() ? { ok: true, queued: true } : { ok: false, error: "Webhook is not linked" },
      },
      201,
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not send";
    return errorJson(message, message === "Focus store is read-only" ? 503 : 502);
  }
}
