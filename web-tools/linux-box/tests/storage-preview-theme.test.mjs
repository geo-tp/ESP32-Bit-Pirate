import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=name=>readFileSync(new URL('../'+name,import.meta.url),'utf8');

test('storage badge and tooltip light overrides match the full dark selectors',()=>{
 const dark=read('style.css'),light=read('theme-light.css'),html=read('index.html');
 const badge='.lab-landing .lab-mode-static .lab-disk-preview';
 const tooltip='.lab-landing .lab-disk-preview .lab-disk-preview-tip';
 const rule=(css,selector)=>css.split(selector+' {')[1]?.split('}')[0];
 const theme='html[data-theme="light"] ';
 assert.match(rule(dark,badge),/background:#24372a/);
 assert.match(rule(dark,tooltip),/background:#1a271e/);
 assert.match(rule(light,theme+badge),/background:var\(--light-selected\);border-color:var\(--light-border\);color:var\(--light-ink\)/);
 assert.match(rule(light,theme+tooltip),/background:#f4faf4/);
 assert.match(html,/style\.css\?v=64\.15[^>]*><link rel="stylesheet" href="theme-light\.css\?v=64\.11"/);
});

 test('RAM badge advertises its explanatory tooltip with a help cursor',()=>{
 assert.match(read('style.css'),/\.lab-runtime-memory \{cursor:help;/);
 assert.match(read('app.js'),/Some tools load entire files into RAM/);
 });
