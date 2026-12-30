"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  classifyAttachmentFile,
  isVideoAttachmentUrl,
  MAX_VIDEO_BYTES,
} from "@/lib/attachments";
import { formatMessageTimestamp } from "@/lib/message-time";
import {
  formatReplyContent,
  parseReplyContent,
  replySenderLabel,
  replySnippet,
  type ReplyTarget,
} from "@/lib/reply";
import {
  DELETE_FOCUS_MENU_LABEL,
  deleteFocusActiveWarning,
  deleteFocusConfirmText,
  deleteFocusIsActive,
} from "@/lib/delete-focus-ui";
import {
  botActivitySentence,
  botPillLabel,
  spineLabel,
  spineSignals,
  spineStatusClass,
  truncateLabel,
} from "@/lib/focus-activity";
import {
  formatEdmontonTime,
  isTrackingNumberColumn,
  isTrackingUpdatedColumn,
  trackingColumnWidth,
  trackingRowUpdatedAt,
  trackingHasUnseenUpdate,
  trackingStatusLabel,
  type TrackingTable,
} from "@/lib/tracking";
import type {
  BotProfile,
  ChatMessage,
  FocusDetailResponse,
  FocusListResponse,
  FocusThread,
} from "@/lib/types";

function awaitsDecision(thread: FocusThread): boolean {
  return thread.awaitingDecision || thread.status === "needs_decision";
}

function pulseClass(thread: FocusThread): string {
  if (!thread.hasUnreadPulse) return "";
  if (awaitsDecision(thread)) return "pulse-decision";
  return "pulse-ready";
}

function BotAvatar(props: { src: string; size: number; label: string }) {
  return (
    <span
      className="ht-bot-alive bot-avatar"
      style={{ width: props.size, height: props.size }}
      title={props.label}
      aria-label={props.label}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={props.src} alt="" />
    </span>
  );
}

function SpineActivity(props: { thread: FocusThread; profile: BotProfile; now: number }) {
  const signals = spineSignals(props.thread, props.now);
  return (
    <>
      {signals.pendingDecision ? <span className="status-dot needs_decision" /> : null}
      {signals.botActive ? (
        <BotAvatar
          src={props.profile.avatarUrl}
          size={20}
          label={botActivitySentence(
            props.profile.botName,
            signals.replying,
            signals.botWorking,
            props.thread.botWorkingNote,
          )}
        />
      ) : null}
      {signals.buildRunning ? (
        <span title="Build agent running" aria-label="Build agent running">
          <AgentSpinner />
        </span>
      ) : null}
    </>
  );
}

function TrackingTableIcon() {
  return (
    <svg className="tracking-icon" viewBox="0 0 14 14" width="14" height="14" aria-hidden="true">
      <rect x="1" y="1.5" width="3.4" height="4.6" rx="0.6" />
      <rect x="5.3" y="1.5" width="3.4" height="4.6" rx="0.6" />
      <rect x="9.6" y="1.5" width="3.4" height="4.6" rx="0.6" />
      <rect x="1" y="7.9" width="3.4" height="4.6" rx="0.6" />
      <rect x="5.3" y="7.9" width="3.4" height="4.6" rx="0.6" />
      <rect x="9.6" y="7.9" width="3.4" height="4.6" rx="0.6" />
    </svg>
  );
}

function AgentSpinner() {
  return (
    <svg className="agent-spinner" viewBox="0 0 10 14" width="10" height="14" aria-hidden="true">
      <circle className="agent-spinner-dot d0" cx="2.4" cy="2.3" r="1.15" />
      <circle className="agent-spinner-dot d1" cx="7.6" cy="2.3" r="1.15" />
      <circle className="agent-spinner-dot d2" cx="2.4" cy="7" r="1.15" />
      <circle className="agent-spinner-dot d3" cx="7.6" cy="7" r="1.15" />
      <circle className="agent-spinner-dot d4" cx="2.4" cy="11.7" r="1.15" />
      <circle className="agent-spinner-dot d5" cx="7.6" cy="11.7" r="1.15" />
    </svg>
  );
}

async function readJson<T>(response: Response): Promise<T> {
  const text = await response.text();
  const contentType = response.headers.get("content-type") ?? "";
  let data: (T & { error?: string }) | null = null;
  if (text && contentType.includes("application/json")) {
    try {
      data = JSON.parse(text) as T & { error?: string };
    } catch {
      data = null;
    }
  }
  if (!response.ok) {
    if (response.status === 413) {
      throw new Error("Upload too large — keep each video under 50 MB, or use fewer/smaller images.");
    }
    throw new Error(
      data?.error || text.trim().slice(0, 160) || `Request failed (HTTP ${response.status})`,
    );
  }
  if (!data) throw new Error(text.trim().slice(0, 160) || "Request failed");
  return data;
}

type PendingAttachment = {
  previewUrl: string;
  blob: Blob;
  contentType: string;
  ext: string;
  kind: "image" | "video";
  name: string;
  progress: number | null;
};

const FILE_ACCEPT =
  "image/*,video/mp4,video/quicktime,video/webm,video/x-m4v,.mp4,.mov,.webm,.m4v";

const MAX_ATTACHMENTS = 10;
const MAX_EDGE_PX = 2000;
const MAX_BYTES = 1_500_000;

function loadImage(file: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Could not read image"));
    };
    image.src = url;
  });
}

function canvasBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("Could not compress image"))),
      type,
      quality,
    );
  });
}

async function optimizeImage(file: File): Promise<PendingAttachment> {
  const image = await loadImage(file);
  const scale = Math.min(1, MAX_EDGE_PX / Math.max(image.width, image.height));
  const needsCompress = scale < 1 || file.size > MAX_BYTES;
  if (!needsCompress) {
    const ext = file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : file.type === "image/gif" ? "gif" : "jpg";
    return {
      previewUrl: URL.createObjectURL(file),
      blob: file,
      contentType: file.type || "image/jpeg",
      ext,
      kind: "image",
      name: file.name || `image.${ext}`,
      progress: null,
    };
  }
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Could not compress image");
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const blob =
    (await canvasBlob(canvas, "image/webp", 0.85).catch(() => null)) ??
    (await canvasBlob(canvas, "image/jpeg", 0.85));
  return {
    previewUrl: URL.createObjectURL(blob),
    blob,
    contentType: blob.type || "image/jpeg",
    ext: blob.type === "image/webp" ? "webp" : "jpg",
    kind: "image",
    name: file.name || "image.jpg",
    progress: null,
  };
}

function pendingVideo(file: File, contentType: string, ext: string): PendingAttachment {
  return {
    previewUrl: URL.createObjectURL(file),
    blob: file,
    contentType,
    ext,
    kind: "video",
    name: file.name || `clip.${ext}`,
    progress: null,
  };
}

function putWithProgress(
  url: string,
  blob: Blob,
  contentType: string,
  onProgress: (value: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("content-type", contentType);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        onProgress(Math.round((event.loaded / event.total) * 100));
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(100);
        resolve();
        return;
      }
      const text = xhr.responseText?.trim() ?? "";
      if (xhr.status === 413) {
        reject(new Error("Upload too large — keep each video under 50 MB, or use fewer/smaller images."));
        return;
      }
      reject(new Error(text.slice(0, 160) || `Could not upload attachment (HTTP ${xhr.status})`));
    };
    xhr.onerror = () => reject(new Error("Could not upload attachment"));
    xhr.send(blob);
  });
}

async function uploadAttachment(
  focusId: string,
  attachment: PendingAttachment,
  onProgress: (value: number) => void,
): Promise<string> {
  const signed = await readJson<{
    signedUrl: string;
    token: string;
    path: string;
    url: string;
  }>(
    await fetch("/api/uploads/sign", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        focusId,
        contentType: attachment.contentType,
        ext: attachment.ext,
        size: attachment.blob.size,
      }),
    }),
  );
  await putWithProgress(signed.signedUrl, attachment.blob, attachment.contentType, onProgress);
  return signed.url;
}

