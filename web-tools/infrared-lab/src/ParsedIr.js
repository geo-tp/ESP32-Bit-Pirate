// Independent wire-format encoders. Flipper's little-endian fields are not
// MakeHex tuples. Keep the original .ir record for lossless parsed export.
const field=s=>{if(typeof s!=='string'||!/^([\da-f]{2}\s+){3}[\da-f]{2}$/i.test(s.trim()))return null;return s.trim().split(/\s+/).reduce((n,b,i)=>n+parseInt(b,16)*2**(8*i),0);};
const bits=(n,width)=>Array.from({length:width},(_,i)=>Math.floor(n/2**i)%2);
const fits=(n,width)=>Number.isInteger(n)&&n>=0&&n<2**width;
const msb=(n,width)=>bits(n,width).reverse();
// RAW starts with a mark; merge adjacent half-bits and discard idle edges.
function manchester(payload,{unit,markFirst,header=[],wide=-1}){
  const runs=header.map((duration,i)=>({mark:i===0,duration}));
  for(const [i,bit] of payload.entries()){
    const first=Boolean(bit)===markFirst,duration=unit*(i===wide?2:1);
    for(const mark of [first,!first]){
      if(!runs.length&&!mark)continue;
      if(runs.at(-1)?.mark===mark)runs.at(-1).duration+=duration;
      else runs.push({mark,duration});
    }
  }
  if(runs.at(-1)?.mark===false)runs.pop();
  return {durations:runs.map(r=>r.duration),frequency:36000};
}
export function encodeParsedIr(entry,{toggle=0}={}){
  if(entry?.type!=='parsed')return null;
  const a=field(entry.address),c=field(entry.command);if(a===null||c===null)return null;
  let payload,header=[9000,4500],mark=560,zero=560,one=1690;
  switch(entry.protocol){
    case 'NEC':case 'Samsung32':
      if(!fits(a,8)||!fits(c,8))return null;
      payload=[...bits(a,8),...bits(entry.protocol==='NEC'?255-a:a,8),...bits(c,8),...bits(255-c,8)];
      if(entry.protocol==='Samsung32')header=[4500,4500];break;
    case 'NECext':if(!fits(a,16)||!fits(c,16))return null;payload=[...bits(a,16),...bits(c,16)];break;
    case 'NEC42':if(!fits(a,13)||!fits(c,8))return null;payload=[...bits(a,13),...bits(8191-a,13),...bits(c,8),...bits(255-c,8)];break;
    case 'NEC42ext':if(!fits(a,26)||!fits(c,16))return null;payload=[...bits(a,26),...bits(c,16)];break;
    case 'SIRC':case 'SIRC15':case 'SIRC20':{
      const width={SIRC:5,SIRC15:8,SIRC20:13}[entry.protocol];if(!fits(a,width)||!fits(c,7))return null;
      const frame=[2400,600,...[...bits(c,7),...bits(a,width)].flatMap(b=>[b?1200:600,600])];frame.pop();
      const gap=45000-frame.reduce((n,x)=>n+x,0);return {durations:[...frame,gap,...frame,gap,...frame],frequency:40000};}
    case 'RC5':case 'RC5X':{
      if(!fits(a,5)||!fits(c,entry.protocol==='RC5'?6:7))return null;
      // Flipper RC5X denotes a cleared field bit; some databases retain bit 6,
      // others store just the six low command bits. Both mean the extended field.
      return manchester([1,entry.protocol==='RC5'?1:0,toggle?1:0,...msb(a,5),...msb(c%64,6)],{unit:888,markFirst:false});}
    case 'RC6':{
      if(!fits(a,8)||!fits(c,8))return null;
      return manchester([1,0,0,0,toggle?1:0,...msb(a,8),...msb(c,8)],{unit:444,markFirst:true,header:[2666,889],wide:4});}
    case 'Kaseikyo':{
      if(!fits(a,26)||!fits(c,10))return null;
      const vendor=Math.floor(a/256)%65536,lo=vendor%256,hi=vendor>>8;
      const parity=(lo^(lo>>4)^hi^(hi>>4))&15;
      const third=parity|(a&0xf0),fourth=(a&15)|((c&15)<<4),fifth=(Math.floor(a/2**24)<<6)|(c>>4);
      payload=[lo,hi,third,fourth,fifth,third^fourth^fifth].flatMap(b=>bits(b,8));
      header=[3456,1728];mark=432;zero=432;one=1296;break;}
    case 'RCA':
      if(!fits(a,4)||!fits(c,8))return null;
      payload=[...bits(a,4),...bits(c,8),...bits(15-a,4),...bits(255-c,8)];
      header=[4000,4000];mark=500;zero=1000;one=2000;break;
    default:return null;
  }
  return {durations:[...header,...payload.flatMap(b=>[mark,b?one:zero]),mark],frequency:38000};
}
export function irReplayData(entry,options){return entry?.type==='parsed'?encodeParsedIr(entry,options):entry;}
// Same validation for the library preview and instrument; do not silently truncate.
export function irReplayIssue(entry,max=512){
  if(!entry||entry.damaged)return 'Incomplete signal';
  const r=irReplayData(entry);
  if(!r?.durations?.length)return entry.type==='parsed'?`Unsupported or invalid ${entry.protocol||'parsed'} command`:'No RAW timings';
  if(r.durations.length>max)return `Too many timings (${r.durations.length}/${max})`;
  if(!r.durations.every(n=>Number.isInteger(n)&&n>=1&&n<=1000000))return 'Invalid RAW timings';
  if(r.durations.reduce((sum,n)=>sum+n,0)>5000000)return "RAW duration exceeds 5 seconds";
  if(r.frequency!==undefined&&(!Number.isInteger(r.frequency)||r.frequency<20000||r.frequency>100000))return 'Invalid carrier frequency';
  return '';
}
