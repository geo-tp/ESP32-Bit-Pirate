import test from 'node:test';
import assert from 'node:assert/strict';
import {linuxBootOptions} from '../boot-image.js';
import {createHash} from 'node:crypto';

const PART=16*1024*1024;
const iso='TinyCorePure64-17.1-bitpirate-v63.iso';
const root='https://lab.invalid/';
const data=[new Uint8Array(PART).fill(37),Uint8Array.from({length:97},(_,i)=>i)];
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const parts=data.map((bytes,i)=>({file:iso+'.part-'+String(i).padStart(4,'0')+'.'+hash(bytes)+'.bin',size:bytes.length,sha256:hash(bytes)}));
const full=Buffer.concat(data);
const manifest={version:1,image:iso,size:full.length,sha256:hash(full),parts};

function fixture(t,handler){
 const originalFetch=globalThis.fetch,originalLocation=globalThis.location,originalCaches=globalThis.caches;
 globalThis.location=new URL(root);globalThis.caches=undefined;
 let active=0,maximum=0,startedResolve;const calls=[0,0];
 const bothStarted=new Promise(resolve=>{startedResolve=resolve;});
 globalThis.fetch=async (url,{signal}={})=>{
  const name=new URL(url,root).pathname.slice(1);
  if(name===iso+'.manifest.json')return new Response(JSON.stringify(manifest),{status:200});
  const index=parts.findIndex(p=>name===p.file);assert.ok(index>=0,name);
  calls[index]++;active++;maximum=Math.max(maximum,active);if(active===2)startedResolve();
  try{
   await new Promise((resolve,reject)=>{
    if(signal?.aborted){reject(signal.reason);return;}
    const timer=setTimeout(()=>{signal?.removeEventListener('abort',abort);resolve();},index===0?25:5);
    function abort(){clearTimeout(timer);reject(signal.reason);}
    signal?.addEventListener('abort',abort,{once:true});
   });
   return handler?.(index,calls[index],signal)??new Response(data[index],{status:200});
  }finally{active--;}
 };
 t.after(()=>{globalThis.fetch=originalFetch;globalThis.location=originalLocation;globalThis.caches=originalCaches;});
 return {calls,bothStarted,active:()=>active,maximum:()=>maximum};
}

test('two out-of-order parts reconstruct the exact image with monotonic progress',async t=>{
 const f=fixture(t),progress=[];
 const result=await linuxBootOptions(iso,{desktop:true,onProgress:v=>progress.push(v)});
 assert.equal(hash(new Uint8Array(result.cdrom.buffer)),manifest.sha256);
 assert.equal(f.maximum(),2);assert.deepEqual(f.calls,[1,1]);
 assert.ok(progress.every((p,i)=>i===0||p.loaded>=progress[i-1].loaded));
 assert.deepEqual(progress.at(-1),{loaded:full.length,total:full.length,done:true,source:'http'});
});

test('serial fallback keeps one reader and returns identical bytes',async t=>{
 const f=fixture(t);
 const result=await linuxBootOptions(iso,{desktop:true,parallelism:1});
 assert.equal(hash(new Uint8Array(result.cdrom.buffer)),manifest.sha256);
 assert.equal(f.maximum(),1);
});

test('a corrupt part is retried and cannot contaminate the final buffer',async t=>{
 const f=fixture(t,(index,count)=>index===1&&count===1?new Response(new Uint8Array(data[1].length)):undefined);
 const result=await linuxBootOptions(iso,{desktop:true});
 assert.deepEqual(f.calls,[1,2]);assert.equal(hash(new Uint8Array(result.cdrom.buffer)),manifest.sha256);
});

test('terminal part failure stops the sibling and reports the failed index',async t=>{
 const f=fixture(t,index=>index===1?new Response('unavailable',{status:503}):undefined);
 await assert.rejects(linuxBootOptions(iso,{desktop:true}),/part 2\/2: HTTP 503/);
 assert.equal(f.active(),0);assert.equal(f.calls[1],2);
});

test('cancellation stops both active readers and never reports completion',async t=>{
 const f=fixture(t),c=new AbortController(),progress=[];
 const pending=linuxBootOptions(iso,{desktop:true,signal:c.signal,onProgress:v=>progress.push(v)});
 await f.bothStarted;c.abort(new Error('user cancelled'));
 await assert.rejects(pending,/user cancelled/);
 assert.equal(f.active(),0);assert.equal(f.maximum(),2);assert.ok(progress.every(p=>!p.done));
});
