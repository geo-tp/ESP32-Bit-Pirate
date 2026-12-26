import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
const read=p=>readFileSync(new URL('../'+p,import.meta.url));
function archive(p){
 const raw=gunzipSync(read(p)),out=new Map();let i=0;
 while(raw.subarray(i,i+6).toString()==='070701'){
  const field=n=>parseInt(raw.subarray(i+6+n*8,i+14+n*8).toString(),16);
  const size=field(6),nameSize=field(11);i+=110;
  const name=raw.subarray(i,i+nameSize-1).toString();i=(i+nameSize+3)&~3;
  if(name==='TRAILER!!!')return out;
  out.set(name,raw.subarray(i,i+size));i=(i+size+3)&~3;
 }
 throw Error('Invalid cpio');
}
test('both transfer modes use one bootlocal; the 9P overlay never shadows PCI recovery',()=>{
 const main=archive('guest/opfs-boot.cpio.gz'),nine=archive('guest/9p-prototype.cpio.gz');
 assert.deepEqual(main.get('opt/bootlocal.sh'),read('guest/opfs/bootlocal.sh'));
 assert.ok(!nine.has('opt/bootlocal.sh'));
 for(const name of ['9pnet.ko','9pnet_virtio.ko','9p.ko','mount.sh'])assert.ok(nine.has('opt/lab-9p/'+name));
 const source=main.get('opt/bootlocal.sh').toString();
 assert.match(source,/lab_9p_experiment/);assert.match(source,/\/opt\/lab-9p\/mount\.sh/);
});
test('PCI rescan is bounded, conditioned on an absent console, and leaves disk and existing devices alone',()=>{
 const source=read('guest/opfs/bootlocal.sh').toString();
 assert.match(source,/while \[ ! -c \/dev\/hvc1 \]; do/);
 assert.match(source,/pci_console=\/sys\/bus\/pci\/devices\/0000:00:0c\.0/);
 assert.match(source,/\[ ! -e "\$pci_console" \].*\n\s*\[ "\$scans" -lt 3 \]/);
 assert.match(source,/printf '1\\n' > \/sys\/bus\/pci\/rescan/);
 assert.doesNotMatch(source.split("\n").filter(line=>!line.trim().startsWith("#")).join("\n"),/\/remove|\/reset|mkfs|lab_uart_files_fallback/);
 assert.match(source,/su tc -c/);
});
test('versioned boot overlay digests match the shipped bytes',()=>{
 const app=read('app.js').toString();
 for(const path of ['guest/opfs-boot.cpio.gz','guest/9p-prototype.cpio.gz']){
  assert.ok(app.includes(path+'?v=65.5'));
  assert.ok(app.includes(createHash('sha256').update(read(path)).digest('hex')));
 }
});
