import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { encodeQrCode as encodeApiQrCode } from "./qr-encode.mjs";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const read = path => readFile(join(root, path), "utf8");

async function filesUnder(directory) {
  const entries = await readdir(join(root, directory), { withFileTypes: true });
  const nested = await Promise.all(entries.map(async entry => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return filesUnder(path);
    return entry.isFile() ? [path] : [];
  }));
  return nested.flat();
}

test("legacy receivable RPC v1 is unused and dropped while v2 remains intact", async () => {
  const dropPath = "supabase/migrations/20261224220000_drop_legacy_eligible_receivable_transactions_v1.sql";
  const drop = await read(dropPath);
  assert.equal(drop.trim(), "DROP FUNCTION IF EXISTS public.list_eligible_receivable_transactions_v1(uuid, integer);");
  assert.doesNotMatch(drop, /list_eligible_receivable_transactions_v2/i);

  const historical = await read("supabase/migrations/20261224153000_eligible_receivable_transactions_rpc.sql");
  assert.match(historical, /CREATE OR REPLACE FUNCTION public\.list_eligible_receivable_transactions_v1\(/i);
  const v2Migration = await read("supabase/migrations/20261224170000_search_rpc_and_cash_flow_summary.sql");
  assert.match(v2Migration, /CREATE OR REPLACE FUNCTION public\.list_eligible_receivable_transactions_v2\(/i);
  assert.match(v2Migration, /REVOKE ALL ON FUNCTION public\.list_eligible_receivable_transactions_v2/i);
  assert.match(v2Migration, /GRANT EXECUTE ON FUNCTION public\.list_eligible_receivable_transactions_v2/i);

  const api = await read("apps/api/src/routes/receivables.ts");
  assert.match(api, /\.rpc\("list_eligible_receivable_transactions_v2"/);
  assert.doesNotMatch(api, /list_eligible_receivable_transactions_v1/);

  for (const directory of ["apps/api/src", "apps/web/src"]) {
    for (const path of await filesUnder(directory)) {
      if (path.endsWith(".test.mjs")) continue;
      assert.doesNotMatch(await read(path), /list_eligible_receivable_transactions_v1/, path);
    }
  }
  for (const path of await filesUnder("supabase/migrations")) {
    if (path === "supabase/migrations/20261224153000_eligible_receivable_transactions_rpc.sql" || path === dropPath) continue;
    assert.doesNotMatch(await read(path), /public\.list_eligible_receivable_transactions_v1\s*\(/i, path);
  }
});

test("API and web QRIS EMV implementations remain byte-identical", async () => {
  const [api, web] = await Promise.all([
    read("apps/api/src/lib/qris-emv.ts"),
    read("apps/web/src/lib/qris-emv.ts")
  ]);
  assert.equal(web, api);
});

test("web QR encoder is fully typed and produces API-identical QR matrices", async () => {
  const source = await read("apps/web/src/lib/qr-encode.ts");
  assert.doesNotMatch(source, /@ts-nocheck/);
  const compiled = source
    .replace("export interface QrCodeResult { version: number; size: number; modules: boolean[][]; }\\n", "")
    .replaceAll(": boolean[][] | null", "")
    .replaceAll(": boolean | number", "")
    .replaceAll(": boolean[][]", "")
    .replaceAll(": number[]", "")
    .replaceAll(": Array<{ data: number[]; ec: number[] }>", "")
    .replaceAll(": QrCodeResult", "")
    .replaceAll(": number", "")
    .replaceAll(": boolean", "")
    .replaceAll(": string", "")
    .replaceAll(": void", "")
    .replace("(line[])", "(line)")
    .replace("blocks: Array<{ data; ec }> = []", "blocks = [];");
  const webModule = await import("data:text/javascript;base64," + Buffer.from(compiled).toString("base64"));
  const samples = [
    "00020101021152040000",
    "0002010102115204000053033605802ID5909TOKO UJI6009SURABAYA6304",
    "QRIS JalurStok — Stok Terlacak, Usaha Tenang.",
    "A".repeat(220),
    "A".repeat(1000)
  ];
  for (const payload of samples) {
    assert.deepEqual(webModule.encodeQrCode(payload), encodeApiQrCode(payload), "QR matrix mismatch for payload length " + payload.length);
  }
});
