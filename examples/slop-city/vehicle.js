// Thin JS bridge for the zero-import Blood WASM swappable driving/flying solver.
// Owns zero physics formulas: all kinematics, drift, boost, VTOL morph and
// high-pass chase camera state live in vehicle/vehicle.blood.

const LANES = 48

export class VehicleSim {
  constructor(module) {
    const inst = new WebAssembly.Instance(module, {})
    this.exports = inst.exports
    this.ptr = this.exports.blood_alloc(LANES * 8, 8)
    this.buf = new Float64Array(this.exports.memory.buffer, this.ptr, LANES)
  }

  init(startX, startZ, startFly = false, autoMode = true) {
    this.exports.init_vehicle(this.ptr, LANES, startX, startZ, startFly ? 1 : 0, autoMode ? 1 : 0)
  }

  setAuto(autoMode) {
    this.buf[39] = autoMode ? 1 : 0
  }

  swap(wantFly) {
    const next = wantFly == null ? !(this.buf[16] > 0.5) : !!wantFly
    return this.exports.swap_mode(this.ptr, LANES, next ? 1 : 0) === 1
  }

  step(dt, input, groundY, waterDepth) {
    this.exports.step_vehicle(
      this.ptr,
      LANES,
      dt,
      input.throttle ?? 0,
      input.brake ?? 0,
      input.steer ?? 0,
      input.lift ?? 0,
      input.boost ?? 0,
      input.drift ?? 0,
      groundY,
      waterDepth,
    )
  }

  snapshot() {
    const b = this.buf
    return {
      x: b[0],
      y: b[1],
      z: b[2],
      vx: b[3],
      vy: b[4],
      vz: b[5],
      yaw: b[6],
      pitch: b[8],
      roll: b[10],
      speed: b[12],
      turn: b[13],
      slip: b[14],
      drift: b[15],
      flying: b[16] > 0.5,
      morph: b[17],
      boostEnergy: b[18],
      boostLevel: b[19],
      thrusterGlow: b[20],
      wheelSpin: b[21],
      brake: b[22] > 0.5,
      time: b[23],
      cam: {
        heading: b[28],
        jerk: b[29],
        jerkV: b[30],
        latG: b[31],
        accel: b[32],
        fov: b[33],
        dist: b[34],
        height: b[35],
        pitch: b[36],
        roll: b[37],
        gear: b[38],
      },
    }
  }

  // Clamp ground-mode position after traffic collision resolution without touching flight kinematics.
  applyGroundContact(x, z, speed) {
    this.buf[0] = x
    this.buf[2] = z
    this.buf[12] = speed
  }
}
