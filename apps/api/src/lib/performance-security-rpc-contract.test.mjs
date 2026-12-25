import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root = new URL("../../../../", import.meta.url);
const read = (path) => readFile(new URL(path, root), "utf8");

test("checkout route uses one atomic checkout RPC and no separate invoice/update round trips", async () => {
  const source = await read("apps/api/src/routes/transactions.ts");
  assert.match(source, /rpc\("process_sale_checkout_v2"/);
  const checkout = source.split('txRoutes.post("/checkout"')[1].split('txRoutes.get("/summary"')[0];
  assert.doesNotMatch(checkout, /\.from\("(?:products|locations|transactions)"\)/);
  assert.doesNotMatch(source, /rpc\("next_tenant_invoice_number"/);
  assert.doesNotMatch(source, /from\("transactions"\)\s*\.update\(\{\s*cash_received/);
});

test("owner summary delegates all financial rollups to the SQL RPC", async () => {
  const source = await read("apps/api/src/routes/operations.ts");
  assert.match(source, /rpc\("owner_dashboard_summary_v1"/);
  assert.match(source, /fetchAllPages<any>\(\(\) => \{[\s\S]*?admin\.from\("customer_returns"\)[\s\S]*?\.order\("created_at", \{ ascending: false \}\)\.order\("id", \{ ascending: true \}\)[\s\S]*?\}\)/);
});

test("new SQL RPCs are SECURITY DEFINER with empty search_path and service_role-only execution", async () => {
  const migration = await read("supabase/migrations/20261219050000_atomic_checkout_owner_summary_rate_limits.sql");
  for (const name of ["process_sale_checkout_v2", "owner_dashboard_summary_v1"]) {
    const functionBody = migration.split("CREATE OR REPLACE FUNCTION public." + name)[1].split("$function$;")[0];
    assert.match(functionBody, /SECURITY DEFINER/);
    assert.match(functionBody, /SET search_path = ''/);
    assert.match(migration, new RegExp("REVOKE ALL ON FUNCTION public\\." + name));
    assert.match(migration, new RegExp("GRANT EXECUTE ON FUNCTION public\\." + name + "[\\s\\S]*?TO service_role"));
  }
});

test("sensitive endpoints enforce per-IP rate limits", async () => {
  const auth = await read("apps/api/src/routes/auth.ts");
  const tx = await read("apps/api/src/routes/transactions.ts");
  const support = await read("apps/api/src/routes/support.ts");
  assert.match(auth, /consumeRateLimit\("tenant-register", c\.req\.header\("CF-Connecting-IP"\), 5/);
  assert.match(tx, /consumeRateLimit\("receipt-verify", c\.req\.header\("CF-Connecting-IP"\), 30/);
  assert.match(support, /consumeRateLimit\("support-report", c\.req\.header\("CF-Connecting-IP"\), 5/);
});
