import assert from "node:assert/strict";
import { IRLAB, crc16, encodePacket, PacketParser, parseCapabilities, parseRawEvent, parseDecodedEvent,
  rawBeginPayload, rawChunkPayload, namedProtocolPayload, parseProtocolPage } from "../src/IrLabProtocol.js";
import { IrLabClient } from "../src/IrLabClient.js";
import { CaptureSession } from "../src/CaptureSession.js";
import { describeRawSignal, signalFingerprint } from "../src/SignalRecognition.js";
import { parseIrFile, serializeIrRaw, serializeIrFile } from "../src/IrFiles.js";

let passed = 0;
async function test(name, fn) { await fn(); console.log(`PASS ${name}`); passed++; }
await test("CRC16/CCITT-FALSE standard vector", () => {
  assert.equal(crc16(new TextEncoder().encode("123456789")), 0x29b1);
});
await test("byte-exact frame, split reads, concatenated frames", () => {
  const p1 = encodePacket(IRLAB.CAPS, 3, Uint8Array.of(1,2,3));
  assert.deepEqual(Array.from(p1.slice(0,7)), [0xa5,0x5a,1,1,3,3,0]);
  const got = [], parser = new PacketParser(p => got.push(p));
  for (const byte of p1) parser.feed(Uint8Array.of(byte));
  assert.equal(got.length,1); assert.deepEqual(Array.from(got[0].payload),[1,2,3]);
  parser.feed(Uint8Array.from([...p1, ...p1]));
  assert.equal(got.length,3);
});
await test("parser CRC, oversized payload, resynchronization", () => {
  const got=[];const parser=new PacketParser(p=>got.push(p));
  const bad=encodePacket(2,4,[7,8]);bad[7]^=0x80;
  parser.feed(Uint8Array.from([0,44,0xa5,0x5a,1,1,1,0xff,0xff,...bad,...encodePacket(2,4,[7,8])]));
  assert.equal(got.length,1);assert.equal(got[0].command,2);
  assert.ok(parser.errors>=2);
});
await test("CAPS metadata layout matches firmware", () => {
  const caps=parseCapabilities(Uint8Array.of(0,0x3f,0,0,1,0,2,21,0,1));
  assert.equal(caps.maxPayload,256);assert.equal(caps.maxRaw,512);assert.equal(caps.tickUs,21);
  assert.equal(caps.namedTx,true);assert.equal(caps.decodedRx,true);
});
await test("firmware protocol list pages validate cursors, names and lengths", () => {
  const enc = new TextEncoder();
  const page = (start, next, names) => Uint8Array.from([0, start, next, names.length,
    ...names.flatMap(n => [n.length, ...enc.encode(n)])]);
  assert.deepEqual(parseProtocolPage(page(0, 2, ["apple", "nec1"]), 0),
    { names: ["apple", "nec1"], next: 2 });
  assert.deepEqual(parseProtocolPage(page(2, 255, ["Samsung32"]), 2).names, ["Samsung32"]);
  assert.throws(() => parseProtocolPage(page(0, 0, ["apple"]), 0), /cursor/);
  assert.throws(() => parseProtocolPage(page(0, 255, ["bad name"]), 0), /Invalid firmware protocol name/);
  assert.throws(() => parseProtocolPage(Uint8Array.of(1), 0), /Truncated/);
  assert.throws(() => parseProtocolPage(Uint8Array.of(0, 0, 255, 1, 5, 65), 0), /name length/);
});

