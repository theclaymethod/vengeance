"""Reader for the 162 Blender parts. Standard XZ, little-endian 32-bit units.
Index the original file names in memory for consistency across file systems.
"""
from pathlib import Path
import hashlib, json, lzma
import numpy as np

ASSETS = Path(__file__).resolve().parents[1] / 'Assets'
PARTS = json.loads((ASSETS/'parts.json').read_text('utf8'))

def layout():
    return json.loads(lzma.decompress((ASSETS/'relay-layout.json.xz').read_bytes()))

def planes(blob):
    # Gather four byte planes into words, then invert the unsigned delta.
    return np.frombuffer(blob, dtype='u1').reshape(4,-1).T.copy().view('<u4').ravel()

def part(name):
    spec = PARTS[name]
    nv, nt, cols = spec['vertices'], spec['triangles'], spec['columns']
    file = spec['blob']
    if not (len(file) == 6 and file[:3].isdecimal() and file.endswith('.xz')):
        raise ValueError(file)
    raw = lzma.decompress((ASSETS/'Geometry'/file).read_bytes())
    cut = nv*len(cols)*4
    if len(raw) != cut + nt*12 or hashlib.sha256(raw).hexdigest() != spec['sha256']:
        raise ValueError('Damaged mesh: '+name)
    channels = planes(memoryview(raw)[:cut]).reshape(len(cols),nv)
    np.cumsum(channels[:3], axis=1, dtype='<u4', out=channels[:3])
    vertices = np.zeros((nv,8),dtype='<f4')
    vertices[:,cols] = channels.T.view('<f4')
    # On gravel and large landscapes Blender derives normals from the faces.
    # Those parts store positions and both material channels without normals.
    faces = planes(memoryview(raw)[cut:])
    np.cumsum(faces,dtype='<u4',out=faces)
    if faces.max() >= nv:
        raise ValueError('Face outside vertex array: '+name)
    return vertices, faces.reshape(nt,3)

