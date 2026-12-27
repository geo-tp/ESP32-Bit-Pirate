import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=n=>readFileSync(new URL('../'+n,import.meta.url),'utf8');
test('terminal opts out of Courier defaults and measures without ligatures',()=>{
 const app=read('app.js'),css=read('style.css');
 assert.match(app,/new Terminal\(\{[^}]*fontFamily:'monospace'/);
 const rule=css.match(/#terminal \.xterm-rows,[\s\S]*?\{([^}]+)\}/);
 assert.ok(rule);
 for(const selector of ['.xterm-width-cache-measure-container','.xterm-char-measure-element'])assert.ok(rule[0].includes(selector));
 assert.match(rule[1],/font-variant-ligatures:none/);
 assert.match(rule[1],/font-feature-settings:"liga" 0,"clig" 0/);
});
