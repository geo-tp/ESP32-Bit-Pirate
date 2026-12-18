import test from 'node:test';
import assert from 'node:assert/strict';
import {SubGhzCdc} from '../src/SubGhzCdc.js';

// Exercise the real UI handlers with a simulated adapter and track DOM writes.
const until=async predicate=>{for(let i=0;i<200;i++){if(predicate())return;await new Promise(r=>setTimeout(r,5));}throw new Error('timeout');};
function mockUi(){
 const nodes=new Map();
 function node(id){
   if(!nodes.has(id)){
     let text='';const writes=[];
     nodes.set(id,{writes,dataset:{},style:{},children:[],classList:{toggle(){},remove(){}},
       addEventListener(type,listener){this['on'+type]=listener;},setAttribute(){},focus(){this.onfocus?.();},
       get textContent(){return text;},set textContent(v){text=v;writes.push(v);}});
   }
   return nodes.get(id);
 }
 node('bandSelect').value='all';node('scanDetail').value='quick';
 node('liveCaptures').firstElementChild={classList:{contains:name=>name==='empty'}};
 node('wideTab').dataset.tab='wide';
 globalThis.document={getElementById:node,querySelectorAll:selector=>selector==='[data-tab]'?[node('wideTab')]:[],querySelector:()=>node('app'),documentElement:node('root')};
 Object.defineProperty(globalThis,'navigator',{value:{serial:{}},configurable:true});
 globalThis.ResizeObserver=class{observe(){}};
 globalThis.requestAnimationFrame=()=>{};
 return node;
}

test('live sweep status stays stable across bands and completed sweeps', async t=>{
 const node=mockUi();
 let sweeps=0;
 let fail=false;
 t.mock.method(SubGhzCdc.prototype,'connect',async function(){this.sweepSupported=true;return {sweepSupported:true};});
 t.mock.method(SubGhzCdc.prototype,'stopRaw',async()=>{});
 t.mock.method(SubGhzCdc.prototype,'disconnect',async()=>{});
 t.mock.method(SubGhzCdc.prototype,'sweep',async plan=>{if(fail)throw new Error('test failure');sweeps++;return [{mhz:plan.start,rssi:-60},{mhz:plan.stop,rssi:-90}];});
 await import('../src/App.js');
 node('connectButton').onclick();
 await until(()=>sweeps>=9);
 assert.equal(node('wideStatus').textContent,'Sweeping…');
 assert.equal(node('wideLive').textContent,'SCANNING');
 assert.equal(node('spectrumPointCount').textContent,'6 points');
 assert.equal(node('wideStatus').writes.filter(x=>x==='Sweeping…').length,1);
 assert.ok(!node('wideStatus').writes.some(x=>x.includes('Last scan')||x.includes('Scanning band')));
 node('scanStop').onclick();
 assert.equal(node('wideLive').textContent,'IDLE');
 assert.equal(node('wideStatus').textContent,'Click spectrum to focus');
 await until(()=>!node('scanOnce').disabled);
 node('scanOnce').onclick();
 assert.equal(node('wideStatus').textContent,'Sweeping…');
 await until(()=>!node('scanOnce').disabled);
 assert.equal(node('wideStatus').textContent,'Click spectrum to focus');
 // A failed sweep must not leave the live indicator active.
 fail=true;node('scanButton').onclick();
 await until(()=>!node('scanOnce').disabled);
 assert.equal(node('wideLive').textContent,'IDLE');
 assert.match(node('feedback').textContent,/Scan stopped/);
 node('disconnectButton').onclick();
 await until(()=>node('wideStatus').textContent==='Connect a CC1101 adapter to start.');
 assert.equal(node('wideLive').textContent,'IDLE');
});

