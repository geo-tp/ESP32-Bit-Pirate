import { supportsCaptureMode, preferredCaptureMode } from "./IrLabProtocol.js";
import {irReplayData,irReplayIssue} from "./ParsedIr.js";
const txToggle={RC5:0,RC6:0};
import { IrLabClient } from "./IrLabClient.js";
import { IRLAB } from "./IrLabProtocol.js";
import { CaptureSession } from "./CaptureSession.js";
import { describeRawSignal } from "./SignalRecognition.js";
import { parseIrFile, serializeIrFile, describeDurations } from "./IrFiles.js";
import { downloadBytes } from "../../shared/files/download.js";

const $ = id => document.getElementById(id);
const ids = ["unsupported","connectButton","disconnectButton","connectionStatus","captureMode","startButton","stopButton","clearButton","captureModeHint","captureList","liveTag","captureCount","selectionTitle","selectionSubtitle","waveStatus","waveLabel","waveform","scopeViewport","scopeEmpty","scopeResolution","cursorInfo","zoom","zoomIn","zoomOut","fitWave","timingsText","nativeDetails","inspectWarning","inspectSummary","inspectHeadline","signalInspector","metadataGrid","technicalDetails","replaySelected","protocolPanel","protocolForm","protocolName","protocolPickerToggle","protocolSelectedLabel","protocolPickerPanel","protocolSearch","protocolPopularSection","protocolPopularChips","protocolAllChips","protocolPickerEmpty","protocolCount","protocolOrigin","deviceValue","subdeviceValue","functionValue","sendProtocolButton","remoteEntries","remoteCount","remoteName","importFile","exportAllButton","newRemoteButton","newRawButton","editDialog","editForm","editClose","editCancel","editSubtitle","editName","editCarrier","editTimings","editHint","feedback","logToggle","technicalLog","themeHeaderButton","remoteTabCount","recentCaptures","sendCaptures","workspaceHint","nameDialog","nameForm","buttonName","nameSave","nameCancel","irToast","toastMessage","toastViewRemote","toastDismiss","nameDialogTitle","nameDialogDescription","nameAdvanced","nextButtonName","recordNamedButton","cancelNamedButton","guidedStatus","focusNextButton"];
const ui = Object.fromEntries(ids.map(id => [id, $(id)]));
let client = null;
let busy = false;
let isCapturing = false;
let requestedCaptureMode = "combined";
let capabilities = null;
let selected = null;
let autoSelection = true;
let remoteEntries = [];
let editing = null;
let addingCapture = null;
let renamingRemote = null;
let toastTimer = null;
let renderTimer = null;
let nextEventSequence = null;
let lastHoverX = null;
let armedButtonName = null;
let recordingNamedButton = false;
// Fallback only for older adapters without the paged protocol-list command.
// These are not a guarantee of availability; firmware validates every send.
const LEGACY_PROTOCOLS = ["nec1", "nec2", "apple", "Samsung32", "sony12", "sony15", "sony20", "rc5", "rc6", "jvc", "panasonic", "rca", "SIRC", "SIRC15", "SIRC20", "NEC42", "NEC42ext", "NECx1", "NECx2"];
const POPULAR_PROTOCOLS = ["nec1", "nec2", "apple", "Samsung32", "sony12", "sony15", "sony20", "rc5", "rc6", "jvc", "panasonic", "rca"];
let availableProtocols = [...LEGACY_PROTOCOLS];
let firmwareCatalog = false;

function setProtocol(name) {
  if (!availableProtocols.includes(name)) return;
  ui.protocolName.value = name;
  ui.protocolSelectedLabel.textContent = name;
  ui.protocolPickerToggle.setAttribute("aria-label", `Protocol ${name}, change`);
  renderProtocolPicker();
  toggleProtocolPicker(false);
}
function toggleProtocolPicker(open) {
  ui.protocolPickerPanel.hidden = !open;
  ui.protocolPickerToggle.setAttribute("aria-expanded", String(open));
  if (open) { ui.protocolSearch.value = ""; renderProtocolPicker(); ui.protocolSearch.focus(); }
}
function renderProtocolPicker() {
  const filter = ui.protocolSearch.value.trim().toLowerCase();
  const names = [...availableProtocols].sort((a,b)=>a.localeCompare(b,undefined,{sensitivity:"base"}));
  const popular = POPULAR_PROTOCOLS.filter(name=>names.includes(name));
  const matched = names.filter(name=>name.toLowerCase().includes(filter));
  const createChip = name => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `protocol-chip${ui.protocolName.value===name?" selected":""}`;
    button.textContent = name;
    button.setAttribute("aria-pressed", String(ui.protocolName.value===name));
    button.addEventListener("click",()=>setProtocol(name));
    return button;
  };
  ui.protocolPopularSection.hidden = !!filter;
  ui.protocolPopularChips.replaceChildren(...popular.map(createChip));
  ui.protocolAllChips.replaceChildren(...matched.map(createChip));
  ui.protocolPickerEmpty.hidden = !!matched.length;
  ui.protocolCount.textContent = `(${matched.length})`;
  ui.protocolOrigin.textContent = firmwareCatalog ? `${names.length} from device` : "Common protocols";
}
function updateProtocolCatalog(names, fromFirmware) {
  availableProtocols = [...new Set(names)].filter(name=>/^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/.test(name));
  if (!availableProtocols.length) { availableProtocols = [...LEGACY_PROTOCOLS]; fromFirmware = false; }
  firmwareCatalog = fromFirmware;
  const current = ui.protocolName.value;
  const next = availableProtocols.includes(current) ? current :
    (availableProtocols.includes("nec1") ? "nec1" : availableProtocols[0]);
  ui.protocolName.value = next;
  ui.protocolSelectedLabel.textContent = next;
  renderProtocolPicker();
}

const MAX_RAW = 512;
const DEFAULT_CARRIER = 38000;
const capture = new CaptureSession({
  onCapture(item) {
    if (isRaw(item)) {
      item.recognition = describeRawSignal(item.durations);
      if (item.decoded) {
        const d=item.decoded;
        item.recognition={...item.recognition, protocol:d.name, code:d.state.length ? `${d.bits}-bit state` : fmtHex(d.nativeValue), description:"Firmware decoder"};
      }
    }
    if (armedButtonName && exportable(item)) {
      const name = uniqueName(armedButtonName);
      item.name = name;
      remoteEntries.push({name, captureId:item.id, type:"raw", kind:"raw", durations:[...item.durations],
        frequency:carrierFor(item), source:"Recorded in My Remote", recognition:item.recognition});
      armedButtonName = null;
      recordingNamedButton = false;
      ui.nextButtonName.value = "";
      updateGuidedControls();
      renderRemotes();
      showAddedToast(name);
      status(`${name} recorded and added. Choose the next button.`);
      // Only one complete frame is assigned to this named button. Keep the
      // receiver running, so the next button can be recorded immediately.
    } else if (armedButtonName && item.damaged) {
      status(`Incomplete ${armedButtonName} capture. Press the button again.`,true);
    }
    if (autoSelection) selected = item;
    if (renderTimer === null) renderTimer = setTimeout(() => {
      renderTimer = null;
      renderCaptures();
      renderInspector();
    }, 75);
  },
  onWarning(message) { status(message, true); }
});

