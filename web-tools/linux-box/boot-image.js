// Read the two boot files from the local Tiny Core ISO9660 image. This lets
// v86 boot the same ISO with the text boot code, without downloading a second
// image or trying to race the ISOLINUX boot menu.
export function readIsoFile(buffer, path) {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const sector = 2048;
  const ascii = (start, length) =>
    String.fromCharCode(...bytes.subarray(start, start + length));
  let pvd = -1;
  for (let offset = 16 * sector; offset + sector <= bytes.length && offset < 64 * sector; offset += sector) {
    if (ascii(offset + 1, 5) !== 'CD001') break;
    if (bytes[offset] === 1) { pvd = offset; break; }
    if (bytes[offset] === 255) break;
  }
  if (pvd < 0 || view.getUint16(pvd + 128, true) !== sector) throw new Error('Unsupported Linux ISO');
  function record(offset, limit) {
    const length = bytes[offset];
    if (length < 34 || offset + length > limit || length < 33 + bytes[offset + 32])
      throw new Error('Invalid Linux ISO directory');
    const start = view.getUint32(offset + 2, true) * sector;
    const size = view.getUint32(offset + 10, true);
    if (start + size > bytes.length) throw new Error('Invalid Linux ISO extent');
    return {
      start, size, length,
      directory: !!(bytes[offset + 25] & 2),
      multiExtent: !!(bytes[offset + 25] & 128),
      name: ascii(offset + 33, bytes[offset + 32]).replace(/;\d+$/, '').replace(/\.$/, '').toUpperCase()
    };
  }
  let current = record(pvd + 156, pvd + sector);
  for (const component of path.split('/').filter(Boolean)) {
    if (!current.directory || current.multiExtent) throw new Error('Invalid Linux ISO path');
    const end = current.start + current.size;
    let offset = current.start, found;
    while (offset < end) {
      if (!bytes[offset]) { offset = (Math.floor(offset / sector) + 1) * sector; continue; }
      const entry = record(offset, end);
      if (entry.name === component.toUpperCase()) { found = entry; break; }
      offset += entry.length;
    }
    if (!found) throw new Error('Missing boot file: ' + component);
    current = found;
  }
  if (current.directory || current.multiExtent) throw new Error('Invalid boot file');
  return buffer.slice(current.start, current.start + current.size);
}

// Stream the delivered ISO bytes for real progress. When the transport
// exposes the decoded length, write directly into one allocation rather than
// retaining a second full collection of chunks. Unknown/compressed lengths
// remain indeterminate until complete.
export async function readResponseBuffer(response, onProgress=()=>{}, signal) {
  signal?.throwIfAborted();
  const encoding=response.headers.get('content-encoding');
  const announced=Number(response.headers.get('content-length'));
  const total=(!encoding||encoding==='identity')&&Number.isSafeInteger(announced)&&announced>0?announced:null;
  onProgress({loaded:0,total,done:false});
  if(!response.body?.getReader){
    const value=await response.arrayBuffer();
    signal?.throwIfAborted();
    onProgress({loaded:value.byteLength,total:value.byteLength,done:true});
    return value;
  }
  const reader=response.body.getReader();
  const cancel=()=>{void reader.cancel(signal?.reason).catch(()=>{});};
  signal?.addEventListener('abort',cancel,{once:true});
  let buffer=total&&total<=512*1024*1024?new Uint8Array(total):null;
  const chunks=[];
  let loaded=0,lastUpdate=0;
  try{
    while(true){
      const {done,value}=await reader.read();
      signal?.throwIfAborted();
      if(done)break;
      if(!value?.byteLength)continue;
      if(buffer&&loaded+value.byteLength>buffer.byteLength){
        chunks.push(buffer.subarray(0,loaded));buffer=null;
      }
      if(buffer)buffer.set(value,loaded);else chunks.push(value);
      loaded+=value.byteLength;
      const now=performance.now();
      if(now-lastUpdate>=80){
        onProgress({loaded,total:total&&loaded<=total?total:null,done:false});
        lastUpdate=now;
      }
    }
  }finally{signal?.removeEventListener('abort',cancel);reader.releaseLock();}
  if(total!==null&&loaded!==total)throw new Error('Incomplete Linux image download');
  let result;
  if(buffer)result=buffer.buffer;
  else{
    const joined=new Uint8Array(loaded);let offset=0;
    for(const chunk of chunks){joined.set(chunk,offset);offset+=chunk.byteLength;}
    result=joined.buffer;
  }
  onProgress({loaded,total:loaded,done:true});
  return result;
}

