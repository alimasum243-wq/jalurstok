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
  assert.match(source, /updateUserById\(userId, \{ password \}\)/);
  assert.match(source, /password_reset: true/);
  assert.match(source, /const \{ password, \.\.\.profileUpdates \} = parsed\.data/);
  assert.doesNotMatch(source, /metadata:\s*parsed\.data/);
});

test("employee PATCH scopes the target to the authenticated tenant and protects Owner accounts", async () => {
  const source = await read("apps/api/src/routes/users.ts");
  assert.match(source, /\.eq\("id", userId\)\.eq\("tenant_id", auth\.user\.tenant_id\)\.maybeSingle\(\)/);
  assert.match(source, /target\.role === "OWNER"/);
  assert.match(source, /changesRole \|\| changesStatus \|\| changesLocation \|\| resettingPassword/);
  assert.match(source, /changesRole \|\| deactivating/);
  assert.match(source, /Owner tidak dapat mengubah peran atau menonaktifkan akunnya sendiri/);
  assert.match(source, /if \(passwordError\) return c\.json/);
});

test("employee edit form exposes all requested fields and optional password visibility", async () => {
  const source = await read("apps/web/src/components/TeamLocationsView.tsx");
  for (const text of ["Nama Lengkap", "Peran Karyawan", "Lokasi Tugas", "Status", "Kata Sandi Baru (opsional)", "Simpan Perubahan", "Kosongkan jika tidak ingin mengubah kata sandi."]) {
    assert.ok(source.includes(text), "missing employee edit field: " + text);
  }
  assert.match(source, /beginEditUser/);
  assert.match(source, /showEditPassword\?/);
});
