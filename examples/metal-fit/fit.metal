// Input rows hold 80 frozen features and the target offset. Pad for MPS.
kernel void samples(device const float4 *weights [[buffer(0)]],
                    device const uint *indices [[buffer(1)]],
                    device const float *roughness [[buffer(2)]],
                    device float *rows [[buffer(3)]],
                    uint id [[thread_position_in_grid]]) {
    uint pixel = indices[id];
    float2 uv = (float2(pixel % 256, pixel / 256) + 0.5f) / 256;
    device float *row = rows + 84 * id;
    hidden(Patch{uv}, weights, row);
    row[80] = roughness[pixel] - 0.5f;
    row[81] = row[82] = row[83] = 0;
}

// One group maintains the gradient of 1/2 ||Xw-y||². Each coordinate
// minimizes the quadratic directly on the Vengeance INT8 lattice.
kernel void fit(device const float *gram [[buffer(0)]],
                device float *head [[buffer(1)]],
                uint j [[thread_index_in_threadgroup]]) {
    threadgroup float gradient[80], delta;
    device const float *row = gram + j * 84;
    float w = head[j], g = -row[80];
    for (uint k=0; k<80; k++) g += row[k]*head[k];
    gradient[j] = g;
    threadgroup_barrier(mem_flags::mem_threadgroup | mem_flags::mem_device);
    for (uint sweep=0; sweep<24; sweep++) {
        for (uint k=0; k<80; k++) {
            if (k==j) {
                float next = row[j] > 1e-6f ?
                    round(clamp(w-gradient[j]/row[j], -0.7f, 0.7f)*160)/160 : w;
                delta = next-w;
                w = next;
            }
            threadgroup_barrier(mem_flags::mem_threadgroup);
            gradient[j] += delta*row[k];
            threadgroup_barrier(mem_flags::mem_threadgroup);
        }
    }
    head[j] = w;
}
