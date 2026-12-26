import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
// Execute the actual pinned loader's constructor with a mock control ring.
const source=readFileSync(new URL('../vendor/v86-x64/build/libv86.js',import.meta.url),'utf8');
const start=source.indexOf('function Pc('),end=source.indexOf('function Rc(',start);
assert.ok(start>=0&&end>start);
function fixture(events){
 const pending=events.map(([port,event],idx)=>({id:idx,port,event,length_readable:8,get_next_blob(b){const view=new DataView(b.buffer);view.setUint32(0,port,true);view.setUint16(4,event,true);}}));
 const ack=[],sent=[];
 const queue={has_request:()=>pending.length>0,pop_request:()=>pending.shift()};
 let config;
 const context={Qc:function(_,c){config=c;this.queues=[null,null,null,queue];},M:(_,b)=>{const v=new DataView(b.buffer);return [v.getUint32(0,true),v.getUint16(4,true),0];},Uint8Array,DataView,TextEncoder};
 const Pc=runInNewContext(source.slice(start,end)+';Pc',context);
 const device=new Pc({}, {register(){},send(){}});
 device.Ack=(q,chain)=>ack.push(chain.id);
 device.SendEvent=(...args)=>sent.push(['event',...args]);
 device.SendName=(...args)=>sent.push(['name',...args]);
 device.SendWindowSize=(...args)=>sent.push(['size',...args]);
 config.notification.handlers[3](3);
 return {ack,sent,pending};
}
test('VirtIO DEVICE_READY, PORT_READY and PORT_OPEN acknowledge each descriptor once',()=>{
 const {ack,sent,pending}=fixture([[0,0],[1,3],[0,6],[1,6]]);
 assert.deepEqual(ack,[0,1,2,3]);assert.equal(pending.length,0);
 assert.deepEqual(sent,[['event',0,1,0],['event',1,1,0],['event',2,1,0],['event',3,1,0],['event',1,4,1],['name',1,'virtio-1'],['event',1,6,1],['size',0]]);
});
test('an unhandled control event does not strand a following PORT_READY',()=>{
 const {ack,sent,pending}=fixture([[0,99],[1,3],[1,6]]);
 assert.deepEqual(ack,[0,1,2]);assert.equal(pending.length,0);
 assert.deepEqual(sent,[['event',1,4,1],['name',1,'virtio-1'],['event',1,6,1]]);
});

test('Files startup warning is bounded and ignores a late timer after reset or READY',()=>{
 const s=readFileSync(new URL('../workspace-panels.js',import.meta.url),'utf8');
 const a=s.indexOf(' function consoleReady(){'),b=s.indexOf(' function reset(){',a);
 const calls=[],timers=new Map();let id=0;
 const f=runInNewContext(`let client={ready:false},generation=1,filesStartupTimer=null;${s.slice(a,b)};({consoleReady,ready,setReady:v=>client.ready=v,reset:()=>generation++})`,{
  controls(){},refresh(){calls.push('refresh')},empty:title=>calls.push(title),status:message=>calls.push(message),setTimeout:(fn,delay)=>{assert.equal(delay,60000);timers.set(++id,fn);return id;},clearTimeout:key=>timers.delete(key),
 });
 f.consoleReady();assert.deepEqual(calls,['Preparing files']);timers.get(id)();assert.deepEqual(calls,['Preparing files','Files not connected','File service did not respond']);
 f.setReady(true);f.ready();assert.equal(calls.at(-1),'refresh');
 f.setReady(false);f.consoleReady();const late=timers.get(id);f.reset();late();assert.equal(calls.at(-1),'Preparing files');
 f.consoleReady();f.setReady(true);f.ready();assert.equal(timers.has(id),false);
});

test('VirtIO control replies wait for an available receive descriptor and preserve order',()=>{
 let config;
 const requests=[],replies=[],context={
  Qc:function(_,c){config=c;this.queues=[null,null,{
   is_configured:()=>true,has_request:()=>requests.length>0,pop_request(){assert.ok(requests.length,'empty RX ring');return requests.shift();},
  },null];this.reset=()=>{};},
  K:(fields,values,buf)=>{const v=new DataView(buf.buffer);v.setUint32(0,values[0],true);v.setUint16(4,values[1],true);v.setUint16(6,values[2],true);},
  Uint8Array,DataView,TextEncoder
 };
 const Pc=runInNewContext(source.slice(start,end)+';Pc',context);
 const device=new Pc({}, {register(){},send(){}});
 device.Send=(q,descriptor,bytes)=>replies.push([q,descriptor,new DataView(bytes.buffer).getUint16(4,true)]);
 // Guest is slow to post control receive buffers.
 device.SendEvent(1,4,1);device.SendName(1,'virtio-1');device.SendEvent(1,6,1);
 assert.equal(replies.length,0);assert.equal(device.control_pending.length,3);
 requests.push(10,11);config.notification.handlers[2](2);
 assert.deepEqual(replies,[[2,10,4],[2,11,7]]);assert.equal(device.control_pending.length,1);
 requests.push(12);config.notification.handlers[2](2);
 assert.deepEqual(replies,[[2,10,4],[2,11,7],[2,12,6]]);assert.equal(device.control_pending.length,0);
 device.SendEvent(2,4,1);device.reset();assert.equal(device.control_pending.length,0);
});
