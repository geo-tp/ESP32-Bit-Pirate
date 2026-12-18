import { downloadBytes } from "../../shared/files/download.js";
import { SumpClient, calculateDivider, calculateEffectiveSampleRate, SUMP_COMPAT_PROFILE } from "./SumpClient.js";
import { captureToSessionJson, createDefaultChannels, samplesToCsv } from "./CaptureModel.js";
import {
  alignCaptureToTrigger,
  calculateTriggerSearchSampleCount,
  findTriggerIndex,
  formatTriggerSummary,
  getTriggerConditions,
} from "./TriggerEngine.js";
import { IframeVcdViewerAdapter } from "./WaveformViewerAdapter.js";
import { writeVcd } from "./VcdWriter.js";
import {
  runCaptureLoop, appendCapture, createCaptureProgress,
  AUTO_DEPTH, DEFAULT_LIVE_DEPTH, maximumCaptureDepth, resolveCaptureDepth, AUTO_RATE, resolveSampleRate,
} from "./LiveCapture.js";

const elements = {
  serialUnsupported: document.querySelector("#serialUnsupported"),
  connectButton: document.querySelector("#connectButton"),
  disconnectButton: document.querySelector("#disconnectButton"),
  captureButton: document.querySelector("#captureButton"),
  liveButton: document.querySelector("#liveButton"),
  prevCapture: document.querySelector("#prevCapture"),
  nextCapture: document.querySelector("#nextCapture"),
  historyStatus: document.querySelector("#historyStatus"),
  cancelButton: document.querySelector("#cancelButton"),
  exportVcdButton: document.querySelector("#exportVcdButton"),
  exportCsvButton: document.querySelector("#exportCsvButton"),
  exportRawButton: document.querySelector("#exportRawButton"),
  exportJsonButton: document.querySelector("#exportJsonButton"),
  connectionStatus: document.querySelector("#connectionStatus"),
  deviceName: document.querySelector("#deviceName"),
  firmwareVersion: document.querySelector("#firmwareVersion"),
  probeCount: document.querySelector("#probeCount"),
  sampleMemory: document.querySelector("#sampleMemory"),
  maxSampleRate: document.querySelector("#maxSampleRate"),
  effectiveRate: document.querySelector("#effectiveRate"),
  sampleRate: document.querySelector("#sampleRate"),
  sampleDepth: document.querySelector("#sampleDepth"),
  channelList: document.querySelector("#channelList"),
  durationEstimate: document.querySelector("#durationEstimate"),
  progress: document.querySelector("#progress"),
  technicalLog: document.querySelector("#technicalLog"),
  viewerFrame: document.querySelector("#viewerFrame"),
};

const sampleRates = [100000, 500000, 1000000, 2000000, 5000000, 10000000, 20000000, 50000000, 100000000, 200000000];

let client = null;
let viewer = null;
let metadata = { ...SUMP_COMPAT_PROFILE };
let channels = createDefaultChannels(8);
let lastCapture = null;
let history = [];
let selected = -1;
const LIVE_INTERVAL_MS = 100;
let busy = false;
let captureCancellationRequested = false;

init();

async function init() {
  setConnectionButtons(false);
  elements.connectButton.disabled = true;
  renderOptions();
  renderChannels();
  updateDepthAvailability();
  renderEstimate();

  if (!("serial" in navigator)) {
    elements.serialUnsupported.hidden = false;
    elements.connectButton.disabled = true;
    setStatus("Unsupported browser");
  }

  viewer = new IframeVcdViewerAdapter(elements.viewerFrame);
  try {
    await viewer.initialize();
    syncViewerTheme();
    viewer.reset();
  } catch (error) {
    log(`ERROR: ${error.message}`);
  }

  elements.connectButton.addEventListener("click", connect);
  elements.disconnectButton.addEventListener("click", disconnect);
  elements.captureButton.addEventListener("click", () => capture(false));
  elements.liveButton.addEventListener("click", () => capture(true));
  elements.prevCapture.addEventListener("click", () => showCapture(selected - 1));
  elements.nextCapture.addEventListener("click", () => showCapture(selected + 1));
  elements.cancelButton.addEventListener("click", cancelCapture);
  elements.exportVcdButton.addEventListener("click", async () => {
    await runOperation("Exporting", async () => {
      downloadText(await generateVcd(lastCapture), "sump-capture.vcd", "text/plain");
      setStatus(client ? "Ready" : "Disconnected");
    });
  });
  elements.exportCsvButton.addEventListener("click", () => downloadText(samplesToCsv(lastCapture), "sump-capture.csv", "text/csv"));
  elements.exportRawButton.addEventListener("click", () => downloadBytes(lastCapture.packedSamples, "sump-capture.bin"));
  elements.exportJsonButton.addEventListener("click", () => downloadText(captureToSessionJson(lastCapture), "sump-session.json", "application/json"));
  elements.sampleRate.addEventListener("change", renderEstimate);
  elements.sampleDepth.addEventListener("change", renderEstimate);
  elements.channelList.addEventListener("change", handleChannelControlChange);
  elements.channelList.addEventListener("input", handleChannelControlChange);

  setBusy(false);
  new MutationObserver(syncViewerTheme).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme"]
  });
}