function safeHref(href?: string): string | undefined {
  if (!href) return undefined;
  if (/^https?:\/\//i.test(href)) return href;
  return undefined;
}

const COMPOSER_MAX_HEIGHT_PX = 156;
const DRAFTS_STORAGE_KEY = "ht_focus_drafts_v1";
const EMPTY_FOCUS_STORAGE_KEY = "ht-active-focus-empty";

function readStoredDrafts(): Record<string, string> {
  try {
    const raw = window.localStorage.getItem(DRAFTS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const drafts: Record<string, string> = {};
    for (const [focusId, value] of Object.entries(parsed)) {
      if (typeof value === "string" && value) drafts[focusId] = value;
    }
    return drafts;
  } catch {
    return {};
  }
}

function writeStoredDrafts(drafts: Record<string, string>) {
  const compact: Record<string, string> = {};
  for (const [focusId, value] of Object.entries(drafts)) {
    if (value) compact[focusId] = value;
  }
  try {
    window.localStorage.setItem(DRAFTS_STORAGE_KEY, JSON.stringify(compact));
  } catch {
    // Keep the in-memory draft if storage is full or blocked.
  }
}

function resizeComposer(node: HTMLTextAreaElement | null) {
  if (!node) return;
  node.style.height = "auto";
  const next = Math.min(node.scrollHeight, COMPOSER_MAX_HEIGHT_PX);
  node.style.height = `${next}px`;
  node.style.overflowY = node.scrollHeight > COMPOSER_MAX_HEIGHT_PX ? "auto" : "hidden";
}

function lastMessageNode(container: HTMLElement): HTMLElement | null {
  const nodes = container.querySelectorAll<HTMLElement>("[data-message-id]");
  return nodes.length ? nodes[nodes.length - 1] : null;
}

function latestMessageOffset(container: HTMLElement, message: HTMLElement): number {
  return message.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop;
}

function latestMessageTopDelta(container: HTMLElement): number | null {
  const message = lastMessageNode(container);
  if (!message) return null;
  return message.getBoundingClientRect().top - container.getBoundingClientRect().top;
}

function syncLatestSpacer(container: HTMLElement) {
  const spacer = container.querySelector<HTMLElement>("[data-latest-spacer]");
  const message = lastMessageNode(container);
  if (!spacer) return;
  const height = message ? Math.max(0, container.clientHeight - message.offsetHeight) : 0;
  spacer.style.height = `${height}px`;
}

function scrollLatestToTop(container: HTMLElement | null) {
  if (!container) return;
  syncLatestSpacer(container);
  const message = lastMessageNode(container);
  if (!message) {
    container.scrollTop = 0;
    return;
  }
  container.scrollTop = Math.max(0, latestMessageOffset(container, message));
}

function mergeThreadMessages(
  previous: ChatMessage[] | undefined,
  incoming: ChatMessage[],
): ChatMessage[] {
  const pending = (previous ?? []).filter((message) => message.delivery === "sending");
  if (!pending.length) return incoming;
  const confirmed = new Set(
    incoming.map((message) => message.clientMessageId).filter((value): value is string => Boolean(value)),
  );
  const leftover = pending.filter(
    (message) => !message.clientMessageId || !confirmed.has(message.clientMessageId),
  );
  return leftover.length ? [...incoming, ...leftover] : incoming;
}

function isExplicitlyUnread(thread: FocusThread): boolean {
  return thread.hasUnreadPulse && !thread.lastViewedAt;
}

function pickActiveThread(threads: FocusThread[]): FocusThread | null {
  const open = threads.filter((thread) => !thread.archived);
  const viewed = open.filter((thread) => thread.lastViewedAt && !isExplicitlyUnread(thread));
  if (viewed.length) {
    return viewed.reduce((latest, thread) =>
      Date.parse(thread.lastViewedAt ?? "") > Date.parse(latest.lastViewedAt ?? "") ? thread : latest,
    );
  }
  const quiet = open.filter((thread) => !thread.hasUnreadPulse);
  return quiet[0] ?? null;
}

function subscribeMessageClock(onStoreChange: () => void) {
  const timer = window.setInterval(onStoreChange, 60_000);
  return () => window.clearInterval(timer);
}

function messageClockSnapshot() {
  return Math.floor(Date.now() / 60_000);
}

function messageClockServerSnapshot() {
  return 0;
}

let activityClock = 0;

function subscribeActivityClock(onStoreChange: () => void) {
  activityClock = Date.now();
  const timer = window.setInterval(() => {
    activityClock = Date.now();
    onStoreChange();
  }, 30_000);
  onStoreChange();
  return () => window.clearInterval(timer);
}

function activityClockSnapshot() {
  return activityClock;
}

function activityClockServerSnapshot() {
  return 0;
}

function inlineAttachmentSrc(src?: string): string | undefined {
  return inlineImageSrc(src);
}

function inlineImageSrc(src?: string): string | undefined {
  if (!src) return undefined;
  const compact = src.replace(/\s+/g, "");
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(compact)) return compact;
  if (compact.startsWith("blob:")) return compact;
  if (compact.startsWith("/") && !compact.startsWith("//")) return compact;
  if (typeof window !== "undefined") {
    try {
      const url = new URL(compact, window.location.origin);
      if (url.origin === window.location.origin && (url.protocol === "http:" || url.protocol === "https:")) {
        return url.pathname + url.search;
      }
    } catch {
      return undefined;
    }
  }
  return undefined;
}

type LightboxState = {
  images: string[];
  index: number;
};

function markdownInlineImages(content: string): string[] {
  const reply = parseReplyContent(content);
  const body = reply ? reply.body : content;
  const images: string[] = [];
  const pattern = /!\[[^\]]*]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(body))) {
    const src = match[1];
    if (!src || isVideoAttachmentUrl(src)) continue;
    const inline = inlineImageSrc(src);
    if (inline) images.push(inline);
  }
  return images;
}

function focusGalleryImages(messages: ChatMessage[]): string[] {
  const images: string[] = [];
  for (const message of messages) {
    images.push(...markdownInlineImages(message.content));
    for (const src of message.images) {
      if (isVideoAttachmentUrl(src)) continue;
      const inline = inlineAttachmentSrc(src);
      if (inline) images.push(inline);
    }
  }
  return images;
}

function openLightboxState(src: string, gallery: string[]): LightboxState | null {
  const inline = inlineImageSrc(src);
  if (!inline) return null;
  const index = gallery.indexOf(inline);
  if (gallery.length > 1 && index >= 0) return { images: gallery, index };
  return { images: [inline], index: 0 };
}

