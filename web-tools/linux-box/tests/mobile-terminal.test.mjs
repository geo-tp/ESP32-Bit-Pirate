import test from 'node:test';
import assert from 'node:assert/strict';
import {attachMobileTerminal,terminalText,attachTerminalHold} from '../mobile-terminal.js';
function fixture(){
 const elements=new Map(),sent=[],copied=[];
 let selectionText='',allowed=true;
 function get(id){
  if(!elements.has(id)){
   const handlers={};
   const e={style:{},value:'',textContent:'',hidden:true,scrollHeight:40,disabled:false,
    addEventListener(type,fn){handlers[type]=fn;},setAttribute(){},focus(){},blur(){},setSelectionRange(){},
    contains(n){return n===this;},
    async fire(type,e={}){return handlers[type]?.({preventDefault(){},...e});},
    requestSubmit(){return this.fire('submit');}
   };elements.set(id,e);
  }
  return elements.get(id);
 }
 const term={getSelection:()=>'',buffer:{active:{length:2,getLine(i){return [{translateToString:()=> 'first ',isWrapped:false},{translateToString:()=> 'line',isWrapped:true}][i];}}}};
 const doc={getElementById:get,addEventListener(){},getSelection(){return{rangeCount:1,anchorNode:get('mobile-terminal-output'),focusNode:get('mobile-terminal-output'),toString:()=>selectionText};}};
 const ui=attachMobileTerminal({doc,term,isMobile:()=>true,canSend:()=>allowed,send:t=>sent.push(t),clipboard:{writeText:async t=>copied.push(t)}});
 return {get,ui,term,sent,copied,select:t=>{selectionText=t;},disable:()=>{allowed=false;}};
}
test('native draft can be edited before sending and command ref remains unsent',async()=>{
 const {get,ui,sent}=fixture();ui.ready(true);ui.insert('echo wrong');
 const input=get('mobile-terminal-input');input.value='echo right';await input.fire('input');
 assert.deepEqual(sent,[]);await get('mobile-terminal-form').fire('submit');
 assert.deepEqual(sent,['echo right']);assert.equal(input.value,'');
 ui.insert('pwd');await input.fire('keydown',{key:'Enter',isComposing:true});assert.equal(sent.length,1);
 await input.fire('keydown',{key:'Enter'});assert.deepEqual(sent,['echo right','pwd']);
});
test('selectable output joins wrapped rows and copies only a selected range',async()=>{
 const {get,ui,term,copied,select}=fixture();ui.ready(true);
 assert.equal(terminalText(term),'first line');
 await get('terminal').fire('pointerdown',{button:0,pointerId:1,clientX:10,clientY:10});await new Promise(r=>setTimeout(r,470));
 assert.equal(get('mobile-terminal-selection').hidden,false);select('first');
 await get('mobile-terminal-copy').fire('pointerdown');select('');
 await get('mobile-terminal-copy').fire('click');assert.deepEqual(copied,['first']);
 ui.reset();assert.equal(get('mobile-terminal-selection').hidden,true);assert.equal(get('mobile-terminal-output').textContent,'');
});
test('unavailable terminal never sends a stale draft',async()=>{
 const {get,ui,sent,disable}=fixture();ui.insert('old');disable();
 await get('mobile-terminal-form').fire('submit');assert.deepEqual(sent,[]);
 ui.reset();assert.equal(get('mobile-terminal-input').value,'');
});

test('hold ignores taps, motion and cancel; stationary press switches once',()=>{
 const handlers={},global={},tasks=new Map();let seq=0,opened=0;
 const target={addEventListener(t,f){handlers[t]=f;}},doc={addEventListener(t,f){global[t]=f;}};
 attachTerminalHold(target,doc,()=>true,()=>opened++,{schedule:f=>{tasks.set(++seq,f);return seq;},cancel:i=>tasks.delete(i)});
 const e={button:0,pointerId:1,clientX:5,clientY:5};
 handlers.pointerdown(e);global.pointerup(e);assert.equal(tasks.size,0);
 handlers.pointerdown(e);global.pointermove({...e,clientY:25});assert.equal(tasks.size,0);
 handlers.pointerdown(e);global.pointercancel(e);assert.equal(tasks.size,0);
 handlers.pointerdown(e);[...tasks.values()][0]();assert.equal(opened,1);
});

test('tapping or focusing the command draft dismisses selection without changing the draft',async()=>{
 const {get,ui}=fixture();ui.ready(true);ui.insert('echo draft');
 const input=get('mobile-terminal-input');
 for(const event of ['pointerdown','focus']){
  await get('terminal').fire('pointerdown',{button:0,pointerId:1,clientX:10,clientY:10});
  await new Promise(r=>setTimeout(r,470));
  assert.equal(get('mobile-terminal-selection').hidden,false);
  await input.fire(event);
  assert.equal(get('mobile-terminal-selection').hidden,true);
  assert.equal(input.value,'echo draft');
 }
});