test('spectrum click and keyboard selection pass the displayed kHz target to Focus and the radio',async t=>{
 const node=mockUi(),plot=node('spectrum'),commands=[];
 node('bandSelect').value='1';
 globalThis.getComputedStyle=()=>({getPropertyValue:()=> '1px'});
 // The 500 px plotting area begins at clientX 139.
 plot.getBoundingClientRect=()=>({left:100,width:552,height:202});
 t.mock.method(SubGhzCdc.prototype,'connect',async function(){this.sweepSupported=true;return {sweepSupported:true};});
 t.mock.method(SubGhzCdc.prototype,'sweep',async()=>[{mhz:433,rssi:-88},{mhz:434,rssi:-55}]);
 t.mock.method(SubGhzCdc.prototype,'command',async value=>{commands.push(value);return value==='R'?-77:true;});
 await import('../src/App.js?focus');
 node('connectButton').onclick();
 await until(()=>node('spectrumPointCount').textContent==='2 points');
 plot.onclick({clientX:120});
 assert.equal(node('wideView').hidden,false);
 plot.onpointermove({clientX:599.5});
 plot.onpointerup({clientX:599.5});
 plot.onclick({clientX:599});
 await until(()=>node('focusLive').textContent==='LISTENING');
 assert.equal(node('focusFrequency').value,'433.921');
 assert.ok(commands.includes('F433.921'));
 // Tab into the plot from Wideband. The strongest measured point is 434 MHz.
 node('wideTab').onclick();
 plot.focus();
 for(let i=0;i<8;i++)plot.onkeydown({key:'ArrowLeft',shiftKey:true,preventDefault(){}});
 plot.onkeydown({key:'Enter'});
 await until(()=>node('focusLive').textContent==='LISTENING');
 assert.equal(node('focusFrequency').value,'433.920');
 assert.deepEqual(commands.filter(x=>x.startsWith('F')),['F433.921','F433.920']);
 node('disconnectButton').onclick();
});

test('330 MHz captures keep counting past 120 and distinguish adapter bursts from full frames',async t=>{
 const node=mockUi(),commands=[];
 node('focusFrequency').value='330';
 node('captureMode').value='ook';
 let radio;
 t.mock.method(SubGhzCdc.prototype,'connect',async function(){
   radio=this;
   this.raw2Supported=this.rawRecoverySupported=this.ookBurstSupported=true;
   return {sweepSupported:false};
 });
 t.mock.method(SubGhzCdc.prototype,'command',async cmd=>{commands.push(cmd);return cmd==='R'?-60:true;});
 await import('../src/App.js?raw-captures');
 node('connectButton').onclick();
 const listening=()=>node('focusLive').textContent==='LISTENING';
 await until(listening);
 assert.ok(commands.includes('F330.000'));
 assert.ok(commands.includes('X23'));
 const burst=[...Array.from({length:50},(_,i)=>i%2?'+350':'-700'),'-10500'];
 for(let i=1;i<=125;i++){
   radio.handleLine(`RAW2:${i}:0:E:${burst.join(',')}`);
   assert.ok(node('feedback').textContent.startsWith(`RAW ${i} · Adapter OOK burst · Frame #${i} · 51 timings received`));
 }
 node('clearCaptures').onclick();
 node('captureMode').value='raw';node('captureMode').onchange();
 await until(listening);
 assert.ok(commands.includes('X22'));
 const raw=[...burst,'+35',...burst,'+35',...burst];
 function receiveFrame(id){
   radio.handleLine(`RAW2:${id}:0:M:${raw.slice(0,128).join(',')}`);
   radio.handleLine(`RAW2:${id}:1:E:${raw.slice(128).join(',')}`);
 }
 receiveFrame(126);
 assert.match(node('feedback').textContent,/^RAW 126 · Full RAW · Frame #126 · 155 timings received in 2 parts/);
 node('clearCaptures').onclick();
 // Without adapter-side segmentation, Clean OOK runs in the browser.
 radio.ookBurstSupported=false;
 node('captureMode').value='ook';node('captureMode').onchange();
 await until(listening);
 receiveFrame(127);
 assert.match(node('feedback').textContent,/Browser OOK · Frame #127 · 155 timings received in 2 parts · 3 bursts saved/);
 node('clearCaptures').onclick();
 node('disconnectButton').onclick();
});

test('switching to Full RAW while Clean OOK starts waits for the correct receiver mode',async t=>{
 const node=mockUi(),commands=[];
 node('focusFrequency').value='330';
 node('captureMode').value='ook';
 let release,radio;
 t.mock.method(SubGhzCdc.prototype,'connect',async function(){
   radio=this;
   this.raw2Supported=this.rawRecoverySupported=this.ookBurstSupported=true;
   return {sweepSupported:false};
 });
 t.mock.method(SubGhzCdc.prototype,'command',async cmd=>{
   commands.push(cmd);
   if(cmd==='X23')await new Promise(resolve=>{release=resolve;});
   return cmd==='R'?-60:true;
 });
 await import('../src/App.js?raw-mode');
 node('connectButton').onclick();
 await until(()=>release);
 node('captureMode').value='raw';node('captureMode').onchange();
 release();
 await until(()=>node('focusLive').textContent==='LISTENING');
 assert.deepEqual(commands.filter(cmd=>cmd.startsWith('X')),['X00','X23','X00','X22']);
 assert.equal(radio.ookBurstActive,false);
 assert.match(node('focusStatus').textContent,/Full RAW/);
 node('disconnectButton').onclick();
});
