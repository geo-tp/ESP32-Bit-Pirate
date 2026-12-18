import { IRLAB, parseRawEvent, parseDecodedEvent, parseCombinedHeader, parseCombinedChunk } from "./IrLabProtocol.js";

export class CaptureSession {
  constructor({ onCapture = () => {}, onWarning = () => {}, maxCaptures = 150 } = {}) {
    this.onCapture = onCapture;
    this.onWarning = onWarning;
    this.maxCaptures = maxCaptures;
    this.history = [];
    this.mode = null;
    this.current = [];
    this.currentDamaged = false;
    this.lastSequence = null;
    this.maxFrameTimings = 8192;
    this.tickUs = 21;
  }
  begin(mode, tickUs = 21) {
    this.combined = null;
    this.mode = mode;
    this.current = [];
    this.currentDamaged = false;
    this.lastSequence = null;
    this.tickUs = tickUs;
  }
  stop() {
    if (this.combined) this.onWarning("An unfinished combined frame was discarded.");
    this.combined = null;
    if (this.current.length) this.onWarning("An unfinished RAW frame was discarded when capture stopped.");
    this.mode = null;
    this.current = [];
    this.currentDamaged = false;
    this.lastSequence = null;
  }
  add(entry) {
    const capture = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      timestamp: Date.now(), ...entry };
    this.history.unshift(capture);
    if (this.history.length > this.maxCaptures) this.history.length = this.maxCaptures;
    this.onCapture(capture);
    return capture;
  }
  clear() { this.history = []; this.combined = null; }
  ingestCombined(packet) {
    try {
      if (packet.command === IRLAB.COMBINED_HEADER) {
        if (this.combined || (this.lastSequence !== null && packet.sequence !== ((this.lastSequence+1)&255)))
          this.onWarning("Previous combined capture lost; incomplete frames discarded.");
        this.combined = null;
        const header = parseCombinedHeader(packet.payload);
        if (header.dropped) this.onWarning("Firmware reported a previous dropped capture.");
        this.combined = {...header, frameId:packet.sequence, durations:[], next:(packet.sequence+1)&255};
        this.lastSequence = packet.sequence;
        return null;
      }
      if (packet.command !== IRLAB.COMBINED_CHUNK) return null;
      const frame = this.combined;
      if (!frame) return null;
      const chunk = parseCombinedChunk(packet.payload);
      if (chunk.frameId !== frame.frameId || packet.sequence !== frame.next ||
          chunk.offset !== frame.durations.length || chunk.offset+chunk.durations.length > frame.count)
        throw new Error("Missing or mismatched combined frame chunk.");
      frame.durations.push(...chunk.durations);
      frame.next = (packet.sequence+1)&255;
      this.lastSequence = packet.sequence;
      if (frame.durations.length !== frame.count) return null;
      this.combined = null;
      return this.add({kind:"raw", combined:true, durations:frame.durations,
        decoded:frame.decoded, tickUs:frame.tickUs, carrierUnknown:true, damaged:false});
    } catch (error) {
      this.combined = null;
      this.onWarning(`${error.message} Incomplete combined frame discarded.`);
      return null;
    }
  }
  ingest(packet) {
    if (this.mode === "combined") return this.ingestCombined(packet);
    if (this.mode === "decoded" && packet.command === 0x91) {
      const decoded = parseDecodedEvent(packet.payload);
      return this.add({ kind: "decoded", decoded, damaged: decoded.dropped || decoded.stateTruncated });
    }
    if (this.mode !== "raw" || packet.command !== 0x90) return null;
    const event = parseRawEvent(packet.payload);
    if (this.lastSequence !== null && packet.sequence !== ((this.lastSequence + 1) & 0xff)) {
      this.currentDamaged = true;
      this.onWarning("Missing RAW USB event(s); discard affected capture for replay.");
    }
    this.lastSequence = packet.sequence;
    if (event.overflow || event.dropped) {
      this.currentDamaged = true;
      this.onWarning("RAW capture lost samples; signal is not safe to replay.");
    }
    let finished = null;
    for (const ticks of event.ticks) {
      if (ticks === 0xffff) {
        if (this.current.length) {
          finished = this.add({ kind: "raw", durations: this.current,
            carrierUnknown: true, tickUs: this.tickUs, damaged: this.currentDamaged });
        }
        this.current = [];
        this.currentDamaged = false;
        continue;
      }
      if (ticks === 0) { this.currentDamaged = true; continue; }
      if (this.current.length >= this.maxFrameTimings) {
        this.currentDamaged = true;
      } else {
        this.current.push(ticks * this.tickUs);
      }
    }
    return finished;
  }
}
