import {SubGhzCdc,BANDS,validFrequency,validTimings,validRawCapture,liveOokSegments,prepareReplayTimings} from './SubGhzCdc.js';
import {makeSubFile,readSubFile} from './SubFiles.js';
import {spectrum,waterfall,rssiTrace,waveform,spectrumIndexAt,spectrumFrequency,stepSpectrum} from './Draw.js';
import {scanPlans,activitySummary,DEFAULT_THRESHOLD} from './ScanPlan.js';
const $=id=>document.getElementById(id);
const ui={};
for(const id of ['connectionState','connectButton','disconnectButton','themeButton','helpButton','unsupported','bandSelect','scanDetail','rssiThreshold','thresholdValue','thresholdHits','focusThreshold','focusThresholdValue','focusThresholdState','filterCaptures','captureMode','scanButton','scanStop','scanOnce','peakFrequency','peakPower','wideStatus','wideLive','spectrumPointCount','wideRange','spectrum','waterfall','focusFrequency','tuneButton','listenToggle','clearCaptures','focusRssi','focusStatus','focusLive','rssiPlot','liveCaptures','captureCount','savedCount','importButton','importInput','savedCaptures','selectedName','selectedSubtitle','selectedTag','rawWaveform','detailFrequency','detailCount','detailLength','detailRssi','replayButton','downloadButton','renameButton','removeButton','rawText','feedback','logButton','activityLog','renameDialog','renameForm','renameValue','renameCancel'])ui[id]=$(id);
let threshold=DEFAULT_THRESHOLD;
let device=null,connected=false,currentTab='wide',scanActive=false,focusActive=false,operation=0,scanRows=[],scanPoints=[],hoverIndex=null,rssiHistory=[],captures=[],selectedId=null,latestRssi=null,lastFrequency=433.92,scanInProgress=false,sendBusy=false;
let singleScanToken=null;
const MAX_SAVED=120;
const SWEEP_PAUSE_MS=20;
let rawSequence=0;
function nextRawName(){
  // The saved list rotates at MAX_SAVED and may also contain renamed/imported files.
  let name;
  do{name=`RAW ${++rawSequence}`;}while(captures.some(c=>c.name===name));
  return name;
}
function updateWideStatus(){
  const scanning=connected&&currentTab==='wide'&&(scanActive||singleScanToken===operation);
  const message=!connected?'Connect a CC1101 adapter to start.':scanning?'Sweeping…':scanPoints.length?'Click spectrum to focus':'Ready to scan';
  const badge=scanning?'SCANNING':'IDLE';
  if(ui.wideStatus.textContent!==message)ui.wideStatus.textContent=message;
  if(ui.wideLive.textContent!==badge)ui.wideLive.textContent=badge;
  ui.wideLive.classList.toggle('live',scanning);
}
function updateCaptureHint(){
  const message=connected&&!device.raw2Supported?'Legacy RAW segments may contain only part of a signal.':
    ui.captureMode.value==='ook'?'Clean OOK can separate repeats. Choose Full RAW to keep each receiver frame intact.':
    'Full RAW keeps each receiver frame intact. A pause of 15 ms can start a new frame.';
  $('captureHint').textContent=message;
}
function log(message){ui.activityLog.textContent=`${new Date().toLocaleTimeString()}  ${message}\n`+ui.activityLog.textContent.slice(0,12000);}
function status(message,error=false){ui.feedback.textContent=message;log(message);ui.feedback.style.color=error?'#da7878':'';}
function updateButtons(){ui.connectButton.hidden=connected;ui.disconnectButton.hidden=!connected;ui.connectionState.textContent=connected?'● Connected':'● Disconnected';ui.connectionState.classList.toggle('connected',connected);ui.scanButton.disabled=!connected||!device?.sweepSupported||scanActive||scanInProgress||sendBusy;ui.scanButton.textContent='Start scanning';ui.scanOnce.disabled=!connected||!device?.sweepSupported||scanInProgress||sendBusy;ui.scanStop.disabled=!connected||!scanActive;ui.filterCaptures.disabled=!connected||!(device?.rawRssiSupported||device?.rawGateSupported);ui.tuneButton.disabled=!connected||sendBusy;ui.listenToggle.disabled=!connected||sendBusy;ui.listenToggle.textContent=focusActive?'Pause':'Resume';updateWideStatus();ui.focusLive.textContent=sendBusy?'TRANSMITTING':focusActive?'LISTENING':'PAUSED';ui.focusLive.classList.toggle('live',focusActive);updateSelectedButtons();}
function tab(name){if(!['wide','focus','captures'].includes(name))return;
 if(name!==currentTab){operation++;scanActive=false;focusActive=false;if(connected&&device&&name!=='focus')void device.stopRaw().catch(e=>status(e.message,true));}
 currentTab=name;for(const b of document.querySelectorAll('[data-tab]')){const on=b.dataset.tab===name;b.classList.toggle('active',on);b.setAttribute('aria-selected',String(on));}for(const [key,id] of [['wide','wideView'],['focus','focusView'],['captures','capturesView']]){$(id).hidden=key!==name;$(id).classList.toggle('active',key===name);}renderCaptures();if(name==='captures')renderSelected();else scheduleDraw();updateButtons();}
