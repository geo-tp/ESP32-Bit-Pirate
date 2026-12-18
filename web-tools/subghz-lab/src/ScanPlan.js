// The CC1101 has discontinuous operating bands. Full range scans them
// separately so that the legacy W command never crosses unsupported gaps.
import {BANDS} from './SubGhzCdc.js';
export const DEFAULT_THRESHOLD = -85;
export function scanPlans(selection, detail='quick') {
  if (!['quick','detailed'].includes(detail)) throw new Error('Unknown scan speed');
  const indices=selection==='all'?[0,1,2]:[Number(selection)];
  if(indices.some(i=>!Number.isInteger(i)||i<0||i>=BANDS.length))throw new Error('Invalid frequency band');
  return indices.map(i=>{
    const band=BANDS[i];
    const step=(detail==='quick' ? [1,1,2] : [.5,.5,1])[i];
    return {...band,step};
  });
}
export function activitySummary(points,threshold=DEFAULT_THRESHOLD) {
  if(!Number.isFinite(threshold)||threshold>0||threshold< -127) throw new Error('Invalid threshold');
  let peak=null,count=0;
  for(const point of points){
    if(!peak||point.rssi>peak.rssi)peak=point;
    if(point.rssi>=threshold)count++;
  }
  return {peak,count};
}
export function isBandBreak(a,b){
  return b.mhz-a.mhz>5.01; // Sweeps have a maximum step of 5 MHz.
}
export function bandBreaks(points){
  const breaks=[];
  for(let i=1;i<points.length;i++)if(isBandBreak(points[i-1],points[i]))breaks.push(i);
  return breaks;
}
