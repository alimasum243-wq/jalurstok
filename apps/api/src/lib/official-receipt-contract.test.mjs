import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const readPosView=async()=>(await Promise.all(["apps/web/src/components/PosView.tsx","apps/web/src/components/pos/types.ts","apps/web/src/components/pos/QuickCustomerModal.tsx","apps/web/src/components/pos/ThermalReceiptPrint.tsx","apps/web/src/components/pos/QrisFullscreenModal.tsx","apps/web/src/components/pos/ProductCatalogSection.tsx"].map(path=>read(path)))).join("\n");
const read = async path => {
  if (path === "apps/web/src/components/WarehouseView.tsx") {
    const parts = await Promise.all([
      "apps/web/src/components/WarehouseView.tsx",
      "apps/web/src/components/warehouse/ProductFormModal.tsx",
      "apps/web/src/components/warehouse/ProductListSection.tsx"
    ].map(file => readFile(join(root, file), "utf8")));
    return parts.join("\n");
  }
  return readFile(join(root, path), "utf8");
};

const readOwnerDashboard = async () => {
  const paths = ["apps/web/src/components/OwnerDashboard.tsx","apps/web/src/components/owner-dashboard/types.ts","apps/web/src/components/owner-dashboard/CashInAndDepositsSection.tsx","apps/web/src/components/owner-dashboard/SalesPerformanceSection.tsx","apps/web/src/components/owner-dashboard/TrendSevenDaysSection.tsx","apps/web/src/components/owner-dashboard/TopProductsSection.tsx","apps/web/src/components/owner-dashboard/RecentExpensesSection.tsx"];
  return (await Promise.all(paths.map(path => read(path)))).join("\n");
};
const appSourcePaths = ["apps/web/src/App.tsx","apps/web/src/components/app/types.ts","apps/web/src/components/app/OfflineGuardView.tsx","apps/web/src/components/app/PasswordRecoveryView.tsx","apps/web/src/components/app/DesktopSidebar.tsx"];
const readAppSource = async () => (await Promise.all(appSourcePaths.map(path => read(path)))).join("\n");

test("official receipts omit branch location and editable WhatsApp text", async () => {
  const [receipt, pos, history, whatsapp, badge] = await Promise.all([
    read("apps/web/src/lib/receipt.ts"),
    readPosView(),
    read("apps/web/src/components/TransactionsView.tsx"),
    read("apps/web/src/lib/whatsapp.ts"),
    read("apps/web/src/lib/verified-badge.ts")
  ]);
  for (const source of [receipt, pos, history]) {
    assert.doesNotMatch(source, /Lokasi \/ Cabang|locationName/);
    assert.doesNotMatch(source, /Kirim Teks WA/);
  }
  assert.doesNotMatch(whatsapp, /openWhatsAppReceipt/);
  assert.match(whatsapp, /openWhatsAppRenewal/);
  assert.match(whatsapp, /6285777792792/);
  assert.match(receipt, /await import\("jspdf"\)/);
  assert.doesNotMatch(receipt, /jsbarcode|BARCODE NOMOR NOTA/);
  assert.match(badge, /Powered by JalurStok/);
  assert.match(receipt, /data\.isTrial/);
  assert.match(receipt, /const status=data\.status\|\|\(data\.payment==="CREDIT"\?"BELUM LUNAS":"LUNAS"\),trial=data\.isTrial\?VERIFIED_BADGE_THERMAL_SVG:"";/);
  assert.doesNotMatch(receipt, /cek-nota|diterbitkan secara resmi|Nota resmi dari/);
  assert.match(receipt, /Terima kasih atas kepercayaan Anda\./);
  assert.match(receipt, /VERIFIED_BADGE_THERMAL_SVG/);
  assert.match(receipt, /trial-badge svg\{display:block;width:42mm;height:auto;margin:0 auto\}/);
  assert.doesNotMatch(receipt, /Pindai untuk cek keaslian nota|SCAN CEK NOTA/);
  assert.match(pos, /PDF nota berhasil diunduh\. Lampirkan file PDF tersebut ke WhatsApp pembeli\./);
  assert.match(history, /PDF nota berhasil diunduh\. Lampirkan file PDF tersebut ke WhatsApp pembeli\./);
});

