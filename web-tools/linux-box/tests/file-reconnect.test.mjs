import test from 'node:test';
import assert from 'node:assert/strict';
import {LabFiles} from '../lab-files.js';
import {encodeFrame,frameHeader,crc32,HEADER} from '../file-protocol.js';
const utf8=new TextEncoder(), json=o=>utf8.encode(JSON.stringify(o));
const token=(n)=>new Uint8Array(16).fill(n);
const ready=t=>encodeFrame(t,0,0x82,json({protocol:2,storage:'disk',limit:1024*1024,folderImport:true}));
const reply=(t,id,result={ok:true})=>encodeFrame(t,id,0x80,json(result));
function mock(){
 let listener;const output=[],states=[];
 const vm={add_listener:(name,fn)=>{listener=fn;},remove_listener:()=>{},bus:{send:(name,frame)=>output.push(frame)}};
 const f=new LabFiles(vm,()=>{},()=>states.push([f.waiting,f.recovering]));
 return {f,output,states,receive:bytes=>listener(bytes)};
}
const tick=ms=>new Promise(r=>setTimeout(r,ms));
test('CRC32 compatible with the standard vector',()=>assert.equal(crc32(utf8.encode('123456789')),0xcbf43926));
test('slow response unblocks the original request rather than dropping it',async()=>{
 const x=mock();x.receive(ready(token(1)));const pending=x.f.list();const h=frameHeader(x.output[0]);
 assert.equal(h.type,8);x.f.setWaiting(true);
 x.receive(reply(token(1),h.id,{ok:true,files:[]}));
 assert.deepEqual((await pending).files,[]);assert.equal(x.f.waiting,false);assert.equal(x.f.failed,false);x.f.dispose();
});
test('timeout recovery rejects stale replies and waits for reset ACK',async()=>{
 const x=mock(),t=token(1);x.receive(ready(t));const old=x.f.list();const h=frameHeader(x.output[0]);
 const rejected=assert.rejects(old,/reconnecting automatically/i);x.f.expire(x.f.pending);await rejected;
 assert.equal(x.f.recovering,true);await assert.rejects(x.f.list(),/reconnect/);await tick(1100);
 const reset=frameHeader(x.output[1]);assert.equal(reset.type,1);assert.notEqual(reset.id,h.id);
 x.receive(reply(t,h.id,{ok:true,files:[]}));assert.equal(x.f.pending.id,reset.id);
 x.receive(reply(t,reset.id));await tick(0);assert.equal(x.f.recovering,false);assert.equal(x.f.waiting,false);
 x.f.dispose();
});
test('new daemon READY discards interrupted response and old tokens',async()=>{
 const x=mock(),t=token(1),u=token(2);x.receive(ready(t));const old=x.f.list(),h=frameHeader(x.output[0]);const rejected=assert.rejects(old,/service restarted/i);
 const truncated=reply(t,h.id,{ok:true,files:[{name:'x'.repeat(500)}]});
 x.receive(truncated.subarray(0,HEADER+20));x.f.setWaiting(true);
 const boot=ready(u);x.receive(boot.subarray(0,15));x.receive(boot.subarray(15));await rejected;
 assert.deepEqual(x.f.token,u);assert.equal(x.f.waiting,false);
 const now=x.f.list();const h2=frameHeader(x.output[1]);
 x.receive(reply(t,h2.id,{ok:true,files:['stale']}));assert.equal(x.f.pending.id,h2.id);
 x.receive(reply(u,h2.id,{ok:true,files:['new']}));assert.deepEqual((await now).files,['new']);x.f.dispose();
});
test('a partially sent request must not be followed by reset until a fresh boundary',async()=>{
 const x=mock(),t=token(1);x.receive(ready(t));const old=x.f.list();const h=frameHeader(x.output[0]);
 x.f.pending.sent=false;x.f.pending.started=true;
 const rejected=assert.rejects(old,/reconnecting/i);x.f.expire(x.f.pending);await rejected;
 assert.equal(x.f.recoveryTimer,null);assert.equal(x.f.awaitBoundaryId,h.id);
 x.receive(reply(t,h.id,{ok:true,files:[]}));assert.ok(x.f.recoveryTimer);await tick(1100);
 const reset=frameHeader(x.output[1]);assert.equal(reset.type,1);x.receive(reply(t,reset.id));await tick(0);assert.equal(x.f.recovering,false);x.f.dispose();
});
test('legacy connections wait for a late reply instead of failing permanently',async()=>{
 const x=mock();const r=Uint8Array.of(0,0,0,0,0x82);x.receive(r);assert.equal(x.f.protocol,1);
 const pending=x.f.list();x.f.expire(x.f.pending);assert.equal(x.f.waiting,true);
 const payload=json({ok:true,files:[]});const frame=new Uint8Array(5+payload.length);new DataView(frame.buffer).setUint32(0,payload.length,true);frame[4]=0x80;frame.set(payload,5);
 x.receive(frame);await pending;assert.equal(x.f.waiting,false);assert.equal(x.f.failed,false);x.f.dispose();
});
test('known V2 overlay resynchronizes after junk or a truncated first READY',()=>{
 let listener,readyCount=0;const vm={add_listener:(_,fn)=>listener=fn,remove_listener(){},bus:{send(){}}};
 const f=new LabFiles(vm,()=>readyCount++,()=>{},{expectV2:true});
 const r=ready(token(9)), truncated=r.slice(0,HEADER+4);
 const combined=new Uint8Array(4+truncated.length+r.length);combined.set([0,5,9,10]);combined.set(truncated,4);combined.set(r,4+truncated.length);
 listener(combined.slice(0,36));listener(combined.slice(36));
 assert.equal(f.ready,true);assert.equal(f.protocol,2);assert.equal(readyCount,1);
 listener(r);assert.equal(readyCount,1);f.dispose();
});
test('repeated initial READY never discards a pending request',async()=>{
 const x=mock(),t=token(1);x.receive(ready(t));const pending=x.f.list(),h=frameHeader(x.output[0]);x.receive(ready(t));assert.equal(x.f.pending.id,h.id);
 x.receive(reply(t,h.id,{ok:true,files:[]}));await pending;x.f.dispose();
});
