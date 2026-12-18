import { clampSampleCount, MAX_SUMP_SAMPLES } from "./SumpClient.js";

export const HISTORY_LIMIT = 32;

// A SUMP frame has no framing marker. Always await the entire acquisition
// before checking Stop or requesting the next frame.
export async function runCaptureLoop({ live, acquire, stopped, display, pause }) {
  let displayedLive = false;
  do {
    if (stopped()) break;
    const result = await acquire();
    if (stopped()) break;
    if (result) {
      await display(result, live && displayedLive);
      displayedLive = live;
    }
    if (!live || stopped()) break;
    await pause();
  } while (!stopped());
}

export function appendCapture(history, capture) {
  history.push(capture);
  if (history.length > HISTORY_LIMIT) history.shift();
  return history.length - 1;
}

// Show progress only for a finite, single capture. Live acquisition has no
// meaningful overall percentage and must not reset a visible bar every frame.
export function createCaptureProgress(element, live) {
  element.hidden = true;
  if (!live) {
    element.value = 0;
    element.hidden = false;
  }
  return {
    update(value) {
      if (!live) element.value = value;
    },
  };
}

export const AUTO_DEPTH = "auto";
export const DEFAULT_LIVE_DEPTH = 2048;
export const AUTO_RATE = "auto";

export function resolveSampleRate({ selection, live, maxRate }) {
  const requested = selection === AUTO_RATE ? (live ? 100000 : 1000000) : Number(selection);
  if (!Number.isFinite(requested) || requested <= 0 || !Number.isFinite(maxRate) || maxRate <= 0) {
    throw new Error("Invalid sample rate.");
  }
  return Math.min(requested, maxRate);
}

export function maximumCaptureDepth(sampleMemoryBytes, triggered = false) {
  const maximum = clampSampleCount(MAX_SUMP_SAMPLES, sampleMemoryBytes);
  return triggered ? Math.floor(maximum / 8) * 4 : maximum;
}

// Auto is separate from an explicit 2048 selection so returning to 2K is
// still a deliberate fixed-depth choice, not an implicit switch to maximum.
export function resolveCaptureDepth({ selection, live, sampleMemoryBytes, triggered = false }) {
  const maximum = maximumCaptureDepth(sampleMemoryBytes, triggered);
  if (maximum < 4) throw new Error("Not enough memory for a triggered capture.");
  const requested = selection === AUTO_DEPTH
    ? (live ? DEFAULT_LIVE_DEPTH : maximum)
    : Number(selection);
  if (!Number.isFinite(requested) || requested < 4) throw new Error("Invalid capture depth.");
  return clampSampleCount(requested, maximum);
}
