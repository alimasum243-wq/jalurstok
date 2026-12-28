import { createRequire } from "node:module";
import { mkdir, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";

const root = process.cwd();
const outputDir = join(root, "ui-audit-artifacts");
const targetInput = (process.env.UI_AUDIT_TARGET_URL ?? "").trim();
const email = process.env.STAGING_TEST_EMAIL ?? "";
const password = process.env.STAGING_TEST_PASSWORD ?? "";
const productionProjectRef = "excrhbvkvbgjkzuwbvzc";
const productionHosts = ["jalurstok.my.id", "api.jalurstok.my.id"];
const summary = [];
const totals = { critical: 0, serious: 0, moderate: 0, minor: 0 };
const safeText = (value) => {
  let text = String(value ?? "");
  for (const secret of [email, password].filter(Boolean)) text = text.split(secret).join("[REDACTED]");
  return text
    .replace(/(authorization|password|token|access_token|refresh_token|apikey|api_key)(["'\s:=]+)[^\s"'&,;]+/gi, "$1$2[REDACTED]")
    .replace(/https?:\/\/[^\s"'<>]+/g, (raw) => {
      try { const url = new URL(raw); return url.origin + url.pathname; } catch { return "[URL]"; }
    })
    .slice(0, 600);
};
function assertNonProduction(raw) {
  if (!raw) throw new Error("target_url kosong. Jalankan workflow_dispatch dengan URL Staging/Preview (contoh: https://<preview>.pages.dev). Audit tidak membangun atau mengakses Production.");
  let url;
  try { url = new URL(raw); } catch { throw new Error("target_url bukan URL valid. Masukkan URL HTTPS Staging/Preview."); }
  if (!["https:", "http:"].includes(url.protocol)) throw new Error("target_url harus menggunakan HTTP atau HTTPS.");
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (productionHosts.some((blocked) => host === blocked || host.endsWith("." + blocked)) || raw.toLowerCase().includes(productionProjectRef)) {
    throw new Error("DIBLOKIR: target_url mengarah ke domain atau project Supabase Production JalurStok. Audit hanya diizinkan untuk Staging/Preview.");
  }
  return url.toString().replace(/\/$/, "");
}
function isProductionUrl(raw) {
  try {
    const url = new URL(raw);
    const host = url.hostname.toLowerCase().replace(/\.$/, "");
    return productionHosts.some((blocked) => host === blocked || host.endsWith("." + blocked)) || raw.toLowerCase().includes(productionProjectRef);
  } catch { return raw.toLowerCase().includes(productionProjectRef); }
}
const severities = ["critical", "serious", "moderate", "minor"];
const viewports = [
  { name: "desktop", width: 1440, height: 900, lighthousePreset: "desktop" },
  { name: "mobile", width: 390, height: 844, lighthousePreset: "perf" },
];
const routes = ["/", "/privasi", "/ketentuan"];
const pages = [];
let browser;
let failed = false;

await mkdir(outputDir, { recursive: true });
try {
  // Fail closed before loading browser dependencies or making any network request.
  const baseUrl = assertNonProduction(targetInput);
  // Follow redirects manually so Lighthouse never follows an unsafe Production redirect.
  let redirectCheck = baseUrl;
  for (let hop = 0; hop < 10; hop += 1) {
    const probe = await fetch(redirectCheck, { method: "GET", redirect: "manual", signal: AbortSignal.timeout(12000) });
    if (![301, 302, 303, 307, 308].includes(probe.status)) break;
    const location = probe.headers.get("location");
    if (!location) break;
    redirectCheck = assertNonProduction(new URL(location, redirectCheck).toString());
    if (hop === 9) throw new Error("Terlalu banyak redirect saat memvalidasi URL Staging/Preview.");
  }
  const require = createRequire("/tmp/ui-audit/package.json");
  const { chromium } = require("playwright");
  const AxeBuilder = require("@axe-core/playwright").default;
  summary.push("# UI/UX & Performance Audit — Staging / Preview", "", `Target: ${baseUrl}`, `Started: ${new Date().toISOString()}`, "", "Production guard: **PASS** (domain and Supabase Production project ref blocked).", "");
  browser = await chromium.launch({ headless: true });
  for (const viewport of viewports) {
    const videoDir = join(outputDir, viewport.name, "video");
    await mkdir(videoDir, { recursive: true });
    const context = await browser.newContext({
      viewport: { width: viewport.width, height: viewport.height },
      recordVideo: { dir: videoDir, size: { width: viewport.width, height: viewport.height } },
      ignoreHTTPSErrors: false,
    });
    const tracePath = join(outputDir, viewport.name, "trace.zip");
    await context.tracing.start({ screenshots: true, snapshots: false, sources: true });
    const results = [];
    const createPage = async (route, label) => {
      const page = await context.newPage();
      const errors = [];
      const failedRequests = [];
      const started = Date.now();
      page.on("console", (message) => { if (message.type() === "error") errors.push(safeText(message.text())); });
      page.on("pageerror", (error) => errors.push(safeText(error.message)));
      page.on("requestfailed", (request) => failedRequests.push({ url: safeText(new URL(request.url()).origin + new URL(request.url()).pathname), error: safeText(request.failure()?.errorText ?? "request failed") }));
      page.on("response", (response) => {
        if (response.status() >= 400) {
          const u = new URL(response.url());
          failedRequests.push({ url: u.origin + u.pathname, status: response.status() });
        }
      });
      await page.route("**/*", async (routeRequest) => {
        if (isProductionUrl(routeRequest.request().url())) {
          failedRequests.push({ url: "[BLOCKED PRODUCTION REQUEST]", status: "blocked" });
          await routeRequest.abort("blockedbyclient");
          return;
        }
        await routeRequest.continue();
      });
      const response = await page.goto(new URL(route, baseUrl).toString(), { waitUntil: "domcontentloaded", timeout: 45000 });
      await page.waitForLoadState("networkidle", { timeout: 12000 }).catch(() => undefined);
      const loadMs = Date.now() - started;
      await page.evaluate(async () => {
        const step = Math.max(400, Math.floor(window.innerHeight * 0.75));
        for (let y = 0; y < document.documentElement.scrollHeight; y += step) {
          window.scrollTo(0, y);
          await new Promise((resolve) => setTimeout(resolve, 120));
        }
        window.scrollTo(0, document.documentElement.scrollHeight);
        await new Promise((resolve) => setTimeout(resolve, 250));
      });
      const layout = await page.evaluate(() => ({
        viewportWidth: window.innerWidth,
        documentWidth: document.documentElement.scrollWidth,
        horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth,
        documentHeight: document.documentElement.scrollHeight,
        title: document.title,
      }));
      const axe = await new AxeBuilder({ page }).analyze();
      const counts = Object.fromEntries(severities.map((severity) => [severity, axe.violations.filter((item) => item.impact === severity).length]));
      for (const severity of severities) totals[severity] += counts[severity];
      const screenshotPath = join(outputDir, viewport.name, `${label.replace(/[^a-z0-9-]/gi, "-")}.png`);
      await page.screenshot({ path: screenshotPath, fullPage: true, animations: "disabled" });
      const result = {
        viewport: viewport.name, page: label, url: route, httpStatus: response?.status() ?? null,
        loadMs, layout, consoleErrors: errors, failedRequests, axe: counts,
        violations: axe.violations.map((item) => ({ id: item.id, impact: item.impact, description: safeText(item.description), help: safeText(item.help), nodes: item.nodes.length })),
        screenshot: screenshotPath.replace(root + "/", ""),
      };
      results.push(result);
      pages.push(result);
      await page.close();
      return result;
    };
    for (const route of routes) await createPage(route, route === "/" ? "home" : route.slice(1));
    const loginPage = await context.newPage();
    const loginErrors = [];
    const loginFailedRequests = [];
    const loginStarted = Date.now();
    loginPage.on("console", (message) => { if (message.type() === "error") loginErrors.push(safeText(message.text())); });
    loginPage.on("pageerror", (error) => loginErrors.push(safeText(error.message)));
    loginPage.on("requestfailed", (request) => loginFailedRequests.push({ url: safeText(new URL(request.url()).origin + new URL(request.url()).pathname), error: safeText(request.failure()?.errorText ?? "request failed") }));
    loginPage.on("response", (response) => { if (response.status() >= 400) { const u = new URL(response.url()); loginFailedRequests.push({ url: u.origin + u.pathname, status: response.status() }); } });
    await loginPage.route("**/*", async (routeRequest) => {
      if (isProductionUrl(routeRequest.request().url())) return routeRequest.abort("blockedbyclient");
      return routeRequest.continue();
    });
    await loginPage.goto(baseUrl, { waitUntil: "domcontentloaded", timeout: 45000 });
    await loginPage.waitForLoadState("networkidle", { timeout: 12000 }).catch(() => undefined);
    const loginLoadMs = Date.now() - loginStarted;
    const loginButton = loginPage.getByRole("button", { name: /masuk/i }).first();
    let authViewOpened = false;
    if (await loginButton.count()) {
      await loginButton.click();
      await loginPage.waitForTimeout(500);
      authViewOpened = true;
      await loginPage.evaluate(async () => {
        const step = Math.max(400, Math.floor(window.innerHeight * 0.75));
        for (let y = 0; y < document.documentElement.scrollHeight; y += step) { window.scrollTo(0, y); await new Promise((resolve) => setTimeout(resolve, 100)); }
        window.scrollTo(0, 0);
      });
      const axe = await new AxeBuilder({ page: loginPage }).analyze();
      const counts = Object.fromEntries(severities.map((severity) => [severity, axe.violations.filter((item) => item.impact === severity).length]));
      for (const severity of severities) totals[severity] += counts[severity];
      const path = join(outputDir, viewport.name, "login-auth.png");
      await loginPage.screenshot({ path, fullPage: true, animations: "disabled" });
      results.push({ viewport: viewport.name, page: "login-auth", url: "/", loadMs: loginLoadMs, layout: await loginPage.evaluate(() => ({ viewportWidth: innerWidth, documentWidth: document.documentElement.scrollWidth, horizontalOverflow: document.documentElement.scrollWidth > innerWidth, documentHeight: document.documentElement.scrollHeight })), consoleErrors: loginErrors, failedRequests: loginFailedRequests, axe: counts, screenshot: path.replace(root + "/", "") });
    }
    await loginPage.close();
    // End public-page tracing before typing credentials; trace artifacts never contain auth form values or auth requests.\n    await context.tracing.stop({ path: tracePath });\n    if (email && password) {
      const auth = await context.newPage();
      const authErrors = [];
      const authFailedRequests = [];
      auth.on("console", (m) => { if (m.type() === "error") authErrors.push(safeText(m.text())); });
      auth.on("pageerror", (error) => authErrors.push(safeText(error.message)));
      auth.on("requestfailed", (request) => authFailedRequests.push({ url: safeText(new URL(request.url()).origin + new URL(request.url()).pathname), error: safeText(request.failure()?.errorText ?? "request failed") }));
      auth.on("response", (response) => { if (response.status() >= 400) { const u = new URL(response.url()); authFailedRequests.push({ url: u.origin + u.pathname, status: response.status() }); } });
      await auth.route("**/*", async (routeRequest) => {
        if (isProductionUrl(routeRequest.request().url())) return routeRequest.abort("blockedbyclient");
        return routeRequest.continue();
      });
      await auth.goto(baseUrl, { waitUntil: "domcontentloaded", timeout: 45000 });
      await auth.getByRole("button", { name: /masuk/i }).first().click();
      await auth.getByLabel(/email/i).fill(email);
      await auth.getByLabel(/password/i).first().fill(password);
      await auth.getByRole("button", { name: /masuk/i }).last().click();
      await auth.waitForTimeout(1800);
      const loggedIn = await auth.getByRole("navigation", { name: /navigasi desktop/i }).count().then((count) => count > 0).catch(() => false);
      if (loggedIn) {
        const start = Date.now();
        await auth.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => undefined);
        await auth.evaluate(async () => {
          const step = Math.max(400, Math.floor(innerHeight * 0.75));
          for (let y = 0; y < document.documentElement.scrollHeight; y += step) { scrollTo(0, y); await new Promise((resolve) => setTimeout(resolve, 120)); }
          scrollTo(0, 0);
        });
        const axe = await new AxeBuilder({ page: auth }).analyze();
        const counts = Object.fromEntries(severities.map((severity) => [severity, axe.violations.filter((item) => item.impact === severity).length]));
        for (const severity of severities) totals[severity] += counts[severity];
        const path = join(outputDir, viewport.name, "authenticated-home.png");
        await auth.screenshot({ path, fullPage: true, animations: "disabled" });
        results.push({ viewport: viewport.name, page: "authenticated-home", url: "/", loadMs: Date.now() - start, layout: await auth.evaluate(() => ({ viewportWidth: innerWidth, documentWidth: document.documentElement.scrollWidth, horizontalOverflow: document.documentElement.scrollWidth > innerWidth, documentHeight: document.documentElement.scrollHeight })), consoleErrors: authErrors, failedRequests: authFailedRequests, axe: counts, screenshot: path.replace(root + "/", "") });
      } else {
        results.push({ viewport: viewport.name, page: "authenticated-home", skipped: "Login credentials were provided but staging login did not reach the authenticated navigation. No credential values were recorded." });
      }
      await auth.close();
    } else {
      results.push({ viewport: viewport.name, page: "authenticated-home", skipped: "STAGING_TEST_EMAIL and/or STAGING_TEST_PASSWORD are not configured; optional authenticated audit skipped." });
    }
    await context.close();
    summary.push(`## ${viewport.name} (${viewport.width}×${viewport.height})`, "", ...results.map((item) => {
      if (item.skipped) return `- **${item.page}:** SKIPPED — ${item.skipped}`;
      return `- **${item.page}:** HTTP ${item.httpStatus ?? "n/a"}; load ${item.loadMs ?? "n/a"} ms; horizontal overflow: **${item.layout.horizontalOverflow ? "YES" : "NO"}** (${item.layout.documentWidth}px / ${item.layout.viewportWidth}px); axe C/S/M/m = ${item.axe.critical}/${item.axe.serious}/${item.axe.moderate}/${item.axe.minor}; console errors ${item.consoleErrors.length}; failed requests ${item.failedRequests.length}; screenshot: ${item.screenshot ?? "n/a"}.`;
    }), "", `Trace: ${tracePath.replace(root + "/", "")}`, "");
    const lighthouseUrl = baseUrl + "/";
    for (const format of ["html", "json"]) {
      const report = join(outputDir, viewport.name, `lighthouse-home.${format}`);
      const args = [join("/tmp/ui-audit/node_modules/lighthouse/cli/index.js"), lighthouseUrl, "--chrome-flags=--headless --no-sandbox --disable-dev-shm-usage", "--only-categories=performance,accessibility,best-practices", "--quiet", "--output=" + format, "--output-path=" + report];
      if (viewport.lighthousePreset === "desktop") args.push("--preset=desktop");
      const run = spawnSync(process.execPath, args, { encoding: "utf8", timeout: 150000, env: { ...process.env, CHROME_PATH: chromium.executablePath() } });
      if (run.status !== 0) {
        summary.push(`Lighthouse ${viewport.name} (${format}) failed: ${safeText(run.stderr || run.stdout || "unknown error")}`);
        failed = true;
      }
    }
  }
  const lighthouseSummaries = [];
  for (const viewport of viewports) {
    const jsonPath = join(outputDir, viewport.name, "lighthouse-home.json");
    try {
      const report = JSON.parse(await (await import("node:fs/promises")).readFile(jsonPath, "utf8"));
      const audits = report.audits ?? {};
      const score = (key) => report.categories?.[key]?.score == null ? "n/a" : Math.round(report.categories[key].score * 100);
      lighthouseSummaries.push(`- **${viewport.name}:** Performance ${score("performance")}; Accessibility ${score("accessibility")}; Best Practices ${score("best-practices")}; LCP ${audits["largest-contentful-paint"]?.displayValue ?? "n/a"}; CLS ${audits["cumulative-layout-shift"]?.displayValue ?? "n/a"}; TBT ${audits["total-blocking-time"]?.displayValue ?? "n/a"}.`);
    } catch { lighthouseSummaries.push(`- **${viewport.name}:** report JSON unavailable; inspect Lighthouse logs.`); }
  }
  summary.push("## Lighthouse", "", ...lighthouseSummaries, "", "## Axe accessibility totals", "", ...severities.map((severity) => `- ${severity}: ${totals[severity]} violation(s)`), "", "## Detailed results", "", "```json", JSON.stringify(pages, null, 2), "```", "", `Finished: ${new Date().toISOString()}`);
} catch (error) {
  failed = true;
  summary.push("# UI/UX & Performance Audit — FAILED", "", safeText(error?.message ?? error), "", "Audit halted. No Production target is permitted.");
} finally {
  if (browser) await browser.close().catch(() => undefined);
  await mkdir(outputDir, { recursive: true });
  await writeFile(join(outputDir, "summary.md"), summary.join("\n") + "\n", "utf8");
}
if (failed) process.exitCode = 1;
