import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DELETE_FOCUS_MENU_LABEL,
  deleteFocusActiveWarning,
  deleteFocusConfirmText,
  deleteFocusIsActive,
} from "./delete-focus-ui.ts";

const NOW = Date.parse("2026-12-29T12:00:00.000Z");

describe("delete focus menu and confirm", () => {
  it("labels the menu item Delete focus", () => {
    assert.equal(DELETE_FOCUS_MENU_LABEL, "Delete focus");
  });

  it("asks for confirmation with the focus number, title, and message count", () => {
    assert.equal(
      deleteFocusConfirmText({ number: 4, title: "Legal Pages" }, 3),
      "Delete Focus 4 ‘Legal Pages’? This removes its 3 messages and attachments for good. This can't be undone.",
    );
  });

  it("warns when a Build is running or the bot is still working", () => {
    assert.equal(
      deleteFocusIsActive({ buildRunning: true, botWorkingUntil: null }, NOW),
      true,
    );
    assert.equal(
      deleteFocusIsActive(
        { buildRunning: false, botWorkingUntil: "2026-12-29T12:10:00.000Z" },
        NOW,
      ),
      true,
    );
    assert.equal(
      deleteFocusIsActive(
        { buildRunning: false, botWorkingUntil: "2026-12-29T11:59:00.000Z" },
        NOW,
      ),
      false,
    );
    assert.equal(deleteFocusActiveWarning(), "This Focus is still active.");
  });
});
