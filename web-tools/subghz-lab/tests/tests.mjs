import test from 'node:test';
import assert from 'node:assert/strict';
import {BANDS,parseRawLine,parseSweepPoint,validTimings,validFrequency,SubGhzCdc,prepareReplayTimings} from '../src/SubGhzCdc.js';
import {readSubFile,makeSubFile} from '../src/SubFiles.js';
test('frequency band boundaries and scan points',()=>{
 assert.equal(BANDS.length,3);assert.ok(validFrequency(433.92));assert.ok(validFrequency(315));
 assert.ok(!validFrequency(500));assert.ok(!validFrequency(Infinity));
 assert.deepEqual(parseSweepPoint('POINT:433920:-55'),{mhz:433.92,rssi:-55});
 assert.equal(parseSweepPoint('POINT:999999:-55'),null);
});
test('signed RAW validates before replay',()=>{
 assert.deepEqual(parseRawLine('RAW:+350,-1050,+350,-350'),[350,-1050,350,-350]);
 assert.equal(parseRawLine('RAW:1,2,3'),null);assert.equal(parseRawLine('RAW:+0,-123'),null);
 assert.ok(validTimings([300,-600]));assert.ok(!validTimings([300,NaN]));
 assert.ok(validTimings([7_000_000,-8_000_000]));
 assert.ok(!validTimings([8_000_000,-8_000_000]));
 assert.ok(!validTimings(Array(1024).fill(20_000_000)));
 assert.ok(makeSubFile({mhz:433.92,timings:[8_000_000,-8_000_000]}).includes('RAW_Data:')); // export, never TX
});
test('Flipper RAW import/export',()=>{
 const saved={mhz:433.92,timings:[300,-600,350,-650]};
 const serialized=makeSubFile(saved),parsed=readSubFile(serialized);
 assert.deepEqual(parsed,saved);assert.ok(serialized.includes('Protocol: RAW'));
 assert.throws(()=>readSubFile(serialized.replace('433920000','500000000')));
 assert.deepEqual(readSubFile(serialized.replace('300 -600 350 -650','300 -600 350')).timings,[300,-600,350]);
 assert.throws(()=>readSubFile(serialized.replace('300 -600 350 -650','300 0 350')));
 assert.throws(()=>readSubFile(serialized.replace('FuriHalSubGhzPresetOok270Async','FuriHalSubGhzPreset2FSKDev238Async')),/OOK/);
 assert.throws(()=>readSubFile(serialized.replace('FuriHalSubGhzPresetOok270Async','FuriHalSubGhzPresetCustom')),/OOK/);
});
test('CDC handshake, sweep, RAW, RSSI, transmit and disconnect',async()=>{
 const commands=[];let controller;let raw=[];
 const readable=new ReadableStream({start(c){controller=c;}});
 const send=line=>controller.enqueue(new TextEncoder().encode(line+'\n'));
 const writable=new WritableStream({write(chunk){const cmd=new TextDecoder().decode(chunk).trim();commands.push(cmd);
   if(cmd==='V')send('V 1.0 ESP32-BitPirate SubGHz Raw CDC');
   else if(cmd==='I')send('CAPS:SUBGHZ-CDC:2:CC1101:RSSI-SWEEP,RAW-RX,RAW-TX');
   else if(cmd==='R')send('RSSI:-61');
   else if(cmd.startsWith('W')){send('SWEEP:3');send('POINT:433000:-90');send('POINT:433500:-67');send('POINT:434000:-86');send('END:SWEEP');}
   else if(cmd.startsWith('G'))send('OK:TX:COUNT:2:US:900');
   else send('OK');
 }});
 const port={readable,writable,open:async()=>{},close:async()=>{}};
 Object.defineProperty(globalThis,'navigator',{value:{serial:{requestPort:async()=>port}},configurable:true});
 const client=new SubGhzCdc({onRaw:x=>raw.push(x)});
 const caps=await client.connect();assert.equal(caps.sweepSupported,true);
 await client.stopRaw();await client.setFrequency(433.92);await client.startRaw();
 send('RAW:+300,-600');assert.deepEqual(await client.sweep({start:433,stop:434,step:.5}),[
 {mhz:433,rssi:-90},{mhz:433.5,rssi:-67},{mhz:434,rssi:-86}]);
 assert.equal(await client.rssi(),-61);
 assert.ok((await client.transmit([300,-600])).startsWith('OK:TX'));
 await new Promise(r=>setTimeout(r,10));assert.deepEqual(raw,[[300,-600]]);
 await client.disconnect();assert.ok(commands.includes('X00'));assert.ok(commands.includes('F433.920'));
});
test('older CDC has no sweep capability',async()=>{
 let controller;
 const readable=new ReadableStream({start(c){controller=c;}});
 const writable=new WritableStream({write(chunk){const cmd=new TextDecoder().decode(chunk).trim();controller.enqueue(new TextEncoder().encode((cmd==='V'?'V 1.0':cmd==='I'?'ERR:UNKNOWN':'OK')+'\n'));}});
 const port={readable,writable,open:async()=>{},close:async()=>{}};
 Object.defineProperty(globalThis,'navigator',{value:{serial:{requestPort:async()=>port}},configurable:true});
 const client=new SubGhzCdc();const result=await client.connect();assert.equal(result.sweepSupported,false);
 await assert.rejects(client.sweep({start:387,stop:464,step:.5}));await client.disconnect();
});

