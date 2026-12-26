import { requireViewer } from "@/lib/auth";
import { getThread, markViewed } from "@/lib/focus";
import { dataStage } from "@/lib/stage";
import { errorJson, isUuid, json } from "@/lib/validate";

export async function POST(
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
    const updated = await markViewed(stage, id);
    return json({ thread: updated });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save the last viewed Focus column";
    return errorJson(message, message === "Focus store is read-only" ? 503 : 502);
  }
}
