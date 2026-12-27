import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const read = (path) => readFile(join(root, path), "utf8");

const readAdminPage = async () => {
  const paths = ["apps/web/src/pages/AdminPage.tsx","apps/web/src/components/admin/types.ts","apps/web/src/components/admin/SystemPanel.tsx","apps/web/src/components/admin/AdminTenantsSection.tsx","apps/web/src/components/admin/AdminAuditSection.tsx","apps/web/src/components/admin/ManageTenantModal.tsx","apps/web/src/components/admin/MessageCircleIcon.tsx"];
  return (await Promise.all(paths.map(path => readFile(join(root, path), "utf8")))).join("\n");
};

test("business contact validation accepts ordinary phone and address text but rejects control characters", async () => {
  const source = await read("apps/api/src/routes/business-profile.ts");
  const expectedRegex = String.raw`/[\u0000-\u001f\u007f]/`;
  assert.ok(source.includes(expectedRegex), "contact fields must use the correctly escaped control-character regex");
  assert.ok(!source.includes(String.raw`/[\\u0000-\\u001f\\u007f]/`), "double-escaped regex must not return");
  const controlCharacters = /[\u0000-\u001f\u007f]/;
  assert.equal(controlCharacters.test("08123456789"), false);
  assert.equal(controlCharacters.test("Jl. Sudirman No. 12"), false);
  assert.equal(controlCharacters.test("\n"), true);
  assert.equal(controlCharacters.test("\u0000"), true);
});

test("employee deletion history checks include sales deposit reviewer foreign key", async () => {
  const source = await read("apps/api/src/routes/users.ts");
  const start = source.indexOf("const historyChecks = await Promise.all([");
  const end = source.indexOf("\n  ]);", start);
  assert.ok(start >= 0 && end > start, "historyChecks block must exist");
  const checks = source.slice(start, end);
  assert.match(checks, /from\("sales_deposits"\)[\s\S]*?eq\("reviewed_by", userId\)/);
});

test("security headers retain cache rules and permit required browser capabilities and origins", async () => {
  const headers = await read("apps/web/public/_headers");
  assert.match(headers, /^\/\*\n/m);
  assert.match(headers, /^\s+Content-Security-Policy: default-src 'self';/m);
  assert.doesNotMatch(headers, /Content-Security-Policy-Report-Only:/);
  assert.match(headers, /script-src[^;]*https:\/\/challenges\.cloudflare\.com/);
  assert.match(headers, /frame-src https:\/\/challenges\.cloudflare\.com/);
  for (const header of [
    "X-Frame-Options: DENY",
    "X-Content-Type-Options: nosniff",
    "Referrer-Policy: strict-origin-when-cross-origin",
    "Permissions-Policy: camera=(self), microphone=(), geolocation=()",
    "Content-Security-Policy:"
  ]) assert.ok(headers.includes(header), "missing header: " + header);
  assert.match(headers, /img-src[^;]*blob:/);
  assert.match(headers, /connect-src[^;]*https:\/\/jalurstok-api\.jalurstok\.workers\.dev/);
  assert.match(headers, /connect-src[^;]*https:\/\/api\.jalurstok\.my\.id/);
  assert.match(headers, /connect-src[^;]*https:\/\/jalurstok-api-staging\.jalurstok\.workers\.dev/);
  assert.match(headers, /\/404\.html\n\s+Cache-Control: no-store/);
  assert.match(headers, /\/sw\.js\n\s+Cache-Control: no-store/);
  assert.match(headers, /\/index\.html\n\s+Cache-Control: no-cache, must-revalidate/);
  assert.doesNotMatch(headers, /\/assets\/\\*\\s+Cache-Control:[^\\n]*immutable/i, "_headers must not apply immutable caching blanket-wide to assets");
});

test("Pages middleware serves SPA routes with stable status and cache policy", async () => {
  const middleware = await read("functions/_middleware.ts");
  for (const route of [
    'pathname === "/admin"',
    'pathname.startsWith("/admin/")',
    'pathname === "/privasi"',
    'pathname === "/ketentuan"',
    'pathname.startsWith("/cek-nota/")'
  ]) assert.ok(middleware.includes(route), "missing SPA route matcher: " + route);

  assert.match(middleware, /env\.ASSETS\.fetch\(indexRequest\)/);
  assert.match(middleware, /status:\s*200/);
  assert.match(middleware, /headers\.set\("Cache-Control",\s*"no-cache, must-revalidate"\)/);
});

test("Pages middleware marks missing resources and service worker as no-store", async () => {
  const middleware = await read("functions/_middleware.ts");
  assert.match(middleware, /pathname === "\/sw\.js"\s*\|\|\s*pathname === "\/404\.html"\s*\|\|\s*response\.status === 404/);
  assert.match(middleware, /withCacheControl\(response,\s*"no-store"\)/);
});

test("Pages middleware applies immutable caching only to successful non-HTML assets", async () => {
  const middleware = await read("functions/_middleware.ts");
  assert.match(middleware, /pathname\.startsWith\("\/assets\/"\)\s*&&\s*response\.status === 200/);
  assert.match(middleware, /!contentType\.includes\("text\/html"\)/);
  assert.match(middleware, /withCacheControl\(response,\s*"public, max-age=31536000, immutable"\)/);
});

test("API route console errors never log raw external error messages", async () => {
  for (const path of [
    "apps/api/src/routes/business-profile.ts",
    "apps/api/src/routes/transactions.ts",
    "apps/api/src/routes/auth.ts"
  ]) {
    const source = await read(path);
    const consoleErrorCalls = source.match(/console\.error\([\s\S]*?\);/g) ?? [];
    assert.ok(consoleErrorCalls.length > 0, path + " should retain structured failure logging");
    for (const call of consoleErrorCalls) {
      assert.doesNotMatch(call, /\berror\s*\.\s*message\b|\w+Error\s*\.\s*message\b/, path + " must not log raw error.message");
      assert.match(call, /operation:/, path + " logs must include an operation name");
      assert.match(call, /code:/, path + " logs must include an error code");
      assert.match(call, /\bstatus\b/, path + " logs must include the HTTP status");
    }
  }
});

test("integrity audit summaries are shared by admin and warehouse views", async () => {
  const [component, admin, warehouse] = await Promise.all([
    read("apps/web/src/components/IntegrityAuditSummary.tsx"),
    readAdminPage(),
    read("apps/web/src/components/WarehouseOperationsView.tsx")
  ]);
  assert.match(admin, /import IntegrityAuditSummary from "\.\.\/components\/IntegrityAuditSummary"/);
  assert.match(warehouse, /import IntegrityAuditSummary from "\.\/IntegrityAuditSummary"/);
  assert.match(admin, /<IntegrityAuditSummary result=\{integrityAudit\}/);
  assert.match(warehouse, /<IntegrityAuditSummary result=\{integrityAudit\}/);
  for (const label of ["Stok negatif", "HPP negatif", "Selisih ledger vs lokasi", "Duplikat barcode"]) {
    assert.ok(component.includes(label), "missing Indonesian audit label: " + label);
  }
  assert.match(component, /toLocaleString\("id-ID",\s*\{[\s\S]*?dateStyle: "medium"[\s\S]*?timeStyle: "short"/);
  assert.match(component, /\$\{value\.length\} temuan/);
  assert.match(component, /"Tidak ada"/);
});
