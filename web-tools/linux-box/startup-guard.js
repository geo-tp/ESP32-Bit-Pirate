// Watch only the startup interval, never a running Linux session.
// Progress extends the idle deadline without scheduling a timer per byte.
export function createStartupGuard(onFailure,{now=Date.now,schedule=setTimeout,cancel=clearTimeout}={}){
 let active=true,timer=null,deadline=0,timeout=0,message='';
 function stop(){active=false;if(timer!==null)cancel(timer);timer=null;}
 function fail(reason){if(!active)return;stop();onFailure(reason);}
 function pulse(){if(active)deadline=now()+timeout;}
 function check(){
  timer=null;if(!active)return;
  const left=deadline-now();
  if(left<=0)fail(message);
  else timer=schedule(check,left);
 }
 function phase(text,idleMs){
  if(!active)return;
  message=text;timeout=idleMs;pulse();
  if(timer!==null)cancel(timer);
  timer=schedule(check,idleMs);
 }
 return {phase,pulse,fail,stop};
}
export function usbAvailability(serial,secure=true){
 if(!secure)return {available:false,detail:'USB requires HTTPS or localhost.'};
 if(typeof serial?.requestPort!=='function')return {available:false,detail:'Web Serial unavailable in this browser. Linux and local files still work.'};
 return {available:true,detail:''};
}
export function startupResourceError(detail={}){
 const name=String(detail?.file_name||'').split(/[?#]/,1)[0].split('/').filter(Boolean).pop();
 return 'Could not load emulator resource'+(name?' ('+name.slice(0,100)+')':'')+'. Check your connection and retry.';
}