let currentWorkspace = "capture";
const tabHints = {
  capture: "Record a button, replay it or add it to your remote.",
  remote: "Your buttons. Rename, remove, test and download them here.",
  send: "Advanced protocol transmission and replay."
};
function showWorkspace(name, {focus=false}={}) {
  if(!["capture","remote","send"].includes(name)) return;
  currentWorkspace=name;
  document.querySelectorAll("[data-workspace]").forEach(tab=>{
    const active=tab.dataset.workspace===name;
    tab.classList.toggle("active",active);
    tab.setAttribute("aria-selected",String(active));
    tab.tabIndex=active?0:-1;
    if(active&&focus)tab.focus();
  });
  for(const key of ["capture","remote","send"]) {
    document.getElementById(`panel-${key}`).hidden=key!==name;
  }
  ui.workspaceHint.textContent=tabHints[name];
  if(name!=="capture")renderQuickCaptures();
  if(name==="capture")requestAnimationFrame(()=>{drawWaveform();});
}
function describeCapture(item) {
  if (!isRaw(item)) return item.decoded?.name || "Decoded";
  const d = item.recognition || describeRawSignal(item.durations);
  return d.protocol ? `${d.protocol} · ${d.code}` : `Unknown · ${d.fingerprint}`;
}
function displayCaptureName(item) {
  if(item.name) return item.name;
  return isRaw(item) ? (item.recognition?.protocol || "Unknown IR") : (item.decoded?.name || "Decoded");
}
function updateGuidedControls() {
  if (!ui.recordNamedButton) return;
  const connected = !!client?.negotiated;
  ui.recordNamedButton.disabled = !connected || busy || !!armedButtonName || remoteEntries.length >= 200;
  ui.cancelNamedButton.hidden = !armedButtonName;
  ui.guidedStatus.classList.toggle("armed",!!armedButtonName);
  ui.guidedStatus.textContent = armedButtonName
    ? `Press ${armedButtonName} on your remote…`
    : !connected ? "Connect Bit Pirate to record."
    : "Choose a name and record.";
}
async function recordNamedButton() {
  if(armedButtonName || busy) return;
  const name = ui.nextButtonName.value.trim();
  if(!name || name.length>64) {
    ui.nextButtonName.focus();ui.nextButtonName.setCustomValidity("Choose a button name first.");ui.nextButtonName.reportValidity();return;
  }
  ui.nextButtonName.setCustomValidity("");
  if (!client?.negotiated || !capabilities?.rawRx) {status("This device must support RAW capture to record a replayable button.",true);return;}
  if(remoteEntries.length>=200) {status("Remote already has 200 buttons.",true);return;}
  const wasCapturing = isCapturing;
  await runOperation("Could not record button",async()=>{
    if(isCapturing && capture.mode==="decoded") {
      await client.stopCapture();isCapturing=false;capture.stop();
    }
    if(!isCapturing) {
      const mode=capabilities.combinedRx && ui.captureMode.value!=="raw" ? "combined" : "raw";
      await beginListening(mode);
      ui.captureMode.value=mode;
    }
    armedButtonName = uniqueName(name);
    recordingNamedButton = !wasCapturing;
    status(`Recording ${armedButtonName}…`);
  });
  updateGuidedControls();
}
async function cancelNamedButton() {
  const shouldStop=recordingNamedButton;
  armedButtonName=null;recordingNamedButton=false;
  if(shouldStop&&isCapturing) await stopCapture();
  updateGuidedControls();
}
function renderQuickCaptures() {
  for(const [container,action,label] of [[ui.recentCaptures,addToRemote,"+ Add"],[ui.sendCaptures,replaySignal,"▶ Replay"]]) {
    if(!container)continue;
    container.replaceChildren();
    const recent=capture.history.filter(item=>isRaw(item)&&!item.damaged).slice(0,12);
    if(!recent.length){container.innerHTML=`<div class="recent-empty">No RAW captures yet. Open Capture and record a signal.</div>`;continue;}
    for(const item of recent) {
      const row=document.createElement("div");row.className="recent-item";
      const icon=document.createElement("span");icon.className="recent-icon";icon.textContent="⌁";
      const info=document.createElement("div");
      const title=document.createElement("strong");title.textContent=displayCaptureName(item);
      const small=document.createElement("small");small.textContent=`${describeCapture(item)} · ${item.durations.length} timings`;
      info.append(title,small);
      const button=document.createElement("button");button.type="button";
      button.className="button";button.textContent=label;
      button.disabled=container===ui.recentCaptures?!exportable(item):!client?.negotiated||busy||!capabilities?.rawTx||!replayable(item);
      button.addEventListener("click",()=>action(item));
      row.append(icon,info,button);container.append(row);
    }
  }
}
function initThemeSlot() {
  const button=ui.themeHeaderButton;
  // Same data-theme convention and visual tokens as the other Web Tools.
  // This page owns one switch in its toolbar rather than injecting a second fixed widget.
  const stored=(()=>{try {return localStorage.getItem("theme") || localStorage.getItem("bit-pirate-lab-theme");}catch{return null;}})();
  if(!["light","dark"].includes(document.documentElement.dataset.theme) && (stored==="dark"||stored==="light"))
    document.documentElement.dataset.theme=stored;
  const update=()=>{
    const light=document.documentElement.dataset.theme==="light";
    button.textContent=light?"☾":"☀";
    button.setAttribute("aria-label",light?"Switch to dark theme":"Switch to light theme");
    button.title=light?"Dark theme":"Light theme";
    // The scope is canvas-based: repaint with the current theme tokens.
    requestAnimationFrame(drawWaveform);
  };
  button.addEventListener("click",()=>{
    const next=document.documentElement.dataset.theme==="light"?"dark":"light";
    document.documentElement.dataset.theme=next;
    try {localStorage.setItem("theme",next);localStorage.setItem("bit-pirate-lab-theme",next);}catch{}
    update();
  });
  new MutationObserver(update).observe(document.documentElement,{attributes:true,attributeFilter:["data-theme"]});
  update();
}

