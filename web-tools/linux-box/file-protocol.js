// Fixed framing for the reconnectable guest file service. A new random
// generation on daemon restart prevents old bytes/replies satisfying new requests.
export const MAGIC=Uint8Array.of(255,76,65,66,70,53,56,0);
export const HEADER=37;
const crcTable=Uint32Array.from({length:256},(_,n)=>{
 for(let i=0;i<8;i++)n=(n>>>1)^((n&1)?0xedb88320:0);
 return n>>>0;
});
export function crc32(bytes){
 let n=0xffffffff;
 for(const b of bytes)n=(n>>>8)^crcTable[(n^b)&255];
 return (n^0xffffffff)>>>0;
}
export function sameBytes(a,b){return !!a&&!!b&&a.length===b.length&&a.every((v,i)=>v===b[i]);}
export function magicAt(bytes,offset=0){return offset+MAGIC.length<=bytes.length&&MAGIC.every((v,i)=>bytes[offset+i]===v);}
export function encodeFrame(token,id,type,payload){
 const result=new Uint8Array(HEADER+payload.length);
 result.set(MAGIC);result.set(token,8);
 const v=new DataView(result.buffer);v.setUint32(24,id,true);v.setUint32(28,payload.length,true);result[32]=type;v.setUint32(33,crc32(payload),true);
 result.set(payload,HEADER);return result;
}
export function frameHeader(bytes,offset=0){
 if(bytes.length-offset<HEADER||!magicAt(bytes,offset))return null;
 const v=new DataView(bytes.buffer,bytes.byteOffset+offset,HEADER);
 return {token:bytes.slice(offset+8,offset+24),id:v.getUint32(24,true),length:v.getUint32(28,true),type:bytes[offset+32],crc:v.getUint32(33,true)};
}
export function findMagic(bytes,start=0){
 for(let i=start;i<=bytes.length-MAGIC.length;i++)if(bytes[i]===255&&magicAt(bytes,i))return i;
 return -1;
}
