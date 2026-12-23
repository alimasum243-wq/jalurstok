import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const read = (path) => readFileSync(resolve(root, path), "utf8");
const migration = read("supabase/migrations/20261223200000_atomic_plan_quota_triggers.sql");
const products = read("apps/api/src/routes/products.ts");
const users = read("apps/api/src/routes/users.ts");
const locations = read("apps/api/src/routes/locations.ts");

function triggerFunction(name) {
  const match = migration.match(new RegExp("CREATE OR REPLACE FUNCTION public\\." + name + "\\(\\)[\\s\\S]*?\\$function\\$;"));
  assert.ok(match, name + " function must exist");
  return match[0];
}

test("all quota trigger functions are SECURITY DEFINER with locked search_path and revoked public execution", () => {
  for (const name of ["enforce_product_quota_v1", "enforce_staff_quota_v1", "enforce_location_quota_v1"]) {
    const fn = triggerFunction(name);
    assert.match(fn, /SECURITY DEFINER/);
    assert.match(fn, /SET search_path = ''/);
    assert.match(migration, new RegExp("REVOKE ALL ON FUNCTION public\\." + name + "\\(\\) FROM PUBLIC, anon, authenticated"));
    assert.match(fn, /pg_catalog\\.pg_advisory_xact_lock/);
  }
});

test("product and staff quota checks only run when active usage increases", () => {
  const product = triggerFunction("enforce_product_quota_v1");
  assert.match(product, /TG_OP = 'INSERT' AND NEW\\.is_active IS TRUE/);
  assert.match(product, /OLD\\.is_active IS NOT TRUE OR OLD\\.tenant_id IS DISTINCT FROM NEW\\.tenant_id/);
  assert.match(product, /QUOTA_EXCEEDED_PRODUCTS:%/);

  const staff = triggerFunction("enforce_staff_quota_v1");
  assert.match(staff, /NEW\\.role = 'OWNER' OR NEW\\.is_active IS NOT TRUE/);
  assert.match(staff, /OLD\\.is_active IS NOT TRUE OR OLD\\.role = 'OWNER' OR OLD\\.tenant_id IS DISTINCT FROM NEW\\.tenant_id/);
  assert.match(staff, /QUOTA_EXCEEDED_STAFF:%/);
});

test("location quota trigger preserves existing non-warehouse locations and enforces both location buckets", () => {
  const fn = triggerFunction("enforce_location_quota_v1");
  assert.match(fn, /OLD\\.tenant_id = NEW\\.tenant_id/);
  assert.match(fn, /OLD\\.type = NEW\\.type/);
  assert.match(fn, /OLD\\.type <> 'WAREHOUSE' AND NEW\\.type <> 'WAREHOUSE'/);
  assert.match(fn, /QUOTA_EXCEEDED_WAREHOUSES:%/);
  assert.match(fn, /QUOTA_EXCEEDED_SALES_OR_STORES:%/);
  assert.match(migration, /DROP TRIGGER IF EXISTS trg_products_enforce_quota ON public\\.products/);
  assert.match(migration, /DROP TRIGGER IF EXISTS trg_users_enforce_quota ON public\\.users/);
  assert.match(migration, /DROP TRIGGER IF EXISTS trg_locations_enforce_quota ON public\\.locations/);
});

test("product create, update and import map database quota errors to HTTP 403", () => {
  const post = products.slice(products.indexOf('productRoutes.post("/",'), products.indexOf('productRoutes.patch("/:id"'));
  const patch = products.slice(products.indexOf('productRoutes.patch("/:id"'), products.indexOf("const importRowSchema"));
  const commit = products.slice(products.indexOf('productRoutes.post("/import/commit"'));
  for (const block of [post, patch, commit]) {
    assert.match(block, /QUOTA_EXCEEDED_PRODUCTS/);
    assert.match(block, /}, 403\)/);
  }
  assert.ok(commit.includes("Import dibatalkan karena total produk aktif akan melebihi kuota paket. Tidak ada perubahan stok yang dilakukan."));
});

test("staff create rolls back the auth user before returning quota 403, and staff update maps quota errors", () => {
  const post = users.slice(users.indexOf('routes.post("/",'), users.indexOf('routes.delete("/:id"'));
  const patch = users.slice(users.indexOf('routes.patch("/:id"'));
  const rollbackIndex = post.indexOf("admin.auth.admin.deleteUser(created.user.id)");
  const quotaIndex = post.indexOf("QUOTA_EXCEEDED_STAFF");
  assert.ok(rollbackIndex >= 0 && quotaIndex > rollbackIndex, "auth user rollback must happen before quota 403 response");
  assert.match(post.slice(quotaIndex), /}, 403\)/);
  assert.match(patch, /QUOTA_EXCEEDED_STAFF/);
  assert.match(patch, /}, 403\)/);
});

test("location create and update map both warehouse and store/sales quota errors to HTTP 403", () => {
  const post = locations.slice(locations.indexOf('locationRoutes.post("/",'), locations.indexOf('locationRoutes.patch("/:id"'));
  const patch = locations.slice(locations.indexOf('locationRoutes.patch("/:id"'), locations.indexOf('locationRoutes.delete("/:id"'));
  assert.ok(patch.includes('parsed.data.type === "WAREHOUSE") !== (current.type === "WAREHOUSE"'), "STORE <-> SALES_AGENT edits must not consume another quota slot");
  for (const block of [post, patch]) {
    assert.match(block, /QUOTA_EXCEEDED_WAREHOUSES/);
    assert.match(block, /QUOTA_EXCEEDED_SALES_OR_STORES/);
    assert.match(block, /}, 403\)/);
  }
});
