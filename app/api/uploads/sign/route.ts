import { MAX_VIDEO_BYTES } from "@/lib/attachments";
import { requireViewer } from "@/lib/auth";
import { storeWritable } from "@/lib/focus";
import { dataStage } from "@/lib/stage";
import { createAttachmentUpload, normalizeAttachmentExt } from "@/lib/storage";
import { errorJson, isUuid, json } from "@/lib/validate";

export async function POST(request: Request) {
  const identity = await requireViewer(request);
  if (identity instanceof Response) return identity;
  const stage = dataStage(identity.stage);
  if (!storeWritable(stage)) return errorJson("Focus store is read-only", 503);

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return errorJson("Expected JSON body", 400);
  }

  const focusId = typeof body.focusId === "string" ? body.focusId.trim() : "";
  if (!isUuid(focusId)) return errorJson("Focus column not found", 404);
  const ext = normalizeAttachmentExt(body.ext, body.contentType);
  if (!ext) return errorJson("Attach a PNG, JPEG, WebP, GIF, MP4, MOV, WebM, or M4V file", 400);
  const size = typeof body.size === "number" ? body.size : Number(body.size);
  if (Number.isFinite(size) && size > MAX_VIDEO_BYTES) {
    return errorJson("Video is too large — keep each clip under 50 MB.", 413);
  }

  try {
    const signed = await createAttachmentUpload(focusId, ext);
    return json(signed);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not create an upload URL";
    return errorJson(message, 502);
  }
}
