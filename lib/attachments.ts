export const MAX_VIDEO_BYTES = 52_428_800;

export const IMAGE_MIME_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
] as const;

export const VIDEO_MIME_TYPES = [
  "video/mp4",
  "video/quicktime",
  "video/webm",
  "video/x-m4v",
] as const;

export const ATTACHMENT_MIME_TYPES = [...IMAGE_MIME_TYPES, ...VIDEO_MIME_TYPES];

const IMAGE_EXT = new Set(["png", "jpg", "jpeg", "webp", "gif"]);
const VIDEO_EXT = new Set(["mp4", "mov", "webm", "m4v"]);
const VIDEO_MIME = new Set<string>(VIDEO_MIME_TYPES);
const IMAGE_MIME = new Set<string>(IMAGE_MIME_TYPES);

export type AttachmentKind = "image" | "video";

export function extensionOf(nameOrUrl: string): string {
  const clean = nameOrUrl.split("?")[0]?.split("#")[0] ?? "";
  const base = clean.includes("/") ? clean.slice(clean.lastIndexOf("/") + 1) : clean;
  const decoded = (() => {
    try {
      return decodeURIComponent(base);
    } catch {
      return base;
    }
  })();
  const dot = decoded.lastIndexOf(".");
  return dot >= 0 ? decoded.slice(dot + 1).toLowerCase() : "";
}

const ATTACHMENT_PATH =
  /^[0-9a-f-]{36}\/\d+-[0-9a-f-]{36}\.(png|jpg|webp|gif|mp4|mov|webm|m4v)$/i;

const STORAGE_OBJECT_PREFIXES = [
  "/storage/v1/object/public/ht-attachments/",
  "/storage/v1/object/authenticated/ht-attachments/",
  "/storage/v1/object/sign/ht-attachments/",
  "/storage/v1/object/ht-attachments/",
];

const BOT_AVATAR_PATH = /^_bot-avatars\/[A-Za-z0-9._-]+\.(png|jpg|jpeg|webp|gif|svg)$/i;

export function isAttachmentPath(value: string): boolean {
  return ATTACHMENT_PATH.test(value);
}

export function isBotAvatarPath(value: string): boolean {
  return BOT_AVATAR_PATH.test(value);
}

export function isServableObjectPath(value: string): boolean {
  return isAttachmentPath(value) || isBotAvatarPath(value);
}

export function attachmentFileUrl(objectPath: string): string {
  return `/api/uploads/file?path=${encodeURIComponent(objectPath)}`;
}

export function attachmentObjectPath(value: string): string | null {
  const compact = value.replace(/\s+/g, "");
  if (compact.startsWith("/api/uploads/file?")) {
    try {
      const objectPath = new URL(compact, "http://local.invalid").searchParams.get("path") ?? "";
      return isAttachmentPath(objectPath) ? objectPath : null;
    } catch {
      return null;
    }
  }
  try {
    const pathname = decodeURIComponent(new URL(compact, "http://local.invalid").pathname);
    for (const prefix of STORAGE_OBJECT_PREFIXES) {
      if (!pathname.startsWith(prefix)) continue;
      const objectPath = pathname.slice(prefix.length);
      return isAttachmentPath(objectPath) ? objectPath : null;
    }
  } catch {
    return null;
  }
  return null;
}

export function normalizeStoredAttachmentUrl(value: string): string | null {
  const compact = value.replace(/\s+/g, "");
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(compact)) return compact;
  const objectPath = attachmentObjectPath(compact);
  return objectPath ? attachmentFileUrl(objectPath) : null;
}

export function attachmentPathFromUrl(value: string): string {
  return attachmentObjectPath(value) ?? (() => {
    const compact = value.replace(/\s+/g, "");
    try {
      return new URL(compact, "http://local.invalid").pathname;
    } catch {
      return compact;
    }
  })();
}

export function isVideoAttachmentUrl(value: string): boolean {
  return VIDEO_EXT.has(extensionOf(attachmentPathFromUrl(value)));
}

export function mimeTypeForAttachmentUrl(value: string): string {
  const ext = extensionOf(attachmentPathFromUrl(value));
  if (ext === "svg") return "image/svg+xml";
  if (ext === "png") return "image/png";
  if (ext === "webp") return "image/webp";
  if (ext === "gif") return "image/gif";
  if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
  if (ext === "webm") return "video/webm";
  if (ext === "mov") return "video/quicktime";
  if (ext === "m4v") return "video/x-m4v";
  if (ext === "mp4") return "video/mp4";
  return "application/octet-stream";
}

export function classifyAttachmentFile(file: {
  name: string;
  type: string;
}): { kind: AttachmentKind; ext: string; contentType: string } | null {
  const type = file.type.trim().toLowerCase();
  const ext = extensionOf(file.name);
  if (VIDEO_MIME.has(type) || ((!type || type === "application/octet-stream") && VIDEO_EXT.has(ext))) {
    const resolvedExt = VIDEO_EXT.has(ext)
      ? ext
      : type === "video/webm"
        ? "webm"
        : type === "video/quicktime"
          ? "mov"
          : type === "video/x-m4v"
            ? "m4v"
            : "mp4";
    return {
      kind: "video",
      ext: resolvedExt,
      contentType: VIDEO_MIME.has(type) ? type : mimeTypeForAttachmentUrl(`file.${resolvedExt}`),
    };
  }
  if (IMAGE_MIME.has(type) || type.startsWith("image/") || ((!type || type === "application/octet-stream") && IMAGE_EXT.has(ext))) {
    const resolvedExt =
      ext === "jpeg" || ext === "jpg"
        ? "jpg"
        : IMAGE_EXT.has(ext)
          ? ext
          : type === "image/png"
            ? "png"
            : type === "image/webp"
              ? "webp"
              : type === "image/gif"
                ? "gif"
                : "jpg";
    return {
      kind: "image",
      ext: resolvedExt === "jpeg" ? "jpg" : resolvedExt,
      contentType: type.startsWith("image/") ? type : mimeTypeForAttachmentUrl(`file.${resolvedExt}`),
    };
  }
  return null;
}

export function webhookVideos(urls: string[]): Array<{
  url: string;
  mimeType: string;
  kind: "video";
}> {
  return urls.filter(isVideoAttachmentUrl).map((url) => ({
    url,
    mimeType: mimeTypeForAttachmentUrl(url),
    kind: "video" as const,
  }));
}

export function webhookImages(urls: string[]): string[] {
  return urls.filter((url) => !isVideoAttachmentUrl(url));
}
