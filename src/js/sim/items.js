// Items, soap-bubble pickups, bath tickets and judge stands (all original, bath-themed; no item targets the
// leader). Pure sim: projectiles move on the same track surface as the tubs; hits call fumble() (real rule 7:
// an attendant drops their item and the team circles the tub).
import { fumble, retired } from './kart.js';
import { addWater, removeWater } from './water.js';
import { LIMIT } from './track.js';

const { max, min, abs, hypot, sin, cos } = Math;
export const SLICK_R = 2.0, SLICK_ARM = 0.3;
export const SPRAY_MIN = 0.5, SPRAY_MAX = 13, SPRAY_W0 = 1.2, SPRAY_SLOPE = 0.45;
export const HOSE_R = 2.6, TOWEL_TUB_R = 3.6, TOWEL_OBJ_R2 = 20;
export function roadNormal(track, s, d) {
  if (!track || !track.point) return [0, 1, 0];
  const pF = track.point(track.wrapS(s + 0.8), d), pB = track.point(track.wrapS(s - 0.8), d);
  const pR = track.point(s, d + 0.8), pL = track.point(s, d - 0.8);
  const ax = pF.x - pB.x, ay = pF.y - pB.y, az = pF.z - pB.z;
  const bx = pR.x - pL.x, by = pR.y - pL.y, bz = pR.z - pL.z;
  let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
  if (ny < 0) { nx = -nx; ny = -ny; nz = -nz; }
  const l = hypot(nx, ny, nz);
  return l > 1e-6 ? [nx / l, ny / l, nz / l] : [0, 1, 0];
}

export const ITEMS = {
  duck: { name: 'Rubber Duck', kind: 'shot', tip: 'Homes in on the tub ahead.' },
  soap: { name: 'Bar of Soap', kind: 'shot', tip: 'Slides ahead. Hold Brake to drop it behind.' },
  bomb: { name: 'Bath Bomb', kind: 'trap', tip: 'Lands as a slick ahead. Hold Brake to leave it behind.' },
  loofah: { name: 'Loofah Shield', kind: 'guard', tip: 'Three shield blocks (separate from crew gear). Use again to fling one.' },
  towel: { name: 'Towel Snap', kind: 'melee', tip: 'Snaps nearby tubs and swats shots away.' },
  jet: { name: 'Thermal Jet', kind: 'boost', tip: 'One burst of speed.' },
  jet3: { name: 'Triple Thermal Jet', kind: 'boost', uses: 3, tip: 'Three 1.5 s bursts. Each press refreshes the timer—space them out.' },
  blaster: { name: 'Water Blaster', kind: 'spray', tip: 'Sprays the tub ahead and transfers 35% of the spilled water.' },
  bubble: { name: 'Bubble Bath', kind: 'guard', tip: 'Hits bounce off for three seconds.' },
  hose: { name: 'Fire Hose', kind: 'boost', tip: 'Speed, up to 12 gal of water (capped at capacity), and shoves tubs aside.' },
};

// odds by place (1st … 8th): the front gets defensive items, the back gets catch-up items
export const ODDS = [
  { bomb: 32, soap: 34, loofah: 14, towel: 20 },
  { bomb: 18, soap: 26, loofah: 10, towel: 14, duck: 18, jet: 10, blaster: 4 },
  { bomb: 12, soap: 18, loofah: 7, towel: 12, duck: 24, jet: 14, blaster: 11, jet3: 2 },
  { bomb: 8, soap: 14, loofah: 5, towel: 10, duck: 26, jet: 16, blaster: 14, jet3: 6, bubble: 2 },
  { bomb: 4, soap: 8, loofah: 6, towel: 8, duck: 22, jet: 16, blaster: 16, jet3: 12, bubble: 6, hose: 2 },
  { bomb: 2, soap: 6, loofah: 4, towel: 6, duck: 20, jet: 14, blaster: 16, jet3: 16, bubble: 10, hose: 6 },
  { soap: 4, towel: 4, duck: 18, jet: 10, blaster: 14, jet3: 20, bubble: 16, hose: 14 },
  { duck: 16, jet: 8, blaster: 12, jet3: 22, bubble: 20, hose: 22 },
];