import {scanPlans,activitySummary,bandBreaks} from '../src/ScanPlan.js';
test('Full range uses three supported short sweeps, never crossing the CC1101 gaps',()=>{
  for(const speed of ['quick','detailed']){
    const plans=scanPlans('all',speed);
    assert.equal(plans.length,3);
    for(const b of plans){
      assert.ok(validFrequency(b.start));assert.ok(validFrequency(b.stop));
      assert.ok((b.stop-b.start)/b.step+1<=192);
    }
  }
  assert.equal(scanPlans('all','quick').reduce((n,b)=>n+Math.floor((b.stop-b.start)/b.step)+1,0),202);
  assert.equal(scanPlans('all','detailed').reduce((n,b)=>n+Math.floor((b.stop-b.start)/b.step)+1,0),402);
  assert.equal(scanPlans('1','detailed')[0].step,.5);
  assert.throws(()=>scanPlans('bad'));
});
test('threshold is a non-destructive display filter and bands are separated',()=>{
 const points=[{mhz:315,rssi:-95},{mhz:316,rssi:-70},{mhz:433,rssi:-90},{mhz:434,rssi:-45},{mhz:868,rssi:-100}];
 assert.deepEqual(activitySummary(points,-85),{peak:points[3],count:2});
 assert.deepEqual(activitySummary(points,-65),{peak:points[3],count:1});
 assert.deepEqual(bandBreaks(points),[2,4]);
 assert.deepEqual(points.map(x=>x.rssi),[-95,-70,-90,-45,-100]);
});

