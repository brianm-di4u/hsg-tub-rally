// Effects and item visuals: soap-bubble pickups, bath tickets, judge stands with blue feather flags, thrown
// items (rubber duck, bar of soap, bath bomb and its slick, flung loofahs), loofah shields, the Bubble Bath
// globe, and a pooled particle system for splashes, steam sparks (Warm/Hot slides), boosts and sprays.
import { Geo, hex, mul } from './geom.js';
import { billboardMat, sharedUniforms } from './n64mat.js';
import { worldMat, litMat, matVariantKey } from './brickmat.js';
import { tex, PROC } from './textures.js';
import { texFromCanvas } from './n64mat.js';
import { buildProp } from './props.js';
import { OWNERS, tagOwner, disposeOnce } from './dispose.js';
import { makeRng } from '../rng.js';
import { WARM_T, HOT_T } from '../sim/kart.js';
import { SLICK_R, SPRAY_MIN, SPRAY_MAX, SPRAY_W0, SPRAY_SLOPE, TOWEL_TUB_R, roadNormal } from '../sim/items.js';
import { TIERS } from './tiers.js';

const MAXP = 600, URGENT_END = 96, PLAYER_END = 480, PPOOL = [[0, URGENT_END], [URGENT_END, PLAYER_END], [PLAYER_END, MAXP]];
const MAX_LIT_ITEMS = 64, MAX_LIT_VERTS = 8192, MAX_SLICKS = 16, MAX_GLOBES = 12;
const SLICK_SEG = 36, SLICK_SETTLE_T = 4 / 60, MAX_SLICK_VERTS = MAX_SLICKS * 972, SLICK_HOVER = 0.048;
const SLICK_SIN = new Float32Array(SLICK_SEG), SLICK_COS = new Float32Array(SLICK_SEG);
const SLICK_LOBE = new Float32Array(SLICK_SEG), SLICK_ROUT = new Float32Array(SLICK_SEG);
for (let i = 0; i < SLICK_SEG; i++) {
  const a = (i / SLICK_SEG) * Math.PI * 2;
  SLICK_SIN[i] = Math.sin(a); SLICK_COS[i] = Math.cos(a);
  SLICK_LOBE[i] = 0.76 + 0.20 * Math.cos(6 * a) + 0.04 * Math.sin(3 * a + 0.6);
  SLICK_ROUT[i] = i % 3 === 0 ? SLICK_R - 0.035 : SLICK_R;
}
const SLICK_CORE = hex('#8B3DBA'), SLICK_RING = hex('#F4ECFF'), SLICK_INK = hex('#181322');
export function slickEase(liveT, armed, reduced = false) {
  if (!armed) return 0;
  if (reduced) return 1;
  const u = Math.min(1, Math.max(0, liveT / SLICK_SETTLE_T));
  return 1 - (1 - u) ** 3;
}
const LIT_KINDS = ['loofah', 'soap', 'duck', 'bomb'];
const LIT_RAD = { loofah: 1.2, soap: 1.2, duck: 1.4, bomb: 1.2 };
const LIT_CY = { loofah: 0.2, soap: 0.08, duck: 0.35, bomb: 0.25 };
export const FX_KIND = { drop: 0, steam: 1, chip: 2, bubble: 3, ticket: 4 };