const ROW_FRACS = [0.13, 0.38, 0.6, 0.84];
const TICKET_FRACS = [0.27, 0.52, 0.74];
const BUBBLE_RESPAWN = 1.6, TICKET_RESPAWN = 10, MAX_TICKETS = 10, BRIBE_COST = 3;

export function makeItemState(track, opts = {}) {
  const st = { bubbles: [], tickets: [], live: [], nextId: 1, judges: [] };
  if (!track || opts.noItems) return st;
  const L = track.length;
  const rows = (track.zones || []).filter((z) => z.type === 'items').map((z) => (z.s0 + z.s1) / 2);
  const rowS = rows.length ? rows : ROW_FRACS.map((f) => f * L);
  for (const s of rowS) {
    const c = track.at(s), w = min(c.wl, c.wr) - 1.6;
    for (let k = 0; k < 4; k++) {
      const d = -w + (2 * w * k) / 3;
      const p = track.point(s, d);
      st.bubbles.push({ id: st.nextId++, s, d, x: p.x, y: p.y + 1.1, z: p.z, on: true, t: 0 });
    }
  }
  if (opts.mode === 'battle') return st;
  // Keep one offset side per ticket trio and ease lateral jumps within the road inset (W2-S5-08)
  const ln = track.a.line, cl = (c, v) => max(-c.wl + 1.5, min(c.wr - 1.5, v));
  for (const f of TICKET_FRACS) {
    const s0 = f * L, cs = [0, 5, 10].map((ds) => track.at(s0 + ds)), ls = cs.map((c) => (ln ? ln[c.i] : 0));
    const off = ls[0] + ls[1] + ls[2] > 0 ? -4 : 4, mid = cl(cs[1], ls[1] + off);
    for (let k = 0; k < 3; k++) {
      const s = s0 + k * 5, d = cl(cs[k], max(mid - 1.2, min(mid + 1.2, ls[k] + off))), p = track.point(s, d);
      st.tickets.push({ id: st.nextId++, s, d, x: p.x, y: p.y + 0.9, z: p.z, on: true, t: 0 });
    }
  }
  // one judge stand per lap with a bribe lane on the right edge (blue feather flags mark it)
  const jz = (track.zones || []).filter((z) => z.type === 'judge');
  const js = jz.length ? jz.map((z) => ({ s: (z.s0 + z.s1) / 2, side: z.d0 != null && z.d0 < 0 ? -1 : 1 })) : [{ s: 0.46 * L, side: 1 }];
  for (const j of js) {
    const c = track.at(j.s), w = j.side > 0 ? c.wr : c.wl;
    st.judges.push({ s: j.s, side: j.side, d0: j.side > 0 ? w - 4.5 : -w + 0.5, d1: j.side > 0 ? w - 0.5 : -w + 4.5, len: 14 });
  }
  return st;
}

function kartMass(k) { return k.stats.tubKg + k.water.gal * 3.785; }
const near = (a, b, r) => (a.x - b.x) ** 2 + (a.z - b.z) ** 2 < r * r && abs(a.y - b.y) < 2.5;

export function rollItem(rng, place) {
  const t = ODDS[max(0, min(7, place - 1))];
  return rng.weighted(Object.entries(t));
}

// S1-14, S5-21: what is coming at a kart. A live object another kart owns counts when it is within `range` metres and heading
// for the kart: a duck homing on it, or a soap whose line passes within INCOMING_MISS metres of it. Nearest first. along and
// side are where it is, relative to the kart's heading (side is positive to the right).
// m, m, seconds between two warnings to one kart
export const INCOMING_RANGE = 25, INCOMING_MISS = 2.5, INCOMING_GAP = 0.7;
export function incoming(race, k, range = INCOMING_RANGE) {
  const out = [];
  if (!race.items || k.state === 'rescue' || retired(k) || k.bubbleT > 0) return out;
  const fx = sin(k.yaw), fz = cos(k.yaw);
  for (const o of race.items.live) {
    if (o.owner === k.id || o.dead || abs(o.y - k.y) > 2.5) continue;
    const dx = o.x - k.x, dz = o.z - k.z, dist = hypot(dx, dz);
    if (dist > range) continue;
    if (o.type === 'duck') { if (o.target !== k.id) continue; } else if (o.type === 'soap') {
      const sp = hypot(o.vx, o.vz);
      if (sp < 4 || (-dx * o.vx - dz * o.vz) / (dist * sp || 1) < 0.9 || abs(dx * o.vz - dz * o.vx) / sp > INCOMING_MISS) continue;
    } else continue;
    out.push({ id: o.id, type: o.type, dist, dx, dz, along: dx * fx + dz * fz, side: -dx * fz + dz * fx });
  }
  return out.sort((a, b) => a.dist - b.dist);
}

