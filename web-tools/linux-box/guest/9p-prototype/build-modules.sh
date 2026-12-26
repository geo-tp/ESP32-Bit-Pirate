#!/bin/sh
# Host build recipe; never run inside the guest or replace its kernel.
# Args: extracted Tiny Core patched kernel tree, official config, Module.symvers.xz
set -eu
[ "$#" -eq 3 ] || { echo "Usage: $0 KERNEL_TREE ORIGINAL_CONFIG MODULE_SYMVERS_XZ" >&2; exit 2; }
src=$(realpath "$1"); config=$(realpath "$2"); symvers=$(realpath "$3")
here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
[ "$(sha256sum "$config" | cut -d' ' -f1)" = dbbf9340b36cae0d21df7d4eded1d85f51a017b68a483a49129cf7cf4cc91462 ]
[ "$(sha256sum "$symvers" | cut -d' ' -f1)" = d37377eed2dcf393df06fddfeb7e360071b0f8b1dd425e23f5e7b5a10e7e843c ]
cd "$src"
cp "$config" .config
scripts/config --module NET_9P --module NET_9P_VIRTIO --module 9P_FS \
    --disable NET_9P_FD --disable NET_9P_RDMA --disable NET_9P_DEBUG \
    --disable 9P_FSCACHE --disable 9P_FS_POSIX_ACL --disable 9P_FS_SECURITY
make olddefconfig
make -j"${JOBS:-4}" modules_prepare
xz -dc "$symvers" > Module.symvers
make -j"${JOBS:-4}" M=net/9p modules
make -j"${JOBS:-4}" M=fs/9p KBUILD_EXTRA_SYMBOLS="$src/net/9p/Module.symvers" modules
python3 "$here/build-overlay.py" "$src"
echo "Rebuilt experimental overlay; update the checksum in app.js only after validation."
