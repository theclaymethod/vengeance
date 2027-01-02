const LEAD = 1.5;
const LEAD_STEPS = 360;
export const KEY_FLOATS = 232;
export const MAX_STEPS = 360;
export const SHAKE_AT = 1.5;
export const SHAKE_SPAN = 1.5;
export const CYCLE = 24;
export const CUES = { shake: 0, soak: 1, trot: 2, play: 3, sit: 4 };

/** Thin view over dog_rig.wasm: one live dog, one scratch dog for recording the shake, and the key frames they write. */
export async function loadRig(bytes) {
  const { instance } = await WebAssembly.instantiate(bytes, {});
  const wasm = instance.exports;
  wasm.__wasm_call_ctors?.();
  const alloc = (size) => {
    const at = wasm.blood_alloc(size, 16) >>> 0;
    if (!at) throw new Error('dog_rig.wasm is out of memory');
    return at;
  };
  const keyCount = (MAX_STEPS + 1) * KEY_FLOATS;
  const state = wasm.dog_rig_state_bytes();
  const [live, scratch, keysAt, infoAt] = [alloc(state), alloc(state), alloc(keyCount * 4), alloc(160)];
  const keys = new Float32Array(wasm.memory.buffer, keysAt, keyCount);
  const info = new Float32Array(wasm.memory.buffer, infoAt, 40);
  new Uint8Array(wasm.memory.buffer, live, state).fill(0);
  new Uint8Array(wasm.memory.buffer, scratch, state).fill(0);

  let last = 0;
  const play = (dog, dt, steps, az, el) => {
    wasm.dog_rig_advance(dog, dt, steps, last, az, el, keysAt, keyCount, infoAt, 40);
    last = steps;
  };
  const settle = (dog, t, az, el) => {
    wasm.dog_rig_seek(dog, t - LEAD);
    play(dog, LEAD, LEAD_STEPS, az, el);
  };
  return {
    info,
    /** Key frames of the latest move, oldest first. */
    keys: () => keys.subarray(0, (last + 1) * KEY_FLOATS),
    advance: (dt, steps, az, el) => play(live, dt, steps, az, el),
    /** Draws time `t` from scratch: the keys cover the `span` seconds that lead up to it. */
    seek(t, span, steps, az, el) {
      settle(live, (t % CYCLE) - span, az, el);
      play(live, span, steps, az, el);
    },
    cue: (name) => wasm.dog_rig_cue(live, CUES[name]),
    recordShake() {
      settle(scratch, SHAKE_AT, 0, 0);
      play(scratch, SHAKE_SPAN, MAX_STEPS, 0, 0);
      return keys.slice();
    },
  };
}