import {Raw2Assembler,MAX_RAW,MAX_CAPTURE_TIMINGS,MAX_CAPTURE_DURATION_US,validRawCapture} from '../src/SubGhzCdc.js';
test('RAW2 joins 512-timing RMT portions into one complete RF capture',()=>{
 const rx=new Raw2Assembler(),full=[];let completed=0;
 for(let i=0;i<1200;i++)full.push(i%2===0?350:-700);
 for(let i=0;i<full.length;i+=128){
   const part=i/128,more=i+128<full.length;
   const line=`RAW2:17:${part}:${more?'M':'E'}:${full.slice(i,i+128).map(n=>n>0?'+'+n:String(n)).join(',')}`;
   const result=rx.accept(line);
   if(result.error)assert.fail(result.error);
   if(result.timings){assert.equal(more,false);assert.deepEqual(result.timings,full);completed++;}
 }
 assert.equal(completed,1);assert.equal(MAX_RAW,4096);
});
test('RAW2 rejects missing, overflowed and unclosed chunks rather than replaying fragments',()=>{
 const rx=new Raw2Assembler(),part='RAW2:23:0:M:+300,-700';
 assert.deepEqual(rx.accept(part),{});
 assert.match(rx.accept('RAW2:23:2:E:+300,-700').error,/Missing|reordered/);
 assert.deepEqual(rx.accept('RAW2:23:3:E:+300,-700'),{});
 rx.reset();rx.accept(part);
 assert.match(rx.accept('RAW2:23:1:X:').error,/overflow/i);
 assert.deepEqual(rx.accept('RAW2:23:2:E:+300,-700'),{});
 const restart=rx.accept('RAW2:24:0:E:+300,-700');assert.deepEqual(restart.timings,[300,-700]);
 rx.reset();rx.accept('RAW2:30:0:M:+300,-700');
 const switched=rx.accept('RAW2:31:0:E:+350,-650');
 assert.match(switched.warning,/Previous/);assert.deepEqual(switched.timings,[350,-650]);
});
test('RAW2 does not merge different button presses even if each has 512 timings',()=>{
 const rx=new Raw2Assembler();const button=(code,frame)=>{
  const a=Array.from({length:512},(_,i)=>(i%2?-(550+code):550+code));
  rx.accept(`RAW2:${frame}:0:M:${a.slice(0,128).map(v=>v>0?'+'+v:String(v)).join(',')}`);
  for(let n=1;n<4;n++){
   const r=rx.accept(`RAW2:${frame}:${n}:${n===3?'E':'M'}:${a.slice(n*128,(n+1)*128).map(v=>v>0?'+'+v:String(v)).join(',')}`);
   if(n===3)return r.timings;
  }
 };
 const first=button(0,4),second=button(15,5);
 assert.equal(first.length,512);assert.equal(second.length,512);assert.notDeepEqual(first,second);
});
test('RAW2 rejects captures above the analysis cap and retains legacy parser',()=>{
 const rx=new Raw2Assembler();let rejected=false;
 for(let i=0;i<=MAX_CAPTURE_TIMINGS/128;i++){
  const msg=`RAW2:40:${i}:M:${Array.from({length:128},(_,j)=>(j%2?'-400':'+400')).join(',')}`;
  const result=rx.accept(msg);
  if(result.error){rejected=true;break;}
 }
 assert.equal(rejected,true);
 assert.deepEqual(parseRawLine('RAW:+300,-700,+400,-800'),[300,-700,400,-800]);
});
test('CDC v3 automatically negotiates X22 and emits one assembled callback',async()=>{
 const commands=[];let controller;const received=[];
 const readable=new ReadableStream({start(c){controller=c;}});
 const send=line=>controller.enqueue(new TextEncoder().encode(line+'\n'));
 const writable=new WritableStream({write(bytes){const cmd=new TextDecoder().decode(bytes).trim();commands.push(cmd);
  if(cmd==='V')send('V 1.0 ESP32-BitPirate SubGHz Raw CDC');
  else if(cmd==='I')send('CAPS:SUBGHZ-CDC:3:CC1101:RSSI-SWEEP,RAW-RX,RAW-RX2,RAW-TX');
  else send('OK');
 }});
 const port={readable,writable,open:async()=>{},close:async()=>{}};
 Object.defineProperty(globalThis,'navigator',{value:{serial:{requestPort:async()=>port}},configurable:true});
 const client=new SubGhzCdc({onRaw:(timings,meta)=>received.push({timings,meta})});
 await client.connect();await client.startRaw();assert.ok(commands.includes('X22'));
 send('RAW2:1:0:M:+300,-600');send('RAW2:1:1:E:+400,-800');
 await new Promise(resolve=>setTimeout(resolve,20));
 assert.equal(received.length,1);assert.deepEqual(received[0].timings,[300,-600,400,-800]);
 assert.equal(received[0].meta.complete,true);
 await client.stopRaw();await client.disconnect();
});
test('odd complete capture preserves every measured duration and is replayable',()=>{
 const rx=new Raw2Assembler();const result=rx.accept('RAW2:13:0:E:+350,-700,+350');
 assert.deepEqual(result.timings,[350,-700,350]);assert.equal(result.replayable,true);
 assert.deepEqual(prepareReplayTimings(result.timings),[350,-700,175,175]);
 assert.equal(validTimings(result.timings),false);
});

