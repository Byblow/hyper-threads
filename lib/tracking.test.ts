import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  formatEdmontonTime,
  isTrackingUpdatedColumn,
  parseTrackingColumns,
  parseTrackingRows,
  trackingColumnWidth,
  trackingHasUnseenUpdate,
  trackingRowUpdatedAt,
  trackingStatusLabel,
} from "./tracking.ts";

describe("tracking status mapping", () => {
  it("maps each status to its pill label", () => {
    assert.equal(trackingStatusLabel("done"), "Done");
    assert.equal(trackingStatusLabel("in_flight"), "In flight");
    assert.equal(trackingStatusLabel("not_started"), "Not started");
    assert.equal(trackingStatusLabel("parked"), "Parked");
  });

  it("keeps bot column order and row status", () => {
    assert.deepEqual(
      parseTrackingColumns([
        { key: "item", label: "Item", width: 160 },
        { key: "owner", label: "Owner" },
      ]),
      [
        { key: "item", label: "Item", width: 160 },
        { key: "owner", label: "Owner" },
      ],
    );
    const rows = parseTrackingRows([
      {
        id: "row-1",
        cells: { item: "Webhook" },
        status: "in_flight",
        message_id: "21111111-1111-4111-8111-111111111101",
        updated_at: "2026-12-30T18:00:00.000Z",
      },
    ]);
    assert.equal(rows[0]?.status, "in_flight");
    assert.equal(rows[0]?.messageId, "21111111-1111-4111-8111-111111111101");
  });
});

describe("tracking column layout", () => {
  it("keeps Status and # narrow and treats stored widths as relative hints", () => {
    const columns = [
      { key: "n", label: "#", width: 400 },
      { key: "from", label: "From", width: 12 },
      { key: "item", label: "Item", width: 28 },
    ];
    assert.equal(trackingColumnWidth(columns[0]!, columns), "40px");
    assert.equal(trackingColumnWidth(columns[1]!, columns), "12%");
    const item = trackingColumnWidth(columns[2]!, columns);
    assert.match(item, /^calc\(\(100% - 150px - 12%\)/);
    assert.equal(item.includes("400"), false);
  });
});

describe("tracking pulse", () => {
  it("pulses when the table changed after it was last seen", () => {
    assert.equal(trackingHasUnseenUpdate("2026-12-30T18:00:00.000Z", null), true);
    assert.equal(
      trackingHasUnseenUpdate("2026-12-30T18:00:00.000Z", "2026-12-30T17:00:00.000Z"),
      true,
    );
  });

  it("stays quiet when seen_at is at or after updated_at", () => {
    assert.equal(
      trackingHasUnseenUpdate("2026-12-30T18:00:00.000Z", "2026-12-30T18:00:00.000Z"),
      false,
    );
    assert.equal(
      trackingHasUnseenUpdate("2026-12-30T18:00:00.000Z", "2026-12-30T18:05:00.000Z"),
      false,
    );
    assert.equal(trackingHasUnseenUpdate(null, null), false);
  });
});

describe("Edmonton time", () => {
  it("formats the updated time in America/Edmonton", () => {
    assert.equal(
      formatEdmontonTime("2026-12-30T19:43:00.000Z"),
      "30 Dec 2026, 1:43 p.m. MDT",
    );
  });

  it("uses the row time and falls back to the table time", () => {
    assert.equal(isTrackingUpdatedColumn({ key: "updated", label: "Updated" }), true);
    assert.equal(
      trackingRowUpdatedAt("2026-12-30T19:43:00.000Z", "2026-12-30T18:00:00.000Z"),
      "2026-12-30T19:43:00.000Z",
    );
    assert.equal(trackingRowUpdatedAt(null, "2026-12-30T18:00:00.000Z"), "2026-12-30T18:00:00.000Z");
  });
});
