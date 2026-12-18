import test from 'node:test';
import assert from 'node:assert/strict';
import {spectrum,waterfall,spectrumIndexAt,spectrumFrequency,stepSpectrum} from '../src/Draw.js';
import {scanPlans} from '../src/ScanPlan.js';

globalThis.document={documentElement:{}};
globalThis.getComputedStyle=node=>({getPropertyValue:name=>node.border&&name.startsWith('border-')?'1px':''});

function canvas(width=900,height=240){
  const strokes=[],rects=[],texts=[];
  let path=[],dash=[];
  const ctx={
    setTransform(){},clearRect(){},save(){},restore(){},closePath(){},fill(){},
    beginPath(){path=[];},moveTo(x,y){path.push([x,y]);},lineTo(x,y){path.push([x,y]);},
    setLineDash(value){dash=value;},
    stroke(){strokes.push({path:[...path],dash:[...dash],color:this.strokeStyle});},
    fillRect(x,y,w,h){rects.push({x,y,w,h});},
    fillText(text,x,y){texts.push({text,x,y});},measureText:text=>({width:text.length*6.6})
  };
  return {border:true,strokes,rects,texts,getContext:()=>ctx,getBoundingClientRect:()=>({left:100,width:width+2,height:height+2})};
}
const pointsFor=(band,detail)=>scanPlans(band,detail).flatMap(({start,stop,step})=>
  Array.from({length:Math.floor((stop-start)/step)+1},(_,i)=>({mhz:start+i*step,rssi:start+i*step===433?-40:-95})));
const trace=c=>c.strokes.filter(s=>s.color==='#00dfb0').flatMap(s=>s.path);
const separators=c=>c.strokes.filter(s=>s.color==='#657d70').map(s=>s.path[0][0]);
const cursor=c=>c.strokes.find(s=>s.dash.join(',')==='3,4')?.path[0][0];

for(const band of ['0','1','2','all'])for(const detail of ['quick','detailed']){
  test(`spectrum and waterfall share sample positions: ${band}/${detail}`,()=>{
    const points=pointsFor(band,detail);
    for(const width of [320,900])for(const dpr of [1,2]){
      globalThis.devicePixelRatio=dpr;
      const s=canvas(width),w=canvas(width);
      spectrum(s,points);waterfall(w,[points]);
      const vertices=trace(s);
      assert.equal(vertices.length,points.length);
      assert.equal(w.rects.length,points.length);
      for(let i=1;i<points.length-1;i++){
        const cell=w.rects[i];
        assert.ok(Math.abs(vertices[i][0]-(cell.x+cell.w/2))<=.5/dpr+1e-8,`sample ${i} at ${points[i].mhz} MHz must align`);
      }
      // The first and last cells stop at the frequency axis endpoints.
      assert.equal(w.rects[0].x,vertices[0][0]);
      assert.equal(w.rects.at(-1).x+w.rects.at(-1).w,vertices.at(-1)[0]);
      assert.deepEqual(separators(w),separators(s));
      for(let i=1;i<w.rects.length;i++)assert.equal(w.rects[i-1].x+w.rects[i-1].w,w.rects[i].x);
      // Picking uses CSS coordinates, including the canvas border, at any DPR.
      for(let i=0;i<points.length;i++)assert.equal(spectrumIndexAt(s,points.length,101+vertices[i][0]),i);
    }
  });
}

test('433 MHz pointer labels the measured sample and aligns both cursors',()=>{
  globalThis.devicePixelRatio=2;
  const points=pointsFor('1','detailed'),index=points.findIndex(p=>p.mhz===433);
  const s=canvas(),w=canvas();
  spectrum(s,points,index);waterfall(w,[points,points],-85,index);
  assert.ok(s.texts.some(t=>t.text==='433.000 MHz · -40 dBm'));
  assert.equal(cursor(s),trace(s)[index][0]);
  assert.equal(cursor(w),cursor(s));
  assert.equal(spectrumIndexAt(s,points.length,101+cursor(s)),index);
  assert.equal(w.rects.length,2*points.length);
  assert.equal(w.rects[index].x,w.rects[index+points.length].x);
});

