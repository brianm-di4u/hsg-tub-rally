// Tub dynamics: a 2D rigid body (x, z, yaw; forward/lateral speed) plus a separate vertical channel, queried
// against the baked track surface. Deterministic: fixed dt, no wall-clock, no Math.random.
// Pushing follows the real rules' spirit: four attendants push, the captain steers (rules 4–5).
import { GAL_KG, REF_MASS, kartStats } from '../data/teams.js';
import { makeWater, stepWater, jolt, addWater } from './water.js';
import { LIMIT, TUB_R, TUB_OFF } from './track.js';

const { max, min, abs, hypot, sin, cos, atan2, sign } = Math;
// arcade gravity for airtime (m/s²)
export const G = 22;
// Push thrust (S1-04): front-loaded so a stopped tub is back at 90% of top speed in about 4 s (was 5.9 s).
// push acceleration at rest for the reference mass (m/s²); was 8.6
const A0 = 9.4;
// how steeply thrust falls away as speed nears the cap; was 1.6
const THRUST_EXP = 2;
// a full Stock tub with captain
const M0 = REF_MASS;
const HOP_V = 3.4;
// protected window after the fumble circle ends (s)
const HIT_IMMUNE_T = 1.0;
export const CIRCLE_T = 1.4;
export const HOP_BUF_TICKS = 3;
// power-slide charge thresholds (s)
export const WARM_T = 0.85, HOT_T = 1.9;
// Wall contact (S1-01). A touch costs speed once, in proportion to how square it is; staying against a wall
// only scrapes. Old rule: vt *= 0.93 every tick of contact (soft verge 0.985), which pinned the tub near 1.6 m/s.
// share of the along-wall speed lost by a square hit; a graze at angle a loses 0.5*sin(a)
const WALL_LOSS = 0.5;
// the soft verge costs this fraction of the hard-wall loss
const WALL_SOFT = 0.4;
// contact closer together than this (s) is one continuing touch, not a new hit
const WALL_HOLD = 0.15;
// m/s^2 of friction while sliding along a wall
const WALL_SCRAPE = 2.2;
// approach speed into the wall (m/s) above which the attendants fumble the grip (was 9)
const WALL_SWAP_VN = 11;
// how fast the nose swings along the wall (per s; was 3)
const WALL_ALIGN = 6;

export const SURF_CAP = { road: 1, curb: 0.93, gravel: 0.66, grass: 0.58, water: 0.7 };

export function makeKart(id, teamId, classId, pose, opts = {}) {
  const stats = kartStats(teamId, classId, opts.mods);
  return {
    id, team: teamId, human: !!opts.human, stats,
    x: pose.x, z: pose.z, y: pose.y, vy: 0, vyG: 0, yaw: pose.yaw, vf: 0, vl: 0, yawRate: 0,
    air: false, airT: 0, steer: 0, drift: 0, driftT: 0, charge: 0, stage: 0, boostT: 0, boostKind: '',
    state: 'run', stateT: 0, falseStart: false, water: makeWater(stats.capGal),
    items: { towel: true, mat: true, soap: true, loofah: true }, dropped: null, hitImmune: 0, held: null, heldN: 0, tickets: 0,
    s: pose.s ?? 0, d: 0, lap: 0, lapMax: 0, cpNext: 0, progress: 0, place: 0, finished: false, finishT: 0, lapTimes: [],
    lapStart: 0, safeS: pose.s ?? 0, offT: 0, wallT: 0, wallHold: 0, surfType: 'road', shield: 0, bubbleT: 0, hoseT: 0, sprayT: 0, bribes: 0,
    runPhase: 0, lastHop: false, hopBuf: 0, events: [], stats_: { hits: 0, fumbles: 0, walls: 0, offroad: 0, drifts: 0, boosts: 0 },
  };
}

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

// One fixed step. `inp` = {steer -1..1 (right +), push 0..1, brake bool, hop bool}. Returns nothing; mutates k.
// Check the threshold during the tick, before the final elimination event is recorded.
export const retired = k => k.finished || k.out || (k.arena && k.water.gal <= 0.2);