async function connect(){if(device)return;try{
  ui.connectButton.disabled=true;device=new SubGhzCdc({onRaw:rawArrived,onError:(m,meta)=>{if(meta?.kind==='receiver'){focusActive=false;operation++;ui.focusStatus.textContent='Receiver stopped · tune again';updateButtons();}status(m,true);},onClose:()=>{if(connected)void disconnect(true);},onRssi:r=>{latestRssi=r;ui.focusRssi.textContent=`${r} dBm`;}});
  const {sweepSupported}=await device.connect(38400);connected=true;updateCaptureHint();renderCaptures();status(sweepSupported?'Connected · sweep and RAW ready':'Connected · RAW only');updateButtons();
  if(sweepSupported){tab('wide');scanActive=true;void scanLoop(++operation);}else{tab('focus');await enterFocus();}
}catch(e){status(e.message,true);if(device){await device.disconnect();device=null;}connected=false;}finally{ui.connectButton.disabled=false;updateButtons();}}
async function disconnect(remote=false){operation++;scanActive=false;focusActive=false;connected=false;const old=device;device=null;updateCaptureHint();renderCaptures();updateButtons();if(old&&!remote){try{await old.stopRaw();}catch{}await old.disconnect();}else if(old){try{await old.disconnect();}catch{}}status('Disconnected. Connect the adapter to continue.');}
async function haltScan(){scanActive=false;operation++;updateButtons();}
function renderScan(points, label){
  scanPoints=points;scanRows.push(points);if(scanRows.length>56)scanRows.shift();
  const {peak,count}=activitySummary(points,threshold);
  ui.peakFrequency.textContent=peak?`${peak.mhz.toFixed(3)} MHz`:'—';
  ui.peakPower.textContent=peak?`${peak.rssi} dBm`:'—';
  ui.thresholdHits.textContent=`${count} / ${points.length} samples above threshold`;
  ui.spectrumPointCount.textContent=`${points.length} points`;
  ui.wideRange.textContent=label;
  scheduleDraw();
}
async function performScan(token){
  const choice=ui.bandSelect.value, detail=ui.scanDetail.value;
  const plans=scanPlans(choice,detail);
  const chunks=[];
  ui.wideRange.textContent=choice==='all'?'315 · 433 · 868/915 MHz':plans[0].label;
  await device.stopRaw();
  for(let i=0;i<plans.length;i++){
    if(token!==operation || !connected || currentTab!=='wide')return false;
    const next=await device.sweep(plans[i]);
    if(token!==operation || !connected || currentTab!=='wide')return false;
    chunks.push(...next);
  }
  if(chunks.length){renderScan(chunks,choice==='all'?'315 · 433 · 868/915 MHz':plans[0].label);return true;}
  return false;
}
async function scanLoop(token){
  if(scanInProgress)return;scanInProgress=true;updateButtons();
  try{while(connected&&scanActive&&operation===token&&currentTab==='wide'){
    if(!await performScan(token)){if(token===operation)scanActive=false;break;}
    await new Promise(r=>setTimeout(r,SWEEP_PAUSE_MS));
  }}catch(e){if(connected&&operation===token){status('Scan stopped: '+e.message,true);scanActive=false;}}
  finally{scanInProgress=false;updateButtons();}
}
async function singleScan(){
  if(!connected||scanInProgress)return;
  scanActive=false;const token=++operation;singleScanToken=token;scanInProgress=true;updateButtons();
  try{await performScan(token);}catch(e){if(token===operation)status('Scan failed: '+e.message,true);}
  finally{singleScanToken=null;scanInProgress=false;updateButtons();}
}
async function enterFocus(frequency=Number(ui.focusFrequency.value)){
  if(sendBusy)return;
  if(!validFrequency(frequency)){status('Use a supported CC1101 band: 300–348, 387–464 or 779–928 MHz.',true);return;}
  frequency=Math.round(frequency*1000)/1000;
  ui.focusFrequency.value=frequency.toFixed(3);tab('focus');scanActive=false;focusActive=false;
  const token=++operation,radio=device;updateButtons();
  if(!connected)return;
  const valid=()=>connected&&device===radio&&operation===token;
  latestRssi=null;rssiHistory=[];ui.focusRssi.textContent='—';ui.focusThresholdState.textContent='Waiting for signal';ui.focusThresholdState.classList.remove('above-threshold');
  ui.focusStatus.textContent='Waiting for radio…';
  try{
    while(scanInProgress&&valid())await new Promise(r=>setTimeout(r,20));
    if(!valid())return;await radio.stopRaw();if(!valid())return;
    await radio.setFrequency(frequency);if(!valid())return;
    lastFrequency=frequency;
    await radio.setCaptureThreshold(ui.filterCaptures.checked?threshold:null);if(!valid())return;
    const clean=ui.captureMode.value==='ook';
    await radio.startRaw(clean);if(!valid())return;
    // A mode change while waiting for the adapter must also change its RX command.
    if(clean!==(ui.captureMode.value==='ook'))return enterFocus(frequency);
    focusActive=true;ui.focusStatus.textContent=`${frequency.toFixed(3)} MHz · ${!radio.raw2Supported?'Partial RAW':clean?'Clean OOK':'Full RAW'}`;
    if(radio.rxMode==='COMPACT')ui.focusStatus.textContent+=' · Compact RX';
    status(`Listening on ${frequency.toFixed(3)} MHz${radio.rxMode==='COMPACT'?' · compact RX buffers':''}`);updateButtons();void focusLoop(token);
  }catch(e){if(valid()){focusActive=false;ui.focusStatus.textContent='Receiver unavailable';status(e.message,true);updateButtons();}}
}
async function focusLoop(token){const radio=device;while(connected&&device===radio&&focusActive&&operation===token){try{const power=await radio.rssi();if(token!==operation||device!==radio)break;rssiHistory.push(power);if(rssiHistory.length>160)rssiHistory.shift();ui.focusRssi.textContent=`${power} dBm`;
    ui.focusThresholdState.textContent=power>=threshold?'Above threshold':'Below threshold';
    ui.focusThresholdState.classList.toggle('above-threshold',power>=threshold);
    scheduleDraw();}catch(e){if(connected&&device===radio&&focusActive&&operation===token){focusActive=false;status(e.message,true);updateButtons();}break;}await new Promise(r=>setTimeout(r,300));}}
