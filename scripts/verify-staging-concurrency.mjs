#!/usr/bin/env node
/**
 * Opt-in staging-only concurrency check for the Sales deposit endpoint.
 * This script writes a Sales deposit row. Never point it at production.
 */
const required = ["STAGING_API_URL", "STAGING_SALES_TOKEN", "STAGING_DEPOSIT_AMOUNT", "STAGING_ALLOW_MUTATIONS"];
const missing = required.filter((key) => !process.env[key]?.trim());
if (missing.length) {
  console.error("Missing required environment variables: " + missing.join(", "));
  process.exit(2);
}
if (process.env.STAGING_ALLOW_MUTATIONS !== "YES") {
  console.error('Refusing to write without STAGING_ALLOW_MUTATIONS="YES".');
  process.exit(2);
}

let base;
try {
  base = new URL(process.env.STAGING_API_URL);
} catch {
  console.error("STAGING_API_URL must be an absolute URL.");
  process.exit(2);
}
const host = base.hostname.toLowerCase();
if (host !== "jalurstok-api-staging.jalurstok.workers.dev") {
  console.error("Refusing to contact any host other than the dedicated JalurStok Staging Worker.");
  process.exit(2);
}
if (base.protocol !== "https:" || base.port || (base.pathname !== "/" && base.pathname !== "")) {
  console.error("STAGING_API_URL must be the HTTPS origin of the dedicated staging Worker, without a path or port.");
  process.exit(2);
}
if (base.username || base.password || base.search || base.hash) {
  console.error("STAGING_API_URL must not contain credentials, query parameters, or a fragment.");
  process.exit(2);
}

const amount = Number(process.env.STAGING_DEPOSIT_AMOUNT);
if (!Number.isFinite(amount) || amount <= 0 || amount > 999_999_999_999.99) {
  console.error("STAGING_DEPOSIT_AMOUNT must be a valid positive amount.");
  process.exit(2);
}
const path = process.env.STAGING_SALES_DEPOSIT_PATH || "/api/operations/sales-deposits";
if (!path.startsWith("/") || path.startsWith("//")) {
  console.error("STAGING_SALES_DEPOSIT_PATH must be an absolute path on the staging host.");
  process.exit(2);
}
const endpoint = new URL(path, base);
if (endpoint.origin !== base.origin) {
  console.error("Refusing to send the token to a different origin.");
  process.exit(2);
}

const headers = {
  authorization: "Bearer " + process.env.STAGING_SALES_TOKEN,
  "content-type": "application/json",
  accept: "application/json"
};
const body = JSON.stringify({
  deposit_amount: amount,
  notes: "STAGING CONCURRENCY VERIFICATION - " + new Date().toISOString()
});

const send = async (label) => {
  const response = await fetch(endpoint, {
    method: "POST",
    redirect: "error",
    headers,
    body,
    signal: AbortSignal.timeout(20_000)
  });
  const text = await response.text();
  let payload;
  try { payload = JSON.parse(text); } catch { payload = { raw: text.slice(0, 300) }; }
  return { label, status: response.status, payload };
};

const results = await Promise.all([send("request-1"), send("request-2")]);
for (const result of results) {
  console.log(JSON.stringify({
    request: result.label,
    status: result.status,
    success: result.payload?.success ?? null,
    message: result.payload?.message ?? null,
    deposit_id: result.payload?.data?.deposit_id ?? null
  }));
}
const created = results.filter((result) => result.status === 201);
const conflicted = results.filter((result) => result.status === 409);
if (created.length !== 1 || conflicted.length !== 1) {
  console.error("FAIL: expected exactly one HTTP 201 and one HTTP 409. Inspect staging state before retrying.");
  process.exit(1);
}
console.log("PASS: exactly one concurrent deposit request succeeded; the other was rejected as a conflict.");
