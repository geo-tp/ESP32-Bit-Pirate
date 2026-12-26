// Private UART2 in CLI mode only. No user commands or physical serial
// traffic are routed here. The guest accepts only ping and terminal restart.
export class LabTerminalControl {
 constructor(vm,onState=()=>{}){
  this.vm=vm;this.onState=onState;this.ready=false;this.closed=false;
  this.line='';this.pending=null;this.nextId=0;this.probeTimer=null;
  this.listener=byte=>this.receive(byte);
  vm.add_listener('serial2-output-byte',this.listener);
 }
 send(line){
  if(this.closed||!this.vm)throw new Error('Linux session closed');
  for(const char of line+'\n')this.vm.bus.send('serial2-input',char.charCodeAt(0));
 }
 receive(byte){
  if(this.closed)return;
  if(byte!==10){
   if(byte!==13)this.line=(this.line+String.fromCharCode(byte)).slice(-128);
   return;
  }
  const line=this.line;this.line='';
  if(line==='LABCTL1:READY'){
   this.ready=true;this.stopProbe();this.onState();return;
  }
  const match=/^LABCTL1:(OK|ERROR):(\d{1,10})$/.exec(line);
  if(!match||!this.pending||match[2]!==this.pending.id)return;
  const pending=this.pending;this.pending=null;clearTimeout(pending.timer);
  this.onState();
  if(match[1]==='OK')pending.resolve();
  else pending.reject(new Error('Terminal restart failed. Try a full Linux restart.'));
 }
 startProbe(){
  if(this.closed||this.ready||this.probeTimer)return;
  let count=0;
  const ping=()=>{
   if(this.closed||this.ready||count++>=30){this.stopProbe();return;}
   try{this.send('LABCTL1:PING');}catch{}
  };
  this.probeTimer=setInterval(ping,1000);ping();
 }
 stopProbe(){clearInterval(this.probeTimer);this.probeTimer=null;}
 restart(){
  if(!this.ready||this.closed)return Promise.reject(new Error('Terminal recovery is not ready'));
  if(this.pending)return Promise.reject(new Error('A terminal restart is already running'));
  const id=String(++this.nextId);
  return new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>{
    this.pending=null;this.ready=false;this.onState();this.startProbe();
    reject(new Error('Terminal restart timed out. Try a full Linux restart.'));
   },35000);
   this.pending={id,resolve,reject,timer};
   try{this.send('LABCTL1:RESTART:'+id);}catch(e){this.pending=null;clearTimeout(timer);reject(e);}
  });
 }
 dispose(){
  if(this.closed)return;this.closed=true;this.ready=false;this.stopProbe();
  const pending=this.pending;this.pending=null;
  if(pending){clearTimeout(pending.timer);pending.reject(new Error('Linux session closed'));}
  try{this.vm?.remove_listener?.('serial2-output-byte',this.listener);}catch{}
  this.vm=null;this.onState=()=>{};
 }
}
