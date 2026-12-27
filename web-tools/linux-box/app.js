import {attachMobileTerminal} from './mobile-terminal.js?v=65.10';
import {createRuntimeStatus} from './runtime-status.js';
import {createStartupGuard,usbAvailability,startupResourceError} from './startup-guard.js?v=64.1';
import {optimizeCpuScheduling} from "./cpu-scheduling.js?v=57";
import {LabFiles} from "./lab-files.js?v=65.1";
import {LabTerminalControl} from "./terminal-control.js";
import {attachMobileWorkspace,initialVmRam} from './mobile-workspace.js?v=65.12';
import {attachToolbarLayout} from "./toolbar-layout.js";
import {linuxBootOptions,hasCachedLinuxImage} from "./boot-image.js?v=64.2";
import {createBootProgress} from "./boot-progress.js?v=64.14";
import {createWorkspacePanels} from "./workspace-panels.js?v=65.1";
import {createSerialBridge} from "./serial-bridge.js?v=64.11";
import {terminalTheme,attachThemeToggle} from "./theme.js";
import {controlByteForEvent,fallbackKeySequence,rawControlKeys} from "./terminal-keys.js?v=45.1";
const $ = id => document.getElementById(id);
attachToolbarLayout(document.querySelector('.toolbar'));
const fontSizeKey='bitpirate-linuxlab-font-size',fontMin=10,fontMax=26,fontDefault=14;
function initialFontSize(){
 try{
  const saved=Number(localStorage.getItem(fontSizeKey));
  if(Number.isInteger(saved)&&saved>=fontMin&&saved<=fontMax)return saved;
 }catch{}
 return fontDefault;
}
// xterm 5.5 defaults to Courier, whose ligatures can corrupt Firefox's glyph metrics.
const term = new Terminal({convertEol:false,fontFamily:'monospace',theme:terminalTheme(document.documentElement.dataset.theme),fontSize:initialFontSize()});
attachThemeToggle(term,$('theme-toggle'));
const fit = new FitAddon.FitAddon(); term.loadAddon(fit);term.open($('terminal'));new ResizeObserver(()=>{if(!$("terminal").hidden)fit.fit();}).observe($('terminal'));
const fontMinus=$('terminal-font-minus'),fontPlus=$('terminal-font-plus');
const restartButton=$('terminal-restart'),restartDialog=$('terminal-restart-dialog'),restartFull=$('terminal-restart-full'),restartFast=$('terminal-restart-fast'),restartPanel=$('terminal-restart-panel'),restartConfirm=$('terminal-restart-confirm'),restartMessage=$('terminal-restart-message');
const clearTerminal=$('terminal-clear'),controlToggle=$('terminal-control-toggle'),controlPanel=$('terminal-control-panel'),controlButtons=$('terminal-control-buttons'),specialControlButtons=$('terminal-control-special'),functionControlButtons=$('terminal-control-functions'),controlStatus=$('terminal-control-status');
function closeControlPanel(restoreFocus=false){
 controlPanel.hidden=true;controlToggle.setAttribute('aria-expanded','false');
 if(restoreFocus&&vm&&!$('terminal').hidden)term.focus();
}
let lastControlButton=null;
function showControlSent(button,text){
 lastControlButton?.classList.remove('is-last-sent');button.classList.add('is-last-sent');lastControlButton=button;
 controlStatus.textContent=text;
}
for(const {byte,label,name,title} of rawControlKeys){
 const special=byte<1||byte>26;
 const button=document.createElement('button');button.type='button';
 const key=document.createElement('span');key.className='lab-control-keycap';key.textContent=label;button.append(key);
 if(special){const hint=document.createElement('small');hint.textContent=name;button.append(hint);}
 const hex='0x'+byte.toString(16).padStart(2,'0').toUpperCase();
 button.title=title+' ('+hex+')';button.setAttribute('aria-label',button.title);
 button.dataset.controlByte=String(byte);
 button.onclick=()=>{
  if(!vm||!linuxReady||controlPanel.hidden||$('terminal').hidden)return;
  vm.serial0_send(String.fromCharCode(byte));
  showControlSent(button,'Sent Ctrl+'+label+' · '+hex);
 };
 (special?specialControlButtons:controlButtons).append(button);
}
// Function keys use the same unmodified escape sequences as xterm's
// keyboard fallback; no Ctrl prefix is added to F1–F12.
for(let number=1;number<=12;number++){
 const label='F'+number,button=document.createElement('button');button.type='button';
 button.textContent=label;button.dataset.functionKey=label;button.title='Send '+label;button.setAttribute('aria-label',button.title);
 button.onclick=()=>{
  if(!vm||!linuxReady||controlPanel.hidden||$('terminal').hidden)return;
  const sequence=fallbackKeySequence({key:label,keyCode:0},term.modes);
  if(sequence!==null){vm.serial0_send(sequence);showControlSent(button,'Sent '+label);}
 };
 functionControlButtons.append(button);
}
controlToggle.onclick=()=>{
 if(!vm||!linuxReady||$('terminal').hidden)return;
 if(!controlPanel.hidden){closeControlPanel(true);return;}
 closeRestartPanel();controlPanel.hidden=false;controlToggle.setAttribute('aria-expanded','true');
 lastControlButton?.classList.remove('is-last-sent');lastControlButton=null;
 controlStatus.textContent='';
 controlButtons.querySelector('button').focus();
};
$('terminal-control-close').onclick=()=>closeControlPanel(true);
document.addEventListener('pointerdown',e=>{
 if(!controlPanel.hidden&&!controlPanel.contains(e.target)&&!controlToggle.contains(e.target))closeControlPanel();
});
controlPanel.addEventListener('keydown',e=>{
 if(e.key==='Escape'){e.preventDefault();e.stopPropagation();closeControlPanel(true);}
});
function updateFontControls(){
 const size=term.options.fontSize;
 fontMinus.disabled=size<=fontMin; fontPlus.disabled=size>=fontMax;
 fontMinus.title='Decrease terminal text size ('+size+' px)';
 fontPlus.title='Increase terminal text size ('+size+' px)';
}
function changeTerminalFont(delta){
 const size=Math.max(fontMin,Math.min(fontMax,term.options.fontSize+delta));
 if(size===term.options.fontSize)return;
 term.options.fontSize=size;
 try{localStorage.setItem(fontSizeKey,String(size));}catch{}
 updateFontControls();
 requestAnimationFrame(()=>{if(!$('terminal').hidden)fit.fit();});
}
fontMinus.onclick=()=>changeTerminalFont(-1);
fontPlus.onclick=()=>changeTerminalFont(1);
updateFontControls();
let vm, files, serialEnabled=false, activeSession=null, exitedLinuxSession=false;
const status=createRuntimeStatus(document);
function renderUsb(state){
 const availability=usbAvailability(navigator.serial,globalThis.isSecureContext);
 const unavailable=!availability.available;
 const connect=$('connect');
 connect.title=unavailable?availability.detail:'Connect USB';
 connect.setAttribute('aria-label',unavailable?availability.detail:'Connect USB');
 connect.querySelector('.lab-usb-label-full').textContent=unavailable?'USB unavailable':'Connect USB';
 connect.querySelector('.lab-usb-label-short').textContent=unavailable?'No USB':'Connect';
 const connected=state==='connected';
 const inProgress=state==='connecting'||state==='closing';
 $('connect').hidden=connected;
 $('connect').disabled=!serialEnabled||unavailable||inProgress;
 $('disconnect').hidden=!connected;
 $('disconnect').disabled=!connected;
 $('baud').disabled=unavailable||connected||inProgress;
 $('framing').disabled=unavailable||connected||inProgress;
 $('usb-settings-note').textContent=unavailable?availability.detail:connected||inProgress?'Disconnect USB to change settings.':'Configure baud rate and framing before connecting.';
 const connection=$('connection'),label=unavailable?'USB unavailable':connected?'USB connected':state==='connecting'?'USB connecting…':state==='closing'?'USB disconnecting…':'USB disconnected';
 connection.dataset.state=state;
 connection.dataset.connected=String(connected);
 connection.title=unavailable?availability.detail:label;
 if($('connection-label').textContent!==label)$('connection-label').textContent=label;
}
const usb=createSerialBridge({
 serial:navigator.serial,onState:state=>{
  renderUsb(state);
  if(activeSession&&!activeSession.closed&&serialEnabled)bootProgress.usbState(state);
 },onStatus:status,
 onBytes:bytes=>{if(vm)for(const byte of bytes)vm.bus.send('serial1-input',byte);}
});
const usbSettings=$('usb-settings');
$('connect').onclick=()=>{usbSettings.open=false;const framing=$('framing').value;return usb.connect(Number($('baud').value),framing==='none-2'?'none':framing,framing==='none-2'?2:1);};
$('disconnect').onclick=()=>{usbSettings.open=false;return usb.disconnect();};
document.addEventListener('pointerdown',e=>{if(usbSettings.open&&!usbSettings.contains(e.target))usbSettings.open=false;});
usbSettings.addEventListener('keydown',e=>{if(e.key==='Escape'&&usbSettings.open){e.preventDefault();e.stopPropagation();usbSettings.open=false;usbSettings.querySelector('summary').focus();}});
const guide=$('lab-guide');
function openGuide(){
 if(!guide.open){
  if(document.pointerLockElement)document.exitPointerLock();
  try{vm?.keyboard_set_status?.(false);}catch{}
  guide.showModal();
 }
}
$('guide-toggle').onclick=openGuide;
$('boot-guide-open').onclick=()=>{if(!$('boot-guide-open').disabled&&!$('boot-overlay').hidden)openGuide();};
$('guide-close').onclick=()=>guide.close();
guide.addEventListener('click',e=>{if(e.target===guide){const r=guide.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)guide.close();}});
guide.addEventListener('close',()=>{try{vm?.keyboard_set_status?.(true);}catch{}});