// Loaded/high rim point on the tub where sloshing water crests and spills.
export function spillRimPos(k) {
  const fx = Math.sin(k.yaw), fz = Math.cos(k.yaw), rx = -fz, rz = fx;
  const tf = k.water?.tf || 0, tr = k.water?.tr || 0, tl = Math.hypot(tf, tr);
  if (tl > 0.02) {
    const df = tf / tl, dr = tr / tl;
    return {
      x: k.x + fx * df * 0.72 + rx * dr * 0.52,
      y: k.y + 1.04,
      z: k.z + fz * df * 0.72 + rz * dr * 0.52,
      vx: (fx * df + rx * dr) * 2.1,
      vz: (fz * df + rz * dr) * 2.1,
      loaded: true,
    };
  }
  return { x: k.x, y: k.y + 1.04, z: k.z, vx: 0, vz: 0, loaded: false };
}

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
export function rowFinishCones(track, s1, supportAt = null) {
  const cones = [];
  for (const ds of [0, 1.8]) {
    const s = track.wrapS(s1 + ds), c = track.at(s), yaw = Math.atan2(c.tx, c.tz);
    for (const side of [-1, 1]) {
      const w = side > 0 ? c.wr : c.wl, onRail = track.isStreetRail(side > 0 ? track.a.tr[c.i] : track.a.tl[c.i], side > 0 ? track.a.vr[c.i] : track.a.vl[c.i]);
      const d = side * (w + (onRail ? 0.45 : 0.35)), q = track.point(s, d);
      const y = supportAt ? supportAt(q.x, q.z, s) : (onRail ? track.heightAt(c, side * w) + 0.16 : track.heightAt(c, d));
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
    // particles (single pooled draw, 5 procedural silhouettes tagged by aKind, shaded by course light & fog)
    const g = new THREE.BufferGeometry();
    this.pp = new Float32Array(MAXP * 3); this.pc = new Float32Array(MAXP * 3); this.ps = new Float32Array(MAXP); this.pKind = new Float32Array(MAXP);
    this.pv = new Float32Array(MAXP * 3); this.life = new Float32Array(MAXP); this.maxLife = new Float32Array(MAXP); this.grav = new Float32Array(MAXP);
    // spawn size; growth per second (steam swells)
    this.ps0 = new Float32Array(MAXP); this.grow = new Float32Array(MAXP); this.pOwner = new Uint8Array(MAXP);
    g.setAttribute('position', new THREE.BufferAttribute(this.pp, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.pc, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aSize', new THREE.BufferAttribute(this.ps, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aKind', new THREE.BufferAttribute(this.pKind, 1).setUsage(THREE.DynamicDrawUsage));
    const su = sharedUniforms();
    const pm = new THREE.ShaderMaterial({
      uniforms: {
        uScale: { value: 300 },
        uSun: su.uSun || { value: new THREE.Vector3(0.4, 0.8, 0.3).normalize() },
        uLightTint: su.uLightTint || { value: new THREE.Color(1, 1, 1) },
        uAmb: su.uAmb || { value: 0.55 },
        uDiff: su.uDiff || { value: 0.6 },
        uFogColor: su.uFogColor || { value: new THREE.Color(0.79, 0.87, 0.91) },
        uFogNear: su.uFogNear || { value: 90 },
        uFogFar: su.uFogFar || { value: 330 },
      },
      vertexShader: `attribute vec3 color;attribute float aSize;attribute float aKind;
varying vec3 vC;varying float vK;varying vec3 vSun;varying float vFog;
uniform float uScale;uniform vec3 uSun;uniform float uFogNear;uniform float uFogFar;
void main(){
vC=color;vK=aKind;
vec4 mv=modelViewMatrix*vec4(position,1.0);
vec3 sv=(viewMatrix*vec4(uSun,0.0)).xyz;
vSun=length(sv)>0.001?normalize(sv):vec3(-0.42,0.56,0.71);
vFog=clamp((-mv.z-uFogNear)/max(1.0,uFogFar-uFogNear),0.0,1.0);
gl_PointSize=min(aSize*uScale/max(1.0,-mv.z),uScale*0.026)*smoothstep(1.5,3.5,-mv.z);
gl_Position=projectionMatrix*mv;
}`,
      // 5 zero-raster silhouettes in one draw: 0 falling angular water facet, 1 expanding twin-lobe steam cloud,
      // 2 angular low-value impact chip, 3 hollow soap bubble with offset glint, 4 flat ticket fleck.
      fragmentShader: `varying vec3 vC;varying float vK;varying vec3 vSun;varying float vFog;
uniform vec3 uLightTint;uniform float uAmb;uniform float uDiff;uniform vec3 uFogColor;
void main(){
vec2 p=vec2((gl_PointCoord.x-0.5)*2.0,(0.5-gl_PointCoord.y)*2.0);
vec3 n=vec3(0.0,0.0,1.0);vec3 col=vC;float a=0.9;float spec=0.0;float edge=0.0;
if(vK<0.5){
float w=mix(0.62,0.14,smoothstep(-0.35,0.92,p.y));
float d=abs(p.x)/w+max(0.0,-p.y-0.22)*1.15;
if(d>1.0||p.y>0.94||p.y<-0.92)discard;
n=normalize(vec3(sign(p.x)*0.55+p.x*0.25,0.22+p.y*0.35,0.78));
spec=pow(max(dot(n,normalize(vSun+vec3(0.0,0.0,1.0))),0.0),22.0)*0.65;
edge=smoothstep(0.76,1.0,d);a=0.92;
}else if(vK<1.5){
float c1=length((p-vec2(-0.36,-0.08))*vec2(1.52,1.72));
float c2=length((p-vec2(0.36,-0.08))*vec2(1.52,1.72));
float c3=length((p-vec2(0.0,0.26))*vec2(1.42,1.62));
float m=min(min(c1,c2),c3);
if(m>0.98)discard;
vec2 q=c1<=c2&&c1<=c3?p-vec2(-0.36,-0.08):c2<=c3?p-vec2(0.36,-0.08):p-vec2(0.0,0.26);
n=normalize(vec3(q.x*1.1,q.y*1.1+0.15,sqrt(max(0.05,1.0-m*m))));
edge=smoothstep(0.72,0.98,m)*0.65;a=mix(0.86,0.74,smoothstep(0.7,0.98,m));
}else if(vK<2.5){
vec2 q=vec2(p.x*0.88-p.y*0.47,p.x*0.47+p.y*0.88);
if(abs(q.x)>0.82||abs(q.y)>0.46||(q.x>0.45&&q.y>0.16))discard;
n=normalize(vec3(q.x*0.45,q.y*0.75+0.2,0.82));
edge=max(smoothstep(0.64,0.82,abs(q.x)),smoothstep(0.32,0.46,abs(q.y)))*0.85;a=0.95;
}else if(vK<3.5){
float r=length(p);if(r>0.96)discard;
n=vec3(p.x,p.y,sqrt(max(0.0,1.0-r*r)));
float rim=smoothstep(0.58,0.9,r);float gl=step(length(p-vec2(-0.34,0.34)),0.19);
spec=gl*0.8;edge=smoothstep(0.78,0.96,r)*0.75;a=mix(0.45,0.94,max(rim,gl));
}else{
if(abs(p.x)>0.88||abs(p.y)>0.54)discard;
n=vec3(0.0,0.25,0.97);
if(p.x>0.34&&abs(p.y)<0.44)col=vec3(0.91,0.88,0.8);
edge=max(smoothstep(0.72,0.88,abs(p.x)),smoothstep(0.4,0.54,abs(p.y)));a=0.96;
}
float ndl=max(dot(n,vSun),0.0);
vec3 lit=(uAmb*0.85+0.25+uDiff*0.75*ndl)*uLightTint;
vec3 c=col*lit*(1.0-0.45*edge)+vec3(spec)*uLightTint;
gl_FragColor=vec4(mix(c,uFogColor,vFog),a);
}`,
      transparent: true, depthWrite: false,
    });
    tagOwner(g, OWNERS.SESSION); tagOwner(pm, OWNERS.SESSION);
    this.points = new THREE.Points(g, pm); this.points.name = 'fx-points'; this.points.frustumCulled = false; this.points.visible = false;
    this.group.add(this.points);
    this.next = 0; this._cur = [0, URGENT_END, PLAYER_END];
    this.particleScale = 1; this._dAcc = new Map();
    // shared meshes & batched dynamic effects
    this.bubbleTex = tagOwner(texFromCanvas(PROC.bubble(), { repeat: false, mips: false }), OWNERS.SESSION);
    this.ticketTex = tagOwner(texFromCanvas(ticketCanvas(), { repeat: false, mips: false }), OWNERS.SESSION);
    this.pool = {};
    this._litKey = matVariantKey();
    this.mats = {
      lit: tagOwner(litMat({}), OWNERS.SESSION),
      bubble: tagOwner(billboardMat({ map: this.bubbleTex, alphaTest: 0.2, side: THREE.DoubleSide }), OWNERS.SESSION),
      ticket: tagOwner(billboardMat({ map: this.ticketTex, alphaTest: 0.5, side: THREE.DoubleSide }), OWNERS.SESSION),
      globe: tagOwner(new THREE.MeshBasicMaterial({ color: 0xbfefff, transparent: true, opacity: 0.35, depthWrite: false }), OWNERS.SESSION),
      slick: tagOwner(worldMat({ gloss: 0.9, transparent: true, alpha: 0.85, depthWrite: false, bevel: false }), OWNERS.SESSION),
    };
    this.geos = this.buildGeos();
    for (const geo of Object.values(this.geos)) tagOwner(geo, OWNERS.SESSION);
    this._initBatches();
    this.pickupMesh = null; this.ticketMesh = null; this.static = null;
    this.staticAccents = [];
    this.booths = []; this.ticketLanes = []; this.featherCount = 0; this.checkerS = null; this.finishCones = [];
  }
  setTier(tier) {
    if (tier && TIERS[tier]) this.particleScale = TIERS[tier].particles ?? 1;
  }
  syncTier(tier) {
    this.setTier(tier);
    const key = matVariantKey();
    if (this._litKey === key) return;
    const oldLit = this.mats.lit, oldSlick = this.mats.slick;
    this.mats.lit = tagOwner(litMat({}), OWNERS.SESSION);
    this.mats.slick = tagOwner(worldMat({ gloss: 0.9, transparent: true, alpha: 0.85, depthWrite: false, bevel: false }), OWNERS.SESSION);
    this._litKey = key;
    if (this.litMesh) this.litMesh.material = this.mats.lit;
    if (this.slickMesh) this.slickMesh.material = this.mats.slick;
    disposeOnce(oldLit, [OWNERS.SESSION, OWNERS.SCENE]);
    disposeOnce(oldSlick, [OWNERS.SESSION, OWNERS.SCENE]);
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
    const lg = tagOwner(new T.BufferGeometry(), OWNERS.SESSION);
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

    const sg = tagOwner(new T.BufferGeometry(), OWNERS.SESSION);
    this._sPos = new Float32Array(MAX_SLICK_VERTS * 3);
    this._sNor = new Float32Array(MAX_SLICK_VERTS * 3);
    this._sCol = new Float32Array(MAX_SLICK_VERTS * 3);
    this._sUv = new Float32Array(MAX_SLICK_VERTS * 2);
    sg.setAttribute('position', new T.BufferAttribute(this._sPos, 3).setUsage(T.DynamicDrawUsage));
    sg.setAttribute('normal', new T.BufferAttribute(this._sNor, 3).setUsage(T.DynamicDrawUsage));
    sg.setAttribute('color', new T.BufferAttribute(this._sCol, 3).setUsage(T.DynamicDrawUsage));
    sg.setAttribute('uv', new T.BufferAttribute(this._sUv, 2).setUsage(T.DynamicDrawUsage));
    sg.setDrawRange(0, 0);
    sg.boundingSphere = new T.Sphere(new T.Vector3(), 1);
    this.slickMesh = new T.Mesh(sg, this.mats.slick);
    this.slickMesh.name = 'fx-slick'; this.slickMesh.visible = false; this.slickMesh.count = 0;
    this.slickMesh.frustumCulled = true;
    this.group.add(this.slickMesh);

    this.globeMesh = new T.InstancedMesh(this.geos.globe, this.mats.globe, MAX_GLOBES);
    this.globeMesh.name = 'fx-globe'; this.globeMesh.visible = false; this.globeMesh.count = 0;
    this.globeMesh.frustumCulled = true; this.globeMesh.boundingSphere = new T.Sphere(new T.Vector3(), 1);
    this.group.add(this.globeMesh);

    this._frustum = new T.Frustum(); this._proj = new T.Matrix4(); this._sphere = new T.Sphere();
    this._m4 = new T.Matrix4(); this._v3 = new T.Vector3(); this._q = new T.Quaternion(); this._s3 = new T.Vector3(1, 1, 1);
    this._up = new T.Vector3(0, 1, 0); this._n3 = new T.Vector3();
    this._litVis = []; this._slickVis = []; this._globeVis = [];
    this._litPrev = new Float64Array(MAX_LIT_ITEMS * 5); this._litPrevN = 0;
    this._slickPrev = new Float64Array(MAX_SLICKS * 5); this._slickPrevN = 0;
    this._sRA = new Float32Array(SLICK_SEG); this._sRB = new Float32Array(SLICK_SEG); this._sRC = new Float32Array(SLICK_SEG);
    this._slickCache = new WeakMap();
    this.stats = {
      litActive: 0, litSubmitted: 0, slickActive: 0, slickSubmitted: 0, globeActive: 0, globeSubmitted: 0,
      births: 0, urgentBirths: 0, playerBirths: 0, rivalBirths: 0,
      evictions: 0, urgentEvictions: 0, playerEvictions: 0, rivalDropped: 0,
      pointUploads: 0, litUploads: 0, slickUploads: 0,
    };
  }
  buildGeos() {
    const T = this.T, G = (fn) => { const g = new Geo(); fn(g); return g.build(T); };
    return {
      duck: G((g) => { const y = hex('#F5D547'); g.ball([0, 0.22, 0], 0.26, y, 6, 4); g.ball([0, 0.5, 0.14], 0.17, y, 6, 3); g.box([-0.06, 0.45, 0.28], [0.06, 0.52, 0.42], hex('#F07F22')); g.box([-0.1, 0.56, 0.24], [-0.06, 0.6, 0.28], hex('#111')); g.box([0.06, 0.56, 0.24], [0.1, 0.6, 0.28], hex('#111')); }),
      soap: G((g) => g.box([-0.28, 0, -0.18], [0.28, 0.16, 0.18], hex('#F7B6CE'), { top: hex('#FBD3E2') })),
      loofah: G((g) => g.ball([0, 0.2, 0], 0.22, hex('#D9B77A'), 6, 4)),
      bomb: G((g) => g.ball([0, 0.25, 0], 0.26, hex('#9B4DCA'), 6, 4)),
      slick: G((g) => {
        // Settled armed bath-bomb splash template on shared lit worldMat: exact SLICK_R (2.0 m) notched outer boundary
        // framing a 6-lobed inner splash (dark ink, bright contrast halo, deep violet core) readable in grayscale
        const up = [0, 1, 0];
        const pt = (r, i) => [SLICK_SIN[i] * r, 0, SLICK_COS[i] * r];
        const band = (r0, r1, i, j, col, lobed) => {
          const a0 = pt(lobed ? r0 * SLICK_LOBE[i] : r0, i), a1 = pt(lobed ? r0 * SLICK_LOBE[j] : r0, j);
          const b0 = pt(lobed ? r1 * SLICK_LOBE[i] : r1[i], i), b1 = pt(lobed ? r1 * SLICK_LOBE[j] : r1[j], j);
          g.triN(a0, b0, b1, up, up, up, col);
          g.triN(a0, b1, a1, up, up, up, col);
        };
        const rHaloOut = new Float32Array(SLICK_SEG).fill(1.89);
        for (let i = 0; i < SLICK_SEG; i++) {
          const j = (i + 1) % SLICK_SEG;
          g.triN([0, 0, 0], pt(1.24 * SLICK_LOBE[i], i), pt(1.24 * SLICK_LOBE[j], j), up, up, up, SLICK_CORE);
          band(1.24, 1.48, i, j, SLICK_RING, true);
          band(1.48, 1.72, i, j, SLICK_INK, true);
          band(1.80, rHaloOut, i, j, SLICK_RING, false);
          band(1.89, SLICK_ROUT, i, j, SLICK_INK, false);
        }
      }),
      globe: new T.SphereGeometry(1.8, 10, 8),
    };
  }
  // Lightweight pooled state descriptors (never added as separate scene meshes); GPU draws use fx-lit, fx-slick, fx-globe.
  mesh(kind, i) {
    const list = (this.pool[kind] ||= []);
    if (!list[i]) {
      list[i] = { visible: false, culled: false, position: new this.T.Vector3(), rotation: new this.T.Euler(), quaternion: new this.T.Quaternion(), scale: new this.T.Vector3(1, 1, 1) };
    }
    return list[i];
  }
  // Detach and dispose per-race meshes (pickups, tickets, static judge stands/lanes/checker) while keeping session pools reusable.
  clearRace() {
    this.clear();
    if (this.pickupMesh) { this.group.remove(this.pickupMesh); disposeOnce(this.pickupMesh.geometry); this.pickupMesh = null; }
    if (this.ticketMesh) { this.group.remove(this.ticketMesh); disposeOnce(this.ticketMesh.geometry); this.ticketMesh = null; }
    if (this.static) {
      this.group.remove(this.static);
      disposeOnce(this.static.geometry);
      disposeOnce(this.static.material);
      this.static = null;
    }
    this.booths = []; this.ticketLanes = []; this.featherCount = 0; this.checkerS = null; this.finishCones = [];
  }
  // instanced billboards for pickups and tickets (positions fixed; visibility per frame via size)
  setRace(race, track, supportAt = null) {
    this.clearRace();
    this.checkerS = checkerSForRace(race, track);
    // seeded spray so review captures repeat exactly (a fresh sequence per race)
    this.rand = makeRng(race ? race.seed || 1 : 1).next;
    const T = this.T;
    const mk = (list, mat, w, h) => {
      const q = tagOwner(new T.InstancedBufferGeometry(), OWNERS.SCENE);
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
      const y = supportAt ? supportAt(p.x, p.z, s) : (onR ? track.heightAt(c, side * w) + 0.16 : track.heightAt(c, side * (curbY ? w : off)));
      return [p.x, y, p.z];
    };
    for (const j of S.judges) {
      const c = track.at(j.s), side = j.side, yaw = Math.atan2(c.tx, c.tz), p = sidePt(j.s, side, 1.75, 3.2);
      this.booths.push([p[0], p[2]]);
      buildProp('judge', g, p, yaw + (side > 0 ? Math.PI / 2 : -Math.PI / 2), 1, supportAt ? { supportAt, hintS: j.s } : null);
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
      buildProp('judge', g, pj, yaw - Math.PI / 2, 1, supportAt ? { supportAt, hintS: st.s } : null);
      this.featherCount++;
    }
    // Rules of the Row & Badge finish: side cones flank the Exchange Street checker so the travel lane stays open
    if (race.row) {
      for (const cn of rowFinishCones(track, race.row.s1, supportAt)) {
        this.finishCones.push(cn);
        buildProp('cone', g, [cn.x, cn.y, cn.z], cn.yaw, 1);
      }
    }
    if (g.count) {
      const sg = tagOwner(g.build(T), OWNERS.SCENE);
      const sm = tagOwner(worldMat({ pattern: 'studs', gloss: 0.6 }), OWNERS.SCENE);
      this.static = new T.Mesh(sg, sm); this.static.name = 'fx-static'; this.static.userData.caster = true; this.group.add(this.static);
    }
    this.bobT = 0;
    this.emitAcc = 0;
  }
  dispose() {
    this.clearRace();
    this.scene?.remove?.(this.group);
    disposeOnce(this.points?.geometry, [OWNERS.SESSION]);
    disposeOnce(this.points?.material, [OWNERS.SESSION]);
    disposeOnce(this.litMesh?.geometry, [OWNERS.SESSION]);
    disposeOnce(this.slickMesh?.geometry, [OWNERS.SESSION]);
    for (const geo of Object.values(this.geos || {})) disposeOnce(geo, [OWNERS.SESSION]);
    for (const mat of Object.values(this.mats || {})) disposeOnce(mat, [OWNERS.SESSION]);
    disposeOnce(this.bubbleTex, [OWNERS.SESSION]);
    disposeOnce(this.ticketTex, [OWNERS.SESSION]);
  }
  _takeDemand(key, amt) {
    if (amt <= 0) return 0;
    const v = (this._dAcc.get(key) || 0) + amt, n = Math.floor(v + 1e-6);
    this._dAcc.set(key, Math.max(0, v - n));
    return n;
  }
  _alloc(p, force) {
    const L = this.life, [a, b] = PPOOL[p], n = b - a, c = this._cur[p];
    for (let i = 0; i < n; i++) { const k = a + ((c - a + i) % n); if (L[k] <= 0) { this._cur[p] = a + ((k - a + 1) % n); this.pOwner[k] = p; return k; } }
    if (p === 1) for (let k = PLAYER_END; k < MAXP; k++) if (L[k] <= 0) { this.pOwner[k] = 1; return k; }
    if (p === 2) {
      if (!force) { this.stats.rivalDropped++; return -1; }
      for (let i = 0; i < n; i++) { const k = a + ((c - a + i) % n); if (this.pOwner[k] === 2) { this._cur[p] = a + ((k - a + 1) % n); this.stats.evictions++; return k; } }
    }
    this._cur[p] = a + ((c - a + 1) % n); this.pOwner[c] = p;
    this.stats.evictions++; if (p === 0) this.stats.urgentEvictions++; else if (p === 1) this.stats.playerEvictions++;
    return c;
  }
  burst(x, y, z, n, col, opts = {}) {
    const spd = opts.speed ?? 3, up = opts.up ?? 3, size = opts.size ?? 0.18, life = opts.life ?? 0.7, grav = opts.grav ?? 14;
    const kind = opts.kind ?? (grav < 0 ? FX_KIND.steam : FX_KIND.drop);
    const pl = opts.pool, p = typeof pl === 'number' ? pl : pl === 'urgent' ? 0 : pl === 'rival' ? 2 : 1;
    const r = opts.rng || this.rand || Math.random, sh = this.emitShift, age = this.emitAge || 0;
    if (sh) { x += sh[0]; z += sh[1]; }
    let spawned = 0;
    for (let i = 0; i < n; i++) {
      const k = this._alloc(p, !!opts.force);
      if (k < 0) break;
      this.next = (k + 1) % MAXP; this.stats.births++;
      if (p === 0) this.stats.urgentBirths++; else if (p === 2) this.stats.rivalBirths++; else this.stats.playerBirths++;
      const o = k * 3, a = r() * Math.PI * 2, s = spd * (0.4 + r() * 0.6);
      this.pp[o] = x + (r() - 0.5) * (opts.spread ?? 0.4); this.pp[o + 1] = y; this.pp[o + 2] = z + (r() - 0.5) * (opts.spread ?? 0.4);
      this.pv[o] = Math.cos(a) * s + (opts.vx || 0); this.pv[o + 1] = opts.exactLife ? up : up * (0.5 + r() * 0.7); this.pv[o + 2] = Math.sin(a) * s + (opts.vz || 0);
      this.pc[o] = col[0]; this.pc[o + 1] = col[1]; this.pc[o + 2] = col[2];
      this.ps[k] = this.ps0[k] = opts.exactLife ? size : size * (0.7 + r() * 0.6); this.pKind[k] = kind;
      this.life[k] = this.maxLife[k] = opts.exactLife ? life : life * (0.6 + r() * 0.5); this.grav[k] = grav;
      this.grow[k] = opts.grow ?? (grav < 0 ? 1.6 : 0);
      if (age > 0) {
        this.life[k] -= age;
        if (this.life[k] <= 0) { this.life[k] = 0; if (this.ps[k]) { this.ps[k] = 0; this.pDirty = true; } continue; }
        this.pp[o] += this.pv[o] * age; this.pp[o + 1] += this.pv[o + 1] * age - 0.5 * grav * age * age; this.pp[o + 2] += this.pv[o + 2] * age;
        this.pv[o + 1] -= grav * age;
        const q = Math.min(1, this.life[k] / (0.25 * this.maxLife[k]));
        this.ps[k] = this.ps0[k] * (1 + this.grow[k] * age) * q * (2 - q);
      }
      spawned++;
    }
    if (spawned > 0) { this.pAlive = true; this.pDirty = true; }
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
        this.stats.litUploads++;
        const bcx = (minX + maxX) * 0.5, bcy = (minY + maxY) * 0.5, bcz = (minZ + maxZ) * 0.5;
        geo.boundingSphere.center.set(bcx, bcy, bcz);
        geo.boundingSphere.radius = Math.hypot(maxX - bcx, maxY - bcy, maxZ - bcz) + 0.8;
      }
      this.litMesh.visible = true;
    }

    // 2. Road-projected slicks -> one dynamic lit draw; globes -> frustum-culled InstancedMesh
    const packSlicks = () => {
      const list = this.pool.slick, buf = this._slickVis;
      buf.length = 0;
      let active = 0;
      if (list) {
        for (let i = 0; i < list.length; i++) {
          const m = list[i];
          if (!m.visible) continue;
          active++;
          const x = m.position.x, y = m.position.y, z = m.position.z;
          const vis = inView(x, y, z, SLICK_R + 0.5);
          m.culled = !vis;
          if (!vis) continue;
          buf.push({ m, pr: prio(x, y, z, m._hero) });
        }
      }
      if (buf.length > MAX_SLICKS) buf.sort((a, b) => a.pr - b.pr);
      const n = Math.min(buf.length, MAX_SLICKS);
      if (n === 0) {
        if (this._slickPrevN !== 0) { this._slickPrevN = 0; this.slickMesh.geometry.setDrawRange(0, 0); }
        this.slickMesh.count = 0; this.slickMesh.visible = false;
        return [active, 0];
      }
      let same = n === this._slickPrevN;
      const prev = this._slickPrev;
      if (same) {
        for (let i = 0; i < n; i++) {
          const sk = buf[i].m._slick, o = i * 5;
          if (prev[o] !== sk.id || prev[o + 1] !== (sk.armed ? 1 : 0) || prev[o + 2] !== sk.inner || prev[o + 3] !== sk.x || prev[o + 4] !== sk.z) { same = false; break; }
        }
      }
      if (!same) {
        const dp = this._sPos, dn = this._sNor, dc = this._sCol, du = this._sUv;
        let vOff = 0, minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
        const putV = (x, y, z, nx, ny, nz, col) => {
          const d3 = vOff * 3, d2 = vOff * 2;
          dp[d3] = x; dp[d3 + 1] = y; dp[d3 + 2] = z;
          dn[d3] = nx; dn[d3 + 1] = ny; dn[d3 + 2] = nz;
          dc[d3] = col[0]; dc[d3 + 1] = col[1]; dc[d3 + 2] = col[2];
          du[d2] = 0; du[d2 + 1] = 0;
          if (x < minX) minX = x; if (x > maxX) maxX = x;
          if (y < minY) minY = y; if (y > maxY) maxY = y;
          if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
          vOff++;
        };
        const hAt = (sf, wx, wz) => sf.h(wx, wz) + SLICK_HOVER;
        const emitRing = (sf, sx, sz, nx, ny, nz, r0A, r1A, col, dash) => {
          for (let i = 0; i < SLICK_SEG; i++) {
            if (dash && i % 3 === 2) continue;
            const j = (i + 1) % SLICK_SEG;
            const ra0 = typeof r0A === 'number' ? r0A : r0A[i], ra1 = typeof r0A === 'number' ? r0A : r0A[j];
            const rb0 = typeof r1A === 'number' ? r1A : r1A[i], rb1 = typeof r1A === 'number' ? r1A : r1A[j];
            const ax0 = sx + SLICK_SIN[i] * ra0, az0 = sz + SLICK_COS[i] * ra0;
            const ax1 = sx + SLICK_SIN[j] * ra1, az1 = sz + SLICK_COS[j] * ra1;
            const bx0 = sx + SLICK_SIN[i] * rb0, bz0 = sz + SLICK_COS[i] * rb0;
            const bx1 = sx + SLICK_SIN[j] * rb1, bz1 = sz + SLICK_COS[j] * rb1;
            const ay0 = hAt(sf, ax0, az0), ay1 = hAt(sf, ax1, az1), by0 = hAt(sf, bx0, bz0), by1 = hAt(sf, bx1, bz1);
            putV(ax0, ay0, az0, nx, ny, nz, col); putV(bx0, by0, bz0, nx, ny, nz, col); putV(bx1, by1, bz1, nx, ny, nz, col);
            putV(ax0, ay0, az0, nx, ny, nz, col); putV(bx1, by1, bz1, nx, ny, nz, col); putV(ax1, ay1, az1, nx, ny, nz, col);
          }
        };
        const rA = this._sRA, rB = this._sRB, rC = this._sRC;
        for (let s = 0; s < n; s++) {
          const sk = buf[s].m._slick, sf = sk.surf, sx = sk.x, sz = sk.z, [nx, ny, nz] = sf.gn;
          const o = s * 5;
          prev[o] = sk.id; prev[o + 1] = sk.armed ? 1 : 0; prev[o + 2] = sk.inner; prev[o + 3] = sx; prev[o + 4] = sz;
          if (!sk.armed) {
            // Pending: broken dashed outline at exact SLICK_R (2.0 m) + small center drop mark
            emitRing(sf, sx, sz, nx, ny, nz, 1.74, 1.87, SLICK_RING, true);
            emitRing(sf, sx, sz, nx, ny, nz, 1.87, SLICK_R, SLICK_INK, true);
            const cy = sf.h0 + SLICK_HOVER;
            for (let i = 0; i < SLICK_SEG; i += 3) {
              const j = (i + 3) % SLICK_SEG;
              const x0 = sx + SLICK_SIN[i] * 0.30, z0 = sz + SLICK_COS[i] * 0.30;
              const x1 = sx + SLICK_SIN[j] * 0.30, z1 = sz + SLICK_COS[j] * 0.30;
              putV(sx, cy, sz, nx, ny, nz, SLICK_INK);
              putV(x0, hAt(sf, x0, z0), z0, nx, ny, nz, SLICK_INK);
              putV(x1, hAt(sf, x1, z1), z1, nx, ny, nz, SLICK_INK);
            }
          } else {
            // Armed: solid notched outer boundary at exact SLICK_R (2.0 m) + 4-tick cubic eased 6-lobed inner splash
            emitRing(sf, sx, sz, nx, ny, nz, 1.80, 1.89, SLICK_RING, false);
            emitRing(sf, sx, sz, nx, ny, nz, 1.89, SLICK_ROUT, SLICK_INK, false);
            const sc = sk.inner, cy = sf.h0 + SLICK_HOVER;
            for (let i = 0; i < SLICK_SEG; i++) {
              const l = SLICK_LOBE[i] * sc;
              rA[i] = 1.24 * l; rB[i] = 1.48 * l; rC[i] = 1.72 * l;
            }
            for (let i = 0; i < SLICK_SEG; i++) {
              const j = (i + 1) % SLICK_SEG;
              const x0 = sx + SLICK_SIN[i] * rA[i], z0 = sz + SLICK_COS[i] * rA[i];
              const x1 = sx + SLICK_SIN[j] * rA[j], z1 = sz + SLICK_COS[j] * rA[j];
              putV(sx, cy, sz, nx, ny, nz, SLICK_CORE);
              putV(x0, hAt(sf, x0, z0), z0, nx, ny, nz, SLICK_CORE);
              putV(x1, hAt(sf, x1, z1), z1, nx, ny, nz, SLICK_CORE);
            }
            emitRing(sf, sx, sz, nx, ny, nz, rA, rB, SLICK_RING, false);
            emitRing(sf, sx, sz, nx, ny, nz, rB, rC, SLICK_INK, false);
          }
        }
        this._slickPrevN = n;
        const geo = this.slickMesh.geometry;
        geo.setDrawRange(0, vOff);
        geo.attributes.position.needsUpdate = true;
        geo.attributes.normal.needsUpdate = true;
        geo.attributes.color.needsUpdate = true;
        geo.attributes.uv.needsUpdate = true;
        this.stats.slickUploads++;
        const bcx = (minX + maxX) * 0.5, bcy = (minY + maxY) * 0.5, bcz = (minZ + maxZ) * 0.5;
        geo.boundingSphere.center.set(bcx, bcy, bcz);
        geo.boundingSphere.radius = Math.hypot(maxX - bcx, maxY - bcy, maxZ - bcz) + 0.5;
      }
      this.slickMesh.count = n;
      this.slickMesh.visible = true;
      return [active, n];
    };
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
        this._m4.compose(p, m.quaternion || this._q, this._s3.setScalar(sc));
        const e = this._m4.elements;
        let ch = false;
        for (let k = 0; k < 16; k++) if (arr[o + k] !== e[k]) { ch = true; break; }
        if (ch) {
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
    [this.stats.slickActive, this.stats.slickSubmitted] = packSlicks();
    [this.stats.globeActive, this.stats.globeSubmitted] = packInst('globe', this.globeMesh, MAX_GLOBES, 2.4, this._globeVis);
  }
  _slickSurface(o, track) {
    const cached = this._slickCache.get(o);
    if (cached && cached.track === track && cached.x === o.x && cached.z === o.z) return cached;
    let h0 = o.y, gn = o.gn || [0, 1, 0], hs = o.s;
    if (track?.surface) {
      const sf = track.surface(o.x, o.z, o.s);
      h0 = sf.h; hs = sf.s;
      if (!o.gn) gn = roadNormal(track, sf.s, sf.d);
    } else if (track?.heightOnly) h0 = track.heightOnly(o.x, o.z, hs, 8);
    const h = (wx, wz) => (track?.heightOnly ? track.heightOnly(wx, wz, hs, 8) : track?.surface ? track.surface(wx, wz, hs).h : h0);
    const res = { track, x: o.x, z: o.z, h0, gn, h };
    this._slickCache.set(o, res);
    return res;
  }
  update(race, track, dt, time, reduced, events = [], camera = null) {
    if (!race) return;
    if (!reduced) this.bobT += dt;
    // 1. Integrate prior-frame particles ONCE by dt before spawning any new births (never double-age new births)
    let pDirty = !!this.pDirty;
    this.pDirty = false;
    if (this.pAlive || pDirty) {
      let anyAlive = false;
      for (let k = 0; k < MAXP; k++) {
        if (this.life[k] <= 0) {
          if (this.ps[k] !== 0) { this.ps[k] = 0; pDirty = true; }
          continue;
        }
        if (dt > 0) {
          pDirty = true;
          this.life[k] -= dt;
          if (this.life[k] <= 0) { this.life[k] = 0; this.ps[k] = 0; continue; }
          // Only the fixed finish decoration remains in Reduced, with no travel or scaling.
          if (!reduced) {
            const o = k * 3, g = this.grav[k];
            this.pp[o] += this.pv[o] * dt;
            this.pp[o + 1] += this.pv[o + 1] * dt - 0.5 * g * dt * dt;
            this.pp[o + 2] += this.pv[o + 2] * dt;
            this.pv[o + 1] -= g * dt;
            // rising steam swells as it goes; every particle shrinks away over its last quarter instead of popping off
            const age = this.maxLife[k] - this.life[k], q = Math.min(1, this.life[k] / (0.25 * this.maxLife[k]));
            this.ps[k] = this.ps0[k] * (1 + this.grow[k] * age) * q * (2 - q);
          }
        }
        anyAlive = true;
      }
      this.pAlive = anyAlive;
    }
    // 2. Continuous emitters only run while time moves on an active race (paused, frozen, or settled frames emit nothing)
    const live = !reduced && dt > 0 && race.phase !== 'done';
    let reps = 0, rem = 0;
    if (live) {
      // fractional 60 Hz emission budget (capped at 15 ticks = 250 ms matching main.js): cadence-invariant at 30/60/90/120 Hz & long frames
      this.emitAcc = Math.min(15, (this.emitAcc || 0) + dt * 60);
      reps = Math.min(15, Math.floor(this.emitAcc + 1e-6));
      this.emitAcc = Math.max(0, this.emitAcc - reps);
      rem = this.emitAcc;
    }
    // pickups: hidden ones shrink to zero size
    const S = race.items, fr = Math.fround;
    if (this.pickupMesh) {
      const a = this.pickupMesh.geometry.getAttribute('iSize'), p = this.pickupMesh.geometry.getAttribute('iPos');
      let sizeDirty = false, posDirty = false;
      for (let i = 0; i < S.bubbles.length; i++) {
        const b = S.bubbles[i], s = fr(b.on ? 1.6 : 0), py = fr(b.y - 0.8 + (reduced ? 0 : Math.sin(this.bobT * 3 + i) * 0.15));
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
        const w = fr(t.on ? (reduced ? 1.25 : 1.1 * Math.abs(Math.cos(this.bobT * 3 + i)) + 0.15) : 0);
        const h = fr(t.on ? 0.7 : 0);
        if (a.getX(i) !== w || a.getY(i) !== h) { a.setXY(i, w, h); sizeDirty = true; }
      }
      if (sizeDirty) a.needsUpdate = true;
    }
    // thrown items
    const me = race.player >= 0 ? race.karts[race.player] : null;
    const used = { duck: 0, soap: 0, loofah: 0, bomb: 0, slick: 0, globe: 0 };
    const armedSlicks = [];
    for (const o of S.live) {
      let kind = o.type === 'soap' ? (o.loofah ? 'loofah' : 'soap') : o.type === 'bombArc' ? 'bomb' : o.type;
      if (!(kind in used)) continue;
      const m = this.mesh(kind, used[kind]++);
      m.visible = true; m.rotation.y = 0; m.quaternion.identity(); m.scale.setScalar(1);
      m._hero = !!me && (o.owner === me.id || o.target === me.id);
      m.position.set(o.x, o.y + (kind === 'slick' ? SLICK_HOVER : 0), o.z);
      if (kind === 'duck') { const c = track.at(o.s); m.rotation.y = Math.atan2(c.tx, c.tz); if (!reduced) m.position.y += Math.abs(Math.sin(o.t * 12)) * 0.12; }
      if (kind === 'soap' || kind === 'loofah') m.rotation.y = Math.atan2(o.vx, o.vz);
      if (kind === 'slick') {
        const armed = o.armed != null ? !!o.armed : !(o.arm > 0);
        const liveT = o.liveT != null ? o.liveT : (armed ? (o.t ?? 1) : 0);
        const ease = slickEase(liveT, armed, reduced);
        const inner = armed ? 0.42 + 0.58 * ease : 0;
        const surf = this._slickSurface(o, track);
        this._n3.set(surf.gn[0], surf.gn[1], surf.gn[2]).normalize();
        m.quaternion.setFromUnitVectors(this._up, this._n3);
        m.position.set(o.x, surf.h0 + SLICK_HOVER, o.z);
        m.scale.setScalar(1);
        m._slick = { id: o.id || 0, armed, inner, ease, liveT, surf, x: o.x, z: o.z };
        if (armed && reps > 0) armedSlicks.push({ id: o.id || 0, x: o.x, y: surf.h0 + 0.1, z: o.z });
      }
    }
    // shields and globes around tubs
    const refX = me ? me.x : camera?.position?.x || 0, refZ = me ? me.z : camera?.position?.z || 0;
    const order = [];
    for (let ki = 0; ki < race.karts.length; ki++) {
      const k = race.karts[ki];
      if (k.shield > 0) for (let s = 0; s < k.shield; s++) {
        const m = this.mesh('loofah', used.loofah++); m.visible = true; m.rotation.y = 0; m.scale.setScalar(1); m._hero = k === me;
        const a = (reduced ? 0 : time * 4) + (s * Math.PI * 2) / 3;
        m.position.set(k.x + Math.sin(a) * 1.5, k.y + 0.6, k.z + Math.cos(a) * 1.5);
      }
      if (k.bubbleT > 0) { const m = this.mesh('globe', used.globe++); m.visible = true; m.rotation.y = 0; m.scale.setScalar(1); m._hero = k === me; m.position.set(k.x, k.y + 0.9, k.z); }
      if (reps > 0) {
        const isHero = k === me || (!me && ki === 0);
        order.push([k, k.id ?? ki, isHero, isHero ? 0 : Math.hypot(k.x - refX, k.z - refZ)]);
      }
    }
    const scale = this.particleScale, step0 = this._sprayStep || 0;
    if (armedSlicks.length) {
      for (let rr = 0; rr < reps; rr++) {
        this.emitAge = (reps - 1 - rr + rem) / 60; this.emitShift = null;
        for (const sk of armedSlicks) {
          const sn = this._takeDemand('sk:' + sk.id, 0.3 * scale);
          if (sn > 0) this.burst(sk.x, sk.y, sk.z, sn, [0.85, 0.65, 1], { kind: FX_KIND.bubble, pool: 2, speed: 0.6, up: 1.5, size: 0.16, life: 0.5, grav: 0, spread: 2.6 });
        }
      }
    }
    if (order.length > 1) order.sort((a, b) => (a[2] ? -1 : b[2] ? 1 : a[3] - b[3]));
    for (const [k, kid, isHero, dist] of order) {
      const fx = Math.sin(k.yaw), fz = Math.cos(k.yaw), wx = fx * (k.vf || 0) - fz * (k.vl || 0), wz = fz * (k.vf || 0) + fx * (k.vl || 0);
      const pool = isHero ? 1 : 2, tScale = scale * (isHero ? 1 : dist > 45 ? 0 : dist <= 15 ? 0.25 : 0.25 * (1 - (dist - 15) / 30));
      if (!k.finished && !k.out) for (let rr = 0; rr < reps; rr++) {
        const age = (reps - 1 - rr + rem) / 60;
        this.emitAge = age; this.emitShift = age > 0 ? [-wx * age, -wz * age] : null;
        if (tScale > 0 && k.water && k.water.spillFx > 0.05) {
          const n = this._takeDemand(kid * 8, Math.ceil(k.water.spillFx * 3) * tScale);
          if (n > 0) {
            const sp = spillRimPos(k);
            this.burst(sp.x, sp.y, sp.z, n, [0.46, 0.78, 0.94], { kind: FX_KIND.drop, pool, speed: sp.loaded ? 1.5 : 2.3, up: 2.2, size: 0.21, life: 0.55, grav: 16, vx: sp.vx, vz: sp.vz, spread: sp.loaded ? 0.22 : 0.55 });
          }
        }
        if (tScale > 0 && k.drift) {
          const st = k.stage || 0, ch = k.charge || 0, w = Math.min(1, ch / WARM_T), h = Math.max(0, Math.min(1, (ch - WARM_T) / (HOT_T - WARM_T)));
          const col = [0.72 + 0.25 * w + 0.03 * h, 0.87 + 0.11 * w - 0.43 * h, 0.98 + 0.02 * w - 0.58 * h];
          const steam = st >= 1 || w > 0.7, out = steam ? 0.5 : 1.2;
          for (const sgn of [-1, 1]) {
            const n = this._takeDemand(kid * 8 + (sgn < 0 ? 1 : 2), (2 + st) * tScale);
            if (n > 0) this.burst(k.x - fx * 0.78 + fz * 0.5 * sgn, k.y + 0.24, k.z - fz * 0.78 - fx * 0.5 * sgn, n, col, { kind: steam ? FX_KIND.steam : FX_KIND.drop, pool, speed: steam ? 0.3 : 0.7, up: steam ? 1.3 + w * 0.5 + st * 0.3 : 0.9 + w * 0.6, size: 0.22 + w * 0.08 + st * 0.11, life: steam ? 0.6 + st * 0.1 : 0.3 + w * 0.15, grav: steam ? -1.8 : 9, grow: steam ? 2.3 : 0, vx: fz * sgn * out - fx * (steam ? 0.9 : 0.4), vz: -fx * sgn * out - fz * (steam ? 0.9 : 0.4), spread: 0.1 });
          }
        }
        if (tScale > 0 && (k.boostT > 0 || k.hoseT > 0)) {
          const hose = k.hoseT > 0, bc = hose ? [0.52, 0.82, 0.98] : k.boostKind === 'hot' ? [1, 0.82, 0.58] : [0.96, 0.97, 0.99];
          for (const sgn of [-1, 1]) {
            const n = this._takeDemand(kid * 8 + (sgn < 0 ? 3 : 4), 2 * tScale);
            if (n > 0) this.burst(k.x - fx * 0.8 + fz * 0.5 * sgn, k.y + 0.32, k.z - fz * 0.8 - fx * 0.5 * sgn, n, bc, { kind: hose ? FX_KIND.drop : FX_KIND.steam, pool, speed: 0.5, up: 1.1, size: hose ? 0.22 : 0.28, life: 0.5, grav: hose ? 10 : -1.4, vx: -fx * 2.2, vz: -fz * 2.2, spread: 0.12, grow: hose ? 0 : 2.6 });
          }
        }
        if (k.sprayT > 0 && (isHero || dist <= 45)) {
          const rx = -fz, rz = fx, T = 0.5, vA = (SPRAY_MAX - SPRAY_MIN) / T, vS = vA * SPRAY_SLOPE, s0 = SPRAY_W0 + SPRAY_MIN * SPRAY_SLOPE;
          if (((step0 + rr + 1) & 1) === 1) {
            for (const sgn of [-1, 1]) this.burst(k.x + fx * SPRAY_MIN + rx * s0 * sgn, k.y + 0.96, k.z + fz * SPRAY_MIN + rz * s0 * sgn, 1, [0.46, 0.8, 0.98], { kind: FX_KIND.drop, pool, force: true, speed: 0, spread: 0, up: 0.65, size: 0.19, life: T, exactLife: true, grav: 2.0, vx: fx * (vA + (k.vf || 0)) + rx * vS * sgn, vz: fz * (vA + (k.vf || 0)) + rz * vS * sgn });
          } else {
            this.burst(k.x + fx * 1.1, k.y + 0.98, k.z + fz * 1.1, 1, [0.68, 0.89, 1], { kind: FX_KIND.drop, pool, force: true, speed: 0.4, up: 0.8, size: 0.15, life: 0.24, grav: 8, vx: fx * (12 + (k.vf || 0)), vz: fz * (12 + (k.vf || 0)), spread: 0.18 });
          }
        }
        if (k._sprayHit && (isHero || dist <= 45)) this.burst(k.x, k.y + 0.92, k.z, 1, [0.74, 0.93, 1], { kind: FX_KIND.drop, pool, force: isHero, speed: 1.5, up: 2.0, size: 0.18, life: 0.22, grav: 12, spread: 0.65 });
        if (k._hoseHit && (isHero || dist <= 45)) {
          const hs = k._hoseSide || 1, rx = -fz, rz = fx;
          this.burst(k.x + rx * hs * 0.82, k.y + 0.86, k.z + rz * hs * 0.82, 1, [0.9, 0.95, 1], { kind: FX_KIND.chip, pool, force: isHero, speed: 0.6, up: 1.6, size: 0.19, life: 0.22, grav: 12, vx: rx * hs * 2.8, vz: rz * hs * 2.8, spread: 0.25 });
        }
      }
    }
    this._sprayStep = step0 + reps;
    this.emitAge = 0; this.emitShift = null;
    for (const ev of events) {
      const k = ev.k, e = ev.e, ex = ev.x ?? k.x, ey = ev.y ?? k.y, ez = ev.z ?? k.z, eyaw = ev.yaw ?? k.yaw;
      const evPool = k === me || !me ? 0 : 2;
      this.emitAge = dt > 0 && ev.t != null && race.time != null ? Math.max(0, Math.min(dt, race.time - ev.t)) : (dt > 0 && ev.age != null ? Math.max(0, Math.min(dt, ev.age)) : 0);
      this.emitShift = null;
      if (e.type === 'blocked') {
        if (!reduced) {
          this.burst(ex, ey + 0.72, ez, 4, [0.88, 0.76, 0.52], { kind: FX_KIND.chip, pool: 0, speed: 2.6, up: 1.8, size: 0.16, life: 0.28, grav: 12, spread: 0.8 });
        } else {
          const pts = [];
          for (let j = 0; j < 4; j++) { const a = (j * Math.PI) / 2 + 0.4; pts.push([ex + Math.sin(a) * 1.15, ey + 0.78, ez + Math.cos(a) * 1.15, 0.88, 0.76, 0.52, 0.20, FX_KIND.chip]); }
          this.staticAccents.push({ ttl: 0.35, pts });
        }
        continue;
      }
      if (e.type === 'sprayed' || e.type === 'hosed') {
        const rx = -Math.cos(eyaw), rz = Math.sin(eyaw), hs = e.side || k._hoseSide || 1;
        if (e.type === 'sprayed') {
          if (!reduced) this.burst(ex, ey + 0.96, ez, 4, [0.76, 0.94, 1], { kind: FX_KIND.drop, pool: 0, speed: 1.8, up: 2.2, size: 0.19, life: 0.26, grav: 12, spread: 0.6 });
          else this.staticAccents.push({ ttl: 0.25, pts: [1, -1].map((s) => [ex + rx * 0.75 * s, ey + 0.96, ez + rz * 0.75 * s, 0.76, 0.94, 1, 0.21, FX_KIND.drop]) });
        } else if (!reduced) {
          const vx = rx * hs * 3.0, vz = rz * hs * 3.0, hx = ex + rx * hs * 0.88, hz = ez + rz * hs * 0.88;
          this.burst(hx, ey + 0.88, hz, 3, [0.92, 0.96, 1], { kind: FX_KIND.chip, pool: 0, speed: 0.8, up: 1.8, size: 0.2, life: 0.26, grav: 12, vx, vz, spread: 0.25 });
          this.burst(hx, ey + 0.92, hz, 3, [0.42, 0.76, 0.98], { kind: FX_KIND.drop, pool: 0, speed: 1, up: 2, size: 0.18, life: 0.26, grav: 12, vx: vx * 0.85, vz: vz * 0.85, spread: 0.25 });
        } else {
          this.staticAccents.push({ ttl: 0.28, pts: [[ex + rx * hs * 0.88, ey + 0.9, ez + rz * hs * 0.88, 0.92, 0.96, 1, 0.22, FX_KIND.chip], [ex + rx * hs * 1.14, ey + 0.94, ez + rz * hs * 1.14, 0.42, 0.76, 0.98, 0.2, FX_KIND.drop]] });
        }
        continue;
      }
      if (e.type === 'use' && e.snap) {
        const rSweep = TOWEL_TUB_R - 1.05, rStatic = TOWEL_TUB_R - 0.6, pts = [];
        for (let j = 0; j < 7; j++) {
          const a = eyaw + ((j - 3) / 3) * 1.45, sa = Math.sin(a), ca = Math.cos(a), col = j % 2 === 0 ? [0.95, 0.94, 0.90] : [0.84, 0.22, 0.22];
          if (!reduced) this.burst(ex + sa * rSweep, ey + 0.92, ez + ca * rSweep, 1, col, { kind: FX_KIND.chip, pool: 0, speed: 0, spread: 0, up: 0.25, size: 0.23, life: 0.22, exactLife: true, grav: 2, vx: sa * 3.0, vz: ca * 3.0 });
          else pts.push([ex + sa * rStatic, ey + 0.92, ez + ca * rStatic, col[0], col[1], col[2], 0.23, FX_KIND.chip]);
        }
        if (e.parryPos) {
          for (const [px, py, pz] of e.parryPos) {
            const offs = [[-0.26, 0.26, 0.12, 0.10, 0.14], [0.26, -0.26, 0.12, 0.10, 0.14], [-0.26, -0.26, 0.98, 0.98, 1.0], [0.26, 0.26, 0.98, 0.98, 1.0]];
            for (const [ox, oz, cr, cg, cb] of offs) {
              if (!reduced) this.burst(px + ox, py + 0.42, pz + oz, 1, [cr, cg, cb], { kind: FX_KIND.chip, pool: 0, speed: 0, spread: 0, up: 0.35, size: 0.25, life: 0.30, exactLife: true, grav: 2, vx: ox * 1.4, vz: oz * 1.4 });
              else pts.push([px + ox, py + 0.42, pz + oz, cr, cg, cb, 0.25, FX_KIND.chip]);
            }
          }
        }
        if (reduced && pts.length) this.staticAccents.push({ ttl: 0.35, pts });
        continue;
      }
      if (reduced) continue;
      if (e.type === 'fumble' || (e.type === 'hit' && !e.blocked && !events.some((x) => x.k === k && x.e.type === 'fumble'))) {
        const sp = spillRimPos({ x: ex, y: ey, z: ez, yaw: eyaw, water: { tf: ev.tf ?? k.water?.tf ?? 0, tr: ev.tr ?? k.water?.tr ?? 0 } });
        this.burst(sp.x, sp.y + 0.06, sp.z, 6, [0.5, 0.82, 0.96], { kind: FX_KIND.drop, pool: 0, speed: 3.6, up: 4.2, size: 0.15, life: 0.45, grav: 16 });
        this.burst(ex, ey + 0.85, ez, 4, [0.3, 0.28, 0.26], { kind: FX_KIND.chip, pool: 0, speed: 3.8, up: 3.2, size: 0.16, life: 0.38, grav: 18 });
      }
      if (e.type === 'boost' && (e.kind === 'hot' || e.kind === 'warm')) { const bf = Math.sin(eyaw), bz = Math.cos(eyaw); this.burst(ex - bf * 0.9, ey + 0.36, ez - bz * 0.9, 14, e.kind === 'hot' ? [1, 0.78, 0.48] : [0.96, 0.98, 1], { kind: FX_KIND.steam, pool: evPool, speed: 2.2, up: 2.0, size: 0.3, life: 0.55, grav: -1.1, grow: 2.2 }); }
      if (e.type === 'pickup') this.burst(ex, ey + 1.6, ez, 10, [0.76, 0.92, 1], { kind: FX_KIND.bubble, pool: evPool, speed: 2, up: 2, size: 0.19, life: 0.5, grav: 0 });
      if (e.type === 'ticket') this.burst(ex, ey + 1.4, ez, 5, [0.95, 0.76, 0.19], { kind: FX_KIND.ticket, pool: evPool, speed: 1.5, up: 2, size: 0.17, life: 0.4, grav: 2 });
      if (e.type === 'bribe') this.burst(ex, ey + 1.6, ez, 12, [0.95, 0.76, 0.19], { kind: FX_KIND.ticket, pool: evPool, speed: 3, up: 4, size: 0.2, life: 0.8, grav: 4 });
      if (e.type === 'land') this.burst(ex, ey + 0.2, ez, 8, [0.46, 0.43, 0.38], { kind: FX_KIND.chip, pool: evPool, speed: 3, up: 1.5, size: 0.2, life: 0.45, grav: 16 });
      if (e.type === 'wall') this.burst(ex, ey + 0.6, ez, 6, [0.38, 0.36, 0.34], { kind: FX_KIND.chip, pool: evPool, speed: 2.5, up: 2, size: 0.16, life: 0.4, grav: 16 });
    }
    this.emitAge = 0; this.emitShift = null;
    for (const kind of Object.keys(this.pool)) this.pool[kind].forEach((m, i) => { if (i >= used[kind]) { m.visible = false; m.culled = false; } });
    this._flushBatches(camera, me);
    if (reduced) {
      let i = MAXP;
      const putR = (px, py, pz, cr, cg, cb, ps, pk) => {
        if (i <= 0) return;
        const idx = --i, o = idx * 3;
        px = fr(px); py = fr(py); pz = fr(pz); cr = fr(cr); cg = fr(cg); cb = fr(cb); ps = fr(ps);
        if (this.pp[o] !== px || this.pp[o + 1] !== py || this.pp[o + 2] !== pz || this.pc[o] !== cr || this.pc[o + 1] !== cg || this.pc[o + 2] !== cb || this.ps[idx] !== ps || this.pKind[idx] !== pk) {
          this.pp[o] = px; this.pp[o + 1] = py; this.pp[o + 2] = pz;
          this.pc[o] = cr; this.pc[o + 1] = cg; this.pc[o + 2] = cb;
          this.ps[idx] = ps; this.pKind[idx] = pk;
          pDirty = true;
        }
      };
      if (this.staticAccents.length) {
        if (dt > 0) this.staticAccents = this.staticAccents.filter((a) => (a.ttl -= dt) > 0);
        for (const a of this.staticAccents) for (const p of a.pts) putR(p[0], p[1], p[2], p[3], p[4], p[5], p[6], p[7]);
      }
      for (const k of race.karts) {
        if (race.phase === 'done' || k.finished || k.out) continue;
        const spray = k.sprayT > 0, thrust = k.boostT > 0 || k.hoseT > 0, driftSteam = k.drift && (k.stage || 0) >= 1, spill = (k.water?.spillFx || 0) > 0.12;
        const hitMark = !!(k._sprayHit || k._hoseHit);
        if (!spray && !thrust && !driftSteam && !spill && !hitMark) continue;
        const x = Math.sin(k.yaw), z = Math.cos(k.yaw), rx = -z, rz = x;
        if (thrust || driftSteam) {
          const hot = k.boostKind === 'hot' || (driftSteam && (k.stage || 0) >= 2);
          const cr = hot ? 1 : 0.96, cg = hot ? 0.78 : 0.97, cb = hot ? 0.45 : 1;
          for (const side of [-0.55, 0.55]) putR(k.x - x * 1.1 + z * side, k.y + 0.42, k.z - z * 1.1 - x * side, cr, cg, cb, hot ? 0.34 : 0.28, FX_KIND.steam);
        }
        if (spill) {
          const sp = spillRimPos(k);
          putR(sp.x, sp.y + 0.08, sp.z, 0.46, 0.78, 0.94, 0.22, FX_KIND.drop);
          putR(sp.x + sp.vx * 0.12, sp.y - 0.14, sp.z + sp.vz * 0.12, 0.46, 0.78, 0.94, 0.18, FX_KIND.drop);
        }
        if (k._sprayHit) {
          putR(k.x + rx * 0.75, k.y + 0.95, k.z + rz * 0.75, 0.74, 0.93, 1, 0.20, FX_KIND.drop);
          putR(k.x - rx * 0.75, k.y + 0.95, k.z - rz * 0.75, 0.74, 0.93, 1, 0.20, FX_KIND.drop);
        }
        if (k._hoseHit) {
          const hs = k._hoseSide || 1;
          putR(k.x + rx * hs * 0.88, k.y + 0.90, k.z + rz * hs * 0.88, 0.92, 0.96, 1, 0.22, FX_KIND.chip);
          putR(k.x + rx * hs * 1.14, k.y + 0.94, k.z + rz * hs * 1.14, 0.42, 0.76, 0.98, 0.20, FX_KIND.drop);
        }
        if (spray) {
          for (let j = 0; j < 6; j++) {
            const d = SPRAY_MIN + 1.0 + j * ((SPRAY_MAX - SPRAY_MIN - 1.5) / 5), w = SPRAY_W0 + d * SPRAY_SLOPE;
            for (const sgn of [-1, 1]) putR(k.x + x * d + rx * w * sgn, k.y + 0.96, k.z + z * d + rz * w * sgn, 0.46, 0.82, 1, 0.20, FX_KIND.drop);
          }
        }
      }
      if (this.reducedMin && this.reducedMin < i) for (let j = this.reducedMin; j < i; j++) if (this.ps[j] !== 0) { this.ps[j] = 0; pDirty = true; }
      this.reducedMin = i < MAXP ? i : 0;
    } else if (this.reducedMin) {
      for (let j = this.reducedMin; j < MAXP; j++) if (this.life[j] <= 0 && this.ps[j] !== 0) { this.ps[j] = 0; pDirty = true; }
      this.reducedMin = 0;
    }
    if (this.pDirty) { pDirty = true; this.pDirty = false; }
    this.points.visible = !!(this.pAlive || this.reducedMin);
    if (pDirty) {
      const geo = this.points.geometry;
      geo.attributes.position.needsUpdate = true; geo.attributes.color.needsUpdate = true; geo.attributes.aSize.needsUpdate = true; geo.attributes.aKind.needsUpdate = true;
      this.stats.pointUploads++;
    }
  }
  setScale(h) { this.points.material.uniforms.uScale.value = h * 1.2; }
  clear() {
    this.life.fill(0); this.ps.fill(0); this.pKind.fill(0); this.pOwner.fill(0);
    this.next = 0; this._cur = [0, URGENT_END, PLAYER_END];
    this.pAlive = false; this.pDirty = true; this.reducedMin = 0; this.emitAcc = 0; this._sprayStep = 0;
    this._dAcc.clear(); this.staticAccents.length = 0;
    this.points.visible = false;
    for (const kind of Object.keys(this.pool)) this.pool[kind].forEach((m) => { m.visible = false; m.culled = false; });
    this._litPrevN = 0; this._slickPrevN = 0;
    this.litMesh.geometry.setDrawRange(0, 0); this.litMesh.visible = false;
    this.slickMesh.geometry.setDrawRange(0, 0); this.slickMesh.count = 0; this.slickMesh.visible = false;
    this.globeMesh.count = 0; this.globeMesh.visible = false;
    for (const k of Object.keys(this.stats)) this.stats[k] = 0;
  }
}
