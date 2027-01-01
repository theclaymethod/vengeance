# Volume lighting

Import `createVolumeLight` from [volume.js](../volume.js). The numerical
reference is the default. Set `learned: true` in `encode` to use the fitted field.

```js
const light = await createVolumeLight(device, density, {size: 32})
// Once per submission, after updating density and before sampling light.cache
light.encode(encoder, {lamp: [-0.34, 0.13, 0.1]})
// Call light.destroy() when finished. The input density belongs to the caller.
```

Supply a filterable 3D texture with TEXTURE_BINDING usage and density in red
from 0 to 1. Update its contents in place.
The output side length must be divisible by four and defaults to 32.
`cache` is a 3D RGBA16Float texture with linear RGB radiance and sampled
density in alpha. Integrate extinction and tone map in your renderer.

Positions use a cube from −1 to 1. Defaults are eye [0,0,−3], lamp [0,0,0]
and sun direction [−0.7,0.56,−0.5]. Both paths sample eight points per
optical-depth ray. The 3,936 INT8 weights approximate the numerical
scattering function using six inputs. Neither path simulates gas motion
or maintains lighting history. The numerical reference is approximate.
There is no measured speed advantage implied by the solver names.

Scattering uses the Fireflight smoke model and its numerical teacher.
See the [Fireflight license](model/LICENSE).
