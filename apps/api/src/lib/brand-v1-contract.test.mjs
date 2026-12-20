import test from "node:test";
import assert from "node:assert/strict";
import { readFile, access } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const read = path => readFile(join(root, path), "utf8");
const exists = path => access(join(root, path));

test("brand metadata advertises the official tagline, PNG icon, social image and manifest", async () => {
  const html = await read("apps/web/index.html");
  assert.match(html, /JalurStok — Stok Terlacak, Usaha Tenang\./);
  assert.match(html, /property="og:image" content="https:\/\/jalurstok\.my\.id\/og-image\.png"/);
  assert.match(html, /rel="icon" type="image\/png" sizes="192x192" href="\/icon-192\.png"/);
  assert.match(html, /rel="apple-touch-icon" href="\/apple-touch-icon\.png"/);
  assert.match(html, /rel="manifest" href="\/manifest\.webmanifest"/);
  assert.match(html, /fonts\.googleapis\.com\/css2\?family=Plus\+Jakarta\+Sans/);
  assert.doesNotMatch(html, /favicon\.svg/);
});

test("PWA manifest declares both maskable PNG icons", async () => {
  const manifest = JSON.parse(await read("apps/web/public/manifest.webmanifest"));
  assert.equal(manifest.short_name, "JalurStok");
  assert.ok(manifest.icons.some(icon => icon.sizes === "192x192" && icon.src === "/icon-192.png" && icon.purpose.includes("maskable")));
  assert.ok(manifest.icons.some(icon => icon.sizes === "512x512" && icon.src === "/icon-512.png" && icon.purpose.includes("maskable")));
});

test("official PNG image assets are committed", async () => {
  await Promise.all([
    "apps/web/public/logo/JalurStok_logo_tanpa_label_1800px.png",
    "apps/web/public/logo/file_00000000fce48211aa41f93acd7ccaf8.png",
    "apps/web/public/logo/file_00000000b338820783d2878f5fdc0e8d.png",
    "apps/web/public/apple-touch-icon.png",
    "apps/web/public/icon-192.png",
    "apps/web/public/icon-512.png",
    "apps/web/public/og-image.png",
  ].map(exists));
});

test("AppHeader preserves tenant logo precedence and uses the PNG fallback", async () => {
  const header = await read("apps/web/src/components/AppHeader.tsx");
  assert.match(header, /logoUrl\s*\?\s*<img/);
  assert.match(header, /src="\/icon-192\.png"/);
  assert.match(header, /alt="JalurStok"/);
  assert.doesNotMatch(header, /\.svg/);
});

test("all frontend brand placements use the official PNG assets", async () => {
  const landing = await read("apps/web/src/pages/LandingPage.tsx");
  const app = await read("apps/web/src/App.tsx");
  const auth = await read("apps/web/src/pages/AuthPage.tsx");
  const admin = await read("apps/web/src/pages/AdminPage.tsx");
  const receipt = await read("apps/web/src/pages/ReceiptVerificationPage.tsx");
  assert.ok(landing.includes("/logo/JalurStok_logo_tanpa_label_1800px.png"));
  assert.ok(landing.includes("inline-flex rounded-xl bg-white px-3 py-1.5"));
  assert.ok(!landing.includes("brightness-0 invert"));
  assert.ok(auth.includes("/logo/JalurStok_logo_tanpa_label_1800px.png"));
  assert.ok(admin.includes("/logo/JalurStok_logo_tanpa_label_1800px.png"));
  assert.ok(admin.includes("/icon-192.png"));
  assert.ok(receipt.includes("/icon-192.png"));
  assert.ok(app.includes("/logo/JalurStok_logo_tanpa_label_1800px.png"));
  assert.doesNotMatch(app, /jalurstok-logo(?:-tagline)?\.svg/);
});

test("receipt and catalog PDFs include a subtle JalurStok attribution", async () => {
  const receipt = await read("apps/web/src/lib/receipt.ts");
  const catalog = await read("apps/web/src/lib/catalog-pdf.ts");
  assert.match(receipt, /Dicatat rapi dengan JalurStok · jalurstok\.my\.id/);
  assert.match(catalog, /Dicatat rapi dengan JalurStok · jalurstok\.my\.id/);
});
