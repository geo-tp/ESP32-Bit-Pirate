// Curated, complete command workflows. Exact help from the pinned guest is
// kept separately: individual flags are not executable command templates.
import {installedHelp} from './installed-help.js';

const group=(title,commands)=>({title,commands});
const toolBadges={
 linux:['Local shell'],
 microcom:['Bit Pirate CLI','USB-UART','Built-in'],
 picocom:['USB-UART','Session logging','Loads on first use'],
 mbpoll:['Modbus RTU','RS-485 / UART','Loads on first use'],
 gzip:['Lossless compression','Built-in'],
 zstd:['Lossless compression','Loads on first use'],
 lrzsz:['XMODEM / YMODEM / ZMODEM','Serial USB','Loads on first use'],
 flashrom:['SERPROG only','Match USB baud · 8N1','sudo'],
 sigrok:['Serial SUMP / OLS','115200 · 8N1','Loads on first use'],
 esp32:['ESPflash 4.7.0','esptool 4.11.0','Loads on first use'],
 stm32flash:['Manual bootloader','57600 · 8E1'],
 avrdude:['Bit Pirate AVR ISP','Serial programmer','Loads on first use'],
 bossa:['Serial SAM-BA','Manual bootloader'],
 lirc:['IR Toy adapter','115200 · 8N1'],
 binwalk:['Native Rust','Offline','Loads on first use'],
 tsk:['Raw filesystem images','Offline','Loads on first use'],
 'apple-images':['DMG / LZFSE','Loads on first use'],
 uefi:['Native extractor','Loads on first use'],
 xiso:['Xbox XDVDFS images','Loads on first use'],
 kernel:['Embedded kernel symbols','Loads on first use'],
 openocd:['Embedded debugging','Serial Bit Pirate adapter','Loads on first use'],
 jffs2:['Local flash images','Loads on first use'],
 yaffs:['YAFFS2 images','Offline','Loads on first use'],
 spiffs:['ESP32 / ESP8266','Local images','Loads on first use'],
 cramfs:['Compressed read-only images','Loads on first use'],
 ubi:['UBI / UBIFS images','Offline extraction','Loads on first use'],
 mtools:['FAT12 / FAT16 / FAT32','Local images','Loads on first use'],
 gdb:['Multiarchitecture','Local ELF files','Loads on first use'],
 photorec:['Raw dumps','Read-only source','Loads on first use'],
 squashfs:['Local images','Sasquatch fallback'],
 e2fsprogs:['ext2 / ext3 / ext4','Local images'],
 uboot:['Legacy / FIT'],
 dtc:['DTS / DTB'],
 srecord:['HEX / SREC / BIN'],
 'arm-binutils':['ARM / Thumb','Loads on first use'],
 binutils:['ELF / x86'],
 hexedit:['Terminal editor'],
 '7zip':['Archives','Offline','Loads on first use'],
 lz4:['Lossless compression']
};
const tool=(id,label,title,category,website,description,groups,projects)=>({id,label,title,category,website,description,groups,projects,badges:toolBadges[id]||[]});
const esp='--port /dev/ttyS1 --baud 115200 --before no-reset --after no-reset';
const espTool='esptool --port /dev/ttyS1 --baud 115200 --before no_reset --after no_reset';
const avr='avrdude -p PART -c SERIAL_PROGRAMMER -P /dev/ttyS1 -b BAUD';
const bpAvr='avrdude -c buspirate -P /dev/ttyS1 -p PART -x spifreq=1';
const stm='stm32flash -b 57600 -m 8e1';
const bossa='bossac --port=/dev/ttyS1 --usb-port=0';
const prog='sudo flashrom -p serprog:dev=/dev/ttyS1:115200';
const bpProg='sudo flashrom -p serprog:dev=/dev/ttyS1:921600,spispeed=4M';

