// Mobile views share the same live console and existing desktop panels.
// The console retains its geometry and session while a panel covers it.
export const MOBILE_WORKSPACE_QUERY='(max-width: 760px), (max-width: 1000px) and (hover: none) and (pointer: coarse)';

// Conservative initial RAM on mobile and touch-only tablets. Do not
// reapply this when the viewport changes: the user owns their selection.
export function initialVmRam(win=window){
 return win.matchMedia(MOBILE_WORKSPACE_QUERY).matches||
   win.matchMedia('(hover: none) and (pointer: coarse)').matches?1024:2048;
}


export function attachMobileWorkspace({doc=document,win=window,onOpen=()=>{},onReturn=()=>{}}={}){
 const $=id=>doc.getElementById(id);
 const runtime=$('lab-runtime'),consolePane=runtime.querySelector('.lab-console-pane');
 const aside=$('lab-side-pane'),header=aside.querySelector('.lab-mobile-panel-header');
 const nav=$('mobile-workspace-nav'),shell=doc.querySelector('.app-shell');
 const buttons={commands:$('mobile-commands'),files:$('mobile-files')};
 const media=win.matchMedia(MOBILE_WORKSPACE_QUERY);
 let view='terminal';

 function render(){
  const mobile=media.matches,showPanel=mobile&&view!=='terminal';
  runtime.classList.toggle('lab-mobile-runtime',mobile);
  shell.classList.toggle('lab-mobile-session',mobile&&!runtime.hidden);
  runtime.dataset.mobileView=mobile?view:'desktop';
  nav.hidden=!mobile;header.hidden=!mobile;
  // Only the active view should receive focus, including virtual keyboards.
  consolePane.inert=showPanel;
  aside.inert=mobile&&!showPanel;
  for(const [name,button] of Object.entries(buttons)){
   button.setAttribute('aria-pressed',String(showPanel&&view===name));
  }
  if(showPanel)$('mobile-panel-title').textContent=view==='files'?'Files':'Commands';
  syncViewport();
 }
 function syncViewport(){
  const viewport=win.visualViewport;
  if(media.matches&&!runtime.hidden&&viewport&&Math.abs(viewport.scale-1)<.01){
   shell.style.setProperty('--lab-visible-height',Math.round(viewport.height)+'px');
  }else shell.style.removeProperty('--lab-visible-height');
 }
 function showTerminal({restoreFocus=false}={}){
  if(view==='terminal')return;
  const previous=view;
  if(aside.contains(doc.activeElement))doc.activeElement.blur();
  view='terminal';render();onReturn();
  if(restoreFocus&&media.matches)buttons[previous].focus({preventScroll:true});
 }
 function toggle(name){
  if(!media.matches||runtime.hidden)return;
  if(view===name){showTerminal({restoreFocus:true});return;}
  if(consolePane.contains(doc.activeElement))doc.activeElement.blur();
  onOpen();
  view=name;
  // Reuse the same panel selection and refresh behavior, not a second UI.
  $('tab-'+name).click();render();
 }
 for(const [name,button] of Object.entries(buttons))button.addEventListener('click',()=>toggle(name));
 $('mobile-terminal-back').addEventListener('click',()=>showTerminal({restoreFocus:true}));
 media.addEventListener('change',()=>{showTerminal();render();});
 win.visualViewport?.addEventListener('resize',syncViewport);
 new MutationObserver(render).observe(runtime,{attributes:true,attributeFilter:['hidden']});
 render();
 return {showTerminal,reset(){view='terminal';render();}};
}
