import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  ATTACHMENT_MIME_TYPES,
  MAX_VIDEO_BYTES,
  attachmentFileUrl,
  isAttachmentPath,
  isServableObjectPath,
  mimeTypeForAttachmentUrl,
} from "./attachments";
import { supabaseConfig } from "./supabase";

export const ATTACHMENT_BUCKET = "ht-attachments";
export { isAttachmentPath };
const ALLOWED_EXT = new Set(["png", "jpg", "jpeg", "webp", "gif", "mp4", "mov", "webm", "m4v"]);
const ALLOWED_TYPES = new Set<string>(ATTACHMENT_MIME_TYPES);
const WEBHOOK_ATTACHMENT_TTL_SEC = 60 * 60;

export type SignedAttachmentUpload = {
  signedUrl: string;
  token: string;
  path: string;
  url: string;
};

function storageHeaders(extra?: HeadersInit): Headers {
  const config = supabaseConfig();
  if (!config) throw new Error("Supabase is not configured");
  const headers = new Headers(extra);
  headers.set("apikey", config.key);
  headers.set("authorization", `Bearer ${config.key}`);
  return headers;
}

function bucketSettings() {
  return {
    id: ATTACHMENT_BUCKET,
    name: ATTACHMENT_BUCKET,
    public: false,
    file_size_limit: MAX_VIDEO_BYTES,
    allowed_mime_types: [...ATTACHMENT_MIME_TYPES],
  };
}

function mimeList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string").map((item) => item.toLowerCase())
    : [];
}

function bucketNeedsUpdate(bucket: {
  public?: unknown;
  file_size_limit?: unknown;
  allowed_mime_types?: unknown;
}): boolean {
  if (bucket.public !== false) return true;
  const limit =
    typeof bucket.file_size_limit === "number"
      ? bucket.file_size_limit
      : typeof bucket.file_size_limit === "string"
        ? Number(bucket.file_size_limit)
        : null;
  if (limit !== MAX_VIDEO_BYTES) return true;
  const allowed = new Set(mimeList(bucket.allowed_mime_types));
  return ATTACHMENT_MIME_TYPES.some((type) => !allowed.has(type));
}

export function normalizeAttachmentExt(value: unknown, contentType: unknown): string | null {
  const type = typeof contentType === "string" ? contentType.trim().toLowerCase() : "";
  if (type && type !== "application/octet-stream" && !ALLOWED_TYPES.has(type)) return null;
  const raw = typeof value === "string" ? value.trim().toLowerCase().replace(/^\./, "") : "";
  if (raw === "jpeg") return "jpg";
  if (ALLOWED_EXT.has(raw)) return raw === "jpeg" ? "jpg" : raw;
  if (type === "image/png") return "png";
  if (type === "image/jpeg") return "jpg";
  if (type === "image/webp") return "webp";
  if (type === "image/gif") return "gif";
  if (type === "video/mp4") return "mp4";
  if (type === "video/quicktime") return "mov";
  if (type === "video/webm") return "webm";
  if (type === "video/x-m4v") return "m4v";
  return null;
}

let bucketReady: Promise<void> | null = null;

export async function ensureAttachmentBucket(): Promise<void> {
  if (!bucketReady) {
    bucketReady = prepareAttachmentBucket().catch((error) => {
      bucketReady = null;
      throw error;
    });
  }
  await bucketReady;
}

async function prepareAttachmentBucket(): Promise<void> {
  const config = supabaseConfig();
  if (!config) return;
  const existing = await fetch(`${config.url}/storage/v1/bucket/${ATTACHMENT_BUCKET}`, {
    headers: storageHeaders(),
    cache: "no-store",
  });
  if (existing.ok) {
    const bucket = (await existing.json()) as {
      public?: unknown;
      file_size_limit?: unknown;
      allowed_mime_types?: unknown;
    };
    if (!bucketNeedsUpdate(bucket)) return;
    const updated = await fetch(`${config.url}/storage/v1/bucket/${ATTACHMENT_BUCKET}`, {
      method: "PUT",
      headers: storageHeaders({ "content-type": "application/json" }),
      body: JSON.stringify(bucketSettings()),
      cache: "no-store",
    });
    if (!updated.ok) throw new Error("Could not prepare attachment storage");
    return;
  }
  const created = await fetch(`${config.url}/storage/v1/bucket`, {
    method: "POST",
    headers: storageHeaders({ "content-type": "application/json" }),
    body: JSON.stringify(bucketSettings()),
    cache: "no-store",
  });
  if (!created.ok && created.status !== 409) {
    throw new Error("Could not prepare attachment storage");
  }
}

