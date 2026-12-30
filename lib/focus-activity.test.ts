import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  effectiveBuildRunning,
  isBotReplying,
  spineLabel,
  spineSignals,
} from "./focus-activity.ts";
import type { FocusThread } from "./types.ts";

const NOW = Date.parse("2026-12-29T12:00:00.000Z");

function thread(patch: Partial<FocusThread> = {}): FocusThread {
  return {
    id: "focus",
    number: 1,
    title: "Slice",
    branch: "slice/one",
    status: "idle",
    previewUrl: null,
    agentUrl: "https://cursor.com/agents/bc-example",
    commitSha: null,
    filesChanged: null,
    hasUnreadPulse: false,
    awaitingDecision: false,
    buildRunning: false,
    buildStartedAt: null,
    botWorkingUntil: null,
    botWorkingNote: null,
    latestSender: "bot",
    latestMessageAt: "2026-12-29T11:59:00.000Z",
    tracking: null,
    archived: false,
    lastViewedAt: null,
    createdAt: "2026-12-29T10:00:00.000Z",
    updatedAt: "2026-12-29T11:59:00.000Z",
    ...patch,
  };
}

describe("isBotReplying", () => {
  it("is true when the newest message is from the user and under 10 minutes old", () => {
    assert.equal(isBotReplying("user", "2026-12-29T11:50:01.000Z", NOW), true);
  });

  it("clears when a newer bot message arrives", () => {
    assert.equal(isBotReplying("bot", "2026-12-29T11:59:30.000Z", NOW), false);
  });

  it("clears once 10 minutes have passed", () => {
    assert.equal(isBotReplying("user", "2026-12-29T11:50:00.000Z", NOW), false);
  });
});

describe("effectiveBuildRunning", () => {
  it("treats a missing flag as false", () => {
    assert.equal(effectiveBuildRunning(undefined, null, NOW), false);
  });

  it("treats a start older than 6 hours as false", () => {
    assert.equal(effectiveBuildRunning(true, "2026-12-29T05:59:59.000Z", NOW), false);
  });
});

describe("spine state matrix", () => {
  it("shows replying only", () => {
    const current = thread({
      latestSender: "user",
      latestMessageAt: "2026-12-29T11:55:00.000Z",
    });
    assert.deepEqual(spineSignals(current, NOW), {
      pendingDecision: false,
      replying: true,
      botWorking: false,
      botActive: true,
      buildRunning: false,
    });
    assert.equal(spineLabel(current, NOW), "Replying");
  });

  it("shows building only", () => {
    const current = thread({ buildRunning: true });
    assert.equal(spineLabel(current, NOW), "Agent working");
    assert.equal(spineSignals(current, NOW).buildRunning, true);
  });

  it("shows both replying and building", () => {
    const current = thread({
      buildRunning: true,
      latestSender: "user",
      latestMessageAt: "2026-12-29T11:55:00.000Z",
    });
    assert.deepEqual(spineSignals(current, NOW), {
      pendingDecision: false,
      replying: true,
      botWorking: false,
      botActive: true,
      buildRunning: true,
    });
    assert.equal(spineLabel(current, NOW), "Agent working");
  });

  it("shows neither", () => {
    const current = thread({ status: "ready" });
    assert.deepEqual(spineSignals(current, NOW), {
      pendingDecision: false,
      replying: false,
      botWorking: false,
      botActive: false,
      buildRunning: false,
    });
    assert.equal(spineLabel(current, NOW), "Ready");
  });

  it("keeps needs-decision ahead of building", () => {
    const current = thread({
      awaitingDecision: true,
      buildRunning: true,
      status: "working",
    });
    assert.equal(spineLabel(current, NOW), "Needs decision");
    assert.equal(spineSignals(current, NOW).buildRunning, true);
  });

  it("shows bot working alone", () => {
    const current = thread({
      botWorkingUntil: "2026-12-29T12:10:00.000Z",
      botWorkingNote: "Setting up Stripe webhook",
    });
    assert.equal(spineSignals(current, NOW).botWorking, true);
    assert.equal(spineLabel(current, NOW), "Working");
  });

  it("keeps agent working ahead of bot working", () => {
    const current = thread({
      buildRunning: true,
      botWorkingUntil: "2026-12-29T12:10:00.000Z",
    });
    assert.equal(spineSignals(current, NOW).botActive, true);
    assert.equal(spineLabel(current, NOW), "Agent working");
  });

  it("keeps needs-decision ahead of bot working", () => {
    const current = thread({
      awaitingDecision: true,
      botWorkingUntil: "2026-12-29T12:10:00.000Z",
    });
    assert.equal(spineSignals(current, NOW).botActive, true);
    assert.equal(spineLabel(current, NOW), "Needs decision");
  });

  it("clears bot working after bot_working_until", () => {
    const current = thread({
      status: "ready",
      botWorkingUntil: "2026-12-29T11:59:59.000Z",
    });
    assert.equal(spineSignals(current, NOW).botWorking, false);
    assert.equal(spineLabel(current, NOW), "Ready");
  });
});