const fmtTime = time => new Date(time).toLocaleTimeString(undefined, {hour12:false});
const fmtDuration = us => us >= 1000000 ? `${(us/1000000).toFixed(2)} s` : us >= 1000 ? `${(us/1000).toFixed(us > 10000 ? 1 : 2)} ms` : `${us} µs`;
const fmtHex = value => `0x${value.toString(16).toUpperCase()}`;
const htmlSafe = value => String(value).replace(/[&<>"']/g, c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
const maxRaw = () => Math.min(capabilities?.maxRaw ?? MAX_RAW, MAX_RAW);
const isRaw = item => item?.kind === "raw" || item?.type === "raw";
const replayable = item => !!((isRaw(item)||item?.type==='parsed')&&!irReplayIssue(item,maxRaw()));
const exportable = item => !!(isRaw(item) && !item.damaged && item.durations?.length && item.durations.every(n => Number.isInteger(n) && n >= 1 && n <= 1000000));
const carrierFor = item => item?.frequency || DEFAULT_CARRIER;
function messageLog(message) {
  const ts = fmtTime(Date.now());
  ui.technicalLog.textContent += `[${ts}] ${message}\n`;
  if (ui.technicalLog.textContent.length > 20000) ui.technicalLog.textContent = ui.technicalLog.textContent.slice(-14000);
  ui.technicalLog.scrollTop = ui.technicalLog.scrollHeight;
}
function status(message, isError = false) {
  ui.feedback.textContent = message;
  ui.feedback.title = message;
  ui.feedback.style.color = isError ? "#e7a571" : "";
  messageLog(`${isError ? "ERROR " : ""}${message}`);
}
function remoteSendIssue(entry) {
  return irReplayIssue(entry,maxRaw()) || (!client?.negotiated ? "Connect Bit Pirate to send" : !capabilities?.rawTx ? "Adapter does not support RAW transmission" : busy ? "Infrared operation in progress" : "");
}
function syncCaptureActions() {
  for(const card of ui.captureList.querySelectorAll('[data-capture-id]')) {
    const item=capture.history.find(x=>String(x.id)===card.dataset.captureId);
    if(!item)continue;
    const [replay,add]=card.querySelectorAll('.card-action');
    const added=remoteEntries.some(entry=>entry.captureId===item.id);
    replay.disabled=!!remoteSendIssue(item);
    add.disabled=added||!exportable(item);
    add.textContent=added?"✓ Added":"＋ Add button";
    add.classList.toggle('featured',!added);
  }
  for(const button of ui.remoteEntries.querySelectorAll('[data-remote-send]')) {
    const issue=remoteSendIssue(remoteEntries[Number(button.dataset.remoteSend)]);
    button.disabled=!!issue;button.title=issue||"Send button";
  }
}
function syncControls() {
  syncCaptureActions();
  const connected = !!client?.negotiated;
  ui.connectButton.hidden = connected;
  ui.connectButton.disabled = busy;
  ui.disconnectButton.disabled = busy;
  ui.disconnectButton.hidden = !connected;
  // One contextual control: Stop while listening, Start only when paused.
  ui.startButton.hidden = !connected || isCapturing;
  ui.stopButton.hidden = !connected || !isCapturing;
  ui.captureMode.disabled = !connected || busy || !!armedButtonName;
  for (const option of ui.captureMode.options) option.disabled = connected && !supportsCaptureMode(capabilities,option.value);
  ui.startButton.disabled = !connected || busy || isCapturing;
  ui.stopButton.disabled = !connected || busy || !isCapturing;
  ui.replaySelected.disabled = !connected || busy || !capabilities?.rawTx || !replayable(selected);
  ui.sendProtocolButton.disabled = !connected || busy || !capabilities?.namedTx;
  ui.exportAllButton.disabled = remoteEntries.length === 0;
  ui.clearButton.disabled = capture.history.length === 0;
  ui.connectionStatus.classList.toggle("connected", connected);
  ui.connectionStatus.innerHTML = `<span class="status-dot"></span>${connected ? "Connected" : "Disconnected"}`;
  ui.startButton.innerHTML = isCapturing ? '<span class="listen-indicator"></span>Listening…' : '<span class="listen-indicator"></span>Start listening';
  ui.liveTag.textContent = isCapturing ? "Listening" : "Idle";
  ui.liveTag.classList.toggle("live", isCapturing);
  ui.waveStatus.textContent = isCapturing ? "LISTENING" : selected ? "CAPTURED" : "READY";
  ui.waveStatus.classList.toggle("live", isCapturing);
  ui.remoteTabCount.textContent=remoteEntries.length;
  updateGuidedControls();
}
function updateHint() {
  ui.captureModeHint.textContent = capabilities && !capabilities.combinedRx
    ? "Combined mode requires newer firmware." : "";
  ui.captureModeHint.parentElement.hidden = false;
}
async function changeCaptureMode() {
  const requested=ui.captureMode.value;
  if (!client?.negotiated || !supportsCaptureMode(capabilities,requested) || busy || armedButtonName) return;
  await runOperation("Could not change capture mode",async()=>{
    const previous=capture.mode;
    if (!isCapturing) { requestedCaptureMode=requested; return; }
    try {
      await client.stopCapture();isCapturing=false;capture.stop();
      await beginListening(requested);
    } catch(error) {
      ui.captureMode.value=previous;
      if (!isCapturing && client?.negotiated) {
        try { await beginListening(previous); } catch { /* leave stopped */ }
      }
      throw error;
    }
    requestedCaptureMode=requested;
    status(requested==="decoded"?"Listening · firmware decoder only":"Listening · "+(requested==="combined"?"RAW + firmware decoder":"RAW"));
  });
}

async function runOperation(label, fn) {
  if (busy) return;
  busy = true;syncControls();
  try { await fn(); }
  catch(error) { status(`${label}: ${error.message}`, true); }
  finally { busy = false;renderCaptures();renderRemotes();syncControls();if(currentWorkspace!=="capture")renderQuickCaptures(); }
}
async function connect() {
  await runOperation("Connection failed", async () => {
    status("Connecting to USB IR Toy…");
    const pending = new IrLabClient({onEvent:onEvent, onDisconnect:onLostConnection});
    capabilities = null;
    try {
      capabilities = await pending.connect();
      if(!capabilities.rawRx && !capabilities.decodedRx)
        throw new Error("This adapter does not provide an IR receive mode.");
      client = pending;
      try { updateProtocolCatalog(await pending.listProtocols(), true); }
      catch { updateProtocolCatalog(LEGACY_PROTOCOLS, false); }
    } catch(error) {
      await pending.disconnect({graceful:false});
      capabilities = null;
      throw error;
    }
    capture.tickUs = capabilities.tickUs;
    // Prefer combined capture; remember explicit selection, not an old firmware fallback.
    ui.captureMode.value = supportsCaptureMode(capabilities,requestedCaptureMode) ? requestedCaptureMode : preferredCaptureMode(capabilities);
    ui.scopeResolution.textContent = "Carrier not measured";
    updateHint();try {
      const mode = await beginListening();
      status(mode !== "decoded" ? "Connected and listening. Press a button on your remote." : "Connected and identifying IR signals. RAW replay is unavailable on this adapter.");
    } catch (error) {
      status(`Connected, but automatic listening failed: ${error.message}. Use Start listening to retry.`, true);
    }
  });
}
async function onLostConnection(error) {
  armedButtonName=null;recordingNamedButton=false;
  if(!client) return;
  status(`USB disconnected: ${error.message}`,true);
  const old = client;client=null;capabilities=null;isCapturing=false;capture.stop();
  ui.scopeResolution.textContent="Carrier not measured";
  renderCaptures();renderRemotes();syncControls();renderQuickCaptures();await old.disconnect({graceful:false});
}
async function disconnect() {
  armedButtonName=null;recordingNamedButton=false;
  await runOperation("Disconnect failed",async()=>{
    const old=client;if(!old)return;
    await old.disconnect();client=null;capabilities=null;isCapturing=false;capture.stop();
      ui.scopeResolution.textContent="Carrier not measured";
    status("Disconnected. You can reconnect without resetting Bit Pirate.");
  });
}
// Used by the initial connection, manual resume and post-transmission resume.
// Do not wrap this in runOperation: connect() already owns that operation.
async function beginListening(mode=ui.captureMode.value) {
  if (!client?.negotiated) throw new Error("Connect Bit Pirate first.");
  if (isCapturing) return capture.mode;
  // Arm before the start ACK: a first event can share the same USB read.
  const session=client;
  capture.begin(mode,capabilities?.tickUs??21);
  nextEventSequence=null;
  isCapturing=true;
  try { await session.startCapture(mode); }
  catch(error) { isCapturing=false;capture.stop();throw error; }
  if(client!==session || !session.negotiated) {
    isCapturing=false;capture.stop();throw new Error("Receiver disconnected.");
  }
  return mode;
}
async function startCapture() {
  if(armedButtonName) {status("Finish or cancel the named recording first.",true);return;}
  await runOperation("Capture failed",async()=>{
    const mode=await beginListening();
    status(mode !== "decoded" ? "Listening for IR signals. Press a button on your remote." : "Identifying IR protocols. RAW replay is not available on this adapter.");
  });
}
async function stopCapture({afterNamed=false}={}) {
  if(armedButtonName) {armedButtonName=null;recordingNamedButton=false;updateGuidedControls();}
  await runOperation("Could not stop capture",async()=>{
    if(client)await client.stopCapture();isCapturing=false;capture.stop();
    status(afterNamed ? "Button saved. Choose a name for the next button." : "Listening stopped.");
  });
}
function onEvent(packet) {
  if(!isCapturing)return;
  try {
    if(capture.mode==="decoded"&&packet.command===IRLAB.DECODED_EVENT&&nextEventSequence!==null&&packet.sequence!==nextEventSequence)status("Some decoded USB events were lost.",true);
    if(capture.mode==="decoded"&&packet.command===IRLAB.DECODED_EVENT)nextEventSequence=(packet.sequence+1)&255;
    capture.ingest(packet);
  } catch(error) {status(`Invalid capture: ${error.message}`,true);}
}
function newButton(label,action,{disabled=false,featured=false,title=""}={}) {
  const b=document.createElement("button");b.type="button";b.className=`card-action${featured?" featured":""}`;b.textContent=label;b.disabled=disabled;if(title)b.title=title;
  b.addEventListener("click",event=>{event.stopPropagation();action();});return b;
}
function miniWaveform(durations) {
  if(!durations?.length)return "";
  const total=durations.reduce((sum,n)=>sum+n,0);let x=0,commands=["M0 30","L0 7"];
  for(let i=0;i<durations.length;i++){
    x+=durations[i]/total*300;
    commands.push(`L${x.toFixed(1)} ${i%2===0?7:30}`);
    if(i<durations.length-1)commands.push(`L${x.toFixed(1)} ${i%2===0?30:7}`);
  }
  return `<svg class="card-mini-wave" viewBox="0 0 300 36" preserveAspectRatio="none" aria-hidden="true"><path d="${commands.join(" ")}" stroke="currentColor" stroke-width="1.6" fill="none" vector-effect="non-scaling-stroke"/></svg>`;
}
function renderCaptures() {
  ui.captureCount.textContent=capture.history.length;
  if(!capture.history.length) {
    ui.captureList.innerHTML='<div class="pane-empty"><span class="empty-symbol" aria-hidden="true">⌁</span><strong>No captures yet</strong><p>Connect and press a remote button.</p></div>';
    syncControls();return;
  }
  const existing=new Map([...ui.captureList.children].filter(card=>card.dataset.captureId).map(card=>[card.dataset.captureId,card]));
  const wanted=new Set(capture.history.map(item=>String(item.id)));
  for(const card of [...ui.captureList.children])if(!wanted.has(card.dataset.captureId))card.remove();
  for(const [index,item] of capture.history.entries()) {
    const old=existing.get(String(item.id));
    const duplicateCount=isRaw(item)?capture.history.filter(other=>isRaw(other)&&other.recognition?.fingerprint===item.recognition?.fingerprint).length:1;
    if(old){
      old.classList.toggle('selected',selected?.id===item.id);
      const detail=old.querySelector('.signal-card-meta span:last-child');
      const label=duplicateCount>1?`×${duplicateCount} similar`:fmtTime(item.timestamp);
      if(detail.textContent!==label)detail.textContent=label;
      if(ui.captureList.children[index]!==old)ui.captureList.insertBefore(old,ui.captureList.children[index]||null);
      continue;
    }
    const raw=isRaw(item),info=raw?describeDurations(item.durations):null;
    const card=document.createElement("article");card.dataset.captureId=String(item.id);card.className=`signal-card${selected?.id===item.id?" selected":""}`;card.tabIndex=0;card.setAttribute("role","group");card.setAttribute("aria-label",`Inspect ${item.name || (raw?"RAW signal":item.decoded.name)}`);
    const name=displayCaptureName(item);
    const identity=describeCapture(item);
    const note=raw?`${info.count} timings · ${fmtDuration(info.totalUs)}`:`${item.decoded.bits}-bit · ${fmtHex(item.decoded.nativeValue)}`;
    const tag=raw?(item.recognition?.protocol?.split(/[ (]/)[0]?.toUpperCase()||"RAW"):"DECODED";
    card.innerHTML=`<div class="signal-card-head"><strong title="${htmlSafe(name)}">${htmlSafe(name)}</strong><span class="kind-tag ${item.damaged?"damaged":!raw||item.recognition?.protocol?"decoded":""}">${item.damaged?"INCOMPLETE":htmlSafe(tag)}</span></div><div class="signal-identity" title="${htmlSafe(identity)}">${htmlSafe(identity)}</div>${raw?miniWaveform(item.durations):""}<div class="signal-card-meta"><span>${htmlSafe(note)}</span><span>${duplicateCount>1?`×${duplicateCount} similar`:fmtTime(item.timestamp)}</span></div>`;
    const alreadyAdded=remoteEntries.some(entry=>entry.captureId===item.id);
    const buttons=document.createElement("div");buttons.className="signal-card-actions";
    buttons.append(
      newButton("▶ Replay",()=>replaySignal(item),{disabled:!client?.negotiated||busy||!capabilities?.rawTx||!replayable(item),title:raw?"Transmit this signal":"Only RAW signals can be replayed"}),
      newButton(alreadyAdded?"✓ Added":"＋ Add button",()=>addToRemote(item),{disabled:alreadyAdded||!exportable(item),featured:!alreadyAdded,title:alreadyAdded?"Already in My Remote":raw?"Name this signal and add it to My Remote":"Decoded-only captures cannot be replayed"})
    );
    card.append(buttons);
    card.addEventListener("click",()=>{selected=item;autoSelection=false;renderCaptures();renderInspector();});
    card.addEventListener("keydown",event=>{if(event.target===card&&(event.key==="Enter"||event.key===" ")){event.preventDefault();card.click();}});
    ui.captureList.insertBefore(card,ui.captureList.children[index]||null);
  }
  if(currentWorkspace!=="capture")renderQuickCaptures();
  syncControls();
}
const metaMarkup=rows=>rows.map(([key,value])=>`<div><span>${htmlSafe(key)}</span><strong title="${htmlSafe(value)}">${htmlSafe(value)}</strong></div>`).join("");
function renderInspector() {
  ui.inspectSummary.style.color="";
  ui.signalInspector.hidden=!selected;
  ui.scopeEmpty.hidden=!!(selected?.durations?.length);
  if(!selected) {
    ui.scopeResolution.textContent="Carrier not measured";
    ui.selectionTitle.textContent="Signal viewer";
    ui.selectionSubtitle.textContent="Select a signal";
    ui.inspectHeadline.textContent="Choose a signal";
    ui.inspectSummary.textContent="";
    ui.metadataGrid.innerHTML=metaMarkup([["Type","—"],["Length","—"],["Timings","—"],["Carrier","—"]]);
    ui.nativeDetails.textContent="No decoder data.";ui.timingsText.textContent="No signal selected.";ui.waveLabel.textContent="Pulse / space waveform";
    ui.inspectWarning.textContent="";ui.scopeEmpty.querySelector("strong").textContent="Ready to capture";
    ui.scopeEmpty.querySelector("span").textContent="Press a remote button";
    drawWaveform();syncControls();return;
  }
  const raw=isRaw(selected),name=displayCaptureName(selected);
  ui.selectionTitle.textContent=name;
  ui.selectionSubtitle.textContent=`${selected.source??"Captured"} · ${fmtTime(selected.timestamp)}`;
  if(raw) {
    ui.scopeResolution.textContent=selected.tickUs?`Receiver resolution ${selected.tickUs} µs · carrier not measured`:"Carrier not measured";
    const d=describeDurations(selected.durations);
    const recognition=selected.recognition||describeRawSignal(selected.durations);
    ui.waveLabel.textContent=`${d.count} timings · ${fmtDuration(d.totalUs)}`;
    ui.inspectHeadline.textContent=selected.damaged?"Incomplete recording":recognition.protocol?`${recognition.protocol} · ${recognition.code}`:`Unknown signal · ${recognition.fingerprint}`;
    ui.inspectSummary.textContent=selected.damaged?"Incomplete capture. Record again.":recognition.protocol?"":"RAW replay available.";
    ui.metadataGrid.innerHTML=metaMarkup([["Protocol",recognition.protocol||"Unknown (RAW)"],["Code",recognition.code||recognition.fingerprint],["Duration",fmtDuration(d.totalUs)],["Timings",d.count],["Carrier",selected.frequency?`${selected.frequency/1000} kHz (file)` :"Not measured"]]);
    ui.timingsText.textContent=selected.durations.join(" ");
    ui.nativeDetails.textContent=`${recognition.description}\nSignal ID: ${recognition.fingerprint}\nPulse time: ${fmtDuration(d.markUs)}\nSpace time: ${fmtDuration(d.spaceUs)}\nReceiver resolution: ${selected.tickUs ?? capture.tickUs} µs\nCarrier not measured`;
    ui.inspectWarning.textContent="Browser estimate · default replay: 38 kHz.";
    if (selected.combined) {
      const decoded=selected.decoded;
      if (decoded) {
        ui.inspectSummary.textContent="Firmware decoded · original RAW timings retained.";
        ui.nativeDetails.textContent=`Firmware decoder: ${decoded.name}\nBits: ${decoded.bits}\nNative value: ${fmtHex(decoded.nativeValue)}\nDevice: ${decoded.device}\nSubdevice: ${decoded.subdevice}\nFunction: ${decoded.function}\nRepeat: ${decoded.repeat?"yes":"no"}\nState: ${decoded.state.length?Array.from(decoded.state,n=>n.toString(16).padStart(2,"0")).join(" ").toUpperCase():"none"}\nReceiver resolution: ${selected.tickUs} µs`;
        ui.inspectWarning.textContent=(decoded.stateTruncated?"Decoded state truncated. RAW retained. ":"")+"Carrier not measured · default replay: 38 kHz.";
      } else {
        ui.inspectSummary.textContent="Firmware did not identify this frame. RAW retained.";
        ui.inspectWarning.textContent="Browser estimate, if available · carrier not measured.";
      }
    }
  } else {
    const d=selected.decoded;
    ui.scopeResolution.textContent="RAW timings unavailable";
    ui.waveLabel.textContent="Protocol identified · no waveform";
    ui.inspectHeadline.textContent=`${d.name} identified`;
    ui.inspectSummary.textContent="Use RAW + Decoded or RAW to capture a replayable signal.";
    ui.metadataGrid.innerHTML=metaMarkup([["Protocol",d.name],["Address",d.device],["Function",d.function],["Bits",d.bits]]);
    ui.timingsText.textContent="RAW timings unavailable.";
    ui.nativeDetails.textContent=`Native value: ${fmtHex(d.nativeValue)}\nSubdevice: ${d.subdevice}\nRepeat: ${d.repeat?"yes":"no"}\nMapped ID: ${d.protocolId}\nState: ${d.state.length?Array.from(d.state,n=>n.toString(16).padStart(2,"0")).join(" ").toUpperCase():"none"}`;
    ui.inspectWarning.textContent="Decoder fields don't always match the MakeHex device/function fields.";
    ui.scopeEmpty.querySelector("strong").textContent=`${d.name} decoded`;
    ui.scopeEmpty.querySelector("span").textContent="No RAW timings";
  }
  drawWaveform();syncControls();
}
function drawWaveform() {
  const canvas=ui.waveform,view=ui.scopeViewport;
  if(!canvas||!view)return;
  const ratio=Math.min(window.devicePixelRatio||1,2);
  const zoom=Number(ui.zoom.value)||1;
  const w=Math.max(320,(view.clientWidth||400)*zoom),h=Math.max(135,view.clientHeight||175);
  canvas.style.width=`${w}px`;canvas.style.height=`${h}px`;
  canvas.width=Math.ceil(w*ratio);canvas.height=Math.ceil(h*ratio);
  const ctx=canvas.getContext("2d");if(!ctx)return;
  ctx.setTransform(ratio,0,0,ratio,0,0);
  const colors=getComputedStyle(document.querySelector(".ir-app"));
  const grid=colors.getPropertyValue("--ir-grid").trim()||"#26382d",muted=colors.getPropertyValue("--ir-muted").trim()||"#9dad9c",signal=colors.getPropertyValue("--ir-signal").trim()||"#56f4a8";
  ctx.clearRect(0,0,w,h);
  const margin=48,usable=w-margin-18,top=38,bottom=h-35;
  ctx.lineWidth=1;ctx.strokeStyle=grid;
  for(let y=top-20;y<=bottom+20;y+=(bottom-top+40)/4){ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(w,y);ctx.stroke();}
  const durations=selected?.durations;
  const total=durations?.reduce((a,b)=>a+b,0)||0;
  ctx.font='11px Menlo,Consolas,monospace';ctx.fillStyle=muted;ctx.textAlign="center";
  const tickCount=Math.max(2,Math.min(10,Math.floor(usable/95)));
  for(let i=0;i<=tickCount;i++){
    const x=margin+usable*i/tickCount;
    ctx.beginPath();ctx.moveTo(x,25);ctx.lineTo(x,bottom+20);ctx.stroke();
    if(total)ctx.fillText(fmtDuration(Math.round(total*i/tickCount)),x,h-12);
  }
  ctx.textAlign="left";ctx.fillText("MARK",9,top-4);ctx.fillText("SPACE",8,bottom+3);
  if(!total)return;
  ctx.strokeStyle=signal;ctx.lineWidth=2;ctx.lineJoin="round";ctx.beginPath();
  let elapsed=0;ctx.moveTo(margin,bottom);ctx.lineTo(margin,top);
  for(let i=0;i<durations.length;i++){
    elapsed+=durations[i];const x=margin+usable*(elapsed/total);
    ctx.lineTo(x,i%2===0?top:bottom);
    if(i<durations.length-1)ctx.lineTo(x,i%2===0?bottom:top);
  }
  ctx.stroke();
  if(lastHoverX!==null){
    const local=Math.min(Math.max(lastHoverX,margin),w-18);
    ctx.save();ctx.strokeStyle=muted;ctx.setLineDash([4,4]);ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(local,25);ctx.lineTo(local,h-29);ctx.stroke();ctx.restore();
    const time=Math.max(0,Math.min(total,(local-margin)/usable*total));
    ui.cursorInfo.textContent=`Cursor: ${fmtDuration(Math.round(time))} / ${fmtDuration(total)}`;
  }
}
// The adapter cannot listen and transmit simultaneously. Resume the receiver
// after a send, unless the user had deliberately paused it with Stop.
async function transmitWithListeningPaused(send) {
  if (!client?.negotiated) throw new Error("Connect Bit Pirate first.");
  const session=client;
  const previousMode=isCapturing ? capture.mode : null;
  if(previousMode){
    await session.stopCapture();
    isCapturing=false;capture.stop();
  }
  let sendFailed=false;
  try { await send(session); }
  catch(error) { sendFailed=true;throw error; }
  finally {
    if(previousMode && client===session && session.negotiated) {
      try { await beginListening(previousMode); }
      catch(error) {
        if(sendFailed)status(`Listening did not resume: ${error.message}`,true);
        else throw new Error(`IR sent, but listening did not resume: ${error.message}`);
      }
    }
  }
}
async function transmitRaw(durations,frequency) {
  await transmitWithListeningPaused(async session=>{
    await session.transmitRaw(durations,frequency,(done,count)=>{ui.feedback.textContent=`Sending RAW · packet ${done}/${count}`;});
  });
  status(`Replayed ${durations.length} timings at ${frequency/1000} kHz.`);
}
async function replaySignal(entry) {
  await runOperation("Replay failed",async()=>{
    if(!capabilities?.rawTx||!replayable(entry))throw new Error(irReplayIssue(entry,maxRaw())||"RAW transmission unavailable.");
    const family=entry.type==='parsed'?(entry.protocol==='RC5X'?'RC5':entry.protocol):'';
    const toggles=Object.hasOwn(txToggle,family);
    const data=irReplayData(entry,{toggle:toggles?txToggle[family]:0});
    await transmitRaw(data.durations,carrierFor(data));
    if(toggles)txToggle[family]^=1;
  });
}
async function transmitProtocol(event) {
  event.preventDefault();
  await runOperation("Send failed",async()=>{
    if(!client)throw new Error("Connect Bit Pirate first.");
    const nums=[ui.deviceValue,ui.subdeviceValue,ui.functionValue].map(inp=>{
      if(!/^-?\d+$/.test(inp.value.trim()))throw new Error("Device, subdevice and function must be integers.");
      return Number(inp.value);
    });
    await transmitWithListeningPaused(session=>session.transmitProtocol(ui.protocolName.value,...nums));
    status(`${ui.protocolName.value} command transmitted.`);
  });
}
function uniqueName(base) {
  const norm=base.toLowerCase();if(!remoteEntries.some(x=>x.name.toLowerCase()===norm))return base;
  let counter=2;while(remoteEntries.some(x=>x.name.toLowerCase()===`${norm} ${counter}`))counter++;
  return `${base} ${counter}`;
}
function hideToast(){
  clearTimeout(toastTimer);
  ui.irToast.hidden=true;
}
function showAddedToast(name){
  clearTimeout(toastTimer);
  ui.toastMessage.textContent=`${name} added to My Remote`;
  ui.irToast.hidden=false;
  toastTimer=setTimeout(hideToast,7000);
}
function addToRemote(item) {
  if(!exportable(item)){status("This capture has no complete RAW data and cannot be saved to the remote.",true);return;}
  if(remoteEntries.length>=200){status("Remote limit reached (200 buttons).",true);return;}
  // Crucial: Add must NEVER select the analyzer, open the advanced editor, or
  // navigate to another tab. Only a single name field is needed here.
  addingCapture=item;
  renamingRemote=null;
  ui.nameDialogTitle.textContent="Add button to My Remote";
  ui.nameDialogDescription.textContent="Name this button. Then capture the next one.";
  ui.nameSave.textContent="Add button";
  ui.nameAdvanced.hidden=true;
  const suggested=item.name && !/^(raw signal|button \d+)$/i.test(item.name)
    ? item.name : `Button ${remoteEntries.length+1}`;
  ui.buttonName.value=uniqueName(suggested);
  ui.buttonName.setCustomValidity("");
  ui.nameDialog.showModal();
  ui.buttonName.focus();
  ui.buttonName.select();
}
function renameRemote(item){
  renamingRemote=item;
  addingCapture=null;
  ui.nameDialogTitle.textContent="Rename button";
  ui.nameDialogDescription.textContent="Change the button name. Its IR signal will stay the same.";
  ui.nameSave.textContent="Save name";
  ui.nameAdvanced.hidden=!isRaw(item);
  ui.buttonName.value=item.name;
  ui.buttonName.setCustomValidity("");
  ui.nameDialog.showModal();
  ui.buttonName.focus();ui.buttonName.select();
}
function saveNamedCapture(event){
  event.preventDefault();
  if(!addingCapture&&!renamingRemote) return;
  const name=ui.buttonName.value.trim();
  if(!name||name.length>64){ui.buttonName.setCustomValidity("Enter a button name (1–64 characters).");ui.buttonName.reportValidity();return;}
  if(renamingRemote){
    const target=renamingRemote;
    const taken=remoteEntries.filter(e=>e!==target).map(e=>e.name.toLowerCase());
    let finalName=name, count=2;
    while(taken.includes(finalName.toLowerCase()))finalName=`${name} ${count++}`;
    target.name=finalName;
    renamingRemote=null;
    ui.nameDialog.close();renderRemotes();
    status(`Renamed button to ${finalName}.`);
    return;
  }
  if(!exportable(addingCapture)) {ui.buttonName.setCustomValidity("This capture is incomplete.");ui.buttonName.reportValidity();return;}
  if(remoteEntries.length>=200){ui.buttonName.setCustomValidity("Remote already has 200 buttons.");ui.buttonName.reportValidity();return;}
  const item=addingCapture;
  const finalName=uniqueName(name);
  item.name = finalName;
  remoteEntries.push({name:finalName,captureId:item.id,type:"raw",kind:"raw",durations:[...item.durations],frequency:carrierFor(item),source:item.source||"Captured",recognition:item.recognition});
  addingCapture=null;
  ui.nameDialog.close();
  renderRemotes();
  renderQuickCaptures();renderCaptures();
  showAddedToast(finalName);
  status(`${finalName} added.`);
}
function remoteGlyph(label) {
  const n=String(label||"").trim().toLowerCase();
  if(/power|on.?off/.test(n))return "⏻";
  if(/mute|silent/.test(n))return "◌";
  if(/vol(ume)?.{0,3}(up|plus|\+)/.test(n))return "+";
  if(/vol(ume)?.{0,3}(down|minus|\-)/.test(n))return "−";
  if(/^(up|north)$/.test(n))return "↑";
  if(/^(down|south)$/.test(n))return "↓";
  if(/^(left|west)$/.test(n))return "←";
  if(/^(right|east)$/.test(n))return "→";
  if(/ok|enter|select/.test(n))return "✓";
  if(/play|pause/.test(n))return "▶";
  if(/back|return/.test(n))return "↶";
  if(/home/.test(n))return "⌂";
  return (n[0]||"?").toUpperCase();
}
function renderRemotes() {
  ui.remoteCount.textContent=remoteEntries.length;
  ui.remoteTabCount.textContent=remoteEntries.length;
  ui.remoteEntries.replaceChildren();
  if(!remoteEntries.length){ui.remoteEntries.innerHTML='<div class="pane-empty"><span class="empty-symbol" aria-hidden="true">▦</span><strong>No buttons yet</strong><p>Record a button to begin.</p></div>';syncControls();return;}
  for(const [index,entry] of remoteEntries.entries()) {
    const raw=isRaw(entry);
    const card=document.createElement("div");card.className="remote-button-card";
    const icon=document.createElement("span");icon.className="remote-button-icon";icon.textContent=remoteGlyph(entry.name);
    const info=document.createElement("div");info.className="remote-button-info";
    info.innerHTML=`<strong title="${htmlSafe(entry.name)}">${htmlSafe(entry.name)}</strong><small>${raw?htmlSafe(describeCapture(entry)):htmlSafe(`${entry.protocol||"Parsed"} · ${irReplayIssue(entry,maxRaw())?"Export only":"Encoded on send"}`)}</small>`;
    const actions=document.createElement("div");actions.className="remote-button-actions";
    for(const [label,desc,fn,disabled] of [
      ["Send","Send button",()=>replaySignal(entry),!client?.negotiated||busy||!capabilities?.rawTx||!replayable(entry)],
      ["Rename","Rename button",()=>renameRemote(entry),false],
      ["×","Remove button",()=>{remoteEntries.splice(index,1);renderRemotes();status(`Removed ${entry.name}.`);},false]
    ]) {const b=document.createElement("button");b.type="button";b.className="remote-mini-action";b.textContent=label;b.title=desc;b.setAttribute("aria-label",`${desc}: ${entry.name}`);b.disabled=disabled;if(label==="Send")b.dataset.remoteSend=String(index);b.addEventListener("click",fn);actions.append(b);}
    card.append(icon,info,actions);ui.remoteEntries.append(card);
  }
  if(remoteEntries.length<200) {
    const add=document.createElement("button");
    add.type="button";add.className="remote-add-tile";
    add.innerHTML='<span aria-hidden="true">＋</span><strong>Add another</strong><small>Name the next button</small>';
    add.addEventListener("click",()=>{ui.nextButtonName.focus();status("Choose the next button name, then press Record this button.");});
    ui.remoteEntries.append(add);
  }
  syncControls();
}
function parseRawTimings(value,{allowEmpty=false}={}) {
  const parts=value.trim().split(/[\s,;]+/).filter(Boolean);
  if(allowEmpty&&!parts.length)return [];
  if(!parts.length||parts.length>8192)throw new Error("RAW signal must have 1–8192 timings (512 max for replay).");
  if(!parts.every(x=>/^\d+$/.test(x)))throw new Error("RAW timings must be positive integers.");
  const nums=parts.map(Number);
  if(!nums.every(n=>Number.isInteger(n)&&n>=1&&n<=1000000))throw new Error("RAW durations must be between 1 and 1,000,000 µs.");
  return nums;
}
function openEditor(kind,item) {
  editing={kind,item};
  ui.editName.value=item?.name||`Button ${remoteEntries.length+1}`;
  ui.editCarrier.value=carrierFor(item);
  ui.editTimings.value=item?.durations?.join(" ")||"";
  const parsed=kind==="remote"&&item.type==="parsed",decoded=kind==="capture"&&!isRaw(item);
  ui.editCarrier.disabled=parsed||decoded;ui.editTimings.disabled=parsed||decoded;
  ui.editDialog.querySelector("#editDialogTitle").textContent=kind==="new"?(item?"Add to remote":"Create RAW button"):parsed?"Rename parsed button":"Edit IR signal";
  ui.editSubtitle.textContent=kind==="new"?(item?"Name the button.":"Enter RAW timings."):parsed?"":decoded?"No RAW timings. Rename only.":"Rename the button or adjust its RAW timings.";
  ui.editHint.textContent=parsed?`Protocol: ${item.protocol}, address: ${item.address}, command: ${item.command}`:"Default carrier: 38 kHz.";
  if(!ui.editDialog.open)ui.editDialog.showModal();
  ui.editName.focus();ui.editName.select();
}
function saveEdit(event) {
  event.preventDefault();
  if(!editing)return;
  const name=ui.editName.value.trim(),parsed=editing.kind==="remote"&&editing.item.type==="parsed",decoded=editing.kind==="capture"&&!isRaw(editing.item);
  if(!name||name.length>64){ui.editName.setCustomValidity("Enter a name (1–64 characters).");ui.editName.reportValidity();return;}
  ui.editName.setCustomValidity("");
  try {
    let timings=null,carrier=null;
    if(!parsed&&!decoded){
      timings=parseRawTimings(ui.editTimings.value);
      carrier=Number(ui.editCarrier.value);
      if(!Number.isInteger(carrier)||carrier<20000||carrier>100000)throw new Error("Carrier must be 20,000–100,000 Hz.");
    }
    if(editing.kind==="new"){
      if(remoteEntries.length>=200)throw new Error("Remote limit reached (200 commands).");
      remoteEntries.push({name,type:"raw",kind:"raw",durations:timings,frequency:carrier,source:"Created in browser"});
    } else {
      editing.item.name=name;
      if(timings){editing.item.durations=timings;editing.item.frequency=carrier;}
    }
    const wasAdding=editing.kind==="new";
    ui.editDialog.close();if(editing?.kind==="capture") {for(const card of ui.captureList.children)if(card.dataset.captureId===String(editing.item.id)){card.remove();break;}} editing=null;renderRemotes();renderCaptures();renderInspector();
    // A manual RAW button was created inside My Remote; stay on the active tab.
    status(`Saved ${name}.`);
  } catch(error){status(error.message,true);ui.editHint.textContent=error.message;}
}
function resetRemote() {
  if(remoteEntries.length&&!confirm("Start a new remote? The current buttons will be cleared unless you download them first."))return;
  remoteEntries=[];ui.remoteName.value="My Remote";renderRemotes();status("New remote ready. Capture a button to begin.");
}
async function importRemote(event) {
  const file=event.target.files?.[0];if(!file)return;
  try {
    if(file.size>1024*1024)throw new Error("Maximum file size is 1 MiB.");
    const parsed=parseIrFile(await file.text());if(!parsed.length)throw new Error("No commands found.");
    if(remoteEntries.length+parsed.length>200)throw new Error("Maximum 200 buttons per remote.");
    if(!remoteEntries.length)ui.remoteName.value=file.name.replace(/\.ir$/i,"").replace(/[_-]/g," ").slice(0,64)||"Imported remote";
    remoteEntries.push(...parsed.map(e=>({...e,kind:e.type,source:file.name})));
    renderRemotes();status(`Imported ${parsed.length} button${parsed.length===1?"":"s"} from ${file.name}.`);
  } catch(error){status(`Import failed: ${error.message}`,true);}
  finally {event.target.value="";}
}
function downloadRemote() {
  try {
    const remoteName=ui.remoteName.value.trim()||"My Remote";
    const text=serializeIrFile(remoteEntries,{remoteName});
    const filename=`${remoteName.replace(/[^\w. -]/g,"_").trim().replace(/\s+/g,"_")||"remote"}.ir`;
    downloadBytes(new TextEncoder().encode(text),filename,"text/plain;charset=utf-8");
    status(`Downloaded ${filename} with ${remoteEntries.length} buttons.`);
  } catch(error){status(`Export failed: ${error.message}`,true);}
}
function init() {
  initThemeSlot();
  document.querySelectorAll("[data-workspace]").forEach(tab=>{
    tab.addEventListener("click",()=>showWorkspace(tab.dataset.workspace));
    tab.addEventListener("keydown",event=>{
      if(event.key!=="ArrowLeft"&&event.key!=="ArrowRight")return;
      const names=["capture","remote","send"];
      showWorkspace(names[(names.indexOf(currentWorkspace)+(event.key==="ArrowRight"?1:2))%3],{focus:true});
      event.preventDefault();
    });
  });
  document.querySelectorAll("[data-open-tab]").forEach(button=>button.addEventListener("click",()=>showWorkspace(button.dataset.openTab)));
  ui.unsupported.hidden=!!navigator.serial;
  if(!navigator.serial)ui.connectButton.disabled=true;
  ui.connectButton.addEventListener("click",connect);ui.disconnectButton.addEventListener("click",disconnect);
  ui.captureMode.addEventListener("change",changeCaptureMode);
  ui.startButton.addEventListener("click",startCapture);ui.stopButton.addEventListener("click",stopCapture);
  ui.clearButton.addEventListener("click",()=>{capture.clear();selected=null;autoSelection=true;renderCaptures();renderInspector();status("Capture history cleared.");});
  ui.replaySelected.addEventListener("click",()=>replaySignal(selected));
  ui.exportAllButton.addEventListener("click",downloadRemote);
  ui.importFile.addEventListener("change",importRemote);
  ui.newRemoteButton.addEventListener("click",resetRemote);
  ui.newRawButton.addEventListener("click",()=>openEditor("new",null));
  ui.recordNamedButton.addEventListener("click",recordNamedButton);
  ui.focusNextButton.addEventListener("click",()=>ui.nextButtonName.focus());
  ui.cancelNamedButton.addEventListener("click",cancelNamedButton);
  ui.nextButtonName.addEventListener("input",()=>ui.nextButtonName.setCustomValidity(""));
  ui.nextButtonName.addEventListener("keydown",event=>{if(event.key==="Enter"){event.preventDefault();recordNamedButton();}});
  document.querySelectorAll("[data-quick-name]").forEach(button=>button.addEventListener("click",()=>{
    ui.nextButtonName.value=button.dataset.quickName;
    ui.nextButtonName.setCustomValidity("");
    ui.nextButtonName.focus();
  }));

  ui.protocolPickerToggle.addEventListener("click",()=>toggleProtocolPicker(ui.protocolPickerPanel.hidden));
  ui.protocolSearch.addEventListener("input",renderProtocolPicker);
  ui.protocolSearch.addEventListener("keydown",event=>{
    if(event.key==="Escape") { toggleProtocolPicker(false);ui.protocolPickerToggle.focus(); }
  });
  document.addEventListener("pointerdown",event=>{
    if(!ui.protocolPickerPanel.hidden && !event.target.closest(".protocol-picker"))toggleProtocolPicker(false);
  });
  updateProtocolCatalog(LEGACY_PROTOCOLS,false);
  ui.protocolForm.addEventListener("submit",transmitProtocol);
  ui.editForm.addEventListener("submit",saveEdit);
  ui.editClose.addEventListener("click",()=>ui.editDialog.close());ui.editCancel.addEventListener("click",()=>ui.editDialog.close());
  ui.editName.addEventListener("input",()=>ui.editName.setCustomValidity(""));
  ui.nameForm.addEventListener("submit",saveNamedCapture);
  ui.nameCancel.addEventListener("click",()=>ui.nameDialog.close());
  ui.nameDialog.addEventListener("close",()=>{addingCapture=null;renamingRemote=null;});
  ui.nameAdvanced.addEventListener("click",()=>{
    const item=renamingRemote;
    if(!item)return;
    ui.nameDialog.close();
    openEditor("remote",item);
  });
  ui.buttonName.addEventListener("input",()=>ui.buttonName.setCustomValidity(""));
  document.querySelectorAll("[data-name-suggestion]").forEach(button=>button.addEventListener("click",()=>{
    ui.buttonName.value=button.dataset.nameSuggestion;
    ui.buttonName.focus();
  }));
  ui.toastDismiss.addEventListener("click",hideToast);
  ui.toastViewRemote.addEventListener("click",()=>{hideToast();showWorkspace("remote");});
  ui.zoomIn.addEventListener("click",()=>{ui.zoom.value=String(Math.min(12,Number(ui.zoom.value)+.5));drawWaveform();});
  ui.zoomOut.addEventListener("click",()=>{ui.zoom.value=String(Math.max(1,Number(ui.zoom.value)-.5));drawWaveform();});
  ui.fitWave.addEventListener("click",()=>{ui.zoom.value="1";ui.scopeViewport.scrollLeft=0;drawWaveform();});
  ui.zoom.addEventListener("input",drawWaveform);
  ui.scopeViewport.addEventListener("pointermove",event=>{
    if(!selected?.durations?.length)return;
    const rect=ui.waveform.getBoundingClientRect();lastHoverX=event.clientX-rect.left;drawWaveform();
  });
  ui.scopeViewport.addEventListener("pointerleave",()=>{lastHoverX=null;ui.cursorInfo.textContent="Time axis · µs";drawWaveform();});
  ui.logToggle.addEventListener("click",()=>{ui.technicalLog.hidden=!ui.technicalLog.hidden;ui.logToggle.setAttribute("aria-expanded",String(!ui.technicalLog.hidden));});
  window.addEventListener("resize",drawWaveform);
  if(typeof ResizeObserver!=="undefined")new ResizeObserver(()=>requestAnimationFrame(drawWaveform)).observe(ui.scopeViewport);
  updateHint();renderCaptures();renderRemotes();renderInspector();syncControls();showWorkspace("capture");
}
init();
