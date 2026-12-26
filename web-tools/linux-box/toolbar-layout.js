// Keep the CLI toolbar on one row whenever its actual contents fit. Drop
// optional RAM first; shorten USB labels only if still necessary.
export function attachToolbarLayout(toolbar){
 if(!toolbar)return;
 const brand=toolbar.querySelector('.toolbar-brand');
 const actions=toolbar.querySelector('.lab-toolbar-actions');
 const graphical=toolbar.querySelector('#runtime-actions');
 if(!brand||!actions)return;
 const modes=['lab-topbar-no-ram','lab-topbar-compact','lab-topbar-tiny','lab-topbar-wrap'];
 let frame=0;
 function fit(){
  frame=0;
  toolbar.classList.remove(...modes);
  if(graphical&&!graphical.hidden){toolbar.classList.remove('lab-topbar-single');return;}
  toolbar.classList.add('lab-topbar-single');
  const css=getComputedStyle(toolbar);
  const space=toolbar.clientWidth-parseFloat(css.paddingLeft)-parseFloat(css.paddingRight);
  const fits=()=>brand.getBoundingClientRect().width+actions.getBoundingClientRect().width+(parseFloat(getComputedStyle(toolbar).columnGap)||0)<=space+0.5;
  for(const mode of modes){
   if(fits())break;
   toolbar.classList.add(mode);
  }
 }
 function schedule(){
  if(!frame)frame=requestAnimationFrame(fit);
 }
 new ResizeObserver(schedule).observe(toolbar);
 // Runtime startup/shutdown, RAM selection and USB state change the set of
 // visible controls. Do not observe class changes made by fit() itself.
 new MutationObserver(schedule).observe(toolbar,{subtree:true,attributes:true,attributeFilter:['hidden'],characterData:true,childList:true});
 document.fonts?.ready?.then(schedule).catch(()=>{});
 fit();
}
