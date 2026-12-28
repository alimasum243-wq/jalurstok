import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const readPosView=async()=>(await Promise.all(["apps/web/src/components/PosView.tsx","apps/web/src/components/pos/types.ts","apps/web/src/components/pos/QuickCustomerModal.tsx","apps/web/src/components/pos/ThermalReceiptPrint.tsx","apps/web/src/components/pos/QrisFullscreenModal.tsx","apps/web/src/components/pos/ProductCatalogSection.tsx"].map(path=>read(path)))).join("\n");
const read = path => readFile(join(root, path), "utf8");

const readOwnerDashboard = async () => {
  const paths = ["apps/web/src/components/OwnerDashboard.tsx","apps/web/src/components/owner-dashboard/types.ts","apps/web/src/components/owner-dashboard/CashInAndDepositsSection.tsx","apps/web/src/components/owner-dashboard/SalesPerformanceSection.tsx","apps/web/src/components/owner-dashboard/TrendSevenDaysSection.tsx","apps/web/src/components/owner-dashboard/TopProductsSection.tsx","apps/web/src/components/owner-dashboard/RecentExpensesSection.tsx"];
  return (await Promise.all(paths.map(path => read(path)))).join("\n");
};
const appSourcePaths = ["apps/web/src/App.tsx","apps/web/src/components/app/types.ts","apps/web/src/components/app/OfflineGuardView.tsx","apps/web/src/components/app/PasswordRecoveryView.tsx","apps/web/src/components/app/DesktopSidebar.tsx"];
const readAppSource = async () => (await Promise.all(appSourcePaths.map(path => read(path)))).join("\n");

