import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
const read=name=>readFileSync(new URL('../'+name,import.meta.url),'utf8');

test('Linux Box branding is consistent in title, visible UI and metadata',()=>{
 const html=read('index.html');
 assert.match(html,/<title>Linux Box for Mobile and Desktop \| ESP32 Bit Pirate<\/title>/);
 assert.match(html,/<h1>Linux Box<\/h1>/);
 assert.match(html,/id="welcome-title">Linux Box<\/h2>/);
 assert.match(html,/id="guide-title">Linux Box guide<\/h2>/);
 assert.doesNotMatch(html,/Linux Lab/);
 assert.equal((html.match(/web-tools\/linux-box\/assets\/linux-box-og\.png/g)||[]).length,2);
 assert.doesNotMatch(html,/web-tools\/linux-lab\/assets\/linux-box-og\.png/);
 assert.match(html,/property="og:url" content="https:\/\/geo-tp\.github\.io\/ESP32-Bit-Pirate\/web-tools\/linux-box\/"/);
 assert.match(html,/name="twitter:title" content="Linux Box for Mobile and Desktop/);
 assert.match(html,/property="og:title" content="Linux Box for Mobile and Desktop/);
 const image=readFileSync(new URL('../assets/linux-box-og.png',import.meta.url));
 assert.equal(image.readUInt32BE(16),1200);assert.equal(image.readUInt32BE(20),630);
 assert.ok(existsSync(new URL('../assets/linux-box-og.svg',import.meta.url)));
 assert.equal(existsSync(new URL('../assets/linux-lab-og.png',import.meta.url)),false);
});
test('storage tooltip is consistent before and after the runtime estimate',()=>{
 const html=read('index.html'),app=read('app.js');
 const tip=html.match(/id="disk-preview-tip"[^>]*>([^<]+)<\/span>/)[1];
 assert.ok(app.includes("const quotaHint='"+tip+"'"));
 assert.match(tip,/persistent storage for this site in Firefox/);
 assert.match(tip,/other site data in Chrome/);
});
test('renaming preserves old storage and cache identifiers and the ISO profile',()=>{
 assert.match(read('opfs-disk-worker.js'),/bitpirate-linuxlab-storage-v2/);
 assert.match(read('opfs-disk.js'),/bitpirate-linuxlab-storage-prototype-used/);
 assert.match(read('boot-image.js'),/bitpirate-linuxlab-readonly-parts-v1/);
 assert.match(read('app.js'),/bitpirate-linuxlab-font-size/);
 assert.match(read('app.js'),/TinyCorePure64-17\.1-bitpirate-v63\.iso/);
});

 test('the quick guide identifies USB device connection as optional',()=>{
 assert.match(read('index.html'),/<h3><span>02<\/span> Connect your device <small class="lab-guide-badge">Optional<\/small><\/h3>/);
 });