export const tools=[
 tool('linux','Linux','Linux shell','System & utilities','https://busybox.net/',
  'Manage files, inspect binary data, search logs, verify checksums and monitor Linux resources.',[
   group('Workspace',[
    ['pwd','Show the current directory.'],['ls -lah ~/share','List shared files and sizes.'],['cd ~/share','Go to the shared folder.'],['df -h','Show filesystem space.'],['free -m','Show memory usage.'],['uname -a','Show Linux kernel and architecture.'],['date','Display the guest clock.']
   ]),
   group('Local files',[
    ['mkdir -p DIRECTORY','Create a directory.'],
    ['cp INPUT OUTPUT','Copy a local file.'],
    ['mv INPUT OUTPUT','Move or rename a file.'],
    ['rm -i FILE','Delete a local file; confirm first.'],
    ['du -h DIRECTORY','Show disk usage.'],
    ['wc -c FILE','Show exact file size in bytes.'],
    ['find . -type f','List files recursively from the current directory.'],
    ['find DIRECTORY -type f -name "NAME"','Find files matching a name or wildcard pattern.']
   ]),
   group('Binary data & integrity',[
    ['hexdump -C FILE','Display hexadecimal bytes and ASCII.'],
    ['strings FILE','Find readable text embedded in a binary.'],
    ['strings -n 8 FILE','Show printable strings of at least eight characters.'],
    ['dd if=FILE of=OUTPUT bs=1 skip=OFFSET count=LENGTH','Copy LENGTH bytes at OFFSET to a separate file.'],
    ['split -b SIZE FILE OUTPUT','Split a file into chunks with OUTPUT as the prefix (e.g. SIZE=16M).'],
    ['cat FILE1 FILE2 > OUTPUT','Join two files in order; choose a different output file.'],
    ['openssl dgst -sha256 FILE','Calculate a SHA-256 checksum with OpenSSL.'],
    ['md5sum FILE','Calculate MD5 for compatibility or file comparison.'],
    ['sha1sum FILE','Calculate SHA-1 for compatibility or file comparison.'],
    ['cksum FILE','Calculate a CRC checksum and byte count.']
   ]),
   group('Read & search text',[
    ['cat FILE','Print a text file.'],
    ['less FILE','Browse a text file; press q to exit.'],
    ['head -n COUNT FILE','Show the first COUNT lines.'],
    ['tail -n COUNT FILE','Show the last COUNT lines.'],
    ['tail -f FILE','Follow a growing log; Ctrl+C to exit.'],
    ['grep -inF "VALUE" FILE','Search literal text, ignoring case; show line numbers.'],
    ['grep -rnF "VALUE" DIRECTORY','Search literal text in files under DIRECTORY.'],
    ['sort FILE | uniq -c','Count repeated lines after sorting.']
   ]),
   group('Native archives & compression',[
    ['tar -cf ARCHIVE.tar DIRECTORY','Archive a directory without compression.'],
    ['tar -tf ARCHIVE.tar','List archive contents.'],
    ['tar -xf ARCHIVE.tar -C DIRECTORY','Extract to an existing output directory.'],
    ['xz -dc FILE > OUTPUT','Decompress XZ without changing the source.'],
    ['lzma -dc FILE > OUTPUT','Decompress LZMA without changing the source.'],
    ['bzip2 -dc FILE > OUTPUT','Decompress bzip2 without changing the source.']
   ]),
   group('System & diagnostics',[
    ['ps','List guest processes.'],
    ['top','Monitor CPU, memory and processes; q to exit.'],
    ['uptime','Show how long Linux has been running.'],
    ['dmesg | tail -n 40','Show recent guest kernel messages.'],
    ['lsmod','List guest kernel modules.'],
    ['lsof','List open guest files and devices.'],
    ['stty size','Show terminal size in rows and columns.'],
    ['stty sane; reset','Restore terminal modes after an interrupted interactive app; keep VM files.'],
    ['ifconfig -a','List interfaces inside the VM, not on the host.'],
    ['netstat -x','List guest UNIX sockets without IPv6 warnings.'],
    ['netstat -rn','Display the guest routing table; not host networking.']
   ]),
   group('BusyBox help',[
    ['busybox --list','List installed BusyBox commands.'],
    ['busybox COMMAND --help','Display help for an installed BusyBox command.']
   ])
 ]),
 tool('microcom','Microcom','Microcom','System & utilities','https://busybox.net/',
  'Serial terminal for Bit Pirate CLI and USB-UART devices. Match USB settings; Ctrl+X exits.',[
   group('Bit Pirate CLI · USB-UART bridge',[
    ['microcom -s 115200 /dev/ttyS1','Normal Bit Pirate CLI or USB-UART bridge. USB 115200, 8N1; Ctrl+X: exit.'],
    ['busybox microcom --help','Show serial terminal options and exit keys.'],
    ['microcom -s BAUD /dev/ttyS1','USB-UART: match target BAUD and USB settings. Ctrl+X before switching tools.']
   ]),
   group('Session options',[
    ['microcom -s 115200 -t 30000 /dev/ttyS1','Exit after 30 seconds with no input or serial data.'],
    ['microcom -s BAUD -d DELAY_MS /dev/ttyS1','Optional wait between bytes; match device settings.']
   ])
 ]),
 tool('picocom','Picocom','Picocom 3.1','System & utilities','https://github.com/npat-efault/picocom',
  'Configurable serial terminal with local echo and file logging. Ctrl+A then Ctrl+X exits.',[
   group('Bit Pirate CLI · USB-UART bridge',[
    ['picocom -b 115200 /dev/ttyS1','Normal CLI or USB-UART. Match USB 115200, 8N1.'],
    ['picocom -b BAUD /dev/ttyS1','Match USB speed. Press Ctrl+A then Ctrl+X to exit.'],
    ['picocom --help','Print all serial terminal options.']
   ]),
   group('Session options',[
    ['picocom -b 115200 --echo /dev/ttyS1','Enable local echo if the remote device does not echo.'],
    ['picocom -b 115200 --logfile SESSION.log /dev/ttyS1','Record received bytes to a local log file.'],
    ['picocom -b 19200 --parity e --databits 8 --stopbits 1 /dev/ttyS1','Use 19200, 8E1; match the USB settings.'],
    ['picocom -b 9600 --parity n --databits 8 --stopbits 2 /dev/ttyS1','Use 9600, 8N2; match the USB settings.']
   ])
 ]),
 tool('lrzsz','Lrzsz','Lrzsz · X/Y/ZMODEM','Hardware','https://ohse.de/uwe/software/lrzsz.html',
  'Transfer files using XMODEM, YMODEM or ZMODEM. Match protocol and USB baud (8N1); close other serial tools.',[
   group('XMODEM',[
    ['modem-transfer send-x 115200 FILE','Send using 128-byte XMODEM blocks. Start receive on the peer.'],
    ['modem-transfer send-x1k 115200 FILE','Send using XMODEM-1K blocks. Peer must support 1K.'],
    ['modem-transfer recv-x 115200 FILE','Receive to a new folder in ~/share. XMODEM may pad the final block.']
   ]),
   group('YMODEM',[
    ['modem-transfer send-y 115200 FILE','Send using YMODEM with filename and size.'],
    ['modem-transfer recv-y 115200','Receive to a new folder in ~/share.']
   ]),
   group('ZMODEM',[
    ['modem-transfer send-z 115200 FILE','Send using ZMODEM, with control-byte escaping.'],
    ['modem-transfer recv-z 115200','Receive to a new folder in ~/share; protect existing files.']
   ]),
   group('Native tools & help',[
    ['sz --version','Show the installed sender version.'],
    ['sz --help','Print sender options (sx / sb / sz).'],
    ['rz --help','Print receiver options (rx / rb / rz).']
   ])
 ]),
 tool('mbpoll','mbpoll','mbpoll 1.5.4','Hardware','https://github.com/epsilonrt/mbpoll',
  'Read Modbus RTU coils and registers over serial. Match device address, baud and framing; close other serial tools.',[
   group('Modbus RTU · read once',[
    ['mbpoll -m rtu -a ADDRESS -b 19200 -P even -d 8 -s 1 -t 4 -r REGISTER -c COUNT -1 /dev/ttyS1','Read holding registers (FC03). USB 19200, 8E1.'],
    ['mbpoll -m rtu -a ADDRESS -b 19200 -P even -d 8 -s 1 -t 3 -r REGISTER -c COUNT -1 /dev/ttyS1','Read input registers (FC04). USB 19200, 8E1.'],
    ['mbpoll -m rtu -a ADDRESS -b 19200 -P even -d 8 -s 1 -t 0 -r REGISTER -c COUNT -1 /dev/ttyS1','Read coils (FC01). USB 19200, 8E1.'],
    ['mbpoll -m rtu -a ADDRESS -b 19200 -P even -d 8 -s 1 -t 1 -r REGISTER -c COUNT -1 /dev/ttyS1','Read discrete inputs (FC02). USB 19200, 8E1.']
   ]),
   group('Addressing & framing',[
    ['mbpoll -m rtu -a ADDRESS -b 9600 -P none -d 8 -s 2 -t 4 -r REGISTER -c COUNT -1 /dev/ttyS1','Read holding registers with 9600, 8N2. Match USB settings.'],
    ['mbpoll -m rtu -a ADDRESS -b 9600 -P none -d 8 -s 1 -t 4:hex -0 -r OFFSET -c COUNT -1 /dev/ttyS1','Display holding registers in hex, using zero-based offsets. USB 9600, 8N1.'],
    ['mbpoll -m rtu -a ADDRESS -b 19200 -P even -d 8 -s 1 -t 4 -r REGISTER -c COUNT -l 1000 /dev/ttyS1','Poll holding registers every second. Ctrl+C exits.']
   ]),
   group('Help',[
    ['mbpoll -V','Show installed version.'],
    ['mbpoll -h','Print supported options.']
   ])
 ]),
 tool('flashrom','Flashrom','Flashrom 1.3.0','Hardware','https://flashrom.org/',
  'Identify, read, verify and program SPI flash. Select Bit Pirate SERPROG or a compatible programmer; match USB baud.',[
   group('Bit Pirate SERPROG · 921600 baud',[
    [bpProg+' -V','Probe with SPI at 4 MHz. Set USB to 921600 baud, 8N1.'],
    [bpProg+' -r BACKUP.bin','Read SPI flash at 4 MHz. Match USB 921600 baud, 8N1.']
   ]),
   group('Identify & inspect',[
    ['flashrom --version','Show the installed version.'],['flashrom --help','Print all options.'],['flashrom --list-supported','List supported flash chips.'],[prog,'Probe at USB 115200 baud, 8N1. Exit other serial tools first.'],[prog+' --flash-name','Report the detected flash chip name.'],[prog+' --flash-size','Report the detected flash size in bytes.']
   ]),
   group('Read & verify',[
    [prog+' -r BACKUP.bin','Read flash to a local backup.'],[prog+' -v FIRMWARE.bin','Verify flash against a local image.']
   ]),
   group('Program & erase',[
    [prog+' -w FIRMWARE.bin','Back up first. Write the compatible image and verify automatically.'],[prog+' -E','Erase the selected flash chip. Destructive; confirm the chip and preserve a backup first.']
   ])
 ]),
 tool('sigrok','Sigrok CLI','Sigrok CLI 0.7.2','Hardware','https://sigrok.org/wiki/Main_Page',
  'Capture logic signals, decode protocols and export samples. Use Bit Pirate SUMP or a compatible OLS device.',[
   group('Discovery & options',[
    ['sigrok-cli --version','Show installed versions and libraries.'],['sigrok-cli --help','Print all options.'],['sigrok-cli --list-supported','List drivers, formats and decoders.'],['sigrok-cli --list-serial','List guest serial ports.'],['sigrok-cli -d ols:conn=/dev/ttyS1:serialcomm=115200/8n1 --scan','Discover Bit Pirate SUMP or OLS. USB 115200 baud, 8N1.']
   ]),
   group('Capture & save',[
    ['sigrok-cli -d ols:conn=/dev/ttyS1:serialcomm=115200/8n1 -c samplerate=1m --samples 100000 -o CAPTURE.sr','Bit Pirate SUMP example: 1 MHz, 100000 samples; subject to device limits.'],
    ['sigrok-cli -d ols:conn=/dev/ttyS1:serialcomm=115200/8n1 -c samplerate=RATE -C CHANNELS --samples COUNT -o CAPTURE.sr','Capture COUNT samples. Select a supported rate and channels.'],['sigrok-cli -d ols:conn=/dev/ttyS1:serialcomm=115200/8n1 --time MS -o CAPTURE.sr','Capture for MS milliseconds, if supported by the device.']
   ]),
   group('Offline analysis & export',[
    ['sigrok-cli -P DECODER --show','Show decoder options and required channel mapping.'],['sigrok-cli -i CAPTURE.sr -P DECODER','Decode a saved capture. Set the required decoder channels.'],['sigrok-cli -i CAPTURE.sr -O csv -o CAPTURE.csv','Export an existing capture to CSV.'],['sigrok-cli -i CAPTURE.sr -O vcd -o CAPTURE.vcd','Export digital traces to VCD.']
   ])
 ]),
 tool('esp32','ESP32','ESP32 / ESP8266','Hardware','https://github.com/esp-rs/espflash',
  'Inspect and flash ESP chips. Prefer native ESPflash for speed; esptool also supports ESP8266. Manual bootloader/reset · USB 115200, 8N1.',[
   group('ESPflash · Connect & identify',[
    ['espflash --version','Show the installed version.'],['espflash --help','List all subcommands.'],['espflash list-ports --list-all-ports','List available guest serial ports.'],['espflash board-info '+esp,'Read information from a compatible device in its serial bootloader.']
   ]),
   group('ESPflash · Read & check',[
    ['espflash read-flash '+esp+' ADDRESS SIZE BACKUP.bin','Back up the confirmed ADDRESS and SIZE to a binary.'],['espflash checksum-md5 '+esp+' ADDRESS SIZE','Calculate the target flash region checksum.']
   ]),
   group('ESPflash · Program & erase',[
    ['espflash flash '+esp+' APP.elf','Program ELF and boot image. Confirm target and partition layout.'],['espflash write-bin '+esp+' ADDRESS FIRMWARE.bin','Program raw binary at the confirmed target address. Changes flash.'],['espflash erase-region '+esp+' ADDRESS SIZE','Erase a specified region. Destructive; back up and confirm the range.'],['espflash erase-flash '+esp,'Erase all flash on the connected target. Destructive.'],['espflash erase-parts '+esp+' --partition-table PARTITIONS.csv LABEL','Erase a named partition only after confirming the actual layout and label. Destructive.']
   ]),
   group('ESPflash · Serial & local image tools',[
    ['espflash monitor --port /dev/ttyS1 --monitor-baud 115200 --non-interactive --no-reset','Monitor the compatible serial device without automatic reset.'],['espflash save-image --chip CHIP APP.elf APP.bin','Generate a local binary application image for the selected ESP chip from an ELF.'],['espflash save-image --help','Review boot image, merge and format options.'],['espflash partition-table PARTITIONS.csv','Inspect an ESP-IDF partition table.'],['espflash partition-table --to-binary -o PARTITIONS.bin PARTITIONS.csv','Convert CSV partition table to binary.'],['espflash partition-table --to-csv -o PARTITIONS.csv PARTITIONS.bin','Convert binary partition table to CSV.']
   ]),
   group('esptool · Connect & identify',[
    ['esptool version','Show the installed version.'],
    ['esptool --help','List all commands and supported chips.'],
    [espTool+' flash_id','Read chip and flash identification.'],
    [espTool+' read_mac','Read the target MAC address.'],
    ['esptool --chip esp8266 --port /dev/ttyS1 --baud 115200 --before no_reset --after no_reset chip_id','Identify an ESP8266 in its serial bootloader.']
   ]),
   group('esptool · Read & verify',[
    [espTool+' read_flash ADDRESS SIZE OUTPUT','Read a confirmed flash range to a local file.'],
    [espTool+' verify_flash ADDRESS FILE','Compare a local binary against flash.'],
    [espTool+' read_flash_status','Read SPI flash status registers.']
   ]),
   group('esptool · Program & erase',[
    [espTool+' write_flash ADDRESS FILE','Program a local image at a confirmed address. Back up first.'],
    [espTool+' erase_region ADDRESS SIZE','Erase a confirmed flash region. Destructive.'],
    [espTool+' erase_flash','Erase all flash on the connected target. Destructive.']
   ]),
   group('esptool · Offline image tools',[
    ['esptool --chip CHIP image_info FILE','Inspect image header, segments and checksum.'],
    ['esptool --chip CHIP elf2image -o OUTPUT FILE','Convert a compatible ESP application ELF to a binary image.'],
    ['esptool --chip CHIP merge_bin -o OUTPUT ADDRESS FILE','Create a merged local binary; append additional address/file pairs as needed.'],
    ['esptool merge_bin --help','Review formats, alignment and output options.']
   ])
 ],[{label:'ESPflash',url:'https://github.com/esp-rs/espflash'},{label:'esptool',url:'https://github.com/espressif/esptool'}]),
 tool('stm32flash','STM32Flash','STM32Flash 0.7','Hardware','https://sourceforge.net/p/stm32flash/wiki/Home/',
  'Identify, read and program STM32 devices via the UART bootloader. Bit Pirate USB-UART · 57600, 8E1.',[
   group('Identify',[
    ['stm32flash -h','Print usage.'],[stm+' /dev/ttyS1','Identify the connected STM32 bootloader.']
   ]),
   group('Read & verify',[
    [stm+' -r BACKUP.bin /dev/ttyS1','Read flash to a local backup.'],[stm+' -S ADDRESS:LENGTH -r RANGE.bin /dev/ttyS1','Read a confirmed address range.'],[stm+' -C /dev/ttyS1','Calculate flash CRC using the bootloader.']
   ]),
   group('Program & erase',[
    [stm+' -w FIRMWARE.bin -v /dev/ttyS1','Program the compatible image and verify. Changes flash.'],[stm+' -o /dev/ttyS1','Erase flash only. Destructive; confirm and back up first.'],[stm+' -R /dev/ttyS1','Request a software reset from a supported target.']
   ])
 ]),
 tool('avrdude','AVRDUDE','AVRDUDE 8.3','Hardware','https://github.com/avrdudes/avrdude',
  'Read, verify and program AVR microcontrollers. Use Bit Pirate AVRDUDE or a compatible serial programmer.',[
   group('Bit Pirate AVR ISP · Bus Pirate protocol',[
    ['avrdude -c buspirate -P /dev/ttyS1 -p m328p -v -x spifreq=1','Identify an ATmega328P. USB 115200, 8N1; SPI 125 kHz.'],
    [bpAvr+' -A -U "flash:r:BACKUP.hex:i"','Read the selected AVR flash using the Bit Pirate adapter.'],
    [bpAvr+' -U "flash:v:FIRMWARE.hex:i"','Verify the selected AVR flash against an Intel HEX file.'],
    [bpAvr+' -U "flash:w:FIRMWARE.hex:i"','Program and verify a local image; back up the target first.']
   ]),
   group('Configuration & identify',[
    ['avrdude --help','Print all options.'],['avrdude --version','Show the installed version.'],["avrdude -p '?'","List known AVR parts."],["avrdude -c '?'","List known programmer definitions."],[avr+' -v','Identify the connected AVR and programmer with verbose output.']
   ]),
   group('Read & verify',[
    [avr+' -A -U "flash:r:BACKUP.hex:i"','Read flash into Intel HEX without trimming trailing empty data.'],[avr+' -U "flash:v:FIRMWARE.hex:i"','Verify flash against an Intel HEX image.'],[avr+' -U "eeprom:r:EEPROM.hex:i"','Back up EEPROM.'],[avr+' -U "eeprom:v:EEPROM.hex:i"','Verify EEPROM.']
   ]),
   group('Program & erase',[
    [avr+' -U "flash:w:FIRMWARE.hex:i"','Write and verify Intel HEX. May erase chip.'],[avr+' -U "eeprom:w:EEPROM.hex:i"','Program EEPROM from the correct local image. Changes data.'],[avr+' -e','Explicit chip erase. Destructive; verify part and back up first.'],[avr+' -t','Open interactive terminal mode; use help for device- and memory-specific commands.']
   ])
 ]),
 tool('bossa','BOSSA','BOSSA 1.9.1','Hardware','https://github.com/shumatech/BOSSA',
  'Identify, read and program SAM microcontrollers. Use Bit Pirate USB-UART and manually enter the SAM-BA bootloader.',[
   group('Identify & inspect',[
    ['bossac --help','Print usage and version.'],[bossa+' --info','Display supported SAM device information.'],['bossash','Open interactive BOSSA shell; type help, then exit to quit.']
   ]),
   group('Read & verify',[
    [bossa+' --read=SIZE BACKUP.bin','Read the selected number of bytes to local storage.'],[bossa+' --verify FIRMWARE.bin','Verify flash against a matching local image.']
   ]),
   group('Program & erase',[
    [bossa+' --write --verify FIRMWARE.bin','Program and verify a compatible image. Changes flash.'],[bossa+' --offset=OFFSET --write --verify FIRMWARE.bin','Program at a known flash-relative aligned offset.'],[bossa+' --erase','Erase flash, destructive. Confirm and preserve a backup first.']
   ])
 ]),
 tool('lirc','LIRC','LIRC 0.10.2','Hardware','https://www.lirc.org/',
  'Capture and decode infrared signals with LIRC. Use Bit Pirate IR Toy · USB 115200, 8N1.',[
   group('Discover & capture',[
    ['mode2 --version','Show the installed version.'],['mode2 --help','Print capture options.'],['lirc-lsplugins -l','List installed plugins and load state.'],['mode2 --driver irtoy --device /dev/ttyS1','Display raw timings from Bit Pirate IR Toy or compatible receiver.'],['irrecord --driver irtoy --device /dev/ttyS1 REMOTE.conf','Record a local LIRC configuration for a compatible remote.']
   ]),
   group('Daemon & clients',[
    ["lircd --help", "Show configuration, device and socket options."],
    ["lircd --nodaemon --driver irtoy --device /dev/ttyS1 --output \"$HOME/lircd.sock\" --pidfile \"$HOME/lircd.pid\" \"$HOME/share/REMOTE.conf\" &", "Start LIRC with a valid config. Stop it before switching USB mode."],
    ["irw \"$HOME/lircd.sock\"", "Display decoded events from the local daemon. Exit with Ctrl+C."],
    ["irsend --device=\"$HOME/lircd.sock\" LIST REMOTE", "List buttons defined for the selected configured remote."],
    ["irsend --device=\"$HOME/lircd.sock\" SEND_ONCE REMOTE BUTTON", "Send one configured infrared command to your compatible device."],
    ["irsend --help", "Show infrared send commands."],
    ["irrecord --help", "Show recording options."]
   ])
 ]),
 tool('openocd','OpenOCD','OpenOCD 0.12.0','Hardware','https://openocd.org/',
  'Debug embedded targets over SWD or JTAG. Use Bit Pirate OpenOCD, reconnect USB at 115200, 8N1 and match target configuration.',[
   group('Bit Pirate OpenOCD adapter', [
    ['openocd -f interface/buspirate.cfg -c "buspirate port /dev/ttyS1; transport select swd" -f target/stm32f1x.cfg','SWD example for STM32F1. Replace the target config for your board.'],
    ['openocd -f interface/buspirate.cfg -c "buspirate port /dev/ttyS1; transport select jtag" -f target/stm32f1x.cfg','JTAG example for STM32F1. Match the target and wiring.']
   ]),
   group('Options & configuration',[
    ['openocd --version','Show the installed version.'],['openocd --help','Print command-line options.'],
    ['openocd -c "help" -c "shutdown"','List available configuration commands.'],
    ['find /opt/openocd/share/scripts -name "*.cfg"','List bundled configuration files after first use.']
   ])
 ]),
 tool('gdb','GDB','GNU GDB Multiarch 17.2','Firmware & files','https://sourceware.org/gdb/',
  'Inspect ELF symbols, disassemble code and debug compatible x86 Linux or embedded targets. CLI only; no Python or simulator.',[
   group('Start & inspect',[
    ['gdb --version','Show the installed version.'],['gdb --help','Print command-line options.'],
    ['gdb FILE','Open a local executable or ELF with debug symbols.'],
    ['gdb -q -batch -ex "info files" FILE','Print file and section information without executing the program.'],
    ['gdb -q -batch -ex "info functions" FILE','List known function symbols.'],
    ['gdb -q -batch -ex "info sources" FILE','List source files recorded in debug information.']
   ]),
   group('Interactive debugging',[
    ['gdb -nx -q FILE','Open GDB on a local executable. Inside GDB: help, break main, run, next, backtrace, quit.'],
    ['gdb -q -ex "show architecture" FILE','Show the selected target architecture.']
   ])
 ]),
 tool('binwalk','Binwalk','Binwalk 3.1.0','Firmware & files','https://github.com/ReFirmLabs/binwalk',
  'Analyze firmware and binary images to locate embedded filesystems, archives and compressed data. Extract supported formats.',[
   group('Scan & report',[
    ['binwalk --version','Show the installed version.'],['binwalk --help','Print all options.'],['binwalk --list','List signatures and requested extractors; some specialised helpers are not bundled.'],['binwalk FILE','Analyze a local binary.'],['binwalk --entropy FILE','Plot entropy and save a PNG.'],['binwalk --log REPORT.json FILE','Save a JSON scan report.']
   ]),
   group('Extract',[
    ['binwalk --extract FILE','Extract supported content into extractions/. See the extraction support note.'],['binwalk --extract --matryoshka FILE','Recursively extract; check available VM space.'],['binwalk --extract -C OUTPUT FILE','Extract to a custom directory.']
   ])
 ]),
 tool('tsk','Sleuth Kit','The Sleuth Kit 4.15.0','Firmware & files','https://www.sleuthkit.org/sleuthkit/',
  'Examine partitions, filesystem metadata and file contents; recover files from raw disk images.',[
   group('Inspect image',[
    ['tsk_recover -V','Show the installed version.'],['img_stat -i raw FILE','Describe a raw disk image.'],['mmls -i raw FILE','List partitions and starting sectors.'],['fsstat -i raw FILE','Inspect a standalone filesystem.'],['fsstat -i raw -o OFFSET FILE','Inspect a partition at its starting sector.'],['fls -r -p -i raw FILE','List filesystem entries recursively.'],['fls -r -p -i raw -o OFFSET FILE','List files in a partition.'],['istat -i raw FILE INDEX','Inspect inode metadata.']
   ]),
   group('Recover files',[
    ['tsk_recover -i raw -a FILE OUTPUT','Recover allocated files into a new directory.'],['tsk_recover -i raw -e FILE OUTPUT','Recover allocated and unallocated files.'],['tsk_recover -i raw -a -o OFFSET FILE OUTPUT','Recover allocated files from a partition.'],['icat -i raw FILE INDEX > OUTPUT','Copy a file by inode to a new file.'],['icat -i raw -o OFFSET FILE INDEX > OUTPUT','Copy one file from a partition.']
   ])
 ]),
 tool('apple-images','DMG / LZFSE','DMG2IMG · LZFSE','Firmware & files','https://github.com/lzfse/lzfse',
  'Convert supported Apple disk images and compress or decompress LZFSE streams.',[
   group('DMG images',[
    ['dmg2img -i FILE -o OUTPUT','Convert a supported DMG to a raw image.'],['dmg2img -l FILE','List image partitions.']
   ]),
   group('LZFSE compression',[
    ['lzfse -encode -i FILE -o OUTPUT','Compress a file using LZFSE.'],['lzfse -decode -i FILE -o OUTPUT','Decompress an LZFSE stream.'],['lzfse -h','Show command help.']
   ])
 ]),
 tool('uefi','UEFIExtract','UEFIExtract 0.40.0','Firmware & files','https://github.com/LongSoft/UEFITool',
  'Analyze UEFI firmware volumes and capsules; extract embedded sections and generate reports.',[
   group('Analyze & extract',[
    ['uefiextract -v','Show version information.'],['uefiextract -h','Show supported modes.'],['uefiextract FILE report','Generate a firmware structure report.'],['uefiextract FILE all','Extract all parsed items into FILE.dump.'],['uefiextract FILE dump','Extract without generating the report.'],['uefiextract FILE guids','Generate the GUID index.']
   ])
 ]),
 tool('xiso','Extract-XISO','Extract-XISO 2.7.1','Firmware & files','https://github.com/XboxDev/extract-xiso',
  'List, extract and create Xbox XDVDFS (XISO) disc images.',[
   group('Inspect & extract',[
    ['extract-xiso -v','Show version information.'],['extract-xiso -l FILE','List files in a local XISO image.'],['extract-xiso -x -d OUTPUT FILE','Extract the image into a new directory.'],['extract-xiso -m -c DIRECTORY OUTPUT','Create a new XISO without modifying executable contents.']
   ])
 ]),
 tool('kernel','Kernel to ELF','vmlinux-to-elf 1.4.0','Firmware & files','https://github.com/marin-m/vmlinux-to-elf',
  'Convert supported Linux kernels with embedded symbols into analyzable ELF files.',[
   group('Kernel analysis',[
    ['vmlinux-to-elf -V','Show the installed version.'],['vmlinux-to-elf FILE OUTPUT','Recover kernel symbols and create an ELF file.'],['kallsyms-finder FILE --output OUTPUT','Save the embedded symbol table.'],['vmlinuz-decompressor FILE OUTPUT','Decompress a packed Linux kernel.'],['readelf -h FILE','Inspect the recovered ELF header.'],['readelf -Ws FILE','List the recovered ELF symbols.']
   ])
 ]),
 tool('photorec','PhotoRec','PhotoRec 7.2','Firmware & files','https://www.cgsecurity.org/wiki/PhotoRec',
  'Recover lost files by signature from raw dumps, even when the filesystem is damaged.',[
   group('Open & inspect',[
    ['photorec --version','Show the installed version.'],['photorec --help','Print usage.'],
    ['photorec FILE','Open the local image in the recovery menu.'],
    ['photorec /d OUTPUT FILE','Choose an output prefix for recovered files.'],
    ['fidentify FILE','Identify a file using PhotoRec signatures.'],['fidentify --help','Print format identification options.']
   ]),
   group('Recover from an image',[
    ['photorec /d OUTPUT /cmd FILE partition_none,fileopt,everything,enable,wholespace,search','Carve an unpartitioned raw image; saves to OUTPUT.1, OUTPUT.2…'],
    ['photorec /d OUTPUT /cmd FILE partition_none,fileopt,everything,disable,jpg,enable,png,enable,wholespace,search','Recover JPEG and PNG files from an unpartitioned raw image.']
   ])
 ]),
 tool('jffs2','JFFS2','JFFS2 Tools','Firmware & files','https://github.com/onekey-sec/jefferson',
  'Inspect, extract and create JFFS2 filesystem images. Local files only.',[
   group('Inspect & extract',[
    ['jefferson --help','Print extraction options.'],
    ['jffs2dump -l -c FILE','Inspect little-endian filesystem nodes.'],
    ['jffs2dump -b -c FILE','Inspect big-endian filesystem nodes.'],
    ['jefferson FILE -d OUTPUT','Extract an image into a new output directory.'],
    ['binwalk --extract FILE','Scan a local binary and extract recognized filesystems.']
   ]),
   group('Create filesystem images',[
    ['mkfs.jffs2 --help','Review image creation options.'],
    ['mkfs.jffs2 -l -r DIRECTORY -o IMAGE.jffs2','Create a little-endian image from a local directory.'],
    ['mkfs.jffs2 -b -r DIRECTORY -o IMAGE.jffs2','Create a big-endian image from a local directory.']
   ])
 ]),
 tool('yaffs','YAFFS2','YAFFS2 Tools','Firmware & files','https://github.com/Aleph-One-Ltd/yaffs2',
  'List, extract and create little-endian YAFFS2 images with OOB data. No YAFFS1 or raw NAND journal recovery.',[
   group('Inspect & extract',[
    ['unyaffs -V','Show the installed extractor version.'],
    ['unyaffs -tv FILE','List files, folders and metadata without extracting.'],
    ['unyaffs FILE OUTPUT','Extract regular files and directories into a new folder.'],
    ['unyaffs -l 1 FILE OUTPUT','Use 2 KiB NAND pages and 64-byte OOB.'],
    ['unyaffs -l 2 FILE OUTPUT','Use 4 KiB NAND pages and 128-byte OOB.'],
    ['unyaffs -l 3 FILE OUTPUT','Use 8 KiB NAND pages and 256-byte OOB.'],
    ['unyaffs -l 4 FILE OUTPUT','Use 16 KiB NAND pages and 512-byte OOB.']
   ]),
   group('Create filesystem images',[
    ['mkyaffs2image DIRECTORY IMAGE.yaffs','Create a 2 KiB + 64-byte OOB image outside the source directory. Use a new filename.']
   ])
 ]),
 tool('spiffs','SPIFFS','mkspiffs','Firmware & files','https://github.com/igrr/mkspiffs',
  'List, extract and create SPIFFS images. Select the matching build profile and filesystem geometry.',[
   group('ESP32 / ESP-IDF',[
    ['mkspiffs --version','Show the ESP32 build configuration.'],
    ['mkspiffs -l -b 4096 -p 256 FILE','List files in a SPIFFS partition image.'],
    ['mkspiffs -i -b 4096 -p 256 FILE','Visualize allocation and used space.'],
    ['mkspiffs -u OUTPUT -b 4096 -p 256 FILE','Extract files into a new output directory.'],
    ['mkspiffs -c DIRECTORY -b 4096 -p 256 -s 0x80000 IMAGE.spiffs','Create a 512 KiB image; adjust size to match the partition.']
   ]),
   group('ESP8266',[
    ['mkspiffs-esp8266 --version','Show the legacy Arduino ESP8266 profile.'],
    ['mkspiffs-esp8266 -l -b 8192 -p 256 FILE','List files using a common ESP8266 geometry.'],
    ['mkspiffs-esp8266 -u OUTPUT -b 8192 -p 256 FILE','Extract using the ESP8266 layout.'],
    ['mkspiffs-esp8266 -c DIRECTORY -b 8192 -p 256 -s 0x80000 IMAGE.spiffs','Create a 512 KiB ESP8266 image.']
   ]),
   group('Generic SPIFFS',[
    ['mkspiffs-generic --version','Show upstream default configuration.'],
    ['mkspiffs-generic -l -b 4096 -p 256 FILE','List generic SPIFFS files.'],
    ['mkspiffs-generic -u OUTPUT -b 4096 -p 256 FILE','Extract generic SPIFFS files.'],
    ['mkspiffs-generic -c DIRECTORY -b 4096 -p 256 -s 0x80000 IMAGE.spiffs','Create a generic 512 KiB image.']
   ])
 ]),
 tool('cramfs','CramFS','CramFS Tools','Firmware & files','https://docs.kernel.org/filesystems/cramfs.html',
  'Create, inspect and extract compressed read-only filesystem images.',[
   group('Inspect & extract',[
    ['fsck.cramfs --help','Print available options.'],
    ['fsck.cramfs -v FILE','Check the filesystem image.'],
    ['fsck.cramfs --extract=OUTPUT FILE','Extract into a new directory.'],
    ['7z l FILE','List files inside a supported CramFS image.'],
    ['7z x FILE -oOUTPUT -aos','Extract supported CramFS files using 7-Zip.']
   ]),
   group('Create filesystem images',[
    ['mkfs.cramfs --help','Review creation options.'],
    ['mkfs.cramfs -N little DIRECTORY IMAGE.cramfs','Create a little-endian image.'],
    ['mkfs.cramfs -N big DIRECTORY IMAGE.cramfs','Create a big-endian image.']
   ])
 ]),
 tool('ubi','UBI Reader','UBI Reader 0.8.16','Firmware & files','https://github.com/onekey-sec/ubi_reader',
  'Inspect and extract unencrypted UBI/UBIFS images. No journal replay or ECC correction.',[
   group('Inspect & extract',[
    ['ubireader_display_info --help','Print supported image analysis options.'],
    ['ubireader_display_info FILE','Display UBI volume or UBIFS metadata.'],
    ['ubireader_display_info -u FILE','Show UBIFS information inside a UBI image.'],
    ["ubireader_display_blocks \"{'peb_num':[0,1]}\" FILE",'Inspect the first two physical eraseblocks.'],
    ['ubireader_extract_files -o OUTPUT FILE','Extract files into a separate directory.'],
    ['ubireader_extract_images -o OUTPUT FILE','Extract UBIFS volumes as separate image files.'],
    ['ubireader_extract_images -u UBI -o OUTPUT FILE','Extract UBI images from a local dump.'],
    ['binwalk --extract FILE','Extract recognized UBI volumes or UBIFS contents.'],
    ['binwalk --extract --matryoshka FILE','Recursively extract volumes and their recognized files.']
   ])
 ]),
 tool('mtools','Mtools','GNU Mtools 4.0.48','Firmware & files','https://www.gnu.org/software/mtools/',
  'Read, create and modify local FAT images. Use a new filename when formatting.',[
   group('Inspect & extract',[
    ['mdir -i IMAGE ::/','List the root of a FAT image.'],
    ['mdir -i IMAGE ::/DIRECTORY','List a FAT directory.'],
    ['minfo -i IMAGE ::','Show FAT filesystem information.'],
    ['mtype -i IMAGE ::/FILE','Print a file from the FAT image.'],
    ['mcopy -i IMAGE ::/FILE OUTPUT','Extract one file without modifying the image.'],
    ['mcopy -s -i IMAGE ::/DIRECTORY OUTPUT','Copy a FAT directory recursively.']
   ]),
   group('Create & modify a local image',[
    ['mformat -i DISK.img -C -f 1440 ::','Create a new 1.44 MiB FAT12 image.'],
    ['mformat -i DISK.img -C -T 65536 -h 16 -s 63 ::','Create a new 32 MiB FAT16 image.'],
    ['mformat -i DISK.img -C -T 262144 -h 16 -s 63 -F ::','Create a new 128 MiB FAT32 image.'],
    ['mcopy -i IMAGE FILE ::/','Copy a local file into the FAT image.'],
    ['mmd -i IMAGE ::/DIRECTORY','Create a directory in a FAT image.'],
    ['mren -i IMAGE ::/OLD ::/NEW','Rename a file inside the image.'],
    ['mdel -i IMAGE ::/FILE','Delete a named file inside the image; use a copy for experiments.'],
    ['mrd -i IMAGE ::/DIRECTORY','Remove an empty directory from the FAT image.']
   ])
 ]),
 tool('squashfs','SquashFS','SquashFS Tools 4.7.4','Firmware & files','https://github.com/plougher/squashfs-tools',
  'Inspect, extract and create compressed SquashFS images. Use Sasquatch for vendor-modified formats.',[
   group('Inspect',[
    ['unsquashfs -version','Show the installed version.'],['unsquashfs -help-all','Print all extraction and inspection options.'],['mksquashfs -help-all','Print all creation, compression and filtering options.'],['unsquashfs -s IMAGE.sqfs','Inspect superblock metadata.'],['unsquashfs -ll IMAGE.sqfs','List filesystem contents with metadata.']
   ]),
   group('Extract & create',[
    ['unsquashfs -d OUTPUT IMAGE.sqfs','Extract a local SquashFS image to a new directory.'],['unsquashfs -cat IMAGE.sqfs PATH','Print a selected file from an image.'],['mksquashfs DIRECTORY NEW_IMAGE.sqfs -noappend -processors 1','Create SquashFS with one worker. Use a new output name (overwrites).']
   ]),
   group('Sasquatch · vendor-modified filesystems',[
    ['sasquatch -version','Show the installed version.'],
    ['sasquatch -help','Review compression and endian overrides.'],
    ['sasquatch -s FILE','Inspect a non-standard SquashFS superblock.'],
    ['sasquatch -lls FILE','List files and metadata without extraction.'],
    ['sasquatch -d OUTPUT FILE','Try fallback extraction into a new directory.'],
    ['sasquatch -le -d OUTPUT FILE','Force little-endian interpretation if needed.'],
    ['sasquatch -offset OFFSET -d OUTPUT FILE','Extract at a known byte offset in a local image.'],
    ['sasquatch-v4be -s FILE','Inspect a big-endian SquashFS v4 header.'],
    ['sasquatch-v4be -d OUTPUT FILE','Try the separate big-endian v4 extractor.']
   ])
 ],[{label:'SquashFS',url:'https://github.com/plougher/squashfs-tools'},{label:'Sasquatch',url:'https://github.com/onekey-sec/sasquatch'}]),
 tool('e2fsprogs','E2fsprogs','E2fsprogs 1.47.3','Firmware & files','https://github.com/tytso/e2fsprogs',
  'Inspect, check and create ext2/3/4 filesystem images. Modify only a working copy.',[
   group('Inspect & check',[
    ['debugfs -V','Show installed version.'],['dumpe2fs -h IMAGE.ext4','Inspect filesystem metadata.'],["DEBUGFS_PAGER=__none__ debugfs -R 'ls -l' IMAGE.ext4",'List root directory without waiting for a pager.'],["DEBUGFS_PAGER=__none__ debugfs -R 'stat /' IMAGE.ext4",'Inspect the root inode.'],['tune2fs -l IMAGE.ext4','List filesystem parameters.'],['e2label IMAGE.ext4','Read filesystem label.'],['e2fsck -fn IMAGE.ext4','Check without making changes.'],["DEBUGFS_PAGER=__none__ debugfs -R 'cat /PATH' IMAGE.ext4",'Read a file at /PATH inside the image without mounting it.'],["DEBUGFS_PAGER=__none__ debugfs -R \"dump /PATH $HOME/share/OUTPUT\" IMAGE.ext4",'Export an image file to ~/share without mounting.']
   ]),
   group('Create & maintain local copies',[
    ['mke2fs -V','Show installed version.'],['mke2fs -t ext4 NEW_IMAGE.ext4 SIZE','Create a new ext4 image (e.g. SIZE=16M). Never target a device.'],['mke2fs -t ext4 -L LABEL -d DIRECTORY NEW_IMAGE.ext4 SIZE','Create a labeled ext4 image from DIRECTORY. Use a new output file.'],['resize2fs -P IMAGE.ext4','Estimate the minimum filesystem size in blocks, without resizing.'],['resize2fs -h','Review filesystem resizing options before using on a copy.'],['e2image -h','Review metadata image options.']
   ])
 ]),
 tool('uboot','U-Boot Tools','U-Boot Tools 2025.01','Firmware & files','https://github.com/u-boot/u-boot',
  'Inspect and create legacy U-Boot and FIT images. Match the image type and load addresses.',[
   group('Inspect & extract',[
    ['mkimage -V','Show installed version.'],['mkimage -T list','List recognized image type names.'],['mkimage -l IMAGE','List the image header and contents.'],['dumpimage -l IMAGE','List components of a local image.'],['dumpimage -T TYPE -p INDEX -o OUTPUT.bin IMAGE','Extract the specified component of a supported image; verify its type and index.']
   ]),
   group('Create local images',[
    ['mkimage -f INPUT.its OUTPUT.itb','Create a FIT image from a matching local image tree source.'],['mkimage -A ARCH -O linux -T ramdisk -C gzip -a 0 -e 0 -n NAME -d INPUT.gz OUTPUT.uimg','Wrap a gzip ramdisk as a legacy U-Boot image for ARCH.'],['mkenvimage -h','Review U-Boot environment creation options.'],['mkenvimage -s SIZE -o OUTPUT.bin ENV.txt','Create an environment image from key=value text. Confirm SIZE.']
   ])
 ]),
 tool('dtc','Device Tree','Device Tree Compiler 1.6.0','Firmware & files','https://git.kernel.org/pub/scm/utils/dtc/dtc.git/',
  'Convert DTS and DTB device trees, inspect properties and apply overlays to a separate output file.',[
   group('Read & convert',[
    ['dtc --version','Show installed version.'],['dtc -I dtb -O dts -o OUTPUT.dts INPUT.dtb','Decompile a DTB into readable source.'],['dtc -I dts -O dtb -o OUTPUT.dtb INPUT.dts','Compile a local DTS file.'],['fdtdump INPUT.dtb','Display a flattened device tree.'],['fdtget -l INPUT.dtb /','List root subnodes.'],['fdtget -p INPUT.dtb /','List root properties.'],['fdtget -t s INPUT.dtb / compatible','Read the compatible string.'],['fdtget -t x INPUT.dtb /NODE PROPERTY','Read numeric property cells in hexadecimal.'],['dtc -I dtb -O dts -s -o SORTED.dts INPUT.dtb','Decompile and sort nodes and properties for easier text comparison.']
   ]),
   group('Edit a copy & overlay',[
    ['fdtput --help','Review property update options. fdtput changes its input file.'],['cp INPUT.dtb COPY.dtb && fdtput -t s COPY.dtb /NODE PROPERTY VALUE','Change a string property in a separate local copy.'],['dtc -@ -I dts -O dtb -o OVERLAY.dtbo OVERLAY.dts','Compile a device tree overlay with symbol information.'],['fdtoverlay -i BASE.dtb -o OUTPUT.dtb OVERLAY.dtbo','Apply an overlay to a local base tree, writing a separate output.']
   ])
 ]),
 tool('srecord','SRecord','SRecord 1.64','Firmware & files','https://srecord.sourceforge.net/',
  'Convert, compare and combine Intel HEX, Motorola S-record and binary files. Check address gaps before export.',[
   group('Inspect & compare',[
    ['srec_info -VERSion','Show installed version.'],['srec_info FILE -Intel','Inspect Intel HEX ranges.'],['srec_info FILE -Motorola','Inspect Motorola S-record ranges.'],['srec_cmp FILE1 -Intel FILE2 -Intel','Compare Intel HEX data by address.']
   ]),
   group('Convert',[
    ['srec_cat FILE -Intel -o OUTPUT.srec -Motorola','Convert Intel HEX to S-record.'],['srec_cat FILE -Motorola -o OUTPUT.hex -Intel','Convert S-record to Intel HEX.'],['srec_cat FILE -Binary -o OUTPUT.hex -Intel','Convert raw binary to Intel HEX starting at zero.'],['srec_cat FILE -Binary -offset ADDRESS -o OUTPUT.hex -Intel','Convert raw binary into Intel HEX starting at the specified address.'],['srec_cat FILE -Intel -offset - -minimum-addr FILE -Intel -o OUTPUT.bin -Binary','HEX to binary from lowest address. Gaps fill with zeros; check ranges.'],['srec_cat FILE -Intel -crop START END -o RANGE.hex -Intel','Export only a selected address range, with END exclusive; preserves addresses.']
   ])
 ]),
 tool('arm-binutils','ARM Binutils','ARM Binutils 2.44','Firmware & files','https://www.gnu.org/software/binutils/',
  'Disassemble ARM/Thumb code, inspect symbols and convert object files.',[
   group('Inspect ARM/Thumb objects',[
    ['arm-none-eabi-objdump --version','Show installed version.'],['arm-none-eabi-objdump -i','List supported formats.'],['arm-none-eabi-objdump -f FILE','Display ARM object headers.'],['arm-none-eabi-objdump -d FILE','Disassemble code from a local ARM ELF.'],['arm-none-eabi-readelf -h FILE','Show ELF header.'],['arm-none-eabi-readelf -S FILE','List ELF sections.'],['arm-none-eabi-nm -n FILE','List ordered symbols.'],['arm-none-eabi-size -A FILE','Show section sizes.'],['arm-none-eabi-strings -a -t x FILE','List printable strings with hexadecimal offsets.']
   ]),
   group('Convert & locate',[
    ['arm-none-eabi-objcopy -O binary FILE OUTPUT.bin','Convert a local object to binary.'],['arm-none-eabi-addr2line -e FILE ADDRESS','Map an address to source line if debug information exists.']
   ])
 ]),
 tool('binutils','GNU Binutils','GNU Binutils 2.45.1','Firmware & files','https://www.gnu.org/software/binutils/',
  'Inspect ELF headers and symbols, disassemble x86 code and convert object files. Use ARM Binutils for ARM.',[
   group('Inspect binary files',[
    ['readelf --version','Show installed version.'],['readelf -h FILE','Show ELF header.'],['readelf -S FILE','List ELF sections.'],['readelf -l FILE','List program headers.'],['readelf -s FILE','List symbols.'],['readelf -d FILE','Show dynamic section.'],['readelf -n FILE','Show notes.'],['readelf -r FILE','List relocations.'],['objdump -i','List supported formats.'],['objdump -f FILE','Show object headers.'],['strings -a -t x FILE','Find printable strings and offsets.'],['nm -n FILE','List ordered symbols.'],['size -A FILE','Display section sizes.']
   ]),
   group('Convert & archive',[
    ['objcopy -I binary -O ihex FILE OUTPUT.hex','Convert a raw binary to Intel HEX at zero.'],['objcopy -I binary -O ihex --change-addresses ADDRESS FILE OUTPUT.hex','Binary to Intel HEX at ADDRESS; also sets metadata start address.'],['objcopy -I ihex -O binary FILE OUTPUT.bin','Convert Intel HEX to raw binary starting at the lowest data address; inspect gaps first.'],['objcopy -O binary FILE OUTPUT.bin','Convert a local supported ELF to raw binary.'],['ar t ARCHIVE.a','List members of an object archive.']
   ])
 ]),
 tool('hexedit','Hexedit','Hexedit 1.2.13','Firmware & files','https://github.com/pixel/hexedit',
  'Edit a binary file in hex or ASCII. Work on a copy.',[
   group('Inspect & edit',[
    ['hexedit --help','Print usage.'],['hexedit FILE','Open a local file; Tab switches hex/ASCII, Ctrl+X saves and exits.'],['hexedit --color FILE','Open with color.'],['hexedit --maximize FILE','Use the available terminal area.']
   ])
 ]),
 tool('7zip','7-Zip','7-Zip 26.06','System & utilities','https://www.7-zip.org/',
  'List, test, create and extract 7z, ZIP and other supported archives.',[
   group('Inspect & extract',[
    ['7z --help','Print usage.'],['7z l ARCHIVE.zip','List archive contents.'],['7z l -slt ARCHIVE.zip','Display technical archive details.'],['7z t ARCHIVE.zip','Test archive integrity.'],['7z x ARCHIVE.zip -o"OUTPUT" -aos','Extract preserving folders; skip existing files.']
   ]),
   group('Create & update',[
    ['7z a ARCHIVE.7z FILE','Create or update a 7z archive.'],['7z a -tzip ARCHIVE.zip FILE','Create or update a ZIP archive.'],['7z a -tzip ARCHIVE.zip DIRECTORY','Archive an entire local directory.'],['7z u ARCHIVE.7z FILE','Update archive with local files.']
   ])
 ]),
 tool('gzip','Gzip','Gzip / Gunzip','System & utilities','https://busybox.net/',
  'Compress, decompress and check gzip streams with the built-in utilities.',[
   group('Compress',[
    ['gzip --help','Print supported options.'],
    ['gzip -k FILE','Compress to FILE.gz and keep the original file.'],
    ['gzip -c FILE > OUTPUT.gz','Write a separate gzip file and keep the source.']
   ]),
   group('Decompress & verify',[
    ['gzip -dc FILE > OUTPUT','Decompress gzip without changing the source.'],
    ['gunzip -k FILE.gz','Decompress and retain the compressed input.'],
    ['zcat FILE.gz','Print decompressed content to the terminal.'],
    ['gzip -t FILE.gz','Test gzip integrity without extracting.']
   ])
 ]),
 tool('zstd','Zstd','Zstandard 1.5.7','System & utilities','https://github.com/facebook/zstd',
  'Fast lossless compression and decompression. Originals are retained by default.',[
   group('Compress',[
    ['zstd --version','Show the installed version.'],
    ['zstd --help','Print supported command options.'],
    ['zstd FILE','Compress to FILE.zst; keep the original.'],
    ['zstd -19 FILE -o OUTPUT.zst','Use high compression; slower in the VM.'],
    ['zstd -c FILE > OUTPUT.zst','Write a separate compressed file.']
   ]),
   group('Decompress & verify',[
    ['zstd -d FILE -o OUTPUT','Decompress to a new file.'],
    ['unzstd FILE.zst','Decompress and retain the original.'],
    ['zstdcat FILE.zst','Print decompressed content.'],
    ['zstd -t FILE','Test compressed-file integrity.'],
    ['zstd -l FILE','Show frame and size information.']
   ])
 ]),
 tool('lz4','LZ4','LZ4 1.10.0','System & utilities','https://github.com/lz4/lz4',
  'Compress, decompress and verify LZ4 streams.',[
   group('Compress & decompress',[
    ['lz4 -H','Print complete compression and benchmark options.'],['lz4 --version','Show installed version.'],['lz4 --content-size FILE OUTPUT.lz4','Compress and store original size for lz4 --list.'],['lz4 -d FILE OUTPUT','Decompress a local file.'],['lz4cat FILE','Decompress to standard output.']
   ]),
   group('Inspect & verify',[
    ['lz4 -t FILE','Test compressed-file integrity.'],['lz4 --list FILE','Show compressed-file information.']
   ])
 ]),
 tool('diffutils','Diffutils','GNU Diffutils 3.12','System & utilities','https://www.gnu.org/software/diffutils/',
  'Compare local text, binary files and directories.',[
   group('Compare',[
    ['diff --version','Show installed version.'],['diff -u OLD NEW','Compare two text files with context.'],['diff -qr DIR1 DIR2','Report differing files in directory trees.'],['cmp FILE1 FILE2','Report first differing byte or equality.'],['cmp -l FILE1 FILE2','List differing byte positions and octal values.'],['cmp -s FILE1 FILE2','Quiet comparison: exit 0 same, 1 differs, >1 error.'],['diff3 MINE BASE THEIRS','Three-way comparison.'],['sdiff OLD NEW','Side-by-side comparison.']
   ])
 ]),
 tool('file','file','file','System & utilities','https://www.darwinsys.com/file/',
  'Identify file formats by content signatures, even when extensions are missing or misleading.',[
   group('Identify & inspect',[
    ['file --version','Show installed version.'],['file --help','Print options.'],['file FILE','Identify a local file.'],['file -b FILE','Identify without printing the filename.'],['file --mime-type FILE','Show the MIME type.'],['file -z FILE','Try to inspect compressed contents.']
   ])
 ]),
 tool('nano','Nano','GNU Nano 8.7','System & utilities','https://www.nano-editor.org/',
  'Edit local text, scripts and configuration files.',[
   group('Read & edit',[
    ['nano --help','Print usage.'],['nano --version','Show installed version.'],['nano FILE','Open a text file; Ctrl+O saves, Ctrl+X exits.'],['nano --view FILE','View without editing.'],['nano --linenumbers FILE','Open with line numbers.'],['nano +LINE FILE','Open at a specified line.']
   ])
 ]),
 tool('python','Python','Python 3.9','System & utilities','https://www.python.org/',
  'Run local Python scripts, automate file processing and use PySerial for USB-UART. Offline CLI; no Tk GUI.',[
   group('Run & inspect',[
    ['python3.9 --version','Show installed version.'],['python3.9 -h','Print interpreter options.'],['python3.9','Open the interactive interpreter.'],['python3.9 SCRIPT.py','Run a trusted local script.'],['python3.9 -m json.tool INPUT.json','Validate and pretty-print a JSON file.']
   ]),
   group('PySerial 3.5 · USB serial',[
    [`python3 -c 'import serial; print(serial.__version__)'`,'Show the bundled PySerial version.'],
    ['python3 -m serial.tools.list_ports','List guest-visible serial ports; USB bridge uses /dev/ttyS1.'],
    ['python3 -m serial.tools.miniterm /dev/ttyS1 115200','Interactive serial terminal. Match USB 115200, 8N1; Ctrl+] exits.'],
    [`python3 -c 'import serial; s=serial.Serial("/dev/ttyS1",115200,timeout=2); print(s.read(64).hex()); s.close()'`,'Read up to 64 bytes, waiting at most two seconds. Close other serial tools first.']
   ])
 ])
];


