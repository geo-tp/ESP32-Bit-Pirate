// The header LED describes its current message, not VM readiness alone.
// Keep readiness separately for command insertion and runtime controls.
export function createRuntimeStatus(doc=document){
 const badge=doc.getElementById('runtime-badge'),node=doc.getElementById('status');
 const tones=new Set(['success','busy','warning','error']);
 return (message,tone='success')=>{
   if(node.textContent!==message){node.textContent=message;node.title=message;}
   const next=tones.has(tone)?tone:'busy';
   if(badge.dataset.tone!==next)badge.dataset.tone=next;
 };
}
