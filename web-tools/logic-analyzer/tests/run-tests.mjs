import assert from "node:assert/strict";
import { parseSumpMetadata } from "../src/SumpMetadataParser.js";
import { SumpClient, calculateDivider, calculateEffectiveSampleRate, calculateReadDelayCounts, clampSampleCount } from "../src/SumpClient.js";
import { normalizeSamplesNewestFirst, createDefaultChannels, createNormalizedCapture } from "../src/CaptureModel.js";
import { writeVcd } from "../src/VcdWriter.js";
import {
  alignCaptureToTrigger,
  calculateTriggerSearchSampleCount,
  findTriggerIndex,
  formatTriggerSummary,
  getTriggerConditions,
} from "../src/TriggerEngine.js";

class FakeMetadataTransport {
  constructor(bytes) {
    this.bytes = bytes;
    this.offset = 0;
  }

  async write() {}

  async readByte() {
    if (this.offset >= this.bytes.length) {
      throw new Error("No more metadata bytes.");
    }
    const byte = this.bytes[this.offset];
    this.offset += 1;
    return byte;
  }
}


globalThis.performance ??= { now: () => Date.now() };

await test("SUMP divider calculation follows firmware formula", () => {
  assert.equal(calculateDivider(1000000, 100000000), 99);
  assert.equal(calculateEffectiveSampleRate(100000000, 99), 1000000);
  assert.equal(calculateDivider(200000000, 100000000), 0);
  assert.equal(calculateEffectiveSampleRate(100000000, 0), 100000000);
});

await test("SUMP read/delay count groups samples by four", () => {
  assert.deepEqual(calculateReadDelayCounts(4096, 0), { readCount: 1023, delayCount: 0 });
  assert.deepEqual(calculateReadDelayCounts(4097, 10), { readCount: 1024, delayCount: 3 });
  assert.equal(clampSampleCount(4097, 8192), 4096);
  assert.equal(clampSampleCount(999999, 8192), 8192);
});

await test("metadata parser reads known values and keeps unknown keys", () => {
  const bytes = new Uint8Array([
    0x01, ...ascii("ESP32-BP SUMP"), 0x00,
    0x02, ...ascii("Polling MVP"), 0x00,
    0x20, 0x00, 0x00, 0x00, 0x08,
    0x21, 0x00, 0x02, 0x00, 0x00,
    0x23, 0x0b, 0xeb, 0xc2, 0x00,
    0x61, 0x00, 0x00, 0x12, 0x34,
    0x00,
  ]);
  const metadata = parseSumpMetadata(bytes);
  assert.equal(metadata.deviceName, "ESP32-BP SUMP");
  assert.equal(metadata.firmwareVersion, "Polling MVP");
  assert.equal(metadata.probeCount, 8);
  assert.equal(metadata.sampleMemoryBytes, 131072);
  assert.equal(metadata.maxSampleRateHz, 200000000);
  assert.deepEqual(metadata.unknown, [{ key: 0x61, value: 0x1234 }]);
});

await test("SUMP client reads metadata through string nulls to the final terminator", async () => {
  const bytes = new Uint8Array([
    0x01, ...ascii("ESP32-BP SUMP"), 0x00,
    0x02, ...ascii("Polling MVP"), 0x00,
    0x20, 0x00, 0x00, 0x00, 0x08,
    0x21, 0x00, 0x02, 0x80, 0x00,
    0x23, 0x0b, 0xeb, 0xc2, 0x00,
    0x00,
  ]);
  const transport = new FakeMetadataTransport(bytes);
  const client = new SumpClient({ transport });
  const metadata = await client.readMetadata();

  assert.equal(metadata.deviceName, "ESP32-BP SUMP");
  assert.equal(metadata.firmwareVersion, "Polling MVP");
  assert.equal(metadata.sampleMemoryBytes, 163840);
  assert.equal(metadata.metadataFallback, undefined);
});

await test("newest-first SUMP upload is normalized to chronological order", () => {
  assert.deepEqual(Array.from(normalizeSamplesNewestFirst(new Uint8Array([4, 3, 2, 1]))), [1, 2, 3, 4]);
});

