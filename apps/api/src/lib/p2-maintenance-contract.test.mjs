import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const read = path => readFile(join(root, path), "utf8");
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


test("superadmin operational log cleanup is platform-admin protected, audited, and bounded", async () => {
  const route = await readSuperadmin();
  assert.match(route, /superRoutes\.use\("\*", platformAdminMiddleware\)/);
  assert.match(route, /superRoutes\.post\("\/maintenance\/cleanup-logs"/);
  assert.match(route, /z\.object\(\{ days: z\.number\(\)\.int\(\)\.min\(7\)\.max\(365\)\.optional\(\) \}\)\.strict\(\)/);
  assert.match(route, /const days = parsed\.data\.days \?\? 30/);
  assert.match(route, /requireAudit\(c, "CLEANUP_OPERATIONAL_LOGS_REQUESTED"/);
  assert.match(route, /rpc\("cleanup_old_operational_logs_v1", \{\s*p_days: days/);
  assert.match(route, /audit\(c, "CLEANUP_OPERATIONAL_LOGS_SUCCEEDED"/);
});

test("staging tenant-isolation verification is opt-in, read-only, and hard-pinned to the staging Worker", async () => {
  const script = await read("scripts/verify-staging-tenant-isolation.mjs");
  assert.match(script, /jalurstok-api-staging\.jalurstok\.workers\.dev/);
  assert.match(script, /STAGING_TENANT_A_TOKEN/);
  assert.match(script, /STAGING_TENANT_B_TOKEN/);
  assert.match(script, /STAGING_TENANT_A_PRODUCT_ID/);
  assert.match(script, /STAGING_TENANT_B_PRODUCT_ID/);
  assert.match(script, /GET/);
  assert.match(script, /\/api\/products/);
  assert.match(script, /\/api\/superadmin\/tenants/);
  assert.match(script, /roleGate\.status !== 403/);
  assert.doesNotMatch(script, /method:\s*["'](?:POST|PUT|PATCH|DELETE)["']/);
  assert.doesNotMatch(script, /jalurstok\.my\.id|jalurstok-api\.workers\.dev/);
});

test("deployment workflows allow GitHub vars with backward-compatible project/account fallbacks", async () => {
  const [worker, migration] = await Promise.all([
    read(".github/workflows/deploy-worker.yml"),
    read(".github/workflows/supabase-production-migration.yml")
  ]);
  assert.match(worker, /\$\{\{ vars\.CLOUDFLARE_ACCOUNT_ID \|\| '4727dc049f8ea724b272923e61ada9f8' \}\}/);
  assert.match(migration, /\$\{\{ vars\.SUPABASE_PROD_PROJECT_REF \|\| 'excrhbvkvbgjkzuwbvzc' \}\}/);
  assert.doesNotMatch(migration, /--project-ref excrhbvkvbgjkzuwbvzc\s*$/m);
});
