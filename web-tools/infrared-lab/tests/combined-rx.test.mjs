import test from 'node:test';
import assert from 'node:assert/strict';
import {IRLAB, encodePacket, PacketParser, parseCapabilities, parseCombinedHeader, parseCombinedChunk, preferredCaptureMode, supportsCaptureMode} from '../src/IrLabProtocol.js';
import {CaptureSession} from '../src/CaptureSession.js';
import {IrLabClient} from '../src/IrLabClient.js';
const caps=flags=>parseCapabilities(Uint8Array.of(0,flags,0,0,1,0,2,21,0,1));
function header(sequence,count,decoded=true,dropped=false){
  const name=new TextEncoder().encode('RC6');const state=Uint8Array.of(1,2,3);
  const b=new Uint8Array(5+(decoded?21+name.length+state.length:0)), v=new DataView(b.buffer);
  v.setUint16(0,count,true);v.setUint16(2,2,true);b[4]=dropped?1:0;
  if(decoded){b[5]=1;v.setUint16(6,7,true);v.setInt16(8,12,true);v.setInt16(10,-1,true);v.setInt16(12,9,true);v.setUint16(14,32,true);v.setBigUint64(16,0x12345678n,true);b[24]=name.length;b[25]=state.length;b.set(name,26);b.set(state,26+name.length);}
  return {command:IRLAB.COMBINED_HEADER,sequence,payload:b};
}
function chunk(sequence,id,offset,durations){const b=new Uint8Array(3+2*durations.length),v=new DataView(b.buffer);b[0]=id;v.setUint16(1,offset,true);durations.forEach((us,i)=>v.setUint16(3+i*2,us,true));return {command:IRLAB.COMBINED_CHUNK,sequence,payload:b};}
function session(){const items=[],warnings=[];const s=new CaptureSession({onCapture:i=>items.push(i),onWarning:w=>warnings.push(w)});s.begin('combined');return {s,items,warnings};}
test('new capability, legacy capability and explicit receive mode',()=>{
  assert.equal(preferredCaptureMode(caps(0x7f)),'combined');assert.equal(preferredCaptureMode(caps(0x3f)),'raw');assert.equal(preferredCaptureMode(caps(2)),'decoded');assert.equal(supportsCaptureMode(caps(0x3f),'combined'),false);
});
test('combined packet decoding and native metadata',()=>{
  const h=parseCombinedHeader(header(1,5).payload);assert.equal(h.count,5);assert.equal(h.tickUs,2);assert.equal(h.decoded.name,'RC6');assert.equal(h.decoded.nativeValue,0x12345678n);assert.equal(h.decoded.subdevice,-1);assert.equal(h.decoded.repeat,true);assert.deepEqual([...h.decoded.state],[1,2,3]);
  assert.deepEqual(parseCombinedChunk(chunk(2,1,0,[1000,2000]).payload),{frameId:1,offset:0,durations:[1000,2000]});
});
test('frame reassembly, split wire packets and sequence wrap',()=>{
  const {s,items}=session();const parser=new PacketParser(p=>s.ingest(p));
  const durations=Array.from({length:300},(_,i)=>200+i*2);
  const packets=[header(254,300),chunk(255,254,0,durations.slice(0,126)),chunk(0,254,126,durations.slice(126,252)),chunk(1,254,252,durations.slice(252))];
  for(const [index,p] of packets.entries()){const wire=encodePacket(p.command,p.sequence,p.payload);for(let i=0;i<wire.length;i+=7)parser.feed(wire.subarray(i,i+7));assert.equal(items.length,index===3?1:0);}
  assert.deepEqual(items[0].durations,durations);assert.equal(items[0].decoded.name,'RC6');assert.equal(items[0].kind,'raw');assert.equal(items[0].combined,true);assert.equal(items[0].damaged,false);
});
test('unknown RAW, no false metadata, native timing units retained',()=>{
  const {s,items}=session();s.ingest(header(0,3,false));s.ingest(chunk(1,0,0,[555,600,555]));assert.equal(items[0].decoded,null);assert.deepEqual(items[0].durations,[555,600,555]);assert.equal(items[0].tickUs,2);
});
test('missing chunk discarded; next frame does not inherit data',()=>{
  const {s,items,warnings}=session();s.ingest(header(7,4));s.ingest(chunk(8,7,0,[1]));s.ingest(chunk(10,7,2,[3,4]));assert.equal(items.length,0);assert.ok(warnings.length);s.ingest(header(11,2,false,true));s.ingest(chunk(12,11,0,[9,8]));assert.equal(items.length,1);assert.equal(items[0].decoded,null);assert.deepEqual(items[0].durations,[9,8]);assert.equal(items[0].damaged,false);
});
test('mismatched frame id, invalid offset, zero, oversized header and stop',()=>{
  const {s,items,warnings}=session();s.ingest(header(2,1));s.ingest(chunk(3,8,0,[20]));s.ingest(header(4,1));s.ingest(chunk(5,4,1,[20]));s.ingest(header(6,1));s.ingest(chunk(7,6,0,[0]));s.ingest(header(8,1025));s.ingest(header(9,1));s.stop();s.begin('combined');s.ingest(chunk(10,9,0,[33]));assert.equal(items.length,0);assert.ok(warnings.length>=5);
});
test('start commands and dispatch preserve historical RAW and decoded IDs',async()=>{
  const events=[],ids=[],c=new IrLabClient({onEvent:p=>events.push(p)});c.capabilities=caps(0x7f);c.command=async id=>ids.push(id);
  await c.startCapture('combined');await c.startCapture('raw');await c.startCapture('decoded');assert.deepEqual(ids,[0x0d,0x02,0x03]);
  c.capabilities=caps(0x3f);await assert.rejects(c.startCapture('combined'),/not supported/);assert.deepEqual(ids,[0x0d,0x02,0x03]);
  for(const command of [0x90,0x91,0x92,0x93])c.dispatch({command,sequence:1,payload:new Uint8Array()});assert.equal(events.length,4);
});
