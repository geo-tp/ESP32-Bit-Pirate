import {MAGIC,HEADER,crc32,sameBytes,magicAt,encodeFrame,frameHeader,findMagic} from './file-protocol.js?v=58';
import {MAX_DISK_BYTES} from './disk-capacity.js?v=55';
// Browser-to-guest file transfer uses a dedicated virtio console, never the USB UART.
const encoder = new TextEncoder();
const decoder = new TextDecoder();
export const LEGACY_LIMIT = 1024 * 1024 * 1024;
export const LIMIT = MAX_DISK_BYTES;
export const BLOB_LIMIT = LEGACY_LIMIT;
export function limitLabel(limit) {
  return limit>=LEGACY_LIMIT?Number((limit/LEGACY_LIMIT).toFixed(1))+' GiB':Math.floor(limit/(1024*1024))+' MiB';
}
const PHYSICAL_CHUNK = 4000;
const CHUNK = 64 * 1024;
const MAX_IMPORT_CHUNK = 1024 * 1024;
const READ_WINDOW = 1024 * 1024;
const EXPORT_WINDOW = 4 * 1024 * 1024;
export class TransferCancelledError extends Error {
  constructor() { super('Transfer cancelled'); this.name='TransferCancelledError'; }
}
export function checkTransfer(signal) {
  if(signal?.aborted)throw new TransferCancelledError();
}

