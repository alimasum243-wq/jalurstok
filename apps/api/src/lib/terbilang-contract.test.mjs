import test from "node:test";
import assert from "node:assert/strict";
import { terbilangRupiah } from "../../../web/src/lib/terbilang.mjs";

test("terbilang rupiah handles zero, units, teens, tens, and hundreds",()=>{
 assert.equal(terbilangRupiah(0),"Nol rupiah");
 assert.equal(terbilangRupiah(1),"Satu rupiah");
 assert.equal(terbilangRupiah(11),"Sebelas rupiah");
 assert.equal(terbilangRupiah(25),"Dua puluh lima rupiah");
 assert.equal(terbilangRupiah(100),"Seratus rupiah");
 assert.equal(terbilangRupiah(125),"Seratus dua puluh lima rupiah");
});
test("terbilang rupiah handles thousands, millions, and billions",()=>{
 assert.equal(terbilangRupiah(1000),"Seribu rupiah");
 assert.equal(terbilangRupiah(2025),"Dua ribu dua puluh lima rupiah");
 assert.equal(terbilangRupiah(1_000_000),"Satu juta rupiah");
 assert.equal(terbilangRupiah(1_000_000_000),"Satu miliar rupiah");
 assert.equal(terbilangRupiah(5910250),"Lima juta sembilan ratus sepuluh ribu dua ratus lima puluh rupiah");
});
test("terbilang rupiah rounds decimals and safely handles negative or invalid values",()=>{
 assert.equal(terbilangRupiah(12.4),"Dua belas rupiah");
 assert.equal(terbilangRupiah(12.5),"Tiga belas rupiah");
 assert.equal(terbilangRupiah(-1250),"Minus seribu dua ratus lima puluh rupiah");
 assert.equal(terbilangRupiah(Number.NaN),"Nol rupiah");
});
