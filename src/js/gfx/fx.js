// Effects and item visuals: soap-bubble pickups, bath tickets, judge stands with blue feather flags, thrown
// items (rubber duck, bar of soap, bath bomb and its slick, flung loofahs), loofah shields, the Bubble Bath
// globe, and a pooled particle system for splashes, steam sparks (Warm/Hot slides), boosts and sprays.
import { Geo, hex, mul } from './geom.js';
import { billboardMat, setTime } from './n64mat.js';
import { worldMat, litMat } from './brickmat.js';
import { tex, PROC } from './textures.js';
import { texFromCanvas } from './n64mat.js';
import { buildProp } from './props.js';
import { makeRng } from '../rng.js';

const MAXP = 600, MAX_LIT_ITEMS = 64, MAX_LIT_VERTS = 8192, MAX_SLICKS = 32, MAX_GLOBES = 12;
const LIT_KINDS = ['loofah', 'soap', 'duck', 'bomb'];
const LIT_RAD = { loofah: 1.2, soap: 1.2, duck: 1.4, bomb: 1.2 };
const LIT_CY = { loofah: 0.2, soap: 0.08, duck: 0.35, bomb: 0.25 };

function ticketCanvas() {
  const c = document.createElement('canvas'); c.width = 32; c.height = 20;
  const g = c.getContext('2d');
  g.fillStyle = '#F2C230'; g.fillRect(1, 1, 30, 18);
  g.fillStyle = '#E8E0CC'; g.fillRect(22, 1, 9, 18);
  g.strokeStyle = '#2A1A10'; g.lineWidth = 2; g.strokeRect(1, 1, 30, 18);
  g.fillStyle = '#7E2F1F'; g.fillRect(5, 6, 13, 3); g.fillRect(5, 11, 9, 3);
  return c;
}

export function checkerSForRace(race, track) {
  if (!race || !track || race.battle || track.json?.arena || track.json?.env?.noStartLine) return null;
  return race.row ? race.row.s1 : 0;
}
export function rowFinishCones(track, s1) {
  const cones = [];
  for (const ds of [0, 1.8]) {
    const s = track.wrapS(s1 + ds), c = track.at(s), yaw = Math.atan2(c.tx, c.tz);
    for (const side of [-1, 1]) {
      const w = side > 0 ? c.wr : c.wl, onRail = track.isStreetRail(side > 0 ? track.a.tr[c.i] : track.a.tl[c.i], side > 0 ? track.a.vr[c.i] : track.a.vl[c.i]);
      const d = side * (w + (onRail ? 0.45 : 0.35)), q = track.point(s, d), y = onRail ? track.heightAt(c, side * w) + 0.16 : track.heightAt(c, d);
      cones.push({ s, d, side, x: q.x, y, z: q.z, yaw });
    }
  }
  return cones;
}
function addChecker(g, track, s) {
  const c0 = track.at(s), wht = hex('#F4F1EA'), blk = hex('#1E1D1C');
  const P = (c, d) => [c.x - c.tz * d, track.heightAt(c, d) + 0.04, c.z + c.tx * d];
  for (let q = 0; q < 10; q++) for (let r = 0; r < 2; r++) {
    const d0 = -c0.wl + ((c0.wl + c0.wr) * q) / 10, d1 = -c0.wl + ((c0.wl + c0.wr) * (q + 1)) / 10;
    const cA = track.at(track.wrapS(s + r)), cB = track.at(track.wrapS(s + r + 1));
    g.quad(P(cA, d0), P(cA, d1), P(cB, d1), P(cB, d0), (q + r) % 2 ? wht : blk);
  }
}

export function judgeTicketLane(track, j) {
  const half = (j.len || 14) / 2, s0 = track.wrapS(j.s - half), s1 = track.wrapS(j.s + half);
  return {
    s: j.s, s0, s1, len: j.len || 14, d0: j.d0, d1: j.d1, side: j.side,
    reliefS0: track.wrapS(s0 - 2.6), reliefS1: track.wrapS(s0 - 0.7), signS: track.wrapS(s0 - 1.2),
  };
}

function addTicketLane(g, track, j, sidePt) {
  const lane = judgeTicketLane(track, j);
  const gold = hex('#F2C230'), stub = hex('#F4F1EA'), ink = hex('#1C222B'), rust = hex('#7E2F1F');
  const P = (s, d, dy) => { const sw = track.wrapS(s), c = track.at(sw); return [c.x - c.tz * d, track.heightAt(c, d) + dy, c.z + c.tx * d]; };
  const quad = (sA, sB, dA, dB, dy, col) => g.quad(P(sA, dA, dy), P(sA, dB, dy), P(sB, dB, dy), P(sB, dA, dy), col);
  const { s0, s1, d0, d1, side } = lane;
  const dIn0 = side > 0 ? d0 : d1 - 0.3, dIn1 = side > 0 ? d0 + 0.3 : d1;
  const dOut0 = side > 0 ? d1 - 0.22 : d0, dOut1 = side > 0 ? d1 : d0 + 0.22;
  // Exact 14 m x 4 m live ticket rectangle rails along inner & outer lateral boundaries
  const segs = 8, ds = lane.len / segs;
  for (let i = 0; i < segs; i++) {
    const a = s0 + i * ds, b = s0 + (i + 1) * ds, col = i % 2 === 0 ? gold : ink;
    quad(a, b, dIn0, dIn1, 0.036, col);
    quad(a, b, dOut0, dOut1, 0.036, col);
  }
  // Short notched entry & exit limit ticks across exact [d0, d1] width
  for (const [t0, t1] of [[s0, s0 + 0.65], [s1 - 0.65, s1]]) {
    quad(t0, t1, d0, d1, 0.038, ink);
    for (let k = 0; k < 3; k++) {
      const a = d0 + 0.25 + k * 1.25, b = a + 0.95, cut = a + 0.68;
      quad(t0 + 0.1, t1 - 0.1, a, cut, 0.043, gold);
      quad(t0 + 0.1, t1 - 0.1, cut, b, 0.043, stub);
    }
  }
  // Three-ticket road relief immediately ahead of lane entry (symmetric, reads cleanly in grayscale & Mirror)
  const r0 = s0 - 2.6, r1 = s0 - 0.7, rMid = (d0 + d1) * 0.5;
  quad(r0, r1, rMid - 1.55, rMid + 1.55, 0.036, ink);
  for (let k = -1; k <= 1; k++) {
    const cx = rMid + k * 0.96, a = cx - 0.38, b = cx + 0.38;
    quad(r0 + 0.16, r0 + 1.28, a, b, 0.042, gold);
    quad(r0 + 1.28, r1 - 0.16, a, b, 0.042, stub);
    quad(r0 + 0.52, r0 + 0.72, a + 0.08, b - 0.08, 0.045, rust);
  }
  // Low roadside three-ticket relief sign + compact curb limit posts outside booth/judge sightline
  const cSign = track.at(lane.signS), yawSign = Math.atan2(cSign.tx, cSign.tz);
  buildProp('ticketSign', g, sidePt(lane.signS, side, 0.35, 0.65, 1), yawSign, 1);
  const c0 = track.at(s0), yaw0 = Math.atan2(c0.tx, c0.tz);
  buildProp('ticketPost', g, sidePt(s0, side, 0.2, 0.4, 1), yaw0, 1);
  return lane;
}