let terminalRestarting=false,restartChoice='choose',restartDialogTimer=null;
let linuxReady=false, launchMode='cli', desktopProbeTimer=null;
// Keep Linux's serial tty window size aligned with xterm. The file service
// handles this out-of-band, so no stty command is inserted into the user's
// shell or interactive application. Coalesce layout changes and never
// interleave with an active file transfer.
let terminalResizeTimer=null;
function scheduleTerminalResize(){
 clearTimeout(terminalResizeTimer);terminalResizeTimer=null;
 const session=activeSession,client=files;
 if(!session||!linuxReady||!client?.ready||!client.terminalResizeSupported||client.failed||client.waiting||client.recovering||$('terminal').hidden)return;
 const rows=term.rows,cols=term.cols,key=rows+'x'+cols;
 if(session.terminalSize===key)return;
 terminalResizeTimer=setTimeout(async()=>{
  terminalResizeTimer=null;
  if(activeSession!==session||session.closed||client!==files||client.failed||client.waiting||client.recovering)return;
  if(client.busy||client.pending){scheduleTerminalResize();return;}
  if(rows!==term.rows||cols!==term.cols){scheduleTerminalResize();return;}
  try{
   await client.resizeTerminal(rows,cols);
   if(activeSession===session){session.terminalSize=key;scheduleTerminalResize();}
  }catch(error){console.warn('Could not synchronize Linux terminal size',error);}
 },100);
}
term.onResize(scheduleTerminalResize);

// A VT100 app can leave a restricted scrolling region (notably 1–24)
// behind, especially before the guest size service is ready. Restore the
// full region only once the real interactive shell prompt has returned.
// Save/restore cursor and attributes; don't clear text or force scrolling
// if the user is reading history.
let restrictedScrollRegion=false;
term.parser.registerCsiHandler({final:'r'},args=>{
 const top=args[0]||1,bottom=args[1]||term.rows;
 if(typeof top==='number'&&typeof bottom==='number'&&top<bottom&&bottom<=term.rows)
  restrictedScrollRegion=top!==1||bottom!==term.rows;
 return false; // xterm still interprets the original sequence
});
term.onWriteParsed(()=>{
 if(!restrictedScrollRegion||!linuxReady)return;
 const buffer=term.buffer.active;
 if(buffer.type!=='normal'||buffer.cursorX<2)return;
 const text=buffer.getLine(buffer.baseY+buffer.cursorY)?.translateToString(false,0,buffer.cursorX)||'';
 if(!/^tc@box:[^\r\n]*\$ $/.test(text))return;
 restrictedScrollRegion=false;
 term.write('\x1b7\x1b[r\x1b8');
});

