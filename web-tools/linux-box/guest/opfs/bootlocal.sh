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
    scans=0
    pci_console=/sys/bus/pci/devices/0000:00:0c.0
    while [ ! -c /dev/hvc1 ]; do
        if [ "$((n % 5))" -eq 0 ]; then
            # The virtual console is fixed at PCI 00:0c.0. On some boots
            # the kernel reports its ID and BARs but never registers it.
            # Re-enumerate only when that function is genuinely absent.
            # Do not remove/reset existing PCI devices or the mounted disk.
            if [ ! -e "$pci_console" ] && [ -w /sys/bus/pci/rescan ] &&
               [ "$scans" -lt 3 ]; then
                scans=$((scans + 1))
                echo "VirtIO Files PCI function missing; rescanning (attempt $scans)"
                printf '1\n' > /sys/bus/pci/rescan
            fi
            modprobe virtio_pci
            modprobe virtio_console
        fi
        n=$((n + 1))
        sleep 1
    done
    if [ "$scans" -gt 0 ]; then
        echo "VirtIO Files PCI function recovered; /dev/hvc1 ready"
    fi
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


# The separate 9P overlay contains only its own modules and mount helper.
# Keep the single Files startup path above for both transports.
case " $(cat /proc/cmdline) " in
    *" lab_9p_experiment "*)
        if [ -x /opt/lab-9p/mount.sh ]; then
            /opt/lab-9p/mount.sh >/tmp/lab-9p.log 2>&1 &
        fi ;;
esac
