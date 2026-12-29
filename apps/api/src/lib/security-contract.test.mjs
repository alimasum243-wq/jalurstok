import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const readPosView=async()=>(await Promise.all(["apps/web/src/components/PosView.tsx","apps/web/src/components/pos/types.ts","apps/web/src/components/pos/QuickCustomerModal.tsx","apps/web/src/components/pos/ThermalReceiptPrint.tsx","apps/web/src/components/pos/QrisFullscreenModal.tsx","apps/web/src/components/pos/ProductCatalogSection.tsx"].map(path=>read(path)))).join("\n");
const readUi = async () => (await Promise.all(["apps/web/src/components/ui.tsx","apps/web/src/components/ui/button.tsx","apps/web/src/components/ui/data-table.tsx","apps/web/src/components/ui/feedback.tsx","apps/web/src/components/ui/filter.tsx","apps/web/src/components/ui/layout.tsx","apps/web/src/components/ui/overlay.tsx"].map(path => read(path)))).join("\n");
const read = async path => {
  if (path === "apps/web/src/pages/AdminPage.tsx") return readAdminPage();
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
const readAdminPage = async () => {
  const paths = ["apps/web/src/pages/AdminPage.tsx","apps/web/src/components/admin/types.ts","apps/web/src/components/admin/SystemPanel.tsx","apps/web/src/components/admin/AdminTenantsSection.tsx","apps/web/src/components/admin/AdminAuditSection.tsx","apps/web/src/components/admin/ManageTenantModal.tsx","apps/web/src/components/admin/MessageCircleIcon.tsx"];
  return (await Promise.all(paths.map(path => readFile(join(root, path), "utf8")))).join("\n");
};

const readSuperadmin = async () => {
  const [root, monitoring, tenants, billing, operations, shared] = await Promise.all([
    read("apps/api/src/routes/superadmin.ts"),
    read("apps/api/src/routes/superadmin/monitoring.ts"),
    read("apps/api/src/routes/superadmin/tenants.ts"),
    read("apps/api/src/routes/superadmin/billing.ts"),
    read("apps/api/src/routes/superadmin/operations.ts"),
    read("apps/api/src/routes/superadmin/shared.ts")
  ]);
  return [root, monitoring, tenants, billing, operations, shared].join("\n");
};


const readOwnerDashboard = async () => {
  const paths = ["apps/web/src/components/OwnerDashboard.tsx","apps/web/src/components/owner-dashboard/types.ts","apps/web/src/components/owner-dashboard/CashInAndDepositsSection.tsx","apps/web/src/components/owner-dashboard/SalesPerformanceSection.tsx","apps/web/src/components/owner-dashboard/TrendSevenDaysSection.tsx","apps/web/src/components/owner-dashboard/TopProductsSection.tsx","apps/web/src/components/owner-dashboard/RecentExpensesSection.tsx"];
  return (await Promise.all(paths.map(path => read(path)))).join("\n");
};
const appSourcePaths = ["apps/web/src/App.tsx","apps/web/src/components/app/types.ts","apps/web/src/components/app/OfflineGuardView.tsx","apps/web/src/components/app/PasswordRecoveryView.tsx","apps/web/src/components/app/DesktopSidebar.tsx"];
const readAppSource = async () => (await Promise.all(appSourcePaths.map(path => read(path)))).join("\n");

test("sensitive operational tables cannot be read directly by browser roles", async () => {
  const migration = await read("supabase/migrations/20261218210000_revoke_direct_authenticated_sensitive_select.sql");
  for (const table of ["products", "operating_expenses", "tenant_audit_logs", "sales_deposits", "support_reports", "system_error_events"]) {
    assert.ok(migration.includes("'" + table + "'"), table + " must be included in the direct-read revocation");
  }
  assert.match(migration, /REVOKE SELECT ON TABLE public\.%I FROM PUBLIC, anon, authenticated/);
  assert.match(migration, /to_regclass/);
});

test("auth middleware derives tenant and assigned location only from the database profile", async () => {
  const source = await read("apps/api/src/middleware/auth.ts");
  assert.match(source, /authClient\.auth\.getUser\(\)/);
  assert.match(source, /rpc\("get_auth_context_v1", \{ p_user_id: authData\.user\.id \}\)/);
  assert.match(source, /profile\.assigned_location_id && !assignedLocation/);
  assert.doesNotMatch(source, /\.from\("(users|tenants|locations|tenant_subscriptions|subscription_plans)"\)/);
  assert.doesNotMatch(source, /c\.req\.(query|param)\(["']tenant_id/);
});

test("tenant-facing route modules retain explicit tenant predicates", async () => {
  const routes = [
    "apps/api/src/routes/business-profile.ts",
    "apps/api/src/routes/inventory.ts",
    "apps/api/src/routes/locations.ts",
    "apps/api/src/routes/operations.ts",
    "apps/api/src/routes/products.ts",
    "apps/api/src/routes/transactions.ts",
    "apps/api/src/routes/users.ts"
  ];
  for (const path of routes) {
    const source = await read(path);
    assert.match(source, /tenant_id/ , path + " must carry tenant context");
    if (path.endsWith("business-profile.ts")) {
      assert.match(source, /\.eq\(["']id["'],\s*user\.tenant_id\)/, path + " must scope tenant profile updates");
    } else {
      assert.match(source, /\.eq\(["']tenant_id["'],\s*(?:user|auth\.user)\.tenant_id\)/, path + " must scope tenant-owned queries");
    }
  }
});

test("role-sensitive write routes enforce server-side role checks", async () => {
  const [products, inventory, locations, operations, transactions, users] = await Promise.all([
    read("apps/api/src/routes/products.ts"),
    read("apps/api/src/routes/inventory.ts"),
    read("apps/api/src/routes/locations.ts"),
    read("apps/api/src/routes/operations.ts"),
    read("apps/api/src/routes/transactions.ts"),
    read("apps/api/src/routes/users.ts")
  ]);
  assert.match(products, /\["OWNER",\s*"WAREHOUSE_ADMIN"\]\.includes\(user\.role\)/);
  assert.match(inventory, /const allowed = \(role:string\) => \["OWNER","WAREHOUSE_ADMIN"\]\.includes\(role\)/);
  assert.match(locations, /user\.role !== "OWNER"/);
  assert.match(operations, /user\.role !== "OWNER"/);
  assert.match(transactions, /const privileged = user\.role === "OWNER";/);
  assert.match(users, /auth\.user\.role !== "OWNER"/);
});

test("public API bypass is limited to registration and Superadmin has its own auth middleware", async () => {
  const source = await read("apps/api/src/index.ts");
  assert.match(source, /c\.req\.path === "\/api\/auth\/register-tenant"/);
  assert.match(source, /c\.req\.path === "\/api\/superadmin"/);
  assert.match(source, /c\.req\.path\.startsWith\("\/api\/superadmin\/"\)/);
  const admin = await readSuperadmin();
  assert.match(admin, /superRoutes\.use\("\*",\s*platformAdminMiddleware\)/);
});

test("Superadmin sensitive reads and mutations require durable audit writes", async () => {
  const source = await readSuperadmin();
  assert.match(source, /async function audit\([\s\S]*?Promise<boolean>/);
  assert.match(source, /async function requireAudit\([\s\S]*?return c\.json\([\s\S]*?503/);
  for (const action of [
    "VIEW_TENANT_CONTACTS_REQUESTED",
    "VIEW_TENANT_USERS_REQUESTED",
    "VIEW_CROSS_TENANT_ANALYTICS_REQUESTED",
    "VIEW_SUPPORT_REPORTS_REQUESTED",
    "UPDATE_SUPPORT_REPORT_REQUESTED",
    "UPDATE_TENANT_SUSPENSION_REQUESTED"
  ]) {
    assert.ok(source.includes(action), "missing audit gate for " + action);
  }
  assert.ok((source.match(/if \(auditFailure\) return auditFailure;/g) ?? []).length >= 7);
});

test("password minimum remains six characters across API and browser auth flows", async () => {
  const paths = [
    "apps/api/src/routes/auth.ts",
    "apps/api/src/routes/users.ts",
    "apps/web/src/App.tsx",
    "apps/web/src/pages/AuthPage.tsx",
    "apps/web/src/pages/AdminPage.tsx",
    "apps/web/src/components/TeamLocationsView.tsx"
  ];
  for (const path of paths) {
    const source = await read(path);
    assert.doesNotMatch(source, /(?:min\(10\)|minLength=\{10\}|length\s*<\s*10|minimal 10 karakter)/i, path + " must not enforce a ten-character minimum");
  }
  assert.match(await read("apps/api/src/routes/auth.ts"), /password: z\.string\(\)\.min\(6\)\.max\(72\)/);
  assert.match(await read("apps/api/src/routes/users.ts"), /password: z\.string\(\)\.min\(6\)\.max\(72\)/);
  assert.match(await readAppSource(), /newPassword\.length\s*<\s*6/);
  assert.ok((await read("apps/web/src/pages/AuthPage.tsx")).includes("minLength={8}"));
});

test("no service-role credential is referenced by browser application source", async () => {
  async function walk(directory) {
    const entries = await readdir(directory, { withFileTypes: true });
    const files = [];
    for (const entry of entries) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) files.push(...await walk(path));
      else if (/\.(?:ts|tsx|js|jsx)$/.test(entry.name)) files.push(path);
    }
    return files;
  }
  const files = await walk(join(root, "apps/web/src"));
  for (const path of files) {
    const source = await readFile(path, "utf8");
    assert.doesNotMatch(source, /SUPABASE_SERVICE_ROLE_KEY|service_role/i, path);
  }
});

test("all SECURITY DEFINER RPCs are explicitly revoked from public clients and granted only to service_role", async () => {
  const migrationDirectory = join(root, "supabase/migrations");
  const files = (await readdir(migrationDirectory)).filter((file) => file.endsWith(".sql"));
  const migrations = (await Promise.all(files.map((file) => readFile(join(migrationDirectory, file), "utf8")))).join("\n");
  const functions = [
    "register_tenant",
    "process_sale_transaction",
    "process_stock_inbound",
    "process_stock_transfer",
    "process_stock_opname",
    "process_sales_stock_return",
    "platform_admin_sales_analytics",
    "commit_product_import_batch"
  ];
  for (const name of functions) {
    assert.match(migrations, new RegExp("CREATE OR REPLACE FUNCTION public\\." + name + "\\([\\s\\S]*?SECURITY DEFINER"), name + " must remain SECURITY DEFINER");
    assert.match(migrations, new RegExp("REVOKE ALL(?: PRIVILEGES)? ON FUNCTION public\\." + name + "\\([\\s\\S]*?FROM PUBLIC,\\s*anon,\\s*authenticated", "i"), name + " must revoke public client execution");
    assert.match(migrations, new RegExp("GRANT EXECUTE ON FUNCTION public\\." + name + "\\([\\s\\S]*?TO service_role", "i"), name + " must grant service_role execution");
  }
  const hardeningMigration = await read("supabase/migrations/20261218000000_db_hardening_and_indexes.sql");
  const executeGrants = [...hardeningMigration.matchAll(/GRANT EXECUTE ON FUNCTION public\.([a-z_]+)\([^;]*?\)\s+TO\s+([^;]+);/gi)];
  assert.ok(
    executeGrants.every(([, , grantee]) => !/^(?:PUBLIC|anon)$/i.test(grantee.trim())),
    "SECURITY DEFINER RPCs must not be executable by PUBLIC or anon"
  );
  assert.deepEqual(
    executeGrants.filter(([, , grantee]) => /^authenticated$/i.test(grantee.trim())).map(([, name]) => name),
    ["current_user_tenant_id"],
    "only the tenant identity helper required by SELECT RLS policies may execute as authenticated"
  );
});

test("sale void RPC is atomic, tenant-scoped, owner-only, and inaccessible to public roles", async () => {
  const migrationDirectory = join(root, "supabase/migrations");
  const files = (await readdir(migrationDirectory)).filter(file => file.endsWith(".sql"));
  const sql = (await Promise.all(files.map(file => readFile(join(migrationDirectory, file), "utf8")))).join("\n");
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.void_sale_transaction\([\s\S]*?SECURITY DEFINER[\s\S]*?SET search_path = ''/i);
  assert.match(sql, /u\.tenant_id = p_tenant_id[\s\S]*?u\.role = 'OWNER'/);
  assert.match(sql, /FOR UPDATE/);
  assert.match(sql, /reference_type, reference_id, qty_change[\s\S]*?'SALE_VOID'[\s\S]*?v_item\.qty/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.void_sale_transaction\(UUID, UUID, UUID, TEXT\) FROM PUBLIC, anon, authenticated/i);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.void_sale_transaction\(UUID, UUID, UUID, TEXT\) TO service_role/i);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.tenant_audit_logs[\s\S]*?ENABLE ROW LEVEL SECURITY[\s\S]*?REVOKE ALL ON TABLE public\.tenant_audit_logs FROM PUBLIC, anon, authenticated/i);
});

test("transaction void route requires owner and a mandatory bounded reason", async () => {
  const source = await read("apps/api/src/routes/transactions.ts");
  assert.match(source, /txRoutes\.post\("\/:id\/void"/);
  assert.match(source, /user\.role !== "OWNER"/);
  assert.match(source, /reason: z\.string\(\)\.trim\(\)\.min\(1\)\.max\(500\)/);
  assert.match(source, /void_sale_transaction/);
  assert.match(source, /p_tenant_id: user\.tenant_id/);
});

test("owner financial aggregates and cashier deposit totals exclude voided transactions", async () => {
  const [tx, operations, analytics, dailySummary] = await Promise.all([
    read("apps/api/src/routes/transactions.ts"),
    read("apps/api/src/routes/operations.ts"),
    read("supabase/migrations/20261217220000_sales_void_and_tenant_audit.sql"),
    read("supabase/migrations/20261221010000_db_integrity_and_free_tier_rpcs.sql")
  ]);
  assert.match(tx, /rpc\("transactions_daily_summary_v1"/);
  assert.match(operations, /\.is\("voided_at", null\)/);
  assert.match(analytics, /tx\.voided_at IS NULL/);
  assert.match(dailySummary, /tx\.voided_at IS NULL/);
});

test("tenant audit log endpoint is owner-only and capped at 100 newest records", async () => {
  const source = await read("apps/api/src/routes/operations.ts");
  assert.match(source, /routes\.get\("\/audit-logs"/);
  assert.match(source, /user\.role !== "OWNER"/);
  assert.match(source, /\.eq\("tenant_id", user\.tenant_id\)[\s\S]*?\.order\("created_at", \{ ascending: false \}\)\.limit\(100\)/);
});

test("tenant write actions append tenant audit events", async () => {
  const [products, users, locations, operations, helper] = await Promise.all([
    read("apps/api/src/routes/products.ts"),
    read("apps/api/src/routes/users.ts"),
    read("apps/api/src/routes/locations.ts"),
    read("apps/api/src/routes/operations.ts"),
    read("apps/api/src/lib/tenant-audit.ts")
  ]);
  for (const [source, action] of [
    [products, "PRODUCT_CREATED"], [products, "PRODUCT_UPDATED"],
    [users, "EMPLOYEE_CREATED"], [users, "EMPLOYEE_UPDATED"],
    [locations, "LOCATION_SHIFT_LOCKED"], [locations, "LOCATION_SHIFT_UNLOCKED"],
    [operations, "SALES_DEPOSIT_REVIEWED"]
  ]) assert.ok(source.includes(action), "missing tenant audit action " + action);
  assert.match(helper, /\.from\("tenant_audit_logs"\)\.insert/);
  assert.match(helper, /tenant_id: input\.tenantId/);
});

test("subscription administration selects the newest row and audits both request and success", async () => {
  const source = await readSuperadmin();
  assert.match(source, /\.from\("tenant_subscriptions"\)[\s\S]*?\.order\("created_at", \{ ascending: false \}\)/);
  assert.match(source, /superRoutes\.patch\("\/tenants\/:id\/subscription"/);
  assert.match(source, /requireAudit\(c, "UPDATE_TENANT_SUBSCRIPTION_REQUESTED"/);
  assert.match(source, /audit\(c, "UPDATE_TENANT_SUBSCRIPTION_SUCCEEDED"/);
  assert.match(source, /extend_days/);
  assert.match(source, /current_period_end/);
});

test("browser UI does not invoke blocking alert, confirm, or prompt dialogs", async () => {
  async function walk(directory) {
    const entries = await readdir(directory, { withFileTypes: true });
    const files = [];
    for (const entry of entries) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) files.push(...await walk(path));
      else if (/\.(?:ts|tsx|js|jsx)$/.test(entry.name)) files.push(path);
    }
    return files;
  }
  for (const path of await walk(join(root, "apps/web/src"))) {
    const source = await readFile(path, "utf8");
    assert.doesNotMatch(source, /\bwindow\.(?:alert|confirm|prompt)\s*\(/, path);
  }
});

test("all JalurStok roles require an online connection and POS never queues offline transactions", async () => {
  const [pos, app, vite, main] = await Promise.all([
    readPosView(),
    readAppSource(),
    read("apps/web/vite.config.ts"),
    read("apps/web/src/main.tsx")
  ]);
  assert.match(app, /if\(!isOnline\)return[\s\S]*?Koneksi internet diperlukan/);
  assert.match(app, /window\.addEventListener\("offline",onOffline\)/);
  assert.doesNotMatch(app, /offlineDb|offlineTxs|Antrean offline|Sinkronkan Sekarang/);
  assert.match(pos, /offline_sync_id:\s*submitKey/);
  assert.match(pos, /sessionStorage\.getItem\(storageKey\)[\s\S]*?setCheckoutKey\(record\.key\)/);
  assert.doesNotMatch(pos, /offlineDb|is_offline_sync|queueOfflineTransaction|menunggu sinkronisasi/i);
  assert.match(await read("apps/api/src/routes/transactions.ts"), /p_offline_sync_id:\s*parsed\.data\.offline_sync_id/);
  assert.match(await read("supabase/migrations/20261216000002_batch1_security_tenant_isolation.sql"), /pg_advisory_xact_lock[\s\S]*?offline_sync_id/);
  assert.match(pos, /Koneksi internet diperlukan\. Transaksi belum disimpan/);
  assert.match(pos, /Koneksi ke server terputus\. Transaksi belum disimpan/);
  assert.doesNotMatch(vite, /VitePWA|vite-plugin-pwa/);
  assert.match(main, /serviceWorker\.getRegistrations/);
});

test("owner dashboard prioritizes profit and only shows onboarding for new businesses", async () => {
  const source = await readOwnerDashboard();
  assert.match(source, /has_any_products: boolean/);
  assert.match(source, /const quickStartProductsReady = summary\?\.has_any_products === true/);
  assert.match(source, /const quickStartStockReady = summary\?\.has_any_stock === true/);
  assert.match(source, /const quickStartTransactionReady = summary\?\.has_any_transactions === true/);
  assert.match(source, /const showQuickStart = summary != null && !\(quickStartProductsReady && quickStartStockReady && quickStartTransactionReady\)/);
  assert.match(source, /remainingDays != null && remainingDays <= 3\) \|\| !\["ACTIVE", "TRIALING"\]\.includes\(subscriptionStatus\)/);
  assert.match(source, /Sisa masa aktif .* hari · Paket /);
  assert.match(source, /allTrendDaysEmpty = lastSevenDays\.every\(day => day\.revenue === 0\)/);
  assert.match(source, /Grafik akan terisi otomatis setelah transaksi pertama/);
  assert.match(source, /Stok Aman/);
  assert.match(source, /Semua produk berada di atas batas minimal · Buka Stok/);
  assert.ok(source.includes("batas stok minimum (≤ 5 jika belum diatur)"));
  assert.match(source, /Produk Terlaris/);
  assert.ok(source.indexOf("Dashboard") < source.indexOf('["today","Hari Ini"]'));
  assert.ok(source.indexOf('["today","Hari Ini"]') < source.indexOf(">Laba Usaha</h2>"));
  assert.ok(source.indexOf("Mulai di sini") > source.indexOf(">Laba Usaha</h2>"));
});

test("warehouse mobile tabs and optional product pricing fields stay compact", async () => {
  const [source, navigation] = await Promise.all([
    read("apps/web/src/components/WarehouseView.tsx"),
    read("apps/web/src/components/warehouse/WarehouseNavigation.tsx")
  ]);
  assert.match(source, /WarehouseNavigation/);
  assert.match(navigation, /SegmentedTabs/);
  assert.match(navigation, /grid-cols-4/);
  assert.match(navigation, /mobileLabel:/);
  assert.match(navigation, /"Masuk"/);
  assert.match(navigation, /"Transfer"/);
  assert.match(navigation, /"Mutasi"/);
  assert.match(source, /cost_price:"",retail_price:""/);
  assert.match(source, /placeholder=\{\["cost_price","retail_price"\]\.includes\(k\)\?"0":undefined\}/);
  assert.match(source, /Opsi Grosir & Satuan Beli \(Opsional\)/);
  assert.match(source, /setAdvancedOptionsOpen\(p\.wholesale_price!=null\|\|conversionRate>1\|\|/);
});


test("user feedback is categorized, tenant-scoped, and no longer emits automatic client error events", async () => {
  const [support, button, superadmin] = await Promise.all([
    read("apps/api/src/routes/support.ts"),
    read("apps/web/src/components/BugReportButton.tsx"),
    readSuperadmin()
  ]);
  assert.match(support, /category: z\.enum\(\["SUGGESTION", "ISSUE", "UI_UX", "OTHER"\]\)\.default\("ISSUE"\)/);
  assert.match(support, /tenant_id: auth\.user\.tenant_id[\s\S]*?category: parsed\.data\.category[\s\S]*?page_path:/);
  assert.doesNotMatch(support, /supportRoutes\.post\("\/events"/);
  assert.match(button, /Kirim Masukan & Saran/);
  assert.match(button, /page_path: window\.location\.pathname/);
  assert.doesNotMatch(button, /\/api\/support\/events|unhandledrejection|addEventListener\("error"/);
  assert.match(superadmin, /category = c\.req\.query\("category"\)/);
  assert.match(superadmin, /admin_notes/);
  assert.doesNotMatch(superadmin, /superRoutes\.get\("\/errors"/);
});

test("Control Panel has three business-focused tabs and no technical Error API surface", async () => {
  const [page, insights, ui] = await Promise.all([
    read("apps/web/src/pages/AdminPage.tsx"),
    read("apps/web/src/pages/AdminInsights.tsx"),
    readUi()
  ]);
  const source = page + "\n" + insights;
  assert.match(page, /Ringkasan & Laba/);
  assert.match(page, /Daftar Usaha/);
  assert.match(page, /Masukan & Saran/);
  assert.ok(page.includes('<Modal open={!!selectedTenant}'));
  assert.match(ui, /role="dialog" aria-modal="true"/);
  assert.match(insights, /Catatan Perbaikan/);
  assert.match(insights, /Simpan Catatan Perbaikan/);
  assert.match(insights, /Saran Fitur/);
  assert.match(insights, /Kendala \/ Masalah/);
  assert.doesNotMatch(source, /Error API|Laporan bug|system_error_events|\/api\/superadmin\/errors/);
});

test("cashier floating cart, skeleton loading, and warehouse quick product search are present", async () => {
  const [pos, owner, transactions, audit, warehouse, operations, quickSearch, app, brandLoader] = await Promise.all([
    readPosView(),
    readOwnerDashboard(),
    read("apps/web/src/components/TransactionsView.tsx"),
    read("apps/web/src/components/AuditLogsView.tsx"),
    read("apps/web/src/components/WarehouseView.tsx"),
    read("apps/web/src/components/WarehouseOperationsView.tsx"),
    read("apps/web/src/components/ProductQuickSearch.tsx"),
    readAppSource(),
    read("apps/web/src/components/BrandLoader.tsx")
  ]);
  assert.ok(pos.includes("Lihat &amp; Bayar"));
  assert.ok(pos.includes("setCartModalOpen(true)"));
  assert.ok(pos.includes("grid grid-cols-2 gap-2.5 sm:grid-cols-2 xl:grid-cols-3"));
  assert.ok(pos.includes("line-clamp-2"));
  assert.match(pos, /onClick=\{\(\) => add\(p\)\}/);
  assert.doesNotMatch(pos, /togglePinned|is_pinned|<Pin/);
  assert.match(pos, /recentlyAdded/);
  for (const source of [owner, transactions]) assert.match(source, /animate-pulse/);
  assert.match(audit, /SkeletonBlock/);
  assert.match(app, /function BrandedLoading/);
  assert.match(app, /Memeriksa sesi/);
  assert.match(app, /Menyiapkan ruang kerja/);
  assert.match(app, /<BrandLoader/);
  assert.match(brandLoader, /#0D9488/);
  assert.match(brandLoader, /#102B5C/);
  assert.match(brandLoader, /motion-reduce:animate-none/);
  assert.match(await read("apps/web/src/components/warehouse/InboundStockForm.tsx"), /ProductQuickSearch/);
  assert.match(await read("apps/web/src/components/warehouse/StockTransferForm.tsx"), /ProductQuickSearch/);
  assert.match(warehouse, /supplier_name:inSupplier/);
  assert.match(warehouse, /supplier_invoice:inInvoice/);
  assert.match(operations, /ProductQuickSearch/);
  assert.doesNotMatch(operations, /Stok Masuk Supplier|SupplierReceiptView/);
  assert.match(quickSearch, /barcode/);
});


test("logout from missing or inactive profile ends the local Supabase session without local cache dependencies", async () => {
  const source = await readAppSource();
  const logoutStart = source.indexOf("const handleSignOut = useCallback");
  const logoutEnd = source.indexOf("const loadProfile", logoutStart);
  const logout = source.slice(logoutStart, logoutEnd);
  const signOutIndex = logout.indexOf('supabase.auth.signOut({scope:"local"})');
  assert.ok(signOutIndex >= 0, "logout must explicitly clear the local Supabase session");
  assert.doesNotMatch(logout, /offlineDb|IndexedDB/);
  assert.match(logout, /setSignOutError/);
  assert.match(source, /Mengeluarkan\.\.\./);
  assert.match(source, /disabled=\{signOutLoading\}/);
  assert.match(source, /Keluar gagal:/);
});


test("browser session expires after 12 hours idle with a five-minute warning", async () => {
  const source = await readAppSource();
  assert.match(source, /const idleLimit=12\*60\*60\*1000/);
  assert.match(source, /const warningLimit=5\*60\*1000/);
  assert.match(source, /supabase\.auth\.signOut\(\{scope:"local"\}\)/);
  assert.match(source, /Tetap Masuk/);
  assert.match(source, /pointerdown.*keydown.*touchstart.*scroll.*click/);
  assert.match(source, /localStorage\.setItem\(storageKey,String\(now\)\)/);
  assert.doesNotMatch(source, /offlineDb\.offlineTxs\.clear\(/);
});

test("initial session restoration is gated and React render failures show a recovery screen", async () => {
  const [app, main] = await Promise.all([
    readAppSource(),
    read("apps/web/src/main.tsx")
  ]);
  assert.match(app, /if\(authLoading\)return/);
  assert.match(main, /class AppErrorBoundary extends Component/);
  assert.match(main, /Muat Ulang Halaman/);
  assert.match(main, /<AppErrorBoundary><App\/><\/AppErrorBoundary>/);
});


test("browser API requests time out and owner dashboard exposes a retry instead of endless loading", async () => {
  const [api, owner] = await Promise.all([
    read("apps/web/src/lib/api.ts"),
    readOwnerDashboard()
  ]);
  assert.match(api, /const API_TIMEOUT_MS = 20_000/);
  assert.match(api, /controller\.abort\(new Error\("API_TIMEOUT"\)\)/);
  assert.match(api, /Server terlalu lama merespons/);
  assert.match(owner, /if \(loading && !summary\) return/);
  assert.match(owner, /onClick=\{\(\) => \{ void load\(\); void loadStable\(\); \}\}/);
  assert.match(owner, />Coba Lagi<\/button>/);
});

test("OwnerDashboard declares every React hook before its loading early return", async () => {
  const source = await readOwnerDashboard();
  const earlyReturn = source.indexOf("if (loading && !summary) return");
  assert.ok(earlyReturn >= 0, "dashboard loading early return must remain explicit");
  const hookCalls = [...source.matchAll(/\b(useState|useEffect|useMemo|useCallback|useRef)\s*\(/g)];
  assert.ok(hookCalls.length > 0, "expected React hooks in OwnerDashboard");
  for (const hook of hookCalls) {
    assert.ok(hook.index < earlyReturn, hook[1] + " must be declared before the loading early return");
  }
  assert.ok(source.indexOf("const lastSevenDays = useMemo(") < earlyReturn);
  assert.ok(source.indexOf("setSelectedTrendDay(latestTransactionDay)") < earlyReturn);
});


test("legacy service worker removes old caches, unregisters itself, and is never cached", async () => {
  const sw = await read("apps/web/public/sw.js");
  const headers = await read("apps/web/public/_headers");
  assert.match(sw, /self\.addEventListener\(["']install["'][\s\S]*?self\.skipWaiting\(\)/);
  assert.match(sw, /caches\.keys\(\)/);
  assert.match(sw, /caches\.delete\(cacheName\)/);
  assert.match(sw, /self\.registration\.unregister\(\)/);
  assert.match(sw, /client\.navigate\(client\.url\)/);
  assert.match(headers, /\/sw\.js[\s\S]*?Cache-Control: no-store/);
  assert.match(headers, /\/index\.html[\s\S]*?Cache-Control: no-cache, must-revalidate/);
  assert.doesNotMatch(headers, /\/assets\/\*[\s\S]*?Cache-Control:[^\n]*immutable/i);
});

test("API preflight cache and product catalog limits are bounded and tenant-scoped", async () => {
  const [index, products] = await Promise.all([
    read("apps/api/src/index.ts"),
    read("apps/api/src/routes/products.ts")
  ]);
  assert.match(index, /maxAge:\s*86400/);
  assert.match(products, /\.eq\("tenant_id", user\.tenant_id\)/);
  assert.match(products, /Math\.min\(requestedLimit, 1000\)/);
  assert.match(products, /query\.range\(\(page - 1\) \* limit, page \* limit - 1\)/);
  assert.match(products, /query\.limit\(limit\)/);
});

test("large ID enrichment queries use the shared 100-ID batching helper", async () => {
  const paths = [
    "apps/api/src/routes/inventory.ts",
    "apps/api/src/routes/transactions.ts",
    "apps/api/src/routes/operations.ts",
    "apps/api/src/routes/superadmin/tenants.ts"
  ];
  for (const path of paths) {
    const source = await read(path);
    assert.match(source, /queryInBatches/ , path + " must batch ID lookups");
  }
  const helper = await read("apps/api/src/lib/query-in-batches.mjs");
  assert.match(helper, /batchSize = 100/);
  assert.match(helper, /index \+= batchSize/);
});

test("online POS checkout reuses a stable key and database RPC deduplicates by tenant", async () => {
  const [pos, route, migration] = await Promise.all([
    readPosView(),
    read("apps/api/src/routes/transactions.ts"),
    read("supabase/migrations/20261216000002_batch1_security_tenant_isolation.sql")
  ]);
  assert.match(pos, /offline_sync_id:\s*submitKey/);
  assert.match(pos, /sessionStorage\.getItem\(storageKey\)[\s\S]*?setCheckoutKey\(record\.key\)/);
  assert.match(route, /p_offline_sync_id:\s*parsed\.data\.offline_sync_id/);
  assert.match(migration, /pg_advisory_xact_lock[\s\S]*?p_tenant_id::TEXT \|\| ':' \|\| p_offline_sync_id/);
  assert.match(migration, /t\.tenant_id = p_tenant_id AND t\.offline_sync_id = p_offline_sync_id/);
  assert.doesNotMatch(pos, /is_offline_sync|queueOfflineTransaction|offlineDb/);
});

test("OwnerDashboard uses Jakarta calendar dates and server-provided stock counts", async () => {
  const [source, operations] = await Promise.all([
    readOwnerDashboard(),
    read("apps/api/src/routes/operations.ts")
  ]);
  assert.match(source, /timeZone:\s*"Asia\/Jakarta"/);
  assert.match(source, /setUTCDate/);
  assert.doesNotMatch(source, /\/api\/inventory\/balances|\/api\/products\?limit=1000/);
  assert.match(source, /summary\?\.has_any_stock === true/);
  assert.match(operations, /summary\.total_active_products = totalActiveProducts/);
  assert.match(operations, /summary\.has_any_stock = hasAnyStock/);
});



test("Supabase token refresh and same-account focus preserve the active page and loaded profile", async () => {
  const source = await readAppSource();
  assert.ok(source.includes("const activeUserIdRef = useRef<string | null>(null)"));
  assert.ok(source.includes("const initialTabAppliedRef = useRef(false)"));
  assert.ok(source.includes("const sessionUserId = (session as { user?: { id?: string } } | null)?.user?.id ?? null"));
  assert.ok(source.includes("},[sessionUserId,isAdminPath,loadProfile])"));
  const authListenerStart = source.indexOf("supabase.auth.onAuthStateChange((event,current)=>");
  const authListenerEnd = source.indexOf("return()=>{mounted=false;sub.subscription.unsubscribe();};", authListenerStart);
  const authListener = source.slice(authListenerStart, authListenerEnd);
  assert.ok(authListener.includes('if(event==="SIGNED_OUT" || !current)'));
  assert.ok(authListener.includes("const accountChanged = activeUserIdRef.current !== currentUserId"));
  const accountChangeStart = authListener.indexOf("if(accountChanged){");
  const accountChangeEnd = authListener.indexOf("setSession(current)", accountChangeStart);
  const accountChangeBlock = authListener.slice(accountChangeStart, accountChangeEnd);
  assert.ok(accountChangeBlock.includes("setMe(null)"));
  assert.ok(accountChangeBlock.includes("initialTabAppliedRef.current = false"));
  assert.match(source, /if \(!initialTabAppliedRef\.current\) \{[\s\S]*?setTab\(savedTab && allowedTabs\.includes\(savedTab\) \? savedTab : fallbackTab\)[\s\S]*?initialTabAppliedRef\.current = true/);
  assert.ok(source.includes("activeUserIdRef.current = data.session?.user.id ?? null"));
});

test("product import preview validates wholesale price and minimum quantity as a pair", async () => {
  const [source, helpers] = await Promise.all([
    read("apps/api/src/routes/products.ts"),
    read("apps/api/src/lib/product-import-helpers.ts")
  ]);
  assert.match(source, /const importRowSchema = z\.object\([\s\S]*?\.superRefine\(\(row, context\) =>/);
  assert.ok(source.includes("hasWholesalePrice !== hasWholesaleMinimum"));
  assert.ok(source.includes("Harga grosir dan minimal jumlah grosir harus diisi berpasangan."));
  assert.ok(helpers.includes('issue.code === "custom" && issue.message'));
  for (const column of ["sku", "barcode", "nama_produk", "merek", "satuan_dasar", "satuan_beli", "isi_per_satuan_beli", "harga_modal", "harga_ecer", "harga_grosir", "min_qty_grosir", "aktif"]) {
    assert.ok(source.includes(column), "missing official Excel column " + column);
  }
});


test("active navigation survives Android tab discard and respects account role and admin path", async () => {
  const [app, warehouse] = await Promise.all([
    readAppSource(),
    read("apps/web/src/components/WarehouseView.tsx")
  ]);
  assert.match(app, /jalurstok:active-tab/);
  assert.match(app, /url\.searchParams\.set\("tab",tab\)/);
  assert.match(app, /window\.history\.replaceState/);
  assert.match(app, /allowedTabsForRole/);
  assert.match(app, /readSavedTab\(allowedTabs\)/);
  assert.match(app, /if\(!me \|\| !sessionUserId \|\| isAdminPath\)return/);
  assert.match(app, /clearSavedNavigation\(\)/);
  assert.match(app, /if\(isAdminPath\)return <Suspense/);
  assert.match(warehouse, /jalurstok:warehouse-tab/);
  assert.match(warehouse, /jalurstok:product-import-open/);
});

test("CSV product import uses a lightweight parser and preserves the 12-column template", async () => {
  const source = await read("apps/web/src/components/ProductImportModal.tsx");
  assert.match(source, /function parseCsvRecords\(content: string\): string\[\]\[\]/);
  assert.ok(source.includes('countDelimiter(";")>countDelimiter(",")'));
  assert.match(source, /if\(quoted&&text\[i\+1\]==='"'\)/);
  assert.ok(source.includes("async function parseCsvFile(file:File)"));
  assert.ok(source.includes("const parsedRows=await parseCsvFile(file);"));
  assert.match(source, /function downloadCsvTemplate\(\)/);
  assert.match(source, /Download Template CSV/);
  assert.match(source, /Import hanya menerima file \.csv atau tempelan langsung dari Excel\/Google Sheets/);
  assert.match(source, /Tempel dari Excel \/ Google Sheets/);
  assert.doesNotMatch(source, /exceljs|parseWorkbook/);
  const webManifest = JSON.parse(await read("apps/web/package.json"));
  assert.equal(webManifest.dependencies?.exceljs, undefined);
  const expected = ["sku", "barcode", "nama_produk", "merek", "satuan_dasar", "satuan_beli", "isi_per_satuan_beli", "harga_modal", "harga_ecer", "harga_grosir", "min_qty_grosir", "aktif"];
  for (const column of expected) assert.ok(source.includes('"' + column + '"'), "missing CSV column " + column);
});

test("jsPDF remains bundled by Vite and obsolete QR/barcode packages are removed", async () => {
  const manifest = JSON.parse(await read("apps/web/package.json"));
  assert.ok(manifest.dependencies?.jspdf, "jspdf must be a runtime dependency of @jalurstok/web");
  assert.equal(manifest.dependencies?.qrcode, undefined);
  assert.equal(manifest.dependencies?.jsbarcode, undefined);
  assert.equal(manifest.devDependencies?.["@types/qrcode"], undefined);
  const viteConfig = await read("apps/web/vite.config.ts");
  assert.doesNotMatch(viteConfig, /external\s*:[\s\S]{0,240}["']jspdf["']/, "Vite must not externalize PDF or barcode libraries");
});

test("receipts use content-sized 80mm PDF and trial verification seal", async () => {
  const [receipt, pos, transactions] = await Promise.all([
    read("apps/web/src/lib/receipt.ts"),
    readPosView(),
    read("apps/web/src/components/TransactionsView.tsx")
  ]);
  assert.match(receipt, /import\("jspdf"\)/);
  assert.doesNotMatch(receipt, /jsbarcode/);
  assert.match(receipt, /format:\s*\[80,\s*height\]/);
  assert.match(receipt, /format:\s*\[80,\s*1000\]/);
  assert.match(await read("apps/web/src/lib/verified-badge.ts"), /Powered by JalurStok/);
  assert.match(receipt, /data\.isTrial/);
  assert.doesNotMatch(receipt, /cek-nota|diterbitkan secara resmi|Nota resmi dari/);
  assert.match(receipt, /Terima kasih atas kepercayaan Anda\./);
  assert.match(receipt, /VERIFIED_BADGE_THERMAL_SVG/);
  assert.match(receipt, /trial-badge svg\{display:block;width:42mm;height:auto;margin:0 auto\}/);
  assert.match(receipt, /export async function printReceipt/);
  assert.match(receipt, /await waitForImages\(popup\.document\)[\s\S]*?popup\.print\(\)/);
  assert.match(pos, /await tools\.printReceipt\(receiptPdfData, popup\)/);
  assert.match(transactions, /await printReceipt\(/);
});

test("cashier only shows location selector when more than one unlocked location is available", async () => {
  const source = await readPosView();
  assert.match(source, /const selectableLocations = locations\.filter\(\(l\) => !l\.is_locked\)/);
  assert.match(source, /privileged && selectableLocations\.length > 1/);
  assert.match(source, /availableRows\[0\]\?\.id \|\| ""/);
  assert.match(source, /Lokasi transaksi/);
});

test("Level 1A QRIS endpoints are owner-only and keep logo and QRIS storage paths isolated", async () => {
  const source = await read("apps/api/src/routes/business-profile.ts");
  const qrisRoutes = source.slice(source.indexOf('routes.post("/qris-image"'));
  assert.match(qrisRoutes, /routes\.post\("\/qris-image"[\s\S]*?user\.role !== "OWNER"/);
  assert.match(qrisRoutes, /routes\.delete\("\/qris-image"[\s\S]*?user\.role !== "OWNER"/);
  assert.match(qrisRoutes, /routes\.patch\("\/qris-payload"[\s\S]*?user\.role !== "OWNER"/);
  assert.match(source, /\$\{user\.tenant_id\}\/qris-\$\{crypto\.randomUUID\(\)\}/);
  assert.match(source, /kind: "logo" \| "qris"/);
  assert.match(source, /kind === "qris" \? \(isQrisPath \? path : null\) : \(!isQrisPath \? path : null\)/);
  assert.match(source, /previousObjectPath\(current\.logo_url, user\.tenant_id\)/);
  assert.match(source, /previousObjectPath\(current\.qris_image_url, user\.tenant_id, "qris"\)/);
  assert.match(source, /parseQris\(normalized\)/);
});

test("QRIS helpers validate EMVCo TLV and implement CRC-16/CCITT-FALSE without dependencies", async () => {
  const [api, web, tests] = await Promise.all([
    read("apps/api/src/lib/qris-emv.ts"),
    read("apps/web/src/lib/qris-emv.ts"),
    read("apps/api/src/lib/qris-emv.test.mjs")
  ]);
  for (const helper of [api, web]) {
    assert.match(helper, /startsWith\("000201"\)/);
    assert.match(helper, /0x1021/);
    assert.match(helper, /0xffff/);
    assert.match(helper, /merchantName:[\s\S]*?merchantCity:/);
    assert.match(helper, /export function buildDynamicQris/);
  }
  for (const scenario of ["valid EMVCo TLV", "invalid CRC", "corrupt TLV length", "converts to dynamic", "existing amount tag", "invalid amounts"]) assert.ok(tests.includes(scenario), "missing QRIS test: " + scenario);
});

test("QRIS frontend remains compatible with enforced CSP and adds no QR/barcode dependency", async () => {
  const [headers, manifest, lock, branding, pos, qrSvg, qrEncoder] = await Promise.all([
    read("apps/web/public/_headers"),
    read("apps/web/package.json"),
    read("package-lock.json"),
    read("apps/web/src/components/BusinessBrandingSettings.tsx"),
    readPosView(),
    read("apps/web/src/components/QrisCodeSvg.tsx"),
    read("apps/web/src/lib/qr-encode.ts")
  ]);
  assert.match(headers, /img-src 'self' data: blob: https:\/\/\*\.supabase\.co https:\/\/jalurstok\.my\.id/);
  assert.doesNotMatch(headers, /script-src[^;]*unsafe-(?:eval|inline)/);
  assert.equal(manifest.dependencies?.qrcode, undefined);
  assert.equal(manifest.devDependencies?.["@types/qrcode"], undefined);
  assert.equal(manifest.dependencies?.jsbarcode, undefined);
  assert.doesNotMatch(lock, /node_modules\/(?:qrcode|@types\/qrcode|jsbarcode)/);
  assert.match(branding, /QRIS Toko \(Pembayaran Non-Tunai\)/);
  assert.match(branding, /000201/);
  assert.doesNotMatch(branding, /Uji Preview QRIS Dinamis/);
  assert.match(branding, /showManualQrisInput&&/);
  assert.match(branding, /QRIS Dinamis siap dipakai di kasir/);
  assert.match(pos, /alt="QRIS statis toko"/);
  assert.match(pos, /QRIS Dinamis Nominal Otomatis/);
  assert.match(pos, /qrisExpanded&&\(dynamicQrisPayload\|\|qrisImageUrl\)/);
  assert.match(pos, /buildDynamicQris/);
  assert.match(qrSvg, /shapeRendering="crispEdges"/);
  assert.match(qrSvg, /fill="#ffffff"/);
  assert.match(qrSvg, /fill="#000000"/);
  assert.doesNotMatch(qrSvg, /dangerouslySetInnerHTML|<canvas|data:/);
  assert.match(qrEncoder, /0x11d/);
  assert.match(qrEncoder, /formatInformation/);
  assert.match(pos, /Cek notifikasi pembayaran masuk di HP merchant\/owner sebelum menyimpan transaksi/);
});


test("QRIS image auto-read uses native QR detection, validates EMVCo, and releases image resources", async () => {
  const reader = await read("apps/web/src/lib/qris-reader.ts");
  assert.match(reader, /BarcodeDetector/);
  assert.match(reader, /if \(!Detector\) return \{ status: "unsupported" \}/);
  assert.match(reader, /formats: \["qr_code"\]/);
  assert.match(reader, /parseQris\(value\)\.valid/);
  assert.match(reader, /bitmap\.close\(\)/);
  assert.match(reader, /URL\.revokeObjectURL\(objectUrl\)/);
  assert.match(reader, /finally\s*\{\s*cleanup\(\)/);
});

test("QRIS camera mode never falls back to EAN decoding and owner confirms payload save", async () => {
  const [scanner, branding] = await Promise.all([
    read("apps/web/src/components/BarcodeScanner.tsx"),
    read("apps/web/src/components/BusinessBrandingSettings.tsx")
  ]);
  assert.match(scanner, /formats\?:string\[\]/);
  assert.match(scanner, /formats\?\?\["ean_13"/);
  assert.match(scanner, /!qrMode&&canvasRef\.current/);
  assert.match(branding, /formats=\{\["qr_code"\]\}/);
  assert.match(branding, /setQrisText\(normalized\)/);
  assert.match(branding, /Simpan QRIS/);
  assert.match(branding, /\/api\/business-profile\/qris-payload/);
  assert.match(branding, /onClick=\{\(\)=>void saveQrisPayload\(qrisText\.trim\(\)\)\}/);
});

test("QRIS photo upload remains independent from automatic detection support or failures", async () => {
  const branding = await read("apps/web/src/components/BusinessBrandingSettings.tsx");
  const uploadStart = branding.indexOf("async function uploadQris(");
  const uploadEnd = branding.indexOf("async function removeQrisImage()", uploadStart);
  const upload = branding.slice(uploadStart, uploadEnd);
  assert.match(upload, /void detectQrisFromFile\(file\)/);
  assert.match(upload, /\.catch\(/);
  assert.match(upload, /\/api\/business-profile\/qris-image/);
  assert.doesNotMatch(upload, /await detectQrisFromFile/);
});
