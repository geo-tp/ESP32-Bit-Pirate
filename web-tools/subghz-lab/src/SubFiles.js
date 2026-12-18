import {validFrequency,validRawCapture,MAX_CAPTURE_TIMINGS} from './SubGhzCdc.js';
export function makeSubFile(record){
  if(!validFrequency(record.mhz)||!validRawCapture(record.timings))throw new Error('Capture not exportable.');
  const frequency=Math.round(record.mhz*1e6);
  const preset=record.preset??'FuriHalSubGhzPresetOok270Async';
  if(!['FuriHalSubGhzPresetOok270Async','FuriHalSubGhzPresetOok650Async'].includes(preset))throw new Error('Only asynchronous OOK RAW .sub presets are supported.');
  // Flipper SubGHz RAW envelope. Timings must remain signed and unmodified.
  const lines=['Filetype: Flipper SubGhz RAW File','Version: 1',`Frequency: ${frequency}`,
    `Preset: ${preset}`,'Protocol: RAW'];
  if(record.complete===false)lines.push('# Bit Pirate capture: partial');
  for(let i=0;i<record.timings.length;i+=120)lines.push('RAW_Data: '+record.timings.slice(i,i+120).join(' '));
  return lines.join('\n')+'\n';
}
export function readSubFile(text){
  if(typeof text!=='string'||text.length>400000)throw new Error('File too large');
  const lines=text.replace(/^\uFEFF/,'').split(/\r?\n/);
  const header=Object.create(null),raw=[];let partial=false;
  for(const line of lines){
    if(line==='# Bit Pirate capture: partial'||line==='# Workbench capture: partial'){partial=true;continue;}
    if(!line||line.startsWith('#'))continue;
    const index=line.indexOf(':');if(index<0)continue;
    const name=line.slice(0,index).trim(),value=line.slice(index+1).trim();
    if(name==='RAW_Data'){
      for(const token of value.split(/\s+/)){
        if(!/^[+-]?\d+$/.test(token))throw new Error('Invalid RAW timing');
        raw.push(Number(token));if(raw.length>MAX_CAPTURE_TIMINGS)throw new Error('RAW file exceeds analysis limit');
      }
    } else if(['Filetype','Version','Frequency','Preset','Protocol'].includes(name)){
      if(Object.hasOwn(header,name)&&header[name]!==value)throw new Error('Conflicting RAW header: '+name);
      header[name]=value;
    }
  }
  if(header.Version!=='1')throw new Error('Unsupported RAW file version');
  if(!/^\d+$/.test(header.Frequency??''))throw new Error('Invalid RAW frequency');
  const mhz=Number(header.Frequency)/1e6;
  // The CDC adapter transmits asynchronous OOK only. Never silently replay
  // FSK/MSK (or unknown custom presets) as OOK: the waveform would be wrong.
  if(!['FuriHalSubGhzPresetOok270Async','FuriHalSubGhzPresetOok650Async'].includes(header.Preset))
    throw new Error('Only asynchronous OOK RAW .sub presets are supported.');
  if(header.Filetype!=='Flipper SubGhz RAW File'||header.Protocol!=='RAW'||!validFrequency(mhz)||!validRawCapture(raw))throw new Error('Unsupported or invalid Sub-GHz RAW file');
  return {mhz,timings:raw,...(header.Preset!=='FuriHalSubGhzPresetOok270Async'?{preset:header.Preset}:{}),...(partial?{complete:false}:{})};
}