function rawArrived(timings,meta={}){
  if(!focusActive)return;
  if(device?.rawRssiSupported&&ui.filterCaptures.checked&&Number.isFinite(meta.rssi)&&meta.rssi<threshold)return;
  const split=ui.captureMode.value==='ook'&&meta.complete===true&&!meta.ookBurst;
  const runs=split?liveOokSegments(timings):[timings];
  // Count what arrived before any optional browser filtering. A RAW2 id
  // identifies a frame delivered by the adapter, not an entire button press.
  const source=meta.complete!==true?'Legacy RAW segment':meta.ookBurst?'Adapter OOK burst':split?'Browser OOK':'Full RAW';
  const frame=meta.frameId==null?'':` · Frame #${meta.frameId}`;
  const parts=meta.parts>1?` in ${meta.parts} parts`:'';
  const received=`${source}${frame} · ${timings.length} timings received${parts}`;
  let added=0;
  for(const run of runs){
    const total=run.reduce((a,v)=>a+Math.abs(v),0);if(total<100||run.length<4)continue;
    const capture={
      id:crypto.randomUUID?.()||String(Date.now()+Math.random()),name:nextRawName(),mhz:lastFrequency,
      timings:[...run],rssi:meta.complete===true?(meta.rssi??null):latestRssi,time:Date.now(),total,
      complete:meta.complete===true,origin:run===timings?received:`${received} · ${run.length} in this burst`
    };
    captures.unshift(capture);if(captures.length>MAX_SAVED)captures.pop();if(!selectedId||!captures.some(c=>c.id===selectedId)||currentTab==='focus')selectedId=capture.id;added++;
  }
  if(!added)return;
  scheduleCaptureRender();
  const summary=added===1?`${captures[0].name} · ${captures[0].origin}`:`${received} · ${added} bursts saved`;
  status(`${summary} · ${lastFrequency.toFixed(3)} MHz${meta.complete===true?'':' · Possibly partial'}`);
}
function selected(){return captures.find(c=>c.id===selectedId)||null;}
// Legacy partial segments retain the historical even-count replay rule.
function canReplay(c){return !!c&&(validTimings(c.timings)||(c.complete===true&&!!prepareReplayTimings(c.timings)));}
function renderCard(c,compact=false){
 const div=document.createElement('div');div.dataset.captureId=c.id;div.dataset.connected=String(connected);div.className='signal-card'+(c.id===selectedId?' selected':'');
 const meta=document.createElement('button');meta.type='button';meta.className='signal-meta';meta.setAttribute('aria-label',`Inspect ${c.name}`);
 const strong=document.createElement('strong');strong.textContent=c.name;
 const small=document.createElement('small');small.textContent=`${c.mhz.toFixed(3)} MHz · ${c.timings.length}\u00a0timings`;
 meta.title=`${c.name} · ${c.mhz.toFixed(3)} MHz · ${c.origin||c.timings.length+' timings'}${c.complete===false?' · Partial possible':!canReplay(c)?' · Analysis only':''} · ${new Date(c.time).toLocaleTimeString()}`;
 meta.append(strong,small);div.append(meta);
 const inspect=()=>{selectedId=c.id;tab('captures');renderCaptures();renderSelected();};meta.onclick=inspect;
 const actions=document.createElement('div');actions.className='card-actions';
 if(compact){const btn=document.createElement('button');btn.type='button';btn.textContent='Inspect';btn.onclick=inspect;actions.append(btn);}
 if(connected){const play=document.createElement('button');play.type='button';play.dataset.replay='';play.textContent=compact?'▶ Replay':'▶';play.setAttribute('aria-label',`Replay ${c.name}`);play.disabled=!canReplay(c)||sendBusy;play.title=canReplay(c)?'Replay RAW signal':'Replay unavailable: invalid or oversized capture.';play.onclick=()=>{selectedId=c.id;void replay();};actions.append(play);}
 div.append(actions);return div;
}
// Keep existing card nodes (and focus) instead of rebuilding both lists on
// every RF frame. Hidden lists are updated on opening their tab.
function renderCaptures(){
  ui.captureCount.textContent=ui.savedCount.textContent=String(captures.length);
  for(const [node,items] of [[ui.liveCaptures,captures.slice(0,16)],[ui.savedCaptures,captures]]){
    const compact=node===ui.liveCaptures;
    if((compact&&currentTab!=='focus')||(!compact&&currentTab!=='captures'))continue;
    syncCaptureCards(node,items,compact);
  }
}
function syncCaptureCards(node,items,compact){
  if(!items.length){
    if(node.firstElementChild?.classList.contains('empty'))return;
    const empty=document.createElement('div');empty.className='empty';empty.textContent=compact?'No captures yet.':'No saved signals.';node.replaceChildren(empty);return;
  }
  const existing=new Map(Array.from(node.children,card=>[card.dataset.captureId,card]));
  const wanted=new Set(items.map(c=>c.id));
  for(const [id,card] of existing)if(!wanted.has(id)||card.dataset.connected!==String(connected)){card.remove();existing.delete(id);}
  for(let i=0;i<items.length;i++){
    const c=items[i],card=existing.get(c.id)||renderCard(c,compact);
    card.classList.toggle('selected',c.id===selectedId);
    const name=card.querySelector('strong');if(name.textContent!==c.name){name.textContent=c.name;card.querySelector('.signal-meta').setAttribute('aria-label',`Inspect ${c.name}`);card.querySelector('[data-replay]')?.setAttribute('aria-label',`Replay ${c.name}`);}
    if(node.children[i]!==card)node.insertBefore(card,node.children[i]||null);
  }
}
let captureRenderPending=false;
function scheduleCaptureRender(){
  if(captureRenderPending)return;
  captureRenderPending=true;
  requestAnimationFrame(()=>{captureRenderPending=false;renderCaptures();if(currentTab==='captures')renderSelected();else updateSelectedButtons();});
}
function renderSelected(){const c=selected();ui.selectedName.textContent=c?.name||'Choose a signal';
 ui.selectedSubtitle.textContent=c?[new Date(c.time).toLocaleString(),c.origin].filter(Boolean).join(' · '):'';
 ui.detailFrequency.textContent=c?`${c.mhz.toFixed(3)} MHz`:'—';ui.detailCount.textContent=c?String(c.timings.length):'—';ui.detailLength.textContent=c?`${(c.total/1000).toFixed(1)} ms`:'—';ui.detailRssi.textContent=c?.rssi!=null?`${c.rssi} dBm`:'—';ui.rawText.textContent=c?c.timings.join(', '):'No signal selected.';
 ui.selectedTag.textContent=c?(c.complete===false?'RAW segment':!canReplay(c)?'RAW · analysis only':'RAW frame'):'RAW';updateSelectedButtons();scheduleDraw();}
