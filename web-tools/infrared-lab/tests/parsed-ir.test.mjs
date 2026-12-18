import {test} from 'node:test';
import assert from 'node:assert/strict';
import {encodeParsedIr,irReplayIssue} from '../src/ParsedIr.js';
import {serializeIrFile,parseIrFile} from '../src/IrFiles.js';
const field=n=>Array.from({length:4},(_,i)=>(Math.floor(n/256**i)%256).toString(16).padStart(2,'0')).join(' ');
const parsed=(protocol,a,c)=>({type:'parsed',name:protocol,protocol,address:field(a),command:field(c)});
const wireBits=(r,threshold)=>r.durations.slice(2,-1).filter((_,i)=>i%2).map(n=>Number(n>threshold));
const value=bits=>bits.reduce((n,b,i)=>n+b*2**i,0);
const unpack=(r,unit)=>r.durations.flatMap((n,i)=>Array(Math.round(n/unit)).fill(i%2===0?1:0));
const decodeManchester=(halves,markFirst)=>Array.from({length:halves.length/2},(_,i)=>{const a=halves[2*i],b=halves[2*i+1];assert.notEqual(a,b);return Number(a===Number(markFirst));});
const num=bits=>bits.reduce((n,b)=>n*2+b,0);
for(const proto of ['RC5','RC5X'])test(`${proto} Manchester phase, address, command, toggle`,()=>{
 for(const toggle of [0,1]){
  const r=encodeParsedIr(parsed(proto,0x12,proto==='RC5X'?0x74:0x34),{toggle});assert.equal(r.frequency,36000);
  const halves=[0,...unpack(r,888)];if(halves.length===27)halves.push(0);assert.equal(halves.length,28);
  const b=decodeManchester(halves,false);assert.deepEqual(b.slice(0,3),[1,proto==='RC5'?1:0,toggle]);assert.equal(num(b.slice(3,8)),0x12);assert.equal(num(b.slice(8)),0x34);
 }
 assert.equal(encodeParsedIr(parsed(proto,32,1)),null);
});
test('RC6 mode 0, leader, double-width toggle and MSB fields',()=>{
 for(const toggle of [0,1]){
  const r=encodeParsedIr(parsed('RC6',0xa5,0x34),{toggle});assert.equal(r.frequency,36000);assert.deepEqual(r.durations.slice(0,2),[2666,889]);
  const halves=unpack({durations:r.durations.slice(2)},444);if(halves.length===43)halves.push(0);assert.equal(halves.length,44);
  assert.deepEqual(halves.slice(8,12),toggle?[1,1,0,0]:[0,0,1,1]);const b=decodeManchester([...halves.slice(0,8),...halves.slice(12)],true);assert.deepEqual(b.slice(0,4),[1,0,0,0]);assert.equal(num(b.slice(4,12)),0xa5);assert.equal(num(b.slice(12)),0x34);
 }
});
test('Kaseikyo vendor parity and six-byte checksum',()=>{const r=encodeParsedIr(parsed('Kaseikyo',0x20200ab,0x2cd));assert.deepEqual(r.durations.slice(0,2),[3456,1728]);assert.equal(r.frequency,38000);const b=wireBits(r,800);assert.equal(b.length,48);assert.deepEqual(Array.from({length:6},(_,i)=>value(b.slice(i*8,i*8+8))),[0x00,0x02,0xa2,0xdb,0xac,0xa2^0xdb^0xac]);assert.equal(encodeParsedIr(parsed('Kaseikyo',0,1024)),null);});
test('RCA 24 bits with inverted fields',()=>{const r=encodeParsedIr(parsed('RCA',5,0x6a));assert.deepEqual(r.durations.slice(0,2),[4000,4000]);const b=wireBits(r,1500);assert.deepEqual([value(b.slice(0,4)),value(b.slice(4,12)),value(b.slice(12,16)),value(b.slice(16))],[5,0x6a,10,0x95]);assert.equal(encodeParsedIr(parsed('RCA',16,0)),null);});
test('All 13 documented parsed formats are replayable, unknown and oversized RAW explain why',()=>{const entries=['NEC','NECext','NEC42','NEC42ext','Samsung32','RC5','RC5X','RC6','SIRC','SIRC15','SIRC20','Kaseikyo','RCA'].map(p=>parsed(p,1,2));const text=serializeIrFile(entries);assert.deepEqual(parseIrFile(text),entries);for(const e of entries)assert.equal(irReplayIssue(e),'');assert.match(irReplayIssue(parsed('Unknown',1,2)),/Unsupported/);const raw={type:'raw',durations:Array(513).fill(500),frequency:38000};assert.match(irReplayIssue(raw),/513\/512/);assert.match(irReplayIssue({...raw,durations:[0]}),/Invalid RAW/);assert.match(irReplayIssue({...raw,durations:[100],frequency:123}),/Invalid carrier/);});
test('NEC and Samsung wire order, inverse fields and extended values',()=>{for(const protocol of ['NEC','Samsung32']){const r=encodeParsedIr(parsed(protocol,0x12,0x34));const bits=wireBits(r,1000);assert.deepEqual([0,8,16,24].map(i=>value(bits.slice(i,i+8))),[0x12,protocol==='NEC'?0xed:0x12,0x34,0xcb]);}const r=encodeParsedIr(parsed('NECext',0x87ee,0xa05d));const bits=wireBits(r,1000);assert.deepEqual([0,8,16,24].map(i=>value(bits.slice(i,i+8))),[0xee,0x87,0x5d,0xa0]);});
test('SIRC repeats at 45ms frame interval and RAW TX duration is bounded',()=>{for(const [protocol,width] of [['SIRC',12],['SIRC15',15],['SIRC20',20]]){const r=encodeParsedIr(parsed(protocol,1,0x15));const n=2+2*width-1;assert.equal(r.frequency,40000);assert.equal(r.durations.length,3*n+2);assert.equal(r.durations.slice(0,n+1).reduce((a,b)=>a+b,0),45000);}assert.match(irReplayIssue({type:'raw',durations:Array(6).fill(1000000),frequency:38000}),/5 seconds/);});
