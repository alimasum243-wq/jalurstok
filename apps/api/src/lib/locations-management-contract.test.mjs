import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const read = path => readFile(join(root, path), "utf8");

test("location PATCH is owner-only, tenant-scoped, validates fields, and enforces changed-type quota", async () => {
  const source = await read("apps/api/src/routes/locations.ts");
  assert.match(source, /locationRoutes\.patch\("\/:id"/);
  assert.match(source, /user\.role !== "OWNER"/);
  assert.match(source, /name: z\.string\(\)\.trim\(\)\.min\(2\)\.max\(120\)\.optional\(\)/);
  assert.match(source, /\.eq\("id", id\.data\)\.eq\("tenant_id", user\.tenant_id\)/);
  assert.match(source, /max_warehouses/);
  assert.match(source, /max_sales_or_stores \+ subRow\.extra_sales_slots/);
  assert.match(source, /action: "LOCATION_UPDATED"/);
});

test("location DELETE refuses transaction, nonzero stock, return, ledger, or assigned employee history", async () => {
  const source = await read("apps/api/src/routes/locations.ts");
  assert.match(source, /locationRoutes\.delete\("\/:id"/);
  for (const table of ["transactions", "location_stocks", "customer_returns", "stock_ledgers", "users"]) {
    assert.ok(source.includes('.from("' + table + '")'), "missing deletion guard for " + table);
  }
  assert.match(source, /\.gt\("quantity", 0\)/);
  assert.match(source, /\.eq\("assigned_location_id", id\.data\)/);
  assert.match(source, /}, 409\)/);
  assert.match(source, /action: "LOCATION_DELETED"/);
});

test("location UI uses safe edit/delete dialogs and avoids shift terminology", async () => {
  const source = await read("apps/web/src/components/TeamLocationsView.tsx");
  for (const label of ["Edit Lokasi", "Hapus Lokasi", "Kunci sementara", "Buka kunci", "Dikunci sementara"]) {
    assert.ok(source.includes(label), "missing location UI label: " + label);
  }
  assert.doesNotMatch(source, /Shift Aktif|Shift Terkunci|Kunci shift|Buka shift/);
});

test("profile guide dismissal persists separately for each tenant in localStorage", async () => {
  const dashboard = await read("apps/web/src/components/OwnerDashboard.tsx");
  const app = await read("apps/web/src/App.tsx");
  assert.ok(dashboard.includes('"jalurstok:profile-guide-dismissed:" + tenantId'));
  assert.ok(dashboard.includes("localStorage.getItem(profileGuideStorageKey)"));
  assert.ok(dashboard.includes('localStorage.setItem(profileGuideStorageKey, "1")'));
  assert.ok(app.includes("tenantId={String(me.tenant.id)}"));
});

test("business contact save immediately syncs the parent tenant state", async () => {
  const source = await read("apps/web/src/components/BusinessBrandingSettings.tsx");
  assert.match(source, /onContactSaved\(\{ phone: result\.data\.data\.phone\?\.trim\(\) \|\| null, address: result\.data\.data\.address\?\.trim\(\) \|\| null \}\)/);
});
