import { test } from "node:test";
import assert from "node:assert/strict";
import { actionFor, shouldHandleShortcut } from "../../presenter/client/shortcuts.ts";
import type { KeyLike } from "../../presenter/client/shortcuts.ts";

const key = (over: Partial<KeyLike> = {}): KeyLike => ({
  key: "ArrowRight",
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  target: { tagName: "BODY" },
  ...over,
});

test("handles a plain key on the page body", () => {
  assert.equal(shouldHandleShortcut(key()), true);
  assert.equal(shouldHandleShortcut(key({ target: null })), true);
});

test("ignores keys typed into form fields and editable content", () => {
  for (const tagName of ["INPUT", "TEXTAREA", "SELECT"]) {
    assert.equal(shouldHandleShortcut(key({ target: { tagName } })), false, tagName);
  }
  assert.equal(shouldHandleShortcut(key({ target: { tagName: "DIV", isContentEditable: true } })), false);
});

test("ignores keys held with Command, Control or Option", () => {
  assert.equal(shouldHandleShortcut(key({ key: "r", metaKey: true })), false);
  assert.equal(shouldHandleShortcut(key({ key: "c", ctrlKey: true })), false);
  assert.equal(shouldHandleShortcut(key({ key: "1", altKey: true })), false);
});

test("maps keys to actions, letters case-insensitively", () => {
  assert.equal(actionFor("ArrowLeft"), "prev");
  assert.equal(actionFor("ArrowRight"), "next");
  assert.equal(actionFor("1"), "mode-vulnerable");
  assert.equal(actionFor("2"), "mode-naive");
  assert.equal(actionFor("3"), "mode-fixed");
  assert.equal(actionFor("r"), "reset");
  assert.equal(actionFor("R"), "reset");
  assert.equal(actionFor("p"), "projector");
  assert.equal(actionFor("H"), "hint");
  assert.equal(actionFor("c"), "copy");
  assert.equal(actionFor("x"), undefined);
  assert.equal(actionFor("Enter"), undefined);
  assert.equal(actionFor("toString"), undefined);
});

test("G opens the guided presentation, either case", () => {
  assert.equal(actionFor("g"), "guide");
  assert.equal(actionFor("G"), "guide");
});

test("G follows the single-key switch and is never taken from a text field", () => {
  assert.equal(shouldHandleShortcut(key({ key: "g" })), true);
  assert.equal(shouldHandleShortcut(key({ key: "g" }), { singleKeys: false }), false);
  assert.equal(shouldHandleShortcut(key({ key: "G" }), { singleKeys: false }), false);
  assert.equal(shouldHandleShortcut(key({ key: "g", target: { tagName: "INPUT" } })), false);
  assert.equal(shouldHandleShortcut(key({ key: "g", target: { tagName: "DIV", isContentEditable: true } })), false);
  assert.equal(shouldHandleShortcut(key({ key: "g", metaKey: true })), false);
});

test("N is the next lesson, Shift+N the previous; Caps Lock's N without Shift is still next; Shift changes no other key", () => {
  assert.equal(actionFor("n"), "next-lesson");
  assert.equal(actionFor("n", false), "next-lesson");
  assert.equal(actionFor("N", true), "prev-lesson");
  assert.equal(actionFor("N", false), "next-lesson");
  assert.equal(actionFor("R", true), "reset");
  assert.equal(actionFor("G", true), "guide");
  assert.equal(actionFor("ArrowRight", true), "next");
});

test("N follows the single-key switch", () => {
  assert.equal(shouldHandleShortcut(key({ key: "n" })), true);
  assert.equal(shouldHandleShortcut(key({ key: "n" }), { singleKeys: false }), false);
  assert.equal(shouldHandleShortcut(key({ key: "N" }), { singleKeys: false }), false);
  assert.equal(shouldHandleShortcut(key({ key: "n", target: { tagName: "INPUT" } })), false);
});

test("W opens the presenter window, either case, and follows the single-key switch", () => {
  assert.equal(actionFor("w"), "presenter-window");
  assert.equal(actionFor("W"), "presenter-window");
  assert.equal(actionFor("W", true), "presenter-window");
  assert.equal(shouldHandleShortcut(key({ key: "w" }), { singleKeys: false }), false);
  assert.equal(shouldHandleShortcut(key({ key: "w", target: { tagName: "INPUT" } })), false);
});
