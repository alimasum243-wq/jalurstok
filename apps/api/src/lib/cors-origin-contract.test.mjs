import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const root = fileURLToPath(new URL("../../../../", import.meta.url));

test("Pages Preview origins are accepted only by the staging CORS branch", async () => {
  const source = await readFile(join(root, "apps/api/src/index.ts"), "utf8");
  const productionOrigins = [
    "https://jalurstok.my.id",
    "https://www.jalurstok.my.id"
  ];

  for (const origin of productionOrigins) {
    assert.ok(source.includes(`"${origin}"`), `missing allowed origin: ${origin}`);
  }

  assert.match(source, /origin:\s*\(origin,\s*c\)\s*=>\s*\{/);
  assert.match(source, /c\.env\.APP_ENV\s*!==\s*"production"\s*&&\s*localDevelopmentOrigin\.test\(origin\)/);
  assert.match(source, /c\.env\.APP_ENV\s*===\s*"staging"\s*&&\s*stagingPagesPreviewOrigin\.test\(origin\)/);
  assert.ok(source.includes("const stagingPagesPreviewOrigin = /^https:\\/\\/[a-z0-9-]+\\.jalurstok-web\\.pages\\.dev$/;"));

  const localOrigin = /^http:\/\/(?:localhost|127\.0\.0\.1):(?:3000|5173)$/;
  for (const local of ["http://localhost:3000", "http://127.0.0.1:5173"]) assert.equal(localOrigin.test(local), true, local);
  assert.match(source, /APP_ENV\s*!==\s*"production"[\s\S]*?localDevelopmentOrigin/);

  const previewOrigin = /^https:\/\/[a-z0-9-]+\.jalurstok-web\.pages\.dev$/;
  for (const valid of [
    "https://3add9985.jalurstok-web.pages.dev",
    "https://chore-staging-isolation-poli.jalurstok-web.pages.dev"
  ]) assert.equal(previewOrigin.test(valid), true, valid);

  for (const invalid of [
    "http://3add9985.jalurstok-web.pages.dev",
    "https://evil.example.com",
    "https://jalurstok-web.pages.dev",
    "https://a.b.jalurstok-web.pages.dev",
    "https://3add9985.jalurstok-web.pages.dev.evil.example"
  ]) assert.equal(previewOrigin.test(invalid), false, invalid);

  const stagingGuard = source.indexOf('c.env.APP_ENV === "staging" && stagingPagesPreviewOrigin.test(origin)');
  const previewPattern = source.indexOf("const stagingPagesPreviewOrigin =");
  assert.ok(previewPattern >= 0 && stagingGuard > previewPattern);
  assert.ok(source.includes("return undefined;"), "unlisted origins must be rejected");
});
