export const TRACKING_STATUSES = ["done", "in_flight", "not_started", "parked"] as const;

export type TrackingStatus = (typeof TRACKING_STATUSES)[number];

export type TrackingColumn = {
  key: string;
  label: string;
  width?: number;
};

export type TrackingRow = {
  id: string;
  cells: Record<string, string>;
  status: TrackingStatus;
  messageId: string | null;
  updatedAt: string | null;
};

export type TrackingTable = {
  focusId: string;
  title: string | null;
  columns: TrackingColumn[];
  rows: TrackingRow[];
  updatedAt: string;
  seenAt: string | null;
  createdAt: string;
};

export type TrackingSummary = {
  updatedAt: string;
  seenAt: string | null;
};

const STATUS_LABEL: Record<TrackingStatus, string> = {
  done: "Done",
  in_flight: "In flight",
  not_started: "Not started",
  parked: "Parked",
};

export function isTrackingStatus(value: unknown): value is TrackingStatus {
  return typeof value === "string" && (TRACKING_STATUSES as readonly string[]).includes(value);
}

export function trackingStatusLabel(status: TrackingStatus): string {
  return STATUS_LABEL[status];
}

export function trackingHasUnseenUpdate(
  updatedAt: string | null | undefined,
  seenAt: string | null | undefined,
): boolean {
  if (!updatedAt) return false;
  const updated = Date.parse(updatedAt);
  if (!Number.isFinite(updated)) return false;
  if (!seenAt) return true;
  const seen = Date.parse(seenAt);
  if (!Number.isFinite(seen)) return true;
  return updated > seen;
}

export function parseTrackingColumns(value: unknown): TrackingColumn[] {
  const raw = asArray(value);
  const columns: TrackingColumn[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const key = typeof record.key === "string" ? record.key.trim() : "";
    const label = typeof record.label === "string" ? record.label.trim() : "";
    if (!key || !label) continue;
    const width = typeof record.width === "number" && Number.isFinite(record.width) ? record.width : undefined;
    columns.push(width == null ? { key, label } : { key, label, width });
  }
  return columns;
}

export function parseTrackingRows(value: unknown): TrackingRow[] {
  const raw = asArray(value);
  const rows: TrackingRow[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const id = typeof record.id === "string" ? record.id.trim() : "";
    if (!id) continue;
    const cells: Record<string, string> = {};
    if (record.cells && typeof record.cells === "object" && !Array.isArray(record.cells)) {
      for (const [key, cell] of Object.entries(record.cells as Record<string, unknown>)) {
        if (typeof cell === "string") cells[key] = cell;
        else if (typeof cell === "number" || typeof cell === "boolean") cells[key] = String(cell);
      }
    }
    const status = isTrackingStatus(record.status) ? record.status : "not_started";
    const messageId =
      typeof record.message_id === "string" && record.message_id.trim()
        ? record.message_id.trim()
        : typeof record.messageId === "string" && record.messageId.trim()
          ? record.messageId.trim()
          : null;
    const updatedAt =
      typeof record.updated_at === "string"
        ? record.updated_at
        : typeof record.updatedAt === "string"
          ? record.updatedAt
          : null;
    rows.push({ id, cells, status, messageId, updatedAt });
  }
  return rows;
}

export function isTrackingNumberColumn(column: Pick<TrackingColumn, "key" | "label">): boolean {
  const key = column.key.trim().toLowerCase();
  const label = column.label.trim();
  return label === "#" || key === "#" || key === "n" || key === "num" || key === "number";
}

export function isTrackingShortColumn(column: Pick<TrackingColumn, "key" | "label" | "width">): boolean {
  if (isTrackingNumberColumn(column)) return false;
  const key = column.key.trim().toLowerCase();
  const label = column.label.trim().toLowerCase();
  const short = new Set(["from", "to", "by", "who", "owner", "when", "date"]);
  return short.has(key) || short.has(label);
}

export function trackingColumnWidth(
  column: TrackingColumn,
  columns: TrackingColumn[],
): string {
  if (isTrackingNumberColumn(column)) return "40px";
  if (isTrackingShortColumn(column)) return "12%";
  const flexible = columns.filter(
    (item) => !isTrackingNumberColumn(item) && !isTrackingShortColumn(item),
  );
  const weights = flexible.map((item) => (item.width && item.width > 0 ? item.width : 1));
  const total = weights.reduce((sum, value) => sum + value, 0) || 1;
  const index = flexible.findIndex((item) => item.key === column.key);
  const weight = weights[index] ?? 1;
  const reserved = 110 + columns.filter(isTrackingNumberColumn).length * 40;
  const shortCount = columns.filter(isTrackingShortColumn).length;
  return `calc((100% - ${reserved}px - ${shortCount * 12}%) * ${(weight / total).toFixed(4)})`;
}

export function isTrackingUpdatedColumn(column: Pick<TrackingColumn, "key" | "label">): boolean {
  const key = column.key.trim().toLowerCase();
  const label = column.label.trim().toLowerCase();
  return key === "updated" || key === "updated_at" || label === "updated";
}

export function trackingRowUpdatedAt(
  rowUpdatedAt: string | null | undefined,
  tableUpdatedAt: string,
): string {
  return rowUpdatedAt?.trim() || tableUpdatedAt;
}

export function formatEdmontonTime(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Edmonton",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZoneName: "short",
  }).formatToParts(date);
  const read = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  const dayPeriod = read("dayPeriod").toLowerCase().replace("am", "a.m.").replace("pm", "p.m.");
  return `${read("day")} ${read("month")} ${read("year")}, ${read("hour")}:${read("minute")} ${dayPeriod} ${read("timeZoneName")}`.trim();
}

function asArray(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value) as unknown;
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}
