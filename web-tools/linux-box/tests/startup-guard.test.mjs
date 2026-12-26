import test from 'node:test';
import assert from 'node:assert/strict';
import {createStartupGuard,usbAvailability,startupResourceError} from '../startup-guard.js';
import {readFileSync} from 'node:fs';
function clock(){
 let time=0,id=0;const tasks=new Map();
 return {now:()=>time,schedule:(fn,delay)=>{tasks.set(++id,{fn,at:time+delay});return id;},cancel:id=>tasks.delete(id),
  advance(ms){const end=time+ms;while(true){const next=[...tasks].filter(([,t])=>t.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];if(!next)break;const [key,t]=next;time=t.at;tasks.delete(key);t.fn();}time=end;},
  pending:()=>tasks.size};
}
test('real progress keeps the startup alive, silence fails exactly once',()=>{
 const c=clock(),errors=[],g=createStartupGuard(e=>errors.push(e),c);
 g.phase('download inactive',180000);
 c.advance(170000);g.pulse();c.advance(170000);assert.deepEqual(errors,[]);
 c.advance(10000);assert.deepEqual(errors,['download inactive']);g.fail('duplicate');assert.equal(c.pending(),0);
});
test('phase changes and shell readiness clear old deadlines',()=>{
 const c=clock(),errors=[],g=createStartupGuard(e=>errors.push(e),c);
 g.phase('download',180000);c.advance(179000);g.phase('kernel',300000);c.advance(299999);
 assert.deepEqual(errors,[]);g.stop();g.pulse();g.fail('late event');c.advance(1000000);assert.deepEqual(errors,[]);assert.equal(c.pending(),0);
});
test('explicit emulator resource error stops immediately',()=>{
 const c=clock(),errors=[],g=createStartupGuard(e=>errors.push(e),c);
 g.phase('timeout',180000);g.fail(startupResourceError({file_name:'./vendor/v86-x64/bios/seabios.bin'}));
 assert.match(errors[0],/seabios\.bin.*retry/);c.advance(180000);assert.equal(errors.length,1);
});
test('USB capability detection does not block Linux when absent',()=>{
 assert.equal(usbAvailability(undefined).available,false);
 assert.match(usbAvailability(undefined).detail,/Linux and local files still work/);
 assert.equal(usbAvailability({requestPort(){}},false).available,false);
 assert.equal(usbAvailability({requestPort(){}}).available,true);
});
test('app uses startup guard at download, emulator, guest shell and cleanup, reusing existing launcher line',()=>{
 const source=readFileSync(new URL('../app.js',import.meta.url),'utf8');
 const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
 for(const needle of ['session.startupGuard.phase','session.startupGuard.pulse','download-error','startupGuard?.stop()','await failStartup(session','launch-feedback','usbAvailability(navigator.serial'])assert.ok(source.includes(needle),needle);
 assert.equal((html.match(/id="launch-feedback"/g)||[]).length,1);
 assert.match(html,/app\.js\?v=64\.16/);
});
