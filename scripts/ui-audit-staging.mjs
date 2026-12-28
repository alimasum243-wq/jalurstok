import { createRequire } from "node:module";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { spawnSync } from "node:child_process";

const root = process.cwd();
const outputDir = join(root, "ui-audit-artifacts");
const rawTarget = (process.env.UI_AUDIT_TARGET_URL ?? "").trim();
const adminEmail = process.env.STAGING_ADMIN_EMAIL ?? "";
const adminPassword = process.env.STAGING_ADMIN_PASSWORD ?? "";
const productionProjectRef = "excrhbvkvbgjkzuwbvzc";
const productionHosts = ["jalurstok.my.id", "api.jalurstok.my.id"];
const severities = ["critical", "serious", "moderate", "minor"];
const viewports = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "mobile", width: 390, height: 844 },
];
const summary = [];
const results = [];
const totals = Object.fromEntries(severities.map((key) => [key, 0]));
let failed = false;
let browser;

function redact(value) {
  let text = String(value ?? "");
  for (const secret of [adminEmail, adminPassword].filter(Boolean)) text = text.split(secret).join("[REDACTED]");
  return text
    .replace(/(authorization|password|token|access_token|refresh_token|apikey|api_key|cookie|set-cookie)(["'\s:=]+)[^\s"'&,;]+/gi, "$1$2[REDACTED]")
    .replace(/https?:\/\/[^\s"'<>]+/g, (raw) => {
      try { const url = new URL(raw); return url.origin + url.pathname; } catch { return "[URL]"; }
    })
    .slice(0, 600);
}

function validateTarget(raw) {
  if (!raw) throw new Error("target_url kosong. Masukkan URL HTTPS Staging/Preview.");
  let url;
  try { url = new URL(raw); } catch { throw new Error("target_url bukan URL valid."); }
  if (!["https:", "http:"].includes(url.protocol)) throw new Error("target_url harus menggunakan HTTP atau HTTPS.");
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (productionHosts.some((blocked) => host === blocked || host.endsWith("." + blocked)) || raw.toLowerCase().includes(productionProjectRef)) {
    throw new Error("DIBLOKIR: audit hanya diizinkan untuk Staging/Preview, bukan Production.");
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

function addAxeCounts(violations) {
  const counts = Object.fromEntries(severities.map((severity) => [severity, violations.filter((item) => item.impact === severity).length]));
  for (const severity of severities) totals[severity] += counts[severity];
  return counts;
}

async function scrollPage(page) {
  await page.evaluate(async () => {
    const step = Math.max(400, Math.floor(innerHeight * 0.75));
    for (let y = 0; y < document.documentElement.scrollHeight; y += step) {
      scrollTo(0, y);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    scrollTo(0, 0);
    await new Promise((resolve) => setTimeout(resolve, 200));
  });
}

async function auditPage({ page, axeBuilder, viewport, label, route, startedAt, response, errors, failedRequests, screenshotDir }) {
  await page.waitForLoadState("networkidle", { timeout: 12000 }).catch(() => undefined);
  await scrollPage(page);
  const layout = await page.evaluate(() => ({
    viewportWidth: innerWidth,
    documentWidth: document.documentElement.scrollWidth,
    horizontalOverflow: document.documentElement.scrollWidth > innerWidth,
    documentHeight: document.documentElement.scrollHeight,
    title: document.title,
  }));
  const axe = await new axeBuilder({ page }).analyze();
  const counts = addAxeCounts(axe.violations);
  const screenshot = join(screenshotDir, label.replace(/[^a-z0-9-]/gi, "-") + ".png");
  await page.screenshot({ path: screenshot, fullPage: true, animations: "disabled" });
  const result = {
    viewport: viewport.name,
    page: label,
    url: route,
    httpStatus: response?.status() ?? null,
    loadMs: Date.now() - startedAt,
    layout,
    consoleErrors: errors,
    failedRequests,
    axe: counts,
    violations: axe.violations.map((item) => ({
      id: item.id, impact: item.impact, description: redact(item.description),
      help: redact(item.help), nodes: item.nodes.length,
    })),
    screenshot: relative(root, screenshot),
  };
  results.push(result);
  return result;
}

function attachDiagnostics(page, errors, failedRequests) {
  page.on("console", (message) => { if (message.type() === "error") errors.push(redact(message.text())); });
  page.on("pageerror", (error) => errors.push(redact(error.message)));
  page.on("requestfailed", (request) => {
    try {
      const url = new URL(request.url());
      failedRequests.push({ url: url.origin + url.pathname, error: redact(request.failure()?.errorText ?? "request failed") });
    } catch { failedRequests.push({ url: "[invalid URL]", error: "request failed" }); }
  });
  page.on("response", (response) => {
    if (response.status() >= 400) {
      try { const url = new URL(response.url()); failedRequests.push({ url: url.origin + url.pathname, status: response.status() }); } catch {}
    }
  });
}

async function installProductionBlock(page, failedRequests) {
  await page.route("**/*", async (request) => {
    if (isProductionUrl(request.request().url())) {
      failedRequests.push({ url: "[BLOCKED PRODUCTION REQUEST]", status: "blocked" });
      await request.abort("blockedbyclient");
      return;
    }
    await request.continue();
  });
}

async function openAdminTab(page, tabName) {
  const escaped = tabName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp("^" + escaped + "$", "i");
  const candidates = [
    page.getByRole("tab", { name: pattern }).first(),
    page.getByRole("link", { name: pattern }).first(),
    page.getByRole("button", { name: pattern }).first(),
  ];
  for (const candidate of candidates) {
    if (await candidate.count().catch(() => 0)) {
      await candidate.click();
      await page.waitForTimeout(500);
      return true;
    }
  }
  return false;
}

await mkdir(outputDir, { recursive: true });
try {
  const baseUrl = validateTarget(rawTarget);
  let redirectUrl = baseUrl;
  for (let hop = 0; hop < 10; hop += 1) {
    const response = await fetch(redirectUrl, { redirect: "manual", signal: AbortSignal.timeout(12000) });
    if (![301, 302, 303, 307, 308].includes(response.status)) break;
    const location = response.headers.get("location");
    if (!location) break;
    redirectUrl = validateTarget(new URL(location, redirectUrl).toString());
    if (hop === 9) throw new Error("Terlalu banyak redirect saat memvalidasi target Staging.");
  }

  const require = createRequire("/tmp/ui-audit/package.json");
  const { chromium } = require("playwright");
  const AxeBuilder = require("@axe-core/playwright").default;
  summary.push("# UI/UX & Performance Audit — Staging / Preview", "", `Target: ${baseUrl}`, `Started: ${new Date().toISOString()}`, "", "Production guard: **PASS**.", "");

  browser = await chromium.launch({ headless: true });
  for (const viewport of viewports) {
    const viewportDir = join(outputDir, viewport.name);
    const videoDir = join(viewportDir, "video");
    await mkdir(videoDir, { recursive: true });
    const context = await browser.newContext({
      viewport: { width: viewport.width, height: viewport.height },
      recordVideo: { dir: videoDir, size: { width: viewport.width, height: viewport.height } },
    });
    const tracePath = join(viewportDir, "trace.zip");
    await context.tracing.start({ screenshots: true, snapshots: false, sources: true });

    for (const route of ["/", "/privasi", "/ketentuan", "/admin"]) {
      const page = await context.newPage();
      const errors = [];
      const failedRequests = [];
      attachDiagnostics(page, errors, failedRequests);
      await installProductionBlock(page, failedRequests);
      const startedAt = Date.now();
      const response = await page.goto(new URL(route, baseUrl).toString(), { waitUntil: "domcontentloaded", timeout: 45000 });
      await auditPage({
        page, axeBuilder: AxeBuilder, viewport, label: route === "/" ? "home" : route.slice(1),
        route, startedAt, response, errors, failedRequests, screenshotDir: viewportDir,
      });
      await page.close();
    }

    // Public trace/video contains no credential entry. Admin login is performed in a separate, unrecorded context.
    await context.tracing.stop({ path: tracePath });
    await context.close();

    if (adminEmail && adminPassword) {
      const loginContext = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } });
      const loginPage = await loginContext.newPage();
      const loginErrors = [];
      const loginFailed = [];
      attachDiagnostics(loginPage, loginErrors, loginFailed);
      await installProductionBlock(loginPage, loginFailed);
      try {
        const loginStart = Date.now();
        const response = await loginPage.goto(new URL("/admin", baseUrl).toString(), { waitUntil: "domcontentloaded", timeout: 45000 });
        await loginPage.waitForLoadState("networkidle", { timeout: 12000 }).catch(() => undefined);
        const emailField = loginPage.getByLabel(/email/i).first();
        const passwordField = loginPage.getByLabel(/password/i).first();
        if (!(await emailField.count()) || !(await passwordField.count())) throw new Error("Form login admin Staging tidak ditemukan pada /admin.");
        await emailField.fill(adminEmail);
        await passwordField.fill(adminPassword);
        const submit = loginPage.getByRole("button", { name: /masuk|login|sign in/i }).last();
        await submit.click();
        await loginPage.waitForTimeout(1600);
        const storageState = await loginContext.storageState();
        const authenticatedContext = await browser.newContext({
          viewport: { width: viewport.width, height: viewport.height },
          storageState,
          recordVideo: { dir: videoDir, size: { width: viewport.width, height: viewport.height } },
        });
        const authTrace = join(viewportDir, "admin-authenticated-trace.zip");
        await authenticatedContext.tracing.start({ screenshots: true, snapshots: false, sources: true });
        const adminPage = await authenticatedContext.newPage();
        const errors = [];
        const failedRequests = [];
        attachDiagnostics(adminPage, errors, failedRequests);
        await installProductionBlock(adminPage, failedRequests);
        const adminStarted = Date.now();
        const adminResponse = await adminPage.goto(new URL("/admin", baseUrl).toString(), { waitUntil: "domcontentloaded", timeout: 45000 });
        await adminPage.waitForLoadState("networkidle", { timeout: 12000 }).catch(() => undefined);
        const bodyText = await adminPage.locator("body").innerText().catch(() => "");
        const loginSucceeded = !/password|kata sandi/i.test(bodyText) && !/masuk sebagai admin/i.test(bodyText);
        if (!loginSucceeded) {
          results.push({ viewport: viewport.name, page: "admin-authenticated", skipped: "Login akun tes Staging tidak terkonfirmasi; detail autentikasi tidak disimpan." });
        } else {
          await auditPage({
            page: adminPage, axeBuilder: AxeBuilder, viewport, label: "admin-authenticated-overview",
            route: "/admin (authenticated)", startedAt: adminStarted, response: adminResponse,
            errors, failedRequests, screenshotDir: viewportDir,
          });
          for (const tab of ["dashboard", "tenants", "audit", "system"]) {
            const opened = await openAdminTab(adminPage, tab);
            if (!opened) {
              results.push({ viewport: viewport.name, page: "admin-" + tab, skipped: "Tab tidak ditemukan; nama atau navigasi tab perlu diverifikasi." });
              continue;
            }
            const tabStarted = Date.now();
            await auditPage({
              page: adminPage, axeBuilder: AxeBuilder, viewport, label: "admin-" + tab,
              route: "/admin (tab " + tab + ")", startedAt: tabStarted, response: adminResponse,
              errors, failedRequests, screenshotDir: viewportDir,
            });
          }
        }
        await authenticatedContext.tracing.stop({ path: authTrace });
        await authenticatedContext.close();
        summary.push(`Admin authenticated ${viewport.name}: login attempt ${Date.now() - loginStart} ms; credentials and storage state were not written to disk.`);
      } catch (error) {
        results.push({ viewport: viewport.name, page: "admin-authenticated", skipped: "Audit akun admin Staging gagal: " + redact(error?.message ?? error) });
      } finally {
        await loginContext.close();
      }
    } else {
      results.push({
        viewport: viewport.name,
        page: "admin-authenticated",
        skipped: "STAGING_ADMIN_EMAIL dan/atau STAGING_ADMIN_PASSWORD belum diatur; audit tab admin terautentikasi dilewati.",
      });
    }

    const viewportResults = results.filter((item) => item.viewport === viewport.name);
    summary.push(`## ${viewport.name} (${viewport.width}×${viewport.height})`, "");
    for (const item of viewportResults) {
      if (item.skipped) {
        summary.push(`- **${item.page}:** SKIPPED — ${item.skipped}`);
      } else {
        summary.push(`- **${item.page}:** HTTP ${item.httpStatus ?? "n/a"}; load ${item.loadMs} ms; overflow **${item.layout.horizontalOverflow ? "YES" : "NO"}** (${item.layout.documentWidth}px/${item.layout.viewportWidth}px); axe C/S/M/m ${item.axe.critical}/${item.axe.serious}/${item.axe.moderate}/${item.axe.minor}; console errors ${item.consoleErrors.length}; failed requests ${item.failedRequests.length}; screenshot ${item.screenshot}.`);
      }
    }
    summary.push(`Trace: ${relative(root, tracePath)}`, "");
    for (const format of ["html", "json"]) {
      const report = join(viewportDir, `lighthouse-home.${format}`);
      const args = [
        join("/tmp/ui-audit/node_modules/lighthouse/cli/index.js"),
        new URL("/", baseUrl).toString(),
        "--chrome-flags=--headless --no-sandbox --disable-dev-shm-usage",
        "--only-categories=performance,accessibility,best-practices",
        "--quiet", "--output=" + format, "--output-path=" + report,
      ];
      if (viewport.name === "desktop") args.push("--preset=desktop");
      const run = spawnSync(process.execPath, args, {
        encoding: "utf8", timeout: 150000,
        env: { ...process.env, CHROME_PATH: chromium.executablePath() },
      });
      if (run.status !== 0) {
        summary.push(`Lighthouse ${viewport.name} (${format}) failed: ${redact(run.stderr || run.stdout || "unknown error")}`);
        failed = true;
      }
    }
  }

  summary.push("## Axe accessibility totals", "", ...severities.map((severity) => `- ${severity}: ${totals[severity]} violation(s)`), "", "## Detailed results", "", "```json", JSON.stringify(results, null, 2), "```", "", `Finished: ${new Date().toISOString()}`);
} catch (error) {
  failed = true;
  summary.push("# UI/UX & Performance Audit — FAILED", "", redact(error?.message ?? error), "", "Audit halted. Production targets are not permitted.");
} finally {
  if (browser) await browser.close().catch(() => undefined);
  await mkdir(outputDir, { recursive: true });
  await writeFile(join(outputDir, "summary.md"), summary.join("\n") + "\n", "utf8");
}
if (failed) process.exitCode = 1;