test("POS exposes three standard payment methods plus package-gated credit and retains the combined non-cash filter", async () => {
  const [pos, labels, history, dashboard] = await Promise.all([
    readPosView(),
    read("apps/web/src/lib/labels.ts"),
    read("apps/web/src/components/TransactionsView.tsx"),
    readOwnerDashboard()
  ]);
  assert.ok(pos.includes('useState<"CASH" | "TRANSFER" | "QRIS" | "CREDIT">("CASH")'));
  assert.ok(pos.includes('allowCredit&&<button type="button" onClick={()=>setPay("CREDIT")}'));
  assert.match(pos, /grid gap-2 \$\{allowCredit\?/);
  assert.match(pos, /payment_method: pay/);
  assert.match(pos, /pembayaran melalui transfer bank di luar aplikasi/);
  assert.match(labels, /TRANSFER: "Transfer"/);
  assert.match(labels, /QRIS: "QRIS"/);
  assert.match(labels, /OWNER: "Pemilik"/);
  assert.match(labels, /SALES: "Sales"/);
  assert.match(labels, /WAREHOUSE: "Gudang"/);
  assert.match(labels, /STORE: "Toko"/);
  assert.match(labels, /SALES_AGENT: "Stok Sales"/);
  assert.match(labels, /Pencatatan pembayaran non-tunai \(diproses di luar aplikasi\)\./);
  assert.match(history, /paymentFilter==="NON_CASH"\?tx\.payment_method==="TRANSFER"\|\|tx\.payment_method==="QRIS"/);
  assert.match(dashboard, /Non-Tunai/);
  assert.match(dashboard, /Pencatatan pembayaran non-tunai \(diproses di luar aplikasi\)\./);
  assert.doesNotMatch(dashboard, /Transfer Bank, QRIS/);
  assert.match(pos, /setPay\("QRIS"\)/);
  assert.ok(pos.includes('pay==="QRIS"') && pos.includes("Cetak QRIS"));
});

test("POS mobile bottom-sheet cart and contact picker have safe fallbacks", async () => {
  const pos = await readPosView();
  assert.ok(pos.includes('import { Modal } from "./ui"'));
  assert.ok(pos.includes("cartModalOpen"));
  assert.ok(pos.includes("hidden lg:block"));
  assert.ok(pos.includes("setCartModalOpen(true)"));
  assert.ok(pos.includes("pb-28 lg:pb-0"));
  assert.doesNotMatch(pos, /new IntersectionObserver|cartRef\.current/);
  assert.ok(pos.includes('contactNavigator.contacts.select(["name", "tel"], { multiple: false })'));
  assert.ok(pos.includes("Akses kontak tersedia di Chrome Android; silakan ketik manual"));
  assert.ok(pos.includes('error.name === "AbortError"'));
  assert.ok(pos.includes('startsWith("+62")'));
  assert.ok(pos.includes('aria-label="Pilih dari kontak HP"'));
});

test("receipt PDF is lazy-loaded with jsPDF and trial branding is conditional", async () => {
  const [receipt, badge, whatsapp, pos, history, app] = await Promise.all([
    read("apps/web/src/lib/receipt.ts"),
    read("apps/web/src/lib/verified-badge.ts"),
    read("apps/web/src/lib/whatsapp.ts"),
    readPosView(),
    read("apps/web/src/components/TransactionsView.tsx"),
    readAppSource()
  ]);
  assert.match(receipt, /await import\("jspdf"\)/);
  assert.match(badge, /Powered by JalurStok/);
  assert.match(receipt, /data\.isTrial/);
  assert.match(receipt, /nav\.share\(\{files:\[file\],title:file\.name,text:/);
  assert.match(whatsapp, /openWhatsAppRenewal/);
  assert.match(whatsapp, /buildWhatsAppContactUrl\(params\.supportWhatsapp \?\? "6285777792792", message\)/);
  assert.match(pos, /subscriptionStatus === "TRIALING"/);
  assert.match(history, /subscriptionStatus==="TRIALING"/);
  assert.match(app, /subscriptionStatus=\{me\.subscription\?\.status\?\?""\} role=\{role\}/);
});

test("landing and business menu use consistent branding and payment copy", async () => {
  const [landing, app, teamLocations, warehouse, salesView] = await Promise.all([
    read("apps/web/src/pages/LandingPage.tsx"),
    readAppSource(),
    read("apps/web/src/components/TeamLocationsView.tsx"),
    read("apps/web/src/components/WarehouseOperationsView.tsx"),
    read("apps/web/src/components/RoleOperationsView.tsx")
  ]);
  assert.match(landing, /Catat pembayaran Tunai dan Non-Tunai dengan perhitungan harga grosir otomatis/);
  assert.match(landing, /tetap ringan dan hemat kuota di HP standar dengan koneksi internet aktif/);
  assert.match(landing, /Sales Kanvas adalah tim Sales yang membawa Stok Sales sendiri/);
  assert.match(app, /Profil, Logo & Tim/);
  assert.doesNotMatch(app, /Kelola Tim & Usaha/);
  assert.match(teamLocations, /Gudang = penyimpanan utama · Toko = tempat kasir · Stok Sales = stok yang dibawa tim Sales/);
  assert.match(warehouse, /Stok Sales adalah persediaan yang dibawa tim Sales di lapangan/);
  assert.match(warehouse, /rincian stok Gudang, Toko, serta Stok Sales/);
  assert.match(warehouse, /<span className="text-xs font-semibold">Stok Sales<\/span>/);
  assert.match(salesView, /Belum ada Stok Sales yang ditugaskan/);
  assert.doesNotMatch(salesView, /lokasi Sales/);
});


test("desktop owner menu stays inside the header ref and exposes safe sign out", async () => {
 const app = await readAppSource();
 const headerStart = app.indexOf('<header ref={menuContainerRef}'); const headerEnd = app.indexOf("</header>", headerStart); const menuStart = app.indexOf('role="menu"', headerStart);
 assert.ok(headerStart >= 0 && headerEnd > headerStart && menuStart > headerStart && menuStart < headerEnd);
 assert.ok(app.slice(menuStart, headerEnd).includes("absolute right-0 top-full z-40 mt-2"));
 assert.ok(app.slice(menuStart, headerEnd).includes("Keluar dari JalurStok"));
 assert.ok(app.includes('event.key==="Escape"'));
 assert.ok(app.includes("menuContainerRef.current?.contains(event.target)"));
});

test("checkout success is independent from catalog refresh and timeout warns against duplicates", async () => {
 const pos = await readPosView(); const tx = await read("apps/api/src/routes/transactions.ts");
 assert.ok(pos.includes("Transaksi berhasil disimpan.")); assert.ok(pos.includes("Transaksi tersimpan, tetapi daftar stok belum diperbarui."));
 assert.ok(pos.includes("Periksa Riwayat Penjualan terlebih dahulu sebelum menyimpan ulang")); assert.ok(pos.includes("void loadProducts(false)"));
 assert.ok(tx.includes('rpc("process_sale_checkout_v2"')); assert.ok(tx.includes("p_location_id: locationId")); assert.ok(tx.includes("p_cash_received:"));
});
