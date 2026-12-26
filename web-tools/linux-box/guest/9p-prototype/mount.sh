#!/bin/sh
set -eu
[ "$(uname -r)" = "6.18.35-tinycore64" ] || { echo "Unsupported 9P prototype kernel"; exit 1; }
modprobe netfs
for module in 9pnet 9pnet_virtio 9p; do
    grep -q "^$module " /proc/modules || insmod "/opt/lab-9p/$module.ko"
done
mkdir -p /mnt/lab9p
if grep -q "^host9p /mnt/lab9p 9p ro," /proc/mounts; then exit 0; fi
mount -t 9p -o trans=virtio,version=9p2000.L,cache=readahead,ro,msize=262144,access=any host9p /mnt/lab9p