test('RAW2 retains a long but complete capture for analysis, not replay',()=>{
 const rx=new Raw2Assembler();let result;
 const count=6144;
 for(let i=0;i<count;i+=128){
   const part=i/128,flag=i+128>=count?'E':'M';
   result=rx.accept(`RAW2:53:${part}:${flag}:${Array.from({length:128},(_,j)=>(j%2?'-800':'+400')).join(',')}`);
   assert.ok(!result.error,result.error);
 }
 assert.equal(result.timings.length,count);
 assert.equal(result.complete,true);
 assert.equal(result.replayable,false);
 assert.equal(validRawCapture(result.timings),true);
 assert.equal(validTimings(result.timings),false);
 const exported=makeSubFile({mhz:433.92,timings:result.timings});
 assert.deepEqual(readSubFile(exported).timings,result.timings);
});
test('RAW2 accepts over 15s for analysis only and ignores empty end-of-RMT events',()=>{
 const rx=new Raw2Assembler();
 assert.equal(rx.accept('RAW2:10:0:E:').ignored,true);
 const capture=rx.accept('RAW2:11:0:E:+8000000,-8000000,+400,-400');
 assert.equal(capture.timings.length,4);
 assert.equal(capture.replayable,false);
 assert.equal(validRawCapture(capture.timings),true);
 assert.equal(validTimings(capture.timings),false);
});
test('browser capture safety ceiling remains separate from TX ceiling',()=>{
 assert.equal(MAX_RAW,4096);
 assert.equal(MAX_CAPTURE_TIMINGS,32768);
 assert.equal(MAX_CAPTURE_DURATION_US,120_000_000);
 const rx=new Raw2Assembler();
 let result;
 for(let part=0;part<=MAX_CAPTURE_TIMINGS/128;part++){
   const timings=Array.from({length:128},(_,i)=>(i%2?'-400':'+400')).join(',');
   result=rx.accept(`RAW2:91:${part}:M:${timings}`);
   if(result.error)break;
 }
 assert.match(result.error,/analysis safety limit/);
 assert.deepEqual(rx.accept('RAW2:91:300:E:+400,-400'),{});
});

