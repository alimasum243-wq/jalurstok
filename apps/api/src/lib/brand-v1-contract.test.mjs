import test from "node:test";
import assert from "node:assert/strict";
import { readFile, access } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../../../../", import.meta.url));
const read = path => readFile(join(root, path), "utf8");
const exists = path => access(join(root, path));
test("brand metadata advertises tagline, social image, touch icon and manifest", async () => {
 const html=await read("apps/web/index.html");
 assert.match(html,/JalurStok — Stok Terlacak, Usaha Tenang\./);
 assert.match(html,/property="og:image" content="https:\/\/jalurstok\.my\.id\/og-image\.png"/);
 assert.match(html,/rel="apple-touch-icon" href="\/apple-touch-icon\.png"/);
 assert.match(html,/rel="manifest" href="\/manifest.webmanifest"/);
});
test("PWA manifest is valid and declares both maskable PNG icons",async()=>{
 const manifest=JSON.parse(await read("apps/web/public/manifest.webmanifest"));
 assert.equal(manifest.short_name,"JalurStok");
 assert.ok(manifest.icons.some(icon=>icon.sizes==="192x192"&&icon.src==="/icon-192.png"&&icon.purpose.includes("maskable")));
 assert.ok(manifest.icons.some(icon=>icon.sizes==="512x512"&&icon.src==="/icon-512.png"&&icon.purpose.includes("maskable")));
});
test("brand image assets are committed",async()=>{
 await Promise.all(["apps/web/public/logo/jalurstok-logo-mono.svg","apps/web/public/apple-touch-icon.png","apps/web/public/icon-192.png","apps/web/public/icon-512.png","apps/web/public/og-image.png"].map(exists));
});
test("AppHeader falls back to the JalurStok monogram while preserving tenant logo precedence",async()=>{
 const header=await read("apps/web/src/components/AppHeader.tsx");
 assert.match(header,/logoUrl\s*\?\s*<img/);
 assert.match(header,/src="\/logo\/jalurstok-icon\.svg"/);
 assert.match(header,/alt="JalurStok"/);
});
test("receipt and catalog PDFs include a subtle JalurStok attribution",async()=>{
 const receipt=await read("apps/web/src/lib/receipt.ts");
 const catalog=await read("apps/web/src/lib/catalog-pdf.ts");
 assert.match(receipt,/Dicatat rapi dengan JalurStok · jalurstok\.my\.id/);
 assert.match(catalog,/Dicatat rapi dengan JalurStok · jalurstok\.my\.id/);
});
