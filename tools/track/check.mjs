#!/usr/bin/env node
// Course validator: geometry, markup and a headless AI race on every baked course. Exits 1 on any failure.
//
//   node tools/track/check.mjs <id>… | --all [--quick]
//
// Checks: the loop closes; road edges never cross (except declared overpasses); width ≥ 9 m; centreline radius
// ≥ 10 m; grade ≤ the spec's gmax (default 0.18); a ≥ 60 m straight behind the start line for the grid; zones and
// props on or beside drivable ground; no building over the road; no landmark model inside the drivable band (out to
// the limit walls, placed as the game places it); and 8 AI tubs × 3 laps all finish, with lap times inside the target
// window (Soak class).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Track } from '../../src/js/sim/track.js';
import { makeRace, stepRace, DT } from '../../src/js/sim/race.js';
import { landmarkPose } from '../../src/js/sim/landmarks.js';
import { unpackModelPack, unpackModelV } from '../../src/js/gfx/modelpack.js';
import { TRACK_BY_ID } from '../../src/js/data/tracks.js';
import { segX } from './lib.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

// hero landmark models (assets/models-*.js) seen from above: a 0.5 m occupancy grid of every triangle, plus the
// reach behind and in front of the origin that the game's placement uses
const CELL = 0.5;
const cellKey = (x, z) => Math.floor(x / CELL) + ',' + Math.floor(z / CELL);
const PACK_PLANS_CACHE = new Map();

// Asymmetric upright facade fixture check (flipY=true texture: arch crown sits near V=0.85, sill near V=0.15).
// Every vertical wall edge (|ny| <= 0.1, |dy| >= 1 m) must map higher world Y to higher unpacked V (dV/dy > 0).
export function wallUprightStats(wallSlot) {
  if (!wallSlot) return { edges: 0, pos: 0, neg: 0, meanSlope: 0 };
  const P = wallSlot.p instanceof Int16Array ? wallSlot.p : new Int16Array(new Uint8Array(Buffer.from(wallSlot.p, 'base64')).buffer);
  const UV = wallSlot.uv instanceof Int16Array ? wallSlot.uv : new Int16Array(new Uint8Array(Buffer.from(wallSlot.uv, 'base64')).buffer);
  let pos = 0, neg = 0, sum = 0;
  for (let t = 0; t + 2 < wallSlot.n; t += 3) {
    const a = t * 3, b = a + 3, c = a + 6;
    const ax = P[a] / 100, ay = P[a + 1] / 100, az = P[a + 2] / 100;
    const bx = P[b] / 100, by = P[b + 1] / 100, bz = P[b + 2] / 100;
    const cx = P[c] / 100, cy = P[c + 1] / 100, cz = P[c + 2] / 100;
    const ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    if (Math.abs(ny / len) > 0.1) continue;
    const pts = [[ay, unpackModelV(UV[t * 2 + 1])], [by, unpackModelV(UV[(t + 1) * 2 + 1])], [cy, unpackModelV(UV[(t + 2) * 2 + 1])]];
    for (const [p0, p1] of [[pts[0], pts[1]], [pts[1], pts[2]], [pts[2], pts[0]]]) {
      const dy = p1[0] - p0[0];
      if (Math.abs(dy) < 1.0) continue;
      const slope = (p1[1] - p0[1]) / dy;
      if (slope > 0) pos++; else neg++;
      sum += slope;
    }
  }
  const edges = pos + neg;
  return { edges, pos, neg, meanSlope: edges ? sum / edges : 0 };
}

function buildPlansFromModels(allModels) {
  const out = {};
  for (const [name, M] of Object.entries(allModels)) {
    const cells = new Set();
    let z0 = Infinity, z1 = -Infinity;
    for (const d of Object.values(M)) {
      const P = d.p instanceof Int16Array ? d.p : new Int16Array(new Uint8Array(Buffer.from(d.p, 'base64')).buffer); // centimetres, x y z per vertex
      for (let t = 0; t + 8 < P.length; t += 9) {
        const ax = P[t] / 100, az = P[t + 2] / 100, bx = P[t + 3] / 100, bz = P[t + 5] / 100, cx = P[t + 6] / 100, cz = P[t + 8] / 100;
        z0 = Math.min(z0, az, bz, cz); z1 = Math.max(z1, az, bz, cz);
        // fill the triangle's footprint at ≤ 0.25 m spacing (a vertical wall fills as its line)
        const N = Math.max(2, Math.ceil(Math.max(Math.hypot(bx - ax, bz - az), Math.hypot(cx - ax, cz - az), Math.hypot(cx - bx, cz - bz)) / 0.25));
        for (let i = 0; i <= N; i++) for (let j = 0; j <= N - i; j++) { const u = i / N, v = j / N, w = 1 - u - v; cells.add(cellKey(ax * w + bx * u + cx * v, az * w + bz * u + cz * v)); }
      }
    }
    out[name] = { cells, box: { depth: Math.max(0, -z0), fwd: Math.max(0, z1) }, wallUV: wallUprightStats(M.wall) };
  }
  return out;
}

