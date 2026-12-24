import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const read = path => readFile(join(root, path), "utf8");
const migrationPath = "supabase/migrations/20261225010000_benchmark_foundation_and_payment_ledger.sql";

test("benchmark migration adds product and stock-opname fields with constraints and index", async () => {
  const sql = await read(migrationPath);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS is_pinned BOOLEAN NOT NULL DEFAULT FALSE/i);
  assert.match(sql, /products_tenant_pinned_active_name_idx[\s\S]*?ON public\.products \(tenant_id, name\)[\s\S]*?WHERE is_pinned = TRUE AND is_active = TRUE/i);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS order_multiple INTEGER/i);
  assert.match(sql, /CHECK \(order_multiple IS NULL OR order_multiple >= 1\)/i);
  assert.doesNotMatch(sql, /reorder_target/i);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS count_revision INTEGER NOT NULL DEFAULT 1/i);
  assert.match(sql, /CHECK \(count_revision >= 1\)/i);
});

test("all new benchmark tables have required columns, checks, keys, indexes and deny-all RLS", async () => {
  const sql = await read(migrationPath);
  for (const table of ["transaction_payments", "held_orders", "cash_drawer_movements", "product_units"]) {
    assert.match(sql, new RegExp("CREATE TABLE IF NOT EXISTS public\\." + table + "\\s*\\(", "i"));
    assert.match(sql, new RegExp("ALTER TABLE public\\." + table + " ENABLE ROW LEVEL SECURITY", "i"));
    assert.match(sql, new RegExp("public\\." + table + "[\\s\\S]*?FROM PUBLIC, anon, authenticated", "i"));
  }
  assert.match(sql, /payment_method IN \('CASH', 'TRANSFER', 'QRIS', 'CREDIT'\)/);
  assert.match(sql, /amount NUMERIC\(14,2\) NOT NULL CHECK \(amount > 0\)/);
  assert.match(sql, /cash_received NUMERIC\(14,2\) NULL CHECK \(cash_received IS NULL OR cash_received >= 0\)/);
  assert.match(sql, /change_amount NUMERIC\(14,2\) NOT NULL DEFAULT 0 CHECK \(change_amount >= 0\)/);
  assert.match(sql, /items_json JSONB NOT NULL CHECK \(pg_catalog\.jsonb_typeof\(items_json\) = 'array'\)/);
  assert.match(sql, /movement_type TEXT NOT NULL CHECK \(movement_type IN \('CASH_IN', 'CASH_OUT'\)\)/);
  assert.match(sql, /length\(pg_catalog\.btrim\(reason\)\) BETWEEN 1 AND 300/);
  assert.match(sql, /conversion_to_base NUMERIC\(14,4\) NOT NULL CHECK \(conversion_to_base > 0\)/);
  assert.match(sql, /selling_price NUMERIC\(14,2\) NOT NULL CHECK \(selling_price >= 0\)/);
  assert.match(sql, /UNIQUE \(product_id, unit_name\)/);
  assert.match(sql, /product_units_tenant_barcode_active_uidx[\s\S]*?WHERE barcode IS NOT NULL AND pg_catalog\.btrim\(barcode\) <> '' AND is_active = TRUE/);
  assert.match(sql, /held_orders_tenant_location_created_idx[\s\S]*?\(tenant_id, location_id, created_at DESC\)/);
  assert.match(sql, /cash_drawer_movements_tenant_location_created_idx[\s\S]*?\(tenant_id, location_id, created_at DESC\)/);
  assert.match(sql, /transaction_payments_tenant_transaction_idx[\s\S]*?ON public\.transaction_payments \(tenant_id, transaction_id\)/);
  assert.doesNotMatch(sql, /transaction_payments_tenant_transaction_unique|UNIQUE \(tenant_id, transaction_id\)/i);
  assert.match(sql, /transaction_payments_tenant_created_idx[\s\S]*?\(tenant_id, created_at DESC\)/);
  for (const column of [
    "id UUID PRIMARY KEY",
    "tenant_id UUID NOT NULL REFERENCES public.tenants",
    "transaction_id UUID NOT NULL REFERENCES public.transactions",
    "created_by UUID NULL REFERENCES public.users",
    "created_at TIMESTAMPTZ NOT NULL DEFAULT now()",
    "location_id UUID NOT NULL REFERENCES public.locations",
    "user_id UUID NOT NULL REFERENCES public.users",
    "customer_name TEXT",
    "customer_phone TEXT",
    "items_json JSONB NOT NULL",
    "notes TEXT",
    "expires_at TIMESTAMPTZ",
    "updated_at TIMESTAMPTZ NOT NULL DEFAULT now()",
    "movement_type TEXT NOT NULL",
    "amount NUMERIC(14,2) NOT NULL",
    "reason TEXT NOT NULL",
    "product_id UUID NOT NULL REFERENCES public.products",
    "unit_name TEXT NOT NULL",
    "barcode TEXT NULL",
    "is_active BOOLEAN NOT NULL DEFAULT TRUE"
  ]) assert.ok(sql.includes(column), "missing schema fragment: " + column);
  assert.match(sql, /GRANT ALL PRIVILEGES ON TABLE[\s\S]*?TO service_role/);
  assert.doesNotMatch(sql, /CREATE POLICY/i);
});

