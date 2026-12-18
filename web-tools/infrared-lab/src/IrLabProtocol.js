// Infrared Lab USB CDC extension, compatible with IR_LAB_USB_PROTOCOL.md v1.
export const IRLAB = Object.freeze({
  VERSION: 1, MAX_PAYLOAD: 256, MAX_RAW: 512, RAW_TICK_US: 21,
  CAPS: 0x01, RAW_START: 0x02, DECODED_START: 0x03, RX_STOP: 0x04,
  TX_PROTOCOL: 0x05, TX_RAW_BEGIN: 0x06, TX_RAW_CHUNK: 0x07,
  TX_RAW_COMMIT: 0x08, EXIT: 0x09, TX_RAW_ABORT: 0x0a,
  TX_PROTOCOL_NAME: 0x0b, PROTOCOL_LIST: 0x0c, COMBINED_START: 0x0d, COMBINED_HEADER: 0x92, COMBINED_CHUNK: 0x93, RAW_EVENT: 0x90, DECODED_EVENT: 0x91,
});

export const STATUS_TEXT = Object.freeze([
  "OK", "Invalid argument", "Invalid state", "Transmit failed", "Out of memory",
]);

export function crc16(bytes) {
  let crc = 0xffff;
  for (const byte of bytes) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}

export function encodePacket(command, sequence, payload = new Uint8Array()) {
  if (!(payload instanceof Uint8Array)) payload = Uint8Array.from(payload);
  if (payload.length > IRLAB.MAX_PAYLOAD) throw new RangeError("Infrared Lab payload exceeds 256 bytes.");
  const bytes = new Uint8Array(payload.length + 9);
  const view = new DataView(bytes.buffer);
  bytes[0] = 0xa5; bytes[1] = 0x5a; bytes[2] = IRLAB.VERSION;
  bytes[3] = command; bytes[4] = sequence;
  view.setUint16(5, payload.length, true);
  bytes.set(payload, 7);
  view.setUint16(7 + payload.length, crc16(bytes.subarray(2, 7 + payload.length)), true);
  return bytes;
}

// Bounded stream parser. Handles chunks, corrupted headers, bad CRCs and re-sync.
export class PacketParser {
  constructor(onPacket) { this.onPacket = onPacket; this.buffer = []; this.errors = 0; }
  reset() { this.buffer = []; }
  feed(input) {
    for (const byte of input) this.buffer.push(byte);
    while (this.buffer.length >= 2) {
      if (this.buffer[0] !== 0xa5 || this.buffer[1] !== 0x5a) {
        this.buffer.shift();
        continue;
      }
      if (this.buffer.length < 7) break;
      const size = this.buffer[5] | (this.buffer[6] << 8);
      if (this.buffer[2] !== IRLAB.VERSION || size > IRLAB.MAX_PAYLOAD) {
        this.errors += 1;
        this.buffer.shift();
        continue;
      }
      const total = size + 9;
      if (this.buffer.length < total) break;
      const bytes = Uint8Array.from(this.buffer.slice(0, total));
      const stored = bytes[total - 2] | (bytes[total - 1] << 8);
      if (stored !== crc16(bytes.subarray(2, total - 2))) {
        this.errors += 1;
        this.buffer.shift();
        continue;
      }
      this.buffer.splice(0, total);
      this.onPacket({ command: bytes[3], sequence: bytes[4], payload: bytes.subarray(7, total - 2) });
    }
    // A legitimate maximum packet is 265 bytes. Prevent arbitrary growth from noise.
    if (this.buffer.length > 2 * (IRLAB.MAX_PAYLOAD + 9)) this.buffer = this.buffer.slice(-7);
  }
}

function viewOf(payload) { return new DataView(payload.buffer, payload.byteOffset, payload.byteLength); }
function requireLength(payload, length, name) {
  if (payload.length < length) throw new Error(`Truncated ${name} packet.`);
}
export function parseCapabilities(payload) {
  requireLength(payload, 10, "capabilities");
  if (payload[0] !== 0) throw new Error(`Capabilities failed: ${STATUS_TEXT[payload[0]] ?? payload[0]}.`);
  const v = viewOf(payload), flags = v.getUint16(1, true);
  return {
    flags, rawRx: !!(flags & 1), decodedRx: !!(flags & 2), protocolTx: !!(flags & 4),
    rawTx: !!(flags & 8), nativeMetadata: !!(flags & 16), namedTx: !!(flags & 32), combinedRx: !!(flags & 64),
    maxPayload: v.getUint16(3, true), maxRaw: v.getUint16(5, true),
    tickUs: v.getUint16(7, true), version: payload[9],
  };
}
// Firmware catalog page: status, start, next (255=end), count,
// then count length-prefixed ASCII MakeHex names. All pages fit 256 bytes.
export function parseProtocolPage(payload, requestedStart) {
  requireLength(payload, 4, "protocol list");
  if (payload[0] !== 0) throw new Error(`Protocol list unavailable: ${STATUS_TEXT[payload[0]] ?? payload[0]}.`);
  const start = payload[1], next = payload[2], count = payload[3];
  if (start !== requestedStart || !count || count > 8 ||
      (next !== 255 && (next <= start || next !== start + count)))
    throw new Error("Invalid protocol list cursor.");
  let offset = 4;
  const names = [];
  for (let i = 0; i < count; i++) {
    if (offset >= payload.length) throw new Error("Truncated protocol list entry.");
    const length = payload[offset++];
    if (!length || length > 32 || offset + length > payload.length)
      throw new Error("Invalid protocol list name length.");
    const name = new TextDecoder().decode(payload.subarray(offset, offset + length));
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(name)) throw new Error("Invalid firmware protocol name.");
    names.push(name);
    offset += length;
  }
  if (offset !== payload.length) throw new Error("Unexpected protocol list payload.");
  return { names, next };
}

