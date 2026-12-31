"""Fit two local transport operators. Offline reference generation is separate."""
import json, time
import numpy as np
import torch
from torch import nn
from pathlib import Path
rng = np.random.default_rng(204)
torch.set_num_threads(4)
torch.manual_seed(204)
out = Path('assets')
stats = {}
# metres, RGB extinction at clarity=1 and refractive index for each spectral band
K = np.array([.55, .24, .165])
IOR = np.array([1.328, 1.335, 1.343])

def transmit(p,q,c):
    """Intersect a unit drop plane after entering a facet with slopes p,q.
    Axes are along and across the horizontal projection of the incident beam."""
    s = np.sqrt(1-c*c)
    norm = np.sqrt(1+p*p+q*q)
    ci = (s*p+c)/norm
    slopes = []
    for eta in 1/IOR:
        b = (np.sqrt(1-eta*eta*(1-ci*ci))-eta*ci)/norm
        slopes.append(np.stack([(eta*s+b*p)/(eta*c+b), b*q/(eta*c+b)],-1))
    return slopes

def beam(n):
    # Discrete elevations with random facet orientations. Rotational symmetry
    # removes absolute azimuth from the model.
    p,q = np.clip(rng.normal(size=(2,n))*.18,-.56,.56)
    c = np.sin(np.radians(rng.choice(np.arange(24,89,4),n)))
    r,g,b = transmit(p,q,c)
    flat = np.sqrt((1-c*c)/(IOR[1]**2-1+c*c))
    x = np.stack([p*3,q*3,(c-.73)*4,p*c*3,q*c*3,p*q*12,p*p*10,q*q*10],1)
    # High gain for dispersion keeps small wavelength differences in the loss.
    y = np.column_stack(((g-np.stack([flat,flat*0],1))*10,(r-g)*130,(b-g)*130,p*0,q*0))
    return x,y

def volume(length,depth,k,c,samples):
    """Next-event estimates for a differential scattering site and diffuse wall.
    For wall paths 'length' is perpendicular distance to the nearest tile.
    Cosine sample its hemisphere. Reject paths that exit above the water."""
    length,depth,k,c = np.broadcast_arrays(length,depth,k,c)
    mu = np.sqrt(1-(1-c*c)/IOR[1]**2)
    bounce = np.zeros((*length.shape,3))
    for _ in range(samples):
        r2 = rng.random(length.shape)
        ray = length/np.sqrt(1-r2)
        hit = depth + ray*np.sqrt(r2)*np.cos(2*np.pi*rng.random(length.shape))
        path = np.where(hit>0,ray+np.maximum(hit,0)/mu,1e4)
        bounce += np.exp(-K*(k*path)[...,None])
    bounce *= np.array([.32,.73,.79])/samples
    trans = np.exp(-K*(k*length)[...,None])
    scatter = np.exp(-K*(k*(length+depth/mu))[...,None])*k[...,None]
    x = np.stack([length*.2-1,depth*.5-1,k-1,(c-.73)*4,
                  k*length*.1,k*depth*.25,np.exp(-length),np.exp(-depth)],-1)
    return x,np.concatenate([trans,scatter,bounce,np.zeros_like(bounce)],-1)

def medium(n):
    return volume(10*rng.random(n)**2,4*rng.random(n)**1.4,rng.uniform(.5,2,n),
                  np.sin(np.radians(rng.choice(np.arange(24,89,4),n))),64)

def fit(name, data, steps):
    x,y = [torch.tensor(a,dtype=torch.float32) for a in data]
    model = nn.Sequential(nn.Linear(8,32),nn.Tanh(),nn.Linear(32,32),nn.Tanh(),nn.Linear(32,y.shape[1]))
    opt = torch.optim.Adam(model.parameters(),lr=.005)
    start = time.perf_counter()
    for i in range(steps):
        if i in (int(steps*.72),int(steps*.91)): opt.param_groups[0]['lr'] *= .2
        ids=torch.randint(len(x),(1024,))
        e=model(x[ids])-y[ids]
        loss=(e*e).mean()
        opt.zero_grad()
        loss.backward()
        opt.step()
    elapsed=time.perf_counter()-start
    # Column-major, four output channels per WGSL vector.
    weights=np.concatenate([a.detach().numpy().T.flatten() for a in model.parameters()]).astype('<f4')
    weights.tofile(out/(name+'.bin'))
    stats[name]=dict(seconds=elapsed,bytes=weights.nbytes,final_batch_mse=loss.item())
    print(name,stats[name],flush=True)

if __name__=='__main__':
    fit('beam',beam(262144),11500)
    fit('medium',medium(196608),10500)
    (out/'fit.json').write_text(json.dumps(stats,indent=2)+'\n')