export async function createAttachmentUpload(
  focusId: string,
  ext: string,
): Promise<SignedAttachmentUpload> {
  const objectPath = `${focusId}/${Date.now()}-${randomUUID()}.${ext}`;
  const config = supabaseConfig();
  if (!config) {
    return {
      signedUrl: `/api/uploads/local?path=${encodeURIComponent(objectPath)}`,
      token: "",
      path: objectPath,
      url: attachmentFileUrl(objectPath),
    };
  }

  await ensureAttachmentBucket();
  const response = await fetch(
    `${config.url}/storage/v1/object/upload/sign/${ATTACHMENT_BUCKET}/${objectPath}`,
    {
      method: "POST",
      headers: storageHeaders({ "content-type": "application/json", "x-upsert": "true" }),
      body: "{}",
      cache: "no-store",
    },
  );
  if (!response.ok) throw new Error("Could not create an upload URL");
  const payload = (await response.json()) as {
    url?: string;
    signedUrl?: string;
    token?: string;
  };
  const relative = payload.signedUrl || payload.url || "";
  const fromApi = relative
    ? relative.startsWith("http")
      ? relative
      : `${config.url}/storage/v1${relative.startsWith("/") ? relative : `/${relative}`}`
    : "";
  const token =
    payload.token ||
    (fromApi ? new URL(fromApi).searchParams.get("token") : "") ||
    "";
  if (!token) throw new Error("Could not create an upload URL");
  const encodedPath = objectPath.split("/").map(encodeURIComponent).join("/");
  return {
    signedUrl: `${config.url}/storage/v1/object/upload/sign/${ATTACHMENT_BUCKET}/${encodedPath}?token=${encodeURIComponent(token)}`,
    token,
    path: objectPath,
    url: attachmentFileUrl(objectPath),
  };
}

function encodedObjectPath(objectPath: string): string {
  return objectPath.split("/").map(encodeURIComponent).join("/");
}

function rangeBounds(header: string | null, size: number): { start: number; end: number } | null {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) return null;
  const start = match[1] ? Number(match[1]) : 0;
  const end = match[2] ? Number(match[2]) : size - 1;
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < start || start >= size) {
    return null;
  }
  return { start, end: Math.min(end, size - 1) };
}

function localAttachmentResponse(
  file: { bytes: Buffer; contentType: string },
  rangeHeader: string | null,
): Response {
  const size = file.bytes.byteLength;
  const range = rangeBounds(rangeHeader, size);
  const bytes = range ? file.bytes.subarray(range.start, range.end + 1) : file.bytes;
  return new Response(new Uint8Array(bytes), {
    status: range ? 206 : 200,
    headers: {
      "content-type": file.contentType,
      "accept-ranges": "bytes",
      "content-length": String(bytes.byteLength),
      "cache-control": "private, max-age=3600",
      ...(range ? { "content-range": `bytes ${range.start}-${range.end}/${size}` } : {}),
    },
  });
}

export async function serveAttachment(
  objectPath: string,
  request: Request,
): Promise<Response | null> {
  if (!isServableObjectPath(objectPath)) return null;
  const config = supabaseConfig();
  if (!config) {
    const file = await readLocalAttachment(objectPath);
    return file ? localAttachmentResponse(file, request.headers.get("range")) : null;
  }

  await ensureAttachmentBucket();
  const headers = storageHeaders();
  const range = request.headers.get("range");
  if (range) headers.set("range", range);
  const upstream = await fetch(
    `${config.url}/storage/v1/object/authenticated/${ATTACHMENT_BUCKET}/${encodedObjectPath(objectPath)}`,
    { headers, cache: "no-store" },
  );
  if (!upstream.ok && upstream.status !== 206) return null;

  const out = new Headers();
  for (const name of ["content-type", "content-length", "content-range", "accept-ranges"]) {
    const value = upstream.headers.get(name);
    if (value) out.set(name, value);
  }
  if (!out.get("content-type") || out.get("content-type") === "application/octet-stream") {
    out.set("content-type", mimeTypeForAttachmentUrl(objectPath));
  }
  out.set("accept-ranges", "bytes");
  out.set("cache-control", "private, max-age=3600");
  return new Response(upstream.body, { status: upstream.status, headers: out });
}

