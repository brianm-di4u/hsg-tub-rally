// Chase camera on critically damped springs (pattern after hsg-property-game/src/js/board3d.js `damp`,
// Hot Springs Games, MIT). Sits behind and above the tub, looks a little ahead along the heading, swings out
// in slides, pulls back with speed and boosts, and can look backward.

export function damp(cur, target, lambda, dt) { return target + (cur - target) * Math.exp(-lambda * dt); }
function dampAngle(cur, target, lambda, dt) {
  let d = target - cur; d = Math.atan2(Math.sin(d), Math.cos(d));
  return target - d * Math.exp(-lambda * dt);
}

// was 0 (no lift)
export const CROWD_LIFT = 0.8;
export class ChaseCam {
  constructor(cam) {
    this.cam = cam;
    this.yaw = 0; this.x = 0; this.y = 5; this.z = 0; this.dist = 6.2; this.height = 2.5; this.fovKick = 0;
    this.shake = 0; this.punch = 0; this.roll = 0; this.init = false; this.mode = 'chase';
  }
  snap() { this.init = false; }
  update(k, pose, dt, opts = {}) {
    const back = opts.lookBack ? -1 : 1;
    const v = Math.abs(k.vf);
    const targetYaw = pose.yaw + (k.drift ? k.drift * 0.28 : 0) + (back < 0 ? Math.PI : 0);
    const portrait = opts.portrait ? 1 : 0;
    // in a tight turn the camera rises (up to 0.9 m) and tucks in a little, so the tubs queued through a hairpin show
    // above the crews in front of them
    const turn = Math.min(1, Math.abs(k.yawRate || 0) * 0.8);
    const dist = 6.3 + Math.min(1.5, v * 0.06) + (k.boostT > 0 && !opts.reducedMotion ? 0.8 : 0) + portrait * 1.6 - turn * 0.3;
    const snapped = !this.init;
    // S1-22: with three or more tubs close ahead (the back of the grid) the camera is 0.8 m higher, so the road shows over them
    this.lift = snapped ? (opts.crowded ? CROWD_LIFT : 0) : damp(this.lift || 0, opts.crowded ? CROWD_LIFT : 0, 2.5, dt);
    const height = 2.9 + Math.min(0.6, v * 0.02) + portrait * 1.6 + turn * 0.9 + this.lift;
    const reframed = !snapped && dt === 0 && (this._portrait !== portrait || this._baseFov !== (opts.baseFov || 62));
    this._portrait = portrait; this._baseFov = opts.baseFov || 62;
    if (snapped) { this.yaw = targetYaw; this.dist = dist; this.height = height; this.x = pose.x; this.y = pose.y; this.z = pose.z; this.liftY = undefined; this.init = true; }
    else if (reframed) { this.dist = dist; this.height = height; }
    this.yaw = dampAngle(this.yaw, targetYaw, opts.lookBack ? 30 : 5.5, dt);
    this.dist = damp(this.dist, dist, 3, dt);
    this.height = damp(this.height, height, 3, dt);
    this.x = damp(this.x, pose.x, 20, dt); this.z = damp(this.z, pose.z, 20, dt);
    this.y = damp(this.y, pose.y, k.air ? 4 : 10, dt);
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    let cx = this.x - fx * this.dist, cz = this.z - fz * this.dist, cy = this.y + this.height;
    // keep the camera above the ground under it, and the line of sight to the tub clear of rising terrain
    if (opts.groundAt) {
      const gKey = opts.groundKey ?? 0, c = this._gCache;
      let targetCy;
      if (c && c.fn === opts.groundAt && c.key === gKey && c.cx === cx && c.cz === cz && c.x === this.x && c.z === this.z && c.y === this.y && c.cy0 === cy) {
        targetCy = c.cy;
      } else {
        const cy0 = cy;
        const g = opts.groundAt(cx, cz, false); if (g != null && cy < g + 1.2) cy = g + 1.2;
        const ty = this.y + 1.2;
        for (const f of [0.25, 0.5, 0.75]) {
          const px = cx + (this.x - cx) * f, pz = cz + (this.z - cz) * f, gh = opts.groundAt(px, pz, true);
          const lineY = cy + (ty - cy) * f;
          if (gh != null && gh + 0.9 > lineY) cy += (gh + 0.9 - lineY) / (1 - f);
        }
        targetCy = cy;
        this._gCache = { fn: opts.groundAt, key: gKey, cx, cz, x: this.x, z: this.z, y: this.y, cy0, cy: targetCy };
      }
      this.liftY = damp(this.liftY ?? targetCy, targetCy, 8, dt); cy = Math.max(targetCy, this.liftY);
    }
    // shake and punch decay on the frame's real time (fxDt): a frozen review clock holds them, like every other effect
    const fxDt = opts.fxDt ?? dt;
    this.shake = opts.reducedMotion ? 0 : Math.max(0, this.shake - fxDt * 3);
    const sh = this.shake;
    const t = opts.time || 0;
    this.cam.position.set(cx + Math.sin(t * 47) * sh * 0.15, cy + Math.sin(t * 61) * sh * 0.12, cz);
    const look = 6 + portrait * 2;
    this.cam.lookAt(this.x + fx * look, this.y + 0.9 - portrait * 1.6, this.z + fz * look);
    // impacts jolt the view: a dip of up to ~5.6 degrees that eases out with the shake, plus a small ring
    if (sh > 0) this.cam.rotateX(-sh * sh * 0.098 + sh * 0.012 * Math.cos(t * 29));
    // lean into a power slide: up to 2.5 degrees of roll
    this.roll = snapped || opts.reducedMotion ? 0 : damp(this.roll, (k.drift || 0) * 0.044, 6, dt);
    if (this.roll) this.cam.rotateZ(this.roll);
    const fovT = (opts.baseFov || 62) + (k.boostT > 0 && !opts.reducedMotion ? 7 : 0) + Math.min(6, v * 0.18);
    this.fovKick = snapped || reframed ? fovT : damp(this.fovKick, fovT, 4, dt);
    // punch: a quick FOV kick (degrees) on slide releases and hits, gone in about 0.25 s
    this.punch = snapped || opts.reducedMotion ? 0 : Math.max(0, this.punch - fxDt * 20);
    const fov = this.fovKick + this.punch;
    if (Math.abs(this.cam.fov - fov) > 0.05) { this.cam.fov = fov; this.cam.updateProjectionMatrix(); }
  }
}
