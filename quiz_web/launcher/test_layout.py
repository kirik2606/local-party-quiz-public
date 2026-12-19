"""Render and inspect the actual WinForms launcher in Windows CI."""
from pathlib import Path
import struct
import subprocess
import sys

root = Path(__file__).resolve().parents[1]
output = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else root / 'launcher' / 'layout-screenshots'
output.mkdir(parents=True, exist_ok=True)
exe = root / 'release' / 'Local Party Quiz.exe'
subprocess.run([str(exe), f'--layout-test={output}'], check=True, timeout=30)
samples = [('1366x768-100', 1366, 768), ('1280x720-125', 1280, 720),
           ('1280x720-150', 1280, 720), ('narrow-150', 720, 580)]
for name, width, height in samples:
    data = (output / (name + '.png')).read_bytes()
    assert data.startswith(b'\x89PNG\r\n\x1a\n') and len(data) > 3000, name
    got = struct.unpack_from('!II', data, 16)
    assert got == (width, height), (name, got)
    print(f'PASS: native WinForms screenshot {name}, {width}×{height}')
report = (output / 'layout-report.txt').read_text(encoding='utf-8-sig')
assert 'PASS: fixed commands' in report and '2 columns' in report and '1 column' in report, report
print(report)
