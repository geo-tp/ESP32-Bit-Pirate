import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createBootProgress} from '../boot-progress.js';
import {createSerialBridge} from '../serial-bridge.js';
import {createRuntimeStatus} from '../runtime-status.js';

// Feed the real boot controller the same serial bytes and file-service
// events as the VM, with a deterministic clock and minimal DOM.
function fixture(t,graphical=false){
 t.mock.timers.enable({apis:['setTimeout','setInterval','Date']});
 const elements=new Map();let ready=0;
 function $(id){
  if(!elements.has(id)){
   const classes=new Set();
   elements.set(id,{hidden:true,dataset:{},classList:{add:c=>classes.add(c),remove:c=>classes.delete(c),contains:c=>classes.has(c)},removeAttribute(){}});
  }
  return elements.get(id);
 }
 const doc={getElementById:$},status=createRuntimeStatus(doc);
 const boot=createBootProgress(doc,{onConsoleReady(){ready++;},onStatus:status});
 t.after(()=>boot.reset());
 boot.begin('Tiny Core x64','CLI',{graphical});
 return {boot,$,status,send:s=>{for(const c of s)boot.serialByte(c.charCodeAt(0));},ready:()=>ready,
  ext:$('boot-extensions-notice'),share:$('boot-share-notice'),tick:ms=>t.mock.timers.tick(ms)};
}
test('welcome appears as soon as the shell is ready and never waits for Files',t=>{
 const f=fixture(t);
 f.send('Loading extensions...');assert.equal(f.ext.hidden,false);assert.equal(f.share.hidden,true);
 f.send(' Done.\r\nlogin[902]: root login on tty1\r\n');assert.equal(f.share.hidden,true);
 f.send('tc@box:\x1b[32m~/share\x1b[0m$ ');
 assert.equal(f.ready(),1);assert.equal(f.ext.hidden,true);assert.equal(f.share.hidden,false);
 assert.equal(f.boot.isActive(),true);
 f.tick(14999);assert.equal(f.share.hidden,false);assert.equal(f.share.classList.contains('is-closing'),false);
 f.tick(1);assert.equal(f.share.classList.contains('is-closing'),true);f.tick(200);assert.equal(f.share.hidden,true);
 f.tick(8000);f.boot.filesReady();assert.equal(f.share.hidden,true);assert.equal(f.boot.isActive(),false);
 f.send('\r\ntc@box:~/share$ ');f.boot.filesReady();assert.equal(f.share.hidden,true);
});
test('Files ready during the notice does not interrupt or extend its original timer',t=>{
 const f=fixture(t);f.send('\r\ntc@box:~/share$ ');assert.equal(f.share.hidden,false);
 f.tick(7000);f.boot.filesReady();assert.equal(f.share.hidden,false);
 f.tick(8000);assert.equal(f.share.classList.contains('is-closing'),true);f.tick(200);assert.equal(f.share.hidden,true);
});
test('Files ready before prompt, explicit dismiss, and repeated prompts do not replay',t=>{
 const f=fixture(t);f.boot.filesReady();assert.equal(f.share.hidden,true);
 f.send('\r\ntc@box:/home/tc/share$ ');assert.equal(f.share.hidden,false);
 f.$('boot-share-close').onclick();assert.equal(f.share.classList.contains('is-closing'),true);
 f.tick(200);assert.equal(f.share.hidden,true);
 f.send('\r\ntc@box:~/share$ ');f.boot.filesReady();assert.equal(f.share.hidden,true);
});
test('fresh boot clears the previous dismissal timer, and reset hides the notice',t=>{
 const f=fixture(t);f.send('\r\ntc@box:~/share$ ');f.boot.filesReady();
 f.tick(10000);f.boot.reset();assert.equal(f.share.hidden,true);
 f.boot.begin('Tiny Core x64','CLI');f.send('\r\ntc@box:~/share$ ');f.boot.filesReady();assert.equal(f.share.hidden,false);
 f.tick(5200);assert.equal(f.share.hidden,false);assert.equal(f.share.classList.contains('is-closing'),false);
 f.boot.reset();assert.equal(f.share.hidden,true);f.tick(15000);assert.equal(f.share.hidden,true);
});
test('graphical mode has no CLI welcome; different CLI prompt paths do not suppress it',t=>{
 const f=fixture(t,true);f.send('\r\ntc@box:~/share$ ');f.boot.filesReady();f.boot.desktopReady();assert.equal(f.share.hidden,true);
 f.boot.reset();f.boot.begin('Tiny Core x64','CLI');f.send('\r\ntc@box:~$ ');assert.equal(f.share.hidden,false);f.boot.filesReady();assert.equal(f.share.hidden,false);
});
test('notice is initially hidden, shares existing theme and animation, and includes a dismiss button',()=>{
 const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
 const notice=html.match(/<aside id="boot-share-notice"[^>]+>[\s\S]*?<\/aside>/)?.[0];
 assert.match(notice,/class="lab-extensions-notice"[^>]*hidden/);
 assert.match(notice,/class="lab-extensions-text" role="status"/);
 assert.match(notice,/Bit Pirate Linux Box/);
 assert.match(notice,/class="lab-extensions-icon lab-brand-mark"[^>]*><img src="assets\/bit-pirate-mark\.webp"/);
 assert.match(notice,/Linux is ready\. Type a command or browse Commands/);
 assert.match(notice,/You're in the shared folder ~\/share/);
 assert.match(notice,/Import and export files via the Files tab/);
 assert.match(notice,/id="boot-share-close"/);
});


test('USB notices follow established connections, never initial or cancelled selection',t=>{
 const f=fixture(t),notice=f.$('usb-notice');
 f.boot.usbState('disconnected');f.boot.usbState('connecting');f.boot.usbState('disconnected');
 assert.equal(notice.hidden,true);
 f.boot.usbState('connected');assert.equal(notice.hidden,false);assert.equal(notice.dataset.state,'connected');
 assert.equal(f.$('usb-notice-title').textContent,'USB connected');assert.match(f.$('usb-notice-text').textContent,/\/dev\/ttyS1/);
 f.tick(4000);f.boot.usbState('connected');f.tick(999);assert.equal(notice.classList.contains('is-closing'),false);f.tick(1);assert.equal(notice.classList.contains('is-closing'),true);f.tick(200);assert.equal(notice.hidden,true);
 f.boot.usbState('closing');assert.equal(notice.hidden,false);assert.equal(notice.dataset.state,'disconnected');
 assert.equal(f.$('usb-notice-title').textContent,'USB disconnected');assert.equal(f.$('usb-notice-text').textContent,'USB link to /dev/ttyS1 closed.');
 f.tick(4000);f.boot.usbState('disconnected');f.tick(999);assert.equal(notice.classList.contains('is-closing'),false);f.tick(1);assert.equal(notice.classList.contains('is-closing'),true);f.tick(200);assert.equal(notice.hidden,true);
});
test('USB feedback stacks with the welcome and clears on session reset',t=>{
 const f=fixture(t),notice=f.$('usb-notice');
 f.send('\r\ntc@box:~/share$ ');f.boot.filesReady();assert.equal(f.share.hidden,false);
 f.boot.usbState('connected');assert.equal(notice.hidden,false);assert.equal(f.share.hidden,false);
 f.$('usb-notice-close').onclick();f.tick(200);assert.equal(notice.hidden,true);assert.equal(f.share.hidden,false);
 f.boot.usbState('closing');assert.equal(notice.hidden,false);f.boot.usbState('disconnected');
 f.boot.reset();assert.equal(notice.hidden,true);f.boot.usbState('disconnected');assert.equal(notice.hidden,true);
 f.boot.begin('Tiny Core x64','CLI');f.boot.usbState('connected');assert.equal(notice.hidden,false);
 f.tick(4999);assert.equal(notice.classList.contains('is-closing'),false);f.tick(1);assert.equal(notice.classList.contains('is-closing'),true);
});
test('real serial bridge lifecycle drives USB notices for connect, manual detach and device removal',async t=>{
 const f=fixture(t),notice=f.$('usb-notice'),serial=new EventTarget();
 const port={connected:true,async open(){this.connected=true;this.readable=new ReadableStream();this.writable=new WritableStream();},async close(){this.readable=null;this.writable=null;}};
 serial.requestPort=async()=>port;
 const bridge=createSerialBridge({serial,onState:f.boot.usbState,onStatus:f.status});
 t.after(()=>bridge.disconnect('USB disconnected',true));
 await bridge.connect(115200);assert.equal(notice.dataset.state,'connected');assert.equal(f.$('runtime-badge').dataset.tone,'success');
 await bridge.disconnect();assert.equal(notice.dataset.state,'disconnected');assert.equal(f.$('runtime-badge').dataset.tone,'warning');
 await bridge.connect(115200);assert.equal(notice.dataset.state,'connected');
 port.connected=false;serial.dispatchEvent(Object.assign(new Event('disconnect'),{port}));
 assert.equal(notice.dataset.state,'disconnected');assert.equal(f.$('runtime-badge').dataset.tone,'warning');await bridge.disconnect();
});
test('USB notice shares the startup layout and has a yellow variant in both themes',()=>{
 const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
 const dark=readFileSync(new URL('../style.css',import.meta.url),'utf8');
 const light=readFileSync(new URL('../theme-light.css',import.meta.url),'utf8');
 const app=readFileSync(new URL('../app.js',import.meta.url),'utf8');
 assert.match(html,/<div class="lab-notice-stack">\s*<aside id="usb-notice" class="lab-extensions-notice lab-usb-notice"[^>]*hidden/);
 assert.match(dark,/\.lab-notice-stack>\.lab-extensions-notice \{position:relative;inset:auto;width:100%/);
 assert.match(dark,/\.lab-usb-notice\[data-state="disconnected"\] \{background:#30291b/);
 assert.match(light,/html\[data-theme="light"\] \.lab-usb-notice\[data-state="disconnected"\] \{background:var\(--light-warn-bg\)/);
 assert.match(app,/if\(activeSession&&!activeSession\.closed&&serialEnabled\)bootProgress\.usbState\(state\)/);
});


test('terminal LED accurately reflects boot preparation, readiness and later failure independently',t=>{
 const f=fixture(t),badge=f.$('runtime-badge');assert.equal(badge.dataset.tone,'busy');
 f.send('Loading extensions...');assert.equal(badge.dataset.tone,'busy');
 f.send('\r\ntc@box:~/share$ ');assert.equal(badge.dataset.ready,'true');assert.equal(badge.dataset.tone,'busy');
 f.boot.filesReady();assert.equal(badge.dataset.tone,'success');
 f.status('USB connection lost · reconnect the device','warning');assert.equal(badge.dataset.tone,'warning');assert.equal(badge.dataset.ready,'true');
 f.status('Files: File transfer timed out','error');assert.equal(badge.dataset.tone,'error');assert.equal(badge.dataset.ready,'true');
 f.status('Importing sample.bin · 48%','busy');assert.equal(badge.dataset.tone,'busy');
 f.status('Imported sample.bin');assert.equal(badge.dataset.tone,'success');
});
test('status tone updates even when the message text does not change',t=>{
 const f=fixture(t);f.status('Example','warning');f.status('Example','error');assert.equal(f.$('runtime-badge').dataset.tone,'error');
});


test('boot guide ignores accidental second clicks for 500 ms after launch',t=>{
 const f=fixture(t),guide=f.$('boot-guide-open');assert.equal(guide.disabled,true);
 f.tick(499);assert.equal(guide.disabled,true);f.tick(1);assert.equal(guide.disabled,false);
});
test('rapid restart resets the guide timer and early console output clears it',t=>{
 const f=fixture(t),guide=f.$('boot-guide-open');f.tick(300);
 f.boot.reset();f.boot.begin('Tiny Core x64','CLI');f.tick(200);assert.equal(guide.disabled,true);
 f.tick(299);assert.equal(guide.disabled,true);f.tick(1);assert.equal(guide.disabled,false);
 f.boot.reset();f.boot.begin('Tiny Core x64','CLI');f.tick(100);f.send('Booting Linux');
 assert.equal(f.$('boot-overlay').hidden,true);f.tick(500);assert.equal(guide.disabled,true);
});
test('only the boot overlay guide is locked, not the topbar guide',()=>{
 const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
 const app=readFileSync(new URL('../app.js',import.meta.url),'utf8');
 assert.match(html,/id="boot-guide-open"[^>]* disabled/);
 assert.doesNotMatch(html,/id="guide-toggle"[^>]* disabled/);
 assert.match(app,/if\(!\$\('boot-guide-open'\)\.disabled&&!\$\('boot-overlay'\)\.hidden\)openGuide\(\)/);
});