export function stepKart(k, inp, track, dt, env = {}) {
  const st = k.stats, w = k.water;
  k.events.length = 0;
  const sf = track.surface(k.x, k.z, k.s);
  k.s = sf.s; k.d = sf.d; k.surfType = sf.type;
  const mass = st.tubKg + w.gal * GAL_KG;
  const mF = Math.pow(M0 / mass, 0.55);
  const fx = sin(k.yaw), fz = cos(k.yaw), rx = -fz, rz = fx;
  const v0x = fx * k.vf + rx * k.vl, v0z = fz * k.vf + rz * k.vl;

  // --- state timers (fumble circle, grip swap, rescue)
  if (k.hitImmune > 0) k.hitImmune = max(0, k.hitImmune - dt);
  if (k.state !== 'run' && k.state !== 'finished') {
    k.stateT -= dt;
    if (k.stateT <= 0) {
      if (k.state === 'rescue') respawn(k, track);
      if (k.state === 'circle') {
        k.hitImmune = HIT_IMMUNE_T;
        if (k.dropped && !k.items[k.dropped]) k.events.push({ type: 'regrip', item: k.dropped });
      }
      k.state = 'run';
      if (k.dropped) { k.items[k.dropped] = true; k.dropped = null; k.fumbleWhy = ''; }
    }
  }
  if (k.state !== 'swap') k.falseStart = false;
  if (k.state === 'rescue') { k.vf = 0; k.vl = 0; k.hopBuf = 0; return; }

  // --- caps and forces
  let cap = st.vTop * (SURF_CAP[sf.type] ?? 1) * (env.capMul ?? 1);
  if (sf.type === 'curb' || sf.type === 'grass' || sf.type === 'gravel' || sf.type === 'water') k.offT += dt; else k.offT = 0;
  if (k.bubbleT > 0) { cap = st.vTop * 1.05; k.bubbleT -= dt; }
  // bone dry: attendants slip on a dry tub
  if (w.gal <= 0.01) cap *= 0.94;
  // W6-P-N03: wall grip changes admit 35% requested Push; false starts (0.7 s), circle, rescue, and judge admit none.
  const sw = k.state === 'swap' && !k.falseStart;
  let push = (k.state === 'run' || sw) && !k.finished ? clamp(inp.push, 0, 1) * (sw ? 0.35 : 1) : 0;
  if (k.boostT > 0) { cap *= 1.32; k.boostT = max(0, k.boostT - dt); if (k.boostT <= 0) k.boostKind = ''; push = max(push, 1); }
  if (k.hoseT > 0) { cap *= 1.42; k.hoseT = max(0, k.hoseT - dt); push = 1; }
  const g = !k.air;

  if (g) {
    const vRel = k.vf / cap;
    if (push > 0 && k.vf < cap) k.vf += A0 * st.push * mF * push * max(0, 1 - Math.pow(max(0, vRel), THRUST_EXP)) * dt * (k.boostT > 0 || k.hoseT > 0 ? 1.8 : 1);
    if (k.vf > cap) k.vf = max(cap, k.vf - (sf.type === 'road' ? 5 : 11) * dt);
    if (inp.brake) {
      if (k.vf > 0.5) k.vf -= 15 * dt;
      else if (k.state === 'run') k.vf = max(-5.5, k.vf - 6 * dt);
    }
    // rolling resistance and drag
    const drag = (0.45 + 0.0065 * k.vf * k.vf) * (push > 0 ? 0.4 : 1);
    if (k.vf > 0) k.vf = max(0, k.vf - drag * dt); else if (k.vf < 0) k.vf = min(0, k.vf + drag * dt);
    if (k.state === 'circle') k.vf *= max(0, 1 - 4.5 * dt);
    // gravity along the slope: grade along the heading
    const c = sf.c, along = fx * c.tx + fz * c.tz;
    const grade = track.grade[c.i] * along;
    k.vf -= 9.81 * grade * 0.75 * dt;
  }

  // --- steering and power slide
  const wt = clamp(inp.steer, -1, 1);
  k.steer += (wt - k.steer) * min(1, dt * 11);
  const spd = abs(k.vf);
  const vF = clamp(spd / 5, 0, 1) * (1 - 0.32 * clamp((spd - 12) / 12, 0, 1));
  let yt = -k.steer * 2.25 * st.turn * vF * Math.pow(M0 / mass, 0.22);
  if (k.vf < 0) yt = -yt;

  // W4-S2-03: separate pressed edge from held level and retain one fresh human Hop edge for up to 3 active ticks
  // including its origin near landing or fumble-circle exit; unasked drivers (AI, ghosts, balance) never buffer.
  const hH = !!(inp.hopHeld ?? inp.hop), hP = inp.hopP != null ? !!inp.hopP : (!!inp.hop && !k.lastHop);
  k.lastHop = hH;
  const canH = g && k.state === 'run' && !k.finished;
  if (!inp.asked || k.finished || (k.state !== 'run' && k.state !== 'circle')) k.hopBuf = 0;
  else if (hP && !canH) k.hopBuf = HOP_BUF_TICKS;
  if ((hP || k.hopBuf > 0) && canH) {
    k.hopBuf = 0; k.vy = HOP_V; k.air = true; k.airT = 0;
    // S1-09 / W4-S2-02: for human input (inp.asked) a decisive current direction before assist (>0.25) beats residual smoothed steer;
    // unasked drivers (AI, par ghosts, balance) keep the smoothed gate unchanged.
    const raw = inp.rawSteer != null ? clamp(inp.rawSteer, -1, 1) : wt;
    const lean = inp.asked && abs(raw) > 0.25 ? raw : abs(k.steer) > 0.25 ? k.steer : 0;
    if (lean && k.vf > 8 && (hH || hP)) { k.drift = sign(lean); k.driftT = k.charge = k.stage = 0; k.stats_.drifts++; }
  } else if (k.hopBuf > 0) k.hopBuf--;
  if (k.drift) {
    const dir = k.drift;
    // -1 = widen, +1 = tighten
    const s = clamp(k.steer * dir, -1, 1);
    yt = -dir * (1.25 + 0.95 * s) * st.turn * vF;
    if (g) {
      k.driftT += dt;
      k.charge += dt * (0.7 + 0.5 * max(0, s)) * (st.charge ?? 1);
      const ns = k.charge >= HOT_T ? 2 : k.charge >= WARM_T ? 1 : 0;
      if (ns > k.stage) { k.stage = ns; k.events.push({ type: 'charge', stage: ns }); }
    }
    if (!(hH || hP) || k.vf < 6 || k.state !== 'run' || (g && k.steer * dir < -0.85 && k.driftT > 0.3)) {
      if (k.stage > 0 && k.state === 'run') {
        k.boostT = max(k.boostT, k.stage === 2 ? 1.25 : 0.65);
        k.boostKind = k.stage === 2 ? 'hot' : 'warm';
        k.stats_.boosts++;
        k.events.push({ type: 'boost', kind: k.boostKind });
      }
      k.drift = k.charge = k.stage = 0;
    }
  }
  if (k.taskBeat) {
    k.taskBeat.t -= dt;
    if (k.taskBeat.t <= 0 || k.state !== 'run' || k.air || k.drift || k.task || k.finished || (k.taskBeat.id !== 'toss' && (abs(k.vf) > 0.3 || abs(wt) > 0.25))) k.taskBeat = null;
  }
  k.yawRate += (yt - k.yawRate) * min(1, dt * (g ? 9 : 2.5));
  if (k.state === 'circle') k.yawRate *= 0.5;
  k.yaw += k.yawRate * dt;

  // lateral slip: grips back to zero; in a slide it is pushed outward
  if (k.drift) k.vl += (-k.drift * 0.24 * k.vf - k.vl) * min(1, dt * 4);
  else {
    const grip = (g ? 9 : 1.2) * st.grip * (sf.type === 'road' ? 1 : 0.75);
    k.vl *= max(0, 1 - grip * dt);
  }

  // --- integrate position
  const nfx = sin(k.yaw), nfz = cos(k.yaw), nrx = -nfz, nrz = nfx;
  let vx = nfx * k.vf + nrx * k.vl, vz = nfz * k.vf + nrz * k.vl;
  k.x += vx * dt; k.z += vz * dt;

  // --- limits: walls, rails, soft boundaries, drops
  const s2 = track.surface(k.x, k.z, k.s);
  const lim = track.legalCenterLim(s2, k.yaw);
  if (s2.ad > lim) {
    const side = sign(s2.d) || 1;
    if (s2.limType === LIMIT.DROP && k.bubbleT <= 0) {
      if (s2.ad > lim + 1.5) { fall(k, track); return; }
    } else {
      const p = track.point(s2.s, side * lim);
      k.x = p.x; k.z = p.z;
      // outward normal
      const c = s2.c, tnx = -c.tz * side, tnz = c.tx * side;
      let vn = vx * tnx + vz * tnz;
      let vt = vx * c.tx + vz * c.tz;
      if (vn > 0) {
        const vnIn = vn;
        const soft = s2.limType === LIMIT.SOFT;
        // the first tick of a touch
        const fresh = k.wallHold <= 0;
        if (!soft && fresh && vn > 5.5) {
          k.stats_.walls++; k.wallT = 0.4;
          k.events.push({ type: 'wall', v: vn });
          jolt(w, 0, side * vn, 0.08 * vn);
          if (vn > WALL_SWAP_VN && k.state === 'run') { k.state = 'swap'; k.stateT = 0.55; k.events.push({ type: 'swap' }); }
        }
        if (fresh) {
          const square = clamp(vn / max(hypot(vx, vz), 1), 0, 1);
          vt *= 1 - WALL_LOSS * (st.wall ?? 1) * square * (soft ? WALL_SOFT : 1);
        } else {
          const f = min(abs(vt), WALL_SCRAPE * (soft ? WALL_SOFT : 1) * dt);
          vt -= sign(vt) * f;
        }
        k.wallHold = WALL_HOLD;
        vn = soft ? 0 : -vn * 0.3;
        vx = c.tx * vt + tnx * vn; vz = c.tz * vt + tnz * vn;
        k.vf = vx * nfx + vz * nfz;
        k.vl = vx * nrx + vz * nrz;
        // nose turns along the wall
        const tyaw = atan2(c.tx * sign(vt || 1), c.tz * sign(vt || 1));
        let dy = tyaw - k.yaw; dy = atan2(sin(dy), cos(dy));
        k.yaw += dy * min(1, dt * WALL_ALIGN);
        // keep steep low-speed street-rail alignment flush as tubReach shrinks with yaw
        if (!soft && vnIn <= 3 && abs(dy) > 0.5) {
          const lim2 = track.legalCenterLim(s2, k.yaw);
          if (lim2 > lim) { const p2 = track.point(s2.s, side * lim2); k.x = p2.x; k.z = p2.z; }
        }
      }
    }
  }
  k.wallT = max(0, k.wallT - dt);
  k.wallHold = max(0, k.wallHold - dt);

  // --- vertical channel
  const s3 = track.surface(k.x, k.z, s2.s);
  k.s = s3.s; k.d = s3.d;
  const h = s3.h;
  if (k.air) {
    k.vy -= G * dt; k.y += k.vy * dt; k.airT += dt;
    if (k.y <= h) {
      const impact = -k.vy;
      k.y = h; k.air = false; k.vyG = 0; k.vy = 0; k.lastImpact = impact;
      if (impact > 5.5) {
        k.events.push({ type: 'land', v: impact });
        jolt(w, 0, 0, 0.05 * (impact - 5.5) * (impact - 5.5) * st.slosh);
      }
    }
  } else {
    const vyg = (h - k.y) / dt;
    if (vyg - k.vyG < -G * dt * 1.15 && k.vf > 10) {
      k.air = true; k.airT = 0; k.vy = k.vyG; k.y += k.vy * dt;
    } else { k.y = h; k.vyG = vyg; }
  }

  // --- water: acceleration in the tub's frame (the velocity change already includes the turn's centripetal part)
  const ax = (vx - v0x) / dt, az = (vz - v0z) / dt;
  let aF = ax * nfx + az * nfz, aR = ax * nrx + az * nrz;
  if (!g) { aF *= 0.2; aR *= 0.2; }
  aF = clamp(aF, -40, 40); aR = clamp(aR, -40, 40);
  stepWater(w, aF, aR, st, dt);

  if (!env.deferZones) applyZones(k, track, dt);
  if (k.state === 'run' && !k.finished) k.runPhase += dt * (2.2 + abs(k.vf) * 0.45);
  if (k.state === 'circle') k.runPhase += dt * 9;
  if (k.state === 'run' && s3.ad < track.legalCenterLim(s3, k.yaw) - 1.5 && s3.type !== 'water') k.safeS = k.s;
}

