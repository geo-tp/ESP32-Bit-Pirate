# Experimental x86-64 emulator

These are the official pre-release artifacts of
[portlandhodl/v86_64](https://github.com/portlandhodl/v86_64), released
2026-10-15 from commit [c394574](https://github.com/portlandhodl/v86_64/commit/c394574).
The build files and matching BIOS images are pinned in SHA256SUMS; the
upstream repository contains the corresponding source, BSD license and
third-party notices. The original 32-bit v86 installation is untouched.
The BIOS binaries come from the same commit; SeaBIOS source is available
at https://github.com/coreboot/seabios.

The fork is experimental. It is not the original v86 engine; its 64-bit
guest compatibility and performance may vary between browsers.

## Linux Box V64.16 local VirtIO console correction

The JavaScript loader retains the upstream build except for the VirtIO console
control transmit handler: each descriptor is acknowledged exactly once, and
unsupported control events do not abandon subsequent queued descriptors. The
original upstream loader SHA-256 was
`135db10e8b0e045747d8962664f0dfd9260f1f7ee6483b8396cdde29bb2a9be7`.
The corresponding readable changes in the upstream console handler are to
remove the duplicate `Ack` in PORT_READY and PORT_OPEN after the common ACK,
and continue draining after an unhandled event. WASM and BIOS are unchanged.

## Linux Box V65.1 control receive ring correction

Control messages are now queued until the guest posts writable descriptors
on queue 2. Queue-2 notifications flush pending messages in order instead of
advancing the available index when the receive ring is empty. DEVICE_READY
and a console reset discard stale notifications. This prevents a second
control-ring corruption path in addition to the V64.16 correction. Only
JavaScript is changed; the WASM and BIOS remain pinned to the same build.
