# Experimental read-only VirtIO 9P

The ext4 browser-backed disk and local file transfer protocol remain
unchanged. V61 uses VirtIO 9P as the **preferred import transport for
disk-backed files of at least 256 KiB**. It first verifies the actual
browser-to-guest data path with a random checksummed probe. The guest then
copies from a temporary, private, read-only browser File reference into
the same exclusive temporary destination used by the original importer.
The original atomic finalize, conflict checks, directory handling,
progress, cancellation, and saved-disk semantics are retained.

The ordinary console transfer remains available for RAM-only storage,
small files, unavailable mounts or failed probes. If a copy fails and the
guest acknowledges cleanup before commit, the browser retries from byte
zero over the ordinary transport; an ambiguous failure is not replayed.
A failed fast copy disables fast imports for the rest of the session.

Add `?transport=legacy` before starting Linux to explicitly keep the old
transport; add `?experimental9p=1` to show the separate direct-access
prototype in Files. With direct access, selected local files appear
read-only at `/mnt/lab9p`. They are not persisted by that share; save
tool output in `~/share`. The standard Files UI and existing data
remain authoritative. If the mount fails, inspect `/tmp/lab-9p.log`
and retry `sudo /opt/lab-9p/mount.sh` if desired.

## Module provenance and rebuild

- Kernel: Tiny Core 17.1 x86_64, Linux 6.18.35-tinycore64.
  The original configuration does not enable NET_9P. It already provides
  the VirtIO PCI transport and netfs module. Only the 9p, 9pnet and
  9pnet_virtio modules were compiled and added to the optional overlay.
- Exact patched upstream source:
  <https://distro.ibiblio.org/tinycorelinux/17.x/x86_64/release/src/kernel/linux-6.18.35-patched.tar.xz>
  SHA-256 `7b1e2be5f8d1ec09b5eab37c73c1e87d3dbeea0953776e3bc0a9d3c94cb42a17`.
- Exact original config:
  <https://distro.ibiblio.org/tinycorelinux/17.x/x86_64/release/src/kernel/linux-6.18.35/config-6.18.35-tinycore64>
  SHA-256 `dbbf9340b36cae0d21df7d4eded1d85f51a017b68a483a49129cf7cf4cc91462`.
- Kernel symbol table:
  <https://mirrors.aliyun.com/tinycorelinux/17.x/x86_64/release_candidates/tc17.1.1/Module.symvers.xz>
  SHA-256 `d37377eed2dcf393df06fddfeb7e360071b0f8b1dd425e23f5e7b5a10e7e843c`.
- Built with GCC 14.2.0 (the original Tiny Core kernel was built with GCC
  15.2.0; MODVERSIONS is disabled); the modules have matching vermagic and
  were loaded without force flags in the original VM. The Linux source is
  GPL-2.0; see the bundled license text and upstream source links.
- Install ordinary kernel build prerequisites on the host (GCC, make,
  flex, bison, bc, libelf and OpenSSL development headers, xz, Python 3).
  Run `build-modules.sh KERNEL_TREE ORIGINAL_CONFIG MODULE_SYMVERS_XZ`.
  No VM network access or full kernel rebuild is required.

The 9P server exposes read-only File references with nonzero QID data
versions and a 256 KiB negotiated maximum message size. The guest uses
file-only readahead, not metadata or writeback caching. Only the ordinary
file service writes the browser-backed disk. Directory imports use the
same per-file transaction; export remains on the existing channel.
No stored-file migration is required.

## Round 1 measurements

Actual Chromium/v86 guest, 1 GiB RAM, standard browser disk mounted:
- Automatic read-only mount succeeded with all three modules loaded.
- Four explicitly selected local files (6.59 GB of sparse logical data)
  became available in approximately 19 ms of the file-picker test. No
  full-file import was performed by the direct share.
- Exact marker reads at the beginning, beyond 1 GiB and at offset
  4,294,967,313 in a 5 GiB file matched expected bytes. Writes failed
  with a read-only filesystem error.
- 128 MiB sequential read to /dev/null: 47.8 s (2.68 MiB/s).
- Same 16 MiB file: 11.61 s using the ordinary import into ~/share,
  versus 5.65 s to read via 9P to /dev/null. These are different endpoints;
  they do not prove a twofold acceleration of a full import into ext4.
- The ordinary import still succeeded and the file appeared in ~/share.
- Guest read requests were only 4 KiB with cache=none. A later round should
  benchmark readahead and larger negotiated reads, a copy into the actual
  shared workspace, and complete hash verification on larger files.

These are experimental measurements on sparse synthetic local files;
they do not qualify writable storage, arbitrary file formats, or browser
cross-compatibility. The direct access is not a replacement for Files.


## Round 2 measurements and safeguards

With 256 KiB messages, read-ahead and nonzero QID versions, the same
16 MiB file was imported to the actual ext4 workspace in 1.95 s instead
of 11.22 s. Both copies had identical SHA-256. A 128 MiB import took
9.76 s, with a matching full SHA-256; maximum measured 9P request payload
was 258,048 bytes. These measurements preceded the final bounded-cache
adjustment for files larger than VM RAM. Nested hidden files, cancellation
and temporary cleanup, no-overwrite, deliberate unmount/fallback and
remount were verified on Chromium. Firefox could not launch in the
qualification environment, so direct cross-browser qualification is not
claimed. The per-session data probe and safe fallback remain mandatory.

For large transfers, the guest reads into a bounded buffer reused within each copy batch and
drops consumed source cache pages; periodic ext4 sync and destination
cache hints prevent unbounded dirty-page accumulation. The same final
fsync and atomic link are used regardless of transport.

A persistent Chromium profile imported a non-sparse, pseudorandom
1,073,807,360-byte file (1 GiB + 64 KiB) in 35.24 s with a 1 GiB VM.
The guest's complete SHA-256 matched the source:
`a41296aa9b27f480183ae193b18a641a0a214adf43872ce13c601788c943b916`.
The browser reached the end without a quota error. A preceding ephemeral
Chromium profile reported a storage-quota failure around 512 MiB despite
advertising more available storage. That trial is not a successful import.
The browser disk flush now waits behind the outstanding asynchronous disk
requests, so the file panel cannot mark an import complete while a quota
failure pauses the backing disk. Freeing space and retrying follows the
existing disk recovery UI. The host-side queue and completion gate have
explicit regression tests.

With the final disk-completion gate enabled, the same large-file test
completed import in 71.34 s (about 14.35 MiB/s) and again produced the
same guest SHA-256. These timings vary with host load and storage; neither
measurement is a guaranteed throughput.
The final candidate also passed closing the VM with Keep files enabled,
reopening the same saved browser disk, and verifying the complete 1 GiB+
file against the original SHA-256 once again. An injected source-read
failure then triggered the automatic legacy import after confirmed guest
cleanup; the replacement 4 MiB test file matched its own full SHA-256.
All 26 automated protocol/transport/recovery regression tests passed.
