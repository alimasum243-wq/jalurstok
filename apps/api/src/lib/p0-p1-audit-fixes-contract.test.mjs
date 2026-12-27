import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const read = (p) => readFile(join(root, p), "utf8");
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


test("P0/P1 DB hardening migration covers default privileges, payable uniqueness, billing void guard, billing summary, and AR/AP tenant delete", async () => {
  const sql = await read("supabase/migrations/20261226020000_hardening_default_privileges_and_billing_summary.sql");
  assert.ok(sql.includes("ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated"));
  assert.ok(sql.includes("supplier_payables_purchase_active_uidx"));
  assert.ok(sql.includes("IF v_previous_status = 'VOID' THEN"));
  assert.ok(sql.includes("BILLING_VOIDED"));
  assert.ok(sql.includes("CREATE OR REPLACE FUNCTION public.platform_billing_summary_v1()"));
  assert.ok(sql.includes("GRANT EXECUTE ON FUNCTION public.platform_billing_summary_v1() TO service_role"));
  assert.ok(!sql.includes("jalurstok.allow_tenant_delete"), "must not rely on spoofable custom GUC");
  assert.ok(sql.includes("ALTER TABLE public.customer_receivable_payments DISABLE TRIGGER customer_receivable_payments_append_only;"));
  assert.ok(sql.includes("ALTER TABLE public.customer_receivable_payments ENABLE TRIGGER customer_receivable_payments_append_only;"));
  assert.ok(sql.includes("ALTER TABLE public.supplier_payable_payments DISABLE TRIGGER supplier_payable_payments_append_only;"));
  assert.ok(sql.includes("ALTER TABLE public.supplier_payable_payments ENABLE TRIGGER supplier_payable_payments_append_only;"));
  for (const tbl of ["customer_receivable_payments", "customer_receivables", "customers", "supplier_payable_payments", "supplier_payables", "stock_purchases", "suppliers"]) {
    assert.ok(sql.includes("DELETE FROM public." + tbl + " WHERE tenant_id = p_tenant_id;"), "delete_tenant_data_atomic must delete " + tbl);
  }
});

test("P1 SQL migration fixes landed cost AVCO, import protection, credit receipt status, checkout v2 idempotency, and team_activities gating", async () => {
  const sql = await read("supabase/migrations/20261226030000_p1_landed_cost_import_credit_receipt_and_entitlements.sql");
  assert.ok(sql.includes("ADD COLUMN IF NOT EXISTS shipping_cost_locked_at TIMESTAMPTZ NULL"));
  assert.ok(sql.includes("Harga beli wajib diisi jika ongkos kirim lebih dari 0."));
  assert.ok(sql.includes("PURCHASE_SHIPPING_UPDATED"));
  assert.ok(sql.includes("Landed cost sudah dikunci setelah penerimaan barang dimulai."));
  assert.ok(sql.includes("pi.purchase_id = p_purchase_id AND pi.qty_received_base > 0"));
  assert.ok(sql.includes("shipping_cost_locked_at = COALESCE(p.shipping_cost_locked_at, pg_catalog.now())"));
  assert.ok(sql.includes("GREATEST(0, f.target_cents - pg_catalog.sum(f.base_cents) OVER ())"));
  assert.ok(sql.includes("Perubahan satuan dasar, satuan beli, atau konversi tidak diizinkan melalui import."));
  const importFn = sql.slice(sql.indexOf("CREATE OR REPLACE FUNCTION public.commit_product_import_batch"), sql.indexOf("REVOKE ALL ON FUNCTION public.commit_product_import_batch"));
  const loopStart = importFn.indexOf("FOR v_item IN SELECT value");
  const loopBegin = importFn.indexOf("BEGIN", loopStart);
  assert.ok(loopBegin > loopStart && importFn.indexOf("v_initial_stock :=", loopStart) > loopBegin, "row initial_stock cast must be inside per-row BEGIN/EXCEPTION");
  assert.ok(importFn.indexOf("v_conversion_rate :=", loopStart) > loopBegin, "row conversion_rate cast must be inside per-row BEGIN/EXCEPTION");
  assert.ok(importFn.indexOf("v_cost_price :=", loopStart) > loopBegin, "row cost_price cast must be inside per-row BEGIN/EXCEPTION");
  const returnFn = sql.slice(sql.indexOf("CREATE OR REPLACE FUNCTION public.process_customer_return"), sql.indexOf("REVOKE ALL ON FUNCTION public.process_customer_return"));
  const typeofIdx = returnFn.indexOf("pg_catalog.jsonb_typeof(p_items) <> 'array'");
  const lenIdx = returnFn.indexOf("pg_catalog.jsonb_array_length(p_items) > 200");
  assert.ok(typeofIdx > 0 && lenIdx > typeofIdx && returnFn.slice(typeofIdx, lenIdx).includes("END IF;"), "process_customer_return must check array type before jsonb_array_length");
  for (const [fnName, argName] of [
    ["process_stock_purchase", "p_items"],
    ["receive_stock_purchase_items", "p_items"],
    ["commit_product_import_batch", "p_rows"]
  ]) {
    const fnSql = sql.slice(sql.indexOf("CREATE OR REPLACE FUNCTION public." + fnName), sql.indexOf("REVOKE ALL ON FUNCTION public." + fnName));
    const tIdx = fnSql.indexOf("pg_catalog.jsonb_typeof(" + argName + ") <> 'array'");
    const lIdx = fnSql.indexOf("pg_catalog.jsonb_array_length(" + argName + ")");
    assert.ok(tIdx > 0 && lIdx > tIdx && fnSql.slice(tIdx, lIdx).includes("END IF;"), fnName + " must check array type before jsonb_array_length");
  }
  assert.ok(sql.includes("WHEN tx.payment_method = 'CREDIT' THEN 'Kredit / Tempo'"));
  assert.ok(sql.includes("'BELUM LUNAS'"));
  assert.ok(sql.includes("'remaining_amount'"));
  const verifyFn = sql.slice(sql.indexOf("CREATE OR REPLACE FUNCTION public.verify_transaction_receipt"), sql.indexOf("REVOKE ALL ON FUNCTION public.verify_transaction_receipt"));
  for (const pii of ["customer_name", "customer_phone", "cost_price"]) assert.ok(!verifyFn.includes(pii), "verify_transaction_receipt must omit " + pii);
  assert.ok(sql.includes("v_existing_payment_method IS DISTINCT FROM p_payment_method OR v_existing_voided_at IS NOT NULL"));
  assert.ok(sql.includes("IF v_damaged_units > 0 AND v_team_activities_enabled THEN"));
  assert.ok(sql.includes("IF v_discrepancy_count > 0 AND v_team_activities_enabled THEN"));
  assert.ok(sql.includes("'STOCK_OPNAME'"));
});