function syncViewerTheme() {
  viewer?.setTheme(document.documentElement.dataset.theme === "light" ? "light" : "dark");
}

async function connect() {
  await runOperation("Connecting", async () => {
    const pendingClient = new SumpClient({ log });
    let info;
    try { info = await pendingClient.connect(); } catch (error) {
      await pendingClient.disconnect().catch(() => {});
      throw error;
    }
    client = pendingClient;
    metadata = info.metadata;
    channels = createDefaultChannels(Math.min(metadata.probeCount ?? 8, 8));
    renderMetadata(metadata);
    renderOptions();
    renderChannels();
    updateDepthAvailability();
    renderEstimate();
    setConnectionButtons(true);
    setStatus("Connected");
  });
}

async function disconnect() {
  await runOperation("Disconnecting", async () => {
    await client?.disconnect();
    client = null;
    setConnectionButtons(false);
    setStatus("Disconnected");
  });
}

async function showCapture(index, preserveViewport = false) {
  if (!history[index]) return;
  selected = index;
  lastCapture = history[index];
  elements.effectiveRate.textContent = formatHz(lastCapture.sampleRateHz);
  await viewer.loadCapture(cloneCaptureForViewer(lastCapture), { preserveViewport });
  renderHistory();
}

function renderHistory() {
  elements.historyStatus.textContent = selected < 0 ? "No capture" : `Window ${selected + 1}/${history.length}`;
  elements.prevCapture.disabled = busy || selected <= 0;
  elements.nextCapture.disabled = busy || selected >= history.length - 1;
  setExportButtons(!busy && selected >= 0);
}

async function capture(live) {
  await runOperation(live ? "Live" : "Capturing", async () => {
    if (!client) throw new Error("Connect to a SUMP logic analyzer first.");
    const sampleRateHz = selectedSampleRate(live);
    const activeChannels = readChannels();
    if (!activeChannels.some(channel => channel.enabled)) {
      setStatus("Enable a channel");
      return;
    }
    const triggerConditions = getTriggerConditions(activeChannels);
    const sampleCount = resolveDepth(live, triggerConditions.length > 0);
    captureCancellationRequested = false;
    elements.cancelButton.disabled = false;
    const progress = createCaptureProgress(elements.progress, live);
    renderEstimate(live);
    try {
      await runCaptureLoop({
        live,
        stopped: () => captureCancellationRequested,
        acquire: () => {
          progress.update(0);
          return triggerConditions.length === 0
            ? captureSingleBuffer(sampleRateHz, sampleCount, activeChannels, live, progress)
            : captureUntilTriggered(sampleRateHz, sampleCount, activeChannels, triggerConditions, progress);
        },
        display: async (result, preserveViewport) => {
          await showCapture(appendCapture(history, result), preserveViewport);
          progress.update(1);
        },
        pause: () => {
          setStatus("Live");
          return delay(LIVE_INTERVAL_MS);
        },
      });
      setStatus("Ready");
    } catch (error) {
      if (error?.name === "AbortError" && captureCancellationRequested) {
        setStatus("Ready");
      } else {
        // SUMP data has no frame marker. Never start another capture on a
        // potentially misaligned stream following a timeout or I/O error.
        await client?.disconnect().catch(() => {});
        client = null;
        setConnectionButtons(false);
        throw error;
      }
    } finally {
      elements.cancelButton.disabled = true;
      renderEstimate();
    }
  });
}

