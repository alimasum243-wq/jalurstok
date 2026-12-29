import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const readPosView=()=>["apps/web/src/components/PosView.tsx","apps/web/src/components/pos/types.ts","apps/web/src/components/pos/QuickCustomerModal.tsx","apps/web/src/components/pos/ThermalReceiptPrint.tsx","apps/web/src/components/pos/QrisFullscreenModal.tsx","apps/web/src/components/pos/ProductCatalogSection.tsx"].map(path=>read(path)).join("\n");
const read = path => readFileSync(resolve(root, path), "utf8");
const readUi = () => ["apps/web/src/components/ui.tsx","apps/web/src/components/ui/button.tsx","apps/web/src/components/ui/data-table.tsx","apps/web/src/components/ui/feedback.tsx","apps/web/src/components/ui/filter.tsx","apps/web/src/components/ui/layout.tsx","apps/web/src/components/ui/overlay.tsx"].map(path => read(path)).join("\n");
const ui = readUi();
const pos = readPosView();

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
