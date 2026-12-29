import { requireViewer } from "@/lib/auth";
import { handleDeleteFocus } from "@/lib/delete-focus";
import { countMessages, getThread, listMessages, updateThread, usingSampleStore } from "@/lib/focus";
import { dataStage } from "@/lib/stage";
import { webhookLinked } from "@/lib/webhook";
import { clipText, errorJson, isUuid, json, safeHttpUrl } from "@/lib/validate";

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
    const [messages, messageCount] = await Promise.all([
      listMessages(stage, id),
      countMessages(stage, id),
    ]);
    return json({
      thread,
      messages,
      messageCount,
      webhookLinked: webhookLinked(),
      sampleData: usingSampleStore(stage),
    });
  } catch {
    return errorJson("Could not load this Focus column", 502);
  }
}

export async function PATCH(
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

  const title = body.title === undefined ? undefined : clipText(body.title, 80);
  const branch = body.branch === undefined ? undefined : clipText(body.branch, 80);
  if (title !== undefined && !title) return errorJson("Title cannot be empty", 400);
  if (branch !== undefined && !branch) return errorJson("Branch cannot be empty", 400);

  const archived = typeof body.archived === "boolean" ? body.archived : undefined;
  const previewUrl =
    body.previewUrl === undefined
      ? undefined
      : body.previewUrl === null
        ? null
        : safeHttpUrl(body.previewUrl);

  try {
    const thread = await getThread(stage, id);
    if (!thread) return errorJson("Focus column not found", 404);
    const updated = await updateThread(stage, id, {
      title,
      branch,
      archived,
      previewUrl,
    });
    return json({ thread: updated });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not update this Focus column";
    return errorJson(message, message === "Focus store is read-only" ? 503 : 502);
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  return handleDeleteFocus(request, id);
}
