#!/bin/sh
# put other system startup commands here

# CLI terminal recovery starts independently of the Python file service.
case " $(cat /proc/cmdline) " in
    *" text "*) /opt/lab-terminal-control.sh >/tmp/lab-terminal-control.log 2>&1 & ;;
esac

# Local browser file channel; independent of the physical WebSerial bridge.
(
    if [ ! -c /dev/hvc1 ]; then
        modprobe virtio_pci
        modprobe virtio_console
    fi
    for i in $(seq 1 30); do
        [ -c /dev/hvc1 ] && break
        sleep 1
    done
    mkdir -p /home/tc/share
    chown tc:staff /home/tc/share
    chmod 770 /home/tc/share
    [ -c /dev/hvc1 ] || exit 1
    chgrp staff /dev/hvc1
    chmod 660 /dev/hvc1
    # Restart only this unprivileged service after an OOM kill, EOF or
    # broken frame. Preserve Linux, the terminal and the mounted workspace.
    while :; do
        nice -n -5 su tc -c "/usr/local/bin/python3.9 -S -B -X pycache_prefix=/opt/lab-files-cache /opt/lab-files-opfs.py"
        sleep 3
    done
) >/tmp/lab-files.log 2>&1 &
