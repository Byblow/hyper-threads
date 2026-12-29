import { requireViewer } from "./auth";
import { countMessages, deleteFocusRows, getThread } from "./focus";
import { dataStage } from "./stage";
import { deleteFocusAttachments } from "./storage";
import { errorJson, isUuid, json } from "./validate";

export async function handleDeleteFocus(request: Request, id: string): Promise<Response> {
  const identity = await requireViewer(request);
  if (identity instanceof Response) return identity;
  const stage = dataStage(identity.stage);
  if (!isUuid(id)) return errorJson("Focus column not found", 404);

  try {
    const thread = await getThread(stage, id);
    if (!thread) return errorJson("Focus column not found", 404);
    const messageCount = await countMessages(stage, id);
    await deleteFocusAttachments(id);
    const deleted = await deleteFocusRows(stage, id);
    if (!deleted) return errorJson("Focus column not found", 404);
    return json({ deleted: true, id, messageCount });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not delete this Focus column";
    return errorJson(message, message === "Focus store is read-only" ? 503 : 502);
  }
}
