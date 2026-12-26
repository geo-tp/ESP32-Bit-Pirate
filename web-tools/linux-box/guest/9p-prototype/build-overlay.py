#!/usr/bin/env python3
"""Build a separate opt-in overlay. Run with a matching kernel build tree."""
from pathlib import Path
import gzip,sys
root=Path(__file__).resolve().parent
kernel=Path(sys.argv[1]).resolve()
records=[]
def append(name,data,mode):
    f=name.encode()+b"\0"
    h=[len(records)+1,mode,0,0,1,0,len(data),0,0,0,0,len(f),0]
    b=b"070701"+b"".join(f"{n:08x}".encode() for n in h)+f
    b+=b"\0"*((-len(b))%4)+data
    records.append(b+b"\0"*((-len(b))%4))
append("opt/lab-9p",b"",0o40755)
for rel in ("net/9p/9pnet.ko","net/9p/9pnet_virtio.ko","fs/9p/9p.ko"):
    p=kernel/rel
    if b"vermagic=6.18.35-tinycore64 SMP mod_unload " not in p.read_bytes():
        raise ValueError("Unexpected kernel ABI for "+p.name)
    append("opt/lab-9p/"+p.name,p.read_bytes(),0o100644)
append("opt/lab-9p/mount.sh",(root/"mount.sh").read_bytes(),0o100755)
boot=(root.parent/"opfs"/"bootlocal.sh").read_bytes()
boot+=b'''
# Optional 9P mount; current storage and file service are unchanged.
case " $(cat /proc/cmdline) " in
    *" lab_9p_experiment "*) /opt/lab-9p/mount.sh >/tmp/lab-9p.log 2>&1 & ;;
esac
'''
append("opt/bootlocal.sh",boot,0o100755)
append("TRAILER!!!",b"",0)
(root.parent/"9p-prototype.cpio.gz").write_bytes(gzip.compress(b"".join(records),compresslevel=9,mtime=0))
