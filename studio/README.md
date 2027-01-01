# Studio

`vgpu` is a declarative GPU layer for Blood over [bgpu](https://github.com/Joseluk/bgpu), modelled on [vercel-labs/vgpu](https://github.com/vercel-labs/vgpu). Shaders are WGSL. Bindings and uniform members are matched by name, and a frame is a list of passes checked in full before anything is submitted.

From this directory, with Blood 0.0.30:

```sh
scripts/fetch-bgpu.sh
blood test pkg/vgpu
```

The fetch script clones a pinned bgpu commit into `.scratch/refs/bgpu` and applies a loader patch.

- [pkg/vgpu](pkg/vgpu) has devices, bindings, frames, the meshlet culler and `StudioParams` with `hdr_stats`.
- [shaders/studio](shaders/studio) has `pbr_studio.wgsl`, a rectangle-lit PBR preview, and `post_grade.wgsl`, bloom with ACES or AgX.
- [../vgpu-metal](../vgpu-metal) is the same API straight onto Metal.

Not supported: samplers other than one trilinear clamp, volume formats other than RGBA16F, blending, texture upload, vertex buffers, indirect dispatch, target formats other than RGBA8 and RGBA16F, and bind groups other than 0.
