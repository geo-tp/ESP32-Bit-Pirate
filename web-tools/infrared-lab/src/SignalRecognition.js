// Lightweight, conservative timing recognition for RAW captures. Keeps the
// original timings for replay/export. Full firmware decoders remain separate.
const close = (value, expected, tolerance = 0.28) =>
  Math.abs(value - expected) <= expected * tolerance;
const hex = (n, width) => n.toString(16).toUpperCase().padStart(width, "0");

function pulseDistance(bits, durations, start, mark, zeroSpace, oneSpace) {
  let result = 0;
  for (let bit = 0; bit < bits; bit++) {
    const pulse = durations[start + bit * 2];
    const space = durations[start + bit * 2 + 1];
    if (!close(pulse, mark)) return null;
    if (close(space, zeroSpace)) continue;
    if (close(space, oneSpace)) result |= (1 << bit) >>> 0;
    else return null;
  }
  return result >>> 0;
}
function decodeNecFamily(d) {
  if (d.length !== 66 && d.length !== 67) return null;
  if (!close(d[0], 9000) || !close(d[1], 4500)) return null;
  const value = pulseDistance(32, d, 2, 560, 560, 1690);
  if (value === null || (d.length === 67 && !close(d[66], 560))) return null;
  const b0 = value & 255, b1 = (value >>> 8) & 255;
  const b2 = (value >>> 16) & 255, b3 = (value >>> 24) & 255;
  // Apple remote codes have an Apple-specific fixed address; do not pretend to
  // know the key name from the IR data.
  if (b0 === 0xEE && b1 === 0x87) {
    return { protocol: "Apple (NEC)", code: `0x${hex(value,8)}`, bits: 32,
      description: "Apple-format frame (timing-based identification)" };
  }
  if ((b2 ^ b3) === 255) {
    const standard = (b0 ^ b1) === 255;
    return { protocol: standard ? "NEC" : "NEC extended", code: `0x${hex(value,8)}`, bits: 32,
      description: "NEC pulse distances and command complement verified" };
  }
  return { protocol: "NEC-like", code: `0x${hex(value,8)}`, bits: 32,
    description: "NEC timings; checksum not verified" };
}
function decodeSamsung(d) {
  if (d.length !== 66 && d.length !== 67) return null;
  if (!close(d[0], 4500) || !close(d[1], 4500)) return null;
  const value = pulseDistance(32, d, 2, 560, 560, 1690);
  if (value === null || (d.length === 67 && !close(d[66], 560))) return null;
  return { protocol: "Samsung32-like", code: `0x${hex(value,8)}`, bits: 32,
    description: "Samsung 32-bit timing pattern; variant not guaranteed" };
}
function decodeSony(d) {
  if (![25,26,31,32,41,42].includes(d.length)) return null;
  if (!close(d[0], 2400) || !close(d[1], 600)) return null;
  const bits = Math.floor((d.length - 2) / 2);
  if (![12,15,20].includes(bits)) return null;
  let value = 0;
  for (let i=0; i<bits; i++) {
    const mark=d[2+i*2], space=d[3+i*2];
    if (close(mark, 1200)) value |= 1 << i;
    else if (!close(mark, 600)) return null;
    if (space !== undefined && !close(space,600)) return null;
  }
  return { protocol:`Sony SIRC ${bits}`, code:`0x${hex(value,Math.ceil(bits/4))}`, bits,
    description:"Sony SIRC pulse-width timings" };
}
// Stable compact identifier for unknown data. Quantize relative to a typical
// short duration to tolerate modest receiver jitter; never claim it is a
// protocol or a physical device identifier.
export function signalFingerprint(durations) {
  if (!Array.isArray(durations) || !durations.length) return "—";
  const values=durations.filter(x=>Number.isFinite(x)&&x>0).sort((a,b)=>a-b);
  if (!values.length) return "—";
  const base=values[Math.min(values.length-1,Math.floor(values.length*0.24))];
  let hash=2166136261;
  const sequence=[durations.length,...durations.map(n=>Math.min(255, Math.round(n/base*3)))];
  for (const n of sequence) {hash^=n&255;hash=Math.imul(hash,16777619)>>>0;}
  return `IR-${hex(hash,6)}`;
}
export function describeRawSignal(durations) {
  const fingerprint=signalFingerprint(durations);
  if (!Array.isArray(durations) || durations.some(x=>!Number.isFinite(x)||x<=0))
    return { protocol:null, code:null, bits:null, fingerprint, description:"Invalid RAW timings" };
  const decoded=decodeNecFamily(durations)||decodeSamsung(durations)||decodeSony(durations);
  return { protocol:null, code:null, bits:null, description:"Unknown protocol; RAW timings preserved", ...decoded, fingerprint };
}
