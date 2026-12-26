import test from 'node:test';
import assert from 'node:assert/strict';
import {attachMobileWorkspace,MOBILE_WORKSPACE_QUERY,initialVmRam} from '../mobile-workspace.js';

function setup(mobile=true) {
 const previous=globalThis.MutationObserver;
 const classes=()=>{const set=new Set();return {toggle(n,yes){if(yes)set.add(n);else set.delete(n);},contains:n=>set.has(n)};};
 function element(){
  const listeners=new Map(),attrs=new Map(),properties=new Map();
  return {hidden:false,inert:false,dataset:{},classList:classes(),
   style:{setProperty:(n,v)=>properties.set(n,v),removeProperty:n=>properties.delete(n),getPropertyValue:n=>properties.get(n)},
   addEventListener:(n,fn)=>listeners.set(n,fn),click(){listeners.get('click')?.();},dispatch(n){listeners.get(n)?.();},
   setAttribute:(n,v)=>attrs.set(n,v),getAttribute:n=>attrs.get(n),contains(e){return e===this;},
   focus(){this.focused=true;},blur(){this.blurred=true;}};
 }
 const ids=Object.fromEntries(['lab-runtime','lab-side-pane','mobile-workspace-nav','mobile-commands','mobile-files','mobile-panel-title','mobile-terminal-back','tab-files','tab-commands'].map(id=>[id,element()]));
 const shell=element(),consolePane=element(),header=element();
 ids['lab-runtime'].querySelector=()=>consolePane;ids['lab-side-pane'].querySelector=()=>header;
 const doc={getElementById:id=>ids[id],querySelector:()=>shell,activeElement:null};
 const media={...element(),matches:mobile},viewport={...element(),height:844,scale:1};
 const win={matchMedia:q=>{assert.equal(q,MOBILE_WORKSPACE_QUERY);return media;},visualViewport:viewport};
 let opened=0,returned=0,tab='';
 ids['tab-files'].addEventListener('click',()=>tab='files');
 ids['tab-commands'].addEventListener('click',()=>tab='commands');
 globalThis.MutationObserver=class{observe(){}};
 let ui;
 try{ui=attachMobileWorkspace({doc,win,onOpen:()=>opened++,onReturn:()=>returned++});}
 finally{globalThis.MutationObserver=previous;}
 return {ui,ids,consolePane,header,doc,media,viewport,shell,counts:()=>({opened,returned,tab})};
}
test('mobile defaults to terminal, toggles tools and restores console without switching session',()=>{
 const s=setup(),{ids,consolePane,ui}=s;
 assert.equal(ids['lab-runtime'].dataset.mobileView,'terminal');
 assert.equal(ids['lab-side-pane'].inert,true);
 ids['mobile-commands'].click();assert.equal(ids['lab-runtime'].dataset.mobileView,'commands');
 assert.equal(consolePane.inert,true);assert.equal(ids['lab-side-pane'].inert,false);
 assert.equal(ids['mobile-commands'].getAttribute('aria-pressed'),'true');
 ids['mobile-files'].click();assert.equal(s.counts().tab,'files');assert.equal(ids['mobile-panel-title'].textContent,'Files');
 ids['mobile-terminal-back'].click();assert.equal(consolePane.inert,false);assert.equal(ids['mobile-files'].focused,true);
 ids['mobile-commands'].click();ui.showTerminal();assert.equal(ids['lab-runtime'].dataset.mobileView,'terminal');
 ids['mobile-files'].click();ids['mobile-files'].click();assert.equal(ids['lab-runtime'].dataset.mobileView,'terminal');
 assert.equal(s.counts().returned,3);
});
test('desktop restores both panes; mobile rotation and keyboard viewport are handled',()=>{
 const s=setup(),{ids,media,consolePane,shell,viewport}=s;
 assert.equal(shell.style.getPropertyValue('--lab-visible-height'),'844px');
 ids['mobile-files'].click();
 viewport.height=500;viewport.dispatch('resize');assert.equal(shell.style.getPropertyValue('--lab-visible-height'),'500px');
 media.matches=false;media.dispatch('change');assert.equal(ids['mobile-workspace-nav'].hidden,true);
 assert.equal(consolePane.inert,false);assert.equal(ids['lab-side-pane'].inert,false);
 assert.equal(shell.style.getPropertyValue('--lab-visible-height'),undefined);
 media.matches=true;media.dispatch('change');assert.equal(ids['lab-runtime'].dataset.mobileView,'terminal');
 viewport.scale=2;viewport.dispatch('resize');assert.equal(shell.style.getPropertyValue('--lab-visible-height'),undefined);
});

test('initial VM RAM is 1 GiB for mobile views and touch-only tablets, 2 GiB on desktop',()=>{
 const win=(mobile,coarse)=>({matchMedia(query){return {matches:query===MOBILE_WORKSPACE_QUERY?mobile:coarse};}});
 assert.equal(initialVmRam(win(true,true)),1024);
 assert.equal(initialVmRam(win(true,false)),1024);
 assert.equal(initialVmRam(win(false,true)),1024);
 assert.equal(initialVmRam(win(false,false)),2048);
});
