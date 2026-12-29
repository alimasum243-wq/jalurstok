import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const read = (path) => readFile(join(root, path), "utf8");
const PUBLIC_CACHE_CONTROL = "public, max-age=30, s-maxage=60, stale-while-revalidate=120";

function getHandler(source, route, nextRoute) {
  const start = source.indexOf(`app.get("${route}"`);
  const end = source.indexOf(nextRoute, start);
  assert.ok(start >= 0 && end > start, `${route} handler must exist`);
  return source.slice(start, end);
}

for (const [route, nextRoute, errorMarker, successMarker] of [
  ["/api/public/plans", 'app.get("/api/public/platform-meta"', "if (error)", "return c.json({ success: true, data: data ?? [] })"],
  ["/api/public/platform-meta", 'app.route("/api/auth"', "if (settingsError || announcementsError)", "return c.json({ success: true, data: {"]
]) {
  test(`${route} uses public cache headers only for successful responses`, async () => {
    const source = await read("apps/api/src/index.ts");
    const handler = getHandler(source, route, nextRoute);
    const errorIndex = handler.indexOf(errorMarker);
    const noStoreIndex = handler.indexOf('c.header("Cache-Control", "no-store")');
    const errorResponseIndex = handler.indexOf("}, 500)", errorIndex);
    const successHeaderIndex = handler.indexOf(`c.header("Cache-Control", "${PUBLIC_CACHE_CONTROL}")`);
    const successResponseIndex = handler.indexOf(successMarker);

    assert.ok(errorIndex >= 0, "500 error branch must exist");
    assert.ok(noStoreIndex > errorIndex && noStoreIndex < errorResponseIndex, "500 response must set Cache-Control: no-store before returning");
    assert.ok(errorResponseIndex > noStoreIndex, "500 response must be returned after no-store is set");
    assert.ok(successHeaderIndex > errorResponseIndex && successHeaderIndex < successResponseIndex, "successful response must set the public cache policy before returning");
    assert.ok(successResponseIndex > successHeaderIndex, "successful response must follow its cache header");
    assert.equal((handler.match(/c\.header\("Cache-Control"/g) ?? []).length, 2, "only the success and error branches may set Cache-Control");
  });
}

test("public cache policy is not applied globally or to authenticated and health routes", async () => {
  const source = await read("apps/api/src/index.ts");
  const publicCacheOccurrences = source.match(/public, max-age=30, s-maxage=60, stale-while-revalidate=120/g) ?? [];
  assert.equal(publicCacheOccurrences.length, 2, "public cache policy must appear only in the two requested handlers");
  for (const route of [
    'app.get("/health"',
    'app.route("/api/auth"',
    'app.route("/api/products"',
    'app.route("/api/transactions"',
    'app.route("/api/superadmin"'
  ]) assert.ok(source.includes(route), "expected protected or health route missing: " + route);
});