async function captureSingleBuffer(sampleRateHz, sampleCount, activeChannels, live, progress) {
  if (!captureCancellationRequested) setStatus(live ? "Live" : "Capturing");
  return client.capture({
    sampleRateHz,
    sampleCount,
    channels: activeChannels,
    trigger: { type: "none" },
    onProgress(received, expected) {
      if (!captureCancellationRequested) setStatus(live ? "Live" : "Receiving samples");
      progress.update(received / expected);
    },
  });
}

async function captureUntilTriggered(sampleRateHz, sampleCount, activeChannels, triggerConditions, progress) {
  let attempt = 0;
  const searchSampleCount = calculateTriggerSearchSampleCount(
    sampleCount,
    metadata.sampleMemoryBytes ?? SUMP_COMPAT_PROFILE.sampleMemoryBytes,
  );
  const latestUsableTriggerIndex = searchSampleCount - sampleCount;

  log(
    `Software trigger armed: ${formatTriggerSummary(triggerConditions)}. `
      + `Searching ${formatCount(searchSampleCount)} samples per pass; output starts at the trigger.`,
  );

  while (!captureCancellationRequested) {
    attempt += 1;
    progress.update(0);
    setStatus("Waiting trigger");

    const searchCapture = await client.capture({
      sampleRateHz,
      sampleCount: searchSampleCount,
      channels: activeChannels,
      trigger: { type: "none" },
      onProgress(received, expected) {
        if (!captureCancellationRequested) setStatus("Waiting trigger");
        progress.update(received / expected);
      },
    });

    if (captureCancellationRequested) throw createAbortError();
    const triggerIndex = findTriggerIndex(searchCapture.packedSamples, triggerConditions, {
      maxIndex: latestUsableTriggerIndex,
    });

    if (triggerIndex >= 0) {
      const alignedCapture = alignCaptureToTrigger(searchCapture, triggerIndex, sampleCount);
      log(
        `Trigger matched on capture pass ${attempt} at search sample ${triggerIndex}; `
          + `displayed capture starts at T=0.`,
      );
      return {
        ...alignedCapture,
        config: {
          ...alignedCapture.config,
          trigger: {
            mode: "software",
            alignment: "trigger-at-start",
            conditions: triggerConditions,
            attempts: attempt,
            searchSampleCount,
            outputSampleCount: sampleCount,
            sourceTriggerIndex: triggerIndex,
          },
        },
      };
    }

    if (attempt === 1 || attempt % 10 === 0) {
      log(`Trigger not found after ${attempt} capture pass${attempt === 1 ? "" : "es"}; re-arming.`);
    }
    await delay(0);
  }

  throw createAbortError();
}

function cancelCapture() {
  if (!busy || elements.cancelButton.disabled) return;
  // Finish reading the current frame before stopping. A mid-frame RESET can
  // leave unframed bytes in the USB queue and corrupt the next acquisition.
  captureCancellationRequested = true;
  elements.cancelButton.disabled = true;
  setStatus("Stopping");
}

async function generateVcd(captureResult) {
  if (!window.Worker) {
    return writeVcd(captureResult);
  }

  return new Promise((resolve, reject) => {
    const worker = new Worker("workers/vcd-worker.js", { type: "module" });
    worker.addEventListener("message", (event) => {
      worker.terminate();
      if (event.data.type === "vcd-ready") {
        log(`VCD generated in ${event.data.elapsedMs.toFixed(1)} ms, ${event.data.bytes} bytes.`);
        resolve(event.data.vcd);
      } else {
        reject(new Error(event.data.message));
      }
    });
    worker.addEventListener("error", (event) => {
      worker.terminate();
      reject(new Error(event.message));
    });
    worker.postMessage({ capture: cloneCaptureForWorker(captureResult) });
  });
}

