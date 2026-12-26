// Experimental 9P2000.L server. Only explicitly selected browser File objects
// are exposed, as regular read-only files. No directory or host path access.
const ENC=new TextEncoder(),DEC=new TextDecoder('utf-8',{fatal:true});
const MAX_MSIZE=262144,MAX_FILES=128,MAX_FIDS=4096,MAX_INFLIGHT=64;
const E={EIO:5,ENOENT:2,EBADF:9,EACCES:13,EBUSY:16,EEXIST:17,ENOTDIR:20,EISDIR:21,EINVAL:22,EMFILE:24,EROFS:30,ENOSYS:38,ENODATA:61,EPROTO:71,EOPNOTSUPP:95};
class P9Error extends Error{constructor(errno){super('9P errno '+errno);this.errno=errno;}}
const err=errno=>{throw new P9Error(errno);};
class Reader{
 constructor(bytes){this.bytes=bytes;this.view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);this.pos=0;}
 need(n){if(n<0||this.pos+n>this.bytes.length)err(E.EPROTO);}
 u8(){this.need(1);return this.view.getUint8(this.pos++);}
 u16(){this.need(2);const v=this.view.getUint16(this.pos,true);this.pos+=2;return v;}
 u32(){this.need(4);const v=this.view.getUint32(this.pos,true);this.pos+=4;return v;}
 u64(){this.need(8);const v=this.view.getBigUint64(this.pos,true);this.pos+=8;return v;}
 str(){let n=this.u16();this.need(n);let s;try{s=DEC.decode(this.bytes.subarray(this.pos,this.pos+n));}catch{err(E.EINVAL);}this.pos+=n;return s;}
 done(){if(this.pos!==this.bytes.length)err(E.EPROTO);}
}
class Writer{
 constructor(capacity=MAX_MSIZE){this.bytes=new Uint8Array(capacity);this.view=new DataView(this.bytes.buffer);this.pos=0;}
 need(n){if(this.pos+n>this.bytes.length)err(E.EPROTO);}
 u8(v){this.need(1);this.view.setUint8(this.pos++,v);return this;}
 u16(v){this.need(2);this.view.setUint16(this.pos,v,true);this.pos+=2;return this;}
 u32(v){this.need(4);this.view.setUint32(this.pos,v,true);this.pos+=4;return this;}
 u64(v){this.need(8);this.view.setBigUint64(this.pos,BigInt(v),true);this.pos+=8;return this;}
 raw(v){this.need(v.length);this.bytes.set(v,this.pos);this.pos+=v.length;return this;}
 str(s){const b=ENC.encode(s);return this.u16(b.length).raw(b);}
 qid(n){return this.u8(n.dir?0x80:0).u32(n.version).u64(n.id);}
 finish(){return this.bytes.subarray(0,this.pos);}
}
function response(type,tag,payload=new Uint8Array()){
 return new Writer(7+payload.length).u32(7+payload.length).u8(type).u16(tag).raw(payload).finish();
}
function errorResponse(tag,errno){return response(7,tag,new Writer(4).u32(errno).finish());}
const stamp=()=>Math.floor(Date.now()/1000);
function validName(s){return typeof s==='string'&&s!=='.'&&s!=='..'&&s.length>0&&ENC.encode(s).length<=255&&!/[\x00-\x1f\x7f/\\]/.test(s);}
const WRITE_OPS=new Set([14,16,18,20,26,32,70,72,74,76,118,122,126]);

