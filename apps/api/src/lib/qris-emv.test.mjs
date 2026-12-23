import test from "node:test";
import assert from "node:assert/strict";
import { parseQris, buildDynamicQris } from "./qris-emv.mjs";
function crc16(input) { let crc=0xffff; for(const ch of input){crc^=ch.charCodeAt(0)<<8;for(let i=0;i<8;i++)crc=(crc&0x8000)?((crc<<1)^0x1021)&0xffff:(crc<<1)&0xffff;}return crc.toString(16).toUpperCase().padStart(4,"0");}
function payload(tags){const body=tags.map(([id,value])=>id+String(value.length).padStart(2,"0")+value).join("")+"6304";return body+crc16(body);}
const valid=payload([["00","01"],["01","11"],["59","TOKO UJI"],["60","SURABAYA"]]);
test("valid EMVCo TLV parses merchant metadata and CRC",()=>{const p=parseQris(valid);assert.equal(p.valid,true);assert.equal(p.merchantName,"TOKO UJI");assert.equal(p.merchantCity,"SURABAYA");});
test("invalid CRC is rejected",()=>{const bad=valid.slice(0,-4)+"0000";assert.equal(parseQris(bad).valid,false);});
test("corrupt TLV length is rejected",()=>{const bad="000201"+"5909TOKO"+"6304FFFF";assert.equal(parseQris(bad).valid,false);});
test("static payload converts to dynamic and has a valid recalculated CRC",()=>{const dynamic=buildDynamicQris(valid,12500);const parsed=parseQris(dynamic);assert.equal(parsed.valid,true);assert.equal(parsed.tags.find(t=>t.id==="01")?.value,"12");assert.equal(parsed.tags.find(t=>t.id==="54")?.value,"12500");});
test("existing amount tag is replaced rather than duplicated",()=>{const old=payload([["00","01"],["01","11"],["54","500"],["59","TOKO UJI"],["60","SURABAYA"]]);const dynamic=buildDynamicQris(old,10000);assert.equal(parseQris(dynamic).tags.filter(t=>t.id==="54").length,1);assert.equal(parseQris(dynamic).tags.find(t=>t.id==="54")?.value,"10000");});
test("invalid amounts are rejected",()=>{for(const amount of [0,-1,1.5,NaN,Infinity,Number.MAX_SAFE_INTEGER+1])assert.throws(()=>buildDynamicQris(valid,amount));});