function renderOptions() {
  const maxRate = Math.min(
    metadata.maxSampleRateHz ?? SUMP_COMPAT_PROFILE.maxSampleRateHz,
    metadata.clockHz ?? SUMP_COMPAT_PROFILE.clockHz,
  );
  const previousRate = elements.sampleRate.value || AUTO_RATE;
  elements.sampleRate.innerHTML = "";
  elements.sampleRate.append(new Option("Auto 100K/1M", AUTO_RATE));
  for (const rate of sampleRates.filter((rate) => rate <= maxRate)) {
    elements.sampleRate.append(new Option(formatHz(rate), String(rate)));
  }
  elements.sampleRate.value = [...elements.sampleRate.options].some((option) => option.value === previousRate)
    ? previousRate : AUTO_RATE;

  const maxDepth = metadata.sampleMemoryBytes ?? SUMP_COMPAT_PROFILE.sampleMemoryBytes;
  const maximumDepth = maximumCaptureDepth(maxDepth);
  const maximumTriggeredDepth = maximumCaptureDepth(maxDepth, true);
  const previousDepth = elements.sampleDepth.value || AUTO_DEPTH;
  const depthOptions = new Set(buildSampleDepthOptions(maximumDepth));
  if (maximumTriggeredDepth >= 4) depthOptions.add(maximumTriggeredDepth);
  depthOptions.delete(maximumDepth);
  if (maximumDepth >= DEFAULT_LIVE_DEPTH && maximumDepth !== DEFAULT_LIVE_DEPTH) depthOptions.add(DEFAULT_LIVE_DEPTH);

  elements.sampleDepth.innerHTML = "";
  const autoOption = new Option(autoDepthLabel(maximumDepth), AUTO_DEPTH);
  elements.sampleDepth.append(autoOption);
  if (previousDepth !== AUTO_DEPTH && Number(previousDepth) < maximumDepth && Number(previousDepth) >= 4) {
    depthOptions.add(Number(previousDepth));
  }
  for (const depth of [...depthOptions].sort((left, right) => left - right)) {
    const label = depth === maximumTriggeredDepth
      ? `Trigger max (${formatCount(depth)})`
      : formatCount(depth);
    elements.sampleDepth.append(new Option(label, String(depth)));
  }
  elements.sampleDepth.append(new Option(`Maximum (${formatCount(maximumDepth)})`, String(maximumDepth)));
  elements.sampleDepth.value = previousDepth === AUTO_DEPTH ? AUTO_DEPTH : String(Math.min(Number(previousDepth), maximumDepth));
}

function renderChannels() {
  elements.channelList.innerHTML = "";
  for (const channel of channels) {
    const row = document.createElement("div");
    row.className = "channel-row";
    row.dataset.channelRow = String(channel.index);
    row.innerHTML = `
      <input type="checkbox" data-channel-enabled="${channel.index}" checked aria-label="Enable channel ${channel.index}">
      <input type="text" data-channel-name="${channel.index}" value="${channel.name}" aria-label="Channel ${channel.index} name">
      <select data-channel-role="${channel.index}" aria-label="Channel ${channel.index} role" title="Role">
        <option value="">R</option>
        <option>SDA</option><option>SCL</option><option>RX</option><option>TX</option>
        <option>CLK</option><option>MOSI</option><option>MISO</option><option>CS</option>
      </select>
      <select class="channel-trigger" data-channel-trigger="${channel.index}" aria-label="Channel ${channel.index} trigger" title="Trigger condition">
        <option value="none">— None</option>
        <option value="low">0 Low</option>
        <option value="high">1 High</option>
        <option value="rising">↑ Rising</option>
        <option value="falling">↓ Falling</option>
        <option value="edge">↕ Any edge</option>
      </select>
    `;
    elements.channelList.append(row);
  }
}

function handleChannelControlChange(event) {
  const target = event.target;
  const channelIndex = target.dataset.channelEnabled ?? target.dataset.channelTrigger ?? target.dataset.channelName;
  if (channelIndex == null) {
    return;
  }

  const enabled = document.querySelector(`[data-channel-enabled="${channelIndex}"]`);
  const trigger = document.querySelector(`[data-channel-trigger="${channelIndex}"]`);
  const row = document.querySelector(`[data-channel-row="${channelIndex}"]`);

  if (target.matches("[data-channel-trigger]") && target.value !== "none") {
    enabled.checked = true;
  }

  if (target.matches("[data-channel-enabled]") && !enabled.checked) {
    trigger.value = "none";
  }

  trigger.disabled = !enabled.checked;
  row?.classList.toggle("has-trigger", trigger.value !== "none");
  updateDepthAvailability();
  renderEstimate();
}

