import {GIB,MAX_DISK_BYTES} from './disk-capacity.js?v=55';
// v86's custom buffer contract. The emulator retains only its MBR cache;
// everything else crosses a bounded asynchronous worker request.
const MARKER='bitpirate-linuxlab-storage-prototype-used';
function makeWorker(){return new Worker(new URL('./opfs-disk-worker.js?v=65.6',import.meta.url),{type:'module'});}
class Requests {
  constructor(){
    this.worker=makeWorker();this.next=0;this.pending=new Map();this.closed=false;
    this.worker.onmessage=({data:m})=>{
      const req=this.pending.get(m.id);if(!req)return;
      this.pending.delete(m.id);clearTimeout(req.timer);
      if(m.ok)req.resolve(m.result);
      else{const error=Error(m.error);error.name=m.errorName||'Error';req.reject(error);}
    };
    this.worker.onerror=()=>this.dispose(Error('Virtual disk worker failed'));
    this.worker.onmessageerror=()=>this.dispose(Error('Virtual disk worker response invalid'));
  }
  ask(op,fields={},transfer=[]){
    if(this.closed)return Promise.reject(Error('Virtual disk is closed'));
    return new Promise((resolve,reject)=>{
      const id=++this.next;
      const timeout=op==='init'||op==='close'||op==='sweep'?180000:60000;
      const timer=setTimeout(()=>{this.dispose(Error('Virtual disk request timed out'));},timeout);
      this.pending.set(id,{resolve,reject,timer});
      try{this.worker.postMessage({id,op,...fields},transfer);}
      catch(error){clearTimeout(timer);this.pending.delete(id);reject(error);}
    });
  }
  dispose(error=Error('Virtual disk closed')){
    if(this.closed)return;this.closed=true;this.worker.terminate();
    for(const req of this.pending.values()){clearTimeout(req.timer);req.reject(error);}
    this.pending.clear();
  }
}
export async function sweepPrototypeDisks(){
  try{if(!localStorage.getItem(MARKER))return;}catch{return;}
  if(!navigator.storage?.getDirectory||!navigator.locks)return;
  const requests=new Requests();
  try{await requests.ask('sweep');}catch{}finally{requests.dispose();}
}
export async function estimateStorageDisk(reserve=0){
  if(!navigator.storage?.getDirectory||!navigator.locks)return {bytes:0,saved:false};
  const requests=new Requests();
  try{return await requests.ask('preview',{reserve});}finally{requests.dispose();}
}
export async function openPrototypeDisk(onFailure,onRecovery=()=>{}){
  const requests=new Requests();
  let info;
  try{
    // Mark before init: even a browser crash during initialization can leave
    // an orphan. Sweep only our own namespace, excluding active sessions.
    localStorage.setItem(MARKER,'1');
    info=await requests.ask('init',{name:'disk-'+crypto.randomUUID()});
    if(!Number.isSafeInteger(info?.bytes)||info.bytes<GIB||info.bytes>MAX_DISK_BYTES||info.bytes%GIB)throw Error('Invalid virtual disk capacity');
  }catch(e){requests.dispose();throw e;}
  let ending=false,mbr=null,pendingRetry=null,queue=Promise.resolve(),closePromise=null;
  // Preserve the VM and its existing files on a storage failure. Never
  // acknowledge a failed disk write. Pause new operations behind the error
  // until the user frees storage and requests a retry.
  function enqueue(operation,callback){
    queue=queue.then(async()=>{
      while(!ending){
        try{
          const result=await operation();
          if(!ending)callback(result);
          onRecovery();return;
        }catch(error){
          if(ending)return;
          if(requests.closed){onFailure(error,null);await new Promise(resolve=>{pendingRetry=resolve;});return;}
          await new Promise(resolve=>{
            pendingRetry=()=>{pendingRetry=null;resolve();};
            onFailure(error,pendingRetry);
          });
        }
      }
    });
  }
  return {
    byteLength:info.bytes,
    resumed:info.resumed===true,
    kept:info.kept===true,
    async setKept(value){
      if(ending)throw Error('Disk is closing');
      this.kept=await requests.ask('keep',{value});
      return this.kept;
    },
    async flush(){
      if(ending)throw Error('Disk is closing');
      // The emulator may acknowledge guest writes before the asynchronous
      // browser queue drains. Never mark an import saved ahead of that queue.
      await queue;
      if(ending)throw Error('Disk is closing');
      await requests.ask('flush');
    },
    load(){queueMicrotask(()=>this.onload?.({}));},
    get(offset,length,callback){
      enqueue(()=>requests.ask('read',{offset,length}),callback);
    },
    set(offset,data,callback){
      const original=Uint8Array.from(data);
      enqueue(()=>{
        const copy=original.slice();
        return requests.ask('write',{offset,bytes:copy},[copy.buffer]);
      },callback);
    },
    get_and_cache(offset,length,callback){
      this.get(offset,length,data=>{
        if(offset===0&&length===512)mbr=data.slice();
        callback(data);
      });
    },
    get_from_cache(offset,length){
      return offset===0&&length===512?mbr:undefined;
    },
    get_state(){throw Error('Disk snapshots are not supported in this prototype');},
    set_state(){throw Error('Disk snapshots are not supported in this prototype');},
    close(){
      if(closePromise)return closePromise;
      ending=true;pendingRetry?.();
      closePromise=requests.ask('close').finally(()=>requests.dispose());
      return closePromise;
    }
  };
}