// Project a threat vector (world dx/dz, or kart-relative along/side fallback) into displayed camera space,
// applying Mirror once so HUD edge and stereo alert pan always agree.
export function projectThreat(th, view, mirror = false) {
  if (!th) return { edge: '', along: 0, side: 0, pan: 0 };
  let along, rawSide, d;
  if (view && th.dx != null && th.dz != null) {
    along = th.dx * view.fx + th.dz * view.fz;
    rawSide = -th.dx * view.fz + th.dz * view.fx;
    d = hypot(th.dx, th.dz) || 1;
  } else if (th.along != null) {
    along = th.along;
    rawSide = th.side ?? 0;
    d = hypot(along, rawSide) || 1;
  } else {
    along = 0;
    rawSide = th.side ?? 0;
    d = 1;
  }
  const side = mirror ? -rawSide : rawSide;
  const edge = abs(along) >= abs(side) ? (along < 0 ? 'behind' : 'ahead') : side < 0 ? 'left' : 'right';
  const pan = max(-0.7, min(0.7, (side / d) * 0.7));
  return { edge, along, side, pan };
}

export function stepItems(race, track, inputs, dt) {
  const S = race.items, rng = race.rng.items, karts = race.karts;
  if (race.phase !== 'race') {
    for (const o of karts) { o._sprayHit = o._sprayed = o._hoseHit = o._hosed = false; o._hoseSide = 0; }
    return;
  }
  // pickups
  for (const b of S.bubbles) {
    if (!b.on) { b.t -= dt; if (b.t <= 0) b.on = true; continue; }
    for (const k of karts) {
      // S1-10: the player's tub, when it already holds an item, drives through and the bubble stays for the next tub. Rivals keep the
      // old rule (they use the bubble up): letting them skip it put more items in the field, and finishers under 10 gal rose from
      // 0.253 to 0.328 against a target of 0.04 to 0.30
      if (retired(k) || k.state === 'rescue' || (k.held && k.human) || !near(k, b, 1.9)) continue;
      b.on = false; b.t = BUBBLE_RESPAWN;
      if (!k.held) { k.held = rollItem(rng, k.place || 8); k.heldN = ITEMS[k.held].uses || 1; k.events.push({ type: 'pickup', item: k.held }); }
      break;
    }
  }
  for (const tk of S.tickets) {
    if (!tk.on) { tk.t -= dt; if (tk.t <= 0) tk.on = true; continue; }
    for (const k of karts) {
      if (retired(k) || k.state === 'rescue' || !near(k, tk, 1.7)) continue;
      tk.on = false; tk.t = TICKET_RESPAWN;
      if (k.tickets < MAX_TICKETS) { k.tickets++; k.events.push({ type: 'ticket', n: k.tickets }); }
      break;
    }
  }
  // judge stands: drive through the bribe lane with 3 tickets for a Head Start boost (real rules 17–18)
  for (const j of S.judges) {
    for (const k of karts) {
      if (retired(k)) continue;
      const ds = track.ds(j.s, k.s);
      if (ds < -j.len / 2 || ds > j.len / 2) { if (k._judge === j) k._judge = null; continue; }
      if (k.d < j.d0 || k.d > j.d1 || k._judge === j) continue;
      k._judge = j;
      if (k.tickets >= BRIBE_COST && k.state === 'run') {
        k.tickets -= BRIBE_COST; k.bribes = (k.bribes || 0) + 1;
        k.boostT = max(k.boostT, 1.5); k.boostKind = 'headstart';
        k.events.push({ type: 'bribe' });
      }
    }
  }
  // using items
  karts.forEach((k, i) => {
    if (!k.held || k.state === 'rescue' || retired(k)) return;
    const drv = race.drivers[i];
    let use = false, back = false;
    if (drv) ({ use, back } = aiItem(race, track, k, drv, dt));
    else { const inp = inputs[i] || {}; use = !!inp.item; back = !!(inp.brake || inp.back); }
    if (use) useItem(race, track, k, back);
  });
  // live objects
  for (const o of S.live) if (!o.dead) stepObject(race, track, o, dt);
  S.live = S.live.filter((o) => !o.dead);
  // the player is told once about the nearest live threat (and never twice within INCOMING_GAP seconds)
  for (const k of karts) {
    if (!k.human) continue;
    const th = incoming(race, k)[0];
    if (!th) continue;
    const o = S.live.find((x) => x.id === th.id && !x.dead);
    if (!o || o.warned || race.time - (k.warnT ?? -9) < INCOMING_GAP - 1e-6) continue;
    const prevWarnT = k.warnT ?? -9;
    o.warned = true;
    k.warnT = race.time;
    k.events.push({ type: 'incoming', id: th.id, by: th.type, dist: +th.dist.toFixed(1), dx: +th.dx.toFixed(2), dz: +th.dz.toFixed(2), side: +max(-1, min(1, th.side / (th.dist || 1))).toFixed(2), prevWarnT, warnAt: race.time });
  }
  // shields and sprays tick down (aggregate per target across all active sources so onsets fire once per episode)
  const sprayedNow = new Set(), hosedNow = new Map();
  for (const k of karts) {
    if (retired(k)) continue;
    if (k.sprayT > 0) {
      k.sprayT -= dt;
      const fx = sin(k.yaw), fz = cos(k.yaw);
      for (const o of karts) {
        if (o === k || retired(o) || o.state === 'rescue' || o.state === 'circle' || o.bubbleT > 0 || o.hitImmune > 0) continue;
        const dx = o.x - k.x, dz = o.z - k.z, along = dx * fx + dz * fz, side = abs(dx * -fz + dz * fx);
        if (along > SPRAY_MIN && along < SPRAY_MAX && side < SPRAY_W0 + along * SPRAY_SLOPE) {
          const g = removeWater(o.water, 4.5 * dt);
          addWater(k.water, g * 0.35, 'item');
          sprayedNow.add(o);
        }
      }
    }
    if (k.hoseT > 0) {
      for (const o of karts) {
        if (o === k || retired(o) || o.state === 'rescue' || o.state === 'circle' || o.bubbleT > 0 || o.hitImmune > 0 || !near(k, o, HOSE_R)) continue;
        const dx = o.x - k.x, dz = o.z - k.z, l = hypot(dx, dz) || 1;
        const push = ((dx / l) * -cos(o.yaw) + (dz / l) * sin(o.yaw)) * 8 * dt * 10;
        o.vl += push;
        removeWater(o.water, 1.5 * dt);
        hosedNow.set(o, (hosedNow.get(o) || 0) + push);
      }
    }
  }
  for (const o of karts) {
    o._sprayHit = sprayedNow.has(o);
    if (o._sprayHit) { if (!o._sprayed) { o._sprayed = true; o.events.push({ type: 'sprayed' }); } }
    else o._sprayed = false;
    const hPush = hosedNow.get(o);
    o._hoseHit = hPush !== undefined;
    if (o._hoseHit) {
      o._hoseSide = hPush < -1e-4 ? -1 : hPush > 1e-4 ? 1 : (o._hoseSide || 1);
      if (!o._hosed) { o._hosed = true; o.events.push({ type: 'hosed', side: o._hoseSide }); }
    } else {
      o._hosed = false; o._hoseSide = 0;
    }
  }
}

