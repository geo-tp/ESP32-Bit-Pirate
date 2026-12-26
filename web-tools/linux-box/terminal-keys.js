// Browser keyCode is deprecated and can be zero on some keyboard layouts.
// Keep xterm's native handling for normal events; normalize literal ASCII
// controls and provide a small fallback for named keys with no usable code.
const symbols=Object.freeze({'@':0,'[':27,'\\':28,']':29,'^':30,'_':31,'?':127});
const aliases=Object.freeze({' ':0,'2':0,'3':27,'4':28,'5':29,'6':30,'7':31,'8':127,'/':31,'-':31,'Backspace':8});
const isOwn=(obj,key)=>Object.prototype.hasOwnProperty.call(obj,key);
function usable(e){return !e.isComposing&&!e.metaKey&&!e.getModifierState?.('AltGraph');}

export function controlByteForEvent(e){
 if(!usable(e)||!e.ctrlKey||e.altKey)return null;
 const key=String(e.key||'');
 // Shift is required to produce some punctuation on non-US layouts.
 if(isOwn(symbols,key))return symbols[key];
 if(e.shiftKey)return null;
 if(/^[a-z]$/i.test(key))return key.toLowerCase().charCodeAt(0)-96;
 return isOwn(aliases,key)?aliases[key]:null;
}

export function fallbackKeySequence(e,modes={}){
 if(!usable(e)||e.keyCode)return null;
 const key=String(e.key||'');
 const esc='\x1b',mod=1+(e.shiftKey?1:0)+(e.altKey?2:0)+(e.ctrlKey?4:0);
 const arrows={ArrowUp:'A',ArrowDown:'B',ArrowRight:'C',ArrowLeft:'D',Home:'H',End:'F'};
 if(isOwn(arrows,key)){
  const end=arrows[key];
  return mod===1?esc+(modes.applicationCursorKeysMode?'O':'[')+end:esc+'[1;'+mod+end;
 }
 const tilde={Insert:2,Delete:3,PageUp:5,PageDown:6,F5:15,F6:17,F7:18,F8:19,F9:20,F10:21,F11:23,F12:24};
 if(isOwn(tilde,key)){
  // xterm handles Shift+PageUp/PageDown as local scrollback, not guest data.
  if(e.shiftKey&&(key==='PageUp'||key==='PageDown'))return null;
  return esc+'['+tilde[key]+(mod===1?'':';'+mod)+'~';
 }
 if(/^F[1-4]$/.test(key)){
  const end='PQRS'[Number(key[1])-1];
  return mod===1?esc+'O'+end:esc+'[1;'+mod+end;
 }
 if(key==='Tab')return e.shiftKey?esc+'[Z':'\t';
 if(key==='Enter')return (e.altKey?esc:'')+'\r';
 if(key==='Escape')return (e.altKey?esc:'')+esc;
 if(key==='Backspace')return (e.altKey?esc:'')+(e.ctrlKey?'\b':'\x7f');
 return null;
}

const names=['NUL','SOH','STX','ETX','EOT','ENQ','ACK','BEL','BS','HT','LF','VT','FF','CR','SO','SI','DLE','DC1 / XON','DC2','DC3 / XOFF','DC4','NAK','SYN','ETB','CAN','EM','SUB','ESC','FS','GS','RS','US'];
// All C0 ASCII bytes plus DEL, including browser-reserved Ctrl+V/W/T.
export const rawControlKeys=Object.freeze([...names.map((name,byte)=>{
 const character=String.fromCharCode(byte+64);
 return Object.freeze({byte,label:character,name,title:'Ctrl+'+character+' · '+name});
}),Object.freeze({byte:127,label:'?',name:'DEL',title:'Ctrl+? · DEL'})]);
