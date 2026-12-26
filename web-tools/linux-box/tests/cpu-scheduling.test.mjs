import test from 'node:test';
import assert from 'node:assert/strict';
import { optimizeCpuScheduling } from '../cpu-scheduling.js';

function setup(sequence, {clockStep=1, onCall=()=>{}, shouldContinue=()=>true}={}) {
    let calls=0, clock=0;
    const core={running:true, stopping:false, cpu:{main_loop() {
        assert.equal(this,core.cpu);
        const delay=sequence[Math.min(calls,sequence.length-1)];
        calls++;
        onCall(core,calls);
        return delay;
    }}};
    const original=core.cpu.main_loop;
    const dispose=optimizeCpuScheduling({v86:core},{
        now:()=>{const t=clock;clock+=clockStep;return t;},shouldContinue,
    });
    return {core,original,dispose,calls:()=>calls};
}
test('runnable guest batches within the wall-clock budget',()=>{
    const x=setup([0]);
    assert.equal(x.core.cpu.main_loop(),0);
    assert.equal(x.calls(),8);
});
test('idle timer delay passes through immediately and unchanged',()=>{
    const x=setup([0,2.5,0]);
    assert.equal(x.core.cpu.main_loop(),2.5);
    assert.equal(x.calls(),2);
});
test('stop request prevents another CPU step',()=>{
    const x=setup([0],{onCall:(core)=>{core.stopping=true;}});
    assert.equal(x.core.cpu.main_loop(),0);
    assert.equal(x.calls(),1);
});
test('closed session prevents another CPU step',()=>{
    const x=setup([0],{shouldContinue:()=>false});
    assert.equal(x.core.cpu.main_loop(),0);
    assert.equal(x.calls(),1);
});
test('coarse clocks cannot lead to unbounded bursts',()=>{
    const x=setup([0],{clockStep:0});
    assert.equal(x.core.cpu.main_loop(),0);
    assert.equal(x.calls(),16);
});
test('uninstall restores original entry point',()=>{
    const x=setup([0]);
    x.dispose();
    assert.equal(x.core.cpu.main_loop,x.original);
});
test('unsupported engine stays unchanged',()=>{
    const cpu={main_loop:()=>7};
    const original=cpu.main_loop;
    const dispose=optimizeCpuScheduling({v86:{cpu}});
    assert.equal(cpu.main_loop,original);
    dispose();
});