test("transaction payment backfill is positive-only, tenant-scoped, and idempotent", async () => {
  const sql = await read(migrationPath);
  const backfill = sql.slice(sql.indexOf("INSERT INTO public.transaction_payments"), sql.indexOf("CREATE TABLE IF NOT EXISTS public.held_orders"));
  assert.match(backfill, /FROM public\.transactions AS t/);
  assert.match(backfill, /WHERE t\.total_amount > 0/);
  assert.match(backfill, /WHERE tp\.tenant_id = t\.tenant_id[\s\S]*?AND tp\.transaction_id = t\.id/);
  assert.doesNotMatch(backfill, /ON CONFLICT/i);
  assert.match(backfill, /WHERE NOT EXISTS/i);
  assert.match(backfill, /t\.payment_method/);
  assert.match(backfill, /t\.user_id/);
});

test("both checkout RPCs dual-write exactly one payment atomically and preserve restricted definer ACL", async () => {
  const sql = await read(migrationPath);
  for (const [name, signature] of [
    ["process_sale_checkout_v2"],
    ["process_sale_checkout_credit_v1"]
  ]) {
    const start = sql.indexOf("CREATE OR REPLACE FUNCTION public." + name);
    const end = sql.indexOf("$function$;", start) + "$function$;".length;
    assert.ok(start >= 0 && end > start, name + " definition exists");
    const definition = sql.slice(start, end);
    assert.match(definition, /SECURITY DEFINER[\s\S]*?SET search_path = ''/);
    assert.match(definition, /INSERT INTO public\.transaction_payments/);
    assert.doesNotMatch(definition, /ON CONFLICT/i);
    const revokeAt = sql.indexOf("REVOKE ALL ON FUNCTION public." + name + "(", end);
    const grantAt = sql.indexOf("GRANT EXECUTE ON FUNCTION public." + name + "(", revokeAt);
    assert.ok(revokeAt > end && grantAt > revokeAt, name + " has explicit ACL statements");
    assert.ok(sql.slice(revokeAt, grantAt).includes("FROM PUBLIC, anon, authenticated"));
    assert.ok(sql.slice(grantAt, sql.indexOf(";", grantAt)).includes("TO service_role"));
  }
  assert.match(sql, /public\.process_sale_transaction\(/);
});

test("replenishment route includes active open PO quantities in base units and preserves visibility guard", async () => {
  const source = await read("apps/api/src/routes/inventory.ts");
  const endpoint = source.slice(source.indexOf('inventoryRoutes.get("/replenishment"'), source.indexOf('inventoryRoutes.post("/opname"'));
  assert.match(endpoint, /\.in\("status",\["DRAFT","ORDERED","PARTIAL"\]\)/);
  assert.match(endpoint, /stock_purchase_items\(product_id,qty_base,qty_received_base\)/);
  assert.match(endpoint, /Number\(item\.qty_base\?\?0\)-Number\(item\.qty_received_base\?\?0\)/);
  assert.match(endpoint, /visibleIds\.has\(purchase\.location_id\)/);
  assert.match(endpoint, /incoming_qty:incomingQty/);
  assert.match(endpoint, /stock_position:stockPosition/);
  assert.match(endpoint, /\.filter\(product=>product\.stock_position<=product\.min_stock\)/);
  assert.match(endpoint, /if\(!allowed\(user\.role\)\)/);
  assert.match(endpoint, /location\.type!=="SALES_AGENT"/);
});


test("replenishment uses the repository's verified purchase status and base-unit columns", async () => {
  const sql = await read("supabase/migrations/20261219211219_replenishment_and_purchase_receiving.sql");
  const purchaseSchema = await read("supabase/migrations/20261219150000_lightweight_purchases_avco.sql");
  assert.match(sql, /CHECK \(status IN \('DRAFT', 'ORDERED', 'PARTIAL', 'RECEIVED', 'CANCELLED'\)\)/);
  assert.match(sql, /qty_received_base INTEGER NOT NULL DEFAULT 0/);
  assert.match(sql, /qty_received_base <= qty_base/);
  assert.match(purchaseSchema, /qty_base INTEGER NOT NULL CHECK \(qty_base > 0\)/);
});

test("replenishment suggestion applies target gap and rounds upward to order_multiple", async () => {
  const source = await read("apps/api/src/lib/replenishment.mjs");
  assert.match(source, /reorderQty == null \? null : Number\(reorderQty\)/);
  assert.match(source, /reorder <= minimum/);
  assert.match(source, /reorder - Number\(incomingQty\)/);
  assert.match(source, /reorder - stockPosition/);
  assert.match(source, /Math\.ceil\(gap \/ multiple\) \* multiple/);
  assert.match(source, /Math\.max\(1,/);
});
