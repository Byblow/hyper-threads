import { randomUUID } from "node:crypto";
import { localSql, localTransaction } from "./local-store";
import { isDemoMode, supabaseConfigured, supabaseRest } from "./supabase";
import type { DataStage } from "./stage";
import { parseImages, parseQuickReplies, safeHttpUrl, isFocusStatus } from "./validate";
import { effectiveBuildRunning } from "./focus-activity";
import { listTrackingSummaries } from "./tracking-store";
import type { ChatMessage, FocusStatus, FocusThread, MessageSender, QuickReply } from "./types";

type ThreadRow = {
  id: string;
  number: number;
  title: string;
  branch: string;
  status: string;
  preview_url: string | null;
  agent_url?: string | null;
  commit_sha: string | null;
  files_changed: number | null;
  has_unread_pulse: boolean;
  build_running?: boolean | null;
  build_started_at?: string | Date | null;
  bot_working_until?: string | Date | null;
  bot_working_note?: string | null;
  archived: boolean;
  last_viewed_at: string | Date | null;
  created_at: string | Date;
  updated_at: string | Date;
};

const THREAD_COLUMNS =
  "id, number, title, branch, status, preview_url, agent_url, commit_sha, files_changed, has_unread_pulse, build_running, build_started_at, bot_working_until, bot_working_note, archived, last_viewed_at, created_at, updated_at";
const THREAD_COLUMNS_BUILD =
  "id, number, title, branch, status, preview_url, agent_url, commit_sha, files_changed, has_unread_pulse, build_running, build_started_at, archived, last_viewed_at, created_at, updated_at";
const THREAD_COLUMNS_LEGACY =
  "id, number, title, branch, status, preview_url, agent_url, commit_sha, files_changed, has_unread_pulse, archived, last_viewed_at, created_at, updated_at";

type MessageRow = {
  id: string;
  focus_id: string;
  sender: string;
  content: string;
  images_json: unknown;
  commit_sha: string | null;
  preview_url: string | null;
  client_message_id?: string | null;
  quick_replies_json?: unknown;
  created_at: string | Date;
};

const MESSAGE_COLUMNS =
  "id, focus_id, sender, content, images_json, commit_sha, preview_url, client_message_id, quick_replies_json, created_at";

