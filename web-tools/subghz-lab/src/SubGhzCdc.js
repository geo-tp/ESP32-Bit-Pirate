// USB CDC transport for the existing ASCII SubGHz Raw adapter and its
// optional, backwards-compatible RSSI sweep extension.
export const BANDS = [
  {label:'315 MHz', start:300, stop:348, step:.5, focus:315},
  {label:'433 MHz', start:387, stop:464, step:.5, focus:433.92},
  {label:'868 / 915 MHz', start:779, stop:928, step:1, focus:868.35}
];
// TX and RX are intentionally different limits. A long RMT transaction can
// contain many key repeats. It remains useful for analysis/export even when
// the firmware cannot safely replay it as one synchronous transmission.
export const MAX_RAW = 4096; // firmware TX cap; keep legacy name
export const MAX_CAPTURE_TIMINGS = 32768; // browser-only memory safety limit
export const MAX_CAPTURE_DURATION_US = 120_000_000;
// Bit-bang transmission is synchronous on the ESP32: bound the full burst.
export const MAX_TX_DURATION_US = 15_000_000;
export const validFrequency = mhz => Number.isFinite(mhz) &&
  ((mhz>=300&&mhz<=348)||(mhz>=387&&mhz<=464)||(mhz>=779&&mhz<=928));
export const validRawCapture = list => Array.isArray(list) && list.length>=2 && list.length<=MAX_CAPTURE_TIMINGS &&
  list.every(t=>Number.isSafeInteger(t)&&t!==0&&Math.abs(t)<=20000000) &&
  list.reduce((sum,t)=>sum+Math.abs(t),0)<=MAX_CAPTURE_DURATION_US;
// The legacy G command requires an even count, not alternating polarity.
// Keep captured durations untouched; adapt the wire representation only.
export const validTimings = list => validRawCapture(list) && list.length<=MAX_RAW &&
  list.reduce((sum,t)=>sum+Math.abs(t),0)<=MAX_TX_DURATION_US && list.length%2===0;
export function prepareReplayTimings(list){
  if(validTimings(list))return list;
  if(!validRawCapture(list)||list.length%2===0||list.length>=MAX_RAW||
     list.reduce((sum,t)=>sum+Math.abs(t),0)>MAX_TX_DURATION_US)return null;
  // Two consecutive durations at the same level describe exactly the same
  // waveform. Split one measured duration instead of inventing or dropping
  // a pulse. Both the old G parser and the RMT transmitter accept this.
  const index=list.findLastIndex(t=>Math.abs(t)>=2);
  if(index<0)return null;
  const first=Math.trunc(list[index]/2);
  return [...list.slice(0,index),first,list[index]-first,...list.slice(index+1)];
}
export function parseRawLine(line) {
  if (!line.startsWith('RAW:')) return null;
  const values=line.slice(4).split(',').map(t=>t.trim()).filter(Boolean);
  if (values.length>MAX_RAW||values.length<2) return null;
  const n=values.map(v=>/^[+-]\d+$/.test(v)?Number(v):NaN);
  return validTimings(n)?n:null;
}
export function parseSweepPoint(line) {
  const m=/^POINT:(\d+):(-?\d+)$/.exec(line);
  if (!m) return null;
  const khz=Number(m[1]),rssi=Number(m[2]);
  return khz>=300000&&khz<=928000&&rssi>=-127&&rssi<=40?{mhz:khz/1000,rssi}:null;
}
// RAW2 is opt-in (X22). A frame may span arbitrarily many RMT/USB chunks.
// No incomplete, out-of-order or overflowed frame is ever presented as complete.
export class Raw2Assembler {
  constructor(){this.reset();}
  reset(){this.current=null;this.rejected=null;this.lastWarning=null;this.closed=new Set();}
  // Remember only recently closed transactions, not the entire 16-bit ID
  // space. IDs can wrap or be reused after a fresh startRaw/reset.
  closeId(id){this.closed.add(id);if(this.closed.size>8)this.closed.delete(this.closed.values().next().value);}
  rejectId(id){this.rejected=id;this.closeId(id);}
  invalidate(){if(this.current)this.rejectId(this.current.id);this.current=null;this.lastWarning=null;}
  accept(line){
    const match=/^RAW2:(\d+):(\d+):([MEX]):(.*)$/.exec(line);
    if(!match){this.invalidate();return {error:'Malformed RAW2 frame'};}
    const id=Number(match[1]),part=Number(match[2]),flag=match[3];
    if(!Number.isSafeInteger(id)||id>65535||!Number.isSafeInteger(part)||part>65535){this.invalidate();return {error:'Invalid RAW2 sequence'};}
    if(this.closed.has(id))return {};
    if(this.rejected!==null&&this.rejected!==id)this.rejected=null;
    if(flag==='X'){this.invalidate();this.rejectId(id);return {error:'Radio capture overflow: discarded incomplete signal.'};}
    const old=this.current;
    if(!old || old.id!==id){
      if(part!==0){this.invalidate();this.rejectId(id);return {error:'Missing RAW2 start fragment: signal discarded.'};}
      this.current={id,part:0,timings:[],total:0};
      // Report the lost previous frame while still accepting this new start.
      if(old){this.rejectId(old.id);this.lastWarning='Previous RAW2 signal ended without a completion marker.';}
    }
    const current=this.current;
    const warning=this.lastWarning;this.lastWarning=null;
    if(part!==current.part){this.current=null;this.rejectId(id);return {error:'Missing or reordered RAW2 fragment: signal discarded.'};}
    current.part++;
    const tokens=match[4]?match[4].split(','):[];
    if(tokens.length>128){this.current=null;this.rejectId(id);return {error:'Oversized RAW2 fragment.'};}
    for(const token of tokens){
      if(!/^[+-]\d+$/.test(token)){this.current=null;this.rejectId(id);return {error:'Malformed RAW2 timing.'};}
      const n=Number(token);
      if(!Number.isSafeInteger(n)||n===0||Math.abs(n)>20000000){this.current=null;this.rejectId(id);return {error:'Invalid RAW2 timing.'};}
      current.timings.push(n);current.total+=Math.abs(n);
      if(current.timings.length>MAX_CAPTURE_TIMINGS||current.total>MAX_CAPTURE_DURATION_US){this.current=null;this.rejectId(id);return {error:'RAW2 capture exceeds browser analysis safety limit; incomplete signal discarded.'};}
    }
    if(flag==='E'){
      this.current=null;this.closeId(id);
      // Empty or tiny RMT transactions are common between real OOK signals.
      // They contain no meaningful frame, so do not flood the activity log.
      if(current.timings.length<2)return {ignored:true,warning};
      if(!validRawCapture(current.timings))return {error:'Invalid RF timings discarded.'};
      return {timings:current.timings,id:current.id,parts:current.part,complete:true,replayable:!!prepareReplayTimings(current.timings),warning};
    }
    return warning?{warning}:{};
  }
}

