import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const read = path => readFile(join(root, path), "utf8");

const appSourcePaths = ["apps/web/src/App.tsx","apps/web/src/components/app/types.ts","apps/web/src/components/app/OfflineGuardView.tsx","apps/web/src/components/app/PasswordRecoveryView.tsx","apps/web/src/components/app/DesktopSidebar.tsx"];
const readAppSource = async () => (await Promise.all(appSourcePaths.map(path => read(path)))).join("\n");

test("all non-owner roles retain access to the shared sign-out handler and header action", async () => {
  const app = await readAppSource();
  const header = await read("apps/web/src/components/AppHeader.tsx");

  for (const role of ["CASHIER", "SALES", "WAREHOUSE_ADMIN"]) {
    assert.match(app, new RegExp('role\\s*===\\s*"' + role + '"'));
  }
  assert.match(app, /const handleSignOut = useCallback\(async\(\)=>/);
  assert.match(app, /onSignOut=\{\(\)=>void handleSignOut\(\)\}/);
  assert.match(app, /showSignOut=\{true\}/);
  assert.match(app, /signOutLoading=\{signOutLoading\}/);
  assert.match(app, /signOutError&&<p role="alert"/);
  assert.match(header, /showSignOut && onSignOut/);
  assert.match(header, /aria-label="Keluar dari JalurStok"/);
  assert.match(header, /disabled=\{signOutLoading\}/);
  assert.match(header, /userName\?: string \| null/);
  assert.match(header, /roleLabel\?: string \| null/);
  assert.match(header, /BugReportButton compact iconOnly/);

  const transactions = await read("apps/web/src/components/TransactionsView.tsx");
  assert.match(app, /<TransactionsView[^>]*readOnly=\{me\.access\.read_only\}/);
  assert.match(transactions, /readOnly = false/);
  assert.match(transactions, /if \(readOnly \|\| !returnReason\.trim\(\)/);
  assert.match(transactions, /if \(readOnly \|\| !voidReason\.trim\(\)/);
  assert.match(transactions, /!readOnly&&role===\"OWNER\"/);
  assert.match(transactions, /!readOnly&&!tx\.voided_at/);
});
