import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const read = path => readFile(join(root, path), "utf8");

test("employee PATCH supports profile, role and password updates without exposing passwords in audit metadata", async () => {
  const source = await read("apps/api/src/routes/users.ts");
  assert.match(source, /name: z\.string\(\)\.trim\(\)\.min\(2\)\.max\(120\)\.optional\(\)/);
  assert.match(source, /role: z\.enum\(\["WAREHOUSE_ADMIN", "CASHIER", "SALES"\]\)\.optional\(\)/);
  assert.match(source, /password: z\.string\(\)\.min\(6\)\.max\(72\)\.optional\(\)/);
  assert.match(source, /const authUpdates: \{ email\?: string; email_confirm\?: boolean; password\?: string \}/);
  assert.match(source, /admin\.auth\.admin\.updateUserById\(userId, authUpdates\)/);
  assert.match(source, /password_reset: true/);
  assert.match(source, /const \{ password, email, \.\.\.otherProfileUpdates \} = parsed\.data/);
  assert.doesNotMatch(source, /metadata:\s*parsed\.data/);
});

test("employee PATCH scopes the target to the authenticated tenant and protects Owner accounts", async () => {
  const source = await read("apps/api/src/routes/users.ts");
  assert.match(source, /\.eq\("id", userId\)\.eq\("tenant_id", auth\.user\.tenant_id\)\.maybeSingle\(\)/);
  assert.match(source, /target\.role === "OWNER"/);
  assert.match(source, /changesRole \|\| changesStatus \|\| changesLocation \|\| resettingPassword/);
  assert.match(source, /changesRole \|\| deactivating/);
  assert.match(source, /Owner tidak dapat mengubah peran atau menonaktifkan akunnya sendiri/);
  assert.match(source, /if \(authUpdateError\)/);
  assert.ok(source.includes("match(/QUOTA_EXCEEDED_STAFF:(\\d+)/)"));
});

test("employee edit form exposes all requested fields and optional password visibility", async () => {
  const source = await read("apps/web/src/components/TeamLocationsView.tsx");
  for (const text of ["Nama Lengkap", "Peran Karyawan", "Lokasi Tugas", "Status", "Kata Sandi Baru (opsional)", "Simpan Perubahan", "Kosongkan jika tidak ingin mengubah kata sandi."]) {
    assert.ok(source.includes(text), "missing employee edit field: " + text);
  }
  assert.match(source, /beginEditUser/);
  assert.match(source, /showEditPassword\?/);
});


test("employee PATCH updates the DB profile before Auth and rolls back DB changes when Auth fails", async () => {
  const source = await read("apps/api/src/routes/users.ts");
  assert.ok(source.includes("email: z.string().trim().email().max(254).optional()"));
  assert.ok(source.includes("email_confirm: true"));
  assert.ok(source.includes("email_changed: true"));
  assert.ok(source.includes('target.role === "OWNER" && changesEmail'));
  assert.ok(source.includes("Failed to roll back employee profile after Auth update failure"));
  assert.ok(source.includes("Email sudah digunakan akun lain"));
  assert.ok(source.indexOf('admin.from("users").update(profileUpdates)') < source.indexOf("admin.auth.admin.updateUserById(userId, authUpdates)"));
  assert.ok(source.includes("const rollback = {"));
});

test("employee edit form includes optional email change and sends only changed email", async () => {
  const source = await read("apps/web/src/components/TeamLocationsView.tsx");
  assert.ok(source.includes("email: string"));
  assert.ok(source.includes("value={editingUser.email}"));
  assert.ok(source.includes("email.trim()!==originalEmail"));
});