export class Fx {
  constructor(THREE, scene) {
    this.T = THREE; this.scene = scene;
    this.group = new THREE.Group(); this.group.name = 'fx';
    scene.add(this.group);
    // particles
    const g = new THREE.BufferGeometry();
    this.pp = new Float32Array(MAXP * 3); this.pc = new Float32Array(MAXP * 3); this.ps = new Float32Array(MAXP);
    this.pv = new Float32Array(MAXP * 3); this.life = new Float32Array(MAXP); this.maxLife = new Float32Array(MAXP); this.grav = new Float32Array(MAXP);
    // spawn size; growth per second (steam swells)
    this.ps0 = new Float32Array(MAXP); this.grow = new Float32Array(MAXP);
    g.setAttribute('position', new THREE.BufferAttribute(this.pp, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.pc, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aSize', new THREE.BufferAttribute(this.ps, 1).setUsage(THREE.DynamicDrawUsage));
    const pm = new THREE.ShaderMaterial({
      uniforms: { uScale: { value: 300 } },
      vertexShader: `attribute vec3 color; attribute float aSize; varying vec3 vC; uniform float uScale;
        void main(){ vC = color; vec4 mv = modelViewMatrix * vec4(position,1.0); gl_PointSize = min(aSize * uScale / max(1.0, -mv.z), uScale * 0.026) * smoothstep(1.5, 3.5, -mv.z); gl_Position = projectionMatrix * mv; }`,
      // (point size shrinks to nothing within ~3 m of the camera, so no bead balloons at the lens)
      // each particle is a glossy plastic bead: a sphere normal from the point coordinate, soft key light, a
      // specular highlight and a glassy rim, translucent like trans-clear parts, so spray and steam read as toy
      // droplets rather than flat discs
      fragmentShader: `varying vec3 vC; void main(){
        vec2 d = (gl_PointCoord - 0.5) * 2.0; float r2 = dot(d, d); if (r2 > 1.0) discard;
        vec3 n = vec3(d.x, -d.y, sqrt(1.0 - r2));
        float diff = 0.6 + 0.4 * max(dot(n, vec3(-0.42, 0.56, 0.71)), 0.0);
        float spec = pow(max(dot(n, vec3(-0.33, 0.5, 0.8)), 0.0), 28.0);
        vec3 c = vC * diff * (1.0 - 0.3 * smoothstep(0.7, 1.0, r2)) + vec3(0.85 * spec);
        gl_FragColor = vec4(c + vec3(0.12) * smoothstep(0.6, 1.0, r2), mix(0.82, 0.95, smoothstep(0.5, 1.0, r2))); }`,
      transparent: true, depthWrite: false,
    });
    this.points = new THREE.Points(g, pm); this.points.name = 'fx-points'; this.points.frustumCulled = false; this.points.visible = false;
    this.group.add(this.points);
    this.next = 0;
    // shared meshes & batched dynamic effects
    this.bubbleTex = texFromCanvas(PROC.bubble(), { repeat: false, mips: false });
    this.ticketTex = texFromCanvas(ticketCanvas(), { repeat: false, mips: false });
    this.pool = {};
    this.mats = {
      lit: litMat({}),
      bubble: billboardMat({ map: this.bubbleTex, alphaTest: 0.2, side: THREE.DoubleSide }),
      ticket: billboardMat({ map: this.ticketTex, alphaTest: 0.5, side: THREE.DoubleSide }),
      globe: new THREE.MeshBasicMaterial({ color: 0xbfefff, transparent: true, opacity: 0.35, depthWrite: false }),
      slick: new THREE.MeshBasicMaterial({ color: 0x9b4dca, transparent: true, opacity: 0.75, depthWrite: false }),
    };
    this.geos = this.buildGeos();
    this._initBatches();
    this.pickupMesh = null; this.ticketMesh = null; this.static = null;
  }
  _initBatches() {
    const T = this.T;
    this.litTpl = {};
    for (let ki = 0; ki < LIT_KINDS.length; ki++) {
      const k = LIT_KINDS[ki], g = this.geos[k], p = g.attributes.position.array;
      this.litTpl[k] = {
        id: ki, n: p.length / 3, pos: p, nor: g.attributes.normal.array,
        col: g.attributes.color.array, uv: g.attributes.uv.array,
        edge: g.attributes.aEdge ? g.attributes.aEdge.array : null,
        rad: LIT_RAD[k], cy: LIT_CY[k],
      };
    }
    const lg = new T.BufferGeometry();
    this._litPos = new Float32Array(MAX_LIT_VERTS * 3);
    this._litNor = new Float32Array(MAX_LIT_VERTS * 3);
    this._litCol = new Float32Array(MAX_LIT_VERTS * 3);
    this._litUv = new Float32Array(MAX_LIT_VERTS * 2);
    this._litEdge = new Float32Array(MAX_LIT_VERTS * 4);
    lg.setAttribute('position', new T.BufferAttribute(this._litPos, 3).setUsage(T.DynamicDrawUsage));
    lg.setAttribute('normal', new T.BufferAttribute(this._litNor, 3).setUsage(T.DynamicDrawUsage));
    lg.setAttribute('color', new T.BufferAttribute(this._litCol, 3).setUsage(T.DynamicDrawUsage));
    lg.setAttribute('uv', new T.BufferAttribute(this._litUv, 2).setUsage(T.DynamicDrawUsage));
    lg.setAttribute('aEdge', new T.BufferAttribute(this._litEdge, 4).setUsage(T.DynamicDrawUsage));
    lg.setDrawRange(0, 0);
    lg.boundingSphere = new T.Sphere(new T.Vector3(), 1);
    this.litMesh = new T.Mesh(lg, this.mats.lit);
    this.litMesh.name = 'fx-lit'; this.litMesh.visible = false; this.litMesh.frustumCulled = true;
    this.group.add(this.litMesh);

    this.slickMesh = new T.InstancedMesh(this.geos.slick, this.mats.slick, MAX_SLICKS);
    this.slickMesh.name = 'fx-slick'; this.slickMesh.visible = false; this.slickMesh.count = 0;
    this.slickMesh.frustumCulled = true; this.slickMesh.boundingSphere = new T.Sphere(new T.Vector3(), 1);
    this.group.add(this.slickMesh);

    this.globeMesh = new T.InstancedMesh(this.geos.globe, this.mats.globe, MAX_GLOBES);
    this.globeMesh.name = 'fx-globe'; this.globeMesh.visible = false; this.globeMesh.count = 0;
    this.globeMesh.frustumCulled = true; this.globeMesh.boundingSphere = new T.Sphere(new T.Vector3(), 1);
    this.group.add(this.globeMesh);

    this._frustum = new T.Frustum(); this._proj = new T.Matrix4(); this._sphere = new T.Sphere();
    this._m4 = new T.Matrix4(); this._v3 = new T.Vector3(); this._q = new T.Quaternion(); this._s3 = new T.Vector3(1, 1, 1);
    this._litVis = []; this._slickVis = []; this._globeVis = [];
    this._litPrev = new Float64Array(MAX_LIT_ITEMS * 5); this._litPrevN = 0;
    this.stats = { litActive: 0, litSubmitted: 0, slickActive: 0, slickSubmitted: 0, globeActive: 0, globeSubmitted: 0 };
  }
  buildGeos() {
    const T = this.T, G = (fn) => { const g = new Geo(); fn(g); return g.build(T); };
    return {
      duck: G((g) => { const y = hex('#F5D547'); g.ball([0, 0.22, 0], 0.26, y, 6, 4); g.ball([0, 0.5, 0.14], 0.17, y, 6, 3); g.box([-0.06, 0.45, 0.28], [0.06, 0.52, 0.42], hex('#F07F22')); g.box([-0.1, 0.56, 0.24], [-0.06, 0.6, 0.28], hex('#111')); g.box([0.06, 0.56, 0.24], [0.1, 0.6, 0.28], hex('#111')); }),
      soap: G((g) => g.box([-0.28, 0, -0.18], [0.28, 0.16, 0.18], hex('#F7B6CE'), { top: hex('#FBD3E2') })),
      loofah: G((g) => g.ball([0, 0.2, 0], 0.22, hex('#D9B77A'), 6, 4)),
      bomb: G((g) => g.ball([0, 0.25, 0], 0.26, hex('#9B4DCA'), 6, 4)),
      slick: (() => { const g = new T.CircleGeometry(1.9, 12); g.rotateX(-Math.PI / 2); return g; })(),
      globe: new T.SphereGeometry(1.8, 10, 8),
    };
  }
  // Lightweight pooled state descriptors (never added as separate scene meshes); GPU draws use fx-lit, fx-slick, fx-globe.
  mesh(kind, i) {
    const list = (this.pool[kind] ||= []);
    if (!list[i]) {
      list[i] = { visible: false, culled: false, position: new this.T.Vector3(), rotation: new this.T.Euler(), scale: new this.T.Vector3(1, 1, 1) };
    }
    return list[i];
  }
  // instanced billboards for pickups and tickets (positions fixed; visibility per frame via size)
  setRace(race, track) {
    // judge booths placed this race: [x, z] (main.js clears crowds and trees around them)
    this.booths = [];
    this.ticketLanes = [];
    this.featherCount = 0;
    this.checkerS = checkerSForRace(race, track);
    this.finishCones = [];
    // seeded spray so review captures repeat exactly (a fresh sequence per race)
    this.rand = makeRng(race ? race.seed || 1 : 1).next;
    const T = this.T;
    for (const m of [this.pickupMesh, this.ticketMesh, this.static]) if (m) { this.group.remove(m); m.geometry.dispose(); }
    this.pickupMesh = this.ticketMesh = this.static = null;
    const mk = (list, mat, w, h) => {
      const q = new T.InstancedBufferGeometry();
      q.setAttribute('position', new T.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], 3));
      q.setAttribute('uv', new T.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
      q.setIndex([0, 1, 2, 0, 2, 3]);
      const pos = new Float32Array(list.length * 3), size = new Float32Array(list.length * 2), fr = new Float32Array(list.length * 4), tint = new Float32Array(list.length * 3);
      list.forEach((b, i) => { pos.set([b.x, b.y - h / 2, b.z], i * 3); size.set([w, h], i * 2); fr.set([0, 0, 1, 1], i * 4); tint.set([1, 1, 1], i * 3); });
      q.setAttribute('iPos', new T.InstancedBufferAttribute(pos, 3).setUsage(T.DynamicDrawUsage));
      q.setAttribute('iSize', new T.InstancedBufferAttribute(size, 2).setUsage(T.DynamicDrawUsage));
      q.setAttribute('iFrame', new T.InstancedBufferAttribute(fr, 4));
      q.setAttribute('iTint', new T.InstancedBufferAttribute(tint, 3));
      q.instanceCount = list.length;
      const m = new T.Mesh(q, mat); m.frustumCulled = false; this.group.add(m);
      return m;
    };
    const S = race.items;
    this.pickupMesh = S.bubbles.length ? mk(S.bubbles, this.mats.bubble, 1.6, 1.6) : null;
    if (this.pickupMesh) this.pickupMesh.name = 'fx-pickups';
    this.ticketMesh = S.tickets.length ? mk(S.tickets, this.mats.ticket, 1.1, 0.7) : null;
    if (this.ticketMesh) this.ticketMesh.name = 'fx-tickets';
    // judge stands and their blue feather flags (seated behind the continuous street rail on curbed avenues)
    const g = new Geo();
    if (this.checkerS !== null) addChecker(g, track, this.checkerS);
    const sidePt = (s, side, rOff, fOff, curbY) => {
      const c = track.at(s), w = side > 0 ? c.wr : c.wl;
      const onR = track.isStreetRail(side > 0 ? track.a.tr[c.i] : track.a.tl[c.i], side > 0 ? track.a.vr[c.i] : track.a.vl[c.i]);
      const off = onR ? (side > 0 ? c.limR : c.limL) + rOff : w + fOff, p = track.point(s, side * off);
      return [p.x, onR ? track.heightAt(c, side * w) + 0.16 : track.heightAt(c, side * (curbY ? w : off)), p.z];
    };
    for (const j of S.judges) {
      const c = track.at(j.s), side = j.side, yaw = Math.atan2(c.tx, c.tz), p = sidePt(j.s, side, 1.75, 3.2);
      this.booths.push([p[0], p[2]]);
      buildProp('judge', g, p, yaw + (side > 0 ? Math.PI / 2 : -Math.PI / 2), 1);
      buildProp('flag', g, sidePt(j.s + j.len / 2, side, 0.2, 0.4, 1), yaw, 1);
      this.featherCount += 2;
      this.ticketLanes.push(addTicketLane(g, track, j, sidePt));
    }
    for (const st of (race.row && race.row.stops) || []) {
      const c = track.at(st.s), yaw = Math.atan2(c.tx, c.tz);
      for (const side of [-1, 1]) for (const ds of [-st.len / 2, st.len / 2]) {
        if (side < 0 && ds < 0) continue;
        buildProp('flag', g, sidePt(st.s + ds, side, 0.2, 0.4, 1), yaw, 1);
        this.featherCount++;
      }
      const paint = hex('#F4F1EA');
      for (const ds of [-st.len / 2, st.len / 2]) {
        const ca = track.at(st.s + ds), cb = track.at(st.s + ds + 0.6);
        const P = (cc, d) => { const p = track.point(cc === ca ? st.s + ds : st.s + ds + 0.6, d); return [p.x, track.heightAt(cc, d) + 0.04, p.z]; };
        g.quad(P(ca, -ca.wl), P(ca, ca.wr), P(cb, cb.wr), P(cb, -cb.wl), paint);
      }
      const pj = sidePt(st.s, -1, 1.75, 3.4);
      this.booths.push([pj[0], pj[2]]);
      buildProp('judge', g, pj, yaw - Math.PI / 2, 1);
      this.featherCount++;
    }
    // Rules of the Row & Badge finish: side cones flank the Exchange Street checker so the travel lane stays open
    if (race.row) {
      for (const cn of rowFinishCones(track, race.row.s1)) {
        this.finishCones.push(cn);
        buildProp('cone', g, [cn.x, cn.y, cn.z], cn.yaw, 1);
      }
    }
    if (g.count) { this.static = new T.Mesh(g.build(T), worldMat({ pattern: 'studs', gloss: 0.6 })); this.static.name = 'fx-static'; this.static.userData.caster = true; this.group.add(this.static); }
    this.bobT = 0;
    this.emitAcc = 0;
  }
  burst(x, y, z, n, col, opts = {}) {
    const spd = opts.speed ?? 3, up = opts.up ?? 3, size = opts.size ?? 0.18, life = opts.life ?? 0.7, grav = opts.grav ?? 14;
    const r = opts.rng || this.rand || Math.random;
    const sh = this.emitShift, age = this.emitAge || 0;
    if (sh) { x += sh[0]; z += sh[1]; }
    for (let i = 0; i < n; i++) {
      const k = this.next; this.next = (this.next + 1) % MAXP;
      this.pp[k * 3] = x + (r() - 0.5) * (opts.spread ?? 0.4); this.pp[k * 3 + 1] = y; this.pp[k * 3 + 2] = z + (r() - 0.5) * (opts.spread ?? 0.4);
      const a = r() * Math.PI * 2, s = spd * (0.4 + r() * 0.6);
      this.pv[k * 3] = Math.cos(a) * s + (opts.vx || 0); this.pv[k * 3 + 1] = up * (0.5 + r() * 0.7); this.pv[k * 3 + 2] = Math.sin(a) * s + (opts.vz || 0);
      this.pc[k * 3] = col[0]; this.pc[k * 3 + 1] = col[1]; this.pc[k * 3 + 2] = col[2];
      this.ps[k] = this.ps0[k] = size * (0.7 + r() * 0.6); this.life[k] = life * (0.6 + r() * 0.5); this.maxLife[k] = this.life[k]; this.grav[k] = grav;
      this.grow[k] = opts.grow ?? (grav < 0 ? 1.6 : 0);
      // emitted earlier in a long frame: already on its way
      if (age > 0) {
        this.life[k] -= age;
        this.pp[k * 3] += this.pv[k * 3] * age; this.pp[k * 3 + 1] += this.pv[k * 3 + 1] * age - 0.5 * grav * age * age; this.pp[k * 3 + 2] += this.pv[k * 3 + 2] * age;
        this.pv[k * 3 + 1] -= grav * age;
      }
    }
    if (n > 0) { this.pAlive = true; this.pDirty = true; }
  }
  _flushBatches(camera, me) {
    const cam = camera || null;
    let hasFrustum = false, cx = 0, cy = 0, cz = 0;
    if (cam && cam.projectionMatrix && cam.matrixWorldInverse) {
      if (cam.updateMatrixWorld) cam.updateMatrixWorld();
      this._proj.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
      this._frustum.setFromProjectionMatrix(this._proj);
      hasFrustum = true;
      cx = cam.position.x; cy = cam.position.y; cz = cam.position.z;
    } else if (me) {
      cx = me.x; cy = me.y; cz = me.z;
    }
    const px = me ? me.x : cx, pz = me ? me.z : cz;
    const inView = (x, y, z, r) => !hasFrustum || this._frustum.intersectsSphere(this._sphere.set(this._v3.set(x, y, z), r));
    const prio = (x, y, z, nearHero) => {
      const dc = (x - cx) ** 2 + (y - cy) ** 2 + (z - cz) ** 2;
      const dp = (x - px) ** 2 + (z - pz) ** 2;
      // Near player threats/guards always sort ahead of distant rival clutter
      return (nearHero || dp < 625 ? 0 : 1e8) + Math.min(dc, dp);
    };

    // 1. Compatible lit items (loofah shields & throws, soap, duck, bomb) -> one dynamic mesh
    const litVis = this._litVis;
    litVis.length = 0;
    let litActive = 0, totalVerts = 0;
    for (let ki = 0; ki < LIT_KINDS.length; ki++) {
      const kind = LIT_KINDS[ki], list = this.pool[kind];
      if (!list) continue;
      const tpl = this.litTpl[kind];
      for (let i = 0; i < list.length; i++) {
        const m = list[i];
        if (!m.visible) continue;
        litActive++;
        const x = m.position.x, y = m.position.y, z = m.position.z;
        const vis = inView(x, y + tpl.cy, z, tpl.rad);
        m.culled = !vis;
        if (!vis) continue;
        litVis.push({ tpl, m, ry: m.rotation.y, pr: prio(x, y, z, m._hero) });
        totalVerts += tpl.n;
      }
    }
    if (litVis.length > MAX_LIT_ITEMS || totalVerts > MAX_LIT_VERTS) {
      litVis.sort((a, b) => a.pr - b.pr);
    }
    // Bound subset to MAX_LIT_ITEMS / MAX_LIT_VERTS while preserving nearest threats
    let keep = 0, vSum = 0;
    for (let i = 0; i < litVis.length && keep < MAX_LIT_ITEMS; i++) {
      const n = litVis[i].tpl.n;
      if (vSum + n > MAX_LIT_VERTS) break;
      litVis[keep++] = litVis[i];
      vSum += n;
    }
    this.stats.litActive = litActive;
    this.stats.litSubmitted = keep;
    if (keep === 0) {
      if (this._litPrevN !== 0) {
        this._litPrevN = 0;
        this.litMesh.geometry.setDrawRange(0, 0);
      }
      this.litMesh.visible = false;
    } else {
      let same = keep === this._litPrevN;
      const prev = this._litPrev;
      if (same) {
        for (let i = 0; i < keep; i++) {
          const it = litVis[i], p = it.m.position, o = i * 5;
          if (prev[o] !== it.tpl.id || prev[o + 1] !== p.x || prev[o + 2] !== p.y || prev[o + 3] !== p.z || prev[o + 4] !== it.ry) { same = false; break; }
        }
      }
      if (!same) {
        const dstP = this._litPos, dstN = this._litNor, dstC = this._litCol, dstU = this._litUv, dstE = this._litEdge;
        let vOff = 0, minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
        for (let i = 0; i < keep; i++) {
          const it = litVis[i], tpl = it.tpl, p = it.m.position, tx = p.x, ty = p.y, tz = p.z, ry = it.ry;
          const o = i * 5;
          prev[o] = tpl.id; prev[o + 1] = tx; prev[o + 2] = ty; prev[o + 3] = tz; prev[o + 4] = ry;
          const cs = Math.cos(ry), sn = Math.sin(ry), vn = tpl.n;
          const sp = tpl.pos, snor = tpl.nor, sc = tpl.col, su = tpl.uv, se = tpl.edge;
          for (let j = 0; j < vn; j++) {
            const j3 = j * 3, d3 = (vOff + j) * 3;
            const px0 = sp[j3], py0 = sp[j3 + 1], pz0 = sp[j3 + 2];
            const wx = px0 * cs + pz0 * sn + tx, wy = py0 + ty, wz = -px0 * sn + pz0 * cs + tz;
            dstP[d3] = wx; dstP[d3 + 1] = wy; dstP[d3 + 2] = wz;
            if (wx < minX) minX = wx; if (wx > maxX) maxX = wx;
            if (wy < minY) minY = wy; if (wy > maxY) maxY = wy;
            if (wz < minZ) minZ = wz; if (wz > maxZ) maxZ = wz;
            const nx0 = snor[j3], ny0 = snor[j3 + 1], nz0 = snor[j3 + 2];
            dstN[d3] = nx0 * cs + nz0 * sn; dstN[d3 + 1] = ny0; dstN[d3 + 2] = -nx0 * sn + nz0 * cs;
            dstC[d3] = sc[j3]; dstC[d3 + 1] = sc[j3 + 1]; dstC[d3 + 2] = sc[j3 + 2];
          }
          dstU.set(su, vOff * 2);
          if (se) dstE.set(se, vOff * 4); else dstE.fill(0, vOff * 4, (vOff + vn) * 4);
          vOff += vn;
        }
        this._litPrevN = keep;
        const geo = this.litMesh.geometry;
        geo.setDrawRange(0, vOff);
        geo.attributes.position.needsUpdate = true;
        geo.attributes.normal.needsUpdate = true;
        geo.attributes.color.needsUpdate = true;
        geo.attributes.uv.needsUpdate = true;
        geo.attributes.aEdge.needsUpdate = true;
        const bcx = (minX + maxX) * 0.5, bcy = (minY + maxY) * 0.5, bcz = (minZ + maxZ) * 0.5;
        geo.boundingSphere.center.set(bcx, bcy, bcz);
        geo.boundingSphere.radius = Math.hypot(maxX - bcx, maxY - bcy, maxZ - bcz) + 0.8;
      }
      this.litMesh.visible = true;
    }

    // 2. Transparent slicks & globes -> per-kind frustum-culled InstancedMeshes
    const packInst = (kind, mesh, max, rad, buf) => {
      const list = this.pool[kind];
      buf.length = 0;
      let active = 0;
      if (list) {
        for (let i = 0; i < list.length; i++) {
          const m = list[i];
          if (!m.visible) continue;
          active++;
          const x = m.position.x, y = m.position.y, z = m.position.z;
          const vis = inView(x, y, z, rad);
          m.culled = !vis;
          if (!vis) continue;
          buf.push({ m, pr: prio(x, y, z, m._hero) });
        }
      }
      if (buf.length > max) buf.sort((a, b) => a.pr - b.pr);
      const n = Math.min(buf.length, max);
      if (n === 0) {
        mesh.count = 0; mesh.visible = false;
        return [active, 0];
      }
      const arr = mesh.instanceMatrix.array;
      let dirty = n !== mesh.count;
      let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
      for (let i = 0; i < n; i++) {
        const m = buf[i].m, p = m.position, sc = m.scale.x, o = i * 16;
        if (arr[o] !== sc || arr[o + 5] !== sc || arr[o + 10] !== sc || arr[o + 12] !== p.x || arr[o + 13] !== p.y || arr[o + 14] !== p.z) {
          this._m4.compose(p, this._q, this._s3.setScalar(sc));
          mesh.setMatrixAt(i, this._m4);
          dirty = true;
        }
        if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
        if (p.z < minZ) minZ = p.z; if (p.z > maxZ) maxZ = p.z;
      }
      mesh.count = n;
      if (dirty) mesh.instanceMatrix.needsUpdate = true;
      const bcx = (minX + maxX) * 0.5, bcy = (minY + maxY) * 0.5, bcz = (minZ + maxZ) * 0.5;
      mesh.boundingSphere.center.set(bcx, bcy, bcz);
      mesh.boundingSphere.radius = Math.hypot(maxX - bcx, maxY - bcy, maxZ - bcz) + rad;
      mesh.visible = true;
      return [active, n];
    };
    [this.stats.slickActive, this.stats.slickSubmitted] = packInst('slick', this.slickMesh, MAX_SLICKS, 2.5, this._slickVis);
    [this.stats.globeActive, this.stats.globeSubmitted] = packInst('globe', this.globeMesh, MAX_GLOBES, 2.4, this._globeVis);
  }
  update(race, track, dt, time, reduced, events = [], camera = null) {
    if (!race) return;
    if (!reduced) this.bobT += dt;
    // continuous emitters only run while time moves (paused or frozen frames stay identical)
    const live = !reduced && dt > 0;
    // fractional 60 Hz emission budget: 120 Hz frames share one budget instead of doubling particle counts
    if (live) this.emitAcc = Math.min(10, (this.emitAcc || 0) + dt * 60);
    const reps = live ? Math.min(10, Math.floor(this.emitAcc + 1e-6)) : 0;
    if (live) this.emitAcc = Math.max(0, this.emitAcc - reps);
    // pickups: hidden ones shrink to zero size
    const S = race.items;
    if (this.pickupMesh) {
      const a = this.pickupMesh.geometry.getAttribute('iSize'), p = this.pickupMesh.geometry.getAttribute('iPos');
      let sizeDirty = false, posDirty = false;
      for (let i = 0; i < S.bubbles.length; i++) {
        const b = S.bubbles[i], s = b.on ? 1.6 : 0, py = b.y - 0.8 + (reduced ? 0 : Math.sin(this.bobT * 3 + i) * 0.15);
        if (a.getX(i) !== s || a.getY(i) !== s) { a.setXY(i, s, s); sizeDirty = true; }
        if (p.getY(i) !== py) { p.setY(i, py); posDirty = true; }
      }
      if (sizeDirty) a.needsUpdate = true;
      if (posDirty) p.needsUpdate = true;
    }
    if (this.ticketMesh) {
      const a = this.ticketMesh.geometry.getAttribute('iSize');
      let sizeDirty = false;
      for (let i = 0; i < S.tickets.length; i++) {
        const t = S.tickets[i];
        const w = t.on ? (reduced ? 1.25 : 1.1 * Math.abs(Math.cos(this.bobT * 3 + i)) + 0.15) : 0;
        const h = t.on ? 0.7 : 0;
        if (a.getX(i) !== w || a.getY(i) !== h) { a.setXY(i, w, h); sizeDirty = true; }
      }
      if (sizeDirty) a.needsUpdate = true;
    }
    // thrown items
    const me = race.player >= 0 ? race.karts[race.player] : null;
    const used = { duck: 0, soap: 0, loofah: 0, bomb: 0, slick: 0, globe: 0 };
    for (const o of S.live) {
      let kind = o.type === 'soap' ? (o.loofah ? 'loofah' : 'soap') : o.type === 'bombArc' ? 'bomb' : o.type;
      if (!(kind in used)) continue;
      const m = this.mesh(kind, used[kind]++);
      m.visible = true; m.rotation.y = 0; m.scale.setScalar(1);
      m._hero = !!me && (o.owner === me.id || o.target === me.id);
      m.position.set(o.x, o.y + (kind === 'slick' ? 0.04 : 0), o.z);
      if (kind === 'duck') { const c = track.at(o.s); m.rotation.y = Math.atan2(c.tx, c.tz); if (!reduced) m.position.y += Math.abs(Math.sin(o.t * 12)) * 0.12; }
      if (kind === 'soap' || kind === 'loofah') m.rotation.y = Math.atan2(o.vx, o.vz);
      if (kind === 'slick') { m.scale.setScalar(reduced ? 1 : Math.min(1, 0.4 + o.t * 2)); if (live && this.rand() < 0.3) this.burst(o.x, o.y + 0.1, o.z, 1, [0.85, 0.65, 1], { speed: 0.6, up: 1.5, size: 0.14, life: 0.5, spread: 2.6 }); }
    }
    // shields and globes around tubs
    for (const k of race.karts) {
      if (k.shield > 0) for (let s = 0; s < k.shield; s++) {
        const m = this.mesh('loofah', used.loofah++); m.visible = true; m.rotation.y = 0; m.scale.setScalar(1); m._hero = k === me;
        const a = (reduced ? 0 : time * 4) + (s * Math.PI * 2) / 3;
        m.position.set(k.x + Math.sin(a) * 1.5, k.y + 0.6, k.z + Math.cos(a) * 1.5);
      }
      if (k.bubbleT > 0) { const m = this.mesh('globe', used.globe++); m.visible = true; m.rotation.y = 0; m.scale.setScalar(1); m._hero = k === me; m.position.set(k.x, k.y + 0.9, k.z); }
      // particles from the tub
      const fx = Math.sin(k.yaw), fz = Math.cos(k.yaw);
      for (let rr = 0; rr < reps; rr++) {
      // a long frame's emissions are spread back along the tub's path and pre-aged, oldest first, so they lay a
      // trail instead of one clump at the tub
      const age = ((reps - 1 - rr) / reps) * dt;
      this.emitAge = age; this.emitShift = age > 0 ? [-fx * k.vf * age, -fz * k.vf * age] : null;
      if (k.water.spillFx > 0.05) this.burst(k.x, k.y + 1.0, k.z, Math.ceil(k.water.spillFx * 3), [0.55, 0.82, 0.95], { speed: 2.5, up: 3, size: 0.2, life: 0.6 });
      // power slide: wheel spray while charging, then steam that grows and warms with each stage
      if (k.drift) {
        // stage 0 throws water spray, stage 1 white steam, stage 2 hot steam; all of it trails behind the tub
        // the colour follows the charge itself (render-only): water blue, warming to white steam by the warm tier
        // (0.85 s) and to hot orange by the hot tier (1.9 s), so the build-up shows before a tier is reached
        const st = k.stage || 0, ch = k.charge || 0, w = Math.min(1, ch / 0.85), h = Math.max(0, Math.min(1, (ch - 0.85) / 1.05));
        const col = [0.72 + 0.25 * w + 0.03 * h, 0.87 + 0.11 * w - 0.43 * h, 0.98 + 0.02 * w - 0.58 * h];
        // steam (from the warm tier's build-up on) leaves the rear wheels with a small outward push, drifts back and
        // climbs into a swelling column; the early water spray arcs out and falls close to the tub
        const steam = st || w > 0.7, out = steam ? 0.5 : 1.2;
        for (const sgn of [-1, 1]) this.burst(k.x - fx * 0.75 + fz * 0.5 * sgn, k.y + 0.25, k.z - fz * 0.75 - fx * 0.5 * sgn, 2 + st, col, { speed: steam ? 0.3 : 0.7, up: steam ? 1.3 + w * 0.5 + st * 0.3 : 0.9 + w * 0.6, size: 0.22 + w * 0.08 + st * 0.1, life: steam ? 0.6 + st * 0.1 : 0.3 + w * 0.15, grav: steam ? -1.8 : 6, grow: steam ? 2.2 : 0, vx: fz * sgn * out - fx * (steam ? 0.9 : 0.4), vz: -fx * sgn * out - fz * (steam ? 0.9 : 0.4), spread: 0.1 });
      }
      // boost trail from the rear wheels, coloured by its kind: hot steam orange, warm steam white, hose blue
      if (k.boostT > 0 || k.hoseT > 0) {
        const bc = k.hoseT > 0 ? [0.6, 0.85, 1] : k.boostKind === 'hot' ? [1, 0.96, 0.92] : [0.96, 0.96, 0.98];
        for (const sgn of [-1, 1]) this.burst(k.x - fx * 0.8 + fz * 0.5 * sgn, k.y + 0.35, k.z - fz * 0.8 - fx * 0.5 * sgn, 2, bc, { speed: 0.5, up: 1.1, size: 0.28, life: 0.5, grav: -1.2, vx: -fx * 2.2, vz: -fz * 2.2, spread: 0.12, grow: 2.6 });
      }
      if (k.sprayT > 0) this.burst(k.x + fx * 1.4, k.y + 1.0, k.z + fz * 1.4, 3, [0.5, 0.8, 1], { speed: 0.5, up: 1.2, size: 0.16, life: 0.5, grav: 9, vx: fx * 16 + Math.sin(k.yaw) * 0, vz: fz * 16, spread: 0.2 });
      }
    }
    this.emitAge = 0; this.emitShift = null;
    if (!reduced) for (const { k, e } of events) {
      // small and brief, so the crew stays in view
      if (e.type === 'fumble' || (e.type === 'hit' && !e.blocked && !events.some((x) => x.k === k && x.e.type === 'fumble'))) this.burst(k.x, k.y + 1.1, k.z, 8, [0.62, 0.86, 0.97], { speed: 4.5, up: 5, size: 0.12, life: 0.45 });
      if (e.type === 'boost' && (e.kind === 'hot' || e.kind === 'warm')) { const bf = Math.sin(k.yaw), bz = Math.cos(k.yaw); this.burst(k.x - bf * 0.9, k.y + 0.4, k.z - bz * 0.9, 16, e.kind === 'hot' ? [1, 0.95, 0.9] : [0.97, 0.98, 1], { speed: 2.4, up: 2.2, size: 0.3, life: 0.55, grav: -0.6 }); }
      if (e.type === 'pickup') this.burst(k.x, k.y + 1.6, k.z, 10, [0.9, 0.8, 1], { speed: 2, up: 2, size: 0.18, life: 0.5, grav: 0 });
      if (e.type === 'ticket') this.burst(k.x, k.y + 1.4, k.z, 5, [0.95, 0.76, 0.19], { speed: 1.5, up: 2, size: 0.15, life: 0.4, grav: 2 });
      if (e.type === 'bribe') this.burst(k.x, k.y + 1.6, k.z, 14, [0.95, 0.76, 0.19], { speed: 3, up: 4, size: 0.2, life: 0.8 });
      if (e.type === 'land') this.burst(k.x, k.y + 0.2, k.z, 8, [0.75, 0.72, 0.66], { speed: 3, up: 1.5, size: 0.22, life: 0.5 });
      if (e.type === 'wall') this.burst(k.x, k.y + 0.6, k.z, 6, [0.9, 0.9, 0.85], { speed: 2.5, up: 2, size: 0.15, life: 0.4 });
    }
    for (const kind of Object.keys(this.pool)) this.pool[kind].forEach((m, i) => { if (i >= used[kind]) { m.visible = false; m.culled = false; } });
    this._flushBatches(camera, me);
    // integrate particles only when live or dirty, avoiding unchanged GPU uploads
    let pDirty = !!this.pDirty;
    if (this.pAlive || pDirty) {
      let anyAlive = false;
      for (let k = 0; k < MAXP; k++) {
        if (this.life[k] <= 0) {
          if (this.ps[k] !== 0) { this.ps[k] = 0; pDirty = true; }
          continue;
        }
        anyAlive = true;
        if (dt <= 0) continue;
        pDirty = true;
        this.life[k] -= dt;
        // Only the fixed finish decoration remains in Reduced, with no travel or scaling.
        if (reduced) { if (this.life[k] <= 0) this.ps[k] = 0; continue; }
        this.pv[k * 3 + 1] -= this.grav[k] * dt;
        this.pp[k * 3] += this.pv[k * 3] * dt; this.pp[k * 3 + 1] += this.pv[k * 3 + 1] * dt; this.pp[k * 3 + 2] += this.pv[k * 3 + 2] * dt;
        // rising steam swells as it goes; every bead shrinks away over its last quarter instead of popping off
        const age = this.maxLife[k] - this.life[k], q = Math.min(1, this.life[k] / (0.25 * this.maxLife[k]));
        this.ps[k] = this.life[k] <= 0 ? 0 : this.ps0[k] * (1 + this.grow[k] * age) * q * (2 - q);
      }
      this.pAlive = anyAlive;
    }
    // Keep the active spray and thrust readable without a moving trail. These
    // points are fixed to the tub. In Reduced only the finish uses live slots.
    if (reduced) {
      let i = MAXP;
      for (const k of race.karts) {
        const spray = k.sprayT > 0, thrust = k.boostT > 0 || k.hoseT > 0;
        if (!spray && !thrust) continue;
        const x = Math.sin(k.yaw), z = Math.cos(k.yaw);
        for (let j = thrust ? -2 : 0; j < (spray ? 8 : 0); j++) {
          const d = j < 0 ? -1.1 : 1.5 + j * 1.5, side = j < 0 ? (j + 1.5) : 0;
          const o = --i * 3;
          const px = k.x + x * d + z * side, py = k.y + (j < 0 ? 0.4 : 1), pz = k.z + z * d - x * side;
          const cr = j < 0 ? 1 : 0.35, ps = j < 0 ? 0.28 : 0.17;
          if (this.pp[o] !== px || this.pp[o + 1] !== py || this.pp[o + 2] !== pz || this.pc[o] !== cr || this.ps[i] !== ps) {
            this.pp[o] = px; this.pp[o + 1] = py; this.pp[o + 2] = pz;
            this.pc[o] = cr; this.pc[o + 1] = 0.82; this.pc[o + 2] = 1;
            this.ps[i] = ps;
            pDirty = true;
          }
        }
      }
      if (this.reducedMin && this.reducedMin < i) {
        for (let j = this.reducedMin; j < i; j++) { if (this.ps[j] !== 0) { this.ps[j] = 0; pDirty = true; } }
      }
      this.reducedMin = i < MAXP ? i : 0;
    } else if (this.reducedMin) {
      for (let j = this.reducedMin; j < MAXP; j++) { if (this.life[j] <= 0 && this.ps[j] !== 0) { this.ps[j] = 0; pDirty = true; } }
      this.reducedMin = 0;
    }
    this.pDirty = false;
    this.points.visible = !!(this.pAlive || this.reducedMin);
    if (pDirty) {
      const geo = this.points.geometry;
      geo.attributes.position.needsUpdate = true; geo.attributes.color.needsUpdate = true; geo.attributes.aSize.needsUpdate = true;
    }
  }
  setScale(h) { this.points.material.uniforms.uScale.value = h * 1.2; }
  clear() {
    this.life.fill(0); this.ps.fill(0); this.next = 0; this.pAlive = false; this.pDirty = true; this.reducedMin = 0; this.emitAcc = 0;
    this.points.visible = false;
    for (const kind of Object.keys(this.pool)) this.pool[kind].forEach((m) => { m.visible = false; m.culled = false; });
    this._litPrevN = 0;
    this.litMesh.geometry.setDrawRange(0, 0); this.litMesh.visible = false;
    this.slickMesh.count = 0; this.slickMesh.visible = false;
    this.globeMesh.count = 0; this.globeMesh.visible = false;
    this.stats.litActive = this.stats.litSubmitted = this.stats.slickActive = this.stats.slickSubmitted = this.stats.globeActive = this.stats.globeSubmitted = 0;
  }
}