// Filter families only: tool identities, individual project links, commands
// and installed-help sections remain independent for rendering and search.
const firmwareFilters=[
 ['binwalk','Binwalk',['binwalk']],
 ['photorec','PhotoRec',['photorec']],
 ['tsk','Sleuth Kit',['tsk']],
 ['squashfs','SquashFS',['squashfs']],
 ['mtools','Mtools',['mtools']],
 ['e2fsprogs','E2fsprogs',['e2fsprogs']],
 ['jffs2','JFFS2',['jffs2']],
 ['yaffs','YAFFS2',['yaffs']],
 ['ubi','UBI Reader',['ubi']],
 ['spiffs','SPIFFS',['spiffs']],
 ['cramfs','CramFS',['cramfs']],
 ['disk-images','Disk images',['apple-images','xiso']],
 ['uefi','UEFIExtract',['uefi']],
 ['boot-dt','U-Boot & DT',['uboot','dtc']],
 ['kernel','Kernel to ELF',['kernel']],
 ['binutils-family','Binutils',['binutils','arm-binutils']],
 ['gdb','GDB',['gdb']],
 ['srecord','SRecord',['srecord']],
 ['hexedit','Hexedit',['hexedit']]
];
export function commandFilters(category){
 const members=tools.filter(t=>t.category===category);
 if(category!=='Firmware & files')return members.map(t=>({id:t.id,label:t.label,toolIds:[t.id]}));
 const filters=firmwareFilters.map(([id,label,toolIds])=>({id,label,toolIds}));
 const assigned=new Set(filters.flatMap(f=>f.toolIds));
 // Keep newly installed tools reachable even before a family is assigned.
 return [...filters,...members.filter(t=>!assigned.has(t.id)).map(t=>({id:t.id,label:t.label,toolIds:[t.id]}))];
}