export function HyperThreadsApp() {
  const [threads, setThreads] = useState<FocusThread[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messagesByFocus, setMessagesByFocus] = useState<Record<string, ChatMessage[]>>({});
  const [webhookLinked, setWebhookLinked] = useState(true);
  const [sampleData, setSampleData] = useState(false);
  const [botProfile, setBotProfile] = useState<BotProfile>({
    botName: "Grok Bot",
    avatarUrl: "/bot-avatar-default.svg",
    updatedAt: null,
  });
  const botProfileReadAt = useRef(0);
  const activityNow = useSyncExternalStore(
    subscribeActivityClock,
    activityClockSnapshot,
    activityClockServerSnapshot,
  );
  const [drafts, setDrafts] = useState<Record<string, string>>(() =>
    typeof window === "undefined" ? {} : readStoredDrafts(),
  );
  const [pendingByFocus, setPendingByFocus] = useState<Record<string, PendingAttachment[]>>({});
  const [sendingByFocus, setSendingByFocus] = useState<Record<string, boolean>>({});
  const sendingRef = useRef<Record<string, boolean>>({});
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{
    thread: FocusThread;
    messageCount: number;
  } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [booting, setBooting] = useState(true);
  const [archivedOpen, setArchivedOpen] = useState(false);
  const [lightbox, setLightbox] = useState<LightboxState | null>(null);
  const [editing, setEditing] = useState<"title" | "branch" | null>(null);
  const [isMobile, setIsMobile] = useState(false);
  const [scrollToBottomKey, setScrollToBottomKey] = useState(0);
  const [replyTarget, setReplyTarget] = useState<ReplyTarget | null>(null);

  const activeThreads = useMemo(
    () => threads.filter((thread) => !thread.archived),
    [threads],
  );
  const archivedThreads = useMemo(
    () => threads.filter((thread) => thread.archived),
    [threads],
  );
  const active = activeId
    ? (activeThreads.find((thread) => thread.id === activeId) ?? null)
    : null;
  const messages = active ? (messagesByFocus[active.id] ?? []) : [];
  const draft = active ? (drafts[active.id] ?? "") : "";
  const pendingImages = active ? (pendingByFocus[active.id] ?? []) : [];
  const sending = active ? Boolean(sendingByFocus[active.id]) : false;
  const mobileScrollKey = `${isMobile}:${active?.id ?? ""}:${activeThreads
    .filter((thread) => pulseClass(thread))
    .map((thread) => thread.id)
    .join(",")}`;

  const refreshThreads = useCallback(async () => {
    const data = await readJson<FocusListResponse>(await fetch("/api/focus"));
    setThreads(data.threads);
    setWebhookLinked(data.webhookLinked);
    setSampleData(data.sampleData);
    if (data.botProfile && (botProfileReadAt.current === 0 || Date.now() - botProfileReadAt.current >= 60_000)) {
      botProfileReadAt.current = Date.now();
      setBotProfile(data.botProfile);
    }
    return data.threads;
  }, []);

  const loadFocus = useCallback(async (id: string, mark = false) => {
    if (mark) {
      void fetch(`/api/focus/${id}/read`, { method: "POST" }).catch(() => undefined);
    }
    const data = await readJson<FocusDetailResponse>(await fetch(`/api/focus/${id}`));
    setMessagesByFocus((current) => ({
      ...current,
      [id]: mergeThreadMessages(current[id], data.messages),
    }));
    setWebhookLinked(data.webhookLinked);
    setSampleData(data.sampleData);
    const latest = data.messages[data.messages.length - 1];
    const awaitingDecision = Boolean(
      latest && latest.sender === "bot" && latest.quickReplies.length > 0,
    );
    setThreads((current) =>
      current.map((thread) =>
        thread.id === data.thread.id
          ? {
              ...data.thread,
              awaitingDecision,
              latestSender: latest?.sender ?? data.thread.latestSender,
              latestMessageAt: latest?.createdAt ?? data.thread.latestMessageAt,
            }
          : thread,
      ),
    );
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const next = await refreshThreads();
        if (cancelled) return;
        const keepEmpty = window.localStorage.getItem(EMPTY_FOCUS_STORAGE_KEY) === "1";
        const chosen = keepEmpty ? null : pickActiveThread(next);
        const prefetch = next
          .filter((thread) => !thread.archived && thread.id !== chosen?.id)
          .map((thread) => loadFocus(thread.id).catch(() => undefined));
        if (chosen) {
          setActiveId(chosen.id);
          window.localStorage.setItem("ht-active-focus", chosen.id);
          window.localStorage.removeItem(EMPTY_FOCUS_STORAGE_KEY);
          void fetch(`/api/focus/${chosen.id}/view`, { method: "POST" }).catch(() => undefined);
          await loadFocus(chosen.id, chosen.hasUnreadPulse);
        } else {
          setActiveId(null);
          window.localStorage.removeItem("ht-active-focus");
        }
        void Promise.all(prefetch);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load Focus columns");
      } finally {
        if (!cancelled) setBooting(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadFocus, refreshThreads]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      void refreshThreads().catch(() => undefined);
      if (active?.id) void loadFocus(active.id).catch(() => undefined);
    }, 2500);
    return () => window.clearInterval(timer);
  }, [active?.id, loadFocus, refreshThreads]);

  useEffect(() => {
    const media = window.matchMedia("(max-width: 820px)");
    const sync = () => setIsMobile(media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    if (!isMobile) return;
    const pulsing = activeThreads.find((thread) => {
      if (!pulseClass(thread)) return false;
      const node = document.getElementById(`mobile-focus-${thread.id}`);
      if (!node) return true;
      const rect = node.getBoundingClientRect();
      return rect.left < 8 || rect.right > window.innerWidth - 8;
    });
    const target = pulsing
      ? document.getElementById(`mobile-focus-${pulsing.id}`)
      : active
        ? document.getElementById(`mobile-focus-${active.id}`)
        : null;
    target?.scrollIntoView({ inline: "center", block: "nearest", behavior: "smooth" });
    // Scroll only when the mobile pulse/active key changes, not on every poll.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mobileScrollKey]);

  useEffect(() => {
    if (isMobile || !active?.id) return;
    document.getElementById(`desktop-focus-${active.id}`)?.scrollIntoView({
      inline: "nearest",
      block: "nearest",
    });
  }, [active?.id, isMobile]);

  useEffect(() => {
    if (!lightbox) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setLightbox(null);
        return;
      }
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        setLightbox((current) =>
          current && current.index > 0 ? { ...current, index: current.index - 1 } : current,
        );
        return;
      }
      if (event.key === "ArrowRight") {
        event.preventDefault();
        setLightbox((current) =>
          current && current.index < current.images.length - 1
            ? { ...current, index: current.index + 1 }
            : current,
        );
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [lightbox]);

  const openLightbox = useCallback(
    (src: string) => {
      const gallery = active ? focusGalleryImages(messagesByFocus[active.id] ?? []) : [];
      setLightbox(openLightboxState(src, gallery));
    },
    [active, messagesByFocus],
  );

  function openFocus(thread: FocusThread) {
    setActiveId(thread.id);
    window.localStorage.setItem("ht-active-focus", thread.id);
    window.localStorage.removeItem(EMPTY_FOCUS_STORAGE_KEY);
    setError(null);
    setReplyTarget(null);
    void fetch(`/api/focus/${thread.id}/view`, { method: "POST" }).catch(() => undefined);
    void loadFocus(thread.id, true).catch(() => undefined);
    void refreshThreads().catch(() => undefined);
  }

  async function markActiveUnread() {
    if (!active) return;
    const focusId = active.id;
    try {
      const data = await readJson<{ thread: FocusThread }>(
        await fetch(`/api/focus/${focusId}/unread`, { method: "POST" }),
      );
      setThreads((current) =>
        current.map((thread) => (thread.id === data.thread.id ? data.thread : thread)),
      );
      setActiveId(null);
      window.localStorage.removeItem("ht-active-focus");
      window.localStorage.setItem(EMPTY_FOCUS_STORAGE_KEY, "1");
      setReplyTarget(null);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not mark this Focus column unread");
    }
  }

  async function addFocus() {
    try {
      const data = await readJson<{ thread: FocusThread }>(
        await fetch("/api/focus", { method: "POST" }),
      );
      await refreshThreads();
      openFocus(data.thread);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add a Focus column");
    }
  }

  async function openDeleteConfirm(thread: FocusThread) {
    setToast(null);
    try {
      const data = await readJson<FocusDetailResponse>(await fetch(`/api/focus/${thread.id}`));
      setDeleteTarget({
        thread: data.thread,
        messageCount: data.messageCount ?? data.messages.length,
      });
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Could not delete this Focus column");
    }
  }

  async function confirmDelete() {
    if (!deleteTarget || deleting) return;
    const target = deleteTarget.thread;
    const neighbor =
      active?.id === target.id
        ? activeThreads[activeThreads.findIndex((thread) => thread.id === target.id) + 1] ??
          activeThreads[activeThreads.findIndex((thread) => thread.id === target.id) - 1] ??
          null
        : null;
    setDeleting(true);
    try {
      await readJson<{ deleted: boolean }>(
        await fetch(`/api/focus/${target.id}`, { method: "DELETE" }),
      );
      setThreads((current) => current.filter((thread) => thread.id !== target.id));
      setMessagesByFocus((current) => {
        const next = { ...current };
        delete next[target.id];
        return next;
      });
      setDrafts((current) => {
        const next = { ...current };
        delete next[target.id];
        writeStoredDrafts(next);
        return next;
      });
      setDeleteTarget(null);
      if (active?.id === target.id) {
        if (neighbor) openFocus(neighbor);
        else {
          setActiveId(null);
          window.localStorage.removeItem("ht-active-focus");
          window.localStorage.setItem(EMPTY_FOCUS_STORAGE_KEY, "1");
        }
      }
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Could not delete this Focus column");
    } finally {
      setDeleting(false);
    }
  }

  async function patchActive(patch: Record<string, unknown>) {
    if (!active) return;
    const neighbor =
      patch.archived === true
        ? activeThreads[activeThreads.findIndex((thread) => thread.id === active.id) + 1] ??
          activeThreads[activeThreads.findIndex((thread) => thread.id === active.id) - 1]
        : null;
    const data = await readJson<{ thread: FocusThread }>(
      await fetch(`/api/focus/${active.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(patch),
      }),
    );
    setThreads((current) =>
      current.map((thread) => (thread.id === data.thread.id ? data.thread : thread)),
    );
    if (neighbor) openFocus(neighbor);
  }

  function updateDraft(value: string) {
    if (!active) return;
    const focusId = active.id;
    setDrafts((current) => {
      const next = { ...current };
      if (value) next[focusId] = value;
      else delete next[focusId];
      writeStoredDrafts(next);
      return next;
    });
  }

  function updatePending(focusId: string, updater: (current: PendingAttachment[]) => PendingAttachment[]) {
    setPendingByFocus((current) => ({
      ...current,
      [focusId]: updater(current[focusId] ?? []),
    }));
  }

  async function sendMessage(overrideContent?: string) {
    if (!active) return;
    const focusId = active.id;
    if (sendingRef.current[focusId]) return;
    const quickReply = typeof overrideContent === "string";
    const content = (quickReply ? overrideContent : draft).trim();
    const attachments = quickReply ? [] : (pendingByFocus[focusId] ?? []);
    if (!content && attachments.length === 0) return;

    sendingRef.current[focusId] = true;
    setSendingByFocus((current) => ({ ...current, [focusId]: true }));
    setError(null);

    const clientMessageId = crypto.randomUUID();
    const replySnapshot = quickReply ? null : replyTarget;
    const draftSnapshot = drafts[focusId] ?? "";
    const replyMessage = replySnapshot
      ? (messagesByFocus[focusId] ?? []).find((message) => message.id === replySnapshot.id)
      : null;
    const optimisticContent = replyMessage
      ? formatReplyContent(replyMessage, content)
      : content;
    const optimistic: ChatMessage = {
      id: `optimistic-${clientMessageId}`,
      focusId,
      sender: "user",
      content: optimisticContent,
      images: attachments.map((attachment) => attachment.previewUrl),
      commitSha: null,
      previewUrl: null,
      createdAt: new Date().toISOString(),
      clientMessageId,
      delivery: "sending",
      quickReplies: [],
    };

    setMessagesByFocus((current) => ({
      ...current,
      [focusId]: [...(current[focusId] ?? []), optimistic],
    }));
    setThreads((current) =>
      current.map((thread) =>
        thread.id === focusId
          ? {
              ...thread,
              awaitingDecision: false,
              latestSender: "user",
              latestMessageAt: new Date().toISOString(),
            }
          : thread,
      ),
    );
    if (!quickReply) {
      setDrafts((current) => {
        const next = { ...current };
        delete next[focusId];
        writeStoredDrafts(next);
        return next;
      });
      setPendingByFocus((current) => {
        const next = { ...current };
        delete next[focusId];
        return next;
      });
      setReplyTarget(null);
    }
    setScrollToBottomKey((current) => current + 1);

    try {
      const images = [];
      for (const attachment of attachments) {
        images.push(await uploadAttachment(focusId, attachment, () => undefined));
      }
      const data = await readJson<{
        message: ChatMessage;
        thread?: FocusThread;
        webhook?: { ok: boolean; queued?: boolean; status?: number; error?: string };
      }>(
        await fetch(`/api/focus/${focusId}/messages`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            content,
            images,
            replyToId: replySnapshot?.id,
            clientMessageId,
          }),
        }),
      );
      setMessagesByFocus((current) => {
        const withoutOptimistic = (current[focusId] ?? []).filter(
          (message) => message.clientMessageId !== clientMessageId,
        );
        const already = withoutOptimistic.some((message) => message.id === data.message.id);
        return {
          ...current,
          [focusId]: already
            ? withoutOptimistic
            : [...withoutOptimistic, { ...data.message, delivery: "sent" }],
        };
      });
      if (data.thread) {
        setThreads((current) =>
          current.map((thread) => (thread.id === data.thread?.id ? data.thread : thread)),
        );
      }
      attachments.forEach((attachment) => URL.revokeObjectURL(attachment.previewUrl));
      void fetch(`/api/focus/${focusId}/view`, { method: "POST" }).catch(() => undefined);
      void loadFocus(focusId).catch(() => undefined);
      void refreshThreads().catch(() => undefined);
      if (data.webhook && !data.webhook.ok) {
        const detail = data.webhook.error?.trim();
        setError(
          data.webhook.status
            ? `Webhook failed (HTTP ${data.webhook.status})${detail ? `: ${detail}` : ""}`
            : `Webhook failed${detail ? `: ${detail}` : ""}`,
        );
      }
    } catch (err) {
      setMessagesByFocus((current) => ({
        ...current,
        [focusId]: (current[focusId] ?? []).filter(
          (message) => message.clientMessageId !== clientMessageId,
        ),
      }));
      if (!quickReply) {
        setDrafts((current) => {
          const next = { ...current };
          if (draftSnapshot) next[focusId] = draftSnapshot;
          else delete next[focusId];
          writeStoredDrafts(next);
          return next;
        });
        setPendingByFocus((current) => ({
          ...current,
          [focusId]: attachments,
        }));
        setReplyTarget(replySnapshot);
      }
      setError(err instanceof Error ? err.message : "Could not send");
    } finally {
      sendingRef.current[focusId] = false;
      setSendingByFocus((current) => ({ ...current, [focusId]: false }));
    }
  }

  async function attachFiles(files: FileList | File[]) {
    if (!active) return;
    const focusId = active.id;
    const accepted: PendingAttachment[] = [];
    let oversized = false;
    try {
      for (const file of [...files].slice(0, MAX_ATTACHMENTS)) {
        const classified = classifyAttachmentFile(file);
        if (!classified) continue;
        if (classified.kind === "video") {
          if (file.size > MAX_VIDEO_BYTES) {
            oversized = true;
            continue;
          }
          accepted.push(pendingVideo(file, classified.contentType, classified.ext));
          continue;
        }
        accepted.push(await optimizeImage(file));
      }
      if (accepted.length) {
        updatePending(focusId, (current) => [...current, ...accepted].slice(0, MAX_ATTACHMENTS));
      }
      if (oversized) {
        setError("Video is too large — keep each clip under 50 MB.");
        return;
      }
      if (!accepted.length) {
        if (![...files].length) return;
        setError("Attach a PNG, JPEG, WebP, GIF, MP4, MOV, WebM, or M4V file");
        return;
      }
      setError(null);
    } catch (err) {
      accepted.forEach((item) => URL.revokeObjectURL(item.previewUrl));
      setError(err instanceof Error ? err.message : "Could not attach file");
    }
  }

  if (booting) return <div className="boot-state">Opening Hyper-Threads…</div>;

  const emptyWorkspace = (
    <div className="workspace-empty">
      <div>
        <p>
          {activeThreads.length
            ? isMobile
              ? "Select a Focus, or click + to start a new one."
              : "Select a Focus on the left, or click + to start a new one."
            : "No open Focus columns."}
        </p>
        {error ? <p className="workspace-empty-note">{error}</p> : null}
        <div className="workspace-empty-actions">
          {!activeThreads.length ? (
            <button className="preview-link" onClick={() => void addFocus()}>
              Add a Focus column
            </button>
          ) : null}
          <button className="archived-btn" onClick={() => setArchivedOpen(true)}>
            Archived
          </button>
          <a
            className="agents-link"
            href="https://cursor.com/agents"
            target="_blank"
            rel="noopener noreferrer"
          >
            Agents ↗
          </a>
        </div>
      </div>
    </div>
  );

  return (
    <div className="app-shell">
      {isMobile ? (
        <>
          <div className="mobile-tabs" id="mobile-focus-tabs">
            {activeThreads.map((thread) => (
              <button
                key={thread.id}
                id={`mobile-focus-${thread.id}`}
                className={`mobile-pill ${active && thread.id === active.id ? "active" : ""} ${pulseClass(thread)}`}
                onClick={() => openFocus(thread)}
                title={thread.title}
                aria-label={`Focus ${thread.number}: ${thread.title}`}
              >
                {thread.number}
              </button>
            ))}
            <button className="mobile-pill" onClick={() => void addFocus()}>
              +
            </button>
          </div>
          <div className="mobile-chat">
            {active ? (
              <ChatPane
                key={active.id}
                thread={active}
                messages={messages}
                webhookLinked={webhookLinked}
                sampleData={sampleData}
                draft={draft}
                pendingImages={pendingImages}
                sending={sending}
                error={error}
                editing={editing}
                onDraft={updateDraft}
                onEdit={setEditing}
                onPatch={patchActive}
                onArchiveOpen={() => setArchivedOpen(true)}
                onDelete={() => void openDeleteConfirm(active)}
                onTrackingChanged={() => {
                  void loadFocus(active.id).catch(() => undefined);
                  void refreshThreads().catch(() => undefined);
                }}
                onMarkUnread={() => void markActiveUnread()}
                onSend={() => void sendMessage()}
                onQuickReply={(value) => void sendMessage(value)}
                onFiles={(files) => void attachFiles(files)}
                onRemoveImage={(index) =>
                  updatePending(active.id, (current) => {
                    const removed = current[index];
                    if (removed) URL.revokeObjectURL(removed.previewUrl);
                    return current.filter((_, i) => i !== index);
                  })
                }
                onLightbox={openLightbox}
                scrollToBottomKey={scrollToBottomKey}
                replyTarget={replyTarget}
                botProfile={botProfile}
                activityNow={activityNow}
                onReply={(message) =>
                  setReplyTarget({
                    id: message.id,
                    sender: message.sender,
                    snippet: replySnippet(message),
                  })
                }
                onCancelReply={() => setReplyTarget(null)}
              />
            ) : (
              emptyWorkspace
            )}
          </div>
        </>
      ) : (
        <div className="accordion">
          {activeThreads.map((thread) =>
            active && thread.id === active.id ? (
              <section key={thread.id} id={`desktop-focus-${thread.id}`} className="pane expanded">
                <ChatPane
                  key={thread.id}
                  thread={thread}
                  messages={messages}
                  webhookLinked={webhookLinked}
                  sampleData={sampleData}
                  draft={draft}
                  pendingImages={pendingImages}
                  sending={sending}
                  error={error}
                  editing={editing}
                  onDraft={updateDraft}
                  onEdit={setEditing}
                  onPatch={patchActive}
                  onArchiveOpen={() => setArchivedOpen(true)}
                  onDelete={() => void openDeleteConfirm(thread)}
                  onTrackingChanged={() => {
                    void loadFocus(thread.id).catch(() => undefined);
                    void refreshThreads().catch(() => undefined);
                  }}
                  onMarkUnread={() => void markActiveUnread()}
                  onSend={() => void sendMessage()}
                  onQuickReply={(value) => void sendMessage(value)}
                  onFiles={(files) => void attachFiles(files)}
                  onRemoveImage={(index) =>
                    updatePending(active.id, (current) => {
                      const removed = current[index];
                      if (removed) URL.revokeObjectURL(removed.previewUrl);
                      return current.filter((_, i) => i !== index);
                    })
                  }
                  onLightbox={openLightbox}
                  scrollToBottomKey={scrollToBottomKey}
                  replyTarget={replyTarget}
                  botProfile={botProfile}
                  activityNow={activityNow}
                  onReply={(message) =>
                    setReplyTarget({
                      id: message.id,
                      sender: message.sender,
                      snippet: replySnippet(message),
                    })
                  }
                  onCancelReply={() => setReplyTarget(null)}
                />
              </section>
            ) : (
              <section key={thread.id} className={`pane collapsed ${pulseClass(thread)}`}>
                <button
                  className="strip-button"
                  onClick={() => openFocus(thread)}
                  aria-label={`Open Focus ${thread.number}: ${thread.title}`}
                >
                  <span className="strip-number">{thread.number}</span>
                  <span className="strip-title">{thread.title}</span>
                  <span
                    className={`strip-status-block${
                      spineSignals(thread, activityNow).buildRunning &&
                      (spineSignals(thread, activityNow).pendingDecision ||
                        spineSignals(thread, activityNow).replying)
                        ? " dual"
                        : ""
                    }`}
                  >
                    <SpineActivity thread={thread} profile={botProfile} now={activityNow} />
                    <span className={`strip-status ${spineStatusClass(thread, activityNow)}`}>
                      {spineLabel(thread, activityNow)}
                    </span>
                  </span>
                </button>
              </section>
            ),
          )}
          {!active ? <section className="pane expanded">{emptyWorkspace}</section> : null}
          <section className="pane add-strip">
            <button className="add-button" onClick={() => void addFocus()} aria-label="Add Focus column">
              <span className="strip-number">+</span>
            </button>
          </section>
        </div>
      )}

      {archivedOpen ? (
        <div className="drawer-backdrop" onClick={() => setArchivedOpen(false)}>
          <aside className="drawer" onClick={(event) => event.stopPropagation()}>
            <h2>Archived slices</h2>
            {archivedThreads.length === 0 ? <p>No archived Focus columns yet.</p> : null}
            {archivedThreads.map((thread) => (
              <div key={thread.id} className="archived-item">
                <div>
                  <strong>
                    {thread.number}. {thread.title}
                  </strong>
                  <div>{thread.branch}</div>
                </div>
                <div className="archived-actions">
                  <button
                    className="archive-btn"
                    onClick={() =>
                      void fetch(`/api/focus/${thread.id}`, {
                        method: "PATCH",
                        headers: { "content-type": "application/json" },
                        body: JSON.stringify({ archived: false }),
                      }).then(async () => {
                        await refreshThreads();
                        setArchivedOpen(false);
                        openFocus(thread);
                      })
                    }
                  >
                    Restore
                  </button>
                  <button
                    type="button"
                    className="archive-btn danger-btn"
                    onClick={() => void openDeleteConfirm(thread)}
                  >
                    {DELETE_FOCUS_MENU_LABEL}
                  </button>
                </div>
              </div>
            ))}
          </aside>
        </div>
      ) : null}

      {deleteTarget ? (
        <div
          className="confirm-backdrop"
          onClick={() => {
            if (!deleting) setDeleteTarget(null);
          }}
        >
          <div
            className="confirm-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-focus-title"
            onClick={(event) => event.stopPropagation()}
          >
            <p id="delete-focus-title">
              {deleteFocusConfirmText(deleteTarget.thread, deleteTarget.messageCount)}
            </p>
            {deleteFocusIsActive(deleteTarget.thread, activityNow) ? (
              <p className="confirm-warning">{deleteFocusActiveWarning()}</p>
            ) : null}
            <div className="confirm-actions">
              <button
                type="button"
                className="archive-btn"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="danger-btn confirm-delete"
                disabled={deleting}
                onClick={() => void confirmDelete()}
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {toast ? (
        <div className="toast" role="status">
          {toast}
        </div>
      ) : null}

      {lightbox ? (
        <div
          className="lightbox"
          role="dialog"
          aria-modal="true"
          aria-label="Image preview"
          onClick={() => setLightbox(null)}
        >
          <button
            type="button"
            className="lightbox-close"
            aria-label="Close image"
            onClick={() => setLightbox(null)}
          >
            ×
          </button>
          {lightbox.images.length > 1 && lightbox.index > 0 ? (
            <button
              type="button"
              className="lightbox-nav prev"
              aria-label="Previous image"
              onClick={(event) => {
                event.stopPropagation();
                setLightbox((current) =>
                  current && current.index > 0 ? { ...current, index: current.index - 1 } : current,
                );
              }}
            >
              ‹
            </button>
          ) : null}
          {lightbox.images.length > 1 && lightbox.index < lightbox.images.length - 1 ? (
            <button
              type="button"
              className="lightbox-nav next"
              aria-label="Next image"
              onClick={(event) => {
                event.stopPropagation();
                setLightbox((current) =>
                  current && current.index < current.images.length - 1
                    ? { ...current, index: current.index + 1 }
                    : current,
                );
              }}
            >
              ›
            </button>
          ) : null}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={lightbox.images[lightbox.index]}
            alt="Full size attachment"
            onClick={(event) => {
              event.stopPropagation();
              const rect = event.currentTarget.getBoundingClientRect();
              const goNext = event.clientX >= rect.left + rect.width / 2;
              setLightbox((current) => {
                if (!current) return current;
                if (goNext) {
                  return current.index < current.images.length - 1
                    ? { ...current, index: current.index + 1 }
                    : current;
                }
                return current.index > 0 ? { ...current, index: current.index - 1 } : current;
              });
            }}
          />
          {lightbox.images.length > 1 ? (
            <div className="lightbox-counter">
              {lightbox.index + 1} / {lightbox.images.length}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function ChatPane(props: {
  thread: FocusThread;
  messages: ChatMessage[];
  webhookLinked: boolean;
  sampleData: boolean;
  draft: string;
  pendingImages: PendingAttachment[];
  sending: boolean;
  error: string | null;
  editing: "title" | "branch" | null;
  onDraft: (value: string) => void;
  onEdit: (value: "title" | "branch" | null) => void;
  onPatch: (patch: Record<string, unknown>) => Promise<void>;
  onArchiveOpen: () => void;
  onDelete: () => void;
  onTrackingChanged: () => void;
  onMarkUnread: () => void;
  onSend: () => void;
  onQuickReply: (value: string) => void;
  onFiles: (files: FileList | File[]) => void;
  onRemoveImage: (index: number) => void;
  onLightbox: (src: string) => void;
  scrollToBottomKey: number;
  replyTarget: ReplyTarget | null;
  botProfile: BotProfile;
  activityNow: number;
  onReply: (message: ChatMessage) => void;
  onCancelReply: () => void;
}) {
  const { thread } = props;
  const listRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const userScrolledRef = useRef(false);
  const hasScrolledForVisitRef = useRef(false);
  const programmaticScrollRef = useRef(false);
  const pendingAutoScrollRef = useRef<number[]>([]);
  const visitFocusIdRef = useRef(thread.id);
  const lastMessageIdByFocus = useRef<Record<string, string | null>>({});
  const lastScrollKey = useRef(props.scrollToBottomKey);
  const [showJump, setShowJump] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [trackingOpen, setTrackingOpen] = useState(false);
  const [trackingTable, setTrackingTable] = useState<TrackingTable | null>(null);
  const [trackingPending, setTrackingPending] = useState(false);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const trackingWrapRef = useRef<HTMLDivElement>(null);
  const [trackingTop, setTrackingTop] = useState(72);
  const moreRef = useRef<HTMLDivElement>(null);
  const clockMinute = useSyncExternalStore(
    subscribeMessageClock,
    messageClockSnapshot,
    messageClockServerSnapshot,
  );
  const nowMs = clockMinute > 0 ? clockMinute * 60_000 : 0;

  const cancelPendingAutoScroll = useCallback(() => {
    for (const id of pendingAutoScrollRef.current) {
      window.clearTimeout(id);
      window.cancelAnimationFrame(id);
    }
    pendingAutoScrollRef.current = [];
  }, []);

  const markUserScrolled = useCallback(() => {
    userScrolledRef.current = true;
    cancelPendingAutoScroll();
  }, [cancelPendingAutoScroll]);

  const scrollLatestForVisit = useCallback((force = false) => {
    if (!force && userScrolledRef.current) return;
    const node = listRef.current;
    if (!node) return;
    programmaticScrollRef.current = true;
    scrollLatestToTop(node);
    hasScrolledForVisitRef.current = true;
    setShowJump(false);
    window.requestAnimationFrame(() => {
      programmaticScrollRef.current = false;
    });
  }, []);

  const scheduleVisitScroll = useCallback(() => {
    if (userScrolledRef.current) return;
    cancelPendingAutoScroll();
    scrollLatestForVisit();
    const frame = window.requestAnimationFrame(() => {
      if (!userScrolledRef.current) scrollLatestForVisit();
    });
    const timer = window.setTimeout(() => {
      if (!userScrolledRef.current) scrollLatestForVisit();
    }, 80);
    pendingAutoScrollRef.current.push(frame, timer);
  }, [cancelPendingAutoScroll, scrollLatestForVisit]);

  const jumpToLatest = useCallback(() => {
    userScrolledRef.current = false;
    cancelPendingAutoScroll();
    scrollLatestForVisit(true);
  }, [cancelPendingAutoScroll, scrollLatestForVisit]);

  useEffect(() => {
    visitFocusIdRef.current = thread.id;
    userScrolledRef.current = false;
    hasScrolledForVisitRef.current = false;
    cancelPendingAutoScroll();
    queueMicrotask(() => setShowJump(false));
    return () => cancelPendingAutoScroll();
  }, [cancelPendingAutoScroll, thread.id]);

  useEffect(() => {
    const lastId = props.messages.at(-1)?.id ?? null;
    const sendRequested = lastScrollKey.current !== props.scrollToBottomKey;
    const seenFocus = Object.prototype.hasOwnProperty.call(lastMessageIdByFocus.current, thread.id);
    const previousLastId = lastMessageIdByFocus.current[thread.id] ?? null;
    const newMessage = seenFocus && previousLastId !== lastId && lastId !== null;
    const visitChanged = visitFocusIdRef.current !== thread.id;

    if (visitChanged) {
      visitFocusIdRef.current = thread.id;
      userScrolledRef.current = false;
      hasScrolledForVisitRef.current = false;
    }

    if (sendRequested) {
      userScrolledRef.current = false;
      hasScrolledForVisitRef.current = false;
      scheduleVisitScroll();
    } else if (!hasScrolledForVisitRef.current && props.messages.length > 0) {
      scheduleVisitScroll();
    } else if (newMessage && !userScrolledRef.current) {
      scheduleVisitScroll();
    } else if (newMessage) {
      setShowJump(true);
    }

    lastMessageIdByFocus.current[thread.id] = lastId;
    lastScrollKey.current = props.scrollToBottomKey;
  }, [props.messages, props.scrollToBottomKey, scheduleVisitScroll, thread.id]);

  useEffect(() => {
    const node = listRef.current;
    if (!node) return;
    const onUserScrollIntent = () => markUserScrolled();
    const onPointerDown = (event: PointerEvent) => {
      const rect = node.getBoundingClientRect();
      if (event.clientX >= rect.left + node.clientWidth - 2) markUserScrolled();
    };
    const onScroll = () => {
      if (programmaticScrollRef.current) return;
      const top = latestMessageTopDelta(node);
      if (top == null) return;
      if (Math.abs(top) > 2) markUserScrolled();
    };
    node.addEventListener("wheel", onUserScrollIntent, { passive: true });
    node.addEventListener("touchmove", onUserScrollIntent, { passive: true });
    node.addEventListener("pointerdown", onPointerDown);
    node.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      node.removeEventListener("wheel", onUserScrollIntent);
      node.removeEventListener("touchmove", onUserScrollIntent);
      node.removeEventListener("pointerdown", onPointerDown);
      node.removeEventListener("scroll", onScroll);
    };
  }, [markUserScrolled, thread.id]);

  useEffect(() => {
    const node = listRef.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      syncLatestSpacer(node);
      if (!userScrolledRef.current && hasScrolledForVisitRef.current) {
        scrollLatestForVisit();
      }
    });
    observer.observe(node);
    for (const child of node.children) observer.observe(child);
    return () => observer.disconnect();
  }, [props.messages, scrollLatestForVisit, thread.id]);

  useEffect(() => {
    if (!props.replyTarget) return;
    composerRef.current?.focus();
  }, [props.replyTarget]);

  useEffect(() => {
    if (!moreOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!moreRef.current?.contains(event.target as Node)) setMoreOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMoreOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [moreOpen]);

  useEffect(() => {
    const node = composerRef.current;
    resizeComposer(node);
    const frame = window.requestAnimationFrame(() => resizeComposer(node));
    if (!node || typeof ResizeObserver === "undefined") {
      return () => window.cancelAnimationFrame(frame);
    }
    const observer = new ResizeObserver(() => resizeComposer(node));
    observer.observe(node.parentElement ?? node);
    return () => {
      window.cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [props.draft, thread.id]);

  function jumpToMessage(id: string) {
    const node = listRef.current?.querySelector(`[data-message-id="${id}"]`);
    node?.scrollIntoView({ behavior: "smooth", block: "center" });
    setHighlightId(id);
    window.setTimeout(() => {
      setHighlightId((current) => (current === id ? null : current));
    }, 1600);
  }

  useEffect(() => {
    if (!trackingOpen) return;
    const onPointer = (event: PointerEvent) => {
      if (!trackingWrapRef.current?.contains(event.target as Node)) setTrackingOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setTrackingOpen(false);
    };
    const onResize = () => placeTrackingPanel();
    window.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", onResize);
    };
  }, [trackingOpen]);

  function placeTrackingPanel() {
    const header = trackingWrapRef.current?.closest(".chat-header");
    if (!header) return;
    setTrackingTop(Math.round(header.getBoundingClientRect().bottom + 8));
  }

  async function openTrackingTable() {
    placeTrackingPanel();
    const data = await readJson<{ table: TrackingTable | null }>(
      await fetch(`/api/focus/${thread.id}/tracking`),
    );
    if (!data.table) return;
    setTrackingTable(data.table);
    setTrackingOpen(true);
    const seen = await readJson<{ table: TrackingTable }>(
      await fetch(`/api/focus/${thread.id}/tracking`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ seen: true }),
      }),
    );
    setTrackingTable(seen.table);
    props.onTrackingChanged();
  }

  async function requestTrackingTable() {
    if (trackingPending) return;
    setTrackingPending(true);
    try {
      await readJson<{ pending?: boolean }>(
        await fetch(`/api/focus/${thread.id}/tracking`, { method: "POST" }),
      );
      props.onTrackingChanged();
    } catch {
      setTrackingPending(false);
    }
  }

  return (
    <div
      className="chat-pane"
      onDragOver={(event) => {
        if ([...event.dataTransfer.types].includes("Files")) event.preventDefault();
      }}
      onDrop={(event) => {
        if (!event.dataTransfer.files.length) return;
        event.preventDefault();
        props.onFiles(event.dataTransfer.files);
      }}
    >
      <header className="chat-header">
        <span className="focus-kicker">Focus {thread.number}</span>
        {props.editing === "title" ? (
          <input
            className="title-input inline-edit"
            defaultValue={thread.title}
            autoFocus
            onBlur={(event) => {
              props.onEdit(null);
              void props.onPatch({ title: event.target.value });
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") (event.target as HTMLInputElement).blur();
            }}
          />
        ) : (
          <button className="title-input" onClick={() => props.onEdit("title")}>
            {thread.title}
          </button>
        )}
        {spineSignals(thread, props.activityNow).botActive ? (
          <span
            className="bot-work-pill"
            title={botActivitySentence(
              props.botProfile.botName,
              spineSignals(thread, props.activityNow).replying,
              spineSignals(thread, props.activityNow).botWorking,
              thread.botWorkingNote,
            )}
          >
            <BotAvatar
              src={props.botProfile.avatarUrl}
              size={20}
              label={botActivitySentence(
                props.botProfile.botName,
                spineSignals(thread, props.activityNow).replying,
                spineSignals(thread, props.activityNow).botWorking,
                thread.botWorkingNote,
              )}
            />
            <span className="bot-work-pill-text">
              {truncateLabel(
                botPillLabel(
                  spineSignals(thread, props.activityNow).botWorking,
                  thread.botWorkingNote,
                ),
              )}
            </span>
          </span>
        ) : null}
        {thread.previewUrl ? (
          <a className="preview-link" href={thread.previewUrl} target="_blank" rel="noopener noreferrer">
            Live Preview
          </a>
        ) : null}
        {thread.agentUrl ? (
          <a
            className={`agent-link${thread.buildRunning ? " working" : ""}`}
            href={thread.agentUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            {thread.buildRunning ? <AgentSpinner /> : null}
            Build Agent ↗
          </a>
        ) : null}
        <div className="tracking-wrap" ref={trackingWrapRef}>
          {thread.tracking ? (
            <button
              type="button"
              className={`tracking-btn${trackingHasUnseenUpdate(thread.tracking.updatedAt, thread.tracking.seenAt) ? " pulse-ready" : ""}`}
              aria-expanded={trackingOpen}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation();
                if (trackingOpen) {
                  setTrackingOpen(false);
                  return;
                }
                void openTrackingTable().catch(() => undefined);
              }}
            >
              <TrackingTableIcon />
              Tracking table
              <span aria-hidden="true">{trackingOpen ? "▴" : "▾"}</span>
            </button>
          ) : (
            <button
              type="button"
              className="tracking-btn"
              disabled={(trackingPending && !thread.tracking) || thread.archived}
              onClick={() => void requestTrackingTable()}
            >
              <TrackingTableIcon />
              {trackingPending && !thread.tracking ? "Creating tracking table…" : "Create tracking table"}
            </button>
          )}
          {trackingOpen && trackingTable ? (
            <div
              className="tracking-panel"
              role="dialog"
              aria-label={trackingTable.title || "Tracking table"}
              style={{ top: trackingTop }}
            >
              <div className="tracking-panel-head">
                <h2>{trackingTable.title || "Tracking table"}</h2>
                <p className="tracking-updated">Updated {formatEdmontonTime(trackingTable.updatedAt)}</p>
                <button
                  type="button"
                  className="tracking-close"
                  aria-label="Close tracking table"
                  onClick={(event) => {
                    event.stopPropagation();
                    setTrackingOpen(false);
                  }}
                >
                  ×
                </button>
              </div>
              <div className="tracking-scroll">
                <table className="tracking-table">
                  <colgroup>
                    <col style={{ width: 110 }} />
                    {trackingTable.columns.map((column) => (
                      <col key={column.key} style={{ width: trackingColumnWidth(column, trackingTable.columns) }} />
                    ))}
                  </colgroup>
                  <thead>
                    <tr>
                      <th>Status</th>
                      {trackingTable.columns.map((column) => (
                        <th key={column.key}>{column.label}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {trackingTable.rows.map((row) => (
                      <tr
                        key={row.id}
                        className={`tracking-row ${row.status}${row.messageId ? " linked" : ""}`}
                        onClick={() => {
                          if (!row.messageId) return;
                          setTrackingOpen(false);
                          jumpToMessage(row.messageId);
                        }}
                      >
                        <td>
                          <span className="tracking-cell">
                            <span className={`tracking-pill ${row.status}`}>
                              {trackingStatusLabel(row.status)}
                            </span>
                          </span>
                        </td>
                        {trackingTable.columns.map((column) => (
                          <td key={column.key}>
                            <span className="tracking-cell">
                              {isTrackingUpdatedColumn(column)
                                ? formatEdmontonTime(trackingRowUpdatedAt(row.updatedAt, trackingTable.updatedAt))
                                : (row.cells[column.key] ?? "")}
                            </span>
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="tracking-cards">
                  {trackingTable.rows.map((row) => {
                    const numberColumn = trackingTable.columns.find(isTrackingNumberColumn);
                    return (
                      <article
                        key={row.id}
                        className={`tracking-card tracking-row ${row.status}${row.messageId ? " linked" : ""}`}
                        onClick={() => {
                          if (!row.messageId) return;
                          setTrackingOpen(false);
                          jumpToMessage(row.messageId);
                        }}
                      >
                        <div className="tracking-card-top">
                          <span className={`tracking-pill ${row.status}`}>
                            {trackingStatusLabel(row.status)}
                          </span>
                          {numberColumn ? <span>{row.cells[numberColumn.key] ?? ""}</span> : null}
                        </div>
                        {trackingTable.columns
                          .filter((column) => !isTrackingNumberColumn(column))
                          .map((column) => (
                            <div key={column.key} className="tracking-card-field">
                              <span>{column.label}</span>
                              <strong>
                                {isTrackingUpdatedColumn(column)
                                  ? formatEdmontonTime(trackingRowUpdatedAt(row.updatedAt, trackingTable.updatedAt))
                                  : (row.cells[column.key] ?? "")}
                              </strong>
                            </div>
                          ))}
                      </article>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : null}
        </div>
        <button
          className="archive-btn"
          onClick={() => void props.onPatch({ archived: !thread.archived })}
        >
          {thread.archived ? "Restore" : "Archive"}
        </button>
        <button
          type="button"
          className="unread-btn"
          onClick={props.onMarkUnread}
        >
          Mark unread
        </button>
        <div className="header-more" ref={moreRef}>
          <button
            type="button"
            className="more-btn"
            aria-label="More options"
            aria-expanded={moreOpen}
            aria-haspopup="menu"
            onClick={() => setMoreOpen((open) => !open)}
          >
            ⋯
          </button>
          {moreOpen ? (
            <div className="header-menu" role="menu">
              <div className="header-menu-info">
                <div className={`header-menu-status ${spineStatusClass(thread, props.activityNow)}`}>
                  {thread.buildRunning ? (
                    <AgentSpinner />
                  ) : (
                    <span className={`status-dot ${spineStatusClass(thread, props.activityNow)}`} />
                  )}
                  <span>
                    Status:{" "}
                    {spineLabel(thread, props.activityNow)}
                  </span>
                </div>
                {thread.commitSha ? (
                  <div className="header-menu-meta commit">Commit: {thread.commitSha.slice(0, 7)}</div>
                ) : null}
                {thread.filesChanged != null ? (
                  <div className="header-menu-meta">{thread.filesChanged} files</div>
                ) : null}
                <button
                  type="button"
                  className="header-menu-item header-menu-branch"
                  role="menuitem"
                  title="Copy branch"
                  onClick={() => {
                    void navigator.clipboard?.writeText(thread.branch);
                  }}
                >
                  Branch: {thread.branch}
                </button>
              </div>
              <div className="header-menu-divider" />
              <button
                type="button"
                className="header-menu-item"
                role="menuitem"
                onClick={() => {
                  setMoreOpen(false);
                  props.onArchiveOpen();
                }}
              >
                Archived
              </button>
              <button
                type="button"
                className="header-menu-item header-menu-danger"
                role="menuitem"
                onClick={() => {
                  setMoreOpen(false);
                  props.onDelete();
                }}
              >
                {DELETE_FOCUS_MENU_LABEL}
              </button>
              <a
                className="header-menu-item"
                role="menuitem"
                href="https://cursor.com/agents"
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => setMoreOpen(false)}
              >
                Agents ↗
              </a>
            </div>
          ) : null}
        </div>
        {props.sampleData ? (
          <div className="webhook-note">
            Sample data — add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Secrets
          </div>
        ) : null}
        {!props.webhookLinked ? (
          <div className="webhook-note">
            Webhook not linked yet — add BOT_WEBHOOK_URL and BOT_WEBHOOK_SIGNING_SECRET in Secrets
          </div>
        ) : null}
        {props.error ? <div className="webhook-note">{props.error}</div> : null}
      </header>

      <div className="message-list-wrap">
        <div className="message-list" ref={listRef}>
        {props.messages.map((message, index) => {
          const reply = parseReplyContent(message.content);
          const body = reply ? reply.body : message.content;
          const isLatest = index === props.messages.length - 1;
          const quickReplies = message.sender === "bot" ? (message.quickReplies ?? []) : [];
          const quickRepliesEnabled = isLatest && !props.sending;
          const replyButton = (
            <button
              type="button"
              className="reply-btn"
              title="Reply"
              aria-label={`Reply to ${message.sender === "bot" ? "Grok Bot" : "your message"}`}
              onClick={() => props.onReply(message)}
            >
              <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
                <path
                  d="M9 7H5v4"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d="M5 11c0 5 4 8 10 8h4"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                />
              </svg>
            </button>
          );
          const stamp = formatMessageTimestamp(message.createdAt, nowMs);
          return (
          <div
            key={message.id}
            className={`message-stack ${message.sender}${highlightId === message.id ? " tracking-highlight" : ""}`}
            data-message-id={message.id}
          >
          <div className={`message-row ${message.sender}`}>
          {message.sender === "user" ? replyButton : null}
          <div className="message-body">
          {message.delivery === "sending" ? (
            <span className="message-sending">Sending…</span>
          ) : stamp ? (
            <time className="message-time" dateTime={stamp.dateTime} title={stamp.title}>
              {stamp.label}
            </time>
          ) : null}
          <article className={`bubble ${message.sender}`}>
            <span className="bubble-label">
              {message.sender === "bot" ? "Grok Bot" : "Me"}
            </span>
            {reply ? (
              <button
                type="button"
                className="reply-quote"
                onClick={() => {
                  if (reply.replyToId) jumpToMessage(reply.replyToId);
                }}
              >
                <strong>Replying to {reply.senderLabel}</strong>
                <span>{reply.snippet}</span>
              </button>
            ) : null}
            {body ? (
              <div className="markdown">
                <ReactMarkdown
                  remarkPlugins={[remarkGfm]}
                  components={{
                    a: ({ href, children }) => {
                      const safe = safeHref(href);
                      if (!safe) return <span>{children}</span>;
                      return (
                        <a href={safe} target="_blank" rel="noopener noreferrer">
                          {children}
                        </a>
                      );
                    },
                    img: ({ src, alt }) => {
                      const inline = typeof src === "string" ? inlineImageSrc(src) : undefined;
                      if (inline) {
                        return (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={inline} alt={alt || ""} onClick={() => props.onLightbox(inline)} />
                        );
                      }
                      const href = typeof src === "string" ? safeHref(src) : undefined;
                      if (!href) return <span>{alt || "image"}</span>;
                      return (
                        <a href={href} target="_blank" rel="noopener noreferrer">
                          {alt || href}
                        </a>
                      );
                    },
                  }}
                >
                  {body}
                </ReactMarkdown>
              </div>
            ) : null}
            {message.images.length ? (
              <div className="thumbs">
                {message.images.map((src) => {
                  const inline = inlineAttachmentSrc(src);
                  if (inline && isVideoAttachmentUrl(src)) {
                    return (
                      <div key={src} className="video-attachment">
                        <video controls playsInline preload="metadata" src={inline} />
                        <a href={inline} target="_blank" rel="noopener noreferrer">
                          Open video
                        </a>
                      </div>
                    );
                  }
                  if (inline) {
                    return (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        key={src}
                        src={inline}
                        alt=""
                        onClick={() => props.onLightbox(inline)}
                      />
                    );
                  }
                  const href = safeHref(src);
                  if (!href) return null;
                  return (
                    <a key={src} href={href} target="_blank" rel="noopener noreferrer">
                      {isVideoAttachmentUrl(src) ? "Video link" : "Image link"}
                    </a>
                  );
                })}
              </div>
            ) : null}
            {message.commitSha || message.previewUrl ? (
              <div className="meta-card">
                {message.commitSha ? <span>Commit {message.commitSha.slice(0, 7)}</span> : null}
                {message.previewUrl ? (
                  <a href={message.previewUrl} target="_blank" rel="noopener noreferrer">
                    Live preview
                  </a>
                ) : null}
              </div>
            ) : null}
          </article>
          {quickReplies.length ? (
            <div className="quick-replies" role="group" aria-label="Quick replies">
              {quickReplies.map((option) => (
                <button
                  key={`${message.id}-${option.label}-${option.value}`}
                  type="button"
                  className={`quick-reply ${option.style === "primary" ? "primary" : "default"}${
                    quickRepliesEnabled ? "" : " spent"
                  }`}
                  disabled={!quickRepliesEnabled}
                  onClick={() => {
                    if (!quickRepliesEnabled) return;
                    props.onQuickReply(option.value || option.label);
                  }}
                >
                  {option.label}
                </button>
              ))}
            </div>
          ) : null}
          </div>
          {message.sender === "bot" ? replyButton : null}
          </div>
          </div>
          );
        })}
        {spineSignals(thread, props.activityNow).botActive ? (
          <div className="working-pill">
            <BotAvatar
              src={props.botProfile.avatarUrl}
              size={24}
              label={botActivitySentence(
                props.botProfile.botName,
                spineSignals(thread, props.activityNow).replying,
                spineSignals(thread, props.activityNow).botWorking,
                thread.botWorkingNote,
              )}
            />
            {botActivitySentence(
              props.botProfile.botName,
              spineSignals(thread, props.activityNow).replying,
              spineSignals(thread, props.activityNow).botWorking,
              thread.botWorkingNote,
            )}
          </div>
        ) : null}
        <div data-latest-spacer="" aria-hidden="true" />
        </div>
        {showJump ? (
          <button type="button" className="new-message-pill" onClick={jumpToLatest}>
            New message ↓
          </button>
        ) : null}
      </div>

      {props.pendingImages.length ? (
        <div className="pending-images">
          {props.pendingImages.map((attachment, index) => {
            const inline = inlineAttachmentSrc(attachment.previewUrl);
            if (!inline) return null;
            return (
              <div
                key={attachment.previewUrl}
                className={`pending-chip ${attachment.kind}`}
              >
                {attachment.kind === "video" ? (
                  <>
                    <video src={inline} muted playsInline preload="metadata" />
                    <span>{attachment.name}</span>
                  </>
                ) : (
                  <button
                    type="button"
                    className="pending-thumb"
                    aria-label="Preview image"
                    onClick={() => props.onLightbox(inline)}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={inline} alt="Pending attachment" />
                  </button>
                )}
                {attachment.kind === "image" ? (
                  <button
                    type="button"
                    className="pending-expand"
                    aria-label="Expand image"
                    onClick={(event) => {
                      event.stopPropagation();
                      props.onLightbox(inline);
                    }}
                  >
                    <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
                      <path
                        d="M9 4H4v5M15 4h5v5M9 20H4v-5M20 15v5h-5"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </button>
                ) : null}
                <button
                  type="button"
                  className="pending-remove"
                  aria-label="Remove attachment"
                  disabled={props.sending}
                  onClick={(event) => {
                    event.stopPropagation();
                    props.onRemoveImage(index);
                  }}
                >
                  ×
                </button>
                {attachment.progress !== null ? (
                  <span className="upload-progress" aria-label={`Uploading ${attachment.progress}%`}>
                    <span className="upload-spinner" />
                    {attachment.progress}%
                  </span>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}

      <div className="composer-wrap">
        {props.replyTarget ? (
          <div className="reply-bar">
            <div>
              <strong>Replying to {replySenderLabel(props.replyTarget.sender)}</strong>
              <span>{props.replyTarget.snippet}</span>
            </div>
            <button
              type="button"
              className="reply-cancel"
              onClick={props.onCancelReply}
              aria-label="Cancel reply"
            >
              ×
            </button>
          </div>
        ) : null}
        <form
          className="composer"
          onSubmit={(event) => {
            event.preventDefault();
          }}
        >
          <textarea
            ref={composerRef}
            rows={1}
            placeholder="chat"
            enterKeyHint="enter"
            value={props.draft}
            onChange={(event) => {
              props.onDraft(event.target.value);
              resizeComposer(event.target);
            }}
            onPaste={(event) => {
              const files = [...event.clipboardData.files];
              if (files.some((file) => classifyAttachmentFile(file))) {
                event.preventDefault();
                props.onFiles(files);
              }
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape" && props.replyTarget) {
                event.preventDefault();
                props.onCancelReply();
              }
            }}
          />
          <input
            ref={fileRef}
            type="file"
            accept={FILE_ACCEPT}
            hidden
            multiple
            onChange={(event) => {
              if (event.target.files) props.onFiles(event.target.files);
              event.target.value = "";
            }}
          />
          <button
            type="button"
            className="icon-btn"
            onClick={() => fileRef.current?.click()}
            aria-label="Attach image or video"
          >
            +
          </button>
          <button
            type="button"
            className="send-btn"
            disabled={props.sending}
            aria-label={props.sending ? "Sending" : "Send"}
            onPointerDown={(event) => {
              event.preventDefault();
            }}
            onClick={() => props.onSend()}
          >
            ↑
          </button>
        </form>
      </div>
    </div>
  );
}