function iso(value: string | Date): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function mapThread(row: ThreadRow): FocusThread {
  return {
    id: row.id,
    number: Number(row.number),
    title: row.title,
    branch: row.branch,
    status: isFocusStatus(row.status) ? row.status : "idle",
    previewUrl: safeHttpUrl(row.preview_url),
    agentUrl: safeHttpUrl(row.agent_url),
    commitSha: row.commit_sha,
    filesChanged: row.files_changed == null ? null : Number(row.files_changed),
    hasUnreadPulse: Boolean(row.has_unread_pulse),
    awaitingDecision: false,
    buildRunning: effectiveBuildRunning(
      row.build_running === true,
      row.build_started_at ? iso(row.build_started_at) : null,
    ),
    buildStartedAt: row.build_started_at ? iso(row.build_started_at) : null,
    botWorkingUntil: row.bot_working_until ? iso(row.bot_working_until) : null,
    botWorkingNote: row.bot_working_note?.trim() || null,
    latestSender: null,
    latestMessageAt: null,
    tracking: null,
    archived: Boolean(row.archived),
    lastViewedAt: row.last_viewed_at ? iso(row.last_viewed_at) : null,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

function mapMessage(row: MessageRow): ChatMessage {
  const images = Array.isArray(row.images_json)
    ? parseImages(row.images_json)
    : typeof row.images_json === "string"
      ? parseImages(safeJson(row.images_json))
      : [];
  return {
    id: row.id,
    focusId: row.focus_id,
    sender: row.sender === "user" ? "user" : "bot",
    content: row.content,
    images,
    commitSha: row.commit_sha,
    previewUrl: safeHttpUrl(row.preview_url),
    createdAt: iso(row.created_at),
    clientMessageId: row.client_message_id ?? null,
    quickReplies: parseQuickReplies(row.quick_replies_json),
  };
}

function safeJson(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return [];
  }
}

export function usingSampleStore(stage: DataStage): boolean {
  return !(supabaseConfigured() && stage === "production");
}

export function storeWritable(stage: DataStage): boolean {
  if (isDemoMode()) return true;
  if (stage === "preview") return false;
  if (supabaseConfigured()) return true;
  return (process.env.CURSOR_APP_ID?.trim() ?? "") === "";
}

function liveStore(stage: DataStage): boolean {
  return supabaseConfigured() && stage === "production";
}

function messageAwaitsDecision(sender: string, quickRepliesJson: unknown): boolean {
  return sender === "bot" && parseQuickReplies(quickRepliesJson).length > 0;
}

type LatestActivity = {
  awaitingDecision: boolean;
  latestSender: MessageSender | null;
  latestMessageAt: string | null;
};

async function awaitingDecisionByFocus(
  stage: DataStage,
  focusIds: string[],
): Promise<Map<string, LatestActivity>> {
  const awaiting = new Map<string, LatestActivity>();
  if (!focusIds.length) return awaiting;

  const remember = (row: {
    focus_id: string;
    sender: string;
    quick_replies_json?: unknown;
    created_at?: string | Date;
  }) => {
    if (awaiting.has(row.focus_id)) return;
    awaiting.set(row.focus_id, {
      awaitingDecision: messageAwaitsDecision(row.sender, row.quick_replies_json),
      latestSender: row.sender === "user" ? "user" : "bot",
      latestMessageAt: row.created_at ? iso(row.created_at) : null,
    });
  };

  if (liveStore(stage)) {
    const filter = focusIds.map((id) => encodeURIComponent(id)).join(",");
    const rows = await supabaseRest<
      Array<{ focus_id: string; sender: string; quick_replies_json?: unknown; created_at: string }>
    >(
      `ht_messages?focus_id=in.(${filter})&select=focus_id,sender,quick_replies_json,created_at&order=created_at.desc`,
    );
    for (const row of rows) remember(row);
    return awaiting;
  }

  const rows = await localSql<{
    focus_id: string;
    sender: string;
    quick_replies_json: unknown;
    created_at: string | Date;
  }>(
    `select distinct on (focus_id) focus_id, sender, quick_replies_json, created_at
       from ht_messages
      where focus_id = any($1::uuid[])
      order by focus_id, created_at desc`,
    [focusIds],
  );
  for (const row of rows) remember(row);
  return awaiting;
}

async function withAwaitingDecision(
  stage: DataStage,
  threads: FocusThread[],
): Promise<FocusThread[]> {
  const awaiting = await awaitingDecisionByFocus(
    stage,
    threads.map((thread) => thread.id),
  );
  return threads.map((thread) => {
    const activity = awaiting.get(thread.id);
    return {
      ...thread,
      awaitingDecision: activity?.awaitingDecision ?? false,
      latestSender: activity?.latestSender ?? null,
      latestMessageAt: activity?.latestMessageAt ?? null,
    };
  });
}

async function withTracking(stage: DataStage, threads: FocusThread[]): Promise<FocusThread[]> {
  const summaries = await listTrackingSummaries(stage);
  return threads.map((thread) => ({
    ...thread,
    tracking: summaries.get(thread.id) ?? null,
  }));
}

async function selectLocalThreads(id?: string): Promise<ThreadRow[]> {
  try {
    return await localSql<ThreadRow>(
      id
        ? `select ${THREAD_COLUMNS} from ht_focus_threads where id = $1`
        : `select ${THREAD_COLUMNS} from ht_focus_threads order by number asc`,
      id ? [id] : [],
    );
  } catch {
    try {
      return await localSql<ThreadRow>(
        id
          ? `select ${THREAD_COLUMNS_BUILD} from ht_focus_threads where id = $1`
          : `select ${THREAD_COLUMNS_BUILD} from ht_focus_threads order by number asc`,
        id ? [id] : [],
      );
    } catch {
      return localSql<ThreadRow>(
        id
          ? `select ${THREAD_COLUMNS_LEGACY} from ht_focus_threads where id = $1`
          : `select ${THREAD_COLUMNS_LEGACY} from ht_focus_threads order by number asc`,
        id ? [id] : [],
      );
    }
  }
}

async function withThreadDecision(
  stage: DataStage,
  thread: FocusThread | null,
): Promise<FocusThread | null> {
  if (!thread) return null;
  const [next] = await withAwaitingDecision(stage, [thread]);
  return next ?? thread;
}

export async function listThreads(stage: DataStage): Promise<FocusThread[]> {
  if (liveStore(stage)) {
    const rows = await supabaseRest<ThreadRow[]>(
      "ht_focus_threads?select=*&order=number.asc",
    );
    return withTracking(stage, await withAwaitingDecision(stage, rows.map(mapThread)));
  }
  const rows = await selectLocalThreads();
  return withTracking(stage, await withAwaitingDecision(stage, rows.map(mapThread)));
}

export async function getThread(stage: DataStage, id: string): Promise<FocusThread | null> {
  if (liveStore(stage)) {
    const rows = await supabaseRest<ThreadRow[]>(
      `ht_focus_threads?id=eq.${encodeURIComponent(id)}&select=*`,
    );
    const thread = await withThreadDecision(stage, rows[0] ? mapThread(rows[0]) : null);
    return thread ? (await withTracking(stage, [thread]))[0] ?? null : null;
  }
  const rows = await selectLocalThreads(id);
  const thread = await withThreadDecision(stage, rows[0] ? mapThread(rows[0]) : null);
  return thread ? (await withTracking(stage, [thread]))[0] ?? null : null;
}

export async function countMessages(stage: DataStage, focusId: string): Promise<number> {
  if (liveStore(stage)) {
    const rows = await supabaseRest<{ id: string }[]>(
      `ht_messages?focus_id=eq.${encodeURIComponent(focusId)}&select=id`,
    );
    return rows.length;
  }
  const rows = await localSql<{ count: number | string }>(
    `select count(*)::int as count from ht_messages where focus_id = $1`,
    [focusId],
  );
  return Number(rows[0]?.count ?? 0);
}

export async function deleteFocusRows(stage: DataStage, id: string): Promise<boolean> {
  if (!storeWritable(stage)) throw new Error("Focus store is read-only");
  const current = await getThread(stage, id);
  if (!current) return false;
  if (liveStore(stage)) {
    try {
      await supabaseRest("rpc/ht_delete_focus", {
        method: "POST",
        body: JSON.stringify({ p_focus_id: id }),
      });
    } catch {
      await supabaseRest(`ht_focus_tracking?focus_id=eq.${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      await supabaseRest(`ht_messages?focus_id=eq.${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      await supabaseRest(`ht_focus_threads?id=eq.${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
    }
    return (await getThread(stage, id)) == null;
  }
  await localTransaction([
    { text: "delete from ht_focus_tracking where focus_id = $1", params: [id] },
    { text: "delete from ht_messages where focus_id = $1", params: [id] },
    { text: "delete from ht_focus_threads where id = $1", params: [id] },
  ]);
  return (await getThread(stage, id)) == null;
}

export async function listMessages(
  stage: DataStage,
  focusId: string,
  limit = 200,
): Promise<ChatMessage[]> {
  if (liveStore(stage)) {
    const rows = await supabaseRest<MessageRow[]>(
      `ht_messages?focus_id=eq.${encodeURIComponent(focusId)}&select=*&order=created_at.desc&limit=${limit}`,
    );
    return rows.map(mapMessage).reverse();
  }
  const rows = await localSql<MessageRow>(
    `select ${MESSAGE_COLUMNS}
       from ht_messages
      where focus_id = $1
      order by created_at desc
      limit $2`,
    [focusId, limit],
  );
  return rows.map(mapMessage).reverse();
}

export async function recentMessages(
  stage: DataStage,
  focusId: string,
  limit = 12,
): Promise<ChatMessage[]> {
  return listMessages(stage, focusId, limit);
}

export async function createThread(stage: DataStage): Promise<FocusThread> {
  if (!storeWritable(stage)) throw new Error("Focus store is read-only");
  const threads = await listThreads(stage);
  if (threads.filter((thread) => !thread.archived).length >= 24) {
    throw new Error("Focus limit reached");
  }
  const number = threads.reduce((max, thread) => Math.max(max, thread.number), 0) + 1;
  const id = randomUUID();
  if (liveStore(stage)) {
    await supabaseRest("ht_focus_threads", {
      method: "POST",
      body: JSON.stringify({
        id,
        number,
        title: "Open Focus",
        branch: `slice/focus-${number}`,
        status: "idle",
      }),
    });
  } else {
    await localSql(
      `insert into ht_focus_threads (id, number, title, branch, status)
       values ($1, $2, $3, $4, 'idle')`,
      [id, number, "Open Focus", `slice/focus-${number}`],
    );
  }
  await insertMessage(stage, {
    focusId: id,
    sender: "bot",
    content: `Focus ${number} is open. Rename the slice, set the branch, and send the first note when you are ready.`,
  });
  const thread = await getThread(stage, id);
  if (!thread) throw new Error("Could not create Focus column");
  return thread;
}

export async function updateThread(
  stage: DataStage,
  id: string,
  patch: {
    title?: string;
    branch?: string;
    archived?: boolean;
    status?: FocusStatus;
    previewUrl?: string | null;
    commitSha?: string | null;
    filesChanged?: number | null;
    hasUnreadPulse?: boolean;
  },
): Promise<FocusThread | null> {
  if (!storeWritable(stage)) throw new Error("Focus store is read-only");
  const current = await getThread(stage, id);
  if (!current) return null;
  const next = {
    title: patch.title ?? current.title,
    branch: patch.branch ?? current.branch,
    archived: patch.archived ?? current.archived,
    status: patch.status ?? current.status,
    preview_url: patch.previewUrl === undefined ? current.previewUrl : patch.previewUrl,
    commit_sha: patch.commitSha === undefined ? current.commitSha : patch.commitSha,
    files_changed: patch.filesChanged === undefined ? current.filesChanged : patch.filesChanged,
    has_unread_pulse: patch.hasUnreadPulse ?? current.hasUnreadPulse,
    updated_at: new Date().toISOString(),
  };
  if (liveStore(stage)) {
    const rows = await supabaseRest<ThreadRow[]>(
      `ht_focus_threads?id=eq.${encodeURIComponent(id)}`,
      { method: "PATCH", body: JSON.stringify(next) },
    );
    return rows[0] ? withThreadDecision(stage, mapThread(rows[0])) : getThread(stage, id);
  }
  await localSql(
    `update ht_focus_threads
        set title = $2,
            branch = $3,
            archived = $4,
            status = $5,
            preview_url = $6,
            commit_sha = $7,
            files_changed = $8,
            has_unread_pulse = $9,
            updated_at = now()
      where id = $1`,
    [
      id,
      next.title,
      next.branch,
      next.archived,
      next.status,
      next.preview_url,
      next.commit_sha,
      next.files_changed,
      next.has_unread_pulse,
    ],
  );
  return getThread(stage, id);
}

function sameImages(left: string[], right: string[]): boolean {
  if (left.length !== right.length) return false;
  return left.every((value, index) => value === right[index]);
}

export async function findMessageByClientId(
  stage: DataStage,
  clientMessageId: string,
): Promise<ChatMessage | null> {
  if (liveStore(stage)) {
    const rows = await supabaseRest<MessageRow[]>(
      `ht_messages?client_message_id=eq.${encodeURIComponent(clientMessageId)}&select=*`,
    );
    return rows[0] ? mapMessage(rows[0]) : null;
  }
  const rows = await localSql<MessageRow>(
    `select ${MESSAGE_COLUMNS}
       from ht_messages
      where client_message_id = $1
      limit 1`,
    [clientMessageId],
  );
  return rows[0] ? mapMessage(rows[0]) : null;
}

export async function findRecentDuplicateUserMessage(
  stage: DataStage,
  focusId: string,
  content: string,
  images: string[],
  withinMs = 10_000,
): Promise<ChatMessage | null> {
  const since = new Date(Date.now() - withinMs).toISOString();
  let recent: ChatMessage[] = [];
  if (liveStore(stage)) {
    const rows = await supabaseRest<MessageRow[]>(
      `ht_messages?focus_id=eq.${encodeURIComponent(focusId)}&sender=eq.user&created_at=gte.${encodeURIComponent(since)}&select=*&order=created_at.desc&limit=8`,
    );
    recent = rows.map(mapMessage);
  } else {
    const rows = await localSql<MessageRow>(
      `select ${MESSAGE_COLUMNS}
         from ht_messages
        where focus_id = $1
          and sender = 'user'
          and created_at >= $2
        order by created_at desc
        limit 8`,
      [focusId, since],
    );
    recent = rows.map(mapMessage);
  }
  return (
    recent.find((message) => message.content === content && sameImages(message.images, images)) ?? null
  );
}

export async function insertMessage(
  stage: DataStage,
  input: {
    focusId: string;
    sender: MessageSender;
    content: string;
    images?: string[];
    commitSha?: string | null;
    previewUrl?: string | null;
    clientMessageId?: string | null;
    quickReplies?: QuickReply[] | null;
  },
): Promise<ChatMessage> {
  if (!storeWritable(stage)) throw new Error("Focus store is read-only");
  const id = randomUUID();
  const images = input.images ?? [];
  const clientMessageId = input.clientMessageId ?? null;
  const quickReplies = input.quickReplies?.length ? parseQuickReplies(input.quickReplies) : [];
  const quickRepliesJson = quickReplies.length ? quickReplies : null;
  if (liveStore(stage)) {
    const rows = await supabaseRest<MessageRow[]>("ht_messages", {
      method: "POST",
      body: JSON.stringify({
        id,
        focus_id: input.focusId,
        sender: input.sender,
        content: input.content,
        images_json: images,
        commit_sha: input.commitSha ?? null,
        preview_url: input.previewUrl ?? null,
        client_message_id: clientMessageId,
        quick_replies_json: quickRepliesJson,
      }),
    });
    return mapMessage(rows[0]);
  }
  await localSql(
    `insert into ht_messages (id, focus_id, sender, content, images_json, commit_sha, preview_url, client_message_id, quick_replies_json)
     values ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9::jsonb)`,
    [
      id,
      input.focusId,
      input.sender,
      input.content,
      JSON.stringify(images),
      input.commitSha ?? null,
      input.previewUrl ?? null,
      clientMessageId,
      quickRepliesJson ? JSON.stringify(quickRepliesJson) : null,
    ],
  );
  const rows = await localSql<MessageRow>(
    `select ${MESSAGE_COLUMNS}
       from ht_messages
      where id = $1`,
    [id],
  );
  return mapMessage(rows[0]);
}

export async function markRead(stage: DataStage, id: string): Promise<FocusThread | null> {
  return updateThread(stage, id, { hasUnreadPulse: false });
}

export async function markUnread(stage: DataStage, id: string): Promise<FocusThread | null> {
  if (!storeWritable(stage)) throw new Error("Focus store is read-only");
  if (liveStore(stage)) {
    const rows = await supabaseRest<ThreadRow[]>(
      `ht_focus_threads?id=eq.${encodeURIComponent(id)}`,
      {
        method: "PATCH",
        body: JSON.stringify({
          has_unread_pulse: true,
          last_viewed_at: null,
          updated_at: new Date().toISOString(),
        }),
      },
    );
    return rows[0] ? withThreadDecision(stage, mapThread(rows[0])) : getThread(stage, id);
  }
  await localSql(
    `update ht_focus_threads
        set has_unread_pulse = true,
            last_viewed_at = null,
            updated_at = now()
      where id = $1`,
    [id],
  );
  return getThread(stage, id);
}

export async function markViewed(stage: DataStage, id: string): Promise<FocusThread | null> {
  if (!storeWritable(stage)) throw new Error("Focus store is read-only");
  const viewedAt = new Date().toISOString();
  if (liveStore(stage)) {
    const rows = await supabaseRest<ThreadRow[]>(
      `ht_focus_threads?id=eq.${encodeURIComponent(id)}`,
      { method: "PATCH", body: JSON.stringify({ last_viewed_at: viewedAt }) },
    );
    return rows[0] ? withThreadDecision(stage, mapThread(rows[0])) : getThread(stage, id);
  }
  await localSql(`update ht_focus_threads set last_viewed_at = $2 where id = $1`, [id, viewedAt]);
  return getThread(stage, id);
}