import {liveOokSegments} from '../src/SubGhzCdc.js';
test('closed and invalidated RAW2 IDs cannot be revived by late fragments',()=>{
 const r=new Raw2Assembler();assert.ok(r.accept('RAW2:1:0:E:+300,-400').timings);
 assert.deepEqual(r.accept('RAW2:1:0:E:+300,-400'),{});
 r.accept('RAW2:2:0:M:+200,-200');r.invalidate();
 assert.deepEqual(r.accept('RAW2:2:0:E:+200,-200'),{});
 assert.ok(r.accept('RAW2:3:0:E:+300,-400').timings);
});
test('frame IDs wrap after 65535 without retaining all past IDs',()=>{
 const r=new Raw2Assembler();for(const id of [65534,65535,0,1,2,3,4,5,6,7,8])assert.ok(r.accept(`RAW2:${id}:0:E:+300,-400`).timings);
 assert.ok(r.closed.size<=8);
});
test('RSSI is correlated only to the matching complete frame',()=>{
 const out=[];const c=new SubGhzCdc({onRaw:(t,m)=>out.push(m.rssi)});c.rawRssiSupported=true;
 c.handleLine('RAW2:1:0:M:+200,-200');c.handleLine('RAWRSSI:1:-60');c.handleLine('RAW2:1:1:E:+200,-200');
 c.handleLine('RAWRSSI:1:-40');c.handleLine('RAW2:2:0:E:+200,-200');
 c.handleLine('RAWRSSI:3:-90');c.handleLine('RAW2:3:0:E:+200,-200');assert.deepEqual(out,[-60,null,-90]);
});
test('malformed fragments cannot produce a complete capture',()=>{
 const out=[];const c=new SubGhzCdc({onRaw:t=>out.push(t)});c.handleLine('RAW2:1:0:M:+200,-200');
 c.handleLine('RAW2:bad');c.handleLine('RAW2:1:1:E:+200,-200');c.handleLine('RAW2:2:0:E:+300,-300');assert.deepEqual(out,[[300,-300]]);
});
test('oversized line split across USB reads is discarded through newline',async()=>{
 const out=[],issues=[];const c=new SubGhzCdc({onRaw:(t,m)=>out.push(m.rssi),onError:e=>issues.push(e)});c.rawRssiSupported=true;
 const input=['RAW2:1:0:M:+200,-200\n'+'x'.repeat(65537),'RAW2:1:1:E:+200,-200\nRAWRSSI:2:-60\nRAW2:2:0:E:+300,-300\n'];
 c.reader=new ReadableStream({start(controller){for(const x of input)controller.enqueue(new TextEncoder().encode(x));controller.close();}}).getReader();c.running=true;await c.readLoop();assert.deepEqual(out,[-60]);assert.equal(issues.length,1);
});
test('many short lines in one USB read are not mistaken for one oversized line',async()=>{
 const out=[],issues=[];const c=new SubGhzCdc({onRaw:(t,m)=>out.push(m.rssi),onError:e=>issues.push(e)});c.rawRssiSupported=true;
 c.reader=new ReadableStream({start(controller){controller.enqueue(new TextEncoder().encode('RSSI:-65\n'.repeat(8000)+'RAWRSSI:3:-64\nRAW2:3:0:E:+200,-200\n'));controller.close();}}).getReader();c.running=true;await c.readLoop();assert.deepEqual(out,[-64]);assert.deepEqual(issues,[]);
});
test('receiver failure invalidates pending frame',()=>{
 const out=[],issues=[];const c=new SubGhzCdc({onRaw:t=>out.push(t),onError:(e,m)=>issues.push([e,m?.kind])});c.handleLine('RAW2:1:0:M:+200,-200');c.handleLine('ERR:RXSTOP');c.handleLine('RAW2:1:1:E:+200,-200');assert.equal(out.length,0);assert.deepEqual(issues,[['ERR:RXSTOP','receiver']]);
});
test('optional OOK segmentation keeps contiguous real timings and leaves input unchanged',()=>{
 const burst=[...Array.from({length:24},()=>[320,-960]).flat(),320,-9920];const noise=Array.from({length:11000},(_,i)=>i%2?-20:20);const raw=[...noise,...burst,...noise];const original=[...raw];
 assert.deepEqual(liveOokSegments(raw),[burst]);assert.deepEqual(raw,original);assert.deepEqual(liveOokSegments(noise),[]);assert.deepEqual(liveOokSegments(burst),[burst]);
});
test('command timeout shuts down transport rather than allowing a stale reply to resolve next command',async()=>{
 const c=new SubGhzCdc();c.running=true;c.writer={write:async()=>{},releaseLock(){}};
 const a=c.command('R','rssi',5),next=c.command('F433.920');const results=await Promise.allSettled([a,next]);assert.equal(results[0].status,'rejected');assert.equal(results[1].status,'rejected');assert.equal(c.running,false);
});

test('legacy adapter that silently ignores capability discovery remains usable',async()=>{
 const c=new SubGhzCdc();c.running=true;c.writer={write:async()=>{},releaseLock(){}};assert.equal(await c.command('I','caps',5),null);assert.equal(c.running,true);await c.disconnect();
});

test('optional RX recovery is negotiated and never changes Full RAW or legacy mode',async()=>{
 for(const [caps,expected] of [
   ['RAW-RX,RAW-RX2,RAW-RSSI,RAW-RECOVERY',['X22','X23']],
   ['RAW-RX,RAW-RX2,RAW-RSSI',['X22','X22']],
   ['RAW-RX',['X21','X21']]
 ]){
  const commands=[];let controller;
  const readable=new ReadableStream({start(c){controller=c;}});
  const writable=new WritableStream({write(chunk){const cmd=new TextDecoder().decode(chunk).trim();commands.push(cmd);const reply=cmd==='V'?'V 1.0':cmd==='I'?'CAPS:SUBGHZ-CDC:3:CC1101:'+caps:'OK';controller.enqueue(new TextEncoder().encode(reply+'\n'));}});
  const port={readable,writable,open:async()=>{},close:async()=>{}};
  Object.defineProperty(globalThis,'navigator',{value:{serial:{requestPort:async()=>port}},configurable:true});
  const client=new SubGhzCdc();await client.connect();await client.startRaw();await client.startRaw(true);
  assert.deepEqual(commands.filter(cmd=>cmd.startsWith('X')),expected);await client.disconnect();
 }
});

