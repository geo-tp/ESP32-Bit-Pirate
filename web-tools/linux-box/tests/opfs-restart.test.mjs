import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {GIB,MAX_DISK_BYTES,chooseDiskSize} from '../disk-capacity.js';

const source=readFileSync(new URL('../opfs-disk-worker.js',import.meta.url),'utf8').replace(/^import .*;$/m,'');
const rootName='bitpirate-linuxlab-storage-v2',id='disk-00000000-0000-4000-8000-000000000001';
const missing=()=>Object.assign(Error('Missing'),{name:'NotFoundError'});
// Shared in-memory OPFS + queued Web Locks model. Execute the actual worker
// code with intentionally delayed lock release, rather than mocking the worker.
function fixture(){
 const slots=new Map();
 const locks={request(name,options,callback){
  if(typeof options==='function'){callback=options;options={};}
  let slot=slots.get(name);if(!slot){slot={active:false,waiting:[]};slots.set(name,slot);}
  if(options.ifAvailable&&(slot.active||slot.waiting.length))return Promise.resolve().then(()=>callback(null));
  return new Promise((resolve,reject)=>{
   const signal=options.signal;if(signal?.aborted){reject(signal.reason);return;}
   const req={run(){signal?.removeEventListener('abort',cancel);slot.active=true;
     Promise.resolve().then(()=>callback({name})).then(resolve,reject).finally(()=>{slot.active=false;next();});}};
   function cancel(){const n=slot.waiting.indexOf(req);if(n>=0){slot.waiting.splice(n,1);reject(signal.reason);}}
   function next(){if(!slot.active&&slot.waiting.length)slot.waiting.shift().run();}
   signal?.addEventListener('abort',cancel,{once:true});slot.waiting.push(req);next();
  });
 }};
 class DiskFile{
  kind='file';bytes=new Uint8Array();
  async getFile(){const bytes=this.bytes;return {size:bytes.length,text:async()=>new TextDecoder().decode(bytes)};}
  async createSyncAccessHandle(){const f=this;return {
   write(data,{at}){if(at+data.length>f.bytes.length){const grown=new Uint8Array(at+data.length);grown.set(f.bytes);f.bytes=grown;}f.bytes.set(data,at);return data.length;},
   read(data,{at}){const part=f.bytes.subarray(at,at+data.length);data.set(part);return part.length;},
   flush(){},close(){}
  };}
 }
 class Directory{
  kind='directory';children=new Map();
  async getDirectoryHandle(n,{create=false}={}){if(!this.children.has(n)&&create)this.children.set(n,new Directory());if(!this.children.has(n))throw missing();return this.children.get(n);}
  async getFileHandle(n,{create=false}={}){if(!this.children.has(n)&&create)this.children.set(n,new DiskFile());if(!this.children.has(n))throw missing();return this.children.get(n);}
  async *entries(){yield* this.children;}
  async removeEntry(n){if(!this.children.delete(n))throw missing();}
 }
 const parent=new Directory(),navigator={locks,storage:{getDirectory:async()=>parent,estimate:async()=>({usage:0,quota:16*GIB})}};
 function worker(code=source){
  let seq=0;const requests=new Map();
  const self={postMessage(m){const r=requests.get(m.id);requests.delete(m.id);m.ok?r.resolve(m.result):r.reject(Object.assign(Error(m.error),{name:m.errorName}));}};
  runInNewContext(code,{self,navigator,GIB,MAX_DISK_BYTES,chooseDiskSize,AbortController,Uint8Array,TextEncoder,TextDecoder,setTimeout,clearTimeout,setInterval,clearInterval});
  return (op,fields={})=>new Promise((resolve,reject)=>{const id=++seq;requests.set(id,{resolve,reject});self.onmessage({data:{id,op,...fields}});});
 }
 return {locks,worker};
}
test('saved disk waits for transient lock release but refuses a genuinely active session',async()=>{
 const {locks,worker}=fixture();
 const first=worker();await first('init',{name:id});
 const bytes=Uint8Array.of(42,43,44);await first('write',{offset:0,bytes});await first('keep',{value:true});
 await first('close');
 let release,ready;
 const acquired=new Promise(r=>ready=r);
 const delay=new Promise(r=>release=r);
 const held=locks.request(rootName+':'+id,async()=>{ready();await delay;});
 await acquired;
 const next=worker();let reopened=false;
 const opening=next('init',{name:id}).then(info=>{reopened=true;return info;});
 await new Promise(r=>setTimeout(r,50));assert.equal(reopened,false);
 release();await held;
 const info=await opening;assert.equal(info.resumed,true);assert.deepEqual(await next('read',{offset:0,length:3}),bytes);
 const blocked=worker();await assert.rejects(blocked('init',{name:id}),{name:'SavedDiskInUse'});
 await next('close');
 for(let i=0;i<5;i++){
  const restart=worker();assert.equal((await restart('init',{name:id})).resumed,true);
  assert.deepEqual(await restart('read',{offset:0,length:3}),bytes);await restart('close');
 }
});