function updateSelectedButtons(){for(const node of [ui.liveCaptures,ui.savedCaptures])for(const card of node.children){const play=card.querySelector('[data-replay]');if(play){const c=captures.find(x=>x.id===card.dataset.captureId);play.disabled=!connected||sendBusy||!canReplay(c);}}const has=!!selected();for(const id of ['replayButton','downloadButton','renameButton','removeButton'])ui[id].disabled=!has||((id==='replayButton')&&(!connected||sendBusy||!canReplay(selected())))||((id==='downloadButton')&&(!validFrequency(selected()?.mhz)||!validRawCapture(selected()?.timings)));}
async function replay(){const c=selected();if(!c||!connected||sendBusy)return;
 if(!canReplay(c)){status('This capture exceeds replay limits or is incomplete.',true);return;}sendBusy=true;const wasFocus=focusActive;const previous=lastFrequency;const radio=device;const token=++operation;scanActive=false;focusActive=false;updateButtons();status('Transmitting RAW…');try{while(scanInProgress&&connected&&device===radio)await new Promise(r=>setTimeout(r,20));if(!connected||device!==radio||operation!==token)throw new Error('Radio operation cancelled');await radio.stopRaw();if(!connected||device!==radio||operation!==token)throw new Error('Radio operation cancelled');await radio.setFrequency(c.mhz);if(!connected||device!==radio||operation!==token)throw new Error('Radio operation cancelled');await radio.transmit(c.timings);status(`RAW sent at ${c.mhz.toFixed(3)} MHz`);}catch(e){status('Transmit failed: '+e.message,true);}finally{sendBusy=false;if(connected&&device===radio&&wasFocus&&currentTab==='focus'&&operation===token){await enterFocus(previous);}else updateButtons();}}