test("public verification returns only the explicitly allowed receipt facts", async () => {
  const [index, route, migration, page] = await Promise.all([
    read("apps/api/src/index.ts"),
    read("apps/api/src/routes/transactions.ts"),
    read("supabase/migrations/20261219020000_official_receipt_verification_and_warehouse_name.sql"),
    read("apps/web/src/pages/ReceiptVerificationPage.tsx")
  ]);
  assert.ok(index.includes('c.req.method === "GET"'));
  assert.ok(index.includes('/^\\/api\\/transactions\\/verify\\/[0-9a-f-]{36}$/i.test(c.req.path)'));
  const verifyRoute = route.slice(route.indexOf('txRoutes.get("/verify/:token"'), route.indexOf('txRoutes.post("/checkout"'));
  assert.match(verifyRoute, /rpc\("verify_transaction_receipt"/);
  assert.match(verifyRoute, /Cache-Control/);
  assert.match(page, /\/api\/transactions\/verify\//);
  const uuidGuard = page.indexOf("if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(token))");
  const apiCall = page.indexOf('apiFetch<{success:boolean;data?:VerificationData;message?:string}>("/api/transactions/verify/"+encodeURIComponent(token))');
  assert.ok(uuidGuard >= 0, "malformed receipt tokens must be rejected by UUID validation");
  assert.ok(apiCall > uuidGuard, "UUID validation must run before the verification API request");
  assert.match(page.slice(uuidGuard, apiCall), /setError\("Tautan verifikasi nota tidak valid[\s\S]*?setLoading\(false\);return;/);
  assert.match(page, /Nota Terverifikasi/);
  const fn = migration.slice(migration.indexOf("CREATE OR REPLACE FUNCTION public.verify_transaction_receipt"), migration.indexOf("-- Keep registration"));
  for (const key of ["business_name","invoice_number","created_at","total_amount","payment_label","status","item_count"]) assert.match(fn,new RegExp("'" + key + "'"));
  const publicKeys = [...fn.matchAll(/\'([a-z_]+)\'\s*,/g)].map(match => match[1]);
  assert.deepEqual(publicKeys, ["business_name","invoice_number","created_at","total_amount","payment_label","status","item_count"]);
  assert.doesNotMatch(fn, /cost_price|customer_name|customer_phone|user_id/);
  assert.match(fn, /SECURITY DEFINER/);
  assert.match(fn, /SET search_path = ''/);
  assert.match(migration, /ADD COLUMN IF NOT EXISTS verification_token UUID NOT NULL DEFAULT gen_random_uuid\(\)/);
  assert.match(migration, /CREATE UNIQUE INDEX IF NOT EXISTS transactions_verification_token_uidx/);
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.verify_transaction_receipt\(UUID\)[\s\S]*FROM PUBLIC, anon, authenticated/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.verify_transaction_receipt\(UUID\)[\s\S]*TO service_role/);
});

test("catalog PDF contains public prices only and trial-only branding", async () => {
  const [catalog, warehouse, catalogHook, receipt, badge] = await Promise.all([
    read("apps/web/src/lib/catalog-pdf.ts"),
    read("apps/web/src/components/WarehouseView.tsx"),
    read("apps/web/src/components/warehouse/useWarehouseCatalog.ts"),
    read("apps/web/src/lib/receipt.ts"),
    read("apps/web/src/lib/verified-badge.ts")
  ]);
  assert.match(catalog, /await import\("jspdf"\)/);
  assert.match(catalog, /format:\s*"a4"/, "catalog PDF must remain A4");
  assert.match(badge, /Powered by JalurStok/);
  assert.match(catalog, /data\.isTrial/);
  assert.doesNotMatch(catalog, /cost_price|stock_qty|balance_after|quantity/);
  assert.match(warehouse, /useWarehouseCatalog/);
  assert.ok(catalogHook.includes("allProducts.filter(product=>product.is_active!==false)"));
  assert.match(warehouse, /Cetak Katalog PDF/);
  assert.match(warehouse, /Bagikan Katalog ke WA/);
  assert.match(receipt, /data\.isTrial/);
});

test("shop address and phone are owner-managed and passed to official document headers", async () => {
  const [auth, types, profile, settings, app, receipt, catalog] = await Promise.all([
    read("apps/api/src/middleware/auth.ts"),
    read("apps/api/src/types.ts"),
    read("apps/api/src/routes/business-profile.ts"),
    read("apps/web/src/components/BusinessBrandingSettings.tsx"),
    readAppSource(),
    read("apps/web/src/lib/receipt.ts"),
    read("apps/web/src/lib/catalog-pdf.ts")
  ]);
  assert.match(auth, /get_auth_context_v1/);
  assert.match(types, /phone: string \| null; address: string \| null/);
  assert.match(profile, /routes\.patch\("\/contact"/);
  assert.match(profile, /user\.role !== "OWNER"/);
  assert.match(profile, /writeTenantAuditLog/);
  assert.match(settings, /Nomor WA \/ Telepon Toko/);
  assert.match(settings, /Alamat Toko/);
  assert.match(app, /businessPhone=\{me\.tenant\.phone\}/);
  assert.match(app, /businessAddress=\{me\.tenant\.address\}/);
  assert.match(receipt, /data\.businessAddress/);
  assert.match(receipt, /data\.businessPhone/);
  assert.match(catalog, /data\.businessAddress/);
  assert.match(catalog, /data\.businessPhone/);
});

test("owner security badges are Jakarta-day scoped and navigate to audit", async () => {
  const [api, migration, ui] = await Promise.all([
    read("apps/api/src/routes/operations.ts"),
    read("supabase/migrations/20261219050000_atomic_checkout_owner_summary_rate_limits.sql"),
    readOwnerDashboard()
  ]);
  assert.match(api, /rpc\("owner_dashboard_summary_v1"/);
  assert.match(migration, /'voided_today_count'/);
  assert.match(migration, /'price_changes_today_count'/);
  assert.match(migration, /tx\.voided_at >= p_today_start AND tx\.voided_at < p_today_end/);
  assert.match(migration, /al\.action = 'PRODUCT_UPDATED'/);
  assert.match(ui, /voided_today_count\?\?0\)>0/);
  assert.match(ui, /price_changes_today_count\?\?0\)>0/);
  assert.match(ui, /onNavigate\("AUDIT"\)/);
});

test("warehouse label migration and landing page use Gudang Utama", async () => {
  const [migration, landing] = await Promise.all([
    read("supabase/migrations/20261219020000_official_receipt_verification_and_warehouse_name.sql"),
    read("apps/web/src/pages/LandingPage.tsx")
  ]);
  const registration = migration.slice(migration.indexOf("CREATE OR REPLACE FUNCTION public.register_tenant"), migration.indexOf("UPDATE public.locations"));
  assert.match(registration, /SECURITY DEFINER/);
  assert.match(registration, /SET search_path = ''/);
  assert.match(registration, /FROM auth\.users AS u WHERE u\.id = p_auth_user_id/);
  assert.match(registration, /Identitas akun registrasi tidak valid/);
  assert.match(registration, /IF EXISTS \(SELECT 1 FROM public\.users AS u WHERE u\.id = p_auth_user_id\)/);
  assert.match(migration, /'Gudang Utama', 'WAREHOUSE'/);
  assert.match(migration, /UPDATE public\.locations[\s\S]*SET name = 'Gudang Utama'[\s\S]*WHERE name = 'Gudang Pusat'[\s\S]*AND type = 'WAREHOUSE'/);
  assert.match(landing, /Gudang Utama/);
  assert.doesNotMatch(landing, /Gudang Pusat/);
});