await test("bit mapping uses channel bit numbers directly", () => {
  const channels = createDefaultChannels(3);
  assert.deepEqual(channels.map((channel) => channel.bit), [0, 1, 2]);
});


await test("per-channel software triggers detect levels and edges", () => {
  const samples = new Uint8Array([0b00, 0b00, 0b01, 0b11, 0b10]);
  assert.equal(findTriggerIndex(samples, [{ bit: 0, type: "rising" }]), 2);
  assert.equal(findTriggerIndex(samples, [{ bit: 1, type: "rising" }]), 3);
  assert.equal(findTriggerIndex(samples, [{ bit: 0, type: "falling" }]), 4);
  assert.equal(findTriggerIndex(samples, [{ bit: 1, type: "high" }]), 3);
  assert.equal(findTriggerIndex(samples, [{ bit: 0, type: "edge" }]), 2);
});

await test("multiple channel trigger conditions use PulseView-style AND matching", () => {
  const samples = new Uint8Array([0b00, 0b01, 0b11, 0b10]);
  const conditions = [
    { bit: 1, type: "rising", name: "CLK" },
    { bit: 0, type: "high", name: "DATA" },
  ];
  assert.equal(findTriggerIndex(samples, conditions), 2);
  assert.equal(formatTriggerSummary(conditions), "CLK ↑ + DATA 1");
});

await test("disabled channels are excluded from trigger conditions", () => {
  const channels = [
    { index: 0, bit: 0, name: "D0", enabled: true, trigger: "rising" },
    { index: 1, bit: 1, name: "D1", enabled: false, trigger: "falling" },
    { index: 2, bit: 2, name: "D2", enabled: true, trigger: "none" },
  ];
  assert.deepEqual(getTriggerConditions(channels), [
    { channelIndex: 0, bit: 0, name: "D0", type: "rising" },
  ]);
});


await test("trigger search reserves a full post-trigger output window", () => {
  assert.equal(calculateTriggerSearchSampleCount(4096, 16384), 8192);
  assert.throws(
    () => calculateTriggerSearchSampleCount(12288, 16384),
    /limited to 8192 samples/,
  );

  const samples = new Uint8Array([0, 1, 0, 1, 0, 1]);
  assert.equal(findTriggerIndex(samples, [{ bit: 0, type: "rising" }], { maxIndex: 2 }), 1);
  assert.equal(findTriggerIndex(samples, [{ bit: 0, type: "rising" }], { maxIndex: 0 }), -1);
});

await test("triggered capture is sliced so T is the first displayed sample", () => {
  const source = createNormalizedCapture({
    sampleRateHz: 1000,
    requestedSampleRateHz: 1000,
    sampleCount: 8,
    channels: createDefaultChannels(1),
    packedSamples: new Uint8Array([0, 0, 1, 1, 0, 0, 1, 1]),
    startedAt: "2026-06-14T00:00:00.000Z",
  });
  const aligned = alignCaptureToTrigger(source, 2, 4);

  assert.equal(aligned.sampleCount, 4);
  assert.equal(aligned.triggerIndex, 0);
  assert.deepEqual(Array.from(aligned.packedSamples), [1, 1, 0, 0]);
  assert.equal(aligned.startedAt, "2026-06-14T00:00:00.002Z");
});

