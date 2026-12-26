import { isVideoAttachmentUrl } from "./attachments";
import type { ChatMessage, MessageSender } from "./types";

export type ReplyTarget = {
  id: string;
  sender: MessageSender;
  snippet: string;
};

export type ParsedReply = {
  replyToId: string | null;
  senderLabel: string;
  snippet: string;
  body: string;
};

const REPLY_HEADER =
  /^> \*\*Replying to (Grok Bot|You):\*\* ([^\n]*)\n(?:<!--reply-to:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})-->\n)?\n([\s\S]*)$/i;

export function replySenderLabel(sender: MessageSender): string {
  return sender === "bot" ? "Grok Bot" : "You";
}

export function replySnippet(message: Pick<ChatMessage, "content" | "images">): string {
  const parsed = parseReplyContent(message.content);
  const fallback = message.images.length
    ? message.images.every(isVideoAttachmentUrl)
      ? "Video"
      : message.images.some(isVideoAttachmentUrl)
        ? "Attachment"
        : "Image"
    : "";
  const source = (parsed?.body || message.content || fallback).trim();
  const single = source.replace(/\s+/g, " ");
  if (single.length <= 90) return single;
  return `${single.slice(0, 87).trimEnd()}…`;
}

export function formatReplyContent(target: ChatMessage, body: string): string {
  const snippet = replySnippet(target);
  const quote = `> **Replying to ${replySenderLabel(target.sender)}:** ${snippet}\n<!--reply-to:${target.id}-->`;
  const trimmed = body.trim();
  return trimmed ? `${quote}\n\n${trimmed}` : quote;
}

export function parseReplyContent(content: string): ParsedReply | null {
  const match = REPLY_HEADER.exec(content);
  if (!match) return null;
  return {
    senderLabel: match[1],
    snippet: match[2],
    replyToId: match[3] ?? null,
    body: match[4] ?? "",
  };
}

export function replyTargetFromMessage(message: ChatMessage): ReplyTarget {
  return {
    id: message.id,
    sender: message.sender,
    snippet: replySnippet(message),
  };
}