// Clear xterm's local history, retaining the current prompt/input line.
clearTerminal.onclick=()=>{
 if(!vm||!linuxReady||terminalRestarting||$('terminal').hidden)return;
 term.clear();
 term.focus();
};
// The CLI recovery UART starts before the Python file daemon. Keep the
// V45 file-channel capability as a fallback for older cached images.
function recoveryState(){
 const channel=activeSession?.control;
 const legacy=!!files?.ready&&!files.failed&&files.terminalRestartSupported;
 const busy=!!files?.busy&&!files.failed;
 const available=linuxReady&&!terminalRestarting&&(channel?.ready||legacy)&&!busy;
 const detail=!linuxReady?'Starting Linux…':busy?'Finish the file transfer first':
  available?'Fast · keep files & extensions':
  files?.failed&&!channel?.ready?'Recovery unavailable · try full reboot':'Preparing terminal recovery…';
 return {available,detail,channel:channel?.ready?channel:null,legacy};
}
function updateRestartDialog(){
 if(restartPanel.hidden&&!restartDialog.open)return;
 const state=recoveryState();
 restartFast.disabled=!state.available;
 $('terminal-restart-fast-status').textContent=state.detail;
 if(restartDialog.open&&restartChoice==='terminal'){
  restartConfirm.disabled=!state.available;
  restartMessage.textContent=state.available?'':state.detail;
 }
}
function syncRestartTimer(){
 if(restartPanel.hidden&&!restartDialog.open){
  clearInterval(restartDialogTimer);restartDialogTimer=null;
 }else if(!restartDialogTimer){
  restartDialogTimer=setInterval(updateRestartDialog,250);
 }
}
function closeRestartPanel(restoreFocus=false){
 restartPanel.hidden=true;restartButton.setAttribute('aria-expanded','false');syncRestartTimer();
 if(restoreFocus&&vm&&!$('terminal').hidden)term.focus();
}
function configureRestartDialog(choice){
 restartChoice=choice;
 const full=choice==='linux';
 $('terminal-restart-title').textContent=full?'Restart Linux?':'Restart terminal?';
 $('terminal-restart-description').textContent=full?
  (activeSession?.disk?.kept?'Saved files will be kept. Running tasks will stop, and Linux will reload its extensions. Do not restart during device programming.':'All temporary VM files and running tasks will be lost. Linux will boot again and reload its extensions. Do not restart during device programming.'):
  'Running terminal commands will stop. Files and loaded extensions are kept. Do not restart during device programming.';
 restartMessage.textContent='';
 restartConfirm.textContent=full?'Restart Linux':'Restart terminal';
 restartConfirm.disabled=!full&&!recoveryState().available;
 restartConfirm.classList.toggle('lab-delete-confirm',full);
}
function showRestartConfirmation(choice){
 closeRestartPanel();configureRestartDialog(choice);restartDialog.showModal();updateRestartDialog();syncRestartTimer();
}
restartButton.onclick=()=>{
 if(!vm||terminalRestarting||$('terminal').hidden)return;
 if(!restartPanel.hidden){closeRestartPanel(true);return;}
 closeControlPanel();restartPanel.hidden=false;restartButton.setAttribute('aria-expanded','true');updateRestartDialog();syncRestartTimer();
 (restartFast.disabled?restartFull:restartFast).focus();
};
$('terminal-restart-close').onclick=()=>closeRestartPanel(true);
document.addEventListener('pointerdown',e=>{
 if(!restartPanel.hidden&&!restartPanel.contains(e.target)&&!restartButton.contains(e.target))closeRestartPanel();
});
restartPanel.addEventListener('keydown',e=>{
 if(e.key==='Escape'){e.preventDefault();e.stopPropagation();closeRestartPanel(true);}
});
restartDialog.addEventListener('close',syncRestartTimer);
restartFast.onclick=()=>{if(!restartFast.disabled)showRestartConfirmation('terminal');};
restartFull.onclick=()=>showRestartConfirmation('linux');
$('terminal-restart-cancel').onclick=()=>restartDialog.close();
restartConfirm.onclick=()=>{
 if(restartConfirm.disabled||!restartDialog.open)return;
 const choice=restartChoice;restartDialog.close();
 if(choice==='linux'){void restartLinuxSession();return;}
 if(choice==='terminal')void restartTerminalSession();
};
async function restartTerminalSession(){
 const session=activeSession,client=files,state=recoveryState();
 if(!session||!state.available)return;
 terminalRestarting=true;mobileTerminal.ready(false);mobileTerminal.closeSelection();restartButton.disabled=true;clearTerminal.disabled=true;controlToggle.disabled=true;closeControlPanel();
 const wasReady=linuxReady;linuxReady=false;term.options.disableStdin=true;panels.update();
 status('Restarting terminal…','busy');
 clearTimeout(terminalResizeTimer);terminalResizeTimer=null;
 let succeeded=false;
 try{
  // Only legacy V45 needs to wait for the file channel's outstanding frame.
  if(!state.channel){
   const until=Date.now()+2500;
   while(client.pending&&Date.now()<until&&activeSession===session&&!client.failed)await new Promise(r=>setTimeout(r,40));
   if(client.pending||client.busy||client.failed)throw new Error('Guest control channel is busy or unavailable');
  }
  if(activeSession!==session||session.closed)return;
  term.reset();term.clear();restrictedScrollRegion=false;term.options.disableStdin=true;
  const operation=state.channel?state.channel.restart():client.restartTerminal();panels.update();
  await operation;
  if(activeSession!==session||session.closed)return;
  session.terminalSize=null;succeeded=true;status('Terminal ready · restarted');
 }catch(error){
  if(activeSession===session)status('Terminal restart failed · try full reboot','error');
 }finally{
  if(activeSession===session&&!session.closed){
   terminalRestarting=false;linuxReady=succeeded||wasReady;term.options.disableStdin=false;
   mobileTerminal.ready(linuxReady);restartButton.disabled=false;clearTerminal.disabled=!linuxReady;controlToggle.disabled=!linuxReady;
   panels.update();if(succeeded)scheduleTerminalResize();term.focus();
  }
 }
}
const bootProgress=createBootProgress(document,{onStatus:status,onConsoleReady:()=>{
 activeSession?.startupGuard?.stop();
 linuxReady=true;mobileTerminal.ready(true);restartButton.disabled=false;clearTerminal.disabled=false;controlToggle.disabled=false;panels.consoleReady();scheduleTerminalResize();
 if(activeSession?.direct9p)update9pPanel(activeSession);
 activeSession?.control?.startProbe();updateRestartDialog();
}});
function markDesktopReady(){
 if(bootProgress.isDesktopReady())return;
 clearInterval(desktopProbeTimer);desktopProbeTimer=null;
 bootProgress.desktopReady();
}
function startDesktopProbe(){
 if(launchMode!=='desktop'||bootProgress.isDesktopReady()||desktopProbeTimer)return;
 const session=activeSession;
 desktopProbeTimer=setInterval(async()=>{
  if(bootProgress.isDesktopReady()||!files?.ready||files.failed){clearInterval(desktopProbeTimer);desktopProbeTimer=null;return;}
  if(files.busy||files.pending)return;
  try{const state=await files.desktopStatus();if(activeSession===session&&state.desktop===true)markDesktopReady();}
  catch{/* keep the real boot log and the optional UART signal available */}
 },1000);
}
const mobileTerminal=attachMobileTerminal({
 term,canSend:()=>!!vm&&linuxReady&&!terminalRestarting&&!$('terminal').hidden,
 send:text=>{if(text)term.paste(text);vm.serial0_send('\r');}
});
const mobileWorkspace=attachMobileWorkspace({
 onOpen(){closeControlPanel();closeRestartPanel();mobileTerminal.closeSelection();usbSettings.open=false;},
 onReturn(){scheduleTerminalResize();}
});
const panels=createWorkspacePanels({
 status,
 storageBusy:()=>!!activeSession?.storageBusy,
 onControlsChanged:renderStorageNote,
 canInsert:()=>!!vm&&linuxReady,
 onInsert:command=>{
   if(!vm||!activeSession||!linuxReady||/[\r\n\x00]/.test(command))return;
   // Ignore consecutive clicks on the same reference for 700 ms. Keep
   // the guard per Linux session and independent of the rebuilt cards.
   const now=performance.now(),previous=activeSession.lastReferenceInsert;
   activeSession.lastReferenceInsert={command,time:now};
   if(previous?.command===command&&now-previous.time<700)return;
   // Command reference always targets the serial console, never an arbitrary
   // focused desktop application, and does not send an Enter keystroke.
   if(document.pointerLockElement===screen)document.exitPointerLock();
   mobileWorkspace.showTerminal();showView(false);if($('lab-runtime').classList.contains('lab-mobile-runtime'))mobileTerminal.insert(command);else{term.focus();vm.serial0_send(command);}
   status('Command inserted · review it and press Enter to run');
 }
});
// The Linux Box runtime now uses only the existing 64-bit guest.
// The bundled emulator uses a separate 64-bit guest memory above 3 GiB.
const memoryChoices=new Set([512,1024,2048,4096]);
const memoryInputs=[...document.querySelectorAll('input[name="vm-memory"]')];
const defaultMemory=initialVmRam();
const initialMemoryInput=memoryInputs.find(input=>Number(input.value)===defaultMemory);
if(initialMemoryInput)initialMemoryInput.checked=true;
const selectedMemory=()=>Number(memoryInputs.find(input=>input.checked)?.value);
const memoryNote=$('memory-note');
// Minimal valid module with a 32-bit and a 64-bit linear memory. This
// checks both features required by the bundled large-memory Wasm build.
const supportsLargeMemory=typeof WebAssembly!=='undefined'&&WebAssembly.validate(new Uint8Array([0,97,115,109,1,0,0,0,5,5,2,0,0,4,0]));
if(!supportsLargeMemory){
 $('memory-large').disabled=true;
 $('memory-large').parentElement.title='This browser does not support 4096 MB (Memory64).';
}
function updateMemoryNote(){
 const large=selectedMemory()>3072;
 memoryNote.hidden=!large;
 memoryNote.textContent=large?'4 GB requires sufficient available system memory.':'';
}
memoryInputs.forEach(input=>input.addEventListener('change',updateMemoryNote));
updateMemoryNote();
const diskMode=new URLSearchParams(location.search).get('storage')!=='ram';
const lowMemoryTest=new URLSearchParams(location.search).get('ram')==='256';
if(lowMemoryTest){
 const label=document.createElement('label');
 label.innerHTML='<input type="radio" name="vm-memory" value="256"><span>256 MB</span>';
 document.querySelector('.lab-memory-options').prepend(label);
 memoryChoices.add(256);memoryInputs.unshift(label.firstElementChild);
 label.firstElementChild.addEventListener('change',updateMemoryNote);
}
let diskCleanup=Promise.resolve();
try{if(localStorage.getItem('bitpirate-linuxlab-storage-prototype-used'))
 diskCleanup=import('./opfs-disk.js?v=65.6').then(m=>m.sweepPrototypeDisks()).catch(()=>{});
}catch{}
const profile={base:'./vendor/v86-x64/',image:'TinyCorePure64-17.1-bitpirate-v63.iso',imageBytes:132448256,ram:defaultMemory,vga:16,acpi:true};
// The estimate is the versioned ISO plus one emulator Wasm build, loader
// and both BIOS images. HTTP cache/compression can reduce actual transfer.
const emulatorBytes=3184321+381780+36352+131072;
const imageDownloadLabel=$('boot-download-size');
imageDownloadLabel.textContent='≈'+Math.round((profile.imageBytes+emulatorBytes)/1000000)+' MB download';
const firstCacheCheck=hasCachedLinuxImage(profile.base+'images/'+profile.image).catch(()=>false);
void firstCacheCheck.then(cached=>{
 if(cached){imageDownloadLabel.textContent='Image cached';imageDownloadLabel.title='Linux image is saved locally; no full image download is needed.';}
});
let diskPreviewGeneration=0;
async function refreshDiskPreview(cacheCheck=firstCacheCheck){
 if(activeSession)return;
 const generation=++diskPreviewGeneration;
 const label=$('disk-preview-value'),tip=$('disk-preview-tip');
 const show=(value,message)=>{
   if(generation!==diskPreviewGeneration||activeSession)return;
   label.textContent=value;tip.textContent=message;
 };
 const quotaHint='Local disk, not VM RAM: allow persistent storage for this site in Firefox or free other site data in Chrome (max. 256 GB).';
 if(!diskMode){show('RAM storage','RAM mode is selected. Remove the storage=ram parameter to use the browser disk.');return;}
 try{
   const [cached,module]=await Promise.all([cacheCheck,import('./opfs-disk.js?v=65.6'),diskCleanup]);
   const result=await module.estimateStorageDisk(cached?0:profile.imageBytes);
   if(result?.saved&&Number.isSafeInteger(result.bytes)){
     show('Up to '+(result.bytes/1024**3)+' GB storage',quotaHint);
   }else if(Number.isSafeInteger(result?.bytes)&&result.bytes>=1024**3){
     show('Up to '+(result.bytes/1024**3)+' GB storage',quotaHint);
   }else{
     show('RAM storage','Local browser storage is unavailable or too limited. Files will use VM RAM.');
   }
 }catch{
   show('Disk unavailable','Local browser storage could not be estimated. Browser limits apply.');
 }
}
void refreshDiskPreview();
// Recheck after a user returns from browser settings; never open a volume here.
window.addEventListener('focus',()=>{if(!activeSession)void refreshDiskPreview(hasCachedLinuxImage(profile.base+'images/'+profile.image).catch(()=>false));});
// Warn only while a Linux session is starting or running. Browser-generated
// dialogs cannot reliably display custom text; the Files pane explains why.
function warnLeavingLinux(event){event.preventDefault();event.returnValue=true;}
function sessionListener(session,event,callback){
 const listener=(...args)=>{if(activeSession===session&&!session.closed)callback(...args);};
 session.listeners.push([event,listener]);session.vm.add_listener(event,listener);
}
function destroyEmulator(emulator){
 if(!emulator)return;
 // This pinned v86 build's public destroy() awaits a scheduled stop tick.
 // On pagehide the browser may freeze timers immediately (BFCache). When
 // its core is running, perform only the already-requested STOP tick now,
 // never another execution tick, so public destroy can release adapters.
 try{
  const core=emulator.v86;
  if(core&&typeof core.stop==='function'&&core.running){
   core.stop();
   if(core.stopping&&typeof core.do_tick==='function'){
    // The pinned v86 schedules a yield with tick_counter. Invalidate
    // that queued callback before forcing the stop, so it cannot emit a
    // second stopped event after the old adapters have been destroyed.
    if(Number.isSafeInteger(core.tick_counter))core.tick_counter++;
    core.do_tick();
   }
  }
 }catch{}
 try{Promise.resolve(emulator.destroy?.()).catch(()=>{});}catch{}
}
function releaseEmulator(session){
 const emulator=session.vm;
 if(!emulator)return;
 session.restoreCpuScheduling?.();session.restoreCpuScheduling=null;
 for(const [event,listener] of session.listeners){
  try{emulator.remove_listener?.(event,listener);}catch{}
 }
 session.listeners.length=0;session.vm=null;
 if(session.loaded)destroyEmulator(emulator);
 else{
  // v86 may still be asynchronously constructing the CPU or downloading
  // its read-only boot resources. Do not let late completion start a stale
  // VM in a page that is leaving or has returned from BFCache.
  const loaded=()=>{
   try{emulator.remove_listener?.('emulator-loaded',loaded);}catch{}
   destroyEmulator(emulator);
  };
  emulator.add_listener('emulator-loaded',loaded);
 }
}
function resetLauncher(){
 $('runtime-actions').hidden=true;$('usb-actions').hidden=true;usbSettings.open=false;
 $('runtime-memory').hidden=true;$('runtime-memory-value').textContent='';
 $('lab-runtime').hidden=true;$('terminal').hidden=true;$('screen').hidden=true;
 $('welcome').hidden=false;$('boot').disabled=false;
 $('launch-feedback').hidden=true;$('launch-feedback').textContent='';
 if(guide.open)guide.close();
 closeRestartPanel();if(restartDialog.open)restartDialog.close();
 if(document.pointerLockElement)document.exitPointerLock();
 restrictedScrollRegion=false;
 try{term.reset();term.clear();}catch{}
 // Do not retain terminal contents, graphical text or pixels in a cached
 // document after the session has ended.
 $('screen').firstElementChild?.replaceChildren();
 const display=$('screen').querySelector('canvas');
 if(display){display.width=display.width;}
 status('Starting Linux…','busy');
}
function storageFeedback(message=''){
 const e=$('storage-feedback');
 e.textContent=message;e.hidden=!message;
}
function renderStorageNote(){
 const session=activeSession,disk=session?.disk;
 const mounted=!!files?.ready&&files.storage==='disk';
 const kept=!!disk?.kept;
 const changing=!!session?.storageBusy;
 const possible=!!files?.ready;
 const note=$('storage-note');
 if(note.dataset.kept!==String(kept))note.dataset.kept=String(kept);
 const title=kept?'Saved storage':'Temporary storage';
 const description=kept?
    (mounted?'Files kept across sessions in this browser.':files?.ready?'Saved disk unavailable · data preserved.':'Opening saved disk…'):
    (files?.ready&&!mounted?'RAM storage · export before closing.':'Files cleared when Linux closes.');
 if($('storage-note-title').textContent!==title)$('storage-note-title').textContent=title;
 if($('storage-note-text').textContent!==description)$('storage-note-text').textContent=description;
 if($('storage-options').hidden===possible)$('storage-options').hidden=!possible;
 const toggle=$('keep-files'),clear=$('clear-saved-files');
 if(toggle.checked!==kept)toggle.checked=kept;
 const disableToggle=!mounted||!disk||changing||!!files?.busy||!!files?.failed||!panels.canAct();
 const disableClear=!files?.clearAllSupported||changing||!!files?.failed||!panels.canAct();
 if(toggle.disabled!==disableToggle)toggle.disabled=disableToggle;
 toggle.closest('label').hidden=!disk||!mounted;
 if(clear.hidden)clear.hidden=false;
 if(clear.disabled!==disableClear)clear.disabled=disableClear;
}
async function confirmStorage(action){
 const dialog=$('storage-confirmation'),clear=action==='clear';
 if(dialog.open)return false;
 $('storage-confirm-title').textContent=clear?'Clear files?':'Stop keeping files?';
 $('storage-confirm-description').textContent=clear?
   'Permanently delete all files and folders in ~/share? Stop running file tasks first. Linux will stay running.':
   'Files in this session remain available, but will be deleted when Linux closes or restarts.';
 const button=$('storage-confirm-action');
 button.textContent=clear?'Clear files':'Stop keeping';
 dialog.returnValue='cancel';
 return new Promise(resolve=>{
   dialog.addEventListener('close',()=>resolve(dialog.returnValue==='confirm'),{once:true});
   dialog.showModal();
 });
}
async function synchronizeStorage(session){
 if(activeSession!==session||session.closed)throw Error('Linux session closed');
 if(files?.storage!=='disk')return;
 if(!files.storageSyncSupported||files.failed)throw Error('Storage synchronization is unavailable. Finish your tasks and retry.');
 if(files.busy)throw Error('Finish the current file transfer first.');
 const until=Date.now()+4000;
 while(files.pending&&activeSession===session&&!files.failed&&Date.now()<until)
   await new Promise(resolve=>setTimeout(resolve,35));
 if(activeSession!==session||session.closed||files.pending||files.busy||files.failed)
   throw Error('File connection busy. Please retry.');
 await files.syncStorage();
 await session.disk.flush();
}
async function restartLinuxSession(){
 const session=activeSession;if(!session||session.storageBusy)return;
 session.storageBusy=true;panels.update();renderStorageNote();
 try{
   if(session.disk?.kept){
     status('Saving files…','busy');
     await synchronizeStorage(session);
   }
   if(activeSession!==session)return;
   if(await closeLinuxSession())$('boot').click();
 }catch(error){
   if(activeSession===session){storageFeedback(error.message);status(error.message,'error');}
 }finally{
   if(activeSession===session){session.storageBusy=false;panels.update();renderStorageNote();}
 }
}
$('keep-files').onchange=async()=>{
 const session=activeSession,disk=session?.disk,value=$('keep-files').checked;
 renderStorageNote();
 if(!session||!disk||session.storageBusy||files?.storage!=='disk'||!panels.canAct())return;
 if(!value&&!await confirmStorage('disable'))return;
 if(activeSession!==session||!panels.canAct())return;
 session.storageBusy=true;storageFeedback();panels.update();
 try{
   if(value){status('Saving files…','busy');await synchronizeStorage(session);}
   if(activeSession!==session)return;
   await disk.setKept(value);
   status(value?'Files will be kept between sessions':'Files will be cleared when Linux closes');
 }catch(error){if(activeSession===session){storageFeedback(error.message);status(error.message,'error');}}
 finally{if(activeSession===session){session.storageBusy=false;panels.update();renderStorageNote();}}
};
$('clear-saved-files').onclick=async()=>{
 const session=activeSession,client=files;
 if(!session||!client?.clearAllSupported||!panels.canAct())return;
 if(!await confirmStorage('clear')||activeSession!==session||files!==client||!panels.canAct())return;
 await panels.clearAll(async()=>{
   if(client.storage==='disk'&&session.disk)await session.disk.flush();
 });
};
function update9pPanel(session,message=''){
 const server=session?.direct9p;
 $('lab-9p-panel').hidden=!session?.experiment9p;
 $('lab-9p-select').disabled=!server||!linuxReady;
 $('lab-9p-info').textContent=message||(server?server.summary().files+' files shared':'Preparing 9P…');
}
$('lab-9p-select').onclick=()=>{if(activeSession?.direct9p&&linuxReady)$('lab-9p-input').click();};
$('lab-9p-input').onchange=()=>{
 const session=activeSession,files=Array.from($('lab-9p-input').files||[]);
 $('lab-9p-input').value='';
 if(!session?.direct9p||!files.length)return;
 try{session.direct9p.addFiles(files);update9pPanel(session);}
 catch(error){update9pPanel(session,error.message);}
};
let sessionClosing=null;
function closeLinuxSession(){
 if(sessionClosing)return sessionClosing;
 const session=activeSession;
 if(!session)return Promise.resolve(true);
 session.startupGuard?.stop();
 mobileTerminal.reset();
 session.closed=true;activeSession=null;
 session.direct9p?.close();session.direct9p=null;update9pPanel(null);
 window.removeEventListener('beforeunload',warnLeavingLinux);
 serialEnabled=false;linuxReady=false;terminalRestarting=false;term.options.disableStdin=false;restartButton.disabled=true;clearTerminal.disabled=true;controlToggle.disabled=true;closeControlPanel();
 clearTimeout(terminalResizeTimer);terminalResizeTimer=null;
 vm=null;files=null;
 clearInterval(desktopProbeTimer);desktopProbeTimer=null;
 session.downloadController.abort();
 // Stop the guest and discard transient transfer buffers; the disk
 // worker independently retains or discards the volume using its marker.
 // Explicit downloads and the Linux image cache are untouched.
 session.control?.dispose();session.control=null;
 session.files?.dispose();session.files=null;
 mobileWorkspace.reset();panels.reset();bootProgress.reset();
 void usb.disconnect('USB disconnected',true);
 releaseEmulator(session);
 const closing=Promise.resolve(session.disk?.close()).then(()=>true,error=>{
   if(!activeSession){
     $('launch-feedback').textContent='Disk close: '+error.message+' · saved files were not intentionally removed.';
     $('launch-feedback').hidden=false;
   }
   return false;
 });
 $('disk-error').hidden=true;$('disk-retry').onclick=null;
 if($('storage-confirmation').open)$('storage-confirmation').close('cancel');
 storageFeedback();renderStorageNote();
 resetLauncher();
 $('boot').disabled=true;
 // Keep the launcher blocked until the previous worker has closed its
 // handles and released the saved-volume lock, including repeated close calls.
 sessionClosing=closing.finally(()=>{sessionClosing=null;if(!activeSession)$('boot').disabled=false;});
 return sessionClosing;
}
// beforeunload only warns. Cleanup must not run when the user cancels that
// dialog, switches tabs, or the document is merely hidden. pagehide denotes
// actual navigation/close, including a document entering the back/forward
// cache. Restoring it must never restore the previous Linux user's files.
window.addEventListener('pagehide',()=>{
 if(activeSession)exitedLinuxSession=true;
 closeLinuxSession();
});
window.addEventListener('pageshow',event=>{
 if(!event.persisted||!exitedLinuxSession)return;
 closeLinuxSession();
 // A frozen JS heap can retain asynchronous emulator initialization or
 // in-flight browser stream promises even after pagehide. Start a fresh
 // document on BFCache return; this does not remove any HTTP cache entries.
 window.location.reload();
});
function launchFeedback(message){
 const feedback=$('launch-feedback');
 feedback.textContent=message;feedback.hidden=false;
}
async function failStartup(session,reason){
 if(activeSession!==session||session.closed||linuxReady)return;
 // Keep the existing landing card and error line; never add a modal.
 const closing=closeLinuxSession();
 $('boot').disabled=true;
 launchFeedback('Startup failed: '+reason);
 const clean=await closing;
 if(!activeSession){$('boot').disabled=false;if(!clean)launchFeedback('Startup failed: '+reason+' Saved files were not intentionally removed.');}
}
function loadScript(src,signal){
 if(globalThis.V86||globalThis.V86Starter)return Promise.resolve();
 return new Promise((resolve,reject)=>{
  const script=document.createElement('script');
  const done=()=>{signal?.removeEventListener('abort',abort);script.onload=null;script.onerror=null;};
  const abort=()=>{done();script.remove();reject(signal.reason||Error('Startup cancelled'));};
  if(signal?.aborted){abort();return;}
  script.src=src;
  script.onload=()=>{done();resolve();};
  script.onerror=()=>{done();script.remove();reject(Error('Could not load the emulator. Check your connection and retry.'));};
  signal?.addEventListener('abort',abort,{once:true});
  document.head.append(script);
 });
}
$('boot').onclick=async()=>{
 if(activeSession||sessionClosing)return;
 if(typeof WebAssembly!=='object'){
   launchFeedback('WebAssembly is unavailable in this browser. Try a supported browser.');return;
 }
 if(!globalThis.isSecureContext||!globalThis.crypto?.subtle){
   launchFeedback('Start Linux over HTTPS or localhost to verify the Linux image.');return;
 }
 // The public launcher currently exposes CLI only. Keep the desktop runtime intact.
 const mode='cli';
 const requestedMemory=selectedMemory();
 const memoryMiB=memoryChoices.has(requestedMemory)&&(requestedMemory<=3072||supportsLargeMemory)?requestedMemory:profile.ram;
 const wasmFile=memoryMiB>3072?'v86-mem64.wasm':'v86.wasm';
 const base=profile.base;
 const session={closed:false,loaded:false,downloadController:new AbortController(),vm:null,files:null,listeners:[]};
 activeSession=session;
 session.startupGuard=createStartupGuard(reason=>void failStartup(session,reason));
 session.startupGuard.phase('No download progress. Check your connection and retry.',180000);
 const transferOptions=new URLSearchParams(location.search);
 session.experiment9p=mode==='cli'&&transferOptions.get('experimental9p')==='1';
 session.prefer9p=mode==='cli'&&transferOptions.get('transport')!=='legacy'&&typeof File==='function'&&typeof Blob.prototype.slice==='function'&&typeof Blob.prototype.arrayBuffer==='function'&&!!globalThis.crypto?.getRandomValues;
 update9pPanel(session);
 const memoryLabel=memoryMiB>=1024?(memoryMiB/1024)+' GB':memoryMiB+' MB';
 $('runtime-memory-value').textContent=memoryLabel;
 $('runtime-memory').title=memoryLabel+' VM RAM allocated. Some tools load entire files into RAM. Choose more RAM before starting Linux to work with large files.';$('runtime-memory').setAttribute('aria-label',$('runtime-memory').title);
 $('runtime-memory').hidden=false;
 launchMode=mode;serialEnabled=false;renderUsb('disconnected');clearInterval(desktopProbeTimer);desktopProbeTimer=null;
 for(const control of document.querySelectorAll('.graphical-only'))control.hidden=mode!=='desktop';
 linuxReady=false;terminalRestarting=false;term.options.disableStdin=false;restrictedScrollRegion=false;restartButton.disabled=true;clearTerminal.disabled=true;controlToggle.disabled=true;closeControlPanel();
 $('launch-feedback').hidden=true;$('launch-feedback').textContent='';
 window.addEventListener('beforeunload',warnLeavingLinux);
 $('boot').disabled=true;$('welcome').hidden=true;$('runtime-actions').hidden=mode!=='desktop';$('usb-actions').hidden=false;$('lab-runtime').hidden=false;
 panels.begin();mobileWorkspace.reset();
 bootProgress.begin('Tiny Core x64',mode==='desktop'?'Graphical · Experimental':'CLI · '+memoryMiB+' MB RAM',{graphical:mode==='desktop'});
 $('desktop').textContent='Desktop';
 showView(mode==='desktop');
 const downloadController=session.downloadController;
 status('Loading Tiny Core x64 · '+(mode==='desktop'?'Graphical':'CLI')+' mode…','busy');try{
 bootProgress.advance(1,'Loading the Linux image…');
 const isoUrl=base+'images/'+profile.image;
 // Both views use the same verified ISO bytes (local ISO or static parts).
 // The native desktop retains its boot menu; CLI boots the text profile.
 // Start loading the emulator and Linux image in parallel.
 const [,bootOptions]=await Promise.all([
   loadScript(base+'build/libv86.js?v=65.1',downloadController.signal),
   linuxBootOptions(isoUrl,{desktop:mode==='desktop',parallelism:transferOptions.get('download')==='serial'?1:2,signal:downloadController.signal,onProgress:progress=>{if(activeSession===session){session.startupGuard.pulse();bootProgress.downloadProgress(progress);}}})
 ]);
 if(activeSession!==session||session.closed)return;
 session.startupGuard.phase('Browser storage or boot resources did not respond. Retry or choose less RAM.',300000);
 // Baseline comparison/troubleshooting: retain the standard Tiny Core
 // extension loader without changing the boot image or the saved disk.
 if(mode==='cli'&&new URLSearchParams(location.search).get('boot')==='baseline')
   bootOptions.cmdline+=' lab_native_extensions';
 let overlayPromise;
 function storageOverlay(){
   return overlayPromise??=(async()=>{
     const response=await fetch('./guest/opfs-boot.cpio.gz?v=65.5',{signal:downloadController.signal});
     if(!response.ok)throw Error('Missing storage boot overlay');
     const overlay=await response.arrayBuffer();
     if(overlay.byteLength>1024*1024)throw Error('Invalid storage boot overlay');
     // A cached pre-retention overlay must never see a retained disk.
     const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',overlay)),b=>b.toString(16).padStart(2,'0')).join('');
     if(hash!=='e34068adfbba7128d649d91ee008485c0104ad043bebe11981833cb522023c70')throw Error('Storage boot overlay version mismatch');
     return overlay;
   })();
 }
 function appendStorageOverlay(overlay){
   const original=new Uint8Array(bootOptions.initrd.buffer);
   const combined=new Uint8Array(original.length+overlay.byteLength);
   combined.set(original);combined.set(new Uint8Array(overlay),original.length);
   bootOptions.initrd={buffer:combined.buffer};
 }
 if(diskMode&&mode==='cli'){
   bootProgress.advance(1,'Preparing browser disk…');
   let disk;
   try{
     await diskCleanup;
     if(activeSession!==session||session.closed)return;
     const {openPrototypeDisk}=await import('./opfs-disk.js?v=65.6');
     disk=await openPrototypeDisk((error,retry)=>{
       if(activeSession!==session)return;
       $('disk-error-text').textContent=retry?'Storage write/read failed. Free browser or system disk space, then retry. '+error.message:'Storage connection failed. Restart Linux when ready. '+error.message;
       const button=$('disk-retry');button.hidden=!retry;button.onclick=retry?()=>{button.disabled=true;retry();}:null;button.disabled=false;
       $('disk-error').hidden=false;
     },()=>{if(activeSession===session){$('disk-error').hidden=true;$('disk-retry').onclick=null;}});
     if(activeSession!==session||session.closed){void disk.close().catch(()=>{});return;}
     const overlay=await storageOverlay();
     appendStorageOverlay(overlay);
     session.standardOverlayReady=true;
     bootOptions.cmdline+=' '+(disk.resumed?'lab_opfs_resume':'lab_opfs_fresh');
     session.disk=disk;
     renderStorageNote();
   }catch(error){
     void disk?.close().catch(()=>{});
     if(activeSession!==session||session.closed)return;
     // Never silently hide a saved volume or fall back on a lock conflict.
     if(error.name==='SavedDiskInUse'||error.name==='SavedDiskInvalid')throw error;
     if(disk?.kept)throw Error('Saved disk could not start: '+error.message+' · data preserved.');
     // A browser lacking OPFS, locks or quota retains the old RAM workspace.
     status('Browser disk unavailable · RAM storage','warning');
     session.diskFallback=true;
   }
 }
 if(mode==='cli'&&!session.disk){
   try{appendStorageOverlay(await storageOverlay());session.standardOverlayReady=true;}
   catch{/* Keep legacy RAM boot available even if this optional overlay cannot load. */}
 }
 if(activeSession!==session||session.closed){void session.disk?.close().catch(()=>{});return;}
 if(session.prefer9p||session.experiment9p){
   try{
     if(!session.standardOverlayReady)throw Error('Standard boot overlay unavailable');
     const response=await fetch('./guest/9p-prototype.cpio.gz?v=65.5',{signal:downloadController.signal});
     if(!response.ok)throw Error('9P module overlay unavailable');
     const overlay=await response.arrayBuffer();
     if(overlay.byteLength>1024*1024)throw Error('Invalid 9P module overlay');
     const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',overlay)),b=>b.toString(16).padStart(2,'0')).join('');
     if(hash!=='6be93f78e5aa667557aea10a8f502c4c5c00eb9748be09c1e8f2e3aad83b011f')throw Error('9P module overlay checksum mismatch');
     const {Readonly9p}=await import('./readonly-9p.js?v=61');
     if(activeSession!==session||session.closed)return;
     session.direct9p=new Readonly9p();
     appendStorageOverlay(overlay);
     bootOptions.filesystem={handle9p:session.direct9p.handle9p};
     bootOptions.cmdline+=' lab_9p_experiment';
     update9pPanel(session,'9P enabled · starting Linux');
   }catch(error){
     if(activeSession!==session||session.closed)return;
     update9pPanel(session,'9P unavailable: '+error.message+' · regular Files remains available.');
   }
 }
 const Emulator=globalThis.V86||globalThis.V86Starter;if(!Emulator)throw new Error('v86 constructor unavailable');
 bootProgress.advance(1,'Initializing the emulator…');
 session.startupGuard.phase('Emulator did not start. Check the connection or choose less RAM, then retry.',180000);
 vm=session.vm=new Emulator({wasm_path:base+'build/'+wasmFile,memory_size:memoryMiB*1024*1024,vga_memory_size:profile.vga*1024*1024,bios:{url:base+'bios/seabios.bin'},vga_bios:{url:base+'bios/vgabios.bin'},...bootOptions,...(session.disk?{hda:session.disk,boot_order:0x123}:{}),acpi:profile.acpi,screen_container:$('screen'),disable_keyboard:mode==='cli',uart1:true,uart2:true,virtio_console:true,autostart:true});
 sessionListener(session,'emulator-loaded',()=>{session.loaded=true;session.startupGuard.pulse();});
 sessionListener(session,'download-progress',()=>session.startupGuard.pulse());
 sessionListener(session,'download-error',detail=>session.startupGuard.fail(startupResourceError(detail)));
 if(mode==='cli')session.control=new LabTerminalControl(vm,updateRestartDialog);
 files=session.files=new LabFiles(vm,()=>{
   if(activeSession!==session||session.closed)return;
   bootProgress.filesReady();panels.ready();scheduleTerminalResize();updateRestartDialog();
   renderStorageNote();
   if(session.direct9p)update9pPanel(session);
   if(files.storage==='ram'&&diskMode)status(session.disk?.kept?'Saved disk unavailable · data preserved':'Linux ready · RAM storage fallback','warning');
   startDesktopProbe();
 },()=>{
   if(activeSession===session&&!session.closed){panels.update();renderStorageNote();if(!files.waiting&&!files.recovering)scheduleTerminalResize();}
 },{expectV2:session.standardOverlayReady===true});
 files.direct9p=session.prefer9p?(session.direct9p||null):null;
 files.flushImport=()=>session.files?.storage==='disk'&&session.disk?session.disk.flush():Promise.resolve();
 panels.setClient(files);
 if(mode==='desktop'){
   let message='';
   sessionListener(session,'serial2-output-byte',byte=>{
     if(byte===10){
       if(message.trim()==='LAB_DESKTOP_READY'){
         markDesktopReady();
       }
       message='';
     }else message=(message+String.fromCharCode(byte)).slice(-64);
   });
 }
 sessionListener(session,'serial0-output-byte',b=>{session.startupGuard.pulse();bootProgress.serialByte(b);term.write(Uint8Array.of(b));});sessionListener(session,'serial1-output-byte',byte=>usb.send(byte));
 sessionListener(session,'emulator-ready',()=>{
   session.startupGuard.phase('Linux did not reach the shell. Try less RAM or restart the browser, then retry.',300000);
   // Use short CPU bursts for the public CLI; ?cpu=baseline retains the
   // upstream scheduler for troubleshooting and A/B benchmarking.
   if(mode==='cli'&&new URLSearchParams(location.search).get('cpu')!=='baseline'){
    session.restoreCpuScheduling?.();
    session.restoreCpuScheduling=optimizeCpuScheduling(session.vm,{
     shouldContinue:()=>activeSession===session&&!session.closed,
    });
   }
   bootProgress.advance(2,'Linux kernel is starting…');status('Linux is booting · USB connection is optional','busy');serialEnabled=true;restartButton.disabled=false;renderUsb('disconnected');$('capture').disabled=false;$('paste').disabled=false;$('copy').disabled=false;});
 }catch(e){
  if(activeSession!==session)return;
  await failStartup(session,e?.message||String(e));
 }};