export class LabFiles {
  constructor(vm, onReady, onState=()=>{}, {expectV2=false}={}) {
    this.vm = vm;
    this.onReady = onReady;
    this.onState = onState;
    this.protocol = expectV2?2:null;
    this.token = null;
    this.nextId = 0;
    this.waiting = false;
    this.recovering = false;
    this.recoveryTimer = null;
    this.awaitBoundaryId = null;
    this.buffer = new Uint8Array();
    this.pending = null;
    this.ready = false;
    this.busy = false;
    this.failed = false;
    this.closed = false;
    this.exportParts = null;
    this.limit = LEGACY_LIMIT;
    this.storage = "ram";
    this.terminalResizeSupported = false;
    this.terminalRestartSupported = false;
    this.folderImportSupported = false;
    this.storageSyncSupported = false;
    this.clearAllSupported = false;
    this.importChunk = CHUNK;
    this.fastImportSupported=false;
    this.fastProbeSupported=false;
    this.fastImportVerified=false;
    this.fastImportDisabled=false;
    this.direct9p=null;
    this.lastImportTransport=null;
    this.rxWake = null;
    this.listener = bytes => this.receive(bytes);
    vm.add_listener('virtio-console1-output-bytes', this.listener);
  }
  notifyState(){if(!this.closed)this.onState?.();}
  setWaiting(value){
    if(this.waiting!==value){this.waiting=value;this.notifyState();}
  }
  framingProblem(){
    this.setWaiting(true);
    if(!this.pending&&this.token&&!this.recovering){
      this.recovering=true;this.notifyState();this.scheduleRecovery();
    }
  }
  clearPending(pending){
    clearTimeout(pending.timer);clearTimeout(pending.hardTimer);
    if(this.pending===pending)this.pending=null;
    this.rxWake?.();
  }
  receive(bytes) {
    if (this.closed) return;
    const next = new Uint8Array(this.buffer.length + bytes.length);
    next.set(this.buffer);next.set(bytes,this.buffer.length);this.buffer=next;
    if(this.protocol===null){
      const look=this.buffer.subarray(0,Math.min(MAGIC.length,this.buffer.length));
      if(look.every((b,i)=>b===MAGIC[i])){
        if(look.length<MAGIC.length)return;
        this.protocol=2;
      }else this.protocol=1;
    }
    if(this.protocol===2){this.receiveV2();return;}
    // Old RAM-only overlays retain the original protocol. A slow reply is
    // never discarded: it can still complete on the original connection.
    while(this.buffer.length>=5){
      const length=new DataView(this.buffer.buffer,this.buffer.byteOffset).getUint32(0,true);
      if(length>1024*1024){this.fail(new Error('Invalid file connection frame'));return;}
      if(this.buffer.length<length+5)return;
      const type=this.buffer[4],payload=this.buffer.slice(5,length+5);
      this.buffer=this.buffer.slice(length+5);
      if(type===0x82){this.acceptReady(payload,null);continue;}
      this.deliver(type,payload,this.pending);
    }
  }
  // Recover a fresh generation even when the previous daemon died halfway
  // through a response. Only a complete, checksummed READY can resync.
  freshReadyOffset(){
    for(let i=findMagic(this.buffer,1);i>=0;i=findMagic(this.buffer,i+1)){
      const h=frameHeader(this.buffer,i);
      if(!h||h.id!==0||h.type!==0x82||sameBytes(h.token,this.token)||
         h.length>4096||i+HEADER+h.length>this.buffer.length)continue;
      const payload=this.buffer.subarray(i+HEADER,i+HEADER+h.length);
      if(crc32(payload)!==h.crc)continue;
      try{if(JSON.parse(decoder.decode(payload)).protocol===2)return i;}catch{}
    }
    return -1;
  }
  receiveV2(){
    while(this.buffer.length>=HEADER){
      const h=frameHeader(this.buffer);
      if(!h||h.length>1024*1024){
        const offset=findMagic(this.buffer,1);
        this.buffer=offset<0?this.buffer.slice(-(MAGIC.length-1)):this.buffer.slice(offset);
        this.framingProblem();
        continue;
      }
      if(this.buffer.length<HEADER+h.length){
        // A fresh daemon may have started before this truncated reply ended.
        // Look only while waiting/recovering, or when the new READY itself
        // is fully present. CRC and generation checks reject stale replies.
        const offset=(!this.ready||this.waiting||this.recovering)?this.freshReadyOffset():-1;
        if(offset<0)return;
        this.buffer=this.buffer.slice(offset);continue;
      }
      const payload=this.buffer.subarray(HEADER,HEADER+h.length);
      if(crc32(payload)!==h.crc){
        const offset=this.freshReadyOffset();
        this.buffer=this.buffer.slice(offset>=0?offset:1);
        this.framingProblem();continue;
      }
      this.buffer=this.buffer.slice(HEADER+h.length);
      if(h.id===0&&h.type===0x82){
        this.acceptReady(payload,h.token);continue;
      }
      if(!sameBytes(h.token,this.token))continue;
      if(this.recovering&&this.awaitBoundaryId===h.id){this.awaitBoundaryId=null;this.scheduleRecovery();continue;}
      if(this.pending?.id!==h.id)continue;
      this.deliver(h.type,payload,this.pending);
    }
  }
  acceptReady(payload,token){
    let capabilities={};
    try{capabilities=JSON.parse(decoder.decode(payload));}catch{}
    if(token&&capabilities.protocol!==2)return;
    const newGeneration=token&&!sameBytes(token,this.token);
    // Initial READY retransmissions are idempotent and do not interrupt a request.
    if(token&&!newGeneration&&this.ready)return;
    if(newGeneration&&this.pending){
      const pending=this.pending;this.clearPending(pending);
      pending.reject(new Error('File service restarted. Retry after reconnection; completed files are preserved.'));
    }
    if(token)this.token=token;
    this.ready=true;this.failed=false;this.recovering=false;this.awaitBoundaryId=null;
    clearTimeout(this.recoveryTimer);this.recoveryTimer=null;
    this.waiting=false;
    this.terminalResizeSupported=capabilities.terminalResize===true;
    this.terminalRestartSupported=capabilities.terminalRestart===true;
    this.folderImportSupported=capabilities.folderImport===true;
    this.storageSyncSupported=capabilities.storageSync===true;
    this.clearAllSupported=capabilities.clearAll===true;
    this.fastImportSupported=capabilities.fastImport===true;
    this.fastProbeSupported=capabilities.fastProbe===true;
    if(newGeneration)this.fastImportVerified=false;
    if(Number.isSafeInteger(capabilities.importChunk)&&capabilities.importChunk>=CHUNK&&capabilities.importChunk<=MAX_IMPORT_CHUNK)this.importChunk=capabilities.importChunk;
    this.storage=capabilities.storage==='disk'?'disk':'ram';
    if(Number.isSafeInteger(capabilities.limit)&&capabilities.limit>0&&capabilities.limit<=LIMIT)this.limit=capabilities.limit;
    this.onReady?.();this.notifyState();
  }
  deliver(type,payload,pending){
    if(!pending)return;
    this.clearPending(pending);
    if(!this.recovering)this.setWaiting(false);
    if(type===0x80){
      try{const result=JSON.parse(decoder.decode(payload));if(!result.ok)throw new Error(result.error||'File transfer failed');pending.resolve(result);}
      catch(e){pending.reject(e);}
    }else if(type===0x81)pending.resolve(payload);
    else pending.reject(new Error('Unknown file response'));
  }
  // Soft timeout leaves the outstanding frame/response intact. Only the
  // reconnectable protocol can abandon a request because replies carry IDs.
  expire(pending){
    if(this.pending!==pending||this.closed)return;
    this.setWaiting(true);
    if(this.protocol!==2)return;
    const canReset=pending.sent||!pending.started;
    this.clearPending(pending);
    this.recovering=true;this.notifyState();
    pending.reject(new Error('File connection delayed. Reconnecting automatically; retry when ready.'));
    if(canReset)this.scheduleRecovery();else this.awaitBoundaryId=pending.id;
    // Otherwise the guest's incomplete-frame watchdog respawns the service
    // and announces a fresh generation. Never append a reset to half a frame.
  }
  scheduleRecovery(){
    if(this.closed||!this.recovering||this.recoveryTimer)return;
    this.recoveryTimer=setTimeout(async()=>{
      this.recoveryTimer=null;
      if(this.closed||!this.recovering||this.pending)return;
      const token=this.token;
      try{
        await this.request(1,new Uint8Array(),true);
        if(this.closed||!sameBytes(token,this.token))return;
        this.recovering=false;this.failed=false;this.setWaiting(false);
        this.onReady?.();this.notifyState();
      }catch{
        // expire() schedules another reset only at a complete frame boundary.
      }
    },1000);
  }
  fail(error) {
    const pending=this.pending;
    if(pending&&!this.closed&&this.protocol===2){
      this.expire(pending);return;
    }
    this.failed=true;this.rxWake?.();
    if(pending){this.clearPending(pending);pending.reject(error);}
    this.notifyState();
  }
  dispose() {
    if (this.closed) return;
    this.closed = true;
    this.ready = false;
    this.onReady = null;
    this.onState = null;
    clearTimeout(this.recoveryTimer);this.recoveryTimer=null;
    this.fail(new Error('Linux session closed'));
    this.buffer = new Uint8Array();
    // Drop accumulated fallback Blob chunks synchronously, before any
    // suspended async export continuation or BFCache freeze.
    if (this.exportParts) this.exportParts.length = 0;
    this.exportParts = null;
    try { this.vm?.remove_listener?.('virtio-console1-output-bytes', this.listener); } catch {}
    this.listener = null;
    this.vm = null;
  }
  inputQueue() {
    // The pinned v86 build consumes exactly one receive descriptor per
    // bus send and drops input when none is free. Port 1 uses queue 4.
    // Fall back to the original single-frame transport on other builds.
    const queue=this.vm?.v86?.cpu?.devices?.virtio_console?.virtio?.queues?.[4];
    return typeof queue?.has_request==='function'?queue:null;
  }
  // The pinned emulator exposes the receive ring. Fill as many buffers as
  // are actually posted, then publish the used ring once (one interrupt).
  // Never assume a descriptor is big enough or send bytes into a full ring.
  hasBatchQueue(queue){
    return !!queue?.enabled&&typeof queue.pop_request==='function'&&
      typeof queue.push_reply==='function'&&typeof queue.flush_replies==='function';
  }
  async waitForRx(queue,pending){
    if(queue.has_request())return;
    if(this.failed||this.pending!==pending)throw new Error('File request interrupted');
    await new Promise(resolve=>{
      // Wait only when the guest ring is actually full. The timer yields
      // to the emulator and lets the guest replenish its descriptors.
      let timer;
      const wake=()=>{
        clearTimeout(timer);
        if(this.rxWake===wake)this.rxWake=null;
        resolve();
      };
      this.rxWake=wake;
      timer=setTimeout(wake,1);
      if(queue.has_request()||this.failed||this.pending!==pending)wake();
    });
  }
  async sendFrame(frame, pending) {
    const queue=this.inputQueue();
    if (!queue) {
      pending.started=true;this.vm.bus.send('virtio-console1-input-bytes',frame);
      pending.sent=true;return;
    }
    let offset=0;
    while(offset<frame.length){
      if(this.failed||this.pending!==pending)throw new Error('File request interrupted');
      if(!queue.has_request()){
        await this.waitForRx(queue,pending);
        continue;
      }
      if(!this.hasBatchQueue(queue)){
        const part=frame.subarray(offset,offset+PHYSICAL_CHUNK);
        pending.started=true;this.vm.bus.send('virtio-console1-input-bytes',part);
        offset+=part.length;continue;
      }
      let staged=0;
      try{
        while(offset<frame.length&&queue.has_request()&&staged<16){
          pending.started=true;const chain=queue.pop_request(),capacity=chain.length_writable;
          if(!Number.isSafeInteger(capacity)||capacity<=0||typeof chain.set_next_blob!=='function'){
            queue.push_reply(chain);staged++;
            throw new Error('Invalid VirtIO receive descriptor');
          }
          const part=frame.subarray(offset,offset+capacity);
          const written=chain.set_next_blob(part);
          queue.push_reply(chain);staged++;
          if(written!==part.length)throw new Error('Incomplete VirtIO receive descriptor');
          offset+=written;
        }
      }finally{if(staged)queue.flush_replies();}
    }
    pending.sent=true;
  }
  request(type, payload = new Uint8Array(), recovery=false) {
    if (!this.ready || this.failed || (this.recovering&&!recovery)) return Promise.reject(new Error('File connection unavailable. Waiting for Linux to reconnect.'));
    if (this.pending) return Promise.reject(new Error('Another file request is running'));
    if (!(payload instanceof Uint8Array)) payload = encoder.encode(JSON.stringify(payload));
    if (payload.length > (this.inputQueue()?(type===3?this.importChunk:CHUNK):PHYSICAL_CHUNK)) return Promise.reject(new Error('File request too large'));
    const id=this.protocol===2?(this.nextId=(this.nextId+1)>>>0||1):0;
    const frame=this.protocol===2?encodeFrame(this.token,id,type,payload):new Uint8Array(5+payload.length);
    if(this.protocol!==2){new DataView(frame.buffer).setUint32(0,payload.length,true);frame[4]=type;frame.set(payload,5);}
    return new Promise((resolve, reject) => {
      // Initial ZIP preparation lazily imports the guest Python modules;
      // allow the slower emulated startup without affecting ordinary I/O.
      const timeout=type===3&&payload.length>CHUNK?60000:type===20||type===21?180000:type===23?60000:type===14||type===16?120000:type===15||type===7?60000:type===18?35000:20000;
      const pending={resolve,reject,id,started:false,sent:false,timer:null,hardTimer:null};
      pending.timer=setTimeout(()=>{if(this.pending===pending){this.setWaiting(true);if(this.protocol===2)this.receiveV2();}},Math.min(timeout,8000));
      if(this.protocol===2)pending.hardTimer=setTimeout(()=>this.expire(pending),Math.max(120000,timeout*2));
      this.pending=pending;
      this.sendFrame(frame,pending).catch(error=>{if(this.pending===pending)this.fail(error);});
    });
  }
  async list(path = "") {
    const result = await (path ? this.request(8, {path}) : this.request(8));
    // Older ISO versions do not advertise a per-session limit.
    if(Number.isSafeInteger(result.limit)&&result.limit>0&&result.limit<=LIMIT)
      this.limit=result.limit;
    if(result.storage==='disk'||result.storage==='ram')this.storage=result.storage;
    return result;
  }
  async desktopStatus() { return this.request(13); }
  async syncStorage() {
    if(!this.storageSyncSupported)throw new Error('Storage synchronization is unavailable');
    return this.atomic(()=>this.request(20));
  }
  async resizeTerminal(rows,cols) {
    if (!this.terminalResizeSupported) return;
    return this.request(17,{rows,cols});
  }
  async restartTerminal() {
    if (!this.terminalRestartSupported) throw new Error('Fast restart is not supported by this Linux image');
    return this.atomic(() => this.request(18));
  }
  async clearAll() {
    if(!this.clearAllSupported)throw new Error("Clear files is not supported by this Linux image");
    return this.atomic(()=>this.request(21));
  }
  async remove(name, path, type, identity) {
    return this.atomic(() => this.request(16, {name, path, type, identity}));
  }
  async atomic(fn) {
    if (this.closed) throw new Error('Linux session closed');
    if (this.busy) throw new Error('Another file transfer is running');
    this.busy = true;
    const generation=this.token;
    try { return await fn(); }
    catch (e) {
      // Never interrupt a physical frame or discard a pending response.
      // Cancellation reaches this boundary only after the current logical
      // request is complete, then guest ABORT clears its temporary state.
      let cleanupError=null;
      if (!this.failed && !this.closed && !this.recovering && (this.protocol!==2||sameBytes(generation,this.token))) {
        try { await this.request(7); }
        catch(error) { cleanupError=error; }
      }
      if(e instanceof TransferCancelledError&&(cleanupError||this.failed)&&!this.closed){
        const error=new Error('Cancellation not confirmed. Wait for the file connection to recover.');
        throw error;
      }
      throw e;
    } finally { this.busy = false; }
  }
  async mkdirForImport(name,path="",signal=null){
    if(!this.folderImportSupported)throw new Error('Folder import is not supported by this Linux image');
    checkTransfer(signal);
    return this.atomic(()=>this.request(19,{name,path}));
  }
  async verifyFastImport(signal){
    if(this.storage!=='disk'||!this.fastImportSupported||!this.fastProbeSupported||this.fastImportDisabled||!this.direct9p)return false;
    if(this.fastImportVerified)return true;
    const source=this.direct9p;
    const data=new Uint8Array(4096);
    crypto.getRandomValues(data);
    let stage;
    try{stage=source.stageFile(new File([data],'9p-probe.bin'));}
    catch{return false;}
    try{
      checkTransfer(signal);
      const result=await this.request(24,{source:stage});
      checkTransfer(signal);
      this.fastImportVerified=result.available===true&&result.crc===crc32(data);
      return this.fastImportVerified;
    }finally{source.releaseStage(stage);}
  }
  async upload(file, progress, path = "", signal = null, beforeCommit = null, folderImport = false) {
    if (!Number.isSafeInteger(file.size)||file.size<0||file.size>this.limit) throw new Error('Files are limited to '+limitLabel(this.limit)+' for this session');
    checkTransfer(signal);
    let staged=null;
    const source=this.direct9p;
    const metadata={name:file.name,size:file.size,...(path?{path}:{}),...(folderImport?{folderImport:true}:{})};
    this.lastImportTransport='console';
    try{return await this.atomic(async () => {
      const qualified=file.size>=256*1024&&await this.verifyFastImport(signal);
      checkTransfer(signal);
      await this.request(2,metadata);
      checkTransfer(signal);
      let fast=false;
      if(qualified&&source){
        try{staged=source.stageFile(file);}catch{/* Browser rejected stage: use existing transport. */}
        if(staged){
          const result=await this.request(22,{source:staged});
          fast=result.available===true;
          if(!fast)this.fastImportVerified=false;
          checkTransfer(signal);
        }
      }
      if(fast){
        this.lastImportTransport='9p';
        let offset=0;
        while(offset<file.size){
          checkTransfer(signal);
          let result;
          try{result=await this.request(23);}
          catch(error){this.fastImportDisabled=true;throw error;}
          if(result.available===false){
            // Guest explicitly acknowledged abort/cleanup. Do not mix
            // transports in a partially written file; start over atomically.
            this.fastImportDisabled=true;this.fastImportVerified=false;
            source.releaseStage(staged);staged=null;
            checkTransfer(signal);
            await this.request(2,metadata);
            fast=false;this.lastImportTransport='console';
            progress?.(0,file.size);
            break;
          }
          if(!Number.isSafeInteger(result.offset)||result.offset<=offset||result.offset>file.size){
            this.fastImportDisabled=true;throw new Error('Invalid 9P import progress');
          }
          offset=result.offset;checkTransfer(signal);progress?.(offset,file.size);
        }
      }
      if(!fast){
        const chunk=this.inputQueue()?this.importChunk:PHYSICAL_CHUNK;
        for(let start=0;start<file.size;start+=READ_WINDOW){
          if(this.closed)throw new Error('Linux session closed');
          checkTransfer(signal);
          const window=new Uint8Array(await file.slice(start,start+READ_WINDOW).arrayBuffer());
          if(this.closed)throw new Error('Linux session closed');
          for(let offset=0;offset<window.length;offset+=chunk){
            checkTransfer(signal);
            const part=window.subarray(offset,offset+chunk);
            await this.request(3,part);
            checkTransfer(signal);
            progress?.(start+offset+part.length,file.size);
          }
        }
      }
      checkTransfer(signal);
      // Once the atomic finalize request is dispatched, the file may be
      // committed. Do not report a finished file as cancelled afterwards.
      beforeCommit?.();
      checkTransfer(signal);
      await this.request(4);
      // The guest committed its file; await the browser disk queue too.
      // A quota failure must not look like a completed upload.
      await this.flushImport?.();
    });}finally{if(staged)source?.releaseStage(staged);}
  }
  async readClipboard(selection = 'clipboard', fallback = true) {
    return this.atomic(async () => {
      const data = await this.request(9, {selection, fallback});
      if (!(data instanceof Uint8Array)) throw new Error('Invalid X clipboard response');
      return decoder.decode(data);
    });
  }
  async writeClipboard(text) {
    const data = encoder.encode(text);
    if (data.length > 64 * 1024) throw new Error('Clipboard text is limited to 64 KiB');
    return this.atomic(async () => {
      await this.request(10, {size:data.length});
      const chunk=this.inputQueue()?CHUNK:PHYSICAL_CHUNK;
      for (let offset=0; offset<data.length; offset+=chunk)
        await this.request(11, data.subarray(offset,offset+chunk));
      await this.request(12);
    });
  }
  async download(name, progress, path = "", sink = null, prepare = null, signal = null) {
    checkTransfer(signal);
    return this.atomic(async () => {
      const outputLimit=sink?this.limit:Math.min(this.limit,BLOB_LIMIT);
      let opened=await this.request(prepare?14:5,{name,...(path?{path}:{}),...(prepare?{maxSize:outputLimit}:{})});
      checkTransfer(signal);
      if(prepare){
        while(opened.preparing===true){
          if(this.closed)throw new Error('Linux session closed');
          prepare(opened);
          checkTransfer(signal);
          opened=await this.request(15);
          checkTransfer(signal);
        }
        prepare(opened);
      }
      checkTransfer(signal);
      const {size,chunk}=opened;
      if(!Number.isSafeInteger(size)||size<0||size>this.limit)throw new Error('Export exceeds this storage limit');
      if(!sink&&size>BLOB_LIMIT)
        throw new Error('Exports over 1 GiB require a browser with direct file saving. Use Chrome or Edge on HTTPS or localhost.');
      const chunkLimit=Number.isSafeInteger(chunk)&&chunk>0&&chunk<=CHUNK?chunk:PHYSICAL_CHUNK;
      // Buffer only a few MiB at a time; large exports can stream directly
      // to disk when the caller provides a writable file stream.
      const parts=[], staging=new Uint8Array(Math.min(EXPORT_WINDOW,size));
      this.exportParts=parts;
      let offset=0,used=0;
      const flush=async()=>{
        if(this.closed)throw new Error('Linux session closed');
        checkTransfer(signal);
        if(!used)return;
        const block=staging.subarray(0,used);
        if(sink)await sink.write(block);
        else parts.push(new Blob([block]));
        checkTransfer(signal);
        used=0;
      };
      try{
        do{
          checkTransfer(signal);
          const data=await this.request(6);
          if(this.closed)throw new Error('Linux session closed');
          checkTransfer(signal);
          if(!(data instanceof Uint8Array)||(size&&!data.length)||
              data.length>chunkLimit||offset+data.length>size)throw new Error('Invalid export chunk');
          let cursor=0;
          while(cursor<data.length){
            const count=Math.min(data.length-cursor,staging.length-used);
            staging.set(data.subarray(cursor,cursor+count),used);
            cursor+=count;used+=count;
            if(used===staging.length)await flush();
          }
          offset+=data.length;progress?.(offset,size);
        }while(offset<size);
        await flush();
        if(this.closed)throw new Error('Linux session closed');
        checkTransfer(signal);
        return sink?null:new Blob(parts,{type:'application/octet-stream'});
      }finally{parts.length=0;if(this.exportParts===parts)this.exportParts=null;}
    });
  }
}