// Refill zones, plaza approaches, crowds, and creek fords (called after final settled poses in stepRace)
export function applyZones(k, track, dt) {
  const w = k.water;
  w.gain = { refill: 0, ford: 0, crowd: 0 };
  const zones = !retired(k) ? track.zonesAt(k.s, k.d) : [];
  const arenaRefill = k.arena ? zones.find((z) => z.type === 'refill') : null;
  if (k.jug) {
    if (!k.jug.used) {
      if (arenaRefill !== k.jug.zn) k.jug = null;
    } else {
      const clear = track.zoneClearance(k.jug.zn, k.s, k.d);
      if (hypot(clear.ds / 6, clear.dd / 3.8) >= 1) k.jug = null;
    }
  }
  const payZn = !k.arena ? zones.find((z) => z.type === 'refill' || z.type === 'ford') : null;
  if (!payZn || payZn !== k._payZn) { k._payZn = payZn || null; k._payPaid = false; }
  for (const zn of zones) {
    if (zn.type === 'refill' && k.arena) {
      // A valid pass requires >= 4 m of continuous moving traversal (>= 2 m/s) in a marked approach,
      // paying once per visit and rearming only after genuinely leaving the spent zone.
      if (k.jug && k.jug.used) continue;
      if (!k.jug) {
        k.jug = { zn, s: k.s, lastS: k.s, travel: 0, used: false };
      } else {
        const stepDist = abs(track.ds(k.jug.lastS, k.s));
        const speed = max(hypot(k.vf, k.vl), stepDist / max(dt, 1e-6));
        k.jug.lastS = k.s;
        if (speed < 2.0) {
          k.jug.s = k.s;
          k.jug.travel = 0;
        } else {
          k.jug.travel += stepDist;
          if (k.jug.travel >= 4 && abs(track.ds(k.jug.s, k.s)) >= 4) {
            k.jug.used = true;
            const gain = addWater(w, zn.rate, 'refill');
            if (gain > 0) { w.gain.refill += gain; k.events.push({ type: 'jug', gain, source: 'refill' }); }
          }
        }
      }
    } else if (zn.type === 'refill') w.gain.refill += addWater(w, (zn.rate || 6) * dt, 'refill');
    else if (zn.type === 'crowd') w.gain.crowd += addWater(w, (zn.rate || 0.6) * dt, 'crowd');
    else if (zn.type === 'ford') w.gain.ford += addWater(w, (zn.rate || 9) * dt, 'ford');
  }
  if (payZn && !k._payPaid && (w.gain.refill > 1e-4 || w.gain.ford > 1e-4)) {
    k._payPaid = true;
    k.events.push({ type: 'refill', source: w.gain.ford > 1e-4 ? 'ford' : 'refill', gain: w.gain.refill + w.gain.ford });
  }
}

