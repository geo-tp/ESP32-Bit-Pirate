#!/bin/sh
# Only attached private browser disks are exposed by this boot overlay.
set -eu
[ -b /dev/sda ]
sectors=$(cat /sys/block/sda/size)
[ "$sectors" -ge 2097152 ] && [ "$sectors" -le 536870912 ] &&
  [ "$((sectors % 2097152))" -eq 0 ]
[ ! -e /sys/block/sda/sda1 ]
case " $(cat /proc/cmdline) " in
  *" lab_opfs_fresh "*)
    inodes=$((sectors / 128))
    [ "$inodes" -le 262144 ] || inodes=262144
    mke2fs -q -t ext4 -F -m 0 -N "$inodes" -J size=16 -E nodiscard,lazy_itable_init=1,lazy_journal_init=1 -L LABOPFS /dev/sda
    fresh=yes ;;
  *" lab_opfs_resume "*)
    # Never format a reopened disk, even when mounting fails.
    fresh=no ;;
  *) echo "Missing browser disk initialization mode" >&2; exit 1 ;;
esac
mkdir -p /mnt/labdisk /home/tc/share
mount -t ext4 -o noatime,noinit_itable,commit=2 /dev/sda /mnt/labdisk
if [ "$fresh" = yes ]; then
    mkdir /mnt/labdisk/share
else
    [ -d /mnt/labdisk/share ] && [ ! -L /mnt/labdisk/share ]
    touch /tmp/lab-disk-resumed
fi
# Scratch lives beside the share, never inside the retained user files.
[ ! -L /mnt/labdisk/tmp ]
rm -rf /mnt/labdisk/tmp
mkdir /mnt/labdisk/tmp
chown tc:staff /mnt/labdisk/share
chmod 770 /mnt/labdisk/share
chmod 1777 /mnt/labdisk/tmp
mount --bind /mnt/labdisk/share /home/tc/share
# Keep recent writes moving to the disk, while preserving page-cache benefits.
echo 200 > /proc/sys/vm/dirty_expire_centisecs || :
echo 100 > /proc/sys/vm/dirty_writeback_centisecs || :
touch /tmp/lab-disk-ready