test('recovery discard cannot produce a replayable partial signal',()=>{
 const raw=[];const client=new SubGhzCdc({onRaw:x=>raw.push(x)});
 client.handleLine('RAW2:15:0:M:+350,-700');
 client.handleLine('RAW2:15:1:X:');
 client.handleLine('RAW2:15:2:E:+350,-700');
 client.handleLine('RAW2:16:0:E:+400,-800');
 assert.deepEqual(raw,[[400,-800]]);
});


test('Focus reports compact RX without consuming the command acknowledgement',async()=>{
 let controller;const commands=[];let fail=false;
 const readable=new ReadableStream({start(c){controller=c;}});
 const send=line=>controller.enqueue(new TextEncoder().encode(line+'\n'));
 const writable=new WritableStream({write(chunk){const cmd=new TextDecoder().decode(chunk).trim();commands.push(cmd);
  if(cmd==='V')send('V 1.0');else if(cmd==='I')send('CAPS:SUBGHZ-CDC:3:CC1101:RSSI-SWEEP,RAW-RX2');
  else if(cmd.startsWith('W')){send('SWEEP:2');send('POINT:433000:-90');send('POINT:434000:-60');send('END:SWEEP');}
  else if(cmd==='X22'){if(fail)send('ERR:RXSTART:MEM');else{send('RXMODE:COMPACT');send('OK');}}else send('OK');
 }});
 const port={readable,writable,open:async()=>{},close:async()=>{}};
 Object.defineProperty(globalThis,'navigator',{value:{serial:{requestPort:async()=>port}},configurable:true});
 const client=new SubGhzCdc();await client.connect();
 await client.sweep({start:433,stop:434,step:1});await client.stopRaw();await client.setFrequency(434);await client.startRaw();
 assert.equal(client.rxMode,'COMPACT');assert.deepEqual(commands.slice(-4),['W433,434,1','X00','F434.000','X22']);
 await client.stopRaw();assert.equal(client.rxMode,null);fail=true;
 await assert.rejects(client.startRaw(),/RXSTART:MEM/);assert.equal(client.running,true);assert.equal(client.rxMode,null);
 await client.disconnect();
});

test('capture threshold negotiates source filtering and preserves older adapters',async()=>{
 for(const supported of [true,false]){
  const commands=[];let controller;
  const readable=new ReadableStream({start(c){controller=c;}});
  const writable=new WritableStream({write(chunk){const cmd=new TextDecoder().decode(chunk).trim();commands.push(cmd);const caps='CAPS:SUBGHZ-CDC:3:CC1101:RAW-RX2,RAW-RSSI,RAW-RECOVERY'+(supported?',RAW-RSSI-GATE':'');controller.enqueue(new TextEncoder().encode((cmd==='V'?'V 1.0':cmd==='I'?caps:'OK')+'\n'));}});
  const port={readable,writable,open:async()=>{},close:async()=>{}};
  Object.defineProperty(globalThis,'navigator',{value:{serial:{requestPort:async()=>port}},configurable:true});
  const client=new SubGhzCdc();await client.connect();
  assert.equal(await client.setCaptureThreshold(-70),supported);await client.startRaw(true);
  assert.equal(await client.setCaptureThreshold(-80),supported);assert.equal(await client.setCaptureThreshold(null),supported);
  await assert.rejects(client.setCaptureThreshold(-111),/Invalid/);await assert.rejects(client.setCaptureThreshold(NaN),/Invalid/);
  assert.deepEqual(commands.slice(2),supported?['T-70','X23','T-80','TOFF']:['X23']);await client.disconnect();
 }
});


