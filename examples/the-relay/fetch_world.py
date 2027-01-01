"""Rebuild relay_world.bin.gz from THE RELAY's public project files.

usage: uv run --with numpy --with pillow --with scipy python examples/the-relay/fetch_world.py
"""
import hashlib, json, subprocess, sys, time, urllib.parse, urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent
OUT = ROOT.parents[1] / ".scratch/the-relay-src"
HOST = "https://edge.flowith.io/hub/projects/the-relay/raw?"
BLOBS = (3, 4, 6, *range(9, 14), 15, 16, 18, 19, 20, 21, 42, 43, 44, *range(48, 58), 82, 83, 84, *range(85, 94), 101, 114, 116, 117, 118, 121, 122,
         *range(124, 131), 136, *range(138, 147), *range(152, 160), 161)
STOCK = ("dry_ground_rocks", "rocky_trail", "cliff_side", "Scuffs", "Granules")
PATHS = [f"Assets/Geometry/{i:03d}.xz" for i in BLOBS] + [f"Assets/stock/{n}.png" for n in STOCK]

hashes = {f["path"]: f["hash"] for f in json.loads((ROOT / "src_data/files.json").read_text())["files"]}
OUT.mkdir(parents=True, exist_ok=True)
for path in PATHS:
    target = OUT / Path(path).name
    if target.exists() and hashlib.sha256(target.read_bytes()).hexdigest() == hashes[path]:
        continue
    url = HOST + urllib.parse.urlencode({"v": 2, "path": path})
    data = urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "relic-fetch"}), timeout=60).read()
    if hashlib.sha256(data).hexdigest() != hashes[path]:
        sys.exit(f"Hash mismatch for {path}")
    target.write_bytes(data)
    print(path, len(data), flush=True)
    time.sleep(1)
subprocess.run([sys.executable, str(ROOT / "pack_world.py"), str(OUT)], check=True)
