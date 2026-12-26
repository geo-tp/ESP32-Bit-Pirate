// Experimental ephemeral sparse disk. Every byte of backing storage is in
// OPFS, not a JS block cache. Only four file handles remain open.
import {GIB,MAX_DISK_BYTES,chooseDiskSize} from './disk-capacity.js?v=55';
// Keep V54 disks in a separate namespace: older V53 tabs sweep V1
// without recognizing saved volumes and must never see a retained disk.
const ROOT = 'bitpirate-linuxlab-storage-v2';
const LEGACY_ROOT = 'bitpirate-linuxlab-prototype-v1';
const CHUNK = 8 * 1024 * 1024;
const MAX_REQUEST = 16 * 1024 * 1024;
let diskBytes=0,kept=false,flushTimer=null;
const SESSION = /^disk-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const lockName = name => ROOT + ':' + name;
let root, directory, name, releaseLock, heldLock, opened = new Map(), allocated = new Set(), dirty = new Set();

async function hasKeep(handle){
  try{await handle.getFileHandle('keep');return true;}
  catch(e){if(e.name==='NotFoundError')return false;throw e;}
}
async function sweepRoot(parent,namespace,keepAware){
  let folder;
  try{folder=await parent.getDirectoryHandle(namespace);}
  catch(e){if(e.name==='NotFoundError')return;throw e;}
  for await (const [entry, handle] of folder.entries()) {
    if(handle.kind!=='directory'||!SESSION.test(entry))continue;
    // Saved volumes never need sweeping. Avoid briefly locking one while
    // another worker is reopening it; recheck after acquiring for temporary disks.
    if(keepAware){try{if(await hasKeep(handle))continue;}catch{continue;}}
    await navigator.locks.request(namespace+':'+entry,{ifAvailable:true},async lock=>{
      if(!lock)return;
      // If marker access fails, preserve data rather than guessing.
      if(keepAware){try{if(await hasKeep(handle))return;}catch{return;}}
      await folder.removeEntry(entry,{recursive:true}).catch(e=>{if(e.name!=='NotFoundError')throw e;});
    });
  }
}
async function sweep(){
  const parent=await navigator.storage.getDirectory();
  await sweepRoot(parent,LEGACY_ROOT,false);
  await sweepRoot(parent,ROOT,true);
  root=await parent.getDirectoryHandle(ROOT,{create:true});
}
async function savedDisks(folder=root){
  const result=[];
  if(!folder)return result;
  for await(const [entry,handle] of folder.entries()){
    if(handle.kind==='directory'&&SESSION.test(entry)&&await hasKeep(handle))result.push([entry,handle]);
  }
  return result;
}
async function capacityOf(handle){
  const file=await (await handle.getFileHandle('capacity')).getFile();
  if(file.size>32)throw Error('Invalid virtual disk capacity metadata');
  const n=Number(await file.text());
  if(!Number.isSafeInteger(n)||n<GIB||n>MAX_DISK_BYTES||n%GIB)throw Error('Invalid virtual disk capacity metadata');
  return n;
}
async function acquireSession(id){
  name=id;
  let acquire,rejectAcquire;
  const acquired=new Promise((resolve,reject)=>{acquire=resolve;rejectAcquire=reject;});
  // A just-closed worker or concurrent directory sweep may still be releasing
  // its lock. Queue briefly instead of rejecting an otherwise valid reboot.
  // Never steal a lock from a genuinely active tab or open the disk twice.
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),3000);
  heldLock=navigator.locks.request(lockName(id),{signal:controller.signal},async lock=>{
    clearTimeout(timer);
    await new Promise(resolve=>{releaseLock=resolve;acquire();});
  }).catch(error=>{
    clearTimeout(timer);
    if(controller.signal.aborted){
      const e=Error('Saved files are open in another Linux Box tab. Close that session first, or use RAM mode.');
      e.name='SavedDiskInUse';rejectAcquire(e);
    }else rejectAcquire(error);
  });
  await acquired;
}
function flushDirty(){
  for(const index of [...dirty]){
    opened.get(index)?.flush();
    dirty.delete(index);
  }
}
function updateFlushTimer(){
  clearInterval(flushTimer);flushTimer=null;
  if(kept)flushTimer=setInterval(()=>{
    // Serialize flushes with all filesystem operations. Retain the dirty
    // set on a failed flush so a later write or explicit sync can retry.
    queue=queue.then(()=>{try{flushDirty();}catch{};});
  },2000);
}
// Read-only estimate using the same quota policy as allocation.
async function planDiskBytes(folder,extra=0){
  const {usage,quota}=await navigator.storage.estimate();
  if(!Number.isFinite(quota)||!Number.isFinite(usage))throw Error('Browser storage quota unavailable');
  let reserved=0;
  if(folder)for await(const [entry,handle] of folder.entries()){
    if(handle.kind!=='directory'||!SESSION.test(entry))continue;
    try{reserved+=await capacityOf(handle);}catch{reserved+=4*GIB;}
  }
  return chooseDiskSize(quota,usage+extra,reserved);
}
async function previewDisk(extra){
  if(!navigator.storage?.getDirectory||!navigator.locks)return {bytes:0,saved:false};
  const parent=await navigator.storage.getDirectory();
  let folder;
  try{folder=await parent.getDirectoryHandle(ROOT);}
  catch(e){if(e.name!=='NotFoundError')throw e;}
  const saved=await savedDisks(folder);
  if(saved.length>1)throw Error('Multiple saved disks detected');
  if(saved.length)return {bytes:await capacityOf(saved[0][1]),saved:true};
  const reserve=Number.isSafeInteger(extra)&&extra>=0&&extra<=512*1024**2?extra:0;
  return {bytes:await planDiskBytes(folder,reserve),saved:false};
}
async function initialize(id){
  if(!SESSION.test(id)||directory)throw Error('Invalid disk session');
  if(!navigator.storage?.getDirectory||!navigator.locks)throw Error('OPFS and Web Locks are required for disk storage');
  await sweep();
  return navigator.locks.request(ROOT+':allocate',async()=>{
    const saved=await savedDisks();
    if(saved.length>1){const e=Error('Multiple saved disks detected. Existing data was preserved.');e.name='SavedDiskInvalid';throw e;}
    if(saved.length){
      const [savedName,savedDir]=saved[0];
      await acquireSession(savedName);
      try{
        diskBytes=await capacityOf(savedDir);
        // A retained disk must already have an actual filesystem header.
        for await(const [entry,handle] of savedDir.entries()){
          const match=/^block-(0|[1-9][0-9]*)$/.exec(entry);
          if(!match)continue;
          const index=Number(match[1]);
          if(handle.kind!=='file'||!Number.isSafeInteger(index)||index>=diskBytes/CHUNK)
            throw Error('Invalid saved disk block');
          allocated.add(index);
        }
        if(!allocated.has(0))throw Error('Saved filesystem is missing its first block');
        directory=savedDir;kept=true;updateFlushTimer();
        return {bytes:diskBytes,resumed:true,kept:true};
      }catch(error){
        releaseLock?.();await heldLock;
        const e=Error('Could not open saved disk: '+error.message+'; data preserved.');e.name='SavedDiskInvalid';throw e;
      }
    }
    diskBytes=await planDiskBytes(root);
    if(diskBytes<GIB)throw Error('Insufficient browser storage for a temporary disk');
    await acquireSession(id);
    directory=await root.getDirectoryHandle(id,{create:true});
    const metadata=await directory.getFileHandle('capacity',{create:true});
    const handle=await metadata.createSyncAccessHandle();
    try{handle.write(new TextEncoder().encode(String(diskBytes)),{at:0});handle.flush();}finally{handle.close();}
    return {bytes:diskBytes,resumed:false,kept:false};
  });
}
async function setKeep(value){
  if(!directory||typeof value!=='boolean')throw Error('Invalid saved disk preference');
  return navigator.locks.request(ROOT+':allocate',async()=>{
    if(value){
      if((await savedDisks()).some(([id])=>id!==name))throw Error('Another saved disk already exists. Clear it before keeping a different session.');
      // Flush all completed I/O before making the disk exempt from cleanup.
      flushDirty();
      await directory.getFileHandle('keep',{create:true});
    }else{
      await directory.removeEntry('keep').catch(e=>{if(e.name!=='NotFoundError')throw e;});
    }
    kept=value;updateFlushTimer();return kept;
  });
}
async function handleFor(index, write) {
  if (opened.has(index)) {
    const handle=opened.get(index); opened.delete(index); opened.set(index,handle); return handle;
  }
  if (!write && !allocated.has(index)) return null;
  if (opened.size>=4) {
    const [old,handle]=opened.entries().next().value;
    handle.flush();dirty.delete(old);handle.close();opened.delete(old);
  }
  const file=await directory.getFileHandle('block-'+index,{create:write});
  const handle=await file.createSyncAccessHandle();
  opened.set(index,handle);
  if(write)allocated.add(index);
  return handle;
}
function validate(offset,length) {
  if(!directory || !Number.isSafeInteger(offset) || !Number.isSafeInteger(length) ||
    offset<0 || length<0 || length>MAX_REQUEST || offset+length>diskBytes)
    throw Error('Invalid virtual disk I/O');
}
async function io(offset,bytes,write) {
  validate(offset,bytes.byteLength);
  let done=0;
  while(done<bytes.byteLength){
    const absolute=offset+done, index=Math.floor(absolute/CHUNK), at=absolute%CHUNK;
    const count=Math.min(CHUNK-at,bytes.byteLength-done), part=bytes.subarray(done,done+count);
    const handle=await handleFor(index,write);
    if(handle){
      if(write){
        dirty.add(index);
        let wrote=0;
        while(wrote<count){
          const n=handle.write(part.subarray(wrote),{at:at+wrote});
          if(!n)throw Error('Short virtual disk write');
          wrote+=n;
        }
      } else {
        // Missing bytes beyond EOF remain zero in the newly allocated buffer.
        let read=0;
        while(read<count){
          const n=handle.read(part.subarray(read),{at:at+read});
          if(!n)break;
          read+=n;
        }
      }
    }
    done+=count;
  }
}
async function closeDisk(){
  clearInterval(flushTimer);flushTimer=null;
  let error;
  if(kept){try{flushDirty();}catch(e){error=e;}}
  for(const handle of opened.values()){try{handle.close();}catch(e){error??=e;}}
  opened.clear();allocated.clear();dirty.clear();
  try{
    // Check the durable marker while still holding the exclusive disk lock.
    // On any ambiguity leave the volume intact.
    if(directory&&!await hasKeep(directory))await root.removeEntry(name,{recursive:true});
  }finally{directory=null;releaseLock?.();await heldLock;}
  if(error)throw error;
}
let queue=Promise.resolve();
self.onmessage=({data:m})=>{
  queue=queue.then(async()=>{
    try{
      let result;
      if(m.op==='init'){result=await initialize(m.name);}
      else if(m.op==='sweep'){await sweep();}
      else if(m.op==='preview'){result=await previewDisk(m.reserve);}
      else if(m.op==='read'){validate(m.offset,m.length);result=new Uint8Array(m.length);await io(m.offset,result,false);}
      else if(m.op==='write'){if(!(m.bytes instanceof Uint8Array))throw Error('Invalid write data');await io(m.offset,m.bytes,true);}
      else if(m.op==='keep'){result=await setKeep(m.value);}
      else if(m.op==='flush'){flushDirty();}
      else if(m.op==='close'){await closeDisk();}
      else throw Error('Unknown disk operation');
      self.postMessage({id:m.id,ok:true,result},result instanceof Uint8Array?[result.buffer]:[]);
    }catch(error){self.postMessage({id:m.id,ok:false,error:String(error.message||error),errorName:error.name});}
  });
};
