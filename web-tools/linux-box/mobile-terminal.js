export function terminalText(term){
 const selected=term.getSelection?.();if(selected)return selected;
 const buffer=term.buffer.active,lines=[];
 for(let i=0;i<buffer.length;i++){
  const line=buffer.getLine(i);if(!line)continue;
  const text=line.translateToString(!buffer.getLine(i+1)?.isWrapped);
  if(line.isWrapped&&lines.length)lines[lines.length-1]+=text;else lines.push(text);
 }
 while(lines.length&&lines.at(-1)==='')lines.pop();
 return lines.join('\n');
}

// Preserve scrolling and ordinary taps; only a stationary press opens selection.
export function attachTerminalHold(target,doc,enabled,open,{delay=450,threshold=10,schedule=setTimeout,cancel=clearTimeout}={}){
 let press=null,timer=null,suppress=false;
 function reset(){if(timer!==null)cancel(timer);timer=null;press=null;}
 target.addEventListener('pointerdown',e=>{
  if(press){reset();return;}
  if(!enabled()||e.isPrimary===false||e.button!==0)return;
  suppress=false;press={id:e.pointerId,x:e.clientX,y:e.clientY};
  timer=schedule(()=>{timer=null;if(!press||!enabled())return;reset();suppress=true;open();},delay);
 },true);
 doc.addEventListener('pointermove',e=>{
  if(press&&e.pointerId===press.id&&Math.hypot(e.clientX-press.x,e.clientY-press.y)>threshold)reset();
 },true);
 for(const type of ['pointerup','pointercancel'])doc.addEventListener(type,e=>{if(press&&e.pointerId===press.id)reset();},true);
 target.addEventListener('contextmenu',e=>{if(suppress)e.preventDefault();},true);
 // Some touch browsers synthesize a click after a long hold. Do not send it
 // to xterm or dismiss the selection that the hold just opened.
 target.parentElement?.addEventListener('click',e=>{if(suppress&&target.contains(e.target)){e.preventDefault();e.stopImmediatePropagation();suppress=false;}},true);
 return reset;
}

export function attachMobileTerminal({doc=document,term,canSend,send,clipboard=globalThis.navigator?.clipboard,isMobile=()=>doc.getElementById('lab-runtime')?.classList.contains('lab-mobile-runtime')}){
 const $=id=>doc.getElementById(id);
 const form=$('mobile-terminal-form'),input=$('mobile-terminal-input'),sendButton=$('mobile-terminal-send');
 const selection=$('mobile-terminal-selection'),output=$('mobile-terminal-output');
 const copyButton=$('mobile-terminal-copy'),closeButton=$('mobile-terminal-selection-close'),feedback=$('mobile-terminal-copy-status');
 let captured='',generation=0;
 function resize(){input.style.height='auto';input.style.height=Math.min(96,Math.max(38,input.scrollHeight))+'px';}
 function ready(value){input.disabled=!value;sendButton.disabled=!value;if(!value)cancelHold();}
 function closeSelection(){
  generation++;cancelHold();selection.hidden=true;
  output.textContent='';feedback.textContent='';captured='';
 }
 function reset(){closeSelection();input.value='';resize();ready(false);}
 function nativeSelected(){
  const s=doc.getSelection?.();
  return s&&s.rangeCount>0&&output.contains(s.anchorNode)&&output.contains(s.focusNode)?s.toString():'';
 }
 function openSelection(){
  if(!canSend()||!isMobile()||!selection.hidden)return;
  input.blur();term.blur?.();output.textContent=terminalText(term);feedback.textContent='';
  captured='';selection.hidden=false;
  output.scrollTop=output.scrollHeight;
 }
 const cancelHold=attachTerminalHold($('terminal'),doc,()=>canSend()&&isMobile()&&selection.hidden,openSelection);
 closeButton.addEventListener('click',closeSelection);
 copyButton.addEventListener('pointerdown',()=>{captured=nativeSelected();});
 copyButton.addEventListener('mousedown',e=>e.preventDefault());
 copyButton.addEventListener('click',async()=>{
  const text=nativeSelected()||captured||output.textContent,token=generation;captured='';
  if(!text)return;
  try{if(!clipboard?.writeText)throw Error('Clipboard unavailable');await clipboard.writeText(text);
   if(token===generation)feedback.textContent='Copied';
  }catch{if(token===generation)feedback.textContent='Touch and hold the text, then choose Copy.';}
 });
 form.addEventListener('submit',e=>{
  e.preventDefault();if(!canSend())return;
  closeSelection();const text=input.value;input.value='';resize();
  send(text);input.focus({preventScroll:true});
 });
 // Touch and keyboard focus both return to live output without swallowing
 // the input's default action or closing the mobile keyboard.
 function returnToLive(){if(!selection.hidden)closeSelection();else cancelHold();}
 input.addEventListener('pointerdown',returnToLive);
 input.addEventListener('focus',returnToLive);
 input.addEventListener('keydown',e=>{
  if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&e.keyCode!==229){e.preventDefault();form.requestSubmit();}
 });
 input.addEventListener('input',resize);
 return {
  ready,reset,closeSelection,
  insert(text){closeSelection();input.value=text;resize();input.focus({preventScroll:true});input.setSelectionRange(text.length,text.length);}
 };
}