function spawn(S, o) { o.id = S.nextId++; o.t = 0; S.live.push(o); return o; }

export function useItem(race, track, k, back = false) {
  if (retired(k) || !k.held) return false;
  const S = race.items, item = k.held;
  const fx = sin(k.yaw), fz = cos(k.yaw);
  const ev = { type: 'use', item, action: item };
  switch (item) {
    case 'duck': {
      ev.action = 'throw';
      // paddles along the racing line to the next racer ahead (never the leader specifically)
      const ahead = race.karts.filter((o) => o !== k && !retired(o) && o.place === k.place - 1)[0] || null;
      spawn(S, { type: 'duck', owner: k.id, target: ahead ? ahead.id : -1, s: k.s + 2.5, d: k.d, x: k.x + fx * 2.5, z: k.z + fz * 2.5, y: k.y + 0.4, v: max(30, k.vf + 12), ttl: 12 });
      break;
    }
    case 'soap': {
      const dir = back ? -1 : 1, v = back ? 6 : max(28, k.vf + 12);
      ev.action = back ? 'drop' : 'throw'; ev.back = !!back;
      spawn(S, { type: 'soap', owner: k.id, x: k.x + fx * 2.4 * dir, z: k.z + fz * 2.4 * dir, y: k.y + 0.3, vx: fx * v * dir, vz: fz * v * dir, s: k.s, bounces: 0, ttl: back ? 25 : 7 });
      break;
    }
    case 'bomb': {
      ev.action = back ? 'drop' : 'throw'; ev.back = !!back;
      if (back) {
        const sx = k.x - fx * 2.6, sz = k.z - fz * 2.6;
        const sf = track ? track.surface(sx, sz, k.s) : { h: k.y, s: k.s, d: k.d || 0 };
        spawn(S, { type: 'slick', owner: k.id, x: sx, z: sz, y: sf.h, s: sf.s, ttl: 22, arm: SLICK_ARM, armed: false, landT: 0, liveT: 0, gn: roadNormal(track, sf.s, sf.d) });
      } else spawn(S, { type: 'bombArc', owner: k.id, x: k.x, z: k.z, y: k.y + 1, vx: fx * (k.vf + 14), vz: fz * (k.vf + 14), vy: 6, s: k.s, ttl: 3 });
      break;
    }
    case 'loofah':
      // fling one loofah forward when active, otherwise deploy 3 orbiting guard layers
      if (k.shield > 0) {
        ev.action = 'throw';
        k.shield--;
        k.heldN = k.shield;
        spawn(S, { type: 'soap', owner: k.id, x: k.x + fx * 2.4, z: k.z + fz * 2.4, y: k.y + 0.4, vx: fx * (k.vf + 10), vz: fz * (k.vf + 10), s: k.s, bounces: 2, ttl: 4, loofah: true });
        if (k.shield > 0) { ev.keep = true; }
      } else { ev.action = 'deploy'; k.shield = 3; ev.keep = true; k.heldN = 3; }
      break;
    case 'towel': {
      ev.action = 'snap';
      for (const o of race.karts) {
        if (o === k || retired(o) || !near(k, o, TOWEL_TUB_R)) continue;
        const did = fumble(o, race.rng.items, 2 * (race.hitMul || 1));
        if (did) {
          const dx = o.x - k.x, dz = o.z - k.z, l = hypot(dx, dz);
          const ux = l > 1e-4 ? dx / l : -fz, uz = l > 1e-4 ? dz / l : fx;
          const ofx = sin(o.yaw), ofz = cos(o.yaw);
          o.vf += (ux * ofx + uz * ofz) * 6;
          o.vl += (ux * -ofz + uz * ofx) * 6;
          k.events.push({ type: 'scored', on: o.id, by: 'towel' });
        }
      }
      let parried = 0;
      const parryPos = [];
      for (const o of S.live) {
        if (!o.dead && (o.type === 'soap' || o.type === 'duck') && (o.x - k.x) ** 2 + (o.z - k.z) ** 2 < TOWEL_OBJ_R2 && abs(o.y - k.y) < 2.5) {
          o.dead = true;
          parryPos.push([o.x, o.y, o.z]);
          parried++;
        }
      }
      ev.snap = true;
      if (parried > 0) { ev.parried = parried; ev.parryPos = parryPos; }
      break;
    }
    case 'jet': case 'jet3':
      ev.action = 'boost';
      k.boostT = max(k.boostT, 1.5); k.boostKind = 'jet'; k.boostSeq = (k.boostSeq || 0) + 1;
      break;
    case 'blaster': ev.action = 'spray'; k.sprayT = 1.6; break;
    case 'bubble': ev.action = 'guard'; k.bubbleT = 3.2; break;
    case 'hose': ev.action = 'boost'; k.hoseT = 3.6; k.boostSeq = (k.boostSeq || 0) + 1; addWater(k.water, 12, 'item'); break;
    default: return false;
  }
  k.events.push(ev);
  if (ev.parried) k.events.push({ type: 'parry', count: ev.parried });
  if (item === 'loofah') { if (!ev.keep) { k.held = null; k.heldN = 0; } return true; }
  k.heldN = max(0, (k.heldN || 1) - 1);
  if (k.heldN <= 0) k.held = null;
  return true;
}