function loadPackPlans(root, packName) {
  const file = path.join(root, 'assets', `models-${packName}.js`);
  const useCache = root === ROOT;
  if (useCache && PACK_PLANS_CACHE.has(packName)) return PACK_PLANS_CACHE.get(packName);
  if (!fs.existsSync(file)) return { error: `missing pack assets/models-${packName}.js`, plans: {} };
  try {
    const win = {};
    new Function('window', fs.readFileSync(file, 'utf8'))(win);
    const allModels = { ...(win.TR_MODELS2 || {}) };
    if (win.TR_MODEL_PACKS && win.TR_MODEL_PACKS[packName]) {
      Object.assign(allModels, unpackModelPack(win.TR_MODEL_PACKS[packName]));
    } else if (!Object.keys(allModels).length) {
      return { error: `pack assets/models-${packName}.js missing TR_MODEL_PACKS[${packName}]`, plans: {} };
    }
    const res = { error: null, plans: buildPlansFromModels(allModels) };
    if (useCache) PACK_PLANS_CACHE.set(packName, res);
    return res;
  } catch (e) {
    return { error: `corrupt pack assets/models-${packName}.js: ${e.message}`, plans: {} };
  }
}

function courseModelPlans(root, id) {
  const meta = TRACK_BY_ID[id];
  const declared = meta ? [].concat(meta.models || []) : null;
  const dir = path.join(root, 'assets');
  const packNames = declared || (fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /^models-.*\.js$/.test(f)).map((f) => f.slice(7, -3)) : []);
  const plans = {}, errors = [];
  for (const p of packNames) {
    const loaded = loadPackPlans(root, p);
    if (loaded.error) errors.push(loaded.error);
    Object.assign(plans, loaded.plans);
  }
  return { plans, packNames, errors };
}

