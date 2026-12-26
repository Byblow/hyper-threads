import { MAX_VIDEO_BYTES } from "@/lib/attachments";
import { requireViewer } from "@/lib/auth";
import { storeWritable } from "@/lib/focus";
import { dataStage } from "@/lib/stage";
import { isAttachmentPath, writeLocalAttachment } from "@/lib/storage";
import { supabaseConfigured } from "@/lib/supabase";
import { errorJson, json } from "@/lib/validate";

export async function PUT(request: Request) {
  const identity = await requireViewer(request);
  if (identity instanceof Response) return identity;
  if (supabaseConfigured()) return errorJson("Use the signed Storage upload URL", 400);
  if (!storeWritable(dataStage(identity.stage))) return errorJson("Focus store is read-only", 503);

  const objectPath = new URL(request.url).searchParams.get("path") ?? "";
  if (!isAttachmentPath(objectPath)) return errorJson("Invalid attachment path", 400);

  const bytes = Buffer.from(await request.arrayBuffer());
  if (!bytes.length) return errorJson("Empty upload", 400);
  if (bytes.length > MAX_VIDEO_BYTES) {
    return errorJson("Upload too large — keep each video under 50 MB.", 413);
  }

  try {
    await writeLocalAttachment(objectPath, bytes);
    return json({ ok: true, path: objectPath });
  } catch {
    return errorJson("Could not store the attachment", 500);
  }
}
