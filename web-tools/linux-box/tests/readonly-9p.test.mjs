import test from 'node:test';
import assert from 'node:assert/strict';
import {Readonly9p} from '../readonly-9p.js';
const u8=n=>Buffer.from([n]),u16=n=>{const b=Buffer.alloc(2);b.writeUInt16LE(n);return b;},u32=n=>{const b=Buffer.alloc(4);b.writeUInt32LE(n);return b;},u64=n=>{const b=Buffer.alloc(8);b.writeBigUInt64LE(BigInt(n));return b;},str=s=>Buffer.concat([u16(Buffer.byteLength(s)),Buffer.from(s)]);
function peer(server){let tag=0;return async(type,...args)=>{const body=Buffer.concat(args),id=++tag,req=Buffer.concat([u32(7+body.length),u8(type),u16(id),body]);let reply,count=0;await server.handle9p(req,b=>{reply=Buffer.from(b);count++;});assert.equal(count,1);assert.equal(reply.readUInt32LE(0),reply.length);assert.equal(reply.readUInt16LE(5),id);return {type:reply[4],body:reply.subarray(7)};};}
async function attach(send){assert.equal((await send(100,u32(65536),str('9P2000.L'))).type,101);assert.equal((await send(104,u32(1),u32(0xffffffff),str('tc'),str(''),u32(1001))).type,105);}
test('large browser file is attached by reference; reads use bounded 64-bit slices',async()=>{
 const server=new Readonly9p(),seen=[];
 const big=5*1024**3+128;
 server.addFiles([{name:'large.bin',size:big,lastModified:0,slice(start,end){seen.push([start,end]);return {arrayBuffer:async()=>new Uint8Array(end-start).fill(0x5a).buffer}}}]);
 assert.equal(seen.length,0);const send=peer(server);await attach(send);
 assert.equal((await send(110,u32(1),u32(2),u16(1),str('large.bin'))).type,111);
 const attr=await send(24,u32(2),u64(0x3fff));assert.equal(attr.type,25);assert.equal(attr.body.readBigUInt64LE(49),BigInt(big));
 assert.equal((await send(12,u32(2),u32(0))).type,13);
 const start=4*1024**3+15,reply=await send(116,u32(2),u64(start),u32(1024*1024));
 assert.equal(reply.type,117);assert.equal(reply.body.readUInt32LE(0),65525);assert.deepEqual(seen,[[start,start+65525]]);
 assert.equal((await send(116,u32(2),u64(big),u32(32))).body.readUInt32LE(0),0);
 assert.equal((await send(120,u32(2))).type,121);assert.equal(server.fids.has(2),false);
});
test('read-only operations, unknown files, and invalid path names are rejected',async()=>{
 const server=new Readonly9p();const f={name:'a.txt',size:1,slice(){return {arrayBuffer:async()=>new Uint8Array([1]).buffer}}};server.addFiles([f]);assert.throws(()=>server.addFiles([f]),/already/);assert.throws(()=>server.addFiles([{...f,name:'../secret'}]),/Unsupported/);
 const send=peer(server);await attach(send);let r=await send(110,u32(1),u32(2),u16(1),str('unknown'));assert.equal(r.type,7);assert.equal(r.body.readUInt32LE(),2);
 assert.equal((await send(110,u32(1),u32(2),u16(1),str('a.txt'))).type,111);
 for(const flags of [1,2,64,512,1024]){r=await send(12,u32(2),u32(flags));assert.equal(r.type,7);assert.equal(r.body.readUInt32LE(),30);}
 r=await send(118,u32(2),u64(0),u32(1),u8(9));assert.equal(r.type,7);assert.equal(r.body.readUInt32LE(),30);
 assert.equal((await send(24,u32(99),u64(0x7ff))).body.readUInt32LE(),9);
});
test('dynamic files appear in readdir with stable offset cookies',async()=>{
 const server=new Readonly9p(),send=peer(server);await attach(send);assert.equal((await send(12,u32(1),u32(0))).type,13);
 server.addFiles([{name:'file.txt',size:0,slice(){throw Error('not read')}}]);
 let r=await send(40,u32(1),u64(0),u32(65536));assert.equal(r.type,41);assert.ok(r.body.includes(Buffer.from('file.txt')));
 r=await send(40,u32(1),u64(3),u32(1024));assert.equal(r.body.readUInt32LE(),0);
});
test('private stage is not listed and releases the browser File reference',async()=>{
 const server=new Readonly9p();const f={name:'original.bin',size:64,slice(){return {arrayBuffer:async()=>new Uint8Array(64).buffer}}};const name=server.stageFile(f);assert.equal(name.length,44);
 const send=peer(server);await attach(send);assert.equal((await send(110,u32(1),u32(2),u16(1),str(name))).type,111);
 assert.equal((await send(12,u32(1),u32(0))).type,13);
 const list=await send(40,u32(1),u64(0),u32(65536));assert.ok(!list.body.includes(Buffer.from(name)));
 server.releaseStage(name);assert.equal(server.files.size,0);assert.equal(server.fids.has(2),false);
 assert.equal((await send(120,u32(2))).type,121);
});