// Keep only immutable, versioned Linux images in a dedicated Cache Storage
// namespace. No guest files or VM state can enter this cache. Browsers may
// evict large entries or deny storage; fall back to ordinary HTTP caching.
const IMAGE_CACHE='bitpirate-linuxlab-readonly-iso-v1';
function imageKey(isoUrl){
  const url=new URL(isoUrl,globalThis.location?.href);
  if(globalThis.location&&url.origin!==globalThis.location.origin)return null;
  if(!/\/TinyCorePure64-[0-9]+(?:\.[0-9]+)*-bitpirate-v[0-9]+(?:\.[0-9]+)*\.iso$/.test(url.pathname))return null;
  return url.href;
}
async function openImageCache(){
  try{return await globalThis.caches?.open(IMAGE_CACHE);}catch{return null;}
}
async function hasCachedMonolithic(isoUrl){
  try{
    const key=imageKey(isoUrl);
    if(!key||!await globalThis.caches?.has(IMAGE_CACHE))return false;
    const cache=await openImageCache(),response=await cache?.match(key);
    if(response?.body)void response.body.cancel().catch(()=>{});
    return response?.status===200;
  }catch{return false;}
}
function optionsFromIso(iso,desktop=false){
  if(desktop)return {cdrom:{buffer:iso},boot_order:0x123};
  return {
    cdrom: {buffer: iso},
    bzimage: {buffer: readIsoFile(iso, '/boot/vmlinuz64')},
    initrd: {buffer: readIsoFile(iso, '/boot/corepure64.gz')},
    cmdline: 'loglevel=3 cde console=tty0 console=ttyS0,115200n8 text lst=cli.lst'
  };
}
async function pruneOldImages(cache,key){
  // Scope eviction to versioned ISO files in the exact same Linux Lab path.
  // Never clear the origin's other caches or user data.
  const current=new URL(key),folder=current.pathname.slice(0,current.pathname.lastIndexOf('/')+1);
  try{
    for(const entry of await cache.keys()){
      const url=new URL(entry.url);
      if(entry.url!==key&&url.origin===current.origin&&url.pathname.startsWith(folder)
       &&url.pathname.slice(0,url.pathname.lastIndexOf('/')+1)===folder&&imageKey(entry.url))
        await cache.delete(entry);
    }
  }catch{}
}
async function monolithicBootOptions(isoUrl,{onProgress=()=>{},signal,desktop=false}={}) {
  let key=null;
  try{key=imageKey(isoUrl);}catch{}
  const cache=key?await openImageCache():null;
  signal?.throwIfAborted();
  let hit;
  try{hit=await cache?.match(key);}catch{}
  let reload=false;
  if(hit?.status===200){
    try{
      const data=await readResponseBuffer(hit,p=>onProgress({...p,source:'cache'}),signal);
      return optionsFromIso(data,desktop);
    }catch(error){
      if(signal?.aborted)throw error;
      // Bad/partial old cache entry: discard only this read-only image, and
      // request a fresh copy. Do not retry if the user left the page.
      try{await cache.delete(key);}catch{}
      reload=true;
    }
  }
  signal?.throwIfAborted();
  const response=await fetch(isoUrl,{signal,cache:reload?'reload':'force-cache'});
  if(!response.ok||response.status!==200)throw new Error('Unable to load Linux ISO ('+response.status+')');
  // Stream to storage and the VM buffer concurrently. The Cache API commits
  // only a complete response; quota denial must not prevent normal boot.
  let saved=Promise.resolve(false);
  if(cache){
    try{saved=cache.put(key,response.clone()).then(()=>true,()=>false);}catch{}
  }
  let options;
  try{
    const iso=await readResponseBuffer(response,p=>onProgress({...p,source:'http'}),signal);
    options=optionsFromIso(iso,desktop);
  }catch(error){
    if(await saved)try{await cache.delete(key);}catch{}
    throw error;
  }
  if(await saved)await pruneOldImages(cache,key);
  // A validated binary may remain cached if the user leaves just before
  // starting the emulator. Only partial/invalid images are removed above.
  signal?.throwIfAborted();
  return options;
}

