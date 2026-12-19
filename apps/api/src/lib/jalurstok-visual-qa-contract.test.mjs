import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const read = path => readFile(join(root, path), "utf8");

test("JalurStok visual QA extension uses MV3 and narrowly scoped user-triggered permissions", async () => {
  const manifest = JSON.parse(await read("tools/jalurstok-visual-qa/manifest.json"));
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.permissions.sort(), ["activeTab", "downloads", "storage"]);
  assert.equal(manifest.host_permissions, undefined);
  assert.equal(manifest.background, undefined);
  assert.equal(manifest.content_scripts, undefined);
});

test("visual QA captures only allowlisted tabs and stores no screenshot or session data remotely", async () => {
  const source = await read("tools/jalurstok-visual-qa/popup.js");
  assert.match(source, /allowedHosts/);
  assert.match(source, /url\\.protocol !== "https:"/);
  assert.match(source, /chrome\.tabs\.captureVisibleTab/);
  assert.match(source, /chrome\.downloads\.download/);
  assert.match(source, /chrome\.storage\.local\.set/);
  assert.doesNotMatch(source, /fetch\s*\(|XMLHttpRequest|WebSocket|chrome\.cookies|localStorage/);
  assert.match(source, /url\.origin \+ url\.pathname/);
});

test("visual QA popup exposes accessible capture controls and local-only notice", async () => {
  const html = await read("tools/jalurstok-visual-qa/popup.html");
  const readme = await read("tools/jalurstok-visual-qa/README.md");
  assert.match(html, /aria-live="polite"/);
  assert.match(html, /Ambil Screenshot/);
  assert.match(html, /Catatan terakhir/);
  assert.match(readme, /Tidak mengirim data ke server/);
});
