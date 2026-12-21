import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const read = path => readFile(join(root, path), "utf8");

test("all non-owner roles retain access to the shared sign-out handler and header action", async () => {
  const app = await read("apps/web/src/App.tsx");
  const header = await read("apps/web/src/components/AppHeader.tsx");

  for (const role of ["CASHIER", "SALES", "WAREHOUSE_ADMIN"]) {
    assert.match(app, new RegExp('role === "' + role + '"'));
  }
  assert.match(app, /const handleSignOut = useCallback\(async\(\)=>/);
  assert.match(app, /onSignOut=\{\(\)=>void handleSignOut\(\)\}/);
  assert.match(app, /showSignOut=\{true\}/);
  assert.match(app, /signOutLoading=\{signOutLoading\}/);
  assert.match(app, /signOutError&&<p role="alert"/);
  assert.match(header, /showSignOut && onSignOut/);
  assert.match(header, /aria-label="Keluar dari JalurStok"/);
  assert.match(header, /disabled=\{signOutLoading\}/);
});
