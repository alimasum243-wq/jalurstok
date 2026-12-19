import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../../", import.meta.url));

test("staging concurrency script is valid Node.js and requires explicit staging write consent", async () => {
  const path = join(root, "scripts/verify-staging-concurrency.mjs");
  const source = await readFile(path, "utf8");
  const syntax = spawnSync(process.execPath, ["--check", path], { encoding: "utf8" });
  assert.equal(syntax.status, 0, syntax.stderr || syntax.stdout);
  for (const key of ["STAGING_API_URL", "STAGING_SALES_TOKEN", "STAGING_DEPOSIT_AMOUNT", "STAGING_ALLOW_MUTATIONS"]) {
    assert.ok(source.includes(key), "missing explicit environment guard: " + key);
  }
  assert.ok(source.includes('host !== "jalurstok-api-staging.jalurstok.workers.dev"'));
  assert.ok(source.includes("amount <= 0"));
  assert.ok(source.includes('base.protocol !== "https:"'));
  assert.match(source, /redirect: "error"/);
  assert.match(source, /Promise\.all\(\[send\("request-1"\), send\("request-2"\)\]\)/);
  assert.match(source, /created\.length !== 1 \|\| conflicted\.length !== 1/);
  assert.doesNotMatch(source, /service_role|SUPABASE_SERVICE_ROLE_KEY/i);
});

test("AVCO and deposit SQL verification is read-only and covers every required RPC signature", async () => {
  const path = join(root, "supabase/verification/20261219160000_avco_valuation_atomic_sales_deposits_verify.sql");
  const source = await readFile(path, "utf8");
  const executable = source.replace(/^\s*--.*$/gm, "");
  assert.doesNotMatch(executable, /\b(INSERT|UPDATE|DELETE|MERGE|TRUNCATE|ALTER|CREATE|DROP|GRANT|REVOKE|CALL|DO)\b/i);
  for (const signature of [
    "recalculate_weighted_avco(bigint,numeric,bigint,numeric)",
    "process_stock_purchase(uuid,uuid,uuid,text,text,jsonb,uuid)",
    "process_stock_inbound(uuid,uuid,uuid,integer,boolean,text,uuid)",
    "process_stock_inbound(uuid,uuid,uuid,integer,boolean,text,uuid,numeric)",
    "process_customer_return(uuid,uuid,uuid,uuid,text,jsonb,text,text)",
    "inventory_valuation_summary_v1(uuid)",
    "submit_sales_deposit_v1(uuid,uuid,uuid,numeric,text)"
  ]) assert.ok(source.includes(signature), "missing signature: " + signature);
  assert.match(source, /service_role_execute/);
  assert.match(source, /public_execute/);
  assert.match(source, /anon_execute/);
  assert.match(source, /authenticated_execute/);
  assert.match(source, /manual_total_value/);
  assert.match(source, /rpc_total_value/);
});