await test("RAW and decoded event formats, 64-bit native value", () => {
  const raw=parseRawEvent(Uint8Array.of(0,3,0x11,0,0x22,0,0xff,0xff));
  assert.deepEqual(raw.ticks,[17,34,65535]);
  const data=new Uint8Array(21+3+2),v=new DataView(data.buffer);
  data[0]=3;v.setUint16(1,5,true);v.setInt16(3,238,true);v.setInt16(5,0,true);v.setInt16(7,5,true);
  v.setUint16(9,32,true);v.setBigUint64(11,0x123456789abcden,true);
  data[19]=3;data[20]=2;data.set(new TextEncoder().encode("NEC"),21);data.set([0x12,0x34],24);
  const d=parseDecodedEvent(data);
  assert.equal(d.nativeValue,0x123456789abcden);assert.equal(d.name,"NEC");assert.deepEqual([...d.state],[18,52]);
  assert.equal(d.repeat,true);assert.equal(d.stateTruncated,true);
});
await test("RAW reassembly across packets, lost-event warnings and replay safety", () => {
  const items=[], warnings=[], session=new CaptureSession({onCapture:x=>items.push(x),onWarning:w=>warnings.push(w)});
  session.begin("raw",21);
  session.ingest({ command:0x90,sequence:4,payload:Uint8Array.of(0,2,0x64,0,0x32,0) });
  session.ingest({ command:0x90,sequence:5,payload:Uint8Array.of(0,2,0x20,0,0xff,0xff) });
  assert.deepEqual(items[0].durations,[2100,1050,672]);assert.equal(items[0].damaged,false);
  session.ingest({ command:0x90,sequence:7,payload:Uint8Array.of(2,2,0x64,0,0xff,0xff) });
  assert.equal(items[1].damaged,true);assert.ok(warnings.length>0);
});
await test("RAW TX payload bounds, typed chunks, MakeHex names", () => {
  assert.deepEqual([...rawBeginPayload(38000,512)].slice(4),[0,2]);
  assert.equal(rawChunkPayload(63,[9000,4500]).length,10);
  assert.equal(namedProtocolPayload("apple",238,0,5).length,12);
  assert.throws(()=>rawChunkPayload(0,Array(64).fill(1)),/1–63/);
  assert.throws(()=>namedProtocolPayload("bad name",1,2,3),/protocol name/);
});
await test("Flipper RAW .ir parse/export, parsed entry remains informational", () => {
  const ir=`Filetype: IR signals file\nVersion: 1\n#\nname: Power\ntype: raw\nfrequency: 38000\nduty_cycle: 0.33\ndata: 9000 4500 560 560\n#\nname: TV\ntype: parsed\nprotocol: NEC\naddress: 00 00 00 00\ncommand: FF 00 00 00\n`;
  const parsed=parseIrFile(ir);
  assert.equal(parsed.length,2);assert.deepEqual(parsed[0].durations,[9000,4500,560,560]);
  assert.equal(parsed[1].type,"parsed");assert.equal(parsed[1].protocol,"NEC");
  assert.deepEqual(parseIrFile(serializeIrRaw([parsed[0]]))[0].durations,parsed[0].durations);
  assert.throws(()=>parseIrFile("hello"),/Not a Flipper/);
});

