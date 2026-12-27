import test from "node:test";
import assert from "node:assert/strict";
import { readFile, access } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const read = path => readFile(join(root, path), "utf8");
const exists = path => access(join(root, path));

const readAdminPage = async () => {
  const paths = ["apps/web/src/pages/AdminPage.tsx","apps/web/src/components/admin/types.ts","apps/web/src/components/admin/SystemPanel.tsx","apps/web/src/components/admin/AdminTenantsSection.tsx","apps/web/src/components/admin/AdminAuditSection.tsx","apps/web/src/components/admin/ManageTenantModal.tsx","apps/web/src/components/admin/MessageCircleIcon.tsx"];
  return (await Promise.all(paths.map(path => readFile(join(root, path), "utf8")))).join("\n");
};

test("Brand-1 metadata uses official SVG favicon, PNG touch icon, social image and manifest", async () => {
  const html = await read("apps/web/index.html");
  assert.match(html, /<link rel="icon" type="image\/svg\+xml" href="\/favicon\.svg"\s*\/>/);
  assert.match(html, /<link rel="apple-touch-icon" href="\/apple-touch-icon\.png"\s*\/>/);
  assert.match(html, /<link rel="manifest" href="\/manifest\.webmanifest"\s*\/>/);
  assert.match(html, /JalurStok — Stok Terlacak, Usaha Tenang\./);
  assert.match(html, /property="og:image" content="https:\/\/jalurstok\.my\.id\/og-image\.png"/);
  assert.match(html, /name="twitter:card" content="summary_large_image"/);
  assert.match(html, /fonts\.googleapis\.com\/css2\?family=Plus\+Jakarta\+Sans/);
});

test("official vector and protected PNG assets are committed", async () => {
  await Promise.all([
    "apps/web/public/favicon.svg",
    "apps/web/public/logo/jalurstok-icon.svg",
    "apps/web/public/logo/jalurstok-logo.svg",
    "apps/web/public/logo/jalurstok-logo-tagline.svg",
    "apps/web/public/logo/jalurstok-logo-tagline-dark.svg",
    "apps/web/public/logo/jalurstok-logo-mono.svg",
    "apps/web/public/apple-touch-icon.png",
    "apps/web/public/icon-192.png",
    "apps/web/public/icon-512.png",
    "apps/web/public/og-image.png",
  ].map(exists));
});

test("PWA manifest retains the two maskable PNG icons", async () => {
  const manifest = JSON.parse(await read("apps/web/public/manifest.webmanifest"));
  assert.equal(manifest.short_name, "JalurStok");
  assert.ok(manifest.icons.some(icon => icon.sizes === "192x192" && icon.src === "/icon-192.png" && icon.purpose.includes("maskable")));
  assert.ok(manifest.icons.some(icon => icon.sizes === "512x512" && icon.src === "/icon-512.png" && icon.purpose.includes("maskable")));
});

test("AppHeader shows JalurStok wordmark beside optional tenant logo", async () => {
  const header = await read("apps/web/src/components/AppHeader.tsx");
  assert.match(header, /src="\/logo\/jalurstok-logo\.svg"/);
  assert.match(header, /logoUrl\s*&&/);
  assert.match(header, /h-8 w-px shrink-0 bg-slate-200/);
  assert.match(header, /locationName/);
  assert.doesNotMatch(header, /● Online|Menu\s*▾/);
});

test("landing, auth, admin and receipt use official vector assets", async () => {
  const landing = await read("apps/web/src/pages/LandingPage.tsx");
  const auth = await read("apps/web/src/pages/AuthPage.tsx");
  const admin = await readAdminPage();
  const receipt = await read("apps/web/src/pages/ReceiptVerificationPage.tsx");
  for (const source of [auth, admin]) {
    assert.ok(source.includes("/logo/jalurstok-logo-tagline.svg"));
    assert.ok(source.includes("JalurStok — Stok Terlacak, Usaha Tenang."));
  }
  assert.ok(landing.includes('/logo/jalurstok-logo.svg'));
  assert.ok(landing.includes('alt="JalurStok"'));
  assert.ok(landing.includes('sm:hidden">Daftar Trial</span>'));
  assert.ok(landing.includes('hidden sm:inline">Daftar Trial 14 Hari</span>'));
  assert.ok(landing.includes("/logo/jalurstok-logo-tagline-dark.svg"));
  assert.ok(admin.includes("<BrandLoader"));
  assert.ok(receipt.includes("/logo/jalurstok-logo.svg"));
  assert.ok(landing.includes("/logo/jalurstok-logo-tagline-dark.svg"));
  assert.doesNotMatch(landing, /brightness-0 invert/);
});

test("receipt and catalog PDFs retain the official attribution", async () => {
  const receipt = await read("apps/web/src/lib/receipt.ts");
  const catalog = await read("apps/web/src/lib/catalog-pdf.ts");
  assert.match(receipt, /Dicatat rapi dengan JalurStok · jalurstok\.my\.id/);
  assert.match(catalog, /Dicatat rapi dengan JalurStok · jalurstok\.my\.id/);
});

test("uploaded source SVGs are not left at repository root", async () => {
  await Promise.all([
    "icon-192.svg",
    "jalurstok_logo_tanpa tagline.svg",
    "jalurstok_tagline_vector.svg",
  ].map(async path => assert.rejects(exists(path))));
});
