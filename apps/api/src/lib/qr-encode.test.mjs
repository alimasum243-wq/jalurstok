
import test from "node:test";
import assert from "node:assert/strict";
import { encodeQrCode, QR_BLOCK_TABLE, QR_ALIGNMENT_CENTERS, formatInformation, versionInformation } from "./qr-encode.mjs";
const EXPECTED_ALIGNMENT = [[],[6,18],[6,22],[6,26],[6,30],[6,34],[6,22,38],[6,24,42],[6,26,46],[6,28,50],[6,30,54],[6,32,58],[6,34,62],[6,26,46,66],[6,26,48,70],[6,26,50,74],[6,30,54,78],[6,30,56,82],[6,30,58,86],[6,34,62,90],[6,28,50,72,94],[6,26,50,74,98],[6,30,54,78,102],[6,28,54,80,106],[6,32,58,84,110],[6,30,58,86,114]];

test("V1-V26 ECC M block table totals match total codewords",()=>{
  assert.equal(QR_BLOCK_TABLE.length,26);
  assert.deepEqual(QR_ALIGNMENT_CENTERS, EXPECTED_ALIGNMENT);
  for(const [index,[total,ec,g1,d1,g2,d2]] of QR_BLOCK_TABLE.entries()){
    const blocks=g1+g2,data=g1*d1+g2*d2;
    assert.equal(data+blocks*ec,total,"version "+(index+1));
    assert.ok(QR_ALIGNMENT_CENTERS[index].length >= (index===0?0:2));
  }
});
test("ECC M format BCH values match ISO reference masks 0..7",()=>{
  assert.deepEqual(Array.from({length:8},(_,i)=>formatInformation(i)),[0x5412,0x5125,0x5e7c,0x5b4b,0x45f9,0x40ce,0x4f97,0x4aa0]);
});
test("version BCH values match ISO reference for V7 and V10",()=>{
  assert.equal(versionInformation(7),0x07c94);
  assert.equal(versionInformation(10),0x0a4d3);
});
test("finder, timing, dark module and matrix dimensions are placed",()=>{
  for(const version of [1,7,10,26]){
    const length = version===1 ? 1 : version===7 ? 110 : version===10 ? 200 : 1000;
    const qr=encodeQrCode("A".repeat(length)),m=qr.modules,n=17+4*version;
    assert.equal(qr.version,version);
    assert.equal(qr.size,n);assert.equal(m.length,n);assert.equal(m[0].length,n);
    assert.equal(m[0][0],true);assert.equal(m[0][6],true);assert.equal(m[1][1],false);assert.equal(m[3][3],true);
    assert.equal(m[0][n-1],true);assert.equal(m[n-1][0],true);
    assert.equal(m[n-8][8],true);
    assert.equal(m[6][8],true);assert.equal(m[6][9],false);
  }
});
test("encodes short, realistic QRIS, and maximum payload lengths",()=>{
  const short=encodeQrCode("00020101021152040000");
  const realistic=encodeQrCode("000201"+ "59TOKO UJI".padEnd(220,"X"));
  const maximum=encodeQrCode("A".repeat(1000));
  assert.equal(short.version,2);
  assert.equal(realistic.version,11);
  assert.equal(maximum.version,26);
  assert.equal(encodeQrCode("A".repeat(1059)).version,26);
});
test("rejects empty and over-limit UTF-8 byte payloads",()=>{
  assert.throws(()=>encodeQrCode(""));
  assert.throws(()=>encodeQrCode("A".repeat(1060)),/1.059 byte/);
  assert.throws(()=>encodeQrCode("é".repeat(530)),/1.059 byte/);
});

function expectedFunctionModuleCount(version) {
  const n = 17 + 4 * version;
  const occupied = Array.from({ length: n }, () => Array(n).fill(false));
  const mark = (x, y) => {
    if (x >= 0 && y >= 0 && x < n && y < n) occupied[y][x] = true;
  };
  const finder = (cx, cy) => {
    for (let dy = -1; dy <= 7; dy++) {
      for (let dx = -1; dx <= 7; dx++) mark(cx + dx, cy + dy);
    }
  };
  finder(0, 0);
  finder(n - 7, 0);
  finder(0, n - 7);
  for (const cy of QR_ALIGNMENT_CENTERS[version - 1]) {
    for (const cx of QR_ALIGNMENT_CENTERS[version - 1]) {
      if ((cx <= 8 && cy <= 8) || (cx >= n - 9 && cy <= 8) || (cx <= 8 && cy >= n - 9)) continue;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) mark(cx + dx, cy + dy);
      }
    }
  }
  for (let i = 8; i < n - 8; i++) {
    mark(6, i);
    mark(i, 6);
  }
  for (let i = 0; i <= 5; i++) mark(8, i);
  mark(8, 7); mark(8, 8); mark(7, 8);
  for (let i = 9; i < 15; i++) mark(14 - i, 8);
  for (let i = 0; i < 8; i++) mark(n - 1 - i, 8);
  for (let i = 8; i < 15; i++) mark(8, n - 15 + i);
  mark(8, n - 8); // fixed dark module
  if (version >= 7) {
    for (let i = 0; i < 18; i++) {
      const x = n - 11 + (i % 3);
      const y = Math.floor(i / 3);
      mark(x, y);
      mark(y, x);
    }
  }
  return occupied.reduce((count, row) => count + row.filter(Boolean).length, 0);
}

test("V1-V26 reserve exactly total codewords plus the ISO remainder bits", () => {
  const expectedRemainder = version => version === 1 ? 0 : version <= 6 ? 7 : version <= 13 ? 0 : version <= 20 ? 3 : 4;
  for (let version = 1; version <= 26; version++) {
    const [totalCodewords, , g1, d1, g2, d2] = QR_BLOCK_TABLE[version - 1];
    const dataCodewords = g1 * d1 + g2 * d2;
    const countBits = version <= 9 ? 8 : 16;
    const maxPayloadBytes = Math.min(1059, Math.floor((dataCodewords * 8 - 4 - countBits) / 8));
    const qr = encodeQrCode("A".repeat(maxPayloadBytes));
    assert.equal(qr.version, version, "selected version " + version);
    const n = 17 + 4 * version;
    const remainder = expectedRemainder(version);
    const expectedDataModules = totalCodewords * 8 + remainder;
    const functionModules = expectedFunctionModuleCount(version);
    assert.equal(n * n - functionModules, expectedDataModules, "data module capacity V" + version);
    assert.equal((n * n - functionModules - remainder) / 8, totalCodewords, "total codewords V" + version);
    assert.equal((n * n - functionModules) % 8, remainder, "remainder bits V" + version);
  }
});

test("V7, V10, and V11 alignment patterns on timing axes are fully drawn", () => {
  // ISO/IEC 18004 centers: V7=22, V10=28, V11=30.
  for (const [version, payloadLength, centers] of [
    [7, 110, [[6, 22], [22, 6]]],
    [10, 200, [[6, 28], [28, 6]]],
    [11, 220, [[6, 30], [30, 6]]]
  ]) {
    const matrix = encodeQrCode("A".repeat(payloadLength)).modules;
    for (const [cx, cy] of centers) {
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const expectedDark = Math.max(Math.abs(dx), Math.abs(dy)) !== 1;
          assert.equal(matrix[cy + dy][cx + dx], expectedDark,
            "V" + version + " alignment module (" + (cx + dx) + "," + (cy + dy) + ")");
        }
      }
    }
  }
});