// Compatibility for older firmware: recover contiguous observed OOK runs
// from noisy long transactions. Never fabricate or merge timings; imports
// and FSK are deliberately not passed through this live-only policy.
export function liveOokSegments(timings){
  if(!validRawCapture(timings))return [];
  if(timings.length<=768&&timings.every(v=>Math.abs(v)>=70&&Math.abs(v)<=32767)&&timings.reduce((a,v)=>a+Math.abs(v),0)<=600000&&timings.every((v,i)=>!i||Math.sign(v)!==Math.sign(timings[i-1])))return [timings];
  const out=[];let run=[],duration=0,boundary=0,seeking=false;
  const clear=()=>{run=[];duration=0;boundary=0;seeking=false;};
  const flush=()=>{if(run.length>=16)out.push(run);clear();};
  const discontinuity=()=>{if(boundary>=16)out.push(run.slice(0,boundary));clear();};
  for(const v of timings){const us=Math.abs(v);
    if(us<70||us>32767){if(!seeking)discontinuity();continue;}
    if(seeking){if(us>=3000)clear();else continue;}
    if(run.length&&Math.sign(v)===Math.sign(run.at(-1)))discontinuity();
    if(run.length===768||duration+us>600000){if(boundary>=16)out.push(run.slice(0,boundary));clear();seeking=true;if(us>=3000)clear();else continue;}
    run.push(v);duration+=us;if(us>=3000)boundary=run.length;if(run.length>=384&&us>=3000)flush();
  }
  flush();
  // Avoid flooding the UI from a single old-firmware transaction.
  if(out.length>16)return out.map((run,i)=>({run,i})).sort((a,b)=>b.run.length-a.run.length).slice(0,16).sort((a,b)=>a.i-b.i).map(x=>x.run);
  return out;
}

