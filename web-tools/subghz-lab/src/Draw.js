import {bandBreaks,isBandBreak} from './ScanPlan.js';
const css=(name,fallback)=>getComputedStyle(document.documentElement).getPropertyValue(name).trim()||fallback;
function canvasBounds(canvas){
  const rect=canvas.getBoundingClientRect(),style=getComputedStyle(canvas);
  const border=side=>parseFloat(style.getPropertyValue(`border-${side}-width`))||0;
  return {left:rect.left+border('left'),width:rect.width-border('left')-border('right'),height:rect.height-border('top')-border('bottom')};
}
function prepare(canvas){const {width,height}=canvasBounds(canvas);const dpr=Math.min(devicePixelRatio||1,2);canvas.width=Math.max(1,Math.round(width*dpr));canvas.height=Math.max(1,Math.round(height*dpr));const c=canvas.getContext('2d');c.setTransform(dpr,0,0,dpr,0,0);return {c,w:width,h:height,dpr};}
// One horizontal scale for trace samples, waterfall cell centres and picking.
// Full range keeps the three discontinuous bands side by side in scan order.
function scanAxis(width,count){
  const left=38,right=width-12;
  return {left,right,x:i=>left+i*(right-left)/Math.max(1,count-1),indexAt:x=>{
    if(count<2||right<=left||x<left||x>right)return null;
    const position=(x-left)/(right-left)*(count-1);
    // Keep fractional positions, allowing for round-off at a sample centre.
    return Math.abs(position-Math.round(position))<1e-9?Math.round(position):position;
  }};
}
export function spectrumIndexAt(canvas,count,clientX){
  const {left,width}=canvasBounds(canvas);
  return scanAxis(width,count).indexAt(clientX-left);
}
// Only the tuning frequency is continuous. Power belongs to a measured point.
export function spectrumFrequency(points,index){
  if(!Number.isFinite(index)||index<0||index>points.length-1)return null;
  const i=Math.floor(index),a=points[i],b=points[Math.ceil(index)];
  if(isBandBreak(a,b))return null;
  return Math.round((a.mhz+(b.mhz-a.mhz)*(index-i))*1000)/1000;
}
export function stepSpectrum(points,index,deltaKhz){
  const mhz=spectrumFrequency(points,index);
  if(mhz===null)return null;
  const target=Math.round(mhz*1000)+deltaKhz;
  const next=points.findIndex(p=>Math.round(p.mhz*1000)>=target);
  if(next<0)return points.length-1;
  if(next===0||Math.round(points[next].mhz*1000)===target)return next;
  const a=points[next-1],b=points[next];
  if(isBandBreak(a,b))return deltaKhz>0?next:next-1;
  return next-1+(target-Math.round(a.mhz*1000))/Math.round((b.mhz-a.mhz)*1000);
}
function cursor(c,x,top,bottom){
  c.strokeStyle=css('--highlight','#d8fff2');c.lineWidth=1;c.setLineDash([3,4]);
  c.beginPath();c.moveTo(x,top);c.lineTo(x,bottom);c.stroke();c.setLineDash([]);
}
function axes(c,w,h){c.strokeStyle=css('--grid','#2b3b35');c.lineWidth=1;for(let j=1;j<5;j++){const y=12+(h-28)*j/5;c.beginPath();c.moveTo(38,y);c.lineTo(w-12,y);c.stroke();}}
export function spectrum(canvas,points,hover=null,threshold=-85){
  const {c,w,h}=prepare(canvas);c.clearRect(0,0,w,h);axes(c,w,h);
  if(points.length<2)return;
  const top=18,bottom=h-32,{left,right,x}=scanAxis(w,points.length);
  const y=r=>bottom-(Math.max(-110,Math.min(-25,r))+110)/85*(bottom-top);
  const breaks=bandBreaks(points);
  c.save();c.strokeStyle=css('--threshold','#efb265');c.lineWidth=1;c.setLineDash([5,4]);
  c.beginPath();c.moveTo(left,y(threshold));c.lineTo(right,y(threshold));c.stroke();c.setLineDash([]);
  for(const i of breaks){const x0=x(i-.5);c.strokeStyle=css('--separator','#657d70');c.beginPath();c.moveTo(x0,top);c.lineTo(x0,bottom);c.stroke();}
  c.restore();
  // Do not draw a continuous signal over unsupported RF gaps.
  const starts=[0,...breaks], ends=[...breaks,points.length];
  for(let k=0;k<starts.length;k++){
    const first=starts[k],last=ends[k]-1;
    c.beginPath();
    for(let i=first;i<=last;i++)i===first?c.moveTo(x(i),y(points[i].rssi)):c.lineTo(x(i),y(points[i].rssi));
    c.lineTo(x(last),bottom);c.lineTo(x(first),bottom);c.closePath();
    c.fillStyle=css('--plot-fill','rgba(0,255,204,.1)');c.fill();
    c.beginPath();
    for(let i=first;i<=last;i++)i===first?c.moveTo(x(i),y(points[i].rssi)):c.lineTo(x(i),y(points[i].rssi));
    c.strokeStyle=css('--plot','#00dfb0');c.lineWidth=2;c.stroke();
  }
  c.fillStyle=css('--muted','#9aa0a6');c.font='11px monospace';
  if(breaks.length){const starts=[0,...breaks],ends=[...breaks,points.length];
    for(let k=0;k<starts.length;k++){const middle=(starts[k]+ends[k]-1)/2;const label=`${points[starts[k]].mhz.toFixed(0)}–${points[ends[k]-1].mhz.toFixed(0)} MHz`;c.textAlign='center';c.fillText(label,x(middle),h-9);}c.textAlign='left';
  }else{c.fillText(`${points[0].mhz.toFixed(2)} MHz`,left,h-9);c.fillText(`${points.at(-1).mhz.toFixed(2)} MHz`,Math.max(left,w-113),h-9);}
  const mhz=spectrumFrequency(points,hover);
  if(mhz!==null){
    cursor(c,x(hover),top,bottom);
    const sample=points[Math.round(hover)];
    const lines=mhz===sample.mhz?[`${mhz.toFixed(3)} MHz · ${sample.rssi} dBm`]:
      [`Focus ${mhz.toFixed(3)} MHz`,`${sample.rssi} dBm at ${sample.mhz.toFixed(3)} MHz`];
    const labelWidth=Math.max(...lines.map(line=>c.measureText(line).width))+12;
    const labelX=Math.max(left,Math.min(x(hover)+10,right-labelWidth));
    c.fillStyle=css('--sg-deep','#0f0f0f');c.fillRect(labelX,2,labelWidth,8+15*lines.length);
    lines.forEach((line,i)=>{
      c.fillStyle=i?css('--sg-muted','#9aa0a6'):css('--sg-text','#fff');
      c.fillText(line,labelX+6,18+15*i);
    });
  }
}
export function waterfall(canvas,rows,threshold=-85,hover=null){
  const {c,w,h,dpr}=prepare(canvas);c.clearRect(0,0,w,h);if(!rows.length)return;
  const max=56,cellH=h/max;
  for(let r=0;r<Math.min(max,rows.length);r++){
    const data=rows[rows.length-1-r],{x}=scanAxis(w,data.length);
    // Clip the end cells to the plot and snap shared edges to device pixels.
    const edge=i=>Math.round(x(i)*dpr)/dpr;
    for(let i=0;i<data.length;i++){
      const t=Math.max(0,Math.min(1,(data[i].rssi+105)/75));
      const start=edge(Math.max(0,i-.5)),end=edge(Math.min(data.length-1,i+.5));
      c.fillStyle=data[i].rssi<threshold?`hsl(164 15% ${12+20*t}%)`:`hsl(${165-130*t} 85% ${11+55*t}%)`;c.fillRect(start,h-(r+1)*cellH,end-start,Math.ceil(cellH));
    }
  }
  // Full-range overview has three separate CC1101 bands, not one RF span.
  const newest=rows[rows.length-1];
  if(newest){const {x}=scanAxis(w,newest.length);c.strokeStyle=css('--separator','#657d70');c.lineWidth=1;
    for(const i of bandBreaks(newest)){
      const sep=x(i-.5);c.beginPath();c.moveTo(sep,0);c.lineTo(sep,h);c.stroke();
    }
    if(newest.length>1&&spectrumFrequency(newest,hover)!==null)cursor(c,x(hover),0,h);
  }
}
export function rssiTrace(canvas,values,threshold=-85){const {c,w,h}=prepare(canvas);c.clearRect(0,0,w,h);axes(c,w,h);const min=-115,max=-25;
 const lineY=h-25-(threshold-min)/(max-min)*(h-42);
 c.save();c.strokeStyle=css('--threshold','#efb265');c.setLineDash([5,4]);c.lineWidth=1;
 c.beginPath();c.moveTo(36,lineY);c.lineTo(w-12,lineY);c.stroke();c.restore();
 c.fillStyle=css('--muted','#9aa0a6');c.font='11px monospace';c.fillText(`${threshold} dBm`,40,Math.max(12,lineY-4));
 if(values.length<2)return;c.beginPath();values.forEach((v,i)=>{const x=36+i*(w-48)/Math.max(1,values.length-1),y=h-25-(v-min)/(max-min)*(h-42);i?c.lineTo(x,y):c.moveTo(x,y);});c.strokeStyle=css('--plot','#00dfb0');c.lineWidth=2;c.stroke();}
export function waveform(canvas,timings){const {c,w,h}=prepare(canvas);c.clearRect(0,0,w,h);if(!timings?.length)return;
  const total=timings.reduce((a,t)=>a+Math.abs(t),0),scale=(w-34)/total;let x=16;
  c.strokeStyle=css('--plot','#00dfb0');c.lineWidth=1.6;c.beginPath();for(const t of timings){const high=t>0,yy=high?20:h-18;const xx=x+Math.abs(t)*scale;c.moveTo(x,yy);c.lineTo(xx,yy);if(xx<w-16)c.lineTo(xx,high?h-18:20);x=xx;}c.stroke();}
