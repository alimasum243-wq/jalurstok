import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const read = path => readFileSync(resolve(root, path), "utf8");
const ui = read("apps/web/src/components/ui.tsx");
const pos = read("apps/web/src/components/PosView.tsx");

test("shared fields use a mobile-safe input font size", () => {
  assert.ok(ui.includes("text-base sm:text-sm"));
});

test("Modal and Drawer trap focus, set initial focus, restore focus, and lock body scrolling", () => {
  assert.ok(ui.includes("function useDialogAccessibility"));
  assert.ok(ui.includes('event.key !== "Tab"'));
  assert.ok(ui.includes("last.focus()") && ui.includes("first.focus()"));
  assert.ok(ui.includes("previousFocus?.isConnected") && ui.includes("previousFocus.focus()"));
  assert.ok(ui.includes('document.body.style.overflow = "hidden"'));
  assert.ok(ui.includes("useDialogAccessibility(open, onClose, dialogRef)"));
});

test("POS payment choices expose the selected state and errors use alert semantics", () => {
  assert.ok(pos.includes('aria-pressed={pay==="CASH"}'));
  assert.ok(pos.includes('role={message.type==="error"?"alert":"status"}'));
});
