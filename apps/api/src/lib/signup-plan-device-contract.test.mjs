import test from "node:test";
import { redactErrorPath, redactSensitiveText } from "./error-redaction.mjs";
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


test("registration validates plan IDs and calls the versioned registration RPC", async () => {
  const auth = await read("apps/api/src/routes/auth.ts");
  assert.match(auth, /plan_id:\s*z\.enum\(\["STARTER",\s*"SALES_PRO",\s*"WHOLESALE"\]\)\.default\("SALES_PRO"\)/);
  assert.match(auth, /rpc\("register_tenant_v2"/);
  assert.match(auth, /p_plan_id:\s*plan_id/);
  assert.match(auth, /plan_id,\s*subscription_status:\s*"TRIALING"/);
});

test("registration migration restricts execution and pins an empty search_path", async () => {
  const sql = await read("supabase/migrations/20261221120000_signup_plan_and_device_tracking.sql");
  assert.match(sql, /p_plan_id\s+TEXT\s+DEFAULT\s+'SALES_PRO'/);
  assert.match(sql, /p_plan_id\s+NOT IN\s*\('STARTER',\s*'SALES_PRO',\s*'WHOLESALE'\)/);
  assert.match(sql, /RAISE EXCEPTION 'Paket tidak valid\.'/);
  assert.match(sql, /SECURITY DEFINER\s+SET search_path = ''/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.register_tenant_v2\(UUID, TEXT, TEXT, TEXT, TEXT\)\s+FROM PUBLIC, anon, authenticated/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.register_tenant_v2\(UUID, TEXT, TEXT, TEXT, TEXT\)\s+TO service_role/);
  assert.match(sql, /'TRIALING'.*interval '14 days'/s);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS last_device_type/);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS last_active_at/);
});

test("device telemetry is rate-limited and cannot block GET /api/me", async () => {
  const api = await read("apps/api/src/index.ts");
  const device = await read("apps/api/src/lib/device-type.ts");
  assert.match(device, /export type DeviceType = "HP" \| "TABLET" \| "PC"/);
  assert.match(device, /Sec-CH-UA-Mobile|secChUaMobile/);
  assert.ok(device.indexOf("if (/ipad|tablet") < device.indexOf("if (secChUaMobile"));
  assert.match(api, /Date\.now\(\) - lastActive > 6 \* 60 \* 60 \* 1000/);
  assert.match(api, /catch \{\s*\/\/ Device telemetry is best-effort/);
  assert.match(api, /last_device_type: deviceType, last_active_at:/);
});

test("superadmin system endpoint exposes only safe diagnostics and owner device fields", async () => {
  const source = await readSuperadmin();
  assert.match(source, /superRoutes\.get\("\/system"/);
  assert.match(source, /platform_admin_audit_logs/);
  assert.match(source, /system_error_events/);
  assert.match(source, /last_device_type, last_active_at/);
  assert.match(source, /\.limit\(20\)/);
});


test("GET /api/superadmin/system uses the shared error redaction helper", async () => {
  const source = await readSuperadmin();
  const endpoint = source.slice(source.indexOf('superRoutes.get("/system"'), source.indexOf('superRoutes.get("/me"'));
  assert.match(source, /from "\\.\\.\\/\\.\\.\\/lib\\/error-redaction\\.mjs"/);
  assert.match(endpoint, /redactErrorPath\(row\.request_path, 160\)/);
  assert.match(endpoint, /redactSensitiveText\(row\.message/);
});

test("shared error redaction removes bearer tokens, emails, Indonesian phone numbers and path queries", () => {
  const message = "Bearer eyJhbGciOiJIUzI1NiJ9 user@example.com +6281234567890 081234567890";
  const redacted = redactSensitiveText(message);
  assert.equal(redacted, "[redacted] [email] [nomor] [nomor]");
  assert.equal(redacted.includes("user@example.com"), false);
  assert.equal(redacted.includes("eyJhbGci"), false);
  assert.equal(redactErrorPath("/api/users/081234567890?token=secret", 160), "/api/users/[nomor]");
});
