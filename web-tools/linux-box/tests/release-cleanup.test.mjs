import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync,existsSync} from 'node:fs';
import {tools} from '../command-reference.js';

test('curated command reference retains its full inventory and concise descriptions',()=>{
 assert.equal(tools.length,43);
 assert.equal(tools.flatMap(t=>t.groups.flatMap(g=>g.commands)).length,468);
 assert.match(tools.find(t=>t.id==='linux').description,/binary data.*checksums.*Linux resources/);
 for(const tool of tools) {
  assert.ok(tool.description.length>20 && tool.description.length<165,tool.id);
 }
});

test('every remaining presentation icon is referenced by the page',()=>{
 const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
 for(const name of readdirSync(new URL('../assets/tools/',import.meta.url))) {
  if(name.endsWith('.md'))continue;
  assert.ok(html.includes('assets/tools/'+name),name);
 }
 for(const source of html.matchAll(/src="(assets\/[^"]+)"/g)) {
  assert.ok(existsSync(new URL('../'+source[1],import.meta.url)),source[1]);
 }
});
