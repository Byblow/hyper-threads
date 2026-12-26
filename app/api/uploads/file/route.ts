import { requireViewer } from "@/lib/auth";
import { serveAttachment } from "@/lib/storage";
import { errorJson } from "@/lib/validate";

export async function GET(request: Request) {
  const identity = await requireViewer(request);
  if (identity instanceof Response) return identity;
  const objectPath = new URL(request.url).searchParams.get("path") ?? "";
  try {
    const file = await serveAttachment(objectPath, request);
    if (!file) return errorJson("Attachment not found", 404);
    return file;
  } catch {
    return errorJson("Could not load the attachment", 502);
  }
}
