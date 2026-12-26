# Linux Box — third-party distribution and source notices

Bit Pirate Linux Box is an independent browser frontend and customized Linux
distribution. It combines separately licensed projects; distributing the
frontend or its ISO does not replace those projects' licenses. This inventory
covers the current V63 guest and V64.3 frontend, based on the pinned browser
assets, command reference, boot manifests and development notes in this
checkout. It is not a claim that every optional library or binary's license
and corresponding source have already been independently audited.

## Browser assets and attribution

| Component | Notice / exact source |
| --- | --- |
| v86_64 (pinned commit `c394574477b57eadfc859f593b4aecb08fa37cb6`, [local control queue correction](vendor/v86-x64/README.md)) | [Source](https://github.com/portlandhodl/v86_64/tree/c394574477b57eadfc859f593b4aecb08fa37cb6), [BSD notice](vendor/v86-x64/LICENSE), [QEMU floppy emulator MIT notice](vendor/v86-x64/LICENSE.MIT), [binary hashes](vendor/v86-x64/SHA256SUMS) |
| SeaBIOS and VGA BIOS (rel-1.16.2) | [Exact upstream build, notices and config](vendor/v86-x64/bios/NOTICE.md) |
| xterm.js 5.5.0 and addon-fit 0.10.0 | [Exact npm archives and MIT notices](vendor/xterm/NOTICE.md) |
| Linux 9P modules | [Source, original kernel config, hashes, build recipe and GPL-2.0 text](guest/9p-prototype/README.md) |
| Tool icons / project branding | [Existing attribution](assets/tools/NOTICE.md), [PhotoRec](assets/photorec-icon-NOTICE.txt), [Tux](assets/tux-NOTICE.txt) |
| Captured command help | [SRecord notice](assets/command-help-NOTICE.txt); other help comes from the bundled tools, whose original licenses still apply |

Existing upstream material remains subject to its own terms. Copies of
the common [GPL-2.0](licenses/GPL-2.0.txt),
[GPL-3.0](licenses/GPL-3.0.txt),
[LGPL-2.1](licenses/LGPL-2.1.txt),
[LGPL-3.0](licenses/LGPL-3.0.txt) and
[CC BY-SA 4.0](licenses/CC-BY-SA-4.0.txt) texts are provided for reference;
the presence of these texts does not assign a license to an unrelated
component or replace its own copyright notice. Project logos identify the
respective tools, not sponsorship or endorsement.

## Guest source inventory

The base is Tiny Core Linux 17.1 x86-64, Linux 6.18.35-tinycore64 and
the bundled BusyBox utilities. Upstream distribution and extension source
materials:

- [Tiny Core Linux](http://tinycorelinux.net/) · [17.x x86-64 release/source tree](https://distro.ibiblio.org/tinycorelinux/17.x/x86_64/release/src/) · [17.x extension source tree](https://distro.ibiblio.org/tinycorelinux/17.x/x86_64/tcz/src/).
- [Linux kernel exact Tiny Core patched source and original build config](guest/9p-prototype/README.md).
- [BusyBox](https://busybox.net/) · [GNU C Library](https://www.gnu.org/software/libc/) · [Python 3.9](https://www.python.org/downloads/).

The major tool releases identified by the current command reference and
development notes are listed below. Links are upstream source projects,
not a substitute for the exact source archives, local patches, build
scripts and dependency notices tied to the distributed binary revision.
Where a version is not recorded here, use the exact corresponding update
kit/package metadata instead of assuming the newest upstream release.

| Included software | Upstream source / release family |
| --- | --- |
| Flashrom 1.3.0 | [Flashrom](https://flashrom.org/) |
| Sigrok CLI 0.7.2, libsigrok and libsigrokdecode | [Sigrok](https://sigrok.org/wiki/Downloads) |
| ESPflash and esptool 4.11.0 | [ESPflash](https://github.com/esp-rs/espflash), [esptool](https://github.com/espressif/esptool) |
| STM32Flash 0.7, AVRDUDE 8.3, BOSSA 1.9.1 | [STM32Flash](https://sourceforge.net/p/stm32flash/), [AVRDUDE](https://github.com/avrdudes/avrdude), [BOSSA](https://github.com/shumatech/BOSSA) |
| LIRC 0.10.2, Picocom 3.1, Lrzsz, mbpoll 1.5.4 and libmodbus 3.2.0 | [LIRC](https://www.lirc.org/), [Picocom](https://github.com/npat-efault/picocom), [Lrzsz](https://ohse.de/uwe/software/lrzsz.html), [mbpoll](https://github.com/epsilonrt/mbpoll), [libmodbus](https://github.com/stephane/libmodbus) |
| PySerial 3.5 | [PySerial](https://github.com/pyserial/pyserial/tree/v3.5) |
| OpenOCD 0.12.0, GNU GDB 17.2 | [OpenOCD](https://openocd.org/), [GDB 17.2 source](https://ftp.gnu.org/gnu/gdb/gdb-17.2.tar.xz); V39 custom lightweight build and private library provenance |
| Binwalk 3.1.0, genuine Sleuth Kit 4.15.0 | [Binwalk](https://github.com/ReFirmLabs/binwalk/tree/v3.1.0), [Sleuth Kit](https://github.com/sleuthkit/sleuthkit); V37/V62 helper and dependency provenance |
| TestDisk/PhotoRec 7.2 | [Exact upstream source archive](https://www.cgsecurity.org/testdisk-7.2.tar.bz2); V38 local tty wrapper |
| JFFS2 tools (Jefferson 0.4.6, mtd-utils 2.3.0), CramFS | [Jefferson](https://pypi.org/project/jefferson/0.4.6/#files), [mtd-utils](https://git.infraroot.at/mtd-utils.git/), [CramFS kernel documentation](https://docs.kernel.org/filesystems/cramfs.html); V40 local extraction safety/compatibility patches and exact Debian package metadata |
| UBI Reader 0.8.16 and GNU Mtools 4.0.48 | [UBI Reader](https://pypi.org/project/ubi-reader/0.8.16/#files), [Mtools](https://www.gnu.org/software/mtools/); V41 Python 3.9 port and safety patches |
| YAFFS2, SPIFFS/mkspiffs | [YAFFS2](https://github.com/Aleph-One-Ltd/yaffs2), [mkspiffs](https://github.com/igrr/mkspiffs); pinned source and local profile/safety changes in update kits |
| SquashFS 4.7.4 and Sasquatch 4.5.1-6 | [SquashFS](https://github.com/plougher/squashfs-tools), [Sasquatch](https://github.com/onekey-sec/sasquatch); native and private helper recipes |
| E2fsprogs 1.47.3, U-Boot Tools 2025.01, DTC 1.6.0 | [E2fsprogs](https://github.com/tytso/e2fsprogs), [U-Boot](https://github.com/u-boot/u-boot), [DTC](https://git.kernel.org/pub/scm/utils/dtc/dtc.git/) |
| SRecord 1.64, ARM Binutils 2.44, GNU Binutils 2.45.1 | [SRecord](https://srecord.sourceforge.net/), [GNU Binutils](https://www.gnu.org/software/binutils/) |
| 7-Zip 26.06, Zstandard 1.5.7, LZ4 1.10.0 | [7-Zip](https://www.7-zip.org/), [Zstandard](https://github.com/facebook/zstd), [LZ4](https://github.com/lz4/lz4) |
| DMG2IMG, Apple LZFSE, UEFIExtract 0.40.0, Extract-XISO 2.7.1, vmlinux-to-elf 1.4.0 | [DMG2IMG](https://vu1tur.eu.org/tools/), [LZFSE](https://github.com/lzfse/lzfse), [UEFITool](https://github.com/LongSoft/UEFITool), [Extract-XISO](https://github.com/XboxDev/extract-xiso), [vmlinux-to-elf](https://github.com/marin-m/vmlinux-to-elf); V62–V63 exact source and build provenance |
| Hexedit 1.2.13, GNU Nano 8.7, GNU Diffutils 3.12, file | [Hexedit](https://github.com/pixel/hexedit), [Nano](https://www.nano-editor.org/), [Diffutils](https://www.gnu.org/software/diffutils/), [file](https://www.darwinsys.com/file/) |

The actual boot package inventory is
[guest/opfs/fast-boot/order.lst](guest/opfs/fast-boot/order.lst);
optional command-to-TCZ mapping is
[guest/opfs/fast-boot/commands.tsv](guest/opfs/fast-boot/commands.tsv).
These include libraries and packages beyond the visible tool cards. The
ISO also retains desktop and private extractor dependencies. An exhaustive
release inventory must include every archive under the ISO's `cde/optional/`,
including lazy and desktop-only extensions, and the base initramfs contents,
not just the CLI startup list.