await test("VCD writer emits changes only", () => {
  const capture = createNormalizedCapture({
    sampleRateHz: 1000000,
    sampleCount: 4,
    channels: createDefaultChannels(2),
    packedSamples: new Uint8Array([0b00, 0b01, 0b01, 0b11]),
    startedAt: "2026-06-14T00:00:00.000Z",
  });
  const vcd = writeVcd(capture);
  assert.match(vcd, /\$timescale 1 ns \$end/);
  assert.match(vcd, /\$var wire 1 ! D0 \$end/);
  assert.match(vcd, /#1000\n1!/);
  assert.match(vcd, /#3000\n1#/);
  assert.equal((vcd.match(/#2000/g) || []).length, 0);
});

function ascii(value) {
  return Array.from(Buffer.from(value, "ascii"));
}

async function test(name, fn) {
  try {
    await fn();
    console.log(`ok - ${name}`);
  } catch (error) {
    console.error(`not ok - ${name}`);
    throw error;
  }
}

const { runCaptureLoop, appendCapture, createCaptureProgress } = await import('../src/LiveCapture.js');
await test('live capture repeats standard SUMP RUN sequentially, retains 32 chronological windows', async () => {
  let runs=0, pending=0, depth=0, raw=[];
  const transport={
    async write(bytes) {
      if(bytes[0]===0x81) depth=(1+bytes[1]+256*bytes[2])*4;
      if(bytes[0]===1){assert.equal(pending,0);pending=depth;runs++;raw=Array.from({length:depth},(_,i)=>(i+runs)&255).reverse();}
    },
    async readByte(){assert.ok(pending>0);pending--;return raw.shift();}
  };
  const client=new SumpClient({transport});
  const history=[], preserves=[];
  await runCaptureLoop({live:true,stopped:()=>runs>=41,acquire:()=>client.capture({sampleCount:8}),display:(result,preserve)=>{appendCapture(history,result);preserves.push(preserve);},pause:async()=>{}});
  assert.equal(runs,41);assert.equal(pending,0);assert.equal(history.length,32);
  assert.equal(history[0].packedSamples[0],9);assert.equal(history[31].packedSamples[0],40);
  assert.equal(preserves[0],false);assert.ok(preserves.slice(1).every(Boolean));
});
await test('stop during pause sends no additional capture',async()=>{
 let stop=false,runs=0,displayed=0;
 await runCaptureLoop({live:true,stopped:()=>stop,acquire:async()=>++runs,display:async()=>displayed++,pause:async()=>{stop=true;}});
 assert.equal(runs,1);assert.equal(displayed,1);
});
await test('stop while receiving discards current window and awaits completion',async()=>{
 let stop=false,finished=false;
 await runCaptureLoop({live:true,stopped:()=>stop,acquire:async()=>{stop=true;await Promise.resolve();finished=true;return 1;},display:()=>assert.fail('stopped window displayed'),pause:()=>assert.fail('unexpected pause')});
 assert.ok(finished);
});
await test('single capture remains one acquisition',async()=>{
 let runs=0;
 await runCaptureLoop({live:false,stopped:()=>false,acquire:async()=>++runs,display:async()=>{},pause:()=>assert.fail('unexpected pause')});
 assert.equal(runs,1);
});
await test('failed acquisition does not silently start a new frame',async()=>{
 let runs=0;
 await assert.rejects(runCaptureLoop({live:true,stopped:()=>false,acquire:async()=>{runs++;throw Error('timeout');},display:()=>assert.fail('partial capture'),pause:()=>assert.fail('unexpected pause')}),/timeout/);
 assert.equal(runs,1);
});
await test('SUMP capture depth cannot wrap its 16-bit count',()=>{
 assert.equal(clampSampleCount(500000,500000),262144);
 assert.equal(calculateReadDelayCounts(262144).readCount,65535);
});

await test('live capture keeps progress hidden without per-window DOM writes', async () => {
  let runs = 0;
  let writes = 0;
  const element = { hidden: false, set value(value) { writes++; } };
  const progress = createCaptureProgress(element, true);
  await runCaptureLoop({
    live: true, stopped: () => runs >= 41,
    acquire: async () => {
      runs++;
      // Includes repeated trigger search progress resets.
      for (const value of [0, .5, 1, 0, .5, 1]) progress.update(value);
      assert.equal(element.hidden, true);
      return runs;
    },
    display: async () => progress.update(1),
    pause: async () => assert.equal(element.hidden, true),
  });
  assert.equal(writes, 0);
  assert.equal(runs, 41);
  assert.equal(element.hidden, true);
});
await test('single capture restores determinate progress after live', () => {
  const element = { hidden: false, value: 1 };
  createCaptureProgress(element, true);
  assert.equal(element.hidden, true);
  const progress = createCaptureProgress(element, false);
  assert.equal(element.hidden, false);
  assert.equal(element.value, 0);
  progress.update(.5);
  assert.equal(element.value, .5);
  progress.update(1);
  assert.equal(element.value, 1);
});

const { AUTO_DEPTH, resolveCaptureDepth, maximumCaptureDepth, AUTO_RATE, resolveSampleRate } = await import('../src/LiveCapture.js');

await test("automatic sample rate follows the capture mode and adapter limit", () => {
  const settings = { selection: AUTO_RATE, maxRate: 100000000 };
  assert.equal(resolveSampleRate({ ...settings, live: true }), 100000);
  assert.equal(resolveSampleRate({ ...settings, live: false }), 1000000);
  assert.equal(resolveSampleRate({ ...settings, live: false, maxRate: 500000 }), 500000);
  for (const live of [true, false]) {
    assert.equal(resolveSampleRate({ selection: "2000000", live, maxRate: 100000000 }), 2000000);
  }
  assert.throws(() => resolveSampleRate({ selection: "invalid", live: true, maxRate: 1000000 }), /Invalid sample rate/);
});
await test('automatic depth uses 2048 for live and actual device maximum for capture', () => {
  for (const memory of [8192, 131072, 163840, 262144, 500000]) {
    const settings = { selection: AUTO_DEPTH, sampleMemoryBytes: memory };
    assert.equal(resolveCaptureDepth({...settings, live:true}), 2048);
    assert.equal(resolveCaptureDepth({...settings, live:false}), Math.min(memory, 262144));
    assert.equal(resolveCaptureDepth({...settings, live:true}), 2048);
  }
});
await test('explicit depth including 2048 is identical for live and single capture', () => {
  for (const depth of [1024, 2048, 4096, 65536, 131072]) {
    for (const live of [true,false]) {
      assert.equal(resolveCaptureDepth({selection:String(depth), live, sampleMemoryBytes:131072}), depth);
    }
  }
});
await test('automatic depth respects software trigger search buffer and SUMP limit', () => {
  for (const memory of [8192, 163840, 500000]) {
    const settings = {selection:AUTO_DEPTH, sampleMemoryBytes:memory, triggered:true};
    const output = resolveCaptureDepth({...settings, live:false});
    const physical = maximumCaptureDepth(memory);
    assert.equal(calculateTriggerSearchSampleCount(output, physical), physical);
    assert.equal(resolveCaptureDepth({...settings,live:true}), 2048);
  }
});
await test('auto and fixed depths are capped and aligned for small device memories', () => {
  for (const live of [true,false]) {
    assert.equal(resolveCaptureDepth({selection:AUTO_DEPTH, live, sampleMemoryBytes:1027}), 1024);
    assert.equal(resolveCaptureDepth({selection:'2048',live,sampleMemoryBytes:1027,triggered:true}),512);
  }
  assert.throws(()=>resolveCaptureDepth({selection:'invalid',live:false,sampleMemoryBytes:8192}), /Invalid capture depth/);
});
await test('resolved auto and manual depths reach the SUMP wire read count', async () => {
  let requested = 0, pending = 0;
  const transport = {
    async write(bytes) {
      if(bytes[0] === 0x81) requested = (1 + bytes[1] + 256*bytes[2])*4;
      if(bytes[0] === 1) {assert.equal(pending,0); pending = requested;}
    },
    async readByte() { assert.ok(pending>0); pending--; return 0; }
  };
  const client = new SumpClient({transport});
  client.metadata = {...(await import('../src/SumpClient.js')).SUMP_COMPAT_PROFILE, sampleMemoryBytes:8192};
  for (const [selection, live, expected] of [[AUTO_DEPTH,true,2048],[AUTO_DEPTH,false,8192],[AUTO_DEPTH,true,2048],['2048',false,2048],['4096',false,4096]]) {
    const result = await client.capture({sampleCount:resolveCaptureDepth({selection,live,sampleMemoryBytes:8192})});
    assert.equal(requested, expected);
    assert.equal(result.sampleCount,expected);
    assert.equal(pending,0);
  }
});