export class SubGhzCdc {
  constructor({onRaw=()=>{},onError=()=>{},onClose=()=>{},onRssi=()=>{}}={}) {
    Object.assign(this,{onRaw,onError,onClose,onRssi});
    this.disconnectTask=null;this.port=null;this.reader=null;this.writer=null;this.pending=null;this.partial='';this.queue=Promise.resolve();
    this.running=false;this.sweepSupported=false;this.raw2Supported=false;
    this.raw2=new Raw2Assembler();this.raw2Timeout=null;this.frameRssi=null;this.rawRssiSupported=false;this.rawGateSupported=false;this.rawRecoverySupported=false;this.ookBurstSupported=false;this.ookBurstActive=false;this.rxMode=null;this.discardLine=false;this.failure=null;
  }
  async connect(baudrate=38400) {
    if (!navigator.serial) throw new Error('Web Serial requires Chrome/Edge on HTTPS or localhost.');
    this.port=await navigator.serial.requestPort();
    await this.port.open({baudRate:baudrate,bufferSize:8192});
    this.reader=this.port.readable.getReader();this.writer=this.port.writable.getWriter();
    this.running=true;this.failure=null;this.readLoop();
    try {
      await this.command('V','version');
      const caps=await this.command('I','caps');
      this.sweepSupported=Boolean(caps?.includes('RSSI-SWEEP'));
      this.raw2Supported=Boolean(caps?.includes('RAW-RX2'));
      this.rawRssiSupported=Boolean(caps?.split(':').at(-1).split(',').includes('RAW-RSSI'));
      this.rawGateSupported=this.raw2Supported&&Boolean(caps?.split(':').at(-1).split(',').includes('RAW-RSSI-GATE'));
      this.rawRecoverySupported=this.raw2Supported&&Boolean(caps?.split(':').at(-1).split(',').includes('RAW-RECOVERY'));
      this.ookBurstSupported=this.rawRecoverySupported&&Boolean(caps?.split(':').at(-1).split(',').includes('OOK-BURST-RX'));
    } catch(e) {await this.disconnect();throw e;}
    return {sweepSupported:this.sweepSupported,raw2Supported:this.raw2Supported};
  }
  async readLoop() {
    try {
      const decoder=new TextDecoder();
      while (this.running) {
        const {value,done}=await this.reader.read();
        if (done) break;
        this.partial+=decoder.decode(value,{stream:true});
        let pos;
        while((pos=this.partial.indexOf('\n'))>=0){
          const line=this.partial.slice(0,pos).replace(/\r$/,'');this.partial=this.partial.slice(pos+1);
          if(this.discardLine){this.discardLine=false;continue;}
          if(line.length>65536){this.invalidateSerialLine();continue;}
          this.handleLine(line.trim());
        }
        if(this.partial.length>65536){this.partial='';if(!this.discardLine)this.invalidateSerialLine();this.discardLine=true;}
      }
    }catch(e){this.failure=e;if(this.running)this.onError(e.message||String(e));}
    finally{this.running=false;this.raw2.reset();this.frameRssi=null;clearTimeout(this.raw2Timeout);this.rejectPending(this.failure||new Error('Device disconnected'));this.onClose();}
  }
  invalidateSerialLine(){this.raw2.invalidate();this.frameRssi=null;clearTimeout(this.raw2Timeout);this.onError('Serial line too long; discarded.');}
  handleLine(line){
    if(!line)return;
    if(line==='ERR:RXSTOP'){this.raw2.invalidate();this.frameRssi=null;clearTimeout(this.raw2Timeout);this.rejectPending(new Error(line));this.onError(line,{kind:'receiver'});return;}
    if(line==='RXMODE:FULL'||line==='RXMODE:COMPACT'){this.rxMode=line.slice(7);return;}
    if(line.startsWith('RAWRSSI:')){
      const m=/^RAWRSSI:(\d+):(-?\d+)$/.exec(line);
      if(m&&this.raw2.closed.has(Number(m[1])))return;
      this.frameRssi=this.rawRssiSupported&&m&&Number(m[1])<=65535&&Number(m[2])>=-127&&Number(m[2])<=40?{id:Number(m[1]),rssi:Number(m[2])}:null;
      return;
    }
    if(line.startsWith('RAW2:')){
      const id=/^RAW2:(\d+):/.exec(line);if(id&&this.raw2.closed.has(Number(id[1])))return;
      const tagged=this.frameRssi;
      const result=this.raw2.accept(line);
      if(!this.raw2.current||tagged?.id!==this.raw2.current.id)this.frameRssi=null;
      clearTimeout(this.raw2Timeout);
      if(this.raw2.current)this.raw2Timeout=setTimeout(()=>{
        this.raw2.invalidate();this.frameRssi=null;this.onError('RF capture timed out before its final fragment.');
      },1800);
      if(result.error)this.onError(result.error);
      if(result.warning)this.onError(result.warning);
      if(result.timings)this.onRaw(result.timings,{
        complete:true,replayable:result.replayable,source:'RAW2',frameId:result.id,parts:result.parts,
        ookBurst:this.ookBurstActive,rssi:tagged?.id===result.id?tagged.rssi:null
      });
      return;
    }
    if(line.startsWith('RAW:')){const data=parseRawLine(line);if(data)this.onRaw(data,{complete:false,source:'legacy'});else this.onError('Invalid/oversized RAW segment.');return;}
    if(line.startsWith('RSSI:')){
      const r=Number(line.slice(5));if(Number.isFinite(r))this.onRssi(r);
      if(this.pending?.kind==='rssi')this.finish(r);
      return;
    }
    const p=this.pending;
    if(!p){if(line.startsWith('ERR:'))this.onError(line);return;}
    if(p.kind==='caps'&&line==='ERR:UNKNOWN'){this.finish(line);return;}
    if(line.startsWith('ERR:')){this.finish(new Error(line),true);return;}
    if(p.kind==='sweep'){
      if(line.startsWith('SWEEP:')){p.started=true;p.expected=Number(line.slice(6));}
      if(line.startsWith('POINT:')){const point=parseSweepPoint(line);if(point&&p.points.length<192)p.points.push(point);}
      if(line==='END:SWEEP'){
        if(!p.started || p.points.length<2 || p.points.length!==p.expected) this.finish(new Error('Incomplete frequency sweep.'),true);
        else this.finish(p.points);
      }
    } else if(p.kind==='version'&&line.startsWith('V '))this.finish(line);
    else if(p.kind==='caps'&&(line.startsWith('CAPS:')||line==='ERR:UNKNOWN'))this.finish(line);
    else if(p.kind==='tx'&&line.startsWith('OK:TX:'))this.finish(line);
    else if(p.kind==='ok'&&line==='OK')this.finish(true);
  }
  finish(value,error=false){const p=this.pending;if(!p)return;this.pending=null;clearTimeout(p.timeout);error?p.reject(value):p.resolve(value);}
  rejectPending(error){if(this.pending)this.finish(error,true);}
  command(value,kind='ok',timeout=10000){
    const job=()=>new Promise(async(resolve,reject)=>{
      if(!this.running||!this.writer)return reject(this.failure||new Error('Not connected'));
      if(!this.rawRssiSupported&&/^[FGPW]/i.test(value)){this.raw2.reset();this.frameRssi=null;clearTimeout(this.raw2Timeout);}
      const pending={kind,resolve,reject,timeout:null,points:[],started:false,expected:0};this.pending=pending;
      pending.timeout=setTimeout(()=>{
        if(this.pending!==pending)return;
        // Pre-extension adapters may silently ignore I. No RF operation was requested.
        if(kind==='caps'){this.finish(null);return;}
        this.running=false;this.finish(new Error(`No response for ${value[0]}; reconnect before retrying.`),true);void this.disconnect();
      },timeout);
      try{await this.writer.write(new TextEncoder().encode(value+'\n'));}catch(e){if(this.pending===pending)this.finish(e,true);}
    });
    const task=this.queue.then(job,job);this.queue=task.catch(()=>{});return task;
  }
  async setFrequency(mhz){if(!validFrequency(mhz))throw new Error('Outside CC1101 frequency bands');return this.command(`F${mhz.toFixed(3)}`);}
  async setCaptureThreshold(value){
    if(value!==null&&(!Number.isInteger(value)||value< -110||value> -30))throw new Error('Invalid capture threshold');
    if(!this.rawGateSupported)return false;
    await this.command(value===null?'TOFF':`T${value}`);return true;
  }
  async startRaw(recover=false){this.ookBurstActive=Boolean(recover&&this.ookBurstSupported);this.rxMode=null;this.raw2.reset();this.frameRssi=null;clearTimeout(this.raw2Timeout);return this.command(this.raw2Supported?(recover&&this.rawRecoverySupported?'X23':'X22'):'X21');}
  async stopRaw(){this.ookBurstActive=false;this.rxMode=null;this.raw2.reset();this.frameRssi=null;clearTimeout(this.raw2Timeout);return this.command('X00');}
  async rssi(){return this.command('R','rssi',4000);}
  async sweep(band){if(!this.sweepSupported)throw new Error('This firmware needs the Sub-GHz sweep extension.');return this.command(`W${band.start},${band.stop},${band.step}`,'sweep',25000);}
  async transmit(timings){const wire=prepareReplayTimings(timings);if(!wire)throw new Error(`RAW exceeds replay limits or contains invalid durations.`);return this.command('G'+wire.map(n=>n>0?'+'+n:String(n)).join(','),'tx',30000);}
  disconnect(){
    if(this.disconnectTask)return this.disconnectTask;
    this.disconnectTask=this.closePort().finally(()=>{this.disconnectTask=null;});
    return this.disconnectTask;
  }
  async closePort(){
    this.running=false;this.raw2.reset();this.frameRssi=null;clearTimeout(this.raw2Timeout);this.rejectPending(new Error('Disconnected'));
    try{await this.reader?.cancel();}catch{}
    try{this.reader?.releaseLock();}catch{}
    try{this.writer?.releaseLock();}catch{}
    try{await this.port?.close();}catch{}
    this.port=null;this.reader=null;this.writer=null;this.partial='';this.discardLine=false;this.queue=Promise.resolve();
  }
}