export class Readonly9p {
 constructor(){
  this.root={dir:true,id:1n,version:1,time:stamp(),name:''};this.files=new Map();this.next=2n;
  this.fids=new Map();this.inflight=new Map();this.msize=MAX_MSIZE;this.closed=false;
  this.metrics={readRequests:0,bytesRead:0,maxRead:0,addedBytes:0,errors:0,requests:0};
 }
 addFiles(files){
  if(this.closed)throw Error('9P session closed');
  const pending=[],names=new Set(this.files.keys());let total=this.metrics.addedBytes;
  for(const file of files){
   if(!file||typeof file.slice!=='function'||!Number.isSafeInteger(file.size)||file.size<0)throw Error('Invalid local file');
   const name=file.name;
   if(!validName(name))throw Error('Unsupported file name: '+name);
   if(names.has(name))throw Error('A shared file already has this name: '+name);
   total+=file.size;if(!Number.isSafeInteger(total))throw Error('Share size exceeds the safe browser limit');
   names.add(name);pending.push(file);
  }
  if(names.size>MAX_FILES)throw Error('Share limited to '+MAX_FILES+' files');
  for(const file of pending){
   this.files.set(file.name,{dir:false,id:this.next++,version:1,time:Math.floor((Number.isFinite(file.lastModified)?file.lastModified:Date.now())/1000),file,name:file.name});
   this.metrics.addedBytes+=file.size;
  }
  if(pending.length){this.root.version=(this.root.version+1)>>>0;this.root.time=stamp();}
  return pending.map(f=>f.name);
 }
 // Temporary import sources use private random names. They do not appear
 // in the optional direct-access listing and are released after commit/abort.
 stageFile(file){
  if(this.closed||!file||typeof file.slice!=='function'||!Number.isSafeInteger(file.size)||file.size<0)throw Error('Invalid 9P import source');
  if(this.files.size>=MAX_FILES)throw Error('9P share is full');
  let name;do{name='.lab-import-'+Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');}while(this.files.has(name));
  const node={dir:false,id:this.next++,version:1,time:stamp(),file,name,staged:true};
  this.files.set(name,node);return name;
 }
 releaseStage(name){
  const node=this.files.get(name);if(!node?.staged)return;
  this.files.delete(name);node.released=true;node.file=null;
  for(const [id,f] of this.fids)if(f.node===node)this.fids.delete(id);
 }
 summary(){return {files:[...this.files.values()].filter(n=>!n.staged).length,bytes:this.metrics.addedBytes,readRequests:this.metrics.readRequests,bytesRead:this.metrics.bytesRead,maxRead:this.metrics.maxRead,errors:this.metrics.errors};}
 close(){this.closed=true;this.files.clear();this.fids.clear();this.inflight.clear();}
 fid(id){const f=this.fids.get(id);if(!f)err(E.EBADF);return f;}
 put(id,node,opened=false){
  if(this.fids.has(id))err(E.EEXIST);
  if(this.fids.size>=MAX_FIDS)err(E.EMFILE);
  this.fids.set(id,{node,opened});
 }
 async dispatch(type,r,tag){
  const w=new Writer(type===40?this.msize-7:256);
  switch(type){
   case 100:{const size=r.u32(),version=r.str();r.done();if(size<1024||version!=='9P2000.L')return w.u32(Math.min(size,MAX_MSIZE)).str('unknown').finish();
    this.msize=Math.min(size,MAX_MSIZE);this.fids.clear();return w.u32(this.msize).str('9P2000.L').finish();}
   case 104:{const fid=r.u32(),afid=r.u32();r.str();const aname=r.str();r.u32();r.done();
    if(afid!==0xffffffff||(aname!==''&&aname!=='/'))err(E.EACCES);this.put(fid,this.root);return w.qid(this.root).finish();}
   case 110:{const fid=r.u32(),nfid=r.u32(),n=r.u16();if(n>16)err(E.EINVAL);const names=[];for(let i=0;i<n;i++)names.push(r.str());r.done();
    const f=this.fid(fid);if(f.opened)err(E.EBUSY);let node=f.node;const walked=[];
    for(const name of names){if(!node.dir){if(!walked.length)err(E.ENOTDIR);break;}const next=name==='.'||name==='..'?this.root:this.files.get(name);if(!next){if(!walked.length)err(E.ENOENT);break;}node=next;walked.push(node);}
    if(walked.length===n){if(nfid===fid)this.fids.set(fid,{node,opened:false});else this.put(nfid,node);}
    w.u16(walked.length);for(const q of walked)w.qid(q);return w.finish();}
   case 12:case 112:{const f=this.fid(r.u32()),flags=type===12?r.u32():r.u8();r.done();if((flags&3)!==0||(type===112?(flags&0x50):(flags&(64|128|512|1024|0x400000))))err(E.EROFS);if(f.opened)err(E.EBUSY);f.opened=true;
    return w.qid(f.node).u32(this.msize-24).finish();}
   case 24:{const n=this.fid(r.u32()).node,mask=r.u64();r.done();const size=n.dir?0:n.file.size;
    w.u64(mask&0x7ffn).qid(n).u32(n.dir?0o40555:0o100444).u32(1001).u32(50).u64(n.dir?2:1).u64(0).u64(size).u64(4096).u64(Math.ceil(size/512));
    for(let i=0;i<3;i++)w.u64(n.time).u64(0);w.u64(0).u64(0).u64(0).u64(0);return w.finish();}
   case 116:{const f=this.fid(r.u32()),offset=r.u64(),requested=r.u32();r.done();if(!f.opened)err(E.EBADF);if(f.node.dir)err(E.EISDIR);
    const file=f.node.file,count=Math.min(requested,this.msize-11);if(offset>=BigInt(file.size)||!count)return w.u32(0).finish();
    const start=Number(offset),end=Math.min(file.size,start+count);let bytes;
    try{bytes=new Uint8Array(await file.slice(start,end).arrayBuffer());}catch{err(E.EIO);}
    if(bytes.length!==end-start)err(E.EIO);this.metrics.readRequests++;this.metrics.bytesRead+=bytes.length;this.metrics.maxRead=Math.max(this.metrics.maxRead,bytes.length);return new Writer(4+bytes.length).u32(bytes.length).raw(bytes).finish();}
   case 40:{const f=this.fid(r.u32()),offset=r.u64(),count=Math.min(r.u32(),this.msize-11);r.done();if(!f.opened)err(E.EBADF);if(!f.node.dir)err(E.ENOTDIR);const entries=[{...this.root,name:'.'},{...this.root,name:'..'},...[...this.files.values()].filter(n=>!n.staged)];
    if(offset>BigInt(entries.length))err(E.EINVAL);const content=new Writer(count);for(let i=Number(offset);i<entries.length;i++){const n=entries[i],len=24+ENC.encode(n.name).length;if(content.pos+len>count)break;content.qid(n).u64(i+1).u8(n.dir?4:8).str(n.name);}
    return w.u32(content.pos).raw(content.finish()).finish();}
   case 8:{this.fid(r.u32());r.done();const blocks=Math.ceil(this.metrics.addedBytes/4096);return w.u32(0x01021997).u32(4096).u64(blocks).u64(0).u64(0).u64(this.files.size+1).u64(0).u64(0).u32(255).finish();}
   case 120:{const id=r.u32();r.done();this.fids.delete(id);return w.finish();}
   case 50:{this.fid(r.u32());r.u32();r.done();return w.finish();}
   case 108:{const old=r.u16();r.done();if(old===tag)err(E.EINVAL);const running=this.inflight.get(old);if(running)await running;return w.finish();}
   case 30:err(E.ENODATA);
   case 22:err(E.EINVAL);
   default:err(WRITE_OPS.has(type)?E.EROFS:E.EOPNOTSUPP);
  }
 }
 handle9p=async(req,reply)=>{
  let tag=0xffff,completion,resolve,registered=false,replied=false;
  const send=bytes=>{if(!replied&&!this.closed){replied=true;reply(bytes);}};
  try{
   if(!(req instanceof Uint8Array)||req.length<7)err(E.EPROTO);
   const r=new Reader(req),size=r.u32(),type=r.u8();tag=r.u16();
   if(this.closed)err(E.EIO);
   if(size!==req.length||size>this.msize)err(E.EPROTO);
   if(this.inflight.has(tag)||this.inflight.size>=MAX_INFLIGHT)err(E.EBUSY);
   completion=new Promise(r=>{resolve=r;});this.inflight.set(tag,completion);registered=true;this.metrics.requests++;
   const payload=await this.dispatch(type,r,tag);
   send(response(type+1,tag,payload));
  }catch(e){this.metrics.errors++;send(errorResponse(tag,e instanceof P9Error?e.errno:E.EIO));}
  finally{if(registered){this.inflight.delete(tag);resolve();}}
 };
}