test('firmware OOK bursts are identified without changing Full RAW or older adapters',async()=>{
 for(const supportsBurst of [true,false]){
  const frames=[],commands=[];let controller;
  const readable=new ReadableStream({start(c){controller=c;}});
  const writable=new WritableStream({write(chunk){const cmd=new TextDecoder().decode(chunk).trim();commands.push(cmd);const caps='CAPS:SUBGHZ-CDC:3:CC1101:RAW-RX2,RAW-RSSI,RAW-RECOVERY'+(supportsBurst?',OOK-BURST-RX,OOK-QUIET-RECOVERY':'');controller.enqueue(new TextEncoder().encode((cmd==='V'?'V 1.0':cmd==='I'?caps:'OK')+'\n'));}});
  Object.defineProperty(globalThis,'navigator',{value:{serial:{requestPort:async()=>({readable,writable,open:async()=>{},close:async()=>{}})}},configurable:true});
  const client=new SubGhzCdc({onRaw:(timings,meta)=>frames.push({timings,meta})});await client.connect();await client.startRaw(true);
  client.handleLine('RAWRSSI:1:-55');client.handleLine('RAW2:1:0:E:+320,-9920,+320,-960');
  assert.equal(frames[0].meta.ookBurst,supportsBurst);assert.equal(frames[0].meta.rssi,-55);
  await client.stopRaw();await client.startRaw();client.handleLine('RAW2:2:0:E:+320,-960');
  assert.equal(frames[1].meta.ookBurst,false);assert.deepEqual(commands.filter(x=>x.startsWith('X')),['X23','X00','X22']);await client.disconnect();
 }
});

test('51 timings replay without adding or removing airtime or edges',async()=>{
 const raw=Array.from({length:51},(_,i)=>i%2?-701:351),original=raw.slice();
 const wire=prepareReplayTimings(raw);assert.equal(wire.length,52);assert.ok(validTimings(wire));
 const merge=list=>list.reduce((out,t)=>{if(out.length&&Math.sign(out.at(-1))===Math.sign(t))out[out.length-1]+=t;else out.push(t);return out;},[]);
 assert.deepEqual(merge(wire),raw);assert.deepEqual(raw,original);
 assert.deepEqual(prepareReplayTimings([-101,201,-301]),[-101,201,-150,-151]);
 const c=new SubGhzCdc();c.command=async value=>value;
 assert.equal(await c.transmit(raw),'G'+wire.map(n=>n>0?'+'+n:String(n)).join(','));
});
test('odd replay continues to enforce TX bounds and rejects malformed data',()=>{
 assert.equal(prepareReplayTimings([1,-1,1]),null);
 assert.equal(prepareReplayTimings([100,-200,0]),null);
 assert.equal(prepareReplayTimings([8000000,-8000000,100]),null);
 assert.equal(prepareReplayTimings(Array(4097).fill(100)),null);
 assert.equal(prepareReplayTimings(Array(4095).fill(100)).length,4096);
});

 test('odd RAW .sub export preserves 51 original timings and round-trips without TX padding',()=>{
 const timings=Array.from({length:51},(_,i)=>i%2?-650:350);
 const saved={mhz:433.92,timings};
 const text=makeSubFile(saved);
 assert.deepEqual(readSubFile(text),saved);
 assert.equal(saved.timings.length,51);
 assert.equal(prepareReplayTimings(readSubFile(text).timings).length,52);
});
 test('odd long RAW captures can be exported independently of replay limits',()=>{
 const saved={mhz:433.92,timings:Array.from({length:4097},(_,i)=>i%2?-650:350)};
 assert.equal(prepareReplayTimings(saved.timings),null);
 assert.deepEqual(readSubFile(makeSubFile(saved)),saved);
 assert.throws(()=>makeSubFile({mhz:433.92,timings:[300,0,350]}));
});

test('RAW .sub preserves OOK650 and partial provenance, without changing durations',()=>{
 const record={mhz:433.92,timings:[300,-600,350],preset:'FuriHalSubGhzPresetOok650Async',complete:false};
 const text=makeSubFile(record);assert.deepEqual(readSubFile(text),record);
 assert.deepEqual(readSubFile(text.replace('# Bit Pirate capture: partial','# Workbench capture: partial')),record);
 assert.throws(()=>makeSubFile({...record,preset:'FuriHalSubGhzPresetCustom'}),/OOK/);
});
test('RAW .sub rejects contradictory headers and invalid versions or frequency text',()=>{
 const text=makeSubFile({mhz:433.92,timings:[300,-600]});
 for(const field of ['Frequency: 434000000','Version: 2','Protocol: Princeton','Preset: FuriHalSubGhzPresetOok650Async'])assert.throws(()=>readSubFile(text+field+'\n'),/Conflicting/);
 assert.throws(()=>readSubFile(text.replace('Version: 1','Version: 2')),/version/);
 assert.throws(()=>readSubFile(text.replace('433920000','4.3392e8')),/frequency/);
});
