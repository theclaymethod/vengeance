"""Forward photon maps in coordinates moving with the flat green wavefront."""
import numpy as np
from scipy.ndimage import gaussian_filter
from train import volume, transmit, out, IOR
import json
rng=np.random.default_rng(730)
N=160
R=384
M=R*10
presets=[
    dict(name='Basin',az=32,el=61,depth=2.65,clarity=1,amp=.78,yaw=24,pitch=49,radius=6.65,target=[0,-1.2,0]),
    dict(name='Tiles',az=119,el=73,depth=2.85,clarity=1.4,amp=1.04,yaw=-34,pitch=39,radius=2.35,target=[.65,-2.65,.49]),
    dict(name='Below',az=158,el=53,depth=3.1,clarity=.69,amp=.94,yaw=11,pitch=-43,radius=2.55,target=[0,-.64,-.35])]
(out/'views.json').write_text(json.dumps(presets,indent=2)+'\n')
z,x=np.mgrid[:N,:N]*2*np.pi/N
h=np.zeros_like(x)
old=h.copy()
for i in range(85):
    k=rng.uniform(4,16)
    a=rng.uniform(0,2*np.pi)
    u,v=np.round(k*np.array([np.cos(a),np.sin(a)]))
    t=x*u+z*v+rng.uniform(0,2*np.pi)
    w=.00275*(10/k)**1.45
    h+=w*np.cos(t)
    old+=w*np.cos(t-.4*2*np.pi*k/N)
np.stack([h,old],-1).astype('<f4').tofile(out/'initial.bin')
sx,sz=[(np.roll(h,-1,d)-np.roll(h,1,d))*N/12 for d in [1,0]]
for i,view in enumerate(presets):
    a=np.radians(view['az'])
    c=np.sin(np.radians(view['el']))
    u,v=-np.sin(a),-np.cos(a)
    flat=np.sqrt((1-c*c)/(IOR[1]**2-1+c*c))
    maps=np.zeros((10,3,R*R))
    for y in range(0,M,96):
        z,x=np.mgrid[y:y+96,:M]
        x=(x+rng.random(x.shape))/M
        z=(z+rng.random(z.shape))/M
        xi,zi=(x*N).astype(int),(z*N).astype(int)
        xf,zf=x*N-xi,z*N-zi
        def interp(t):
            return view['amp']*sum(t[(zi+j)%N,(xi+k)%N]*w*b
                for j,w in enumerate([1-zf,zf]) for k,b in enumerate([1-xf,xf]))
        dx,dz,H=map(interp,(sx,sz,h))
        p,q=dx*u+dz*v,dz*u-dx*v
        power=np.maximum(0,1+p*np.sqrt(1-c*c)/c)
        for band,f in enumerate(transmit(p,q,c)):
            for layer in range(10):
                d=view['depth']*(layer+1)/10
                along=f[...,0]*(d+H)-flat*d
                side=f[...,1]*(d+H)
                X=(np.floor((x+(u*along-v*side)/6)*R).astype(int))%R
                Z=(np.floor((z+(v*along+u*side)/6)*R).astype(int))%R
                maps[layer,band]+=np.bincount((Z*R+X).ravel(),power.ravel(),minlength=R*R)
    raw=maps.reshape(10,3,R,R).transpose(0,2,3,1)/(M/R)**2
    smooth=gaussian_filter(raw,[0,.65,.65,0],mode='wrap')
    np.round(np.clip(np.log1p(smooth)*83,0,255)).astype('u1').tofile(out/f'photons{i}.bin')
    depth,length=np.mgrid[0:4:128j,0:10:128j]
    _,values=volume(length,depth,1/view['clarity'],c,2048)
    values.astype('<f4').tofile(out/f'paths{i}.bin')
    print(i,raw.mean(),smooth.max(),flush=True)
