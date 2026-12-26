import test from 'node:test';
import assert from 'node:assert/strict';
import {tools,commandFilters,helpSections} from '../command-reference.js';
import {createWorkspacePanels} from '../workspace-panels.js';

// Lightweight DOM double: run the real panel's rendering and event handlers
// without starting a VM. CSS sizing is intentionally outside these tests.
class Element {
 constructor(tag='div',text=''){
  this.tagName=tag;this.children=[];this.dataset={};this.attributes=new Map();
  this._text=text;this.className='';this.value='';this.disabled=false;
  this.classList={add(){},remove(){}};
 }
 get textContent(){return this._text+this.children.map(c=>c.textContent).join('');}
 set textContent(value){this._text=String(value);this.children=[];}
 append(...nodes){this.children.push(...nodes);}
 replaceChildren(...nodes){this._text='';this.children=nodes;}
 setAttribute(name,value){this.attributes.set(name,String(value));}
 getAttribute(name){return this.attributes.get(name)??null;}
 removeAttribute(name){this.attributes.delete(name);}
 addEventListener(){}
 querySelectorAll(selector){
  const matches=node=>{
   if(selector.startsWith('.'))return node.className.split(' ').includes(selector.slice(1));
   const [tag,attr]=selector.split('[');
   return node.tagName===tag&&(!attr||Object.hasOwn(node.dataset,attr.replace(/^data-/,'').replace(/\]$/,'')));
  };
  return this.children.flatMap(n=>[...(matches(n)?[n]:[]),...n.querySelectorAll(selector)]);
 }
 querySelector(selector){return this.querySelectorAll(selector)[0]??null;}
 get options(){return this.querySelectorAll('option');}
 click(){if(!this.disabled)this.onclick?.();}
}
function fixture(){
 const elements=new Map();
 const doc={
  getElementById(id){if(!elements.has(id))elements.set(id,new Element(id==='command-tool-compact'?'select':'div'));return elements.get(id);},
  createElement:tag=>new Element(tag),createTextNode:text=>new Element('#text',text)
 };
 const $=id=>doc.getElementById(id);
 const inserted=[];
 const panel=createWorkspacePanels({doc,status(){},canInsert:()=>true,onInsert:cmd=>inserted.push(cmd)});
 $('tab-commands').click();
 const buttons=$('command-tools').querySelectorAll('button[data-tool]');
 const results=$('command-results');
 return {$,panel,buttons,results,inserted,select:id=>buttons.find(b=>b.dataset.tool===id).click(),
  search:value=>{$('command-search').value=value;$('command-search').oninput();}};
}
const firmware='Firmware & files';
const categories=['Hardware',firmware,'System & utilities'];
const toolCommands=t=>t.groups.flatMap(g=>g.commands.map(([command])=>command));

test('nineteen firmware filters cover every original tool exactly once',()=>{
 const filters=commandFilters(firmware);
 assert.equal(filters.length,19);
 for(const id of ['photorec','tsk','squashfs','mtools','jffs2','yaffs','ubi'])assert.deepEqual(filters.find(f=>f.id===id)?.toolIds,[id]);
 assert.equal(tools.filter(t=>t.category===firmware).length,22);
 for(const category of categories){
  const filters=commandFilters(category);
  assert.deepEqual(filters.flatMap(f=>f.toolIds).sort(),tools.filter(t=>t.category===category).map(t=>t.id).sort());
  assert.equal(new Set(filters.map(f=>f.id)).size,filters.length);
 }
});

test('each family displays all original commands and separate tool headers and help',()=>{
 const f=fixture();
 for(const filter of commandFilters(firmware)){
  f.select(filter.id);
  const expected=filter.toolIds.map(id=>tools.find(t=>t.id===id));
  const rendered=f.results.querySelectorAll('code').map(c=>c.textContent);
  assert.deepEqual(rendered,expected.flatMap(toolCommands),filter.label);
  for(const t of expected){
   assert.ok(f.results.textContent.includes(t.title),t.id);
   for(const section of helpSections(t))assert.ok(f.results.textContent.includes(section.label),t.id);
  }
  assert.equal(f.$('command-tool-compact').value,filter.id);
  assert.equal(f.buttons.find(b=>b.dataset.tool===filter.id).getAttribute('aria-pressed'),'true');
 }
});

test('global search resets selection, offers original tool commands, then narrows without clearing query',()=>{
 const f=fixture();
 f.select('yaffs');
 f.search('mkspiffs');
 assert.equal(f.$('command-tool-compact').value,'all');
 assert.ok(f.results.querySelectorAll('code').some(c=>c.textContent.startsWith('mkspiffs ')));
 f.select('spiffs');
 assert.equal(f.$('command-search').value,'mkspiffs');
 assert.equal(f.$('command-tool-compact').value,'spiffs');
 f.search('unyaffs');
 assert.equal(f.$('command-tool-compact').value,'all');
 assert.ok(f.results.querySelectorAll('code').some(c=>c.textContent.startsWith('unyaffs ')));
 f.select('yaffs');
 assert.equal(f.$('command-search').value,'unyaffs');
 assert.ok(f.results.querySelectorAll('code').every(c=>/unyaffs|mkyaffs/i.test(c.textContent)));
 f.search('');
 assert.equal(f.$('command-tool-compact').value,'all');
 assert.deepEqual(f.results.querySelectorAll('code').map(c=>c.textContent),tools.flatMap(toolCommands));
});

test('compact selection and command insertion use the original tool cards',()=>{
 const f=fixture();
 const compact=f.$('command-tool-compact');
 compact.value='disk-images';compact.onchange();
 assert.deepEqual(f.results.querySelectorAll('.lab-command-tool-section').map(s=>s.dataset.tool),['apple-images','xiso']);
 const card=f.results.querySelector('.lab-command-card');
 const literal=card.querySelector('code').textContent;
 card.querySelectorAll('button').find(b=>b.textContent==='Insert').click();
 assert.deepEqual(f.inserted,[literal]);
 f.$('command-filter-all').click();
 assert.equal(compact.value,'all');
});
