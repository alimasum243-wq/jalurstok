import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const root=fileURLToPath(new URL("../../../../",import.meta.url));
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
const appSourcePaths = ["apps/web/src/App.tsx","apps/web/src/components/app/types.ts","apps/web/src/components/app/OfflineGuardView.tsx","apps/web/src/components/app/PasswordRecoveryView.tsx","apps/web/src/components/app/DesktopSidebar.tsx"];
const readAppSource = async () => (await Promise.all(appSourcePaths.map(path => read(path)))).join("\n");
const readUi = async () => (await Promise.all(["apps/web/src/components/ui.tsx","apps/web/src/components/ui/button.tsx","apps/web/src/components/ui/data-table.tsx","apps/web/src/components/ui/feedback.tsx","apps/web/src/components/ui/filter.tsx","apps/web/src/components/ui/layout.tsx","apps/web/src/components/ui/overlay.tsx"].map(path => read(path)))).join("\n");

test("shared UI has toast stack, Drawer, and searchable sticky DataTable",async()=>{const ui=await readUi();assert.match(ui,/export function ToastProvider/);assert.match(ui,/role=\{item\.variant==="error"\?"alert":"status"\}/);assert.doesNotMatch(ui,/aria-live="polite"/);assert.match(ui,/export function Drawer/);assert.match(ui,/role="dialog"/);assert.match(ui,/sticky top-0/);assert.match(ui,/searchable = false/);assert.match(ui,/debouncedSearch/);});
test("desktop sidebar reuses role-filtered nav and retains quick-jump and mobile navigation",async()=>{const app=await readAppSource();assert.match(app,/Navigasi desktop/);assert.match(app,/desktopSidebarCollapsed/);assert.match(app,/Ctrl K/);assert.match(app,/quickJumpOpen/);assert.match(app,/aria-label="Navigasi utama"/);for(const guard of ["canAccess","receivablesEnabled","payablesEnabled","salesFeaturesEnabled","allowCredit","validTabs"])assert.ok(app.includes(guard),guard);});
test("purchase UI gates shipping and previews landed cost",async()=>{const view=await read("apps/web/src/components/PurchaseView.tsx");assert.match(view,/planId==="SALES_PRO"\|\|planId==="WHOLESALE"/);assert.match(view,/shipping_cost:shippingEnabled/);assert.match(view,/Ongkos Kirim Pembelian/);assert.match(view,/Estimasi total landed cost/);assert.match(view,/row\.shipping_cost/);});
test("self-hosting, MIT license and demo-only seed are present",async()=>{const [readme,seed,license]=await Promise.all([read("README.md"),read("supabase/seed-demo.sql"),read("LICENSE")]);assert.match(readme,/Self-Hosting/);assert.match(readme,/\$0\/bulan/);assert.match(seed,/NEVER RUN THIS FILE IN PRODUCTION/);assert.match(seed,/DEMO JalurStok/);assert.match(license,/MIT License/);assert.doesNotMatch(seed,/@gmail\.com|password\s*[:=]|service_role/i);});

test("warehouse catalog workflow and shared domain helpers are split into focused modules",async()=>{
 const [view,hook,types,formatters]=await Promise.all([read("apps/web/src/components/WarehouseView.tsx"),read("apps/web/src/components/warehouse/useWarehouseCatalog.ts"),read("apps/web/src/components/warehouse/types.ts"),read("apps/web/src/components/warehouse/formatters.ts")]);
 assert.match(view,/useWarehouseCatalog/);assert.doesNotMatch(view,/async function makeCatalogPdf/);assert.match(hook,/page<=100/);assert.match(hook,/downloadCatalogPdf/);assert.match(hook,/shareCatalogPdf/);assert.match(types,/WarehouseLocation/);assert.match(types,/WarehouseLedger/);assert.match(formatters,/getWarehouseStockBadge/);assert.match(view,/role === "OWNER"[\s\S]*?Koreksi HPP/);assert.match(view,/Idempotency-Key/);
 const [costModal,inboundForm,transferForm]=await Promise.all([read("apps/web/src/components/warehouse/CostCorrectionModal.tsx"),read("apps/web/src/components/warehouse/InboundStockForm.tsx"),read("apps/web/src/components/warehouse/StockTransferForm.tsx")]);
 assert.match(view,/CostCorrectionModal/);assert.match(view,/InboundStockForm/);assert.match(view,/StockTransferForm/);
 assert.match(costModal,/role === "OWNER"/);assert.match(costModal,/costKey/);assert.match(costModal,/"Idempotency-Key":costKey/);
 assert.match(view,/"Idempotency-Key":inboundKey\.current/);assert.match(view,/"Idempotency-Key":transferKey\.current/);
 assert.match(inboundForm,/Catat Stok Masuk/);assert.match(transferForm,/Proses Transfer/);
});

test("desktop sidebar starts below compact header and duplicate horizontal nav is hidden on large screens",async()=>{
 const [app,warehouse]=await Promise.all([readAppSource(),read("apps/web/src/components/WarehouseView.tsx")]);
 assert.match(warehouse,/import \{ useWarehouseCatalog \} from "\.\/warehouse\/useWarehouseCatalog"/);
 assert.match(app,/<nav className="mx-auto hidden max-w-7xl flex-wrap items-center gap-1 px-4 pb-2 md:flex lg:hidden">/);
 assert.match(app,/<aside aria-label="Navigasi desktop" className=\{[^}]*top-\[4\.2rem\]/);
});
