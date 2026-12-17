import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";

const root = new URL("../../../../", import.meta.url).pathname;
const read = (path) => readFile(join(root, path), "utf8");

test("auth middleware derives tenant and assigned location only from the database profile", async () => {
  const source = await read("apps/api/src/middleware/auth.ts");
  assert.match(source, /authClient\.auth\.getUser\(\)/);
  assert.match(source, /\.from\("users"\)[\s\S]*?\.eq\("id", authData\.user\.id\)/);
  assert.match(source, /\.from\("tenants"\)[\s\S]*?\.eq\("id", profile\.tenant_id\)/);
  assert.match(source, /\.from\("locations"\)[\s\S]*?\.eq\("tenant_id", profile\.tenant_id\)/);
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
  assert.match(transactions, /const privileged = \["OWNER", "WAREHOUSE_ADMIN"\]\.includes\(user\.role\)/);
  assert.match(users, /auth\.user\.role !== "OWNER"/);
});

test("public API bypass is limited to registration and Superadmin has its own auth middleware", async () => {
  const source = await read("apps/api/src/index.ts");
  assert.match(source, /c\.req\.path === "\/api\/auth\/register-tenant"/);
  assert.match(source, /c\.req\.path === "\/api\/superadmin"/);
  assert.match(source, /c\.req\.path\.startsWith\("\/api\/superadmin\/"\)/);
  const admin = await read("apps/api/src/routes/superadmin.ts");
  assert.match(admin, /superRoutes\.use\("\*",\s*platformAdminMiddleware\)/);
});

test("Superadmin sensitive reads and mutations require durable audit writes", async () => {
  const source = await read("apps/api/src/routes/superadmin.ts");
  assert.match(source, /async function audit\([\s\S]*?Promise<boolean>/);
  assert.match(source, /async function requireAudit\([\s\S]*?return c\.json\([\s\S]*?503/);
  for (const action of [
    "VIEW_TENANT_CONTACTS_REQUESTED",
    "VIEW_TENANT_USERS_REQUESTED",
    "VIEW_CROSS_TENANT_ANALYTICS_REQUESTED",
    "VIEW_SUPPORT_REPORTS_REQUESTED",
    "VIEW_SYSTEM_ERRORS_REQUESTED",
    "UPDATE_SUPPORT_REPORT_REQUESTED",
    "SEND_OWNER_PASSWORD_RESET_REQUESTED",
    "UPDATE_TENANT_SUSPENSION_REQUESTED"
  ]) {
    assert.ok(source.includes(action), "missing audit gate for " + action);
  }
  assert.ok((source.match(/if \(auditFailure\) return auditFailure;/g) ?? []).length >= 8);
});

test("password minimum is consistently six characters across API and browser auth flows", async () => {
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
    assert.doesNotMatch(source, /(?:min\\(8\\)|minLength=\\{8\\}|length\\s*<\\s*8|minimal 8 karakter)/i, path + " must not enforce an eight-character minimum");
  }
  assert.match(await read("apps/api/src/routes/auth.ts"), /password: z\\.string\\(\\)\\.min\\(6\\)\\.max\\(72\\)/);
  assert.match(await read("apps/api/src/routes/users.ts"), /password: z\\.string\\(\\)\\.min\\(6\\)\\.max\\(72\\)/);
  assert.match(await read("apps/web/src/App.tsx"), /newPassword\\.length\\s*<\\s*6/);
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
    "platform_admin_sales_analytics"
  ];
  for (const name of functions) {
    assert.match(migrations, new RegExp("CREATE OR REPLACE FUNCTION public\\." + name + "\\([\\s\\S]*?SECURITY DEFINER"), name + " must remain SECURITY DEFINER");
    assert.match(migrations, new RegExp("REVOKE ALL(?: PRIVILEGES)? ON FUNCTION public\\." + name + "\\([\\s\\S]*?FROM PUBLIC,\\s*anon,\\s*authenticated", "i"), name + " must revoke public client execution");
    assert.match(migrations, new RegExp("GRANT EXECUTE ON FUNCTION public\\." + name + "\\([\\s\\S]*?TO service_role", "i"), name + " must grant service_role execution");
  }
  assert.doesNotMatch(migrations, /GRANT EXECUTE ON FUNCTION public\.[\s\S]{0,300}?TO\s+(?:PUBLIC|anon|authenticated)/i);
});
