import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve, relative } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const read = path => readFileSync(resolve(root, path), "utf8");
const dropPath = "supabase/migrations/20261224210000_drop_legacy_eligible_receivable_transactions_v1.sql";

function listSqlFiles(directory) {
  return readdirSync(resolve(root, directory), { withFileTypes: true }).flatMap(entry => {
    const path = relative(root, resolve(root, directory, entry.name));
    return entry.isDirectory() ? listSqlFiles(path) : entry.isFile() && path.endsWith(".sql") ? [path] : [];
  });
}

test("legacy eligible receivable RPC v1 is unused and dropped without changing v2", () => {
  const dropMigration = read(dropPath);
  assert.match(dropMigration, /^\\s*DROP FUNCTION IF EXISTS public\\.list_eligible_receivable_transactions_v1\\(uuid,\\s*integer\\);\\s*$/i);
  assert.doesNotMatch(dropMigration, /list_eligible_receivable_transactions_v2/i);

  const v2Migration = read("supabase/migrations/20261224170000_search_rpc_and_cash_flow_summary.sql");
  assert.match(v2Migration, /CREATE OR REPLACE FUNCTION public\\.list_eligible_receivable_transactions_v2\\(/i);
  assert.match(v2Migration, /REVOKE ALL ON FUNCTION public\\.list_eligible_receivable_transactions_v2/i);
  assert.match(v2Migration, /GRANT EXECUTE ON FUNCTION public\\.list_eligible_receivable_transactions_v2/i);

  const api = read("apps/api/src/routes/receivables.ts");
  const web = read("apps/web/src/components/ReceivablesView.tsx");
  assert.match(api, /\\.rpc\\("list_eligible_receivable_transactions_v2"/);
  assert.doesNotMatch(api, /list_eligible_receivable_transactions_v1/);
  assert.match(web, /eligible-transactions/);
  assert.doesNotMatch(web, /list_eligible_receivable_transactions_v1/);

  const historicalMigration = "supabase/migrations/20261224153000_eligible_receivable_transactions_rpc.sql";
  for (const path of listSqlFiles("supabase/migrations")) {
    if (path === historicalMigration || path === dropPath) continue;
    assert.doesNotMatch(read(path), /public\\.list_eligible_receivable_transactions_v1\\s*\\(/i, path);
  }
});
