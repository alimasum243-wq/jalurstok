import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const read = path => readFile(join(root, path), "utf8");

test("landing page links official support, legal pages, and all plan IDs", async () => {
  const landing = await read("apps/web/src/pages/LandingPage.tsx");
  assert.match(landing, /onRegister\(plan\.id\)/);
  for (const id of ["STARTER", "SALES_PRO", "WHOLESALE"]) assert.ok(landing.includes(id));
  assert.match(landing, /https:\/\/wa\.me\/6285777792792/);
  assert.match(landing, /href="\/privasi"/);
  assert.match(landing, /href="\/ketentuan"/);
  assert.equal((landing.match(/<details\b/g) ?? []).length, 5);
});

test("registration form sends selected plan and legal routes are wired", async () => {
  const auth = await read("apps/web/src/pages/AuthPage.tsx");
  const app = await read("apps/web/src/App.tsx");
  assert.match(auth, /initialPlan\?: PlanId/);
  assert.match(auth, /plan_id:planId/);
  assert.match(app, /LegalPage type=/);
  assert.match(app, /legalPath === "\/privasi"/);
  assert.match(app, /legalPath === "\/ketentuan"/);
});

test("robots and sitemap expose only intended public URLs", async () => {
  const robots = await read("apps/web/public/robots.txt");
  const sitemap = await read("apps/web/public/sitemap.xml");
  assert.match(robots, /Allow: \/\nDisallow: \/admin\nDisallow: \/cek-nota\//);
  for (const path of ["/", "/privasi", "/ketentuan"]) assert.ok(sitemap.includes("https://jalurstok.my.id" + path));
});
