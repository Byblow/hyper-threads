import { localSql } from "./local-store";
import { supabaseConfigured, supabaseRest } from "./supabase";
import type { DataStage } from "./stage";
import {
  parseTrackingColumns,
  parseTrackingRows,
  type TrackingSummary,
  type TrackingTable,
} from "./tracking";

type TrackingRowRecord = {
  focus_id: string;
  title: string | null;
  columns_json: unknown;
  rows_json: unknown;
  updated_at: string | Date;
  seen_at: string | Date | null;
  created_at: string | Date;
};

function iso(value: string | Date): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function liveStore(stage: DataStage): boolean {
  return supabaseConfigured() && stage === "production";
}

function mapTable(row: TrackingRowRecord): TrackingTable {
  return {
    focusId: row.focus_id,
    title: row.title?.trim() || null,
    columns: parseTrackingColumns(row.columns_json),
    rows: parseTrackingRows(row.rows_json),
    updatedAt: iso(row.updated_at),
    seenAt: row.seen_at ? iso(row.seen_at) : null,
    createdAt: iso(row.created_at),
  };
}

export async function listTrackingSummaries(
  stage: DataStage,
): Promise<Map<string, TrackingSummary>> {
  const summaries = new Map<string, TrackingSummary>();
  try {
    const rows = liveStore(stage)
      ? await supabaseRest<Pick<TrackingRowRecord, "focus_id" | "updated_at" | "seen_at">[]>(
          "ht_focus_tracking?select=focus_id,updated_at,seen_at",
        )
      : await localSql<Pick<TrackingRowRecord, "focus_id" | "updated_at" | "seen_at">>(
          "select focus_id, updated_at, seen_at from ht_focus_tracking",
        );
    for (const row of rows) {
      summaries.set(row.focus_id, {
        updatedAt: iso(row.updated_at),
        seenAt: row.seen_at ? iso(row.seen_at) : null,
      });
    }
  } catch {
    return summaries;
  }
  return summaries;
}

export async function getTrackingTable(
  stage: DataStage,
  focusId: string,
): Promise<TrackingTable | null> {
  try {
    const rows = liveStore(stage)
      ? await supabaseRest<TrackingRowRecord[]>(
          `ht_focus_tracking?focus_id=eq.${encodeURIComponent(focusId)}&select=*&limit=1`,
        )
      : await localSql<TrackingRowRecord>(
          `select focus_id, title, columns_json, rows_json, updated_at, seen_at, created_at
             from ht_focus_tracking
            where focus_id = $1
            limit 1`,
          [focusId],
        );
    return rows[0] ? mapTable(rows[0]) : null;
  } catch {
    return null;
  }
}

export async function markTrackingSeen(stage: DataStage, focusId: string): Promise<TrackingTable | null> {
  const current = await getTrackingTable(stage, focusId);
  if (!current) return null;
  if (liveStore(stage)) {
    await supabaseRest(`ht_focus_tracking?focus_id=eq.${encodeURIComponent(focusId)}`, {
      method: "PATCH",
      body: JSON.stringify({ seen_at: new Date().toISOString() }),
    });
  } else {
    await localSql(`update ht_focus_tracking set seen_at = now() where focus_id = $1`, [focusId]);
  }
  return getTrackingTable(stage, focusId);
}
