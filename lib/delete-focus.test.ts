import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, access } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { handleDeleteFocus } from "./delete-focus.ts";
import { localSql } from "./local-store.ts";

const FOCUS_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const OTHER_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2";
const MESSAGE_ID = "cccccccc-cccc-4ccc-8ccc-ccccccccccc3";
const ATTACHMENT = `${FOCUS_ID}/1700000000000-dddddddd-dddd-4ddd-8ddd-ddddddddddd4.png`;

let root = "";

async function exists(file: string): Promise<boolean> {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}

describe("delete focus route", () => {
  before(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "ht-delete-"));
    process.env.HT_PGLITE_DIR = path.join(root, "db");
    process.env.HT_ATTACHMENT_DIR = path.join(root, "attachments");
    delete process.env.CURSOR_APP_ID;
    delete process.env.VERCEL;
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    await localSql(
      `insert into ht_focus_threads (id, number, title, branch, status, archived)
       values ($1, 40, 'Scratch', 'slice/scratch', 'idle', true)`,
      [FOCUS_ID],
    );
    await localSql(
      `insert into ht_focus_threads (id, number, title, branch, status)
       values ($1, 41, 'Keep', 'slice/keep', 'idle')`,
      [OTHER_ID],
    );
    await localSql(
      `insert into ht_messages (id, focus_id, sender, content)
       values ($1, $2, 'user', 'remove me')`,
      [MESSAGE_ID, FOCUS_ID],
    );
    await mkdir(path.join(root, "attachments", FOCUS_ID), { recursive: true });
    await writeFile(path.join(root, "attachments", ATTACHMENT), "png");
  });

  after(() => {
    delete process.env.HT_PGLITE_DIR;
    delete process.env.HT_ATTACHMENT_DIR;
  });

  it("rejects an unauthenticated delete", async () => {
    process.env.CURSOR_APP_ID = "app_test";
    const response = await handleDeleteFocus(
      new Request(`http://local/api/focus/${FOCUS_ID}`, { method: "DELETE" }),
      FOCUS_ID,
    );
    delete process.env.CURSOR_APP_ID;
    assert.equal(response.status, 401);
    const rows = await localSql<{ id: string }>(
      "select id from ht_focus_threads where id = $1",
      [FOCUS_ID],
    );
    assert.equal(rows.length, 1);
  });

  it("deletes the messages, the focus row, and its storage paths", async () => {
    const response = await handleDeleteFocus(
      new Request(`http://local/api/focus/${FOCUS_ID}`, { method: "DELETE" }),
      FOCUS_ID,
    );
    assert.equal(response.status, 200);
    const body = (await response.json()) as { deleted?: boolean; messageCount?: number };
    assert.equal(body.deleted, true);
    assert.equal(body.messageCount, 1);

    const threads = await localSql<{ id: string }>(
      "select id from ht_focus_threads where id = $1",
      [FOCUS_ID],
    );
    const messages = await localSql<{ id: string }>(
      "select id from ht_messages where focus_id = $1",
      [FOCUS_ID],
    );
    const kept = await localSql<{ id: string }>(
      "select id from ht_focus_threads where id = $1",
      [OTHER_ID],
    );
    assert.equal(threads.length, 0);
    assert.equal(messages.length, 0);
    assert.equal(kept.length, 1);
    assert.equal(await exists(path.join(root, "attachments", ATTACHMENT)), false);
  });
});
