import type { FocusStatus, FocusThread, MessageSender } from "./types";

export const REPLYING_WINDOW_MS = 10 * 60 * 1000;
export const BUILD_STALE_MS = 6 * 60 * 60 * 1000;

export function effectiveBuildRunning(
  buildRunning: unknown,
  buildStartedAt: string | null | undefined,
  now = Date.now(),
): boolean {
  if (buildRunning !== true) return false;
  if (!buildStartedAt) return true;
  const started = Date.parse(buildStartedAt);
  if (!Number.isFinite(started)) return true;
  return now - started <= BUILD_STALE_MS;
}

export function isBotReplying(
  latestSender: MessageSender | null | undefined,
  latestMessageAt: string | null | undefined,
  now = Date.now(),
  userSender: MessageSender = "user",
): boolean {
  if (latestSender !== userSender || !latestMessageAt) return false;
  const created = Date.parse(latestMessageAt);
  if (!Number.isFinite(created)) return false;
  const age = now - created;
  return age >= 0 && age < REPLYING_WINDOW_MS;
}

export type SpineSignals = {
  pendingDecision: boolean;
  replying: boolean;
  buildRunning: boolean;
};

export function spineSignals(thread: FocusThread, now = Date.now()): SpineSignals {
  return {
    pendingDecision: Boolean(thread.awaitingDecision) || thread.status === "needs_decision",
    replying: isBotReplying(thread.latestSender, thread.latestMessageAt, now),
    buildRunning: Boolean(thread.buildRunning),
  };
}

export function spineLabel(thread: FocusThread, now = Date.now()): string {
  const signals = spineSignals(thread, now);
  if (signals.pendingDecision) return "Needs decision";
  if (signals.buildRunning) return "Agent working";
  if (signals.replying) return "Replying";
  if (thread.status === "ready") return "Ready";
  if (thread.status === "merged") return "Merged";
  return "Idle";
}

export function spineStatusClass(thread: FocusThread, now = Date.now()): FocusStatus | "replying" {
  const signals = spineSignals(thread, now);
  if (signals.pendingDecision) return "needs_decision";
  if (signals.buildRunning) return "working";
  if (signals.replying) return "replying";
  if (thread.status === "working" || thread.status === "needs_decision") return "idle";
  return thread.status;
}
