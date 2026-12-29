import { isBotWorking } from "./focus-activity";
import type { FocusThread } from "./types";

export const DELETE_FOCUS_MENU_LABEL = "Delete focus";

export function deleteFocusIsActive(
  thread: Pick<FocusThread, "buildRunning" | "botWorkingUntil">,
  now = Date.now(),
): boolean {
  return thread.buildRunning || isBotWorking(thread.botWorkingUntil, now);
}

export function deleteFocusConfirmText(
  thread: Pick<FocusThread, "number" | "title">,
  messageCount: number,
): string {
  return `Delete Focus ${thread.number} ‘${thread.title}’? This removes its ${messageCount} messages and attachments for good. This can't be undone.`;
}

export function deleteFocusActiveWarning(): string {
  return "This Focus is still active.";
}