// Hit by an item or a hard shove: an attendant drops their item → stop and circle the tub (real rule 7).
export function fumble(k, rng, gal = 3) {
  if (k.state === 'rescue' || k.state === 'circle' || retired(k)) return false;
  if (k.bubbleT > 0 || k.hitImmune > 0) return false;
  if (k.shield > 0) {
    k.shield--;
    if (k.held === 'loofah') { k.heldN = k.shield; if (k.shield === 0) k.held = null; }
    k.events.push({ type: 'blocked' });
    return false;
  }
  const held = Object.keys(k.items).filter((id) => k.items[id]);
  const pick = held.length ? held[rng ? rng.int(held.length) : 0] : null;
  if (pick) { k.items[pick] = false; k.dropped = pick; }
  k.state = 'circle'; k.stateT = CIRCLE_T; k.drift = k.charge = k.stage = k.boostT = k.hoseT = k.hopBuf = 0; k.boostKind = '';
  k.stats_.hits++; k.stats_.fumbles++;
  jolt(k.water, 0, 0, gal);
  k.events.push({ type: 'fumble', item: pick });
  return true;
}

function fall(k, track) {
  k.stats_.falls = (k.stats_.falls || 0) + 1;
  k.state = 'rescue'; k.stateT = 2.2; k.drift = k.charge = k.stage = k.boostT = k.hoseT = k.hopBuf = 0; k.boostKind = ''; k.air = false;
  jolt(k.water, 0, 0, k.water.gal * 0.18);
  k.events.push({ type: 'fall' });
}