function download(name,text){const a=document.createElement('a');const url=URL.createObjectURL(new Blob([text],{type:'text/plain;charset=utf-8'}));a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),3000);}
function exportSelected(){const c=selected();if(!c)return;try{download(`${c.name.replace(/[^\w-]/g,'_')||'capture'}.sub`,makeSubFile(c));status(`Downloaded ${c.name}.sub`);}catch(e){status(e.message,true);}}
async function importFile(file){if(!file||file.size>400000)throw new Error('File too large (max 400 KB)');const data=readSubFile(await file.text());const item={complete:true,...data,id:crypto.randomUUID?.()||String(Math.random()),name:file.name.replace(/\.sub$/i,''),time:Date.now(),rssi:null,total:data.timings.reduce((a,n)=>a+Math.abs(n),0)};captures.unshift(item);if(captures.length>MAX_SAVED)captures.pop();selectedId=item.id;renderCaptures();tab('captures');renderSelected();status('Imported '+file.name);}
function scheduleDraw(){requestAnimationFrame(draw);}
function draw(){if(currentTab==='wide'){spectrum(ui.spectrum,scanPoints,hoverIndex,threshold);waterfall(ui.waterfall,scanRows,threshold,hoverIndex);}if(currentTab==='focus')rssiTrace(ui.rssiPlot,rssiHistory,threshold);if(currentTab==='captures')waveform(ui.rawWaveform,selected()?.timings||[]);}
function theme(){const root=document.documentElement;root.dataset.theme=root.dataset.theme==='light'?'dark':'light';try{localStorage.setItem('theme',root.dataset.theme);}catch{}ui.themeButton.textContent=root.dataset.theme==='light'?'☾':'☼';scheduleDraw();}
function setup(){if(!('serial'in navigator))ui.unsupported.hidden=false;let stored='dark';try{stored=localStorage.getItem('theme')||'dark';}catch{}document.documentElement.dataset.theme=stored==='light'?'light':'dark';ui.themeButton.textContent=stored==='light'?'☾':'☼';
  ui.connectButton.onclick=()=>void connect();ui.disconnectButton.onclick=()=>void disconnect();ui.themeButton.onclick=theme;
  for(const node of document.querySelectorAll('[data-tab]'))node.addEventListener('click',()=>{const dest=node.dataset.tab;if(dest==='focus')void enterFocus();else{tab(dest);updateButtons();}});
  for(const node of document.querySelectorAll('[data-tab-open]'))node.addEventListener('click',()=>tab(node.dataset.tabOpen));
  const resetScan=()=>{scanActive=false;operation++;scanRows=[];scanPoints=[];hoverIndex=null;ui.peakFrequency.textContent='—';ui.peakPower.textContent='—';ui.thresholdHits.textContent='No scan yet';ui.wideRange.textContent=ui.bandSelect.value==='all'?'315 · 433 · 868/915 MHz':BANDS[Number(ui.bandSelect.value)].label;status('Scan settings changed. Press Start scanning.');updateButtons();scheduleDraw();};
  ui.bandSelect.onchange=resetScan;
  ui.scanDetail.onchange=resetScan;
  const updateThreshold=value=>{threshold=Number(value);ui.rssiThreshold.value=ui.focusThreshold.value=String(threshold);
    ui.thresholdValue.textContent=ui.focusThresholdValue.textContent=`${threshold} dBm`;
    const {count}=activitySummary(scanPoints,threshold);
    ui.thresholdHits.textContent=scanPoints.length?`${count} / ${scanPoints.length} samples above threshold`:'No scan yet';
    if(latestRssi!=null){ui.focusThresholdState.textContent=latestRssi>=threshold?'Above threshold':'Below threshold';
      ui.focusThresholdState.classList.toggle('above-threshold',latestRssi>=threshold);}
    scheduleDraw();};
  ui.rssiThreshold.oninput=()=>updateThreshold(ui.rssiThreshold.value);
  ui.focusThreshold.oninput=()=>updateThreshold(ui.focusThreshold.value);
  const syncCaptureThreshold=()=>{if(focusActive&&device?.rawGateSupported)void device.setCaptureThreshold(ui.filterCaptures.checked?threshold:null).catch(e=>status(e.message,true));};
  ui.focusThreshold.onchange=syncCaptureThreshold;
  ui.filterCaptures.onchange=syncCaptureThreshold;
  ui.scanButton.onclick=()=>{if(scanInProgress)return;scanActive=true;operation++;void scanLoop(operation);};ui.scanStop.onclick=()=>void haltScan();ui.scanOnce.onclick=()=>void singleScan();
  const pointAt=x=>spectrumIndexAt(ui.spectrum,scanPoints.length,x);
  const peakIndex=()=>scanPoints.indexOf(activitySummary(scanPoints).peak);
  const focusAt=(index,pointerType)=>{
    const mhz=spectrumFrequency(scanPoints,index);
    if(mhz===null)return;
    hoverIndex=null;
    void enterFocus(mhz);
    if(pointerType==='touch')$('focusView').scrollIntoView({block:'start'});
    else ui.focusFrequency.focus();
  };
  ui.spectrum.addEventListener('pointermove',e=>{hoverIndex=pointAt(e.clientX);scheduleDraw();});
  ui.spectrum.addEventListener('pointerleave',()=>{hoverIndex=null;scheduleDraw();});
  // A click can truncate fractional CSS pixels reported by pointer events.
  let releaseX=null;
  ui.spectrum.addEventListener('pointerup',e=>{releaseX=e.clientX;});
  ui.spectrum.addEventListener('click',e=>{
    const x=releaseX!==null&&Math.floor(releaseX)===e.clientX?releaseX:e.clientX;
    releaseX=null;
    focusAt(pointAt(x),e.pointerType);
  });
  ui.spectrum.addEventListener('focus',()=>{
    if(scanPoints.length&&hoverIndex===null)hoverIndex=peakIndex();
    scheduleDraw();
  });
  ui.spectrum.addEventListener('blur',()=>{hoverIndex=null;scheduleDraw();});
  ui.spectrum.addEventListener('keydown',e=>{
    if(!scanPoints.length)return;
    if(e.key==='Enter'){focusAt(hoverIndex);return;}
    if(e.key!=='ArrowLeft'&&e.key!=='ArrowRight')return;
    e.preventDefault();
    const delta=(e.key==='ArrowLeft'?-1:1)*(e.shiftKey?10:1);
    hoverIndex=stepSpectrum(scanPoints,hoverIndex,delta)??peakIndex();
    scheduleDraw();
  });
  ui.focusFrequency.addEventListener('keydown',e=>{if(e.key==='Enter')void enterFocus();});
  updateCaptureHint();
  ui.captureMode.onchange=()=>{updateCaptureHint();if(focusActive)void enterFocus(lastFrequency);};
  ui.tuneButton.onclick=()=>void enterFocus();for(const b of document.querySelectorAll('[data-freq]'))b.onclick=()=>void enterFocus(Number(b.dataset.freq));
  ui.listenToggle.onclick=async()=>{if(!connected)return;if(focusActive){focusActive=false;operation++;try{await device.stopRaw();}catch{}status('Listening paused');updateButtons();}else await enterFocus();};
  ui.clearCaptures.onclick=()=>{captures=[];selectedId=null;renderCaptures();renderSelected();};
  ui.replayButton.onclick=()=>void replay();ui.downloadButton.onclick=exportSelected;
  ui.removeButton.onclick=()=>{const c=selected();if(!c)return;captures=captures.filter(x=>x.id!==c.id);selectedId=captures[0]?.id||null;renderCaptures();renderSelected();status('Signal removed.');};
  ui.renameButton.onclick=()=>{const c=selected();if(!c)return;ui.renameValue.value=c.name;ui.renameDialog.showModal();ui.renameValue.focus();};
  ui.renameCancel.onclick=()=>ui.renameDialog.close();ui.renameForm.onsubmit=e=>{e.preventDefault();const c=selected();if(c){c.name=ui.renameValue.value.trim()||c.name;renderCaptures();renderSelected();}ui.renameDialog.close();};
  ui.importButton.onclick=()=>ui.importInput.click();ui.importInput.onchange=()=>{void importFile(ui.importInput.files?.[0]).catch(e=>status(e.message,true));ui.importInput.value='';};
  ui.logButton.onclick=()=>{ui.activityLog.hidden=!ui.activityLog.hidden;ui.logButton.setAttribute('aria-expanded',String(!ui.activityLog.hidden));};
  ui.thresholdValue.textContent=ui.focusThresholdValue.textContent=`${threshold} dBm`;
  new ResizeObserver(scheduleDraw).observe(document.querySelector('.sg-app'));renderCaptures();renderSelected();updateButtons();
}
setup();
