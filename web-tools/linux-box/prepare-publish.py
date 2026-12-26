#!/usr/bin/env python3
"""Verify the current static image and archive superseded local build outputs."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess
import time

ROOT = Path(__file__).resolve().parent
IMAGES = ROOT / 'vendor/v86-x64/images'
PART_SIZE = 16 * 1024 * 1024
ISO_NAME = re.compile(r'TinyCorePure64-[0-9.]+-bitpirate-v[0-9.]+\.iso')
OLD_ASSET = re.compile(ISO_NAME.pattern + r'(?:\.manifest\.json|\.part-\d{4}\.[0-9a-f]{64}\.bin)?')

def current_profile():
    match = re.search(r"image:'([^']+)',imageBytes:(\d+)", (ROOT/'app.js').read_text())
    if not match or not ISO_NAME.fullmatch(match[1]):
        raise ValueError('Cannot identify the active Linux image in app.js')
    return match[1], int(match[2])

def verify_image():
    image, size = current_profile()
    manifest = IMAGES / (image + '.manifest.json')
    if not manifest.is_file() or manifest.is_symlink():
        raise ValueError(f'Missing current manifest: {manifest.name}. Build the static parts first with split-iso.py.')
    data = json.loads(manifest.read_text())
    if data['version'] != 1 or data['image'] != image or data['size'] != size:
        raise ValueError('Manifest does not match app.js')
    parts = data['parts']
    if len(parts) != (size + PART_SIZE - 1) // PART_SIZE:
        raise ValueError('Unexpected part count')
    total, offset = hashlib.sha256(), 0
    keep = {manifest.name}
    for i, part in enumerate(parts):
        length = min(PART_SIZE, size - offset)
        digest = part['sha256']
        expected = f'{image}.part-{i:04d}.{digest}.bin'
        if not re.fullmatch('[0-9a-f]{64}', digest) or part['file'] != expected or part['size'] != length:
            raise ValueError('Invalid part metadata')
        path = IMAGES / expected
        if not path.is_file() or path.is_symlink() or path.stat().st_size != length:
            raise ValueError(f'Missing or invalid part: {expected}')
        content = path.read_bytes()
        if hashlib.sha256(content).hexdigest() != digest:
            raise ValueError(f'Part checksum mismatch: {expected}')
        total.update(content)
        keep.add(expected)
        offset += length
    if offset != size or total.hexdigest() != data['sha256']:
        raise ValueError('Full image checksum mismatch')
    return keep, data

def candidates(keep):
    # The source tree no longer uses the old 32-bit emulator. Keep all current
    # x64 runtime resources and both guest overlays, including fallback builds.
    old_vendor = ROOT / 'vendor/v86'
    paths = [old_vendor] if old_vendor.is_dir() and not old_vendor.is_symlink() else []
    paths += [p for p in IMAGES.iterdir()
              if p.is_file() and not p.is_symlink()
              and p.name not in keep and OLD_ASSET.fullmatch(p.name)]
    # Historical setup scripts are build-kit inputs, not public entry points.
    # Preserve them outside the checkout rather than deleting them.
    paths += [p for p in ROOT.glob('setup-v*.sh')
              if p.is_file() and not p.is_symlink()
              and re.fullmatch(r'setup-v[0-9.]+\.sh', p.name)]
    return sorted(paths)

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--archive', action='store_true', help='Move only listed obsolete assets outside the repository')
    options = parser.parse_args()
    keep, manifest = verify_image()
    print(f"Verified {manifest['image']}: {len(manifest['parts'])} parts, {manifest['size']} bytes, SHA256 {manifest['sha256']}")
    paths = candidates(keep)
    for path in paths:
        print('Archive:' if options.archive else 'Would archive:', path.relative_to(ROOT))
    if options.archive and paths:
        dest = Path.home() / 'bitpirate-linux-lab-archive' / time.strftime('%Y%m%d-%H%M%S')
        dest = dest.resolve()
        try:
            git_root = Path(subprocess.check_output(['git', '-C', str(ROOT), 'rev-parse', '--show-toplevel'], text=True).strip()).resolve()
        except (OSError, subprocess.CalledProcessError):
            git_root = ROOT
        if dest.is_relative_to(git_root) or dest.is_relative_to(ROOT):
            raise ValueError('Archive must be outside the repository')
        dest.mkdir(parents=True, exist_ok=False)
        for path in paths:
            target = dest / path.relative_to(ROOT)
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(str(path), str(target))
        print('Archived to:', dest)
    elif not paths:
        print('No superseded build outputs found.')
    else:
        print('Dry run. Use --archive to move these files outside the checkout.')
    print('Keep the verified manifest and all its parts. Review git status before committing.')

if __name__ == '__main__':
    main()
