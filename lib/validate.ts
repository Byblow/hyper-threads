import { normalizeStoredAttachmentUrl } from "./attachments";
import { FOCUS_STATUSES, type FocusStatus, type QuickReply, type QuickReplyStyle } from "./types";

const DATA_IMAGE =
  /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i;

export function isFocusStatus(value: unknown): value is FocusStatus {
  return typeof value === "string" && (FOCUS_STATUSES as readonly string[]).includes(value);
}

export function safeHttpUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol === "http:" || url.protocol === "https:") return url.toString();
  } catch {
    return null;
  }
  return null;
}

export function clipText(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, max);
}

export function isStoredAttachmentUrl(value: string): boolean {
  return normalizeStoredAttachmentUrl(value) !== null;
}

const MAX_QUICK_REPLIES = 12;
const MAX_QUICK_REPLY_TEXT = 200;

function clipQuickReplyText(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, MAX_QUICK_REPLY_TEXT);
}

function parseQuickReplyStyle(value: unknown): QuickReplyStyle {
  return value === "primary" ? "primary" : "default";
}

function parseQuickReplyEntry(value: unknown): QuickReply | null {
  if (typeof value === "string") {
    const label = clipQuickReplyText(value);
    if (!label) return null;
    return { label, value: label, style: "default" };
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const label = clipQuickReplyText(record.label);
  if (!label) return null;
  const explicitValue = clipQuickReplyText(record.value);
  return {
    label,
    value: explicitValue || label,
    style: parseQuickReplyStyle(record.style),
  };
}

export function parseQuickReplies(value: unknown): QuickReply[] {
  let parsed = value;
  if (typeof parsed === "string") {
    try {
      parsed = JSON.parse(parsed) as unknown;
    } catch {
      return [];
    }
  }
  if (!Array.isArray(parsed)) return [];
  const replies: QuickReply[] = [];
  for (const item of parsed.slice(0, MAX_QUICK_REPLIES)) {
    const reply = parseQuickReplyEntry(item);
    if (reply) replies.push(reply);
  }
  return replies;
}

export function parseImages(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const images: string[] = [];
  for (const item of value.slice(0, 10)) {
    if (typeof item !== "string") continue;
    const compact = item.replace(/\s+/g, "");
    if (compact.length > 1_800_000) continue;
    const normalized = normalizeStoredAttachmentUrl(compact);
    if (normalized) images.push(normalized);
  }
  return images;
}

export function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

export function isInlineImageSrc(value: string): boolean {
  const compact = value.replace(/\s+/g, "");
  if (DATA_IMAGE.test(compact)) return true;
  if (compact.startsWith("/") && !compact.startsWith("//")) return true;
  return false;
}

export function json(data: unknown, status = 200): Response {
  return Response.json(data, {
    status,
    headers: { "cache-control": "private, no-store" },
  });
}

export function errorJson(message: string, status: number): Response {
  return json({ error: message }, status);
}
