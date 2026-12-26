# SeaBIOS / VGA BIOS distribution notices

The included `seabios.bin` and `vgabios.bin` are byte-identical to the
corresponding files in [v86_64 commit c394574477b57eadfc859f593b4aecb08fa37cb6](https://github.com/portlandhodl/v86_64/tree/c394574477b57eadfc859f593b4aecb08fa37cb6/bios).
Their hashes are in [../SHA256SUMS](../SHA256SUMS).

The pinned emulator's exact [BIOS build script](https://github.com/portlandhodl/v86_64/blob/c394574477b57eadfc859f593b4aecb08fa37cb6/bios/fetch-and-build-seabios.sh)
selects SeaBIOS [rel-1.16.2](https://github.com/coreboot/seabios/tree/rel-1.16.2),
commit [ea1b7a0733906b8425d948ae94fba63c32b1d425](https://github.com/coreboot/seabios/tree/ea1b7a0733906b8425d948ae94fba63c32b1d425).
The exact upstream source is available from the
[release commit archive](https://github.com/coreboot/seabios/archive/ea1b7a0733906b8425d948ae94fba63c32b1d425.tar.gz).
The pinned configuration and full upstream build script are copied here as
[seabios.config.txt](seabios.config.txt) and
[fetch-and-build-seabios.sh.txt](fetch-and-build-seabios.sh.txt).

Retain the upstream [COPYING](COPYING) (GPL v3) and
[COPYING.LESSER](COPYING.LESSER) (LGPL v3) texts. SeaBIOS source files
carry their individual copyright and license statements. These do not
change the emulator's separate BSD notice. This notice identifies the
source/configuration used by the upstream binary build; it does not claim
that a new BIOS build was performed or is byte-for-byte reproducible in
this environment. Make the actual corresponding source and build materials
available to recipients with the distribution, as applicable.
