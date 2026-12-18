import { IRLAB, PacketParser, STATUS_TEXT, encodePacket, parseCapabilities,
  rawBeginPayload, rawChunkPayload, namedProtocolPayload, parseProtocolPage } from "./IrLabProtocol.js";

const HANDSHAKE = new TextEncoder().encode("!IRLAB?");
const ACK = "IRLAB1\n";

// Exactly one reader per USB CDC port; no legacy commands after Lab negotiation.
export class IrLabClient {
  constructor({ onEvent = () => {}, onDisconnect = () => {} } = {}) {
    this.onEvent = onEvent;
    this.onDisconnect = onDisconnect;
    this.port = null;
    this.reader = null;
    this.writer = null;
    this.readTask = null;
    this.pending = new Map();
    this.sequence = 0;
    this.open = false;
    this.negotiated = false;
    this.handshake = null;
    this.ackText = "";
    this.parser = new PacketParser(packet => this.dispatch(packet));
  }
  async connect(port = null) {
    if (this.open) throw new Error("Already connected.");
    if (!port && !globalThis.navigator?.serial) throw new Error("Web Serial is unavailable. Use a compatible desktop browser over HTTPS/localhost.");
    this.port = port ?? await navigator.serial.requestPort();
    this.readError = null;
    this.ackText = "";
    this.parser = new PacketParser(packet => this.dispatch(packet));
    try {
      await this.port.open({ baudRate: 115200, dataBits: 8, stopBits: 1, parity: "none", flowControl: "none" });
      this.reader = this.port.readable.getReader();
      this.writer = this.port.writable.getWriter();
      this.open = true;
      this.readTask = this.readLoop();
      await this.negotiate();
      const response = await this.request(IRLAB.CAPS, new Uint8Array(), 2400);
      this.capabilities = parseCapabilities(response);
      if (this.capabilities.version !== 1) throw new Error(`Unsupported Infrared Lab version ${this.capabilities.version}.`);
      return this.capabilities;
    } catch (error) {
      await this.disconnect({ graceful: false });
      throw error;
    }
  }
  async negotiate() {
    if (this.negotiated) return;
    if (!this.open) throw this.readError ?? new Error("Adapter not ready for negotiation.");
    // First try the normal IR Toy -> Lab handshake. After an ungraceful
    // disconnect an older firmware may still be in Lab mode, where it ignores
    // the ASCII handshake. An EXIT packet recovers its legacy command mode.
    try {
      await this.negotiateOnce(1400);
    } catch (error) {
      if (error.code !== "IRLAB_HANDSHAKE_TIMEOUT" || !this.open) throw error;
      if (this.negotiated) return;
      this.ackText = "";
      await this.writer.write(encodePacket(IRLAB.EXIT, 0, new Uint8Array()));
      if (!this.negotiated) await this.negotiateOnce(2500);
    }
  }
  async negotiateOnce(timeoutMs) {
    const promise = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.handshake = null;
        const error = new Error("No IRLAB1 response. Select USB IR Toy adapter mode on Bit Pirate, then reconnect.");
        error.code = "IRLAB_HANDSHAKE_TIMEOUT";
        reject(error);
      }, timeoutMs);
      this.handshake = {
        resolve: () => { clearTimeout(timer); resolve(); },
        reject: error => { clearTimeout(timer); reject(error); }
      };
    });
    promise.catch(() => {}); // Handle a failed write before awaiting handshake.
    try { await this.writer.write(HANDSHAKE); await promise; }
    catch (error) { this.handshake?.reject(error); this.handshake = null; throw error; }
  }
  async readLoop() {
    try {
      while (this.open) {
        const { value, done } = await this.reader.read();
        if (done) break;
        if (!value?.length) continue;
        if (!this.negotiated) {
          for (let i = 0; i < value.length; i++) {
            this.ackText = (this.ackText + String.fromCharCode(value[i])).slice(-80);
            if (this.ackText.endsWith(ACK)) {
              this.negotiated = true;
              this.handshake?.resolve();
              this.handshake = null;
              if (i + 1 < value.length) this.parser.feed(value.subarray(i + 1));
              break;
            }
          }
        } else {
          this.parser.feed(value);
        }
      }
    } catch (error) {
      this.readError = error;
    } finally {
      const unexpectedlyClosed = this.open;
      this.open = false;
      this.negotiated = false;
      const error=this.readError ?? new Error("Serial connection closed.");
      this.handshake?.reject(error);this.handshake=null;
      this.rejectPending(error);
      if (unexpectedlyClosed) this.onDisconnect(this.readError ?? new Error("Serial connection closed."));
    }
  }
  dispatch(packet) {
    const awaiting = this.pending.get(packet.sequence);
    if (awaiting && packet.command === (awaiting.command | 0x80)) {
      this.pending.delete(packet.sequence);
      clearTimeout(awaiting.timer);
      awaiting.resolve(packet.payload);
    } else if (packet.command === IRLAB.RAW_EVENT || packet.command === IRLAB.DECODED_EVENT || packet.command === IRLAB.COMBINED_HEADER || packet.command === IRLAB.COMBINED_CHUNK) {
      this.onEvent(packet);
    }
  }
  rejectPending(error) {
    for (const req of this.pending.values()) { clearTimeout(req.timer); req.reject(error); }
    this.pending.clear();
    if (this.handshake) { this.handshake.reject(error); this.handshake = null; }
  }
  async request(command, payload = new Uint8Array(), timeoutMs = 3500) {
    if (!this.open || !this.negotiated) throw new Error("Connect to Infrared Lab first.");
    if (this.pending.size >= 20) throw new Error("Too many pending requests.");
    const sequence = this.sequence++ & 0xff;
    if (this.pending.has(sequence)) throw new Error("Serial command sequence collision.");
    const promise = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(sequence);
        reject(new Error(`Infrared Lab command 0x${command.toString(16)} timed out.`));
      }, timeoutMs);
      this.pending.set(sequence, { command, resolve, reject, timer });
    });
    try {
      await this.writer.write(encodePacket(command, sequence, payload));
      return await promise;
    } catch (error) {
      const pending = this.pending.get(sequence);
      if (pending) { this.pending.delete(sequence); clearTimeout(pending.timer); pending.reject(error); }
      // Ensure the reply promise has an observer even when write fails.
      promise.catch(() => {});
      throw error;
    }
  }
  async command(command, payload = new Uint8Array(), timeoutMs = 3500) {
    const answer = await this.request(command, payload, timeoutMs);
    if (!answer.length) throw new Error("Empty adapter reply.");
    if (answer[0] !== 0) throw new Error(`Adapter: ${STATUS_TEXT[answer[0]] ?? `error ${answer[0]}`}.`);
    return answer.subarray(1);
  }
  async startCapture(mode) {
    if (mode === "combined" && !this.capabilities?.combinedRx) throw new Error("Combined capture is not supported by this firmware.");
    const id = {raw:IRLAB.RAW_START, decoded:IRLAB.DECODED_START, combined:IRLAB.COMBINED_START}[mode];
    if (!id) throw new Error("Invalid capture mode.");
    await this.command(id);
  }
  async stopCapture() { await this.command(IRLAB.RX_STOP); }
  async listProtocols() {
    const names = [], unique = new Set();
    let start = 0;
    // At most 32 pages; a malformed or incompatible firmware cannot loop forever.
    for (let page = 0; page < 32; page++) {
      const reply = await this.request(IRLAB.PROTOCOL_LIST, Uint8Array.of(start), 1300);
      const result = parseProtocolPage(reply, start);
      for (const name of result.names) {
        if (unique.has(name)) throw new Error("Duplicate firmware protocol name.");
        unique.add(name); names.push(name);
      }
      if (result.next === 255) return names;
      start = result.next;
    }
    throw new Error("Protocol catalog is too large.");
  }
  async transmitProtocol(name, device, subdevice, func) {
    await this.command(IRLAB.TX_PROTOCOL_NAME, namedProtocolPayload(name, device, subdevice, func), 12000);
  }
  async transmitRaw(durations, carrierHz, onProgress = () => {}) {
    const max = Math.min(this.capabilities?.maxRaw ?? IRLAB.MAX_RAW, IRLAB.MAX_RAW);
    if (durations.length > max) throw new RangeError(`RAW replay limited to ${max} durations.`);
    if (durations.reduce((sum,n)=>sum+n,0)>5000000) throw new RangeError("RAW replay limited to 5 seconds.");
    const chunks = [];
    const perChunk = Math.min(63, Math.floor(((this.capabilities?.maxPayload ?? 256) - 2) / 4));
    if (perChunk < 1) throw new Error("Adapter cannot accept RAW timing chunks.");
    for (let offset = 0; offset < durations.length; offset += perChunk)
      chunks.push(rawChunkPayload(offset, durations.slice(offset, offset + perChunk)));
    await this.command(IRLAB.TX_RAW_BEGIN, rawBeginPayload(carrierHz, durations.length));
    try {
      for (let i = 0; i < chunks.length; i++) {
        await this.command(IRLAB.TX_RAW_CHUNK, chunks[i]);
        onProgress(i + 1, chunks.length);
      }
      await this.command(IRLAB.TX_RAW_COMMIT, new Uint8Array(), 15000);
    } catch (error) {
      try { await this.command(IRLAB.TX_RAW_ABORT, new Uint8Array(), 1000); } catch { /* best effort */ }
      throw error;
    }
  }
  async disconnect({ graceful = true } = {}) {
    if (graceful && this.open && this.negotiated) {
      try { await this.command(IRLAB.RX_STOP, new Uint8Array(), 700); } catch { /* may already be idle */ }
      try { await this.command(IRLAB.EXIT, new Uint8Array(), 700); } catch { /* unplugged */ }
    }
    this.open = false;
    this.negotiated = false;
    this.rejectPending(new Error("Disconnected."));
    try { await this.reader?.cancel(); } catch { /* interrupted */ }
    try { await this.readTask; } catch { /* interrupted */ }
    try { this.reader?.releaseLock(); } catch { /* already released */ }
    try { this.writer?.releaseLock(); } catch { /* already released */ }
    try { await this.port?.close(); } catch { /* device detached */ }
    this.reader = null; this.writer = null; this.port = null;
  }
}
