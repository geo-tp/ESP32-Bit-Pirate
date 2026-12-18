export function parseSignature(output) {
  // AVRDUDE prints the signature in several log calls (prefix, then one per
  // byte), which the WASM bridge delivers as separate lines. Allow whitespace
  // between the bytes and an optional "0x" prefix.
  const match = output.match(
    /signature\s*=\s*(?:0x)?\s*([0-9a-f]{2})\s*([0-9a-f]{2})\s*([0-9a-f]{2})(?![0-9a-f])/i,
  );
  return match ? `0x${match.slice(1, 4).join("").toLowerCase()}` : null;
}

export function parseAvrdudeVersion(output) {
  const match = output.match(/avrdude(?:\.exe)?:\s+Version\s+([^\s,]+)/i);
  return match?.[1] ?? null;
}

export function summarizeOutput(output) {
  const signature = parseSignature(output);
  const version = parseAvrdudeVersion(output);
  const errors = output
    .split("\n")
    .filter((line) => /error|failed|timeout|invalid/i.test(line))
    .slice(-4);

  return { signature, version, errors };
}