function updateDepthAvailability() {
  if (!elements.sampleDepth.options.length) {
    return;
  }

  const triggerActive = [...elements.channelList.querySelectorAll("[data-channel-trigger]")]
    .some((select) => !select.disabled && select.value !== "none");
  const maximumTriggeredDepth = maximumCaptureDepth(
    metadata.sampleMemoryBytes ?? SUMP_COMPAT_PROFILE.sampleMemoryBytes, true,
  );

  for (const option of elements.sampleDepth.options) {
    if (option.value === AUTO_DEPTH) {
      option.text = autoDepthLabel(triggerActive ? maximumTriggeredDepth : maximumCaptureDepth(metadata.sampleMemoryBytes ?? SUMP_COMPAT_PROFILE.sampleMemoryBytes));
      continue;
    }
    option.disabled = triggerActive && Number(option.value) > maximumTriggeredDepth;
  }

  if (triggerActive && elements.sampleDepth.value !== AUTO_DEPTH && Number(elements.sampleDepth.value) > maximumTriggeredDepth) {
    elements.sampleDepth.value = String(maximumTriggeredDepth);
    log(`Depth adjusted to ${formatCount(maximumTriggeredDepth)} samples for trigger-aligned capture.`);
  }
}

function autoDepthLabel(maximum) {
  const liveDepth = formatCount(Math.min(DEFAULT_LIVE_DEPTH, maximum)).replace(/ /g, "");
  return `Auto ${liveDepth}/Max`;
}

function resolveDepth(live, triggered = getTriggerConditions(readChannels()).length > 0) {
  return resolveCaptureDepth({
    selection: elements.sampleDepth.value || AUTO_DEPTH,
    live,
    sampleMemoryBytes: metadata.sampleMemoryBytes ?? SUMP_COMPAT_PROFILE.sampleMemoryBytes,
    triggered,
  });
}

function readChannels() {
  return channels.map((channel) => ({
    ...channel,
    enabled: document.querySelector(`[data-channel-enabled="${channel.index}"]`).checked,
    name: document.querySelector(`[data-channel-name="${channel.index}"]`).value.trim() || `D${channel.index}`,
    role: document.querySelector(`[data-channel-role="${channel.index}"]`).value,
    trigger: document.querySelector(`[data-channel-trigger="${channel.index}"]`).value,
  }));
}

function renderMetadata(info) {
  elements.deviceName.textContent = info.deviceName ?? "-";
  elements.firmwareVersion.textContent = info.firmwareVersion ?? "-";
  elements.probeCount.textContent = String(info.probeCount ?? "-");
  elements.sampleMemory.textContent = formatCount(info.sampleMemoryBytes ?? 0);
  elements.maxSampleRate.textContent = formatHz(info.maxSampleRateHz ?? 0);
}

function selectedSampleRate(live) {
  return resolveSampleRate({
    selection: elements.sampleRate.value,
    live,
    maxRate: Math.min(
      metadata.maxSampleRateHz ?? SUMP_COMPAT_PROFILE.maxSampleRateHz,
      metadata.clockHz ?? SUMP_COMPAT_PROFILE.clockHz,
    ),
  });
}

function renderEstimate(mode) {
  const liveDepth = resolveDepth(true);
  const captureDepth = resolveDepth(false);
  const effectiveRate = (live) => calculateEffectiveSampleRate(
    metadata.clockHz, calculateDivider(selectedSampleRate(live), metadata.clockHz),
  );
  const liveRate = effectiveRate(true);
  const captureRate = effectiveRate(false);
  const isCapture = mode === false;
  const sampleCount = isCapture ? captureDepth : liveDepth;
  const effective = isCapture ? captureRate : liveRate;
  const ms = (sampleCount / effective) * 1000;
  elements.durationEstimate.textContent = formatDuration(ms);
  elements.durationEstimate.title = liveDepth === captureDepth && liveRate === captureRate
    ? `${formatHz(effective)} × ${formatCount(sampleCount)} samples`
    : `Live: ${formatCount(liveDepth)} samples at ${formatHz(liveRate)} (${formatDuration(liveDepth / liveRate * 1000)}) · Capture: ${formatCount(captureDepth)} samples at ${formatHz(captureRate)} (${formatDuration(captureDepth / captureRate * 1000)})`;
  elements.captureButton.title = `Capture ${formatCount(captureDepth)} samples at ${formatHz(captureRate)}`;
  elements.liveButton.title = `Live: ${formatCount(liveDepth)} samples per window at ${formatHz(liveRate)}`;
  elements.sampleRate.title = "Auto uses 100 kHz for Live and 1 MHz for Capture, limited by the adapter. Select a fixed rate to use it for both.";
  elements.sampleDepth.title = "Auto uses 2 K for Live and maximum depth for Capture. Select a fixed depth to use it for both.";
  if (!lastCapture) elements.effectiveRate.textContent = formatHz(effective);
}