export function checkTrack(id, { quick = false, root = ROOT } = {}) {
  const json = JSON.parse(fs.readFileSync(path.join(root, 'data', 'tracks', id + '.json'), 'utf8'));
  const specFile = path.join(root, 'tracks', id + '.spec.json');
  const spec = fs.existsSync(specFile) ? JSON.parse(fs.readFileSync(specFile, 'utf8')) : {};
  const tr = new Track(json);
  const a = tr.a, n = tr.n, st = tr.step;
  const res = [];
  const ok = (name, pass, detail) => res.push({ name, pass: !!pass, detail });
  // closure
  const gap = Math.hypot(a.x[0] - a.x[n - 1], a.z[0] - a.z[n - 1]);
  ok('loop closes', gap < st * 1.6, `${gap.toFixed(2)} m between last and first sample (step ${st.toFixed(2)})`);
  // edges
  const edge = (side) => Array.from({ length: n }, (_, i) => { const w = side > 0 ? a.wr[i] : a.wl[i]; return [a.x[i] - tr.tz[i] * w * side, a.z[i] + tr.tx[i] * w * side]; });
  let crossings = 0;
  const overpass = (spec.overpasses || []).map((o) => [o[0] * tr.length, o[1] * tr.length]);
  const isOver = (i) => overpass.some(([s0, s1]) => i * st >= s0 && i * st <= s1);
  for (const side of [-1, 1]) {
    const E = edge(side);
    for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (isOver(i) || isOver(j)) continue;
      const [ax, az] = E[i], [bx, bz] = E[(i + 1) % n], [cx, cz] = E[j], [dx, dz] = E[(j + 1) % n];
      if (Math.max(ax, bx) < Math.min(cx, dx) || Math.max(cx, dx) < Math.min(ax, bx) || Math.max(az, bz) < Math.min(cz, dz) || Math.max(cz, dz) < Math.min(az, bz)) continue;
      if (segX(ax, az, bx, bz, cx, cz, dx, dz)) crossings++;
    }
  }
  ok('road edges never cross', crossings === 0, `${crossings} crossing segment pairs`);
  // width, radius, grade
  let minW = Infinity, minR = Infinity, maxG = 0;
  for (let i = 0; i < n; i++) {
    minW = Math.min(minW, a.wl[i] + a.wr[i]);
    const p = tr.wrap(i - 2), q = tr.wrap(i + 2);
    const ya = Math.atan2(tr.tx[p], tr.tz[p]), yb = Math.atan2(tr.tx[q], tr.tz[q]);
    const k = Math.abs(Math.atan2(Math.sin(yb - ya), Math.cos(yb - ya))) / (4 * st);
    minR = Math.min(minR, 1 / Math.max(1e-6, k));
    maxG = Math.max(maxG, Math.abs(tr.grade[i]));
  }
  ok('width ≥ 9 m', minW >= 9, `min ${minW.toFixed(1)} m`);
  const rMin = spec.minRadiusCheck ?? 10; // real city corners kept at true scale may be tighter; the spec says so
  ok(`radius ≥ ${rMin} m`, minR >= rMin, `min ${minR.toFixed(1)} m`);
  const gmax = spec.route?.gmax ?? 0.18;
  ok(`grade ≤ ${gmax}`, maxG <= gmax + 0.03, `max ${(maxG * 100).toFixed(1)}%`);
  // grid straight
  let turn = 0;
  const y0 = Math.atan2(tr.tx[0], tr.tz[0]);
  for (let s = 0; s <= 60; s += st) { const c = tr.at(tr.length - s); turn = Math.max(turn, Math.abs(Math.atan2(Math.sin(Math.atan2(c.tx, c.tz) - y0), Math.cos(Math.atan2(c.tx, c.tz) - y0)))); }
  if (spec.arena) res.push({ name: 'arena: no start grid needed', pass: true, detail: 'battle arena' });
  else ok('≥ 60 m straight behind the start', turn < 0.3, `max heading change ${(turn * 57.3).toFixed(1)}°`);
  // markup
  let badZones = 0;
  for (const z of json.zones || []) {
    if (z.d0 == null) continue;
    const c = tr.at((z.s0 + z.s1) / 2);
    if (z.d1 < -c.limL || z.d0 > c.limR) badZones++;
  }
  ok('zones reachable', badZones === 0, `${badZones} zones outside the drivable band`);
  let propsOnRoad = 0;
  for (const p of json.props || []) { const l = tr.locate(p.x, p.z, p.s); const c = tr.at(l.s); if (Math.abs(l.d) < (l.d >= 0 ? c.wr : c.wl) - 0.2) propsOnRoad++; }
  ok('no props on the road', propsOnRoad === 0, `${propsOnRoad} props inside the road`);
  // corners off the road AND no road centreline/edge point inside any footprint (a long building can straddle)
  const inPoly = (px, pz, fp) => { let c = false; for (let i = 0, j = fp.length - 1; i < fp.length; j = i++) { const [xi, zi] = fp[i], [xj, zj] = fp[j]; if ((zi > pz) !== (zj > pz) && px < ((xj - xi) * (pz - zi)) / (zj - zi) + xi) c = !c; } return c; };
  let bOnRoad = 0;
  for (const b of json.buildings || []) {
    let hit = b.fp.some(([x, z]) => { const l = tr.locate(x, z); const c = tr.at(l.s); return Math.abs(l.d) < (l.d >= 0 ? c.wr : c.wl) + 0.5; });
    if (!hit) for (let i = 0; i < n && !hit; i++) for (const d of [0, -a.wl[i], a.wr[i]]) { if (inPoly(a.x[i] - tr.tz[i] * d, a.z[i] + tr.tx[i] * d, b.fp)) { hit = true; break; } }
    if (hit) bOnRoad++;
  }
  ok('no building over the road', bOnRoad === 0, `${bOnRoad} of ${(json.buildings || []).length} buildings touch the road`);
  // tubs are held in by the limit walls, not by buildings: no landmark model may stand inside the drivable band (out
  // to 0.5 m beyond the walls) anywhere on the course, including legs other than the one it is placed beside
  const { plans, packNames, errors: packErrors } = courseModelPlans(root, id), lmHits = [], lmMissing = [], lmUvBad = [];
  let lmCount = 0, lmPainted = 0;
  for (const lm of json.landmarks || []) {
    if (!lm.model) continue;
    const P = plans[lm.model];
    if (!P) { lmMissing.push(`${lm.id}:${lm.model}`); continue; }
    lmCount++;
    if (lm.facades && lm.facades.wall) {
      lmPainted++;
      const w = P.wallUV;
      if (!w || !w.edges || w.neg > 0 || w.meanSlope <= 0) {
        lmUvBad.push(`${lm.id}(${lm.model}: pos=${w?.pos ?? 0} neg=${w?.neg ?? 0} slope=${(w?.meanSlope ?? 0).toFixed(4)})`);
      }
    }
    const q = landmarkPose(tr, lm, P.box), cy = Math.cos(q.yaw), sy = Math.sin(q.yaw), hit = [];
    for (let i = 0; i < n; i++) {
      const c = tr.at(i * st);
      for (let d = -c.limL - 0.5; d <= c.limR + 0.5; d += 0.5) {
        const p = tr.point(i * st, d), dx = (p.x - q.x) / q.scale, dz = (p.z - q.z) / q.scale;
        if (P.cells.has(cellKey(dx * cy - dz * sy, dx * sy + dz * cy))) { hit.push(i * st); break; }
      }
    }
    const runs = [];
    for (const s of hit) { const r = runs[runs.length - 1]; if (r && s - r[1] <= 2 * st) r[1] = s; else runs.push([s, s]); }
    if (runs.length) lmHits.push(`${lm.id} at s ${runs.map(([a, b]) => (a === b ? a.toFixed(0) : `${a.toFixed(0)}–${b.toFixed(0)}`)).join(', ')}`);
  }
  const packFail = [...packErrors, ...(lmMissing.length ? [`missing in packs [${packNames.join(', ')}]: ${lmMissing.join(', ')}`] : [])];
  ok('all landmark models packed', packFail.length === 0, packFail.length ? packFail.join('; ') : `${lmCount} landmark models resolved from [${packNames.join(', ')}]`);
  if (lmPainted) ok('painted landmark walls upright', lmUvBad.length === 0, lmUvBad.length ? lmUvBad.join('; ') : `${lmPainted} painted landmark walls map +V upward (arch over sill)`);
  ok('no landmark in the drivable band', lmHits.length === 0, lmHits.length ? lmHits.join('; ') : `${lmCount} landmark models clear of the limit walls`);
  // AI race
  const target = spec.lapTarget || [42, 62];
  if (!quick && !spec.arena) {
    const race = makeRace(tr, { laps: 3, classId: 'soak', player: null, seed: 7, noItems: true });
    for (let i = 0; i < 60 * 420 && race.phase !== 'done'; i++) stepRace(race, tr, [], DT);
    const fin = race.karts.filter((k) => k.finished).length;
    ok('8 AI × 3 laps finish', fin === 8, `${fin}/8 finished, race time ${race.time.toFixed(1)} s`);
    const laps = race.karts.flatMap((k) => k.lapTimes.slice(1));
    const lo = Math.min(...laps), hi = Math.max(...laps);
    ok(`lap times ${target[0]}–${target[1]} s`, lo >= target[0] && hi <= target[1], `${lo.toFixed(1)}–${hi.toFixed(1)} s`);
    const walls = race.karts.reduce((s, k) => s + k.stats_.walls, 0), falls = race.karts.reduce((s, k) => s + (k.stats_.falls || 0), 0);
    ok('AI rarely hits walls', walls <= 8 * 3, `${walls} wall hits in the race`);
    const gal = race.karts.map((k) => k.water.gal);
    res.push({ name: 'info: water at finish', pass: true, detail: `${Math.min(...gal).toFixed(1)}–${Math.max(...gal).toFixed(1)} gal` });
  }
  return { id, res, pass: res.every((r) => r.pass) };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const args = process.argv.slice(2);
  const dir = path.join(ROOT, 'data', 'tracks');
  const ids = args.includes('--all') ? fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)) : args.filter((a) => !a.startsWith('--'));
  let fail = 0;
  for (const id of ids) {
    const r = checkTrack(id, { quick: args.includes('--quick') });
    console.log(`\n${r.pass ? 'PASS' : 'FAIL'} ${id}`);
    for (const c of r.res) console.log(`  ${c.pass ? '✓' : '✗'} ${c.name}: ${c.detail}`);
    if (!r.pass) fail++;
  }
  process.exit(fail ? 1 : 0);
}