test("P0/P1 API routes enforce authorization, idempotency, void safety, entitlements, and aggregate billing", async () => {
  const [receivables, locations, transactions, activities, products, purchases, superadmin, docs] = await Promise.all([
    read("apps/api/src/routes/receivables.ts"),
    read("apps/api/src/routes/locations.ts"),
    read("apps/api/src/routes/transactions.ts"),
    read("apps/api/src/routes/reconciliation-activities.ts"),
    read("apps/api/src/routes/products.ts"),
    read("apps/api/src/routes/purchases.ts"),
    readSuperadmin(),
    read("docs/SUPERADMIN.md")
  ]);
  assert.ok(receivables.includes("if (existing.transaction_id)"));
  assert.ok(receivables.includes('.is("transaction_id", null)'));
  assert.ok(locations.includes('user.role === "WAREHOUSE_ADMIN" && user.assigned_location_id !== id.data'));
  assert.ok(transactions.includes('const privileged = user.role === "OWNER";'));
  assert.ok(transactions.includes('customer_phone: user.role === "WAREHOUSE_ADMIN" ? null : r.customer_phone'));
  assert.ok(transactions.includes('IDEMPOTENCY_KEY_REQUIRED",message:"Idempotency-Key wajib diisi untuk retur pembeli."'));
  assert.ok(activities.includes('canAccess(c.get("auth").subscription?.plan,"OWNER","team_activities")'));
  assert.ok(products.includes("patch.base_unit !== undefined && patch.base_unit !== current.base_unit"));
  assert.ok(purchases.includes("p_shipping_cost:parsed.data.shipping_cost??null"));
  assert.ok(purchases.includes("function isAssignedLocation("));
  assert.ok(purchases.includes('purchaseQuery = purchaseQuery.eq("location_id", user.assigned_location_id)'));
  assert.ok(purchases.includes("if (!isAssignedLocation(user, parsed.data.location_id))"));
  assert.ok(purchases.includes('.select("location_id")'), "warehouse admin receive/cancel must verify PO location");
  assert.ok(superadmin.includes('admin.rpc("platform_billing_summary_v1")'));
  assert.ok(superadmin.includes('current.status==="VOID"&&patch.status==="PAID"'));
  assert.ok(docs.includes("MFA (TOTP) wajib diaktifkan"));
});

test("P1 frontend preserves PR #149 branding while rendering credit receipt status and PO receive shipping", async () => {
  const [receipt, txView, verifyPage, purchaseView] = await Promise.all([
    read("apps/web/src/lib/receipt.ts"),
    read("apps/web/src/components/TransactionsView.tsx"),
    read("apps/web/src/pages/ReceiptVerificationPage.tsx"),
    read("apps/web/src/components/PurchaseView.tsx")
  ]);
  assert.ok(receipt.includes('doc.text("Jalur",R-stokWidth,y+5'));
  assert.ok(receipt.includes("safeLogoUrl"));
  assert.ok(receipt.includes("verificationOrigin()"));
  assert.ok(receipt.includes('escapeHtml(data.payment==="CREDIT"&&status==="BELUM LUNAS"?"KREDIT / BELUM LUNAS":status)'));
  assert.ok(txView.includes("txReceiptStatus"));
  assert.ok(verifyPage.includes("KREDIT · BELUM LUNAS"));
  assert.ok(verifyPage.includes("Sisa Piutang"));
  assert.ok(purchaseView.includes("receiveShippingCost"));
  assert.ok(purchaseView.includes("shipping_cost_locked_at"));
});