async function runOperation(status, task) {
  if (busy) {
    log("Operation already running.");
    return;
  }

  busy = true;
  setBusy(true);
  setStatus(status);
  try {
    await task();
  } catch (error) {
    setStatus("Error");
    log(`ERROR: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    busy = false;
    setBusy(false);
    elements.progress.hidden = true;
  }
}

function setBusy(isBusy) {
  elements.connectButton.classList.toggle("is-busy", isBusy);
  elements.disconnectButton.classList.toggle("is-busy", isBusy);
  elements.captureButton.classList.toggle("is-busy", isBusy);
  elements.connectButton.disabled = isBusy || Boolean(client) || !("serial" in navigator);
  elements.disconnectButton.disabled = isBusy || !client;
  elements.captureButton.disabled = isBusy || !client;
  elements.liveButton.disabled = isBusy || !client;
  elements.sampleRate.disabled = isBusy;
  elements.sampleDepth.disabled = isBusy;
  for (const control of elements.channelList.querySelectorAll("input, select")) {
    control.disabled = isBusy || (control.matches("[data-channel-trigger]") && !document.querySelector(`[data-channel-enabled="${control.dataset.channelTrigger}"]`).checked);
  }
  renderHistory();
}

function setConnectionButtons(connected) {
  elements.connectButton.hidden = connected;
  elements.disconnectButton.hidden = !connected;
  elements.connectButton.disabled = connected;
  elements.disconnectButton.disabled = !connected;
  elements.captureButton.disabled = !connected;
  elements.liveButton.disabled = !connected;
}

function setExportButtons(enabled) {
  for (const button of [elements.exportVcdButton, elements.exportCsvButton, elements.exportRawButton, elements.exportJsonButton]) {
    button.disabled = !enabled;
  }
}

function setStatus(status) {
  if (elements.connectionStatus.textContent !== status) {
    elements.connectionStatus.textContent = status;
  }
}

function log(message) {
  const line = `[${new Date().toLocaleTimeString()}] ${message}`;
  elements.technicalLog.textContent = (elements.technicalLog.textContent + `${line}\n`).slice(-12000);
  elements.technicalLog.scrollTop = elements.technicalLog.scrollHeight;
}

function cloneCaptureForViewer(captureResult) {
  return {
    ...captureResult,
    packedSamples: new Uint8Array(captureResult.packedSamples),
  };
}

function cloneCaptureForWorker(captureResult) {
  return {
    ...captureResult,
    packedSamples: new Uint8Array(captureResult.packedSamples),
  };
}

function downloadText(text, filename, mimeType) {
  downloadBytes(new TextEncoder().encode(text), filename, mimeType);
}

function formatHz(value) {
  if (!value) return "-";
  if (value >= 1000000) return `${trim(value / 1000000)} MHz`;
  if (value >= 1000) return `${trim(value / 1000)} kHz`;
  return `${value} Hz`;
}

function formatCount(value) {
  if (!value) return "-";
  if (value >= 1024) return `${trim(value / 1024)} K`;
  return String(value);
}

function formatDuration(ms) {
  if (!Number.isFinite(ms)) return "-";
  if (ms >= 1000) return `${trim(ms / 1000)} s`;
  if (ms >= 1) return `${trim(ms)} ms`;
  return `${trim(ms * 1000)} us`;
}

function buildSampleDepthOptions(maximumDepth) {
  const depths = [];
  for (let depth = 1024; depth < maximumDepth; depth *= 2) {
    depths.push(depth);
  }
  return depths;
}

function trim(value) {
  return Number.isInteger(value) ? String(value) : value.toFixed(3).replace(/0+$/, "").replace(/\.$/, "");
}

function createAbortError() {
  const error = new Error("Capture cancelled.");
  error.name = "AbortError";
  return error;
}

function delay(ms) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}
