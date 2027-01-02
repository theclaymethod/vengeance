const normalize = (v) => {
  const l = Math.hypot(...v) || 1;
  return v.map((x) => x / l);
};
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Column-major matrices for WebGPU clip space (z in [0, 1]). */
export function perspective(fov, aspect, near, far) {
  const f = 1 / Math.tan(fov / 2);
  const d = far / (near - far);
  return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, d, -1, 0, 0, near * d, 0]);
}

export function orthographic(half, near, far) {
  const d = 1 / (near - far);
  return new Float32Array([1 / half, 0, 0, 0, 0, 1 / half, 0, 0, 0, 0, d, 0, 0, 0, near * d, 1]);
}

export function lookAt(eye, target, upHint) {
  const back = normalize(eye.map((e, i) => e - target[i]));
  const right = normalize(cross(upHint, back));
  const up = cross(back, right);
  return {
    matrix: new Float32Array([
      right[0], up[0], back[0], 0,
      right[1], up[1], back[1], 0,
      right[2], up[2], back[2], 0,
      -dot(right, eye), -dot(up, eye), -dot(back, eye), 1,
    ]),
    right, up, forward: back.map((x) => -x),
  };
}

export function mul(a, b) {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      for (let k = 0; k < 4; k++) out[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
    }
  }
  return out;
}
