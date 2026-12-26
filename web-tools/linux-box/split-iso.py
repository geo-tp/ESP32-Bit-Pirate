#!/usr/bin/env python3
"""Package an existing versioned ISO into static 16 MiB content-addressed parts."""
import hashlib
import json
import os
import pathlib
import re
import sys
import tempfile

CHUNK=16*1024*1024
def publish(path,data):
    if path.exists():
        if path.read_bytes()!=data:
            raise ValueError(f'Immutable asset already exists with different bytes: {path}')
        path.chmod(0o644)
        return
    with tempfile.NamedTemporaryFile(dir=path.parent,delete=False) as f:
        temp=pathlib.Path(f.name)
        f.write(data)
    try:
        temp.chmod(0o644)
        os.replace(temp,path)
    finally: temp.unlink(missing_ok=True)

def main():
    if len(sys.argv)!=2:
        raise SystemExit('Usage: python3 split-iso.py path/to/TinyCorePure64-17.1-bitpirate-v41.iso')
    iso=pathlib.Path(sys.argv[1])
    if not re.fullmatch(r'TinyCorePure64-[0-9]+(?:\.[0-9]+)*-bitpirate-v[0-9]+(?:\.[0-9]+)*\.iso',iso.name):
        raise ValueError('Expected a versioned Tiny Core ISO filename')
    size=iso.stat().st_size
    if not 0<size<=512*1024*1024: raise ValueError('Unexpected ISO size')
    total=hashlib.sha256();parts=[]
    with iso.open('rb') as f:
        for i in range((size+CHUNK-1)//CHUNK):
            data=f.read(CHUNK);total.update(data)
            digest=hashlib.sha256(data).hexdigest()
            name=f'{iso.name}.part-{i:04d}.{digest}.bin'
            parts.append({'file':name,'size':len(data),'sha256':digest})
            publish(iso.parent/name,data)
        if sum(p['size'] for p in parts)!=size or f.read(1):
            raise ValueError('ISO changed while packaging')
    manifest={'version':1,'image':iso.name,'size':size,'sha256':total.hexdigest(),'parts':parts}
    publish(iso.with_name(iso.name+'.manifest.json'),(json.dumps(manifest,indent=2)+'\n').encode())
    print(f'{len(parts)} parts, {size} bytes, SHA256 {total.hexdigest()}')
if __name__=='__main__':main()
