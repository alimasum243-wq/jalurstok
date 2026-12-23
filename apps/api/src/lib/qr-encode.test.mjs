
import test from "node:test";
import assert from "node:assert/strict";
import { encodeQrCode, QR_BLOCK_TABLE, QR_ALIGNMENT_CENTERS, formatInformation, versionInformation } from "./qr-encode.mjs";

test("V1-V26 ECC M block table totals match total codewords",()=>{
  assert.equal(QR_BLOCK_TABLE.length,26);
  for(const [index,[total,ec,g1,d1,g2,d2]] of QR_BLOCK_TABLE.entries()){
    const blocks=g1+g2,data=g1*d1+g2*d2;
    assert.equal(data+blocks*ec,total,"version "+(index+1));
    assert.equal(QR_ALIGNMENT_CENTERS[index].length, index===0?0:index<13?3:4 + 0);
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
    const qr=encodeQrCode("JALURSTOK QRIS "+version),m=qr.modules,n=17+4*version;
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
  assert.equal(short.version,1);
  assert.ok(realistic.version>=1&&realistic.version<=9);
  assert.equal(maximum.version,26);
  assert.equal(encodeQrCode("A".repeat(1059)).version,26);
});
test("rejects empty and over-limit UTF-8 byte payloads",()=>{
  assert.throws(()=>encodeQrCode(""));
  assert.throws(()=>encodeQrCode("A".repeat(1060)),/1.059 byte/);
  assert.throws(()=>encodeQrCode("é".repeat(530)),/1.059 byte/);
});