await test("remote builder exports mixed RAW and parsed entries without losing data", () => {
  const entries = [{name:"Power",type:"raw",durations:[9000,4500,560,560],frequency:38000},
    {name:"Volume +",type:"parsed",protocol:"NEC",address:"00 00 00 00",command:"FF 00 00 00"}];
  const content = serializeIrFile(entries,{remoteName:"Living Room TV"});
  assert.match(content,/# Remote: Living Room TV/);
  const back = parseIrFile(content);
  assert.equal(back.length,2);assert.equal(back[1].name,"Volume +");
  assert.equal(back[1].command,"FF 00 00 00");
  assert.deepEqual(back[0].durations,[9000,4500,560,560]);
});
await test("remote builder refuses empty remotes and invalid raw data", () => {
  assert.throws(()=>serializeIrFile([]),/1–200/);
  assert.throws(()=>serializeIrFile([{type:"raw",name:"Bad",frequency:38000,durations:[0,40]}]),/Invalid RAW/);
});

class FakePort {
  constructor() {
    this.requests=[];this.raw=[];this.ctrl=null;
    this.readable = new ReadableStream({start: ctrl=>{this.ctrl=ctrl;}});
    this.writable = new WritableStream({ write:async bytes=>{
      if (new TextDecoder().decode(bytes)==="!IRLAB?") { this.ctrl.enqueue(new TextEncoder().encode("IRLAB1\n")); return; }
      const packets=[];new PacketParser(p=>packets.push(p)).feed(bytes);
      for(const req of packets){
        this.requests.push(req.command);
        if(req.command===IRLAB.TX_RAW_CHUNK)this.raw.push(req.payload);
        const reply=req.command===IRLAB.CAPS
          ? Uint8Array.of(0,0x3f,0,0,1,0,2,21,0,1):Uint8Array.of(0);
        this.ctrl.enqueue(encodePacket(req.command | 0x80,req.sequence,reply));
      }
    }});
  }
  async open(options){assert.equal(options.baudRate,115200);}
  async close(){try{this.ctrl.close();}catch{}}
  emit(packet){this.ctrl.enqueue(packet);}
}
await test("USB protocol listing fetches every firmware page", async () => {
  const enc = new TextEncoder();
  class CatalogPort extends FakePort {
    constructor() { super(); this.requested = []; }
  }
  // FakePort writes to the queued response stream; emulate the optional
  // catalog command with two packets and let the other requests use CAPS.
  const port = new CatalogPort();
  let controller = port.ctrl;
  const decoder = new PacketParser(req => {
    if(req.command !== IRLAB.PROTOCOL_LIST) return;
    const start = req.payload[0]; port.requested.push(start);
    const names = start === 0 ? ["apple", "nec1"] : ["Samsung32"];
    const next = start === 0 ? 2 : 255;
    const payload = Uint8Array.from([0, start, next, names.length,
      ...names.flatMap(n => [n.length, ...enc.encode(n)])]);
    controller.enqueue(encodePacket(IRLAB.PROTOCOL_LIST | 0x80, req.sequence, payload));
  });
  // Override the normal mock writer by providing a fresh response-driven port.
  const mock = {
    readable: new ReadableStream({start(c){controller=c;}}),
    writable: new WritableStream({write:async bytes=>{
      if(new TextDecoder().decode(bytes)==="!IRLAB?"){controller.enqueue(enc.encode("IRLAB1\n"));return;}
      const incoming=[];new PacketParser(p=>incoming.push(p)).feed(bytes);
      for(const req of incoming){
        if(req.command===IRLAB.PROTOCOL_LIST){decoder.feed(bytes);continue;}
        const response=req.command===IRLAB.CAPS ? Uint8Array.of(0,0x3f,0,0,1,0,2,21,0,1) : Uint8Array.of(0);
        controller.enqueue(encodePacket(req.command|0x80,req.sequence,response));
      }
    }}),async open(){},async close(){try{controller.close();}catch{}}
  };
  const client = new IrLabClient();
  await client.connect(mock);
  assert.deepEqual(await client.listProtocols(), ["apple", "nec1", "Samsung32"]);
  assert.deepEqual(port.requested, [0, 2]);
  await client.disconnect();
});

await test("older adapter without protocol list remains usable", async () => {
  const port = new FakePort();
  const client = new IrLabClient();
  await client.connect(port);
  await assert.rejects(() => client.listProtocols(), /Truncated protocol list/);
  await client.transmitProtocol("nec1", 4, -1, 12);
  await client.disconnect();
});

await test("full Web Serial negotiate/CAPS/RX/TX/EXIT mock adapter", async()=>{
  const got=[];const port=new FakePort();const client=new IrLabClient({onEvent:p=>got.push(p)});
  const caps=await client.connect(port);assert.equal(caps.maxRaw,512);
  await client.startCapture("raw");
  port.emit(encodePacket(IRLAB.RAW_EVENT, 0, Uint8Array.of(0,2,0x64,0,0xff,0xff)));
  await new Promise(r=>setTimeout(r,10));assert.equal(got.length,1);
  await client.stopCapture();
  await client.transmitProtocol("apple",238,0,5);
  await client.transmitRaw(Array(130).fill(560),38000);
  assert.equal(port.raw.length,3);
  assert.equal(port.raw[0].length,2+63*4);
  assert.deepEqual(port.requests.slice(0,3),[IRLAB.CAPS,IRLAB.RAW_START,IRLAB.RX_STOP]);
  assert.ok(port.requests.includes(IRLAB.TX_RAW_COMMIT));
  await client.disconnect();assert.equal(port.requests.at(-1),IRLAB.EXIT);
});


// The USB CDC port can close while the ESP32 remains in Lab mode. These tests
// retain adapter state across multiple simulated Web Serial connections.
class PersistentIrToyDevice {
  constructor({ acceptsLabRehandshake }) {
    this.acceptsLabRehandshake = acceptsLabRehandshake;
    this.mode = "toy";
    this.rx = "off";
    this.exitCount = 0;
    this.handshakeCount = 0;
  }
  createPort() {
    let controller;
    const device = this;
    return {
      readable: new ReadableStream({ start(c) { controller = c; } }),
      writable: new WritableStream({
        write: async bytes => {
          if (new TextDecoder().decode(bytes) === "!IRLAB?") {
            device.handshakeCount++;
            if (device.mode === "toy" || device.acceptsLabRehandshake) {
              device.mode = "lab";
              device.rx = "off"; // New session discards previous capture state.
              controller.enqueue(new TextEncoder().encode("IRLAB1\n"));
            }
            return;
          }
          const requests = [];
          new PacketParser(p => requests.push(p)).feed(bytes);
          for (const req of requests) {
            if (device.mode !== "lab") continue;
            let response = Uint8Array.of(0);
            if (req.command === IRLAB.CAPS)
              response = Uint8Array.of(0, 0x3f, 0, 0, 1, 0, 2, 21, 0, 1);
            if (req.command === IRLAB.RAW_START) device.rx = "raw";
            if (req.command === IRLAB.DECODED_START) device.rx = "decoded";
            if (req.command === IRLAB.RX_STOP) device.rx = "off";
            if (req.command === IRLAB.EXIT) {
              device.exitCount++;
              device.rx = "off";
              device.mode = "toy";
            }
            controller.enqueue(encodePacket(req.command | 0x80, req.sequence, response));
          }
        }
      }),
      async open() {},
      async close() { try { controller.close(); } catch {} }
    };
  }
}
await test("reconnects an old firmware stuck in Lab mode after an abrupt USB close", async () => {
  const device = new PersistentIrToyDevice({ acceptsLabRehandshake: false });
  const first = new IrLabClient();
  await first.connect(device.createPort());
  await first.startCapture("raw");
  await first.disconnect({ graceful: false }); // Web tab crashes without EXIT.
  assert.equal(device.mode, "lab");
  assert.equal(device.rx, "raw");
  const second = new IrLabClient();
  await second.connect(device.createPort()); // EXIT recovery, then renegotiation.
  assert.equal(device.mode, "lab");
  assert.equal(device.exitCount, 1);
  assert.equal(device.rx, "off");
  await second.startCapture("decoded");
  await second.disconnect();
  assert.equal(device.mode, "toy");
  const third = new IrLabClient();
  await third.connect(device.createPort());
  await third.disconnect();
  assert.equal(device.mode, "toy");
});
await test("new firmware accepts a fresh handshake while streaming without EXIT", async () => {
  const device = new PersistentIrToyDevice({ acceptsLabRehandshake: true });
  const first = new IrLabClient();
  await first.connect(device.createPort());
  await first.startCapture("raw");
  await first.disconnect({ graceful: false });
  const second = new IrLabClient();
  await second.connect(device.createPort());
  assert.equal(device.exitCount, 0); // Recovery does not need to run.
  assert.equal(device.rx, "off");
  await second.disconnect();
  assert.equal(device.mode, "toy");
});

await test("RAW timing recognition distinguishes different 67-timing buttons and Apple", () => {
  const nec = value => [9000,4500,...Array.from({length:32},(_,i)=>[560, (value>>>i)&1?1690:560]).flat(),560];
  const power=describeRawSignal(nec(0x00FF02FD));
  const volume=describeRawSignal(nec(0x00FF22DD));
  assert.equal(power.protocol,"NEC");
  assert.equal(power.bits,32);
  assert.notEqual(power.code,volume.code);
  assert.notEqual(power.fingerprint,volume.fingerprint);
  assert.equal(describeRawSignal(nec(0x000B87EE)).protocol,"Apple (NEC)");
});
await test("Unknown RAW remains replayable with a stable differentiating signal ID", () => {
  assert.equal(describeRawSignal([400,800,410,900,500]).protocol,null);
  assert.match(signalFingerprint([400,800,410,900,500]),/^IR-[0-9A-F]+$/);
  assert.notEqual(signalFingerprint([400,800,410,900,500]),signalFingerprint([400,800,410,1200,500]));
});
await test("RAW identification tolerates receiver tick quantization", () => {
  const d=[9000,4500,...Array.from({length:32},(_,i)=>[567,(0x00FF02FD>>>i)&1?1680:567]).flat(),567];
  assert.equal(describeRawSignal(d).protocol,"NEC");
});

await test("Sony SIRC 12-bit detection preserves the RAW signal", () => {
  const d=[2400,600,...Array.from({length:12},(_,i)=>[(0xA35>>>i)&1?1200:600,600]).flat()];
  assert.equal(describeRawSignal(d).protocol,"Sony SIRC 12");
});
console.log(`\n${passed} tests passed.`);