function hitKart(race, o, k, gal) {
  if (k.bubbleT > 0 || k.hitImmune > 0 || k.state === 'rescue' || k.state === 'circle' || retired(k)) return false;
  const did = fumble(k, race.rng.items, gal * (race.hitMul || 1));
  o.dead = true;
  k.events.push({ type: 'hit', by: o.type, owner: o.owner, blocked: !did });
  const owner = race.karts[o.owner];
  if (owner && !retired(owner) && did) owner.events.push({ type: 'scored', on: k.id, by: o.type });
  return did;
}

function stepObject(race, track, o, dt) {
  if (o.dead) return;
  o.t += dt; o.ttl -= dt;
  if (o.ttl <= 0) { o.dead = true; return; }
  const karts = race.karts;
  if (o.type === 'duck') {
    const tgt = o.target >= 0 ? karts[o.target] : null;
    o.s = track.wrapS(o.s + o.v * dt);
    const c = track.at(o.s);
    const want = tgt && !retired(tgt) && tgt.state !== 'rescue' ? tgt.d : (track.a.line ? track.a.line[c.i] : 0);
    o.d += max(-10 * dt, min(10 * dt, want - o.d));
    const p = track.point(o.s, o.d);
    o.x = p.x; o.z = p.z; o.y = p.y + 0.4;
    for (const k of karts) {
      if (k.id === o.owner && o.t < 0.6) continue;
      if (!retired(k) && near(o, k, 1.8)) { hitKart(race, o, k, 4); if (o.dead) return; }
    }
    return;
  }
  if (o.type === 'soap') {
    o.x += o.vx * dt; o.z += o.vz * dt;
    const sf = track.surface(o.x, o.z, o.s);
    o.s = sf.s; o.y = sf.h + 0.25;
    if (sf.ad > sf.lim) {
      if (sf.limType === LIMIT.DROP || sf.limType === LIMIT.SOFT || o.bounces >= 4) { o.dead = true; return; }
      const side = Math.sign(sf.d) || 1, c = sf.c, nx = -c.tz * side, nz = c.tx * side;
      const vn = o.vx * nx + o.vz * nz;
      if (vn > 0) { o.vx -= 2 * vn * nx; o.vz -= 2 * vn * nz; o.bounces++; }
      const p = track.point(sf.s, side * (sf.lim - 0.2)); o.x = p.x; o.z = p.z;
    }
    const sp = hypot(o.vx, o.vz);
    if (sp > 1) { const k2 = max(0, 1 - 0.15 * dt); o.vx *= k2; o.vz *= k2; }
    for (const k of karts) {
      if (k.id === o.owner && o.t < 0.5) continue;
      if (!retired(k) && near(o, k, 1.6)) { hitKart(race, o, k, 3.5); if (o.dead) return; }
    }
    return;
  }
  if (o.type === 'bombArc') {
    o.vy -= 22 * dt; o.x += o.vx * dt; o.z += o.vz * dt; o.y += o.vy * dt;
    const sf = track.surface(o.x, o.z, o.s); o.s = sf.s;
    if (o.y <= sf.h) {
      o.type = 'slick'; o.y = sf.h; o.ttl = 22; o.arm = 0; o.armed = true; o.landT = 0; o.liveT = 0;
      o.gn = roadNormal(track, sf.s, sf.d);
    }
    return;
  }
  if (o.type === 'slick') {
    o.landT = (o.landT ?? o.t) + dt;
    if (o.arm > 0) {
      o.arm = max(0, o.arm - dt);
      if (o.arm <= 1e-6) o.arm = 0;
      if (o.arm > 0) { o.armed = false; return; }
      o.armed = true; o.liveT = 0;
    } else {
      o.armed = true;
      o.liveT = (o.liveT ?? 0) + dt;
    }
    for (const k of karts) {
      if (!retired(k) && near(o, k, SLICK_R)) {
        if (hitKart(race, o, k, 3.5)) k.yawRate += 4;
        if (o.dead) return;
      }
    }
  }
}

