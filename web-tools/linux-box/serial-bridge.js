// The serial endpoint may disappear when a microcontroller reboots. Track
// the real port lifecycle, including stream termination and browser events.
export function createSerialBridge({serial,onBytes,onState,onStatus,pollMs=1000}) {
 let current=null, selection=null, session=0;
 function report(state,message,tone=state==='connected'?'success':'warning'){onState?.(state);if(message)onStatus?.(message,tone);}
 function isCurrent(s){return current===s&&!s.closing;}
 function lost(s,message){
   if(isCurrent(s))void end(s,message,true);
 }
 async function end(s,message='USB disconnected',unexpected=false,tone='warning') {
   if(!s)return;
   if(s.cleanup)return s.cleanup;
   s.closing=true;clearInterval(s.poll);
   // Give immediate and truthful UI feedback, even if closing streams takes
   // a little longer. Keep Connect disabled until ownership is released.
   if(current===s)report('closing',message,tone);
   s.cleanup=(async()=>{
     try{await s.opening;}catch{}
     try{await s.reader?.cancel();}catch{}
     try{await s.readTask;}catch{}
     if(unexpected){try{await s.writer?.abort();}catch{}}
     try{await s.writeTail;}catch{}
     try{s.reader?.releaseLock();}catch{}
     try{s.writer?.releaseLock();}catch{}
     try{await s.port.close();}catch{}
     if(current===s){current=null;report('disconnected',message,tone);}
   })();
   return s.cleanup;
 }
 function disconnect(message='USB disconnected',immediate=false) {
   if(immediate){
     session++;selection=null;
     // Cancel queued output promptly on page exit, even if an ordinary
     // disconnect was already waiting for it.
     try{Promise.resolve(current?.writer?.abort()).catch(()=>{});}catch{}
   }
   return current?end(current,message,immediate):Promise.resolve();
 }
 async function connect(baudRate,parity="none",stopBits=1) {
   if(!serial||selection||current)return;
   if(!["none","even","odd"].includes(parity)||![1,2].includes(stopBits)){report("disconnected","Unsupported USB serial framing","error");return;}
   const selectedSession=session,token={};
   selection=token;report('connecting');
   let s;
   try{
     const port=await serial.requestPort();
     if(selectedSession!==session)return;
     s={port,opening:null,reader:null,writer:null,readTask:null,writeTail:Promise.resolve(),closing:false,cleanup:null,poll:null};
     current=s;s.opening=port.open({baudRate,dataBits:8,stopBits,parity});
     await s.opening;
     if(!isCurrent(s))return;
     if(port.connected===false||!port.readable||!port.writable){
       await end(s,'USB disconnected · reconnect the device',true);return;
     }
     s.writer=port.writable.getWriter();
     s.reader=port.readable.getReader();
     report('connected','USB connected · /dev/ttyS1');
     s.poll=setInterval(()=>{
       if(isCurrent(s)&&(port.connected===false||!port.readable||!port.writable))
         lost(s,'USB disconnected · reconnect the device');
     },pollMs);
     // A read loop can complete while the physical device is resetting, even
     // before the browser delivers its disconnect event.
     s.readTask=(async()=>{
       let message='USB disconnected · reconnect the device';
       try{
         while(isCurrent(s)){
           const {value,done}=await s.reader.read();
           if(done)break;
           if(value&&isCurrent(s))onBytes?.(value);
         }
       }catch(e){if(isCurrent(s))message='USB connection lost · reconnect the device';}
       finally{
         // Do not await cleanup from inside its own read promise.
         if(isCurrent(s))queueMicrotask(()=>lost(s,message));
       }
     })();
   }catch(e){
     if(s&&current===s&&!s.closing)await end(s,e.message||'USB connection failed',true,'error');
     else if(!s&&selectedSession===session)report('disconnected',e.message||'USB connection cancelled',e.name==='NotFoundError'||e.name==='AbortError'?'warning':'error');
   }finally{
     if(selection===token)selection=null;
     if(!current&&selectedSession===session)report('disconnected');
   }
 }
 function send(byte) {
   const s=current;
   if(!s||!isCurrent(s)||!s.writer)return;
   // Same byte ordering as the existing UART1 bridge, without retaining a
   // writer from a previous connection after a USB re-enumeration.
   s.writeTail=s.writeTail.then(()=>{
     if(isCurrent(s))return s.writer.write(Uint8Array.of(byte));
   }).catch(()=>{if(isCurrent(s))queueMicrotask(()=>lost(s,'USB write failed · reconnect the device'));});
 }
 serial?.addEventListener?.('disconnect',event=>{
   const s=current;
   if(s&&(event.target===s.port||event.port===s.port))lost(s,'USB disconnected · reconnect the device');
 });
 return {connect,disconnect,send};
}
