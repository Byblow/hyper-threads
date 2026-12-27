import { createHmac } from "node:crypto";
import { attachmentObjectPath, webhookImages, webhookVideos } from "./attachments";
import { createSignedAttachmentUrl } from "./storage";
import { supabaseConfigured } from "./supabase";
import { safeHttpUrl } from "./validate";
import type { ReplyTarget } from "./reply";
import type { ChatMessage, FocusThread } from "./types";

export type WebhookResult = {
  ok: boolean;
  status?: number;
  error?: string;
  host?: string;
};

export function webhookLinked(): boolean {
  return Boolean(
    (process.env.HT_WEBHOOK_URL?.trim() || process.env.BOT_WEBHOOK_URL?.trim()) && (process.env.HT_WEBHOOK_SIGNING_SECRET?.trim() || process.env.BOT_WEBHOOK_SIGNING_SECRET?.trim()),
  );
}

async function webhookAttachmentUrls(urls: string[]): Promise<string[]> {
  if (!supabaseConfigured()) return urls;
  return Promise.all(
    urls.map(async (url) => {
      const objectPath = attachmentObjectPath(url);
      return objectPath ? createSignedAttachmentUrl(objectPath) : url;
    }),
  );
}

export async function notifyCodingManager(input: {
  thread: FocusThread;
  message: ChatMessage;
  recentMessages: ChatMessage[];
  replyTo?: ReplyTarget | null;
}): Promise<WebhookResult> {
  const target = safeHttpUrl(process.env.BOT_WEBHOOK_URL);
  const secret = (process.env.HT_WEBHOOK_SIGNING_SECRET?.trim() || process.env.BOT_WEBHOOK_SIGNING_SECRET?.trim()) ?? "";
  if (!target) return { ok: false, error: "BOT_WEBHOOK_URL is not a valid http(s) URL" };
  if (!secret) return { ok: false, error: "BOT_WEBHOOK_SIGNING_SECRET is empty" };

  const host = new URL(target).host;
  let attachmentUrls: string[];
  try {
    attachmentUrls = await webhookAttachmentUrls(input.message.images);
  } catch (err) {
    return {
      ok: false,
      host,
      error: err instanceof Error ? err.message : "Could not prepare attachment links",
    };
  }
  const rawBody = JSON.stringify({
    focusId: input.thread.id,
    focusNumber: input.thread.number,
    title: input.thread.title,
    branch: input.thread.branch,
    message: {
      id: input.message.id,
      content: input.message.content,
      images: webhookImages(attachmentUrls),
      videos: webhookVideos(attachmentUrls),
      createdAt: input.message.createdAt,
    },
    recentMessages: input.recentMessages.map((item) => ({
      id: item.id,
      sender: item.sender,
      content: item.content,
      createdAt: item.createdAt,
      quickReplies: item.quickReplies,
    })),
    ...(input.replyTo
      ? {
          replyTo: {
            id: input.replyTo.id,
            sender: input.replyTo.sender,
            snippet: input.replyTo.snippet,
          },
        }
      : {}),
  });
  const unixSeconds = Math.floor(Date.now() / 1000);
  const signature = createHmac("sha256", secret)
    .update(`${unixSeconds}.${rawBody}`)
    .digest("hex");

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(target, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "X-HyperThreads-Signature": `t=${unixSeconds},v1=${signature}`,
      },
      signal: controller.signal,
      body: rawBody,
    });
    if (!res.ok) {
      const snippet = (await res.text()).slice(0, 160);
      return { ok: false, status: res.status, host, error: snippet };
    }
    return { ok: true, status: res.status, host };
  } catch (err) {
    return {
      ok: false,
      host,
      error: err instanceof Error ? err.message : "Webhook request failed",
    };
  } finally {
    clearTimeout(timer);
  }
}
