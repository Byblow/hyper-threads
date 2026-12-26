const TWELVE_HOURS_MS = 12 * 60 * 60 * 1000;

export type MessageTimestamp = {
  label: string;
  title: string;
  dateTime: string;
};

export function formatMessageTimestamp(
  createdAt: string,
  nowMs: number,
): MessageTimestamp | null {
  const created = new Date(createdAt);
  const createdMs = created.getTime();
  if (!Number.isFinite(createdMs) || nowMs <= 0) return null;

  const time = new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
  }).format(created);
  const includeDate = nowMs - createdMs > TWELVE_HOURS_MS;
  const date = new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    ...(created.getFullYear() === new Date(nowMs).getFullYear() ? {} : { year: "numeric" }),
  }).format(created);
  const title = new Intl.DateTimeFormat(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    timeZoneName: "short",
  }).format(created);

  return {
    label: includeDate ? `${date}, ${time}` : time,
    title,
    dateTime: created.toISOString(),
  };
}
