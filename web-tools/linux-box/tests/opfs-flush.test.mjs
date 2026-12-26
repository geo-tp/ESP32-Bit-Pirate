import test from 'node:test';
import assert from 'node:assert/strict';
import {openPrototypeDisk} from '../opfs-disk.js';

test('disk flush waits behind a failed write until retry succeeds',async()=>{
 const ops=[];let writeAttempts=0,retry,failed=false;
 class Worker{
  postMessage(m){ops.push(m.op);queueMicrotask(()=>{
   if(m.op==='write'&&++writeAttempts===1)this.onmessage({data:{id:m.id,ok:false,error:'quota',errorName:'QuotaExceededError'}});
   else this.onmessage({data:{id:m.id,ok:true,result:m.op==='init'?{bytes:1024**3}:null}});
  });}
  terminate(){}
 }
 const previous={Worker:globalThis.Worker,localStorage:globalThis.localStorage};
 globalThis.Worker=Worker;globalThis.localStorage={setItem(){}};
 try{
  const disk=await openPrototypeDisk((err,fn)=>{failed=true;retry=fn;});
  let acknowledged=false,flushed=false;
  disk.set(0,Uint8Array.of(1,2),()=>{acknowledged=true;});
  const pending=disk.flush().then(()=>{flushed=true;});
  while(!failed)await new Promise(r=>setTimeout(r,0));
  assert.deepEqual(ops,['init','write']);assert.equal(acknowledged,false);assert.equal(flushed,false);
  retry();await pending;
  assert.deepEqual(ops,['init','write','write','flush']);assert.equal(acknowledged,true);assert.equal(flushed,true);
  await disk.close();
 }finally{globalThis.Worker=previous.Worker;globalThis.localStorage=previous.localStorage;}
});

test('all concurrent close calls wait for the same worker acknowledgement',async()=>{
 let replyClose,closeCount=0,terminated=false;
 class Worker{
  postMessage(m){
   if(m.op==='close'){closeCount++;replyClose=()=>this.onmessage({data:{id:m.id,ok:true}});}
   else queueMicrotask(()=>this.onmessage({data:{id:m.id,ok:true,result:{bytes:1024**3}}}));
  }
  terminate(){terminated=true;}
 }
 const previous={Worker:globalThis.Worker,localStorage:globalThis.localStorage};
 globalThis.Worker=Worker;globalThis.localStorage={setItem(){}};
 try{
  const disk=await openPrototypeDisk(()=>{});
  const first=disk.close(),second=disk.close();
  assert.equal(first,second);assert.equal(closeCount,1);assert.equal(terminated,false);
  let done=false;second.then(()=>{done=true;});
  await Promise.resolve();assert.equal(done,false);
  replyClose();await first;await second;
  assert.equal(terminated,true);assert.equal(done,true);
 }finally{globalThis.Worker=previous.Worker;globalThis.localStorage=previous.localStorage;}
});