function respawn(k, track) {
  const s = track.wrapS(k.safeS - 6);
  const c = track.at(s);
  const line = track.a.line ? track.a.line[c.i] : 0;
  const p = track.point(s, line);
  k.x = p.x; k.z = p.z; k.y = p.y; k.vy = k.vyG = k.vl = k.yawRate = k.hopBuf = 0; k.air = false;
  k.yaw = atan2(c.tx, c.tz); k.vf = 4; k.s = s;
}

function clampKartToEdge(k, track) {
  const sf = track.surface(k.x, k.z, k.s);
  if (sf.limType === LIMIT.DROP) return 0;
  const lim = track.legalCenterLim(sf, k.yaw);
  if (sf.ad <= lim) return 0;
  const side = sign(sf.d) || 1, p = track.point(sf.s, side * lim), dx = p.x - k.x, dz = p.z - k.z;
  k.x = p.x; k.z = p.z;
  const c = sf.c, tnx = -c.tz * side, tnz = c.tx * side, v = worldVel(k), vn = v.x * tnx + v.z * tnz;
  if (vn > 0) {
    const vt = v.x * c.tx + v.z * c.tz, vn2 = sf.limType === LIMIT.SOFT ? 0 : -vn * 0.3;
    setWorldVel(k, c.tx * vt + tnx * vn2, c.tz * vt + tnz * vn2);
  }
  return [dx, dz];
}
export function collideKarts(karts, dt, track = null) {
  const R = TUB_R, OFF = TUB_OFF, n = karts.length, disp = track ? new Set() : null;
  const circ = (k, sgn) => ({ x: k.x + sin(k.yaw) * OFF * sgn, z: k.z + cos(k.yaw) * OFF * sgn });
  for (let i = 0; i < n; i++) {
    const a = karts[i];
    if (retired(a) || a.state === 'rescue') continue;
    for (let j = i + 1; j < n; j++) {
      const b = karts[j];
      if (retired(b) || b.state === 'rescue' || abs(a.y - b.y) > 1.6 || (a.x - b.x) ** 2 + (a.z - b.z) ** 2 > 16) continue;
      for (const sa of [-1, 1]) for (const sb of [-1, 1]) {
        if (a.arena && (retired(a) || retired(b))) break;
        const p = circ(a, sa), q = circ(b, sb);
        let dx = q.x - p.x, dz = q.z - p.z;
        const dist = hypot(dx, dz);
        if (dist >= 2 * R || dist < 1e-6) continue;
        dx /= dist; dz /= dist;
        const ma = a.stats.tubKg + a.water.gal * GAL_KG, mb = b.stats.tubKg + b.water.gal * GAL_KG;
        const pen = 2 * R - dist, wa = mb / (ma + mb), wb = ma / (ma + mb);
        a.x -= dx * pen * wa; a.z -= dz * pen * wa; b.x += dx * pen * wb; b.z += dz * pen * wb;
        if (track) {
          disp.add(a); disp.add(b);
          const ca = clampKartToEdge(a, track); if (ca) { b.x += ca[0]; b.z += ca[1]; }
          const cb = clampKartToEdge(b, track); if (cb) { a.x += cb[0]; a.z += cb[1]; clampKartToEdge(a, track); }
        }
        const va = worldVel(a), vb = worldVel(b), rel = (vb.x - va.x) * dx + (vb.z - va.z) * dz;
        if (rel < 0) {
          const jimp = -(1 + 0.45) * rel / (1 / ma + 1 / mb);
          setWorldVel(a, va.x - (jimp / ma) * dx, va.z - (jimp / ma) * dz);
          setWorldVel(b, vb.x + (jimp / mb) * dx, vb.z + (jimp / mb) * dz);
          if (-rel > 4) {
            jolt(a.water, 0, 0, 0.04 * -rel * (mb / ma) * (a.stats.bump ?? 1)); jolt(b.water, 0, 0, 0.04 * -rel * (ma / mb) * (b.stats.bump ?? 1));
            a.events.push({ type: 'bump', v: -rel }); b.events.push({ type: 'bump', v: -rel });
          }
        }
      }
    }
  }
  if (disp?.size) for (const k of disp) {
    clampKartToEdge(k, track);
    const sf = track.surface(k.x, k.z, k.s);
    k.s = sf.s; k.d = sf.d; k.surfType = sf.type; if (!k.air) k.y = sf.h;
  }
}
function worldVel(k) {
  const fx = sin(k.yaw), fz = cos(k.yaw);
  return { x: fx * k.vf - fz * k.vl, z: fz * k.vf + fx * k.vl };
}
function setWorldVel(k, x, z) {
  const fx = sin(k.yaw), fz = cos(k.yaw);
  k.vf = x * fx + z * fz;
  k.vl = -x * fz + z * fx;
}
