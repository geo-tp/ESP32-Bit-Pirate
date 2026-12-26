import {tools,helpSections,commandFilters} from './command-reference.js?v=64.3';
import {LEGACY_LIMIT,BLOB_LIMIT,limitLabel,TransferCancelledError,checkTransfer} from './lab-files.js?v=61';
import {captureDrop,planDroppedItems,FOLDER_GUIDANCE} from './drop-import.js?v=61';

const icon=path=>'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+path+'"/></svg>';
const fileIcon=icon('M5 3h9l5 5v13H5zM14 3v5h5');
const folderIcon=icon('M3 5h7l2 3h9v12H3z');
const copyIcon='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/></svg>';
const downloadIcon=icon('M12 3v13m-5-5 5 5 5-5M4 20h16');
const zipIcon=icon('M3 5h7l2 3h9v12H3zM12 10v7m-3-3 3 3 3-3');
const deleteIcon=icon('M3 6h18M9 6V3h6v3m3 0-1 15H7L6 6m6 4v7');
// Highlight editable template tokens, never fixed all-capital flags or
// environment variables. Copy and Insert still receive the original string.
const templateTokens=/\b(?:BAUD|DIRECTORY|INPUT|OUTPUT|FILE[12]?|COMMAND|BACKUP|FIRMWARE|RATE|CHANNELS|COUNT|MS|CAPTURE|DECODER|ADDRESS|SIZE|APP|PARTITIONS|LABEL|CHIP|LENGTH|RANGE|PART|SERIAL_PROGRAMMER|EEPROM|OFFSET|REMOTE|BUTTON|REPORT|IMAGE|PATH|NEW_IMAGE|TYPE|INDEX|ARCH|NAME|ENV|NODE|PROPERTY|SORTED|COPY|VALUE|OVERLAY|BASE|START|END|ARCHIVE|OLD|NEW|DIR[12]|MINE|THEIRS|LINE|SCRIPT)\b(?:\.[A-Za-z0-9]+)?/g;
function humanSize(n){return n>=1024*1024*1024?(n/1024/1024/1024).toFixed(1)+' GiB':n<1024?n+' B':n<1024*1024?(n/1024).toFixed(1)+' KiB':(n/1024/1024).toFixed(1)+' MiB';}
export function shellPath(name,path=""){return "'/home/tc/share/"+(path?path+"/"+name:String(name)).replace(/'/g,"'\\''")+"'";}

export function createWorkspacePanels({doc=document,status,onInsert,canInsert,storageBusy=()=>false,onControlsChanged=()=>{}}) {
 const $=id=>doc.getElementById(id);
 const aside=$('lab-side-pane'), filePanel=$('export-panel'), commandPanel=$('commands-panel');
 const crumbs=$('file-path'), list=$('export-list');
 const importButton=$('import-file'), refreshButton=$('export-refresh'), drop=$('file-drop');
 const toolSelector=$('command-tools'), compactSelector=$('command-tool-compact'), resultPane=$('command-results'), search=$('command-search');
 const importInput=$('import-input'),deleteDialog=$('delete-confirmation');
 let client=null,busy=false,listing=false,listingPromise=null,active='commands',fileSignature=null,selectedTool='linux',timer=null,currentPath='',generation=0;
 let commandInsertButtons=[],fileRows=new Map(),truncatedNote=null,listError=null;
 let activeSink=null,listActivityTimer=null,progressTimer=null,activeTransfer=null,filesStartupTimer=null;
 const cancelButton=$('file-progress-cancel'),clearButton=$('clear-saved-files');
 function showClearing(active){
  if(active){clearButton.setAttribute('aria-busy','true');clearButton.setAttribute('aria-label','Clearing files…');}
  else{clearButton.removeAttribute('aria-busy');clearButton.removeAttribute('aria-label');}
 }
 const exportUrls=new Map();
 const currentLimit=()=>client?.limit??LEGACY_LIMIT;
 const directSave=()=>typeof window.showSaveFilePicker==='function';
 const exportLimit=()=>directSave()?currentLimit():Math.min(currentLimit(),BLOB_LIMIT);
 function revokeExport(url){
  const timer=exportUrls.get(url);
  if(timer!==undefined)clearTimeout(timer);
  exportUrls.delete(url);
  URL.revokeObjectURL(url);
 }
 function releaseExports(){
  activeTransfer?.abort();activeTransfer=null;
  const sink=activeSink;activeSink=null;
  if(sink)try{Promise.resolve(sink.abort()).catch(()=>{});}catch{}
  for(const url of exportUrls.keys())revokeExport(url);
 }

 function feedback(message,error=false,tone=error?'error':'success'){
  // Successful transfers already have a status in the workspace header.
  // Keep actionable errors in the file pane as well.
  $('files-feedback').textContent=error?message:'';
  $('files-feedback').dataset.error=String(error);
  if(message)status(message,tone);
 }
 function controls(){
  const ready=!!client?.ready&&!client.failed&&!client.waiting&&!client.recovering;
  const connection=$('files-connection-status');
  const message=client?.recovering?'Reconnecting to Linux automatically…':client?.waiting?'Waiting for Linux… transfers resume when ready.':'';
  if(connection.textContent!==message)connection.textContent=message;
  const enabled=ready&&!busy&&!client.busy&&!storageBusy()&&(!client.pending||listing);
  const disable=(button,value)=>{if(button.disabled!==value)button.disabled=value;};
  disable(importButton,!enabled);disable(refreshButton,!enabled);
  if(drop.getAttribute('aria-disabled')!==String(!enabled))drop.setAttribute('aria-disabled',String(!enabled));
  const folderSupport=!!client?.ready&&client.folderImportSupported;
  $('file-drop-label').textContent=folderSupport?'Drop files or folders here':'Drop files here';
  drop.setAttribute('aria-label',folderSupport?'Import files by selection or drop files or folders':'Import files by selection or drag and drop');

  for(const button of list.querySelectorAll('button[data-export]'))disable(button,!enabled||button.dataset.oversize==='true');
  for(const button of list.querySelectorAll('button[data-folder]'))disable(button,!enabled);
  for(const button of list.querySelectorAll('button[data-delete]'))disable(button,!enabled||button.dataset.available!=='true');
  for(const button of crumbs.querySelectorAll('button'))disable(button,!enabled);
  const allowInsert=canInsert();
  for(const button of commandInsertButtons)disable(button,!allowInsert);
  onControlsChanged();
 }
 // The passive directory read shares the same guest channel as transfers.
 // Keep controls usable while it runs; an explicit action reserves the channel
 // and waits for that read rather than competing with it.
 function canAct(){
  return !!client?.ready&&!client.failed&&!client.waiting&&!client.recovering&&!busy&&!client.busy&&!storageBusy()&&(!client.pending||listing);
 }
 async function waitForList(epoch,transferClient){
  if(listingPromise)await listingPromise;
  if(epoch!==generation||client!==transferClient)return false;
  if(transferClient.failed||transferClient.waiting||transferClient.recovering||transferClient.pending||transferClient.busy)
   throw new Error('File connection busy or unavailable. Please retry.');
  return true;
 }
 function selectPanel(panel){
  active=panel;
  aside.hidden=false;
  filePanel.hidden=panel!=='files';
  commandPanel.hidden=panel!=='commands';
  $('tab-files').setAttribute('aria-selected',String(panel==='files'));
  $('tab-commands').setAttribute('aria-selected',String(panel==='commands'));
  if(panel==='files')refresh(false);else renderCommands();
 }
 $('tab-files').onclick=()=>selectPanel('files');
 $('tab-commands').onclick=()=>selectPanel('commands');
 $('tab-files').addEventListener('keydown',e=>{if(e.key==='ArrowLeft'){e.preventDefault();selectPanel('commands');$('tab-commands').focus();}});
 $('tab-commands').addEventListener('keydown',e=>{if(e.key==='ArrowRight'){e.preventDefault();selectPanel('files');$('tab-files').focus();}});
 function create(tag,cls,value) {
  const node=doc.createElement(tag);if(cls)node.className=cls;if(value!==undefined)node.textContent=value;return node;
 }
 function renderPath(){
  const parts=currentPath?currentPath.split('/'):[];
  crumbs.replaceChildren();
  for(let i=0;i<=parts.length;i++){
   if(i)crumbs.append(create('span','lab-path-separator','/'));
   const button=create('button','lab-path-segment',i?parts[i-1]:'~/share');
   button.type='button';button.title=i?parts.slice(0,i).join('/'):'Shared folder';
   if(i===parts.length)button.setAttribute('aria-current','location');
   button.onclick=()=>navigate(parts.slice(0,i).join('/'));
   crumbs.append(button);
  }
  crumbs.scrollLeft=crumbs.scrollWidth;
  controls();
 }
 // A short request needs no spinner or placeholder. For longer explicit
 // loads keep the existing listing and its geometry visible until the result.
 function startListActivity(){
  stopListActivity();
  listActivityTimer=setTimeout(()=>{
   listActivityTimer=null;refreshButton.classList.add('is-loading');
   refreshButton.setAttribute('aria-busy','true');
  },140);
 }
 function stopListActivity(){
  clearTimeout(listActivityTimer);listActivityTimer=null;
  refreshButton.classList.remove('is-loading');refreshButton.removeAttribute('aria-busy');
 }
 async function navigate(path){
  if(path===currentPath||!canAct())return;
  const epoch=generation,transferClient=client;
  busy=true;controls();
  try{
   if(!await waitForList(epoch,transferClient))return;
   startListActivity();
   const result=await transferClient.list(path);
   if(epoch!==generation||client!==transferClient)return;
   // Commit the new path and rows together, not a flashing empty list
   // while the request is still in flight. Failed navigation stays put.
   currentPath=path;fileSignature=null;listError=null;feedback('');
   fileRows.clear();truncatedNote=null;renderPath();
   applyListing(result,path);
  }catch(err){if(epoch===generation)feedback('Files: '+err.message,true);}
  finally{if(epoch===generation){stopListActivity();busy=false;controls();}}
 }
 function empty(title,message,icon='⌁'){
  const wrap=create('div','lab-files-empty');
  const symbol=create('span',icon==='⌛'?'lab-files-spinner':null,icon==='⌛'?'':icon);symbol.setAttribute('aria-hidden','true');
  wrap.append(symbol,create('strong',null,title),create('small',null,message));
  fileRows.clear();truncatedNote=null;list.replaceChildren(wrap);
 }
 function beginTransfer(){
  const controller=new AbortController();activeTransfer=controller;
  cancelButton.disabled=false;cancelButton.textContent='Cancel';
  return controller;
 }
 cancelButton.onclick=()=>{
  if(!activeTransfer||activeTransfer.signal.aborted||cancelButton.disabled)return;
  activeTransfer.abort();cancelButton.disabled=true;cancelButton.textContent='Cancelling…';
  $('file-progress-text').textContent='Cancelling transfer…';status('Cancelling transfer…','busy');
 };
 function revealProgress(){
  if(!$('file-progress').hidden||progressTimer!==null)return;
  // Tiny imports/downloads can finish between two paints. Suppress that
  // flash; longer operations get the existing progress bar smoothly.
  progressTimer=setTimeout(()=>{progressTimer=null;$('file-progress').hidden=false;},160);
 }
 function showProgress(label,n,total){
  if(activeTransfer?.signal.aborted)return;
  const percent=total?Math.round(n/total*100):100;
  const text=label+' · '+percent+'%';
  if($('file-progress-meter').value!==percent)$('file-progress-meter').value=percent;
  if($('file-progress-text').textContent!==text)$('file-progress-text').textContent=text;
  status(text,'busy');revealProgress();
 }
 function showZipProgress(name,info){
  if(activeTransfer?.signal.aborted)return;
  const text='Preparing '+name+' · '+humanSize(info.processed||0)+' · '+(info.entries||0)+' items';
  if($('file-progress-meter').hasAttribute('value'))$('file-progress-meter').removeAttribute('value');
  if($('file-progress-text').textContent!==text)$('file-progress-text').textContent=text;
  status(text,'busy');revealProgress();
 }
 function showScanProgress(entries){
  if(activeTransfer?.signal.aborted)return;
  const text='Reading dropped items'+(entries?' · '+entries+' items':'')+'…';
  $('file-progress-meter').removeAttribute('value');
  if($('file-progress-text').textContent!==text)$('file-progress-text').textContent=text;
  status(text,'busy');revealProgress();
 }
 function endProgress(){clearTimeout(progressTimer);progressTimer=null;$('file-progress').hidden=true;activeTransfer=null;cancelButton.disabled=true;cancelButton.textContent='Cancel';}
 async function copy(value) {
  try {
    await navigator.clipboard.writeText(value);status('Copied to clipboard');
  }catch{
    // A localhost/non-secure browser may deny the asynchronous clipboard API.
    const textarea=create('textarea');textarea.value=value;
    textarea.style.cssText='position:fixed;left:-2000px;top:0;';
    doc.body.append(textarea);textarea.select();
    const copied=doc.execCommand?.('copy');textarea.remove();
    if(!copied){window.prompt('Copy the text below',value);}
    else status('Copied to clipboard');
  }
 }
 function makeFileRow(entry,selectedPath){
  const directory=entry.type==='directory';
  const row=create('div','lab-file-row'+(directory?' lab-directory-row':''));
  const icon=create('span','lab-file-icon');icon.innerHTML=directory?folderIcon:fileIcon;
  const name=create(directory?'button':'span',directory?'lab-directory-name lab-file-name':'lab-file-name',entry.name);name.title=entry.name;
  const childPath=selectedPath?selectedPath+'/'+entry.name:entry.name;
  if(directory){
   name.type='button';name.dataset.folder='';name.onclick=()=>navigate(childPath);
   row.onclick=event=>{if(!event.target.closest('button'))navigate(childPath);};
  }
  const size=create('small','lab-file-size');
  const path=create('button','lab-quiet-button lab-file-copy');path.innerHTML=copyIcon;
  path.title='Copy Linux path';path.setAttribute('aria-label','Copy path of '+entry.name);
  path.onclick=()=>copy(shellPath(entry.name,selectedPath));
  const action=create('button','lab-quiet-button');
  const remove=create('button','lab-quiet-button lab-file-delete');
  remove.type='button';remove.innerHTML=deleteIcon;remove.dataset.delete='';
  remove.title='Delete '+entry.name;remove.setAttribute('aria-label','Delete '+entry.name);
  const state={row,size,action,remove,entry:null};
  remove.onclick=()=>deleteFile(state.entry,selectedPath);
  if(directory){
   action.innerHTML=zipIcon;action.dataset.export='';action.title='Download folder as ZIP';
   action.setAttribute('aria-label','Download '+entry.name+' as ZIP');action.onclick=()=>exportFile(state.entry,selectedPath);
  }else{
   action.innerHTML=downloadIcon;action.dataset.export='';action.setAttribute('aria-label','Export '+entry.name);
   action.onclick=()=>exportFile(state.entry,selectedPath);
  }
  row.append(icon,name,size,path);
  row.append(action,remove);
  return state;
 }
 function updateFileRows(entries,selectedPath,truncated){
  $('file-delete-compatibility').hidden=!entries.some(entry=>typeof entry.identity!=='string'||!entry.identity);
  if(!entries.length){
   empty('Folder is empty','Import files or save them here in Linux.');
   return;
  }
  if(!fileRows.size)list.replaceChildren();
  const keys=new Set(entries.map(entry=>JSON.stringify([entry.type,entry.name])));
  for(const [key,state] of fileRows)if(!keys.has(key)){state.row.remove();fileRows.delete(key);}
  // Reuse unchanged nodes (including the focused button) instead of replacing
  // the list whenever a single file appears or its size changes.
  let cursor=list.firstElementChild;
  for(const entry of entries){
   const key=JSON.stringify([entry.type,entry.name]);
   let state=fileRows.get(key);
   if(!state){
    state=makeFileRow(entry,selectedPath);fileRows.set(key,state);
    state.row.classList.add('lab-file-row-enter');
    const appeared=state.row;setTimeout(()=>appeared.classList.remove('lab-file-row-enter'),220);
   }
   if(!state.entry||state.entry.size!==entry.size){
    const directory=entry.type==='directory';
    state.size.textContent=directory?'Folder':humanSize(entry.size);

   }
   if(entry.type!=='directory'){
    state.action.dataset.oversize=String(entry.size>exportLimit());
    state.action.title=entry.size>currentLimit()?'Exceeds the '+limitLabel(currentLimit())+' storage limit':
     entry.size>exportLimit()?'Exports over 1 GiB require direct file saving (Chrome or Edge)':'Export '+entry.name;
   }
   state.entry=entry;
   const canDelete=typeof entry.identity==='string'&&entry.identity.length>0;
   if(state.remove.dataset.available!==String(canDelete))state.remove.dataset.available=String(canDelete);
   const deleteTitle=canDelete?'Delete '+entry.name:'Delete requires the V31 Linux image';
   if(state.remove.title!==deleteTitle)state.remove.title=deleteTitle;
   if(state.row!==cursor)list.insertBefore(state.row,cursor);
   cursor=state.row.nextElementSibling;
  }
  if(truncated){
   if(!truncatedNote)truncatedNote=create('p','lab-files-note','Showing first 512 entries.');
   if(truncatedNote!==list.lastElementChild)list.append(truncatedNote);
  }else if(truncatedNote){truncatedNote.remove();truncatedNote=null;}
 }
 function resetCapacity(){
  const capacity=$('file-capacity'),exportBadge=$('file-export-limit');
  if(capacity){capacity.textContent='Checking storage…';delete capacity.dataset.storage;capacity.removeAttribute('title');}
  if(exportBadge){exportBadge.hidden=true;exportBadge.textContent='';exportBadge.removeAttribute('title');}
 }
 function applyListing(result,selectedPath){
  const entries=result.files||[];
  const capacity=$('file-capacity'),exportBadge=$('file-export-limit');
  if(capacity&&Number.isFinite(result.available)){
   // Round free space down, and keep detailed limits available on hover.
   const available=Math.max(0,result.available);
   const rounded=available>=1024*1024?Math.floor(available/(1024*1024))*(1024*1024):available;
   const disk=client?.storage==='disk',kind=disk?'Disk':'RAM';
   const text=kind+' · '+humanSize(rounded)+' free';
   if(capacity.textContent!==text)capacity.textContent=text;
   if(capacity.dataset.storage!==(disk?'disk':'ram'))capacity.dataset.storage=disk?'disk':'ram';
   const detail=(disk?'Browser disk':'VM RAM storage')+' · '+humanSize(rounded)+' available · individual file limit '+limitLabel(currentLimit());
   if(capacity.title!==detail)capacity.title=detail;
   if(exportBadge){
    const limited=!directSave()&&currentLimit()>BLOB_LIMIT;
    const label=limited?'Export ≤ 1 GiB':'';
    if(exportBadge.textContent!==label)exportBadge.textContent=label;
    if(exportBadge.hidden===limited)exportBadge.hidden=!limited;
    if(limited)exportBadge.title='Exports over 1 GiB require a browser with direct file saving.';
    else exportBadge.removeAttribute('title');
   }
  }
  const signature=JSON.stringify([selectedPath,entries,!!result.truncated,currentLimit(),exportLimit()]);
  if(listError){if($('files-feedback').textContent===listError)feedback('');listError=null;}
  if(signature===fileSignature)return;
  updateFileRows(entries,selectedPath,result.truncated);
  fileSignature=signature;
 }
 function refresh(showActivity=false){
  if(listingPromise)return listingPromise;
  if(!client?.ready||client.failed||client.waiting||client.recovering||busy||client.busy||client.pending||storageBusy())return Promise.resolve();
  const epoch=generation,selectedPath=currentPath,listingClient=client;
  listing=true;
  if(showActivity)startListActivity();
  const request=(async()=>{
   try{
    const result=await listingClient.list(selectedPath);
    if(epoch!==generation||selectedPath!==currentPath)return;
    applyListing(result,selectedPath);
   }catch(err){
    if(epoch!==generation)return;
    const message='Files: '+err.message;
    if(fileSignature===null&&listError!==message)empty('Cannot read shared folder',err.message,'!');
    if(listError!==message){listError=message;feedback(message,true);}
   }finally{
    if(epoch===generation){if(showActivity)stopListActivity();listing=false;listingPromise=null;controls();}
   }
  })();
  listingPromise=request;
  controls();
  return request;
 }
 async function importFiles(selected,dropped=false){
  if(!selected.length)return;
  // USB/terminal resize can momentarily occupy the file channel while the
  // native file picker is open. Do not silently drop the user's selection.
  const selectionEpoch=generation,selectionClient=client;
  if(!canAct()){
   const until=Date.now()+2500;
   while(!canAct()&&Date.now()<until&&selectionEpoch===generation&&client===selectionClient&&!busy&&!client?.busy&&!client?.failed)
    await new Promise(resolve=>setTimeout(resolve,35));
   if(selectionEpoch!==generation||client!==selectionClient)return;
   if(!canAct()){feedback('File connection busy. Please retry the import.',true);return;}
  }
  const path=currentPath,epoch=generation,transferClient=client;
  const joined=relative=>relative?(path?path+'/'+relative:relative):path;
  busy=true;feedback('');controls();const errors=[];let imported=0,folders=0,partial=0,cancelled=false;
  const controller=beginTransfer(),signal=controller.signal;
  const current=()=>epoch===generation&&client===transferClient;
  try{
   if(!await waitForList(epoch,transferClient))return;
   let plans;
   if(dropped){
    showScanProgress(0);
    plans=await planDroppedItems(selected,{signal,path,allowFolders:transferClient.folderImportSupported,
       limit:currentLimit(),onScan:entries=>{if(current()&&(entries===1||entries%20===0))showScanProgress(entries);}});
   }else plans=selected.map(file=>({kind:'file',name:file.name,file}));
   for(const plan of plans){
    if(!current())return;
    if(signal.aborted){cancelled=true;break;}
    cancelButton.disabled=false;cancelButton.textContent='Cancel';
    if(plan.kind==='folder'){
     let created=0,completed=0,completedBytes=0,folderComplete=false;
     try{
      const info=await transferClient.list(path);checkTransfer(signal);
      if(Number.isFinite(info.available)&&plan.bytes>info.available)throw new Error('Not enough VM space for the folder ('+humanSize(plan.bytes)+'). Free space and retry.');
      const progress=(label,n)=>{
       if(current())showProgress(label,plan.bytes?completedBytes+n:completed+created,plan.bytes||plan.ops.length);
      };
      for(const op of plan.ops){
       if(!current())return;
       checkTransfer(signal);cancelButton.disabled=false;cancelButton.textContent='Cancel';
       const label='Importing '+plan.name+' · '+(completed+created+1)+'/'+plan.ops.length;
       progress(label,0);
       if(op.kind==='directory'){
        await transferClient.mkdirForImport(op.name,joined(op.path),signal);created++;
       }else{
        await transferClient.upload(op.file,n=>progress(label,n),joined(op.path),signal,()=>{if(current()){cancelButton.disabled=true;cancelButton.textContent='Finishing…';}},true);
        completed++;completedBytes+=op.file.size;imported++;
       }
      }
      folderComplete=true;folders++;
     }catch(err){
      if(err instanceof TransferCancelledError||signal.aborted)cancelled=true;
      else errors.push(plan.name+': '+(['NotFoundError','NotReadableError','SecurityError'].includes(err.name)?'Could not read one of the files. '+FOLDER_GUIDANCE:err.message));
     }finally{
      if(!folderComplete&&(created||completed)){partial++;}
     }
     if(cancelled||transferClient.failed)break;
    }else{
     const file=plan.file;
     try{
      if(file.size>currentLimit())throw new Error('File exceeds the '+limitLabel(currentLimit())+' storage limit');
      showProgress('Importing '+file.name,0,file.size);
      await transferClient.upload(file,(n,total)=>{if(current())showProgress('Importing '+file.name,n,total);},path,signal,()=>{if(current()){cancelButton.disabled=true;cancelButton.textContent='Finishing…';}});imported++;
     }catch(err){
      if(err instanceof TransferCancelledError||signal.aborted){cancelled=true;break;}
      const note=dropped&&['NotFoundError','NotReadableError','SecurityError'].includes(err.name)?'Could not read the dropped item. '+FOLDER_GUIDANCE:err.message;
      errors.push(file.name+': '+note);if(transferClient.failed)break;
     }
    }
   }
   if(!current())return;
   const summary=[imported?imported+' file'+(imported===1?'':'s'):null,folders?folders+' folder'+(folders===1?'':'s'):null].filter(Boolean).join(' · ');
   const incomplete=partial?' · '+partial+' partial folder'+(partial===1?'':'s')+' kept; you can delete or complete them':'';
   const details=errors.slice(0,5).join(' · ')+(errors.length>5?' · '+(errors.length-5)+' more errors':'');
   if(cancelled){feedback((summary?summary+' imported · ':'')+'Import cancelled'+incomplete+(details?' · '+details:''),!!details||!!partial,details?'error':'warning');return;}
   feedback(details?(summary?summary+' imported · ':'')+details+incomplete:(summary||'No files')+' imported into ~/share'+(path?'/'+path:''),!!details);
  }catch(err){
   if(current()){
    if(err instanceof TransferCancelledError||signal.aborted)feedback('Import cancelled',false,'warning');
    else feedback('Import: '+err.message,true);
   }
  }finally{if(current()){busy=false;endProgress();controls();await refresh(true);}}
 }
 async function clearAll(afterClear){
  if(!canAct()||!client.clearAllSupported)return;
  const epoch=generation,transferClient=client;
  busy=true;showClearing(true);feedback('');controls();
  try{
   if(!await waitForList(epoch,transferClient))return;
   status('Clearing files…','busy');
   await transferClient.clearAll();
   await afterClear?.();
   if(epoch===generation)feedback('All shared files cleared');
  }catch(err){if(epoch===generation)feedback('Clear files: '+err.message,true);}
  finally{
   if(epoch===generation){
    showClearing(false);currentPath='';fileSignature=null;renderPath();busy=false;controls();await refresh(true);
   }
  }
 }
 async function deleteFile(entry,path){
  if(path!==currentPath||!canAct()||!entry?.identity||deleteDialog.open)return;
  const epoch=generation,transferClient=client,folder=entry.type==='directory';
  $('delete-title').textContent=folder?'Delete folder?':'Delete file?';
  $('delete-filename').textContent=entry.name;
  $('delete-description').textContent=folder?'Permanently delete this folder and all its contents from Linux?':'Permanently remove this file from Linux?';
  deleteDialog.returnValue='cancel';
  const confirmed=await new Promise(resolve=>{
   deleteDialog.addEventListener('close',()=>resolve(deleteDialog.returnValue==='delete'),{once:true});
   deleteDialog.showModal();
  });
  if(!confirmed||epoch!==generation||path!==currentPath||client!==transferClient||!canAct())return;
  busy=true;feedback('');controls();
  try{
   if(!await waitForList(epoch,transferClient))return;
   status('Deleting '+entry.name+'…','busy');
   await transferClient.remove(entry.name,path,entry.type,entry.identity);
   if(epoch===generation)feedback('Deleted '+entry.name);
  }catch(err){if(epoch===generation)feedback('Delete: '+err.message,true);}
  finally{if(epoch===generation){busy=false;controls();await refresh(true);}}
 }
 async function exportFile(entry,path){
  if(path!==currentPath||!canAct()||entry.size>exportLimit())return;
  const epoch=generation,transferClient=client;
  const folder=entry.type==='directory',filename=entry.name+(folder?'.zip':'');
  let skipped=0;
  busy=true;feedback('');controls();
  const controller=beginTransfer(),signal=controller.signal;
  let sink=null;
  try{
   // For large files, save straight to disk where the browser supports it.
   // Request the picker before any asynchronous VM operation (user gesture).
   if((folder||entry.size>=128*1024*1024)&&directSave()){
    try{
     const handle=await window.showSaveFilePicker({suggestedName:filename});
     if(epoch!==generation)return;
     sink=await handle.createWritable();
     if(epoch!==generation){await sink.abort();return;}
     activeSink=sink;
    }catch(error){
     if(error.name==='AbortError')return;
     if(error.name!=='SecurityError'&&error.name!=='NotSupportedError')throw error;
    }
   }
   if(!sink&&!folder&&entry.size>BLOB_LIMIT)throw new Error('Exports over 1 GiB require direct file saving. Use Chrome or Edge on HTTPS or localhost.');
   if(!await waitForList(epoch,transferClient)){if(sink)await sink.abort();return;}
   checkTransfer(signal);
   const prepare=folder?info=>{
    if(epoch!==generation)return;
    skipped=info.skipped||0;
    showZipProgress(filename,info);
   }:null;
   if(folder)showZipProgress(filename,{processed:0,entries:0});
   else showProgress('Exporting '+filename,0,entry.size);
   const data=await transferClient.download(entry.name,(n,total)=>{if(epoch===generation)showProgress('Exporting '+filename,n,total);},path,sink,prepare,signal);
   if(epoch!==generation){if(sink)await sink.abort();return;}
   checkTransfer(signal);
   cancelButton.disabled=true;cancelButton.textContent='Finishing…';
   if(sink){
    // At this point every byte has been written. Let a requested commit
    // finish even if the user navigates away while the browser closes it.
    if(activeSink===sink)activeSink=null;
    await sink.close();sink=null;
   }
   else{
    const blob=data instanceof Blob?data:new Blob([data],{type:'application/octet-stream'});
    const url=URL.createObjectURL(blob);
    exportUrls.set(url,setTimeout(()=>revokeExport(url),120000));
    const a=create('a');a.href=url;a.download=filename;doc.body.append(a);a.click();a.remove();
   }
   if(epoch===generation)feedback('Exported '+filename+(skipped?' · '+skipped+' links or special entries skipped':''),false,skipped?'warning':'success');
  }catch(err){
   let sinkCleanupError=null;
   if(sink)try{await sink.abort();}catch(error){sinkCleanupError=error;}
   if(epoch===generation){
    const cancelled=err instanceof TransferCancelledError;
    if(cancelled&&sinkCleanupError)feedback('Export stopped; browser could not confirm the save was discarded.',true);
    else feedback(cancelled?'Export cancelled':'Export: '+err.message,!cancelled,cancelled?'warning':'error');
   }
  }finally{
   if(activeSink===sink)activeSink=null;
   if(epoch===generation){busy=false;endProgress();controls();}
  }
 }
 importButton.onclick=()=>importInput.click();
 importInput.onchange=e=>{const selected=Array.from(e.target.files||[]);e.target.value='';importFiles(selected);};
 refreshButton.onclick=()=>refresh(true);
 drop.onclick=()=>{if(drop.getAttribute('aria-disabled')==='false')importInput.click();};
 drop.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();drop.click();}});
 filePanel.addEventListener('dragover',e=>{e.preventDefault();if(!importButton.disabled)drop.classList.add('dragging');});
 filePanel.addEventListener('dragleave',e=>{if(!filePanel.contains(e.relatedTarget))drop.classList.remove('dragging');});
 filePanel.addEventListener('drop',e=>{e.preventDefault();drop.classList.remove('dragging');if(!importButton.disabled)importFiles(captureDrop(e.dataTransfer),true);});

 function currentTools(){return tools;}
 function makeCommand(command,description) {
  const card=create('article','lab-command-card');
  const code=create('code'),note=create('p',null,description);
  let cursor=0;
  for(const match of command.matchAll(templateTokens)){
   code.append(doc.createTextNode(command.slice(cursor,match.index)),create('span','lab-command-variable',match[0]));
   cursor=match.index+match[0].length;
  }
  code.append(doc.createTextNode(command.slice(cursor)));
  const actions=create('div','lab-command-card-actions');
  const copyButton=create('button','lab-quiet-button','Copy');
  copyButton.onclick=()=>copy(command);
  const insert=create('button','lab-quiet-button','Insert');
  insert.disabled=!canInsert();
  insert.title='Insert into the Linux console without executing';
  insert.onclick=()=>{if(canInsert())onInsert(command);};
  commandInsertButtons.push(insert);
  actions.append(copyButton,insert);card.append(code,note,actions);return card;
 }
 const categories=['Hardware','Firmware & files','System & utilities'];
 const allToolsId='all';
 function selectTool(id){
  selectedTool=id;renderCommands();resultPane.scrollTop=0;
 }
 compactSelector.onchange=()=>selectTool(compactSelector.value);
 function buildToolControls(){
  if(compactSelector.options.length)return;
  const allOption=create('option',null,'All tools');allOption.value=allToolsId;compactSelector.append(allOption);
  $('command-filter-all').onclick=()=>selectTool(allToolsId);
  for(const category of categories){
   const group=create('optgroup');group.label=category;
   const categoryBox=create('div','lab-command-category');
   categoryBox.append(create('span','lab-command-category-label',category));
   const buttons=create('div','lab-command-category-buttons');
   for(const filter of commandFilters(category)){
    const option=create('option',null,filter.label);option.value=filter.id;group.append(option);
    const button=create('button',null,filter.label);button.type='button';button.dataset.tool=filter.id;
    if(filter.toolIds.length>1){
     const names=filter.toolIds.map(id=>tools.find(t=>t.id===id)?.label).filter(Boolean).join(' · ');
     button.title=names;button.setAttribute('aria-label',filter.label+': '+names);
     option.title=names;
    }
    button.onclick=()=>selectTool(filter.id);buttons.append(button);
   }
   compactSelector.append(group);categoryBox.append(buttons);toolSelector.append(categoryBox);
  }
 }
 function toolHeader(t,container,full){
  const title=create('div','lab-command-title-row');
  title.append(create('strong',null,t.title));
  if(t.projects?.length){
   const links=create('span','lab-command-projects');
   for(const project of t.projects){const link=create('a','lab-command-project',project.label+' ↗');link.href=project.url;link.target='_blank';link.rel='noopener noreferrer';link.setAttribute('aria-label','Open '+project.label+' project in a new tab');links.append(link);}
   title.append(links);
  }else if(t.website){const link=create('a','lab-command-project','Project ↗');link.href=t.website;link.target='_blank';link.rel='noopener noreferrer';link.setAttribute('aria-label','Open '+t.label+' project in a new tab');title.append(link);}
  container.append(title);
  if(!full)return;
  if(t.badges?.length){
   const badges=create('div','lab-command-meta');
   for(const badge of t.badges)badges.append(create('span','lab-command-meta-tag',badge));
   container.append(badges);
  }
  container.append(create('p','lab-command-intro',t.description));
 }
 function placeholderLegend(){
  const legend=create('p','lab-command-placeholder');
  legend.title='Replace highlighted values. Filenames are case-sensitive; use exact names relative to ~/share. Quote names containing spaces.';
  legend.append(create('span','lab-command-variable','FILE'),doc.createTextNode(' · Exact filename · ~/share'));
  return legend;
 }
 function renderGroups(groups,container){
  for(const group of groups){
   const changes=/program|erase|maintain|edit a copy|create & update/i.test(group.title);
   container.append(create('h3','lab-command-group'+(changes?' lab-command-group-change':''),group.title));
   for(const [command,desc] of group.commands)container.append(makeCommand(command,desc));
  }
 }
 // Search actual installed help without turning its flags into executable
 // templates. Globally, help stays collapsed below curated commands.
 function matchHelp(t,tokens){
  return helpSections(t).flatMap(section=>{
   if(!tokens.length||tokens.every(token=>section.label.toLowerCase().includes(token)))return [section];
   const lines=section.text.split('\n'),keep=new Set();
   lines.forEach((line,i)=>{if(tokens.every(token=>line.toLowerCase().includes(token))){keep.add(i);if(i)keep.add(i-1);if(i+1<lines.length)keep.add(i+1);}});
   return keep.size?[{label:section.label,text:lines.filter((_,i)=>keep.has(i)).join('\n')}]:[];
  });
 }
 function helpDetail(section,expanded){
  const detail=create('details','lab-help-details lab-help-section');detail.open=expanded;
  detail.append(create('summary',null,section.label));
  const populate=()=>{if(!detail.querySelector('pre'))detail.append(create('pre','lab-help-text',section.text));};
  if(expanded)populate();
  else detail.addEventListener('toggle',()=>{if(detail.open)populate();});
  return detail;
 }
 function appendHelp(sections,container,label,expanded){
  if(!sections.length)return;
  const details=create('details','lab-help-details lab-help-catalog');
  details.open=expanded;
  details.append(create('summary',null,label));
  for(const section of sections)details.append(helpDetail(section,expanded));
  container.append(details);
 }
 function renderCommands(){
  const choices=currentTools();
  const filters=categories.flatMap(commandFilters);
  const filter=filters.find(f=>f.id===selectedTool);
  if(selectedTool!==allToolsId&&!filter)selectedTool=allToolsId;
  buildToolControls();
  compactSelector.value=selectedTool;
  $('command-filter-all').setAttribute('aria-pressed',String(selectedTool===allToolsId));
  for(const button of toolSelector.querySelectorAll('button[data-tool]')){
   button.setAttribute('aria-pressed',String(button.dataset.tool===selectedTool));
  }
  const global=selectedTool===allToolsId;
  const query=search.value.trim().toLowerCase(),tokens=query.split(/\s+/).filter(Boolean);
  const scoped=global?choices:filter.toolIds.map(id=>choices.find(t=>t.id===id)).filter(Boolean);
  const family=!global&&scoped.length>1;
  const matches=scoped.map(t=>{
   const match=([c,d])=>!tokens.length||tokens.every(token=>(t.label+' '+t.title+' '+c+' '+d).toLowerCase().includes(token));
   const groups=t.groups.map(group=>({...group,commands:group.commands.filter(match)})).filter(group=>group.commands.length);
   return {t,groups,count:groups.reduce((sum,g)=>sum+g.commands.length,0),sections:matchHelp(t,tokens)};
  });
  const count=matches.reduce((sum,result)=>sum+result.count,0);
  const helpCount=matches.reduce((sum,result)=>sum+result.sections.length,0);
  commandInsertButtons=[];resultPane.replaceChildren();
  if(global||family||query){
   const summary=create('p','lab-command-result-summary',count+' command'+(count===1?'':'s')+((global||family)?' · '+matches.filter(result=>result.count).length+' tool'+(matches.filter(result=>result.count).length===1?'':'s'):'')+(query&&helpCount?' · '+helpCount+' help match'+(helpCount===1?'':'es'):''));
   summary.setAttribute('role','status');resultPane.append(summary);
  }
  const hasVariables=matches.some(result=>result.groups.some(group=>group.commands.some(([command])=>[...command.matchAll(templateTokens)].length)));
  if(family){
   if(hasVariables)resultPane.append(placeholderLegend());
   for(const {t,groups,count,sections} of matches){
    if(!count&&!sections.length&&query)continue;
    const container=create('section','lab-command-tool-section');container.dataset.tool=t.id;
    toolHeader(t,container,true);
    renderGroups(groups,container);
    appendHelp(sections,container,query?'Matches in tool help':'Complete tool help · '+sections.length+' section'+(sections.length===1?'':'s'),!!query);
    resultPane.append(container);
   }
  }else if(global){
   if(hasVariables)resultPane.append(placeholderLegend());
   for(const {t,groups,count} of matches){
    if(!count)continue;
    const container=create('section','lab-command-tool-section');container.dataset.tool=t.id;
    toolHeader(t,container,false);renderGroups(groups,container);resultPane.append(container);
   }
   if(helpCount){
    const help=create('details','lab-help-details lab-command-search-help');
    help.append(create('summary',null,(query?'Matches in tool help':'Complete tool help')+' · '+helpCount+' section'+(helpCount===1?'':'s')));
    for(const {t,sections} of matches){
     appendHelp(sections,help,t.label+' · '+sections.length+' section'+(sections.length===1?'':'s'),false);
    }
    resultPane.append(help);
   }
  }else{
   const {t,groups,sections}=matches[0];
   toolHeader(t,resultPane,true);
   if(hasVariables)resultPane.append(placeholderLegend());
   renderGroups(groups,resultPane);
   appendHelp(sections,resultPane,query?'Matches in tool help':'Complete tool help · '+sections.length+' section'+(sections.length===1?'':'s'),!!query);
  }
  if(!count&&!helpCount)resultPane.append(create('p','lab-command-no-results','No matching commands or help. Try another search.'));
  controls();
 }
 search.oninput=()=>{selectedTool=allToolsId;renderCommands();resultPane.scrollTop=0;};
 function begin(){
  clearInterval(timer);clearTimeout(filesStartupTimer);filesStartupTimer=null;generation++;stopListActivity();showClearing(false);releaseExports();client=null;busy=false;listing=false;listingPromise=null;fileSignature=null;listError=null;currentPath='';renderPath();
  resetCapacity();
  $('file-delete-compatibility').hidden=true;feedback('');endProgress();empty('Waiting for Linux','The shared folder will appear when Linux is ready.','⌛');
  selectPanel('commands');controls();
  timer=setInterval(()=>{if(active==='files')refresh(false);},2500);
 }
 function setClient(next){client=next;controls();}
 function consoleReady(){
  controls();
  if(!client?.ready){
   empty('Preparing files','Linux is ready. Connecting the shared folder…','⌛');
   const epoch=generation;
   clearTimeout(filesStartupTimer);
   filesStartupTimer=setTimeout(()=>{
    filesStartupTimer=null;
    if(epoch!==generation||client?.ready)return;
    // Keep the terminal and retained disk intact. A delayed READY still
    // replaces this warning automatically, without forcing a restart.
    empty('Files not connected','The Linux file service did not respond. Reload to retry. Do not clear site data if you keep files.','!');
    status('File service did not respond','warning');
   },60000);
  }
 }
 // Load the initial listing immediately, even when Commands is selected.
 function ready(){clearTimeout(filesStartupTimer);filesStartupTimer=null;controls();refresh(true);}
 function reset(){
  if(deleteDialog.open)deleteDialog.close('cancel');
  clearInterval(timer);timer=null;clearTimeout(filesStartupTimer);filesStartupTimer=null;generation++;stopListActivity();showClearing(false);releaseExports();
  client=null;busy=false;listing=false;listingPromise=null;currentPath='';fileSignature=null;listError=null;
  importInput.value='';drop.classList.remove('dragging');
  $('file-delete-compatibility').hidden=true;feedback('');endProgress();empty('Waiting for Linux','The shared folder will appear when Linux is ready.','⌛');
  resetCapacity();
  renderPath();controls();
 }
 return {begin,setClient,consoleReady,ready,reset,update:controls,refresh,canAct,clearAll};
}
