"""Generate the Blood v3 city pack and cut the drive's `avenue` corridor from it.

The full pack is about 2.75 GB and stays in .scratch. The drive only needs the corridor."""
import os
import shutil
import struct
import subprocess
from pathlib import Path

here = Path(__file__).resolve().parent
cache = here.parents[1] / '.scratch/slop-city'
pack = cache / 'city.pack'


def corridor(mesh):
    with pack.open('rb') as f:
        magic, n, seed = struct.unpack('<IIQ', f.read(16))
        if (magic, n) != (0x4d455403, 80):
            raise ValueError('Unexpected city pack format')
        f.seek(-16*n*n, 2)
        rows = list(struct.iter_unpack('<4I', f.read()))
        street = 16
        skyline = street + sum(b+c+d for _, b, c, d in rows)
        boxes, cars = bytearray(), bytearray()
        for i, (mass, base, detail, vehicles) in enumerate(rows):
            x = (i % n - 39.5)*108
            z = (i // n - 39.5)*88
            if -560 < z < 220 and abs(x) < 350:
                f.seek(skyline)
                boxes.extend(f.read(mass))
                if abs(x) < 120 and z < -90:
                    f.seek(street)
                    cars.extend(f.read(vehicles))
                    boxes.extend(f.read(base + (detail if z < -175 else 0)))
            street += base + detail + vehicles
            skyline += mass
        return struct.pack('<4I', len(boxes)//32, len(cars)//32, len(mesh), seed & 0xffffffff) + boxes + cars + mesh


cache.mkdir(parents=True, exist_ok=True)
blood = os.environ.get('BLOOD') or shutil.which('blood') or Path.home() / '.blood/bin/blood'
subprocess.run([blood, 'build', 'metro.main', '--release', '-o', cache / 'generate'], cwd=here / 'pack', check=True)
with pack.open('wb') as out:
    subprocess.run([cache / 'generate', '3107'], stdout=out, check=True)
subprocess.run(['clang++', '-std=c++17', '-O2', here / 'mesh.cpp', '-o', cache / 'mesh'], check=True)
data = corridor(subprocess.check_output([cache / 'mesh']))
(here / 'avenue').write_bytes(data)
print(f'avenue: {len(data):,} bytes')