term.onData(s=>{if(vm&&!terminalRestarting)vm.serial0_send(s);});

function showView(desktop){if(desktop){closeControlPanel();closeRestartPanel();mobileTerminal.closeSelection();}$('console-title').textContent=desktop?$('desktop').textContent:'Terminal';$('terminal-title-icon').toggleAttribute('hidden',desktop);$('desktop-title-icon').toggleAttribute('hidden',!desktop);$('screen').hidden=!desktop;$('terminal').hidden=desktop;$('terminal-actions').hidden=desktop;$('desktop').hidden=desktop;$('console').hidden=!desktop;if(!desktop)requestAnimationFrame(()=>{fit.fit();scheduleTerminalResize();if(!$('lab-runtime').classList.contains('lab-mobile-runtime'))term.focus();});}
$('desktop').onclick=()=>showView(true);$('console').onclick=()=>showView(false);$('fullscreen').onclick=()=>(screen.hidden?$('terminal'):screen).requestFullscreen().catch(e=>status(e.message,'error'));

const screen=$('screen'), canvas=screen.querySelector('canvas');
function resizeScreen(){if(screen.hidden||!canvas.width||!canvas.height)return; const scale=Math.min(screen.clientWidth/canvas.width,screen.clientHeight/canvas.height); if(!Number.isFinite(scale)||scale<=0)return; canvas.style.width=Math.floor(canvas.width*scale)+'px';canvas.style.height=Math.floor(canvas.height*scale)+'px';}
new ResizeObserver(resizeScreen).observe(screen);
new MutationObserver(resizeScreen).observe(canvas,{attributes:true,attributeFilter:['width','height']});
document.addEventListener('fullscreenchange',resizeScreen);