export function parseRawEvent(payload) {
  requireLength(payload, 2, "RAW event");
  const flags = payload[0], count = payload[1];
  if (count > 127 || payload.length !== 2 + count * 2) throw new Error("Invalid RAW event sample count.");
  const view = viewOf(payload), ticks = [];
  for (let i = 0; i < count; i++) ticks.push(view.getUint16(2 + i * 2, true));
  return { overflow: !!(flags & 1), dropped: !!(flags & 2), ticks };
}
export function parseDecodedEvent(payload) {
  requireLength(payload, 21, "decoded event");
  const v = viewOf(payload), flags = payload[0], nameLength = payload[19], stateLength = payload[20];
  if (payload.length !== 21 + nameLength + stateLength) throw new Error("Invalid decoded event lengths.");
  const name = new TextDecoder().decode(payload.subarray(21, 21 + nameLength));
  return {
    repeat: !!(flags & 1), stateTruncated: !!(flags & 2), nameTruncated: !!(flags & 4),
    dropped: !!(flags & 8), protocolId: v.getUint16(1, true),
    device: v.getInt16(3, true), subdevice: v.getInt16(5, true),
    function: v.getInt16(7, true), bits: v.getUint16(9, true),
    nativeValue: v.getBigUint64(11, true), name: name || "Unknown",
    state: payload.slice(21 + nameLength),
  };
}

export function rawBeginPayload(frequencyHz, count) {
  if (!Number.isInteger(frequencyHz) || frequencyHz < 20000 || frequencyHz > 100000)
    throw new RangeError("Carrier must be 20–100 kHz.");
  if (!Number.isInteger(count) || count < 1 || count > IRLAB.MAX_RAW)
    throw new RangeError(`RAW sequence must contain 1–${IRLAB.MAX_RAW} durations.`);
  const bytes = new Uint8Array(6), v = viewOf(bytes);
  v.setUint32(0, frequencyHz, true); v.setUint16(4, count, true);
  return bytes;
}
export function rawChunkPayload(offset, durations) {
  if (durations.length < 1 || durations.length > 63) throw new RangeError("RAW chunk must contain 1–63 durations.");
  const bytes = new Uint8Array(2 + 4 * durations.length), v = viewOf(bytes);
  v.setUint16(0, offset, true);
  durations.forEach((duration, i) => {
    if (!Number.isInteger(duration) || duration < 1 || duration > 1000000)
      throw new RangeError(`Invalid RAW duration at index ${offset + i}: ${duration}.`);
    v.setUint32(2 + 4 * i, duration, true);
  });
  return bytes;
}
export function namedProtocolPayload(name, device, subdevice, func) {
  const asciiName = name.trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/.test(asciiName))
    throw new Error("Enter a MakeHex protocol name (up to 32 ASCII characters).");
  for (const [label, value] of [["Device", device], ["Subdevice", subdevice], ["Function", func]]) {
    if (!Number.isInteger(value) || value < -32768 || value > 32767) throw new RangeError(`${label} must fit in a signed 16-bit value.`);
  }
  const bytes = new Uint8Array(1 + asciiName.length + 6), v = viewOf(bytes);
  bytes[0] = asciiName.length;
  for (let i = 0; i < asciiName.length; i++) bytes[1 + i] = asciiName.charCodeAt(i);
  const base = 1 + asciiName.length;
  v.setInt16(base, device, true); v.setInt16(base + 2, subdevice, true); v.setInt16(base + 4, func, true);
  return bytes;
}

// Combined frames carry microseconds (not legacy IR Toy ticks). Metadata is
// optional and belongs to the exact same receiver buffer as the timings.
export function parseCombinedHeader(payload) {
  requireLength(payload, 5, "combined header");
  const v = viewOf(payload), count = v.getUint16(0,true), tickUs = v.getUint16(2,true);
  if (!count || count > 1024 || !tickUs || tickUs > 1000 || (payload[4] & ~1))
    throw new Error("Invalid combined frame header.");
  return {count, tickUs, dropped: !!(payload[4] & 1),
    decoded: payload.length > 5 ? parseDecodedEvent(payload.subarray(5)) : null};
}
export function parseCombinedChunk(payload) {
  requireLength(payload, 5, "combined chunk");
  if (payload.length > IRLAB.MAX_PAYLOAD || (payload.length - 3) % 2)
    throw new Error("Invalid combined chunk length.");
  const v = viewOf(payload), durations = [];
  for (let i=3;i<payload.length;i+=2) {
    const us = v.getUint16(i,true);
    if (!us) throw new Error("Invalid combined timing.");
    durations.push(us);
  }
  return {frameId:payload[0], offset:v.getUint16(1,true), durations};
}
export function supportsCaptureMode(caps, mode) {
  return !!caps && (mode === "combined" ? caps.combinedRx : mode === "raw" ? caps.rawRx : mode === "decoded" ? caps.decodedRx : false);
}
export function preferredCaptureMode(caps) {
  return caps?.combinedRx ? "combined" : caps?.rawRx ? "raw" : "decoded";
}
