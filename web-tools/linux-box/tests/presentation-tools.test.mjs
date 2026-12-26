import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {commandFilters,tools} from '../command-reference.js';
const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
const grid=html.match(/<ul class="lab-tool-list">([\s\S]*?)<\/ul>/)[1];
const links=[...grid.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)];
test('presentation keeps six rows of major tools and ten compact badges',()=>{
 assert.equal([...grid.matchAll(/class="lab-tool-card"/g)].length,12);
 assert.equal(links.length,21);
 assert.match(grid,/<span class="lab-extra-wide lab-more-tools"[^>]*>And more…<\/span>/);
 assert.equal([...grid.matchAll(/class="lab-extra-(?:small|medium|wide)(?: [^"]*)?"/g)].length,6);
 assert.ok(grid.includes('<strong>Sleuth Kit</strong>'));
 for(const title of ['UEFI Ext.','Mtools','BOSSA'])assert.ok(grid.includes('<span>'+title+'</span>'));
 assert.ok(!grid.includes('<span>Python</span>')&&!grid.includes('<span>7-Zip</span>')&&!grid.includes('<span>Extract-XISO</span>'));
});
test('all displayed projects and icons are reachable through the catalog and local assets',()=>{
 const known=new Set(tools.flatMap(t=>[t.website,...(t.projects||[]).map(p=>p.url)]));
 known.add('https://github.com/espressif/esptool');
 for(const [tag,url,body] of links){
  assert.match(url,/^https:\/\//);
  assert.match(tag,/target="_blank" rel="noopener noreferrer"/);
  // Some pre-existing presentation links differ only in the official project landing path.
  assert.ok(known.has(url)||['https://sigrok.org/wiki/Main_Page','https://sourceforge.net/p/stm32flash/wiki/Home/'].includes(url),url);
  const icon=body.match(/<img src="([^"]+)"/)?.[1];
  assert.ok(icon&&existsSync(new URL('../'+icon,import.meta.url)),icon);
 }
 assert.equal(commandFilters('Firmware & files').find(f=>f.id==='boot-dt').label,'U-Boot & DT');
});

test('Connect and Disconnect use the same primary toolbar button style',()=>{
 for(const id of ['connect','disconnect']){
  const button=html.match(new RegExp('<button id="'+id+'"[^>]*>'))?.[0];
  assert.ok(button,id);
  assert.match(button,/class="primary"/);
 }
});
