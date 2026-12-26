import {checkTransfer} from './lab-files.js?v=61';

export const FOLDER_GUIDANCE='Zip the folder, import the archive, then unzip it in Linux.';
const MAX_ENTRIES=10000,MAX_DEPTH=32,MAX_PATH_BYTES=2048,MAX_NAME_BYTES=180;
const encoder=new TextEncoder();
const join=(a,b)=>a?a+'/'+b:b;
const folderError=message=>new Error(message+' '+FOLDER_GUIDANCE);

function validName(name,allowHidden=false){
 return typeof name==='string'&&name.length>0&&name!=='.'&&name!=='..'&&!name.startsWith('.lab-')&&
  (allowHidden||!name.startsWith('.'))&&!/[\x00-\x1f\x7f/\\]/.test(name)&&encoder.encode(name).length<=MAX_NAME_BYTES;
}
function validatePath(path){
 if(path&&(path.split('/').length>MAX_DEPTH||encoder.encode(path).length>MAX_PATH_BYTES))
  throw folderError('The folder tree is too deeply nested or has a long path.');
}

// The browser protects DataTransfer outside the drop handler. Capture entry
// objects and handle promises synchronously before doing any asynchronous work.
export function captureDrop(dataTransfer){
 const items=Array.from(dataTransfer?.items||[]).filter(item=>item.kind==='file');
 if(!items.length)return Array.from(dataTransfer?.files||[],file=>({kind:'file',file}));
 return items.map(item=>{
  try{
   const getEntry=item.getAsEntry||item.webkitGetAsEntry;
   const entry=getEntry?.call(item);
   if(entry)return {kind:'entry',entry};
  }catch{}
  let handlePromise=null,file=null;
  try{if(typeof item.getAsFileSystemHandle==='function')handlePromise=Promise.resolve(item.getAsFileSystemHandle()).catch(()=>null);}catch{}
  try{file=item.getAsFile();}catch{}
  return {kind:'fallback',handlePromise,file};
 });
}

function readEntryFile(entry){return new Promise((resolve,reject)=>entry.file(resolve,reject));}
function readEntryBatch(reader){return new Promise((resolve,reject)=>reader.readEntries(resolve,reject));}
async function resolveRoot(item){
 if(item.kind==='entry')return item.entry;
 if(item.kind==='fallback'&&item.handlePromise){const handle=await item.handlePromise;if(handle)return handle;}
 if(item.file)return item.file;
 throw folderError('The browser could not access the dropped item.');
}
const directory=node=>node.isDirectory===true||node.kind==='directory';
const file=node=>node.isFile===true||node.kind==='file'||(typeof node.slice==='function'&&typeof node.size==='number');
async function getFile(node){
 if(node.isFile)return readEntryFile(node);
 if(node.kind==='file'&&typeof node.getFile==='function')return node.getFile();
 return node;
}
async function* children(node,signal){
 try{
  if(node.isDirectory){
   const reader=node.createReader();
   // Chromium returns at most a batch of entries per call, so drain to EOF.
   while(true){
    checkTransfer(signal);const batch=await readEntryBatch(reader);
    if(!batch.length)return;
    for(const child of batch){checkTransfer(signal);yield child;}
   }
  }else{
   for await(const child of node.values()){checkTransfer(signal);yield child;}
  }
 }catch(err){
  checkTransfer(signal);throw folderError('Could not read folder '+node.name+'.');
 }
}

export async function planDroppedItems(items,{signal=null,path='',allowFolders=true,limit=Infinity,onScan=()=>{}}={}){
 const plans=[];let totalEntries=0;
 const count=()=>{checkTransfer(signal);if(++totalEntries>MAX_ENTRIES)throw folderError('Too many files and folders in one drop.');onScan(totalEntries);};
 for(const item of items){
  checkTransfer(signal);
  let root;
  try{root=await resolveRoot(item);}
  catch(err){if(signal?.aborted)checkTransfer(signal);throw folderError('The browser could not access the dropped item.');}
  const isDir=directory(root);
  if(!isDir){
   // Ordinary dropped files keep the existing per-file import behavior.
   if(!file(root))throw folderError('The browser could not read the dropped item.');
   count();let regular;
   try{regular=await getFile(root);if(item.kind==='fallback'&&root===item.file)await regular.slice(0,Math.min(1,regular.size)).arrayBuffer();}
   catch(err){throw folderError('The browser could not read '+(root.name||'the dropped item')+'.');}
   checkTransfer(signal);
   plans.push({kind:'file',name:regular.name,file:regular});
   continue;
  }
  if(!allowFolders)throw folderError('Folder drop is unavailable with this Linux image.');
  if(!validName(root.name))throw folderError('Unsupported folder name: '+root.name+'.');
  const plan={kind:'folder',name:root.name,ops:[],bytes:0,files:0,dirs:0};
  const seen=new Set();
  async function visit(node,parent){
   count();
   const name=node.name;
   if(!validName(name,!!parent))throw folderError('Unsupported name: '+name+'.');
   const relative=join(parent,name),absolute=join(path,relative);
   if(seen.has(relative))throw folderError('Duplicate entry: '+relative+'.');
   seen.add(relative);
   if(directory(node)){
    validatePath(absolute);
    plan.ops.push({kind:'directory',name,path:parent});plan.dirs++;
    for await(const child of children(node,signal))await visit(child,relative);
   }else if(file(node)){
    validatePath(join(path,parent));let regular;
    try{regular=await getFile(node);}catch(err){throw folderError('Could not read '+relative+'.');}
    checkTransfer(signal);
    if(!regular||regular.name!==name||!Number.isSafeInteger(regular.size)||regular.size<0)throw folderError('Invalid file entry: '+relative+'.');
    if(regular.size>limit)throw new Error('File exceeds the VM limit: '+relative);
    plan.bytes+=regular.size;if(!Number.isSafeInteger(plan.bytes))throw folderError('Folder is too large.');
    plan.ops.push({kind:'file',name,file:regular,path:parent});plan.files++;
   }else throw folderError('Unsupported entry: '+relative+'.');
  }
  await visit(root,'');plans.push(plan);
 }
 return plans;
}
