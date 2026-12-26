#!/usr/bin/env python3
import gzip
import re
from pathlib import Path
root=Path(__file__).resolve().parent
entries = {
    "opt/bootsync.sh": ("bootsync.sh", 0o100755),
    "opt/bootlocal.sh": ("bootlocal.sh", 0o100755),
    "opt/lab-mount-disk.sh": ("mount-disk.sh", 0o100755),
    "opt/lab-files-opfs.py": ("lab-files.py", 0o100644),
    "etc/profile": ("profile", 0o100644),
    "usr/bin/tce-setup": ("tce-setup.sh", 0o100755),
    "opt/lab-fast-extensions.sh": ("fast-extensions.sh", 0o100755),
}
archive=bytearray()
def append(name, data, mode, ino):
    filename=name.encode()+b"\0"
    fields=[ino, mode, 0, 0, 1, 0, len(data), 0, 0, 0, 0, len(filename), 0]
    archive.extend(b"070701"+b"".join(f"{n:08x}".encode() for n in fields))
    archive.extend(filename); archive.extend(b"\0"*((-len(archive))%4))
    archive.extend(data); archive.extend(b"\0"*((-len(archive))%4))
i=1
for target,(source,mode) in entries.items():
    append(target,(root/source).read_bytes(),mode,i)
    i+=1
append("opt/lab-fast-boot",b"",0o40755,i);i+=1
for item in ("cli.lst","copy2fs.lst","order.lst","deps.md5","commands.tsv"):
    append("opt/lab-fast-boot/"+item,(root/"fast-boot"/item).read_bytes(),0o100644,i);i+=1
append("opt/lab-lazy-links",b"",0o40755,i);i+=1
seen=set()
for line in (root/"fast-boot"/"commands.tsv").read_text().splitlines():
    group,command=line.split()
    if not re.fullmatch(r"[A-Za-z0-9._+-]+",command) or command in (".",".."):
        raise ValueError("Invalid lazy command")
    if command not in seen:
        append("opt/lab-lazy-links/"+command,b"/usr/local/libexec/lab-lazy-dispatch",0o120777,i)
        i+=1
        seen.add(command)
append("TRAILER!!!",b"",0,i)
(root.parent/"opfs-boot.cpio.gz").write_bytes(gzip.compress(archive, compresslevel=9, mtime=0))
