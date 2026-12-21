#!/usr/bin/env node
/**
 * Opt-in, read-only staging verification for tenant isolation and Superadmin role gates.
 * The target origin is intentionally hard-coded: never accepts a caller-supplied host.
 */
const STAGING_ORIGIN = "https://jalurstok-api-staging.jalurstok.workers.dev";
const required = [
  "STAGING_TENANT_A_TOKEN",
  "STAGING_TENANT_B_TOKEN",
  "STAGING_TENANT_A_PRODUCT_ID",
  "STAGING_TENANT_B_PRODUCT_ID"
];
const missing = required.filter((key) => !process.env[key]?.trim());
if (missing.length) {
  console.error("Missing required environment variables: " + missing.join(", "));
  process.exit(2);
}

const tokens = {
  A: process.env.STAGING_TENANT_A_TOKEN,
  B: process.env.STAGING_TENANT_B_TOKEN
};
const fixtureIds = {
  A: process.env.STAGING_TENANT_A_PRODUCT_ID,
  B: process.env.STAGING_TENANT_B_PRODUCT_ID
};

async function request(path, token) {
  const url = new URL(path, STAGING_ORIGIN);
  if (url.origin !== STAGING_ORIGIN) throw new Error("Refusing to contact a non-staging origin.");
  const response = await fetch(url, {
    method: "GET",
    redirect: "error",
    headers: { authorization: "Bearer " + token, accept: "application/json" },
    signal: AbortSignal.timeout(15_000)
  });
  const payload = await response.json().catch(() => null);
  return { status: response.status, payload };
}

async function verifyTenant(label) {
  const me = await request("/api/me", tokens[label]);
  if (me.status !== 200 || !me.payload?.success || !me.payload?.data?.tenant?.id) {
    throw new Error("Tenant " + label + ": authenticated identity check failed (HTTP " + me.status + ").");
  }
  const products = await request("/api/products?limit=1000", tokens[label]);
  if (products.status !== 200 || !products.payload?.success || !Array.isArray(products.payload?.data)) {
    throw new Error("Tenant " + label + ": product isolation check failed (HTTP " + products.status + ").");
  }
  const rows = products.payload.data;
  if (!rows.some((row) => row.id === fixtureIds[label])) {
    throw new Error("Tenant " + label + ": own fixture product is not visible.");
  }
  if (rows.some((row) => row.tenant_id !== me.payload.data.tenant.id)) {
    throw new Error("Tenant " + label + ": response contains a product outside its tenant.");
  }
  const other = label === "A" ? "B" : "A";
  if (rows.some((row) => row.id === fixtureIds[other])) {
    throw new Error("Tenant " + label + ": cross-tenant fixture product is visible.");
  }
  const roleGate = await request("/api/superadmin/tenants", tokens[label]);
  if (roleGate.status !== 403) {
    throw new Error("Tenant " + label + ": expected Superadmin role gate HTTP 403, received " + roleGate.status + ".");
  }
  return { identity: me.status, products: products.status, roleGate: roleGate.status };
}

try {
  const [tenantA, tenantB] = await Promise.all([verifyTenant("A"), verifyTenant("B")]);
  const identityA = await request("/api/me", tokens.A);
  const identityB = await request("/api/me", tokens.B);
  if (identityA.payload.data.tenant.id === identityB.payload.data.tenant.id) {
    throw new Error("Tenant A and Tenant B resolve to the same tenant.");
  }
  console.log(JSON.stringify({
    target: new URL(STAGING_ORIGIN).hostname,
    tenantA: tenantA,
    tenantB: tenantB,
    tenantIsolation: "PASS",
    superadminRoleGate: "PASS",
    writesPerformed: false
  }));
} catch (error) {
  console.error("FAIL: " + (error instanceof Error ? error.message : "Staging verification failed."));
  process.exit(1);
}
