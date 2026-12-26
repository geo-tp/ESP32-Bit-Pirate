// The pinned v86_64 core yields to JavaScript after roughly 1 ms of CPU work.
// When there is still runnable guest work, amortize the host's scheduling
// overhead over a short burst. Each original call still runs hardware
// timers, IRQs and the JIT instruction-budget checks unchanged.
const CPU_BURST_MS = 8;
const CPU_BURST_MAX_CALLS = 16;

export function optimizeCpuScheduling(emulator, {
    shouldContinue = () => true,
    now = () => performance.now(),
} = {}) {
    const core = emulator?.v86;
    const cpu = core?.cpu;
    // Private API of the exact bundled engine. Leave unknown builds alone.
    if (!cpu || typeof cpu.main_loop !== "function" ||
        typeof core.running !== "boolean" || typeof core.stopping !== "boolean") {
        return () => {};
    }
    const original = cpu.main_loop;
    function burst() {
        const deadline = now() + CPU_BURST_MS;
        let calls = 0;
        let delay;
        do {
            delay = original.call(cpu);
            calls++;
            // A nonzero delay means v86 wants to wait for a hardware timer
            // or an idle/HALT condition. Honor it rather than polling.
        } while (delay === 0 && core.running && !core.stopping &&
                 shouldContinue() && calls < CPU_BURST_MAX_CALLS && now() < deadline);
        return delay;
    }
    cpu.main_loop = burst;
    return () => {
        if (cpu.main_loop === burst) cpu.main_loop = original;
    };
}
