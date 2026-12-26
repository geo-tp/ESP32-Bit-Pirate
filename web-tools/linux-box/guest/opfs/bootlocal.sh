#!/bin/sh
# put other system startup commands here

# CLI terminal recovery starts independently of the Python file service.
case " $(cat /proc/cmdline) " in
    *" text "*) /opt/lab-terminal-control.sh >/tmp/lab-terminal-control.log 2>&1 & ;;
esac

# Local browser file channel; independent of the physical WebSerial bridge.
(
    # The guest shell and the VirtIO port may become ready independently.
    # Retry only in this background process, without blocking Linux startup.
    n=0
    while [ ! -c /dev/hvc1 ]; do
        if [ "$((n % 10))" -eq 0 ]; then
            modprobe virtio_pci
            modprobe virtio_console
        fi
        n=$((n + 1))
        sleep 1
    done
    mkdir -p /home/tc/share
    chown tc:staff /home/tc/share
    chmod 770 /home/tc/share
    # Restart only this unprivileged service after an OOM kill, EOF or
    # broken frame. Preserve Linux, the terminal and the mounted workspace.
    while :; do
        [ -c /dev/hvc1 ] || { sleep 3; continue; }
        chgrp staff /dev/hvc1
        chmod 660 /dev/hvc1
        nice -n -5 su tc -c "/usr/local/bin/python3.9 -S -B -X pycache_prefix=/opt/lab-files-cache /opt/lab-files-opfs.py"
        sleep 3
    done
) >/tmp/lab-files.log 2>&1 &