const extractionSupport={
 uefi:[{label:'Local firmware images',text:'UEFIExtract creates reports and a dump beside the input. Binwalk uses it for recognized UEFI images; standalone scanning is useful when a signature is missed.'}],
 xiso:[{label:'Local XISO images',text:'Use a new output file or directory. The create template disables automatic executable patching.'}],
 kernel:[{label:'Embedded symbols',text:'Requires a supported kernel with a recognizable kallsyms table. The GUI and optional release-metadata database are excluded. Large kernels need sufficient VM RAM.'}],
 tsk:[{label:'Raw images',text:'Use local image files. OFFSET is the starting sector from mmls, not a byte offset. EWF/AFF and virtual-disk container readers are excluded; recover into a new directory.'}],
 'apple-images':[{label:'Supported formats',text:'DMG2IMG supports ordinary unencrypted UDIF images with supported compression. LZFSE handles native compressed streams separately. New output files only.'}],
 squashfs:[{label:'Sasquatch fallback',text:'ONEKEY 4.5.1-6 with LZMA variants and altered headers. Use regular unsquashfs first; use Sasquatch only when needed. Run as the normal guest user, into a new directory; custom variants are not universally supported. The v4be alternate is for big-endian v4.'}],
 esp32:[{label:'Serial bridge',text:'Enter the target bootloader manually before connecting. Match USB 115200 baud, 8N1, and close other serial tools. DTR/RTS and automatic baud changes are not forwarded by the bridge. Use no_reset before and after; manually reset after use. ESPflash remains available as the native Rust alternative.'}],
 spiffs:[{label:'Choose the build profile',text:'mkspiffs: ESP32 / ESP-IDF (4-byte metadata). mkspiffs-esp8266: legacy ESP8266 (aligned index, no magic length). mkspiffs-generic: default upstream (0-byte metadata). 32-byte names in all builds. Match block/page geometry, partition size and build flags. Creation skips host symlinks; empty directories are not stored by SPIFFS.'}],
 yaffs:[{label:'Supported images',text:'Little-endian mkyaffs2image-style snapshots with page and spare bytes together. Not a general NAND dump recovery tool: no YAFFS1, journal replay, ECC or proprietary OOB layouts. Extraction skips links and special files and does not restore ownership or permissions.'}],
 binwalk:[{label:'Linux Box extraction support',text:'Built-in compression and local archive helpers are included. Sleuth Kit handles ISO9660, EXT, FAT and NTFS; DMG2IMG and LZFSE load on first use. Standard SquashFS tries unsquashfs before Sasquatch. YAFFS2, JFFS2 and UBI depend on the image layout. UEFI uses the native UEFIExtract adapter; kernel-to-ELF is included. QNX IFS is not bundled. Detection does not guarantee extraction.'}]
};
export function helpSections(tool){return [...(extractionSupport[tool.id]||[]),...(tool.id==='esp32'?[...(installedHelp.espflash||[]),...(installedHelp.esptool||[])]:installedHelp[tool.id]||[])];}