export async function createSignedAttachmentUrl(
  objectPath: string,
  expiresIn = WEBHOOK_ATTACHMENT_TTL_SEC,
): Promise<string> {
  const config = supabaseConfig();
  if (!config) throw new Error("Supabase is not configured");
  if (!isAttachmentPath(objectPath)) throw new Error("Invalid attachment path");
  await ensureAttachmentBucket();
  const response = await fetch(
    `${config.url}/storage/v1/object/sign/${ATTACHMENT_BUCKET}/${encodedObjectPath(objectPath)}`,
    {
      method: "POST",
      headers: storageHeaders({ "content-type": "application/json" }),
      body: JSON.stringify({ expiresIn }),
      cache: "no-store",
    },
  );
  if (!response.ok) throw new Error("Could not sign attachment URL");
  const payload = (await response.json()) as { signedURL?: string; signedUrl?: string };
  const relative = payload.signedURL || payload.signedUrl || "";
  if (!relative) throw new Error("Could not sign attachment URL");
  if (relative.startsWith("http")) return relative;
  return `${config.url}/storage/v1${relative.startsWith("/") ? relative : `/${relative}`}`;
}

function localRoot(): string {
  const override = process.env.HT_ATTACHMENT_DIR?.trim();
  return override || path.join(/* turbopackIgnore: true */ process.cwd(), ".local", "ht-attachments");
}

function focusObjectPrefix(focusId: string): string {
  return `${focusId}/`;
}

export async function listFocusAttachmentPaths(focusId: string): Promise<string[]> {
  if (!/^[0-9a-f-]{36}$/i.test(focusId)) throw new Error("Invalid attachment path");
  const prefix = focusObjectPrefix(focusId);
  const config = supabaseConfig();
  if (!config) {
    try {
      const names = await readdir(path.join(/* turbopackIgnore: true */ localRoot(), focusId));
      return names
        .filter((name) => !name.includes("/") && !name.includes(".."))
        .map((name) => `${prefix}${name}`)
        .filter((objectPath) => isAttachmentPath(objectPath));
    } catch {
      return [];
    }
  }

  await ensureAttachmentBucket();
  const paths: string[] = [];
  let offset = 0;
  for (;;) {
    const response = await fetch(`${config.url}/storage/v1/object/list/${ATTACHMENT_BUCKET}`, {
      method: "POST",
      headers: storageHeaders({ "content-type": "application/json" }),
      body: JSON.stringify({ prefix: focusId, limit: 100, offset }),
      cache: "no-store",
    });
    if (!response.ok) throw new Error("Could not list Focus attachments");
    const rows = (await response.json()) as { name?: unknown }[];
    if (!Array.isArray(rows) || rows.length === 0) break;
    for (const row of rows) {
      if (typeof row.name !== "string" || row.name.includes("/") || row.name.includes("..")) continue;
      const objectPath = `${prefix}${row.name}`;
      if (isAttachmentPath(objectPath)) paths.push(objectPath);
    }
    if (rows.length < 100) break;
    offset += rows.length;
  }
  return paths;
}

export async function deleteFocusAttachments(focusId: string): Promise<string[]> {
  const paths = await listFocusAttachmentPaths(focusId);
  const config = supabaseConfig();
  if (!config) {
    await rm(path.join(/* turbopackIgnore: true */ localRoot(), focusId), { recursive: true, force: true });
    return paths;
  }
  if (!paths.length) return paths;
  const response = await fetch(`${config.url}/storage/v1/object/${ATTACHMENT_BUCKET}`, {
    method: "DELETE",
    headers: storageHeaders({ "content-type": "application/json" }),
    body: JSON.stringify({ prefixes: paths }),
    cache: "no-store",
  });
  if (!response.ok) throw new Error("Could not delete Focus attachments");
  return paths;
}

export async function writeLocalAttachment(objectPath: string, bytes: Buffer): Promise<void> {
  if (!isAttachmentPath(objectPath)) throw new Error("Invalid attachment path");
  const full = path.join(localRoot(), objectPath);
  await mkdir(path.dirname(full), { recursive: true });
  await writeFile(full, bytes);
}

export async function readLocalAttachment(
  objectPath: string,
): Promise<{ bytes: Buffer; contentType: string } | null> {
  if (!isServableObjectPath(objectPath)) return null;
  try {
    const bytes = await readFile(path.join(localRoot(), objectPath));
    return { bytes, contentType: mimeTypeForAttachmentUrl(objectPath) };
  } catch {
    return null;
  }
}
