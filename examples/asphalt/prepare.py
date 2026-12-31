"""Import the actual Metropolis street fleet and trained probe decoder."""
import argparse
from pathlib import Path
import struct
import subprocess
import tempfile

root = Path(__file__).resolve().parents[2]
cli = argparse.ArgumentParser(description=__doc__)
cli.add_argument('--city', type=Path, default=root.parent / 'blood-vgpu',
                 help='Blood GPU checkout containing bench/metro/drive')
cli.add_argument('--night', type=Path, help='Night probe bake from the Metropolis trainer')
args = cli.parse_args()
drive = args.city.resolve() / 'bench/metro/drive'
dest = Path(__file__).resolve().parent / 'metro'
dest.mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory(dir=dest) as temp:
    exe = Path(temp) / 'mesh'
    subprocess.run(['clang++', '-std=c++17', '-O2', drive / 'mesh.cpp', '-o', exe], check=True)
    cars = subprocess.check_output([exe])
offset = 0
for name in ('fastback', 'saloon', 'hatch', 'touring'):
    count, = struct.unpack_from('<I', cars, offset)
    if not count or count % 3:
        raise ValueError('Unexpected mesh format for ' + name)
    print(name, count // 3, 'triangles')
    offset += 36 + count * 28
if offset != len(cars):
    raise ValueError('Unexpected Metropolis fleet format')
probes = (args.night or drive / 'night.bin').read_bytes()
if len(probes) != 192 * 80 * 24 * 4 + 560:
    raise ValueError('Unexpected Metropolis probe grid or decoder size')
source = (drive / 'drive.wgsl').read_text()
# Retain the upstream WGSL verbatim. Wet Asphalt supplies its camera and
# night lighting, without importing the drive's terrain or shadow system.
def section(begin, end):
    i = source.index(begin)
    return source[i:source.index(end, i)].rstrip() + '\n'

code = ''.join((
    section('@group(0) @binding(6) var probes', 'fn hash('),
    section('fn turn(', 'fn sunlight('),
    section('fn proportions(', 'fn nightProbe('),
    section('// Decode the interpolated street probe', '@group(0) @binding(11) var materials'),
))
(dest / 'fleet.bin').write_bytes(cars)
(dest / 'night.bin').write_bytes(probes)
(dest / 'metro.wgsl').write_text(code)