test('a 433.920 MHz target uses the actual pointer position and the nearest measured power',()=>{
  for(const band of ['1','all'])for(const detail of ['quick','detailed']){
    const points=pointsFor(band,detail);
    const sample=points.findIndex(p=>p.mhz===434);
    const step=434-points[sample-1].mhz;
    for(const width of [320,900])for(const dpr of [1,2]){
      globalThis.devicePixelRatio=dpr;
      const s=canvas(width),w=canvas(width);
      const x=38+(sample-.08/step)*(width-50)/(points.length-1);
      const index=spectrumIndexAt(s,points.length,101+x);
      assert.equal(spectrumFrequency(points,index),433.92);
      spectrum(s,points,index);waterfall(w,[points],-85,index);
      assert.deepEqual(s.texts.slice(-2).map(t=>t.text),['Focus 433.920 MHz','-95 dBm at 434.000 MHz']);
      assert.ok(Math.abs(cursor(s)-x)<1e-8);
      assert.equal(cursor(w),cursor(s));
      const label=s.rects.at(-1);
      assert.ok(label.x>=38&&label.x+label.w<=width-12);
    }
  }
});

test('keyboard steps tune to the kHz across samples and skip unsupported RF gaps',()=>{
  const points=pointsFor('all','quick');
  let index=points.findIndex(p=>p.mhz===434);
  for(let i=0;i<8;i++)index=stepSpectrum(points,index,-10);
  assert.equal(spectrumFrequency(points,index),433.92);
  assert.equal(spectrumFrequency(points,stepSpectrum(points,index,1)),433.921);
  assert.equal(spectrumFrequency(points,stepSpectrum(points,index,-1)),433.919);
  const edge=points.findIndex(p=>p.mhz===464);
  assert.equal(stepSpectrum(points,edge,1),edge+1);
  assert.equal(stepSpectrum(points,edge+1,-1),edge);
  assert.equal(stepSpectrum(points,0,-1),0);
  assert.equal(stepSpectrum(points,points.length-1,10),points.length-1);
  // The upper band has a different sweep step.
  const high=points.findIndex(p=>p.mhz===915);
  assert.equal(spectrumFrequency(points,high-.325),914.35);
  assert.equal(spectrumFrequency(points,stepSpectrum(points,high-.002,10)),915.006);
});

test('no target, tooltip or cursor in the margins or between bands',()=>{
  globalThis.devicePixelRatio=1;
  const points=pointsFor('all','detailed');
  const gaps=[348,464].map(mhz=>points.findIndex(p=>p.mhz===mhz)+.5);
  for(const index of [null,-1,points.length,...gaps]){
    const s=canvas(),w=canvas();
    assert.equal(spectrumFrequency(points,index),null);
    spectrum(s,points,index);waterfall(w,[points],-85,index);
    assert.equal(cursor(s),undefined);assert.equal(cursor(w),undefined);
    assert.equal(s.rects.length,0);
  }
});

test('pointer stays within the plot and tooltip stays readable at both edges',()=>{
  globalThis.devicePixelRatio=1;
  const points=pointsFor('1','quick');
  for(const index of [0,points.length-1]){
    const s=canvas(320);spectrum(s,points,index);
    const label=s.rects.at(-1);
    assert.ok(label.x>=trace(s)[0][0]);
    assert.ok(label.x+label.w<=trace(s).at(-1)[0]);
    assert.equal(spectrumIndexAt(s,points.length,100),null);
    assert.equal(spectrumIndexAt(s,points.length,421),null);
    assert.equal(spectrumIndexAt(s,0,200),null);
    assert.equal(spectrumIndexAt(s,1,200),null);
  }
  const s=canvas(),w=canvas();spectrum(s,[]);waterfall(w,[]);
  assert.equal(cursor(s),undefined);assert.equal(cursor(w),undefined);
});
