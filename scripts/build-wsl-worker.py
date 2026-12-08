#!/usr/bin/env python3
"""Build a matching Linux worker wheel bundle for Windows desktop releases."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile
import zipfile

core = Path(sys.argv[1]).resolve()
out = Path(sys.argv[2]).resolve()
lock = Path(sys.argv[3]).resolve()
out.mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory(prefix='haish-wsl-build-') as temp:
    root = Path(temp)
    wheels = root / 'wheels'
    wheels.mkdir()
    subprocess.run([sys.executable, '-m', 'pip', 'wheel', '--no-deps', '--wheel-dir', str(wheels), str(core)], check=True)
    subprocess.run([sys.executable, '-m', 'pip', 'download', '--only-binary=:all:', '--no-deps',
                    '--platform', 'manylinux_2_28_x86_64', '--platform', 'manylinux2014_x86_64',
                    '--platform', 'manylinux_2_17_x86_64', '--platform', 'manylinux1_x86_64',
                    '--python-version', '312', '--implementation', 'cp', '--abi', 'cp312',
                    '--dest', str(wheels), '-r', str(lock)], check=True)
    # Hash installed wheel contents, not ZIP timestamps or compression bytes.
    # Include dependency wheels so a lockfile update also triggers installation.
    h = hashlib.sha256()
    for wheel in sorted(wheels.glob('*.whl')):
        h.update(wheel.name.encode('utf-8') + b'\0')
        with zipfile.ZipFile(wheel) as package:
            for name in sorted(package.namelist()):
                if name.endswith('/') or name.endswith('.dist-info/RECORD'):
                    continue
                content = package.read(name)
                h.update(name.encode('utf-8') + b'\0')
                h.update(len(content).to_bytes(8, 'big'))
                h.update(hashlib.sha256(content).digest())
    revision = h.hexdigest()
    archive = out / 'worker-bundle.tar.gz'
    with tarfile.open(archive, 'w:gz') as tar:
        tar.add(wheels, arcname='wheels')
    manifest = {'revision': revision, 'sha256': hashlib.sha256(archive.read_bytes()).hexdigest()}
    (out / 'manifest.json').write_text(json.dumps(manifest, indent=2) + '\n', encoding='utf-8')
    print('WSL bundle built:', archive, 'revision:', revision)