// The manifest and each part are versioned, same-origin static assets. A valid
// manifest is authoritative: a missing/corrupt part must never silently fall
// back to downloading a second complete ISO.
const SPLIT_CACHE='bitpirate-linuxlab-readonly-parts-v1';
const PART_BYTES=16*1024*1024, MAX_IMAGE=512*1024*1024;
const SHA=/^[a-f0-9]{64}$/;
function splitUrls(isoUrl){
  const key=imageKey(isoUrl);
  if(!key)return null;
  const u=new URL(key);
  if(u.search||u.hash)return null;
  return {key,manifest:key+'.manifest.json',basename:u.pathname.split('/').pop()};
}
function parseManifest(raw,urls){
  if(raw.length>65536)throw new Error('Oversized Linux ISO manifest');
  const m=JSON.parse(raw);
  if(m.version!==1||m.image!==urls.basename||!SHA.test(m.sha256)
    ||!Number.isSafeInteger(m.size)||m.size<1||m.size>MAX_IMAGE
    ||!Array.isArray(m.parts)||m.parts.length!==Math.ceil(m.size/PART_BYTES))
    throw new Error('Invalid Linux ISO split manifest');
  let remaining=m.size;
  m.parts.forEach((p,i)=>{
    const expected=Math.min(PART_BYTES,remaining);
    if(!p||!SHA.test(p.sha256)||p.size!==expected
      ||p.file!==urls.basename+'.part-'+String(i).padStart(4,'0')+'.'+p.sha256+'.bin')
      throw new Error('Invalid Linux ISO part '+(i+1));
    remaining-=expected;
  });
  return m;
}
async function splitCache(){
  try{return await globalThis.caches?.open(SPLIT_CACHE);}catch{return null;}
}
async function match(cache,url){try{return await cache?.match(url);}catch{return null;}}
async function remove(cache,url){try{await cache?.delete(url);}catch{}}
async function storePart(cache,url,body,type){
  try{await cache?.put(url,new Response(body,{status:200,headers:{'Content-Type':type}}));}catch{}
}
async function pruneOldSplitImages(cache,urls,m){
  const current=new URL(urls.key),folder=current.pathname.slice(0,current.pathname.lastIndexOf('/')+1);
  const keep=new Set([urls.manifest,...m.parts.map(p=>new URL(p.file,urls.manifest).href)]);
  const versioned=/^TinyCorePure64-[0-9]+(?:\.[0-9]+)*-bitpirate-v[0-9]+(?:\.[0-9]+)*\.iso(?:\.manifest\.json|\.part-[0-9]{4}\.[a-f0-9]{64}\.bin)$/;
  try{
    for(const entry of await cache?.keys()||[]){
      const u=new URL(entry.url),name=u.pathname.slice(folder.length);
      if(u.origin===current.origin&&!u.search&&!u.hash&&u.pathname.startsWith(folder)
         &&versioned.test(name)&&!keep.has(entry.url))await cache.delete(entry);
    }
  }catch{}
}
async function readManifest(urls,cache,signal){
  const hit=await match(cache,urls.manifest);
  if(hit){
    try{return parseManifest(await hit.text(),urls);}
    catch{await remove(cache,urls.manifest);}
  }
  signal?.throwIfAborted();
  const response=await fetch(urls.manifest,{signal,cache:'no-cache'});
  if(response.status===404||response.status===410)return null;
  if(response.status!==200)throw new Error('Unable to load Linux ISO manifest ('+response.status+')');
  const raw=await response.text();
  if(raw.length>65536)throw new Error('Oversized Linux ISO manifest');
  const m=parseManifest(raw,urls);
  signal?.throwIfAborted();
  await storePart(cache,urls.manifest,raw,'application/json');
  return m;
}
async function sha256(data){
  if(!globalThis.crypto?.subtle)throw new Error('Linux ISO verification requires HTTPS or localhost');
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),b=>b.toString(16).padStart(2,'0')).join('');
}
async function readPart(response,p,progress,signal,bytes=new Uint8Array(p.size)){
  if(response.status!==200){void response.body?.cancel().catch(()=>{});throw new Error('HTTP '+response.status);}
  const reader=response.body?.getReader();
  if(!reader){
    const value=await response.arrayBuffer();
    if(value.byteLength!==p.size)throw new Error('Incorrect part length');
    bytes.set(new Uint8Array(value));progress(bytes.length);
  }else{
    let loaded=0;const cancel=()=>{void reader.cancel(signal?.reason).catch(()=>{});};
    signal?.addEventListener('abort',cancel,{once:true});
    try{
      while(true){
        signal?.throwIfAborted();
        const {done,value}=await reader.read();
        if(done)break;
        if(loaded+value.byteLength>bytes.length)throw new Error('Oversized ISO part');
        bytes.set(value,loaded);loaded+=value.byteLength;progress(loaded);
      }
      if(loaded!==bytes.length)throw new Error('Incomplete ISO part');
    }catch(error){void reader.cancel().catch(()=>{});throw error;}
    finally{signal?.removeEventListener('abort',cancel);reader.releaseLock();}
  }
  signal?.throwIfAborted();
  if(await sha256(bytes)!==p.sha256)throw new Error('ISO part checksum mismatch');
  signal?.throwIfAborted();
  return bytes;
}
export async function hasCachedLinuxImage(isoUrl){
  try{
    const urls=splitUrls(isoUrl);
    if(urls&&await globalThis.caches?.has(SPLIT_CACHE)){
      const cache=await splitCache(),hit=await match(cache,urls.manifest);
      if(hit){
        const m=parseManifest(await hit.text(),urls);
        for(const p of m.parts){
          const part=await match(cache,new URL(p.file,urls.manifest).href);
          if(!part)return hasCachedMonolithic(isoUrl);
          void part.body?.cancel().catch(()=>{});
        }
        return true;
      }
    }
  }catch{return false;}
  return hasCachedMonolithic(isoUrl);
}
export async function linuxBootOptions(isoUrl,{onProgress=()=>{},signal,desktop=false,parallelism=2}={}){
  const urls=splitUrls(isoUrl);
  if(!urls)return monolithicBootOptions(isoUrl,{onProgress,signal,desktop});
  const cache=await splitCache();
  const m=await readManifest(urls,cache,signal);
  if(!m)return monolithicBootOptions(isoUrl,{onProgress,signal,desktop});
  // A previously cached monolithic copy of this exact release is reusable
  // only after checking both manifest length and full SHA-256.
  const legacy=await openImageCache(),old=await match(legacy,urls.key);
  if(old){
    try{
      const data=await readResponseBuffer(old,p=>onProgress({...p,done:false,source:'cache'}),signal);
      if(data.byteLength!==m.size||await sha256(data)!==m.sha256)throw new Error('Invalid cached ISO');
      signal?.throwIfAborted();
      const options=optionsFromIso(data,desktop);
      await pruneOldSplitImages(cache,urls,m);
      onProgress({loaded:m.size,total:m.size,done:true,source:'cache'});
      return options;
    }catch(error){if(signal?.aborted)throw error;await remove(legacy,urls.key);}
  }
  // Two bounded readers overlap network/cache latency and hashing. Each
  // streams directly into its own disjoint region of the final ISO buffer;
  // no second 16 MiB allocation per part is retained. The VM only sees the
  // buffer after every part and the full image have passed SHA-256 checks.
  const result=new Uint8Array(m.size);
  const loadedParts=new Array(m.parts.length).fill(0);
  let next=0,allCached=true,firstError=null,lastReportAt=-Infinity;
  const controller=new AbortController(),partSignal=controller.signal;
  const abort=()=>controller.abort(signal?.reason);
  if(signal?.aborted)abort();
  signal?.addEventListener('abort',abort,{once:true});
  const report=(done=false,force=false)=>{
    if(partSignal.aborted)return;
    const now=performance.now();
    // Updating the progress bar on every streamed chunk needlessly competes
    // with the download; publish at most once per 50 ms, plus completion.
    if(!done&&!force&&now-lastReportAt<50)return;
    lastReportAt=now;
    const loaded=done?m.size:loadedParts.reduce((a,b)=>a+b,0);
    onProgress({loaded,total:m.size,done,source:allCached?'cache':'http'});
  };
  const progress=(index,n)=>{
    loadedParts[index]=Math.max(loadedParts[index],Math.min(n,m.parts[index].size));
    report();
  };
  async function load(index){
    const p=m.parts[index],url=new URL(p.file,urls.manifest).href;
    const target=result.subarray(index*PART_BYTES,index*PART_BYTES+p.size);
    let bytes,hit=await match(cache,url),failure;
    if(hit){
      try{bytes=await readPart(hit,p,n=>progress(index,n),partSignal,target);}
      catch(error){if(partSignal.aborted)throw error;await remove(cache,url);failure=error;}
    }
    if(!bytes){
      if(allCached){allCached=false;report(false,true);}
      for(let attempt=0;attempt<2&&!bytes;attempt++){
        partSignal.throwIfAborted();
        try{
          const response=await fetch(url,{signal:partSignal,cache:attempt||failure?'reload':'force-cache'});
          bytes=await readPart(response,p,n=>progress(index,n),partSignal,target);
          await storePart(cache,url,bytes,'application/octet-stream');
        }catch(error){if(partSignal.aborted)throw error;failure=error;}
      }
    }
    if(!bytes)throw new Error('Linux ISO part '+(index+1)+'/'+m.parts.length+': '+failure.message);
    progress(index,p.size);
  }
  async function reader(){
    try{
      while(!partSignal.aborted){
        const index=next++;
        if(index>=m.parts.length)return;
        await load(index);
      }
    }catch(error){
      if(!firstError)firstError=error;
      controller.abort(error);
    }
  }
  try{
    onProgress({loaded:0,total:m.size,done:false,source:'http'});
    // Keep an explicit serial path for comparison and troubleshooting.
    const count=Math.min(m.parts.length,parallelism===1?1:2);
    await Promise.all(Array.from({length:count},()=>reader()));
    signal?.throwIfAborted();
    if(firstError)throw firstError;
    partSignal.throwIfAborted();
  }finally{signal?.removeEventListener('abort',abort);}
  signal?.throwIfAborted();
  if(await sha256(result)!==m.sha256){
    for(const p of m.parts)await remove(cache,new URL(p.file,urls.manifest).href);
    await remove(cache,urls.manifest);
    throw new Error('Linux ISO checksum mismatch');
  }
  signal?.throwIfAborted();
  const options=optionsFromIso(result.buffer,desktop);
  await pruneOldSplitImages(cache,urls,m);
  report(true);
  return options;
}
