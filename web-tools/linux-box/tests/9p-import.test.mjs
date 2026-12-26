import test from 'node:test';
import assert from 'node:assert/strict';
import {LabFiles,TransferCancelledError} from '../lab-files.js';
import {Readonly9p} from '../readonly-9p.js';
import {crc32} from '../file-protocol.js';
function setup({available=true,failAt=0,replayAt=0}={}){
 const f=new LabFiles({add_listener(){},remove_listener(){}},()=>{});
 f.ready=true;f.storage='disk';f.fastImportSupported=true;f.fastProbeSupported=true;f.fastImportVerified=true;f.direct9p=new Readonly9p();f.limit=32*1024*1024;
 const requests=[];let offset=0,steps=0,stagedDuringAbort=false;
 f.request=async(type,data)=>{
  requests.push(type);
  if(type===24){const bytes=new Uint8Array(await f.direct9p.files.get(data.source).file.slice().arrayBuffer());return {available:true,crc:crc32(bytes)};}
  if(type===22){assert.ok(f.direct9p.files.has(data.source));return {ok:true,available};}
  if(type===23){if(++steps===failAt)throw Error('copy failed');if(steps===replayAt)return {ok:true,available:false};offset+=Math.min(4*1024*1024,file.size-offset);return {ok:true,offset};}
  if(type===7){stagedDuringAbort=f.direct9p.files.size>0;}
  return {ok:true};
 };
 const file={name:'test.bin',size:5*1024*1024,slice(start,end){return {arrayBuffer:async()=>new ArrayBuffer(end-start)}}};
 return {f,requests,file,stagedDuringAbort:()=>stagedDuringAbort};
}
test('9P import uses the existing begin and commit transaction',async()=>{
 const x=setup(),progress=[];
 await x.f.upload(x.file,n=>progress.push(n));
 assert.deepEqual(x.requests,[2,22,23,23,4]);assert.deepEqual(progress,[4*1024*1024,5*1024*1024]);assert.equal(x.f.lastImportTransport,'9p');assert.equal(x.f.direct9p.files.size,0);x.f.dispose();
});
test('unavailable mount uses legacy transfer on the same empty temp file',async()=>{
 const x=setup({available:false});await x.f.upload(x.file);assert.deepEqual(x.requests.slice(0,2),[2,22]);assert.ok(x.requests.includes(3));assert.equal(x.requests.at(-1),4);assert.equal(x.f.lastImportTransport,'console');assert.equal(x.f.direct9p.files.size,0);x.f.dispose();
});
test('cancel aborts before releasing the staged File and never commits',async()=>{
 const x=setup(),c=new AbortController();await assert.rejects(x.f.upload(x.file,()=>c.abort(),'',c.signal),TransferCancelledError);
 assert.deepEqual(x.requests,[2,22,23,7]);assert.equal(x.stagedDuringAbort(),true);assert.equal(x.f.direct9p.files.size,0);x.f.dispose();
});
test('ambiguous interrupted copy is not replayed',async()=>{
 const x=setup({failAt:2});await assert.rejects(x.f.upload(x.file),/copy failed/);
 assert.deepEqual(x.requests,[2,22,23,23,7]);assert.equal(x.f.direct9p.files.size,0);x.f.dispose();
});

test('runtime probe checks actual data before first selected import',async()=>{
 const x=setup();x.f.fastImportVerified=false;await x.f.upload(x.file);
 assert.equal(x.requests[0],24);assert.equal(x.f.fastImportVerified,true);assert.equal(x.f.lastImportTransport,'9p');assert.equal(x.f.direct9p.files.size,0);x.f.dispose();
});
test('confirmed guest cleanup permits safe fallback from byte zero',async()=>{
 const x=setup({replayAt:2});await x.f.upload(x.file);
 assert.deepEqual(x.requests.slice(0,5),[2,22,23,23,2]);assert.equal(x.requests.at(-1),4);assert.ok(x.requests.includes(3));assert.equal(x.f.lastImportTransport,'console');assert.equal(x.f.fastImportDisabled,true);assert.equal(x.f.direct9p.files.size,0);x.f.dispose();
});

test('RAM fallback retains the legacy transport',async()=>{
 const x=setup();x.f.storage='ram';await x.f.upload(x.file);
 assert.ok(!x.requests.includes(22));assert.ok(x.requests.includes(3));assert.equal(x.f.lastImportTransport,'console');x.f.dispose();
});

test('import reports completion only after browser disk flush',async()=>{
 const x=setup();let release,entered=false,completed=false;
 x.f.flushImport=()=>{entered=true;return new Promise(resolve=>{release=resolve;});};
 const task=x.f.upload(x.file).then(()=>{completed=true});
 while(!entered)await new Promise(r=>setTimeout(r,0));
 assert.equal(x.requests.at(-1),4);assert.equal(completed,false);assert.equal(x.f.busy,true);
 release();await task;assert.equal(completed,true);x.f.dispose();
});