// AI item decisions: simple, situational, a little random (difficulty sets aggression).
// S3-13: rivals that hunt (Scald 0.5, Boil 1; Splash and Soak play as before) keep a duck until its target is in reach and a hose
// for a straight, but never longer than HOLD_MAX seconds.
const HOLD_MAX = 8, DUCK_REACH = 45;
function aiItem(race, track, k, drv, dt) {
  drv.itemDelay -= dt;
  if (drv.itemDelay > 0) return { use: false, back: false };
  drv.itemHold = (drv.itemHold || 0) + dt;
  const aggro = drv.cls.aggro, item = k.held, karts = race.karts;
  // Scald and Boil rivals aim at the player: a longer reach and a surer throw
  const hunt = drv.cls.hunt || 0;
  const reach = (r, base, extra) => base + (r.o.human ? extra * hunt : 0);
  const fx = sin(k.yaw), fz = cos(k.yaw);
  const rel = (o) => { const dx = o.x - k.x, dz = o.z - k.z; return { along: dx * fx + dz * fz, side: dx * -fz + dz * fx }; };
  const targets = karts.filter((o) => o !== k && !retired(o) && o.state !== 'rescue').map((o) => ({ o, ...rel(o) }));
  const ahead = targets.filter((r) => r.along > 0);
  const behind = targets.filter((r) => r.along < 0);
  const go = (back = false) => { drv.itemHold = 0; drv.itemDelay = (0.8 + race.rng.ai.next() * 2) * (1 - 0.35 * hunt); return { use: true, back }; };
  switch (item) {
    case 'duck': {
      if (k.place <= 1) break;
      const tgt = karts.find((o) => o !== k && !retired(o) && o.place === k.place - 1), r = tgt && rel(tgt);
      if (!hunt || drv.itemHold > HOLD_MAX || (r && r.along > 0 && r.along < DUCK_REACH)) return go();
      break;
    }
    case 'soap': {
      const inReach = ahead.filter((r) => r.along < reach(r, 35, 25) && abs(r.side) < 2.5);
      if (inReach.length && ((hunt > 0.4 && inReach.some((r) => r.o.human)) || race.rng.ai.next() < aggro)) return go(false);
      if (behind.some((r) => r.along > -reach(r, 18, 12))) return go(true);
      break;
    }
    case 'bomb': if (behind.some((r) => r.along > -reach(r, 22, 18)) || drv.t % 9 < dt) return go(true); break;
    case 'loofah': if (k.shield > 0 ? ahead.some((r) => r.along < 25 && abs(r.side) < 2.5) : behind.some((r) => r.along > -30)) return go(); break;
    case 'towel': if (targets.some(({ o }) => near(k, o, 3.2))) return go(); break;
    case 'jet': case 'jet3': { const vm = track.a.vmax; if (!vm || vm[track.at(k.s + 30).i] > 18) return go(); break; }
    case 'blaster': if (ahead.some((r) => r.along < reach(r, 11, 8) && abs(r.side) < 4)) return go(); break;
    case 'bubble': if (k.water.gal < k.water.cap * 0.35 || race.rng.ai.next() < 0.004) return go(); break;
    case 'hose': { const vm = track.a.vmax; if (!hunt || drv.itemHold > HOLD_MAX || !vm || vm[track.at(k.s + 25).i] > 18) return go(); break; }
    default: break;
  }
  return { use: false, back: false };
}
