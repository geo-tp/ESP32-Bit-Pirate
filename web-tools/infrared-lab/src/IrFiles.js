// Flipper Zero .ir interchange. Parsed commands are metadata only: Flipper
// address/command bit layouts are NOT MakeHex device/subdevice/function fields.
const MAX_FILE_BYTES = 1024 * 1024;
const MAX_ENTRIES = 200;
const MAX_TIMINGS_PER_ENTRY = 8192;

export function parseIrFile(text) {
  if (new TextEncoder().encode(text).length > MAX_FILE_BYTES) throw new Error("IR file is larger than the 1 MiB browser import limit.");
  const normalized = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  if (!/^Filetype:\s*IR signals file\s*$/im.test(normalized)) throw new Error("Not a Flipper/Bit Pirate .ir file.");
  const entries = [];
  let current = null;
  const finish = () => {
    if (!current) return;
    if (!current.name || !["raw", "parsed"].includes(current.type)) throw new Error("Incomplete .ir command.");
    if (current.type === "raw") {
      const n = String(current.data ?? "").trim().split(/\s+/).filter(Boolean);
      if (!n.length || n.length > MAX_TIMINGS_PER_ENTRY || !n.every(x => /^\d+$/.test(x)))
        throw new Error(`Invalid RAW timings for ${current.name}.`);
      current.durations = n.map(Number);
      if (!current.durations.every(x => Number.isInteger(x) && x >= 1 && x <= 1000000))
        throw new Error(`RAW timing out of range in ${current.name}.`);
      current.frequency = Number(current.frequency);
      if (!Number.isInteger(current.frequency) || current.frequency < 20000 || current.frequency > 100000)
        throw new Error(`Invalid carrier frequency in ${current.name}.`);
    }
    entries.push(current);
    if (entries.length > MAX_ENTRIES) throw new Error("Too many IR commands (max 200).");
  };
  for (const line of normalized.split("\n")) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    const match = /^([a-z_]+):\s*(.*)$/i.exec(line.trim());
    if (!match) continue;
    const key = match[1].toLowerCase(), value = match[2].trim();
    if (key === "name") { finish(); current = { name: value }; }
    else if (current) current[key] = value;
  }
  finish();
  return entries;
}

export function serializeIrRaw(entries, carrierHz = 38000) {
  const header = ["Filetype: IR signals file", "Version: 1", "# Exported by ESP32 Bit Pirate Infrared Lab"];
  for (const [index, entry] of entries.entries()) {
    if (!entry.durations?.length) continue;
    if (!entry.durations.every(x => Number.isInteger(x) && x >= 1 && x <= 1000000))
      throw new Error("Cannot export invalid RAW durations.");
    const frequency = entry.frequency ?? carrierHz;
    if (!Number.isInteger(frequency) || frequency < 20000 || frequency > 100000)
      throw new Error("Carrier must be 20–100 kHz for .ir export.");
    header.push("#", `name: ${String(entry.name || `Capture_${index + 1}`).replace(/[\r\n:]/g, "_")}`,
      "type: raw", `frequency: ${frequency}`, "duty_cycle: 0.33",
      `data: ${entry.durations.join(" ")}`);
  }
  return `${header.join("\n")}\n`;
}

export function describeDurations(durations) {
  if (!durations?.length) return { count: 0, totalUs: 0, markUs: 0, spaceUs: 0 };
  let markUs = 0, spaceUs = 0;
  for (let i = 0; i < durations.length; i++) {
    if (i % 2 === 0) markUs += durations[i]; else spaceUs += durations[i];
  }
  return { count: durations.length, totalUs: markUs + spaceUs, markUs, spaceUs };
}

// Keep imported parsed commands intact when editing/downloading a remote.
// A parsed Flipper address/command is never converted to MakeHex fields here.
export function serializeIrFile(entries, { remoteName = "My Remote" } = {}) {
  if (!Array.isArray(entries) || !entries.length || entries.length > MAX_ENTRIES)
    throw new Error("Remote must contain 1–200 buttons.");
  const safeField = value => String(value ?? "").replace(/[\r\n]+/g, " ").trim();
  const safeName = safeField(remoteName).replace(/[\r\n]/g, " ") || "My Remote";
  const lines = ["Filetype: IR signals file", "Version: 1", `# Remote: ${safeName}`, "# Exported by ESP32 Bit Pirate Infrared Lab"];
  for (const entry of entries) {
    const name = safeField(entry.name);
    if (!name || name.length > 64) throw new Error("Every remote button needs a name (1–64 characters).");
    lines.push("#", `name: ${name}`);
    if (entry.type === "parsed") {
      const protocol = safeField(entry.protocol), address = safeField(entry.address), command = safeField(entry.command);
      if (!protocol || !address || !command) throw new Error(`Parsed button ${name} is missing protocol, address or command.`);
      lines.push("type: parsed", `protocol: ${protocol}`, `address: ${address}`, `command: ${command}`);
    } else if (entry.type === "raw" || entry.kind === "raw") {
      if (!entry.durations?.length || entry.durations.length > MAX_TIMINGS_PER_ENTRY ||
          !entry.durations.every(n => Number.isInteger(n) && n >= 1 && n <= 1000000))
        throw new Error(`Invalid RAW timings for ${name}.`);
      const carrier = entry.frequency ?? 38000;
      if (!Number.isInteger(carrier) || carrier < 20000 || carrier > 100000)
        throw new Error(`Carrier frequency for ${name} must be 20,000–100,000 Hz.`);
      lines.push("type: raw", `frequency: ${carrier}`, `duty_cycle: 0.33`, `data: ${entry.durations.join(" ")}`);
    } else throw new Error(`Unsupported button type for ${name}.`);
  }
  return `${lines.join("\n")}\n`;
}