// Translate browser characters to US guest scancodes, independent of host layout.
const rows = [["1234567890-=", "!@#$%^&*()_+", 2], ["qwertyuiop[]", "QWERTYUIOP{}", 16], ["asdfghjkl;'", 'ASDFGHJKL:"', 30], ["\\zxcvbnm,./", "|ZXCVBNM<>?", 43]];
const keys = new Map([[' ',[57,false]],['\n',[28,false]],['\t',[15,false]]]);
for(const [lo,hi,start] of rows) for(let i=0;i<lo.length;i++){keys.set(lo[i],[start+i,false]);keys.set(hi[i],[start+i,true]);}
let hostShift=false;
window.addEventListener("keydown",e=>{hostShift=e.shiftKey;},true);window.addEventListener("keyup",e=>{hostShift=e.shiftKey;},true);
function sendChar(ch){const k=keys.get(ch);if(!k)return false;const [code,shift]=k;vm.keyboard_send_scancodes([...(hostShift?[170,182]:[]),...(shift?[42]:[]),code,code|128,...(shift?[170]:[]),...(hostShift?[42]:[])]);return true;}
keys.set('`',[41,false]);keys.set('~',[41,true]);
const intercepted=new Set();
function desktopActive(){return vm&&!screen.hidden&&!guide.open;}
window.addEventListener('keydown',e=>{if(!desktopActive()||e.target.closest?.('button,select,input,textarea,summary,.toolbar,.lab-side-pane,.lab-boot-overlay')||$('keyboard').value==='us'||e.ctrlKey||e.metaKey||e.altKey&&!e.getModifierState('AltGraph'))return;if(!keys.has(e.key))return;e.preventDefault();e.stopImmediatePropagation();intercepted.add(e.code);sendChar(e.key);},true);
window.addEventListener('keyup',e=>{if(intercepted.delete(e.code)){e.preventDefault();e.stopImmediatePropagation();}},true);
function graphicalActive(){return desktopActive()&&getComputedStyle(canvas).display!=='none';}
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function injectText(text){
 const session=activeSession;
 if(!session||!vm)return;
 if(!desktopActive()){
   if(typeof term.paste==='function')term.paste(text);else vm.serial0_send(text);
   return;
 }
 let skipped=0;
 for(const ch of text.replace(/\r\n?/g,'\n')){
   if(activeSession!==session||!vm)return;
   if(!sendChar(ch))skipped++;
   await delay(12);
 }
 if(skipped)status('Paste: '+skipped+' unsupported characters skipped','warning');
}
// Native applications can paste the X selections. Aterm under Xvesa did
// not reliably accept a virtual Shift+Insert, so Ctrl+V types short ASCII
// snippets after synchronization; Ctrl+Shift+V sends the application's Ctrl+V.
function releaseGuestModifiers(){
 // The physical Ctrl/Shift key may still be down when the browser intercepts
 // a shortcut. Release guest modifiers before emitting the chosen combo.
 vm.keyboard_send_scancodes([157,0xe0,157,170,182,0xe0,219,0xe0,220]);
}
function guestNativePasteKeys(){
 releaseGuestModifiers();
 vm.keyboard_send_scancodes([29,47,175,157]);
}
async function pasteIntoLinux(text,native=false){
 if(!text||!vm)return;
 const session=activeSession;
 if(graphicalActive()&&files?.ready&&!files.failed&&!files.busy&&!files.pending){
   try{
     await files.writeClipboard(text);
     if(activeSession!==session||!vm)return;
     const normalized=text.replace(/\r\n?/g,'\n');
     if(native){
       guestNativePasteKeys();
       status('Guest clipboard updated · native paste');
     }else if(normalized.length<=1024&&Array.from(normalized).every(ch=>keys.has(ch))){
       releaseGuestModifiers();
       await injectText(normalized);
       status('Text pasted into Linux');
     }else{
       // Do not lose Unicode or spend minutes typing long text. It is now in
       // both native X selections, ready for the application's own Paste.
       status('Guest clipboard updated · use native Paste or middle-click');
     }
     return;
   }catch(e){if(activeSession!==session||!vm)return;status('X clipboard: '+e.message+' · typing text instead','warning');}
 }
 if(activeSession!==session||!vm)return;
 if(desktopActive())releaseGuestModifiers();
 await injectText(text);
}
async function pasteText(native=false){
 let text;
 try{text=await navigator.clipboard.readText();}
 catch{ text=window.prompt('Paste text into Linux'); }
 if(text!==null&&text!==undefined)await pasteIntoLinux(text,native);
}
async function selectedText(primary=false,nativeCopy=false){
 if(!desktopActive()){
   const text=term.getSelection();
   if(!text)throw new Error('Select text in Console first');
   return text;
 }
 if(nativeCopy){
   releaseGuestModifiers();
   vm.keyboard_send_scancodes([29,46,174,157]);
   await delay(100);
 }
 if(!graphicalActive()||!files?.ready||files.failed)throw new Error('The guest X clipboard is not ready');
 const text=await files.readClipboard(primary?'primary':'clipboard',true);
 if(!text)throw new Error('No text in the guest clipboard');
 return text;
}
async function copyText(primary=false,nativeCopy=false){
 const pendingText=selectedText(primary,nativeCopy);
 try{
   // Begin a promise-backed clipboard write during the user gesture whenever
   // available, so asynchronous guest clipboard reads retain browser activation.
   if(typeof ClipboardItem!=='undefined'&&navigator.clipboard?.write){
     try{
       const item=new ClipboardItem({'text/plain':pendingText.then(text=>new Blob([text],{type:'text/plain'}))});
       await navigator.clipboard.write([item]);status('Copied from Linux');return;
     }catch{}
   }
   const text=await pendingText;
   try{await navigator.clipboard.writeText(text);status('Copied from Linux');}
   catch{window.prompt('Copy text from Linux',text);}
 }catch(e){status('Copy: '+e.message,'error');}
}
$('paste').onclick=()=>pasteText();
$('copy').onclick=()=>copyText(desktopActive());
term.attachCustomKeyEventHandler(e=>{
 if(terminalRestarting){e.preventDefault();return false;}
 if(e.type!=='keydown'||!vm||desktopActive()||e.isComposing||e.getModifierState?.('AltGraph'))return true;
 const key=String(e.key||'').toLowerCase();
 if((e.ctrlKey||e.metaKey)&&!e.altKey){
  if(key==='c'&&term.hasSelection()){
   e.preventDefault();e.stopPropagation();if(!e.repeat)copyText();return false;
  }
  // Preserve native browser paste; literal Ctrl+V is in the Ctrl panel.
  if(key==='v'){
   if(e.shiftKey){e.preventDefault();pasteText();}
   return false;
  }
 }
 const byte=controlByteForEvent(e);
 const sequence=byte===null?fallbackKeySequence(e,term.modes):String.fromCharCode(byte);
 if(sequence!==null){
  e.preventDefault();e.stopPropagation();vm.serial0_send(sequence);return false;
 }
 return true;
});
window.addEventListener('keydown',e=>{
 if(!desktopActive()||e.target.closest?.('button,select,input,textarea,summary,.toolbar,.lab-side-pane,.lab-boot-overlay')||
     !(e.ctrlKey||e.metaKey)||e.altKey)return;
 const key=e.key.toLowerCase();
 if(key!=='v'&&key!=='c')return;
 // On a VGA text console keep Ctrl+C as the guest interrupt.
 if(key==='c'&&!e.shiftKey&&!graphicalActive())return;
 e.preventDefault();e.stopImmediatePropagation();intercepted.add(e.code);if(e.repeat)return;
 if(key==='v')pasteText(e.shiftKey);
 else copyText(e.shiftKey,!e.shiftKey);
},true);
$('keyboard').options[0].textContent='Keyboard: Auto ('+navigator.language+')';

