import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const read = (path) => readFile(join(root, path), "utf8");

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
  assert.match(headers, /script-src[^;]*https:\/\/challenges\.cloudflare\.com/);
  assert.match(headers, /frame-src https:\/\/challenges\.cloudflare\.com/);
  for (const header of [
    "X-Frame-Options: DENY",
    "X-Content-Type-Options: nosniff",
    "Referrer-Policy: strict-origin-when-cross-origin",
    "Permissions-Policy: camera=(self), microphone=(), geolocation=()",
    "Content-Security-Policy-Report-Only:"
  ]) assert.ok(headers.includes(header), "missing header: " + header);
  assert.match(headers, /img-src[^;]*blob:/);
  assert.match(headers, /connect-src[^;]*https:\/\/jalurstok-api\.jalurstok\.workers\.dev/);
  assert.match(headers, /\/sw\.js\n\s+Cache-Control: no-store/);
  assert.match(headers, /\/index\.html\n\s+Cache-Control: no-cache/);
  assert.match(headers, /\/assets\/\*\n\s+Cache-Control: public, max-age=31536000, immutable/);
});
