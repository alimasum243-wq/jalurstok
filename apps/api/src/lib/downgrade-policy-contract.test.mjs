import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const read = filePath => readFile(path.join(root, filePath), "utf8");

const readOwnerDashboard = async () => {
  const paths = ["apps/web/src/components/OwnerDashboard.tsx","apps/web/src/components/owner-dashboard/types.ts","apps/web/src/components/owner-dashboard/CashInAndDepositsSection.tsx","apps/web/src/components/owner-dashboard/SalesPerformanceSection.tsx","apps/web/src/components/owner-dashboard/TrendSevenDaysSection.tsx","apps/web/src/components/owner-dashboard/TopProductsSection.tsx","apps/web/src/components/owner-dashboard/RecentExpensesSection.tsx"];
  return (await Promise.all(paths.map(path => read(path)))).join("\n");
};
test("downgrade keeps legacy Sales users visible and only blocks new Sales role assignment", async () => {
  const source = await read("apps/api/src/routes/users.ts");
  const getRoute = source.slice(source.indexOf('routes.get("/"'), source.indexOf('routes.post("/"'));
  const patchRoute = source.slice(source.indexOf('routes.patch("/:id"'), source.indexOf("export default routes"));
  const postRoute = source.slice(source.indexOf('routes.post("/"'), source.indexOf('routes.delete("/:id"'));

  assert.match(getRoute, /\.eq\("tenant_id", auth\.user\.tenant_id\)/);
  assert.doesNotMatch(getRoute, /filter\([^)]*role\s*!==\s*["']SALES["']/);
  assert.match(patchRoute, /changesRole\s*&&\s*parsed\.data\.role\s*===\s*["']SALES["']\s*&&\s*target\.role\s*!==\s*["']SALES["']/);
  assert.ok(patchRoute.indexOf("maybeSingle()") < patchRoute.indexOf("target.role !== \"SALES\""));
  assert.match(postRoute, /max_staff\s*===\s*0/);
  assert.match(postRoute, /planId\s*===\s*["']STARTER["']\s*&&\s*parsed\.data\.role\s*!==\s*["']CASHIER["']/);
  assert.match(postRoute, /ROLE_LOCKED_STARTER/);
  assert.match(postRoute, /Paket Starter hanya mendukung 1 akun Kasir/);
  assert.match(postRoute, /activeStaff[\s\S]*?>=\s*planLimit\.max_staff/);
  assert.match(patchRoute, /planId\s*===\s*["']STARTER["']\s*&&\s*parsed\.data\.role\s*!==\s*["']CASHIER["']/);
  assert.match(patchRoute, /reactivating\s*&&\s*target\.role\s*!==\s*["']OWNER["'][\s\S]*?planId\s*===\s*["']STARTER["'][\s\S]*?parsed\.data\.role\s*\?\?\s*target\.role/);
  assert.match(patchRoute, /ROLE_LOCKED_STARTER/);
  assert.match(patchRoute, /Paket Starter hanya mendukung 1 akun Kasir/);
  assert.match(patchRoute, /reactivating[\s\S]*?max_staff\s*===\s*0/);
  assert.match(patchRoute, /reactivating[\s\S]*?activeStaff[\s\S]*?>=\s*planLimit\.max_staff/);
});

test("downgrade keeps legacy Sales locations visible and permits edits without type promotion", async () => {
  const source = await read("apps/api/src/routes/locations.ts");
  const getRoute = source.slice(source.indexOf('locationRoutes.get("/"'), source.indexOf('locationRoutes.post("/"'));
  const patchRoute = source.slice(source.indexOf('locationRoutes.patch("/:id"'), source.indexOf('locationRoutes.delete("/:id"'));
  assert.match(getRoute, /data:\s*data\s*\?\?\s*\[\]/);
  assert.doesNotMatch(getRoute, /filter\(location\s*=>\s*location\.type\s*!==\s*["']SALES_AGENT["']/);
  assert.ok(patchRoute.indexOf("maybeSingle()") < patchRoute.indexOf('current.type !== "SALES_AGENT"'));
  assert.match(patchRoute, /parsed\.data\.type\s*===\s*["']SALES_AGENT["']\s*&&\s*current\.type\s*!==\s*["']SALES_AGENT["']/);
  assert.match(source.slice(source.indexOf('locationRoutes.post("/"'), source.indexOf('locationRoutes.patch("/:id"')), /parsed\.data\.type\s*===\s*["']SALES_AGENT["']/);
});

test("owner UI preserves old staff and reports over-quota staff and locations on Starter", async () => {
  const source = await read("apps/web/src/components/TeamLocationsView.tsx");
  assert.match(source, /const nonOwnerUsers = users\.filter\(u => u\.role !== "OWNER"\)/);
  assert.match(source, /const activeStaffCount = nonOwnerUsers\.filter\(u => u\.is_active\)\.length/);
  assert.match(source, /const staffOverQuota = maxStaff != null && activeStaffCount > maxStaff/);
  assert.match(source, /const staffQuotaFull = maxStaff != null && activeStaffCount >= maxStaff/);
  assert.match(source, /disabled=\{readOnly\|\|busy\|\|staffQuotaFull\}[^>]*>Buat Akun/);
  assert.match(source, /noStaffAllowed\s*\?\s*<section[\s\S]*?Upgrade via WhatsApp/);
  assert.match(source, /noStaffAllowed\s*\?\s*<section[\s\S]*?Upgrade via WhatsApp[\s\S]*?:\s*<section[\s\S]*?<form onSubmit=\{addUser\}/);
  assert.match(source, /!noStaffAllowed\s*\|\|\s*nonOwnerUsers\.length\s*>\s*0/);
  assert.match(source, /staffOverQuota[\s\S]*?Jumlah staf aktif melebihi kuota paket/);
  assert.match(source, /Staf lama \(paket sebelumnya\)/);
  assert.match(source, /Terkunci di Starter/);
  assert.match(source, /Kasir Aktif/);
  assert.match(source, /Upgrade Paket/);
  assert.match(source, /warehouseOverQuota/);
  assert.match(source, /salesOverQuota/);
  assert.match(source, /Lokasi Sales lama — data tetap aman/);
});

test("owner dashboard reports active products above the package quota", async () => {
  const source = await readOwnerDashboard();
  assert.match(source, /maxProducts\s*!=\s*null\s*&&\s*totalActiveProducts\s*>\s*maxProducts[\s\S]*?Produk aktif melebihi kuota paket/);
});
