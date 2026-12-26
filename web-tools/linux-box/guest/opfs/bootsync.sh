#!/bin/sh
# put other system startup commands here, the boot process will wait until they complete.
# Use bootlocal.sh for system startup commands that can run in the background
# and therefore not slow down the boot process.
/usr/bin/sethostname box
case " $(cat /proc/cmdline) " in
    *" lab_opfs_fresh "*|*" lab_opfs_resume "*)
        if ! /opt/lab-mount-disk.sh >/tmp/lab-mount-disk.log 2>&1; then
            echo "Temporary disk unavailable; using RAM-backed files."
        fi ;;
esac
/opt/bootlocal.sh &