// v86 consumes relative mouse movement while the browser locks the pointer.
async function captureMouse(){
 if(!desktopActive())return;
 try{await screen.requestPointerLock();}catch(e){status('Mouse capture: '+e.message,'error');}
}
$('capture').onclick=()=>{if(document.pointerLockElement===screen)document.exitPointerLock();else captureMouse();};
canvas.addEventListener('click',()=>{if(!document.pointerLockElement)captureMouse();});
document.addEventListener('pointerlockchange',()=>{
 const locked=document.pointerLockElement===screen;
 screen.classList.toggle('mouse-captured',locked);
 $('capture').textContent=locked?'Release mouse':'Capture mouse';
 status(locked?'Mouse captured · Esc to release · Ctrl+V to paste':'Mouse released');
});
document.addEventListener('pointerlockerror',()=>status('Mouse capture unavailable; click Capture mouse again','warning'));
$('console').addEventListener('click',()=>{if(document.pointerLockElement===screen)document.exitPointerLock();});
// Keep graphical context menus native: the mouse button reaches v86, while
// the browser's own context-menu overlay is suppressed only in the guest.
screen.addEventListener('contextmenu',e=>e.preventDefault());
window.addEventListener('paste',e=>{
 if(!desktopActive()||e.target.closest?.('input,textarea,.lab-side-pane,.lab-boot-overlay'))return;
 const text=e.clipboardData?.getData('text/plain');if(!text)return;
 e.preventDefault();e.stopImmediatePropagation();pasteIntoLinux(text);
},true);

for(const id of ['desktop','console','capture']) $(id).addEventListener('click',()=>{document.querySelector('.options.graphical-only').open=false;});

// The split file and command panels retain the existing LabFiles channel.
