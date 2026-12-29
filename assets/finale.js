// Spa City Tub Rally: the finish ceremony (S4-01) and the town's ambient motion (S4-02).
// Hand-written classic script (not a generated pack): it loads once at boot, after the game's own code, so the
// first-race download stays inside its budget. main.js hands it the game in window.TR_APP = { App, KartView }.
//  - Ceremony: when the player crosses the line the camera swings round the tub through a confetti burst; the
//    results then open over a podium of the top three tubs (the game's own KartView) with a banner for the place.
//  - Ambient: steam plumes on the bathhouse roofs and along the verge, mist over the fountain, a slow cloud layer,
//    a few birds, and spectators who raise their arms as the player's tub goes by.
// Nothing here touches the simulation. Reduced motion and the Low tier switch the moving parts off.
(function (G) {
  'use strict';
  const A = G.TR_APP, App = A.App, T = G.THREE;
  const S = { world: null, kids: 0, clock: 0, last: 0, emit: [], plume: null, clouds: null, birds: null, crowd: null, cere: null, pod: null, dead: false, scan: 0, near: 0, refresh: 0 };
  const rng = (seed) => { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
  const hashStr = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };
  const ease = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const motionOn = () => !App.reducedMotion && App.tier !== 'low';
  const ROOFS = /fordyce|quapaw|buckstaff|maurice|hale|superior|lamar|ozark|vapors/;

  // ------------------------------------------------------------------ steam
  const NP = 320;
  function makePlume() {
    const g = new T.BufferGeometry();
    const pos = new Float32Array(NP * 3), size = new Float32Array(NP), alpha = new Float32Array(NP);
    g.setAttribute('position', new T.BufferAttribute(pos, 3).setUsage(T.DynamicDrawUsage));
    g.setAttribute('aSize', new T.BufferAttribute(size, 1).setUsage(T.DynamicDrawUsage));
    g.setAttribute('aAlpha', new T.BufferAttribute(alpha, 1).setUsage(T.DynamicDrawUsage));
    const m = new T.ShaderMaterial({
      uniforms: { uScale: { value: 700 }, uCol: { value: new T.Color(1, 1, 1) } },
      vertexShader: `attribute float aSize; attribute float aAlpha; varying float vA; uniform float uScale;
        void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); float d = -mv.z;
          gl_PointSize = min(aSize * uScale / max(1.0, d), uScale * 0.3);
          vA = aAlpha * smoothstep(2.0, 7.0, d) * (1.0 - smoothstep(70.0, 115.0, d)); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform vec3 uCol; varying float vA; void main(){ vec2 c = gl_PointCoord - 0.5; float r = length(c) * 2.0;
        float a = smoothstep(1.0, 0.15, r) * vA; if (a < 0.004) discard; gl_FragColor = vec4(uCol, a); }`,
      transparent: true, depthWrite: false,
    });
    const pts = new T.Points(g, m); pts.frustumCulled = false; pts.name = 'ambient-steam'; pts.renderOrder = 4;
    App.renderer.scene.add(pts);
    return { pts, pos, size, alpha, mat: m, age: new Float32Array(NP).fill(1), life: new Float32Array(NP).fill(1), v: new Float32Array(NP * 3), s0: new Float32Array(NP), grow: new Float32Array(NP), peak: new Float32Array(NP), next: 0, live: 0 };
  }

  function addEmitter(x, y, z, kind, spread) { S.emit.push({ x, y, z, kind, spread: spread || 0.8, acc: Math.random(), on: false }); }

  function findEmitters() {
    S.emit = [];
    const tr = App.track; if (!tr) return;
    const r = rng(hashStr(tr.id));
    // thermal vents along the verge (the long courses only; the arena has its fountain)
    if (tr.length > 400) {
      for (let i = 0; i < 7; i++) {
        const s = ((i + 0.3 + r() * 0.4) / 7) * tr.length, side = i % 2 ? 1 : -1, c = tr.at(s);
        const d = side * ((side > 0 ? c.wr : c.wl) + 2.4 + r() * 1.4), p = tr.point(s, d);
        addEmitter(p.x, tr.heightAt(c, d) + 0.1, p.z, 'vent', 0.35);
      }
    }
    for (const p of (tr.json.props || [])) if (p.type === 'jug') addEmitter(p.x, tr.surface(p.x, p.z, p.s).h + 0.9 * (p.sc || 1), p.z, 'mist', 3 * (p.sc || 1));
  }
  function scanRoofs() {
    const w = S.world; if (!w || w.children.length === S.kids) return;
    S.kids = w.children.length;
    for (const o of w.children) {
      if (!o.name || !o.name.startsWith('landmark:') || o.userData.steamed || !ROOFS.test(o.name)) continue;
      o.userData.steamed = true;
      o.updateMatrixWorld(true);
      const b = new T.Box3().setFromObject(o), sz = b.getSize(new T.Vector3()), c = b.getCenter(new T.Vector3());
      const long = sz.x > sz.z ? 'x' : 'z', n = Math.max(sz.x, sz.z) > 16 ? 2 : 1;
      for (let i = 0; i < n; i++) {
        const q = c.clone(); q[long] += n === 1 ? 0 : (i ? 0.25 : -0.25) * sz[long];
        addEmitter(q.x, b.max.y - 0.3, q.z, 'roof', 1.0);
      }
    }
  }
  function spawn(P, e) {
    const k = P.next; P.next = (P.next + 1) % NP;
    if (P.age[k] < P.life[k]) return; // the slot is still in use: skip this puff
    const roof = e.kind === 'roof', mist = e.kind === 'mist', rr = Math.random;
    P.pos[k * 3] = e.x + (rr() - 0.5) * e.spread; P.pos[k * 3 + 1] = e.y; P.pos[k * 3 + 2] = e.z + (rr() - 0.5) * e.spread;
    P.v[k * 3] = (rr() - 0.5) * 0.25; P.v[k * 3 + 1] = roof ? 1.3 + rr() * 0.9 : mist ? 0.5 + rr() * 0.4 : 0.9 + rr() * 0.7; P.v[k * 3 + 2] = (rr() - 0.5) * 0.25;
    P.age[k] = 0; P.life[k] = roof ? 5 + rr() * 2 : mist ? 3 + rr() * 1.5 : 3.5 + rr() * 1.5;
    P.s0[k] = roof ? 1.9 + rr() * 0.6 : mist ? 1.6 : 0.8 + rr() * 0.3; P.grow[k] = roof ? 1.8 : 2.2; P.peak[k] = roof ? 0.55 : mist ? 0.3 : 0.42;
  }
  function stepSteam(dt) {
    const P = S.plume, cam = App.renderer.camera.position, on = motionOn();
    P.pts.visible = on;
    if (!on) { P.live = 0; for (let k = 0; k < NP; k++) P.age[k] = P.life[k]; return; }
    S.near -= dt;
    if (S.near <= 0) { S.near = 0.5; for (const e of S.emit) e.on = (e.x - cam.x) ** 2 + (e.z - cam.z) ** 2 < 95 * 95; }
    for (const e of S.emit) {
      if (!e.on || dt <= 0) continue;
      e.acc += dt * (e.kind === 'roof' ? 2.2 : e.kind === 'mist' ? 4 : 3);
      while (e.acc >= 1) { e.acc -= 1; spawn(P, e); }
    }
    if (dt <= 0) { P.mat.uniforms.uScale.value = App.renderer.size.h * 0.9; return; }
    const wx = 0.7 + 0.4 * Math.sin(S.clock * 0.05), wz = 0.3 * Math.cos(S.clock * 0.043);
    let live = 0;
    for (let k = 0; k < NP; k++) {
      if (P.age[k] >= P.life[k]) { P.size[k] = 0; P.alpha[k] = 0; continue; }
      P.age[k] += dt; live++;
      const u = Math.min(1, P.age[k] / P.life[k]);
      P.pos[k * 3] += (P.v[k * 3] + wx * u) * dt; P.pos[k * 3 + 1] += P.v[k * 3 + 1] * (1 - 0.5 * u) * dt; P.pos[k * 3 + 2] += (P.v[k * 3 + 2] + wz * u) * dt;
      P.size[k] = P.s0[k] * (1 + P.grow[k] * u);
      P.alpha[k] = P.peak[k] * ease(0, 0.15, u) * (1 - ease(0.5, 1, u));
    }
    P.live = live;
    const g = P.pts.geometry; g.attributes.position.needsUpdate = true; g.attributes.aSize.needsUpdate = true; g.attributes.aAlpha.needsUpdate = true;
    P.mat.uniforms.uScale.value = App.renderer.size.h * 0.9;
  }

  // ------------------------------------------------------------------ clouds
  function cloudTexture() {
    const c = document.createElement('canvas'); c.width = 256; c.height = 112;
    const x = c.getContext('2d'), r = rng(5);
    for (let i = 0; i < 16; i++) {
      const px = 40 + r() * 176, py = 70 - Math.sin((px - 40) / 176 * Math.PI) * 18 + (r() - 0.5) * 12, rad = 18 + r() * 26;
      const gr = x.createRadialGradient(px, py, 0, px, py, rad);
      gr.addColorStop(0, 'rgba(255,255,255,0.8)'); gr.addColorStop(0.6, 'rgba(255,255,255,0.36)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      x.fillStyle = gr; x.fillRect(px - rad, py - rad, rad * 2, rad * 2);
    }
    const t = new T.CanvasTexture(c); t.colorSpace = T.NoColorSpace; return t;
  }
  function buildClouds() {
    if (S.clouds) { App.renderer.scene.remove(S.clouds.group); S.clouds.mesh.geometry.dispose(); S.clouds.mat.dispose(); }
    const env = (App.track && App.track.json.env) || {}, warm = env.time === 'dusk' || env.time === 'sunset';
    const far = App.renderer.camera.far, R = far * 0.55, N = 8, r = rng(hashStr((App.track ? App.track.id : 'x')) ^ 77);
    const pos = [], uv = [];
    for (let i = 0; i < N; i++) {
      const az = (i / N) * Math.PI * 2 + (r() - 0.5) * 0.4, el = (9 + r() * 17) * Math.PI / 180, w = R * (0.5 + r() * 0.35), h = w * 0.44;
      const dir = new T.Vector3(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)), z = dir.clone().negate();
      const xa = new T.Vector3(0, 1, 0).cross(z).normalize(), ya = z.clone().cross(xa), c = dir.clone().multiplyScalar(R), flip = r() < 0.5;
      const q = [[-1, -1, 0, 0], [1, -1, 1, 0], [1, 1, 1, 1], [-1, 1, 0, 1]];
      for (const k of [0, 1, 2, 0, 2, 3]) {
        const v = c.clone().addScaledVector(xa, q[k][0] * w / 2).addScaledVector(ya, q[k][1] * h / 2);
        pos.push(v.x, v.y, v.z); uv.push(flip ? 1 - q[k][2] : q[k][2], q[k][3]);
      }
    }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
    const mat = new T.MeshBasicMaterial({ map: S.cloudTex || (S.cloudTex = cloudTexture()), transparent: true, depthWrite: false, fog: false, side: T.DoubleSide, color: warm ? 0xFFD8C0 : 0xFFFFFF, opacity: warm ? 0.8 : 0.9 });
    const mesh = new T.Mesh(g, mat); mesh.frustumCulled = false; mesh.renderOrder = -5;
    const group = new T.Group(); group.name = 'ambient-clouds'; group.add(mesh);
    App.renderer.scene.add(group);
    S.clouds = { group, mesh, mat, far, spin: S.clouds ? S.clouds.spin : 0 };
  }

  // ------------------------------------------------------------------ birds
  const NB = 4, FLOCKS = 3;
  function buildBirds() {
    if (S.birds) { App.renderer.scene.remove(S.birds.mesh); S.birds.mesh.geometry.dispose(); S.birds.mesh.material.dispose(); }
    const tr = App.track, r = rng(hashStr(tr ? tr.id : 'x') ^ 991), flocks = [];
    for (let f = 0; f < FLOCKS; f++) {
      const s = ((f + 0.2 + r() * 0.5) / FLOCKS) * tr.length, c = tr.at(s), side = r() < 0.5 ? -1 : 1, p = tr.point(s, side * (22 + r() * 16));
      flocks.push({ x: p.x, y: tr.heightAt(c, 0) + 34 + r() * 10, z: p.z, rad: 18 + r() * 14, w: (0.22 + r() * 0.12) * (f % 2 ? 1 : -1), ph: r() * 6.28 });
    }
    const g = new T.BufferGeometry(), pos = new Float32Array(FLOCKS * NB * 2 * 9);
    g.setAttribute('position', new T.BufferAttribute(pos, 3).setUsage(T.DynamicDrawUsage));
    const env = tr.json.env || {}, dusk = env.time === 'dusk' || env.time === 'sunset';
    const mesh = new T.Mesh(g, new T.MeshBasicMaterial({ color: dusk ? 0x1c1a24 : 0x2c3340, side: T.DoubleSide, fog: false }));
    mesh.frustumCulled = false; mesh.name = 'ambient-birds';
    App.renderer.scene.add(mesh);
    S.birds = { mesh, pos, flocks };
  }
  function stepBirds() {
    const B = S.birds, cam = App.renderer.camera.position, on = motionOn();
    B.mesh.visible = on; if (!on) return;
    const p = B.pos, t = S.clock; let o = 0;
    B.flocks.forEach((f) => {
      const near = (f.x - cam.x) ** 2 + (f.z - cam.z) ** 2 < 190 * 190;
      for (let i = 0; i < NB; i++) {
        const th = f.ph + t * f.w + i * 1.3, rr = f.rad * (0.8 + 0.25 * Math.sin(i * 2.1)), sgn = f.w > 0 ? 1 : -1;
        const cx = f.x + Math.cos(th) * rr, cz = f.z + Math.sin(th) * rr, cy = f.y + Math.sin(t * 0.6 + i * 1.7) * 1.6 + i * 0.7;
        const hx = -Math.sin(th) * sgn, hz = Math.cos(th) * sgn, lx = -hz, lz = hx; // heading and its left
        const flap = Math.sin(t * 8 + i * 2.3 + f.ph) * (Math.sin(t * 0.7 + i) > -0.2 ? 0.6 : 0.05); // now and then a glide
        const v = near ? [
          [cx + hx * 0.5, cy, cz + hz * 0.5], [cx - hx * 0.4, cy, cz - hz * 0.4], [cx + lx * 1.6 - hx * 0.2, cy + flap, cz + lz * 1.6 - hz * 0.2],
          [cx + hx * 0.5, cy, cz + hz * 0.5], [cx - hx * 0.4, cy, cz - hz * 0.4], [cx - lx * 1.6 - hx * 0.2, cy + flap, cz - lz * 1.6 - hz * 0.2],
        ] : null;
        for (let k = 0; k < 6; k++) { const q = v ? v[k] : [0, -999, 0]; p[o++] = q[0]; p[o++] = q[1]; p[o++] = q[2]; }
      }
    });
    B.mesh.geometry.attributes.position.needsUpdate = true;
  }

  // ------------------------------------------------------------------ the crowd
  function bindCrowd() {
    S.crowd = null;
    const w = S.world; if (!w) return;
    const m = w.children.find((o) => o.isInstancedMesh && o.name === 'crowd');
    if (!m) return;
    const a = m.instanceMatrix.array, n = m.count, pos = new Float32Array(n * 2), boost = new Float32Array(n);
    for (let i = 0; i < n; i++) { pos[i * 2] = a[i * 16 + 12]; pos[i * 2 + 1] = a[i * 16 + 14]; }
    const attr = new T.InstancedBufferAttribute(boost, 1).setUsage(T.DynamicDrawUsage);
    m.geometry.setAttribute('iBoost', attr);
    S.crowd = { mesh: m, n, pos, boost, attr, up: 0 };
  }
  // fans within `reach` of the player's tub raise their arms (all of them, when `all`), and lower them again once it is gone
  function stepCrowd(dt, reach, all) {
    const C = S.crowd; if (!C) return;
    const me = App.race && App.race.player >= 0 ? App.race.karts[App.race.player] : null;
    const on = motionOn() && me && App.scene === 'race';
    let ch = false, up = 0;
    for (let i = 0; i < C.n; i++) {
      const dx = C.pos[i * 2] - (me ? me.x : 0), dz = C.pos[i * 2 + 1] - (me ? me.z : 0);
      const tgt = on ? (all ? (dx * dx + dz * dz < reach * reach * 4 ? 1 : 0) : Math.max(0, 1 - Math.sqrt(dx * dx + dz * dz) / reach)) : 0;
      const cur = C.boost[i], nv = App.reducedMotion ? 0 : cur + (tgt - cur) * Math.min(1, dt * (tgt > cur ? 5 : 1.2));
      if (Math.abs(nv - cur) > 0.002) { C.boost[i] = nv; ch = true; }
      if (nv > 0.3) up++;
    }
    C.up = up;
    if (ch) C.attr.needsUpdate = true;
  }

  // ------------------------------------------------------------------ the finish ceremony
  const CONFETTI = [[1, 0.84, 0.28], [0.95, 0.35, 0.3], [0.35, 0.7, 1], [1, 1, 1], [1, 0.55, 0.8], [0.45, 0.9, 0.5]];
  const CERE = 3.4; // seconds of camera orbit
  function confetti(x, y, z, n, spread, up) {
    const r = Math.random, f = App.tier === 'low' ? 0.4 : 1, m = Math.max(1, Math.round(n * f));
    if (S.cere) S.cere.beads += m;
    for (let i = 0; i < m; i++) App.fx.burst(x, y, z, 1, CONFETTI[(r() * CONFETTI.length) | 0], { speed: 3.2, up: up || 4.5, size: 0.12, life: 1.9, grav: 4.2, spread: spread || 2.2 });
  }
  const held = () => !!(App.glLost || document.hidden || App.hostHold);
  function stepCeremony(dt, frozen) {
    const r = App.race, me = r && r.player >= 0 ? r.karts[r.player] : null;
    if (S.cere && (S.cere.race !== r || App.scene !== 'race')) S.cere = null;
    const hr = r && r.results && r.results.find((x) => x.human);
    const bad = !!(me && me.out) || !!(hr && (hr.estimated || hr.out || hr.dq || hr.eligible === false));
    if (!S.cere && !held() && !S.pod && me && !bad && (r.battle ? r.phase === 'done' && me.place === 1 : me.finished) && App.scene === 'race' && r.mode !== 'row') {
      const place = r.finishOrder.indexOf(me.id) + 1 || me.place, cam = App.renderer.camera.position;
      const start = Math.atan2(cam.x - me.x, cam.z - me.z);
      S.cere = { race: r, t: 0, place, start, rad0: Math.min(9, Math.hypot(cam.x - me.x, cam.z - me.z)), acc: 0, beads: 0 };
      if (motionOn()) confetti(me.x, me.y + 2.6, me.z, place <= 3 ? 28 : 8, 1.6);
      else if (!App.reducedMotion) confetti(me.x, me.y + 2.6, me.z, 6, 1.4);
      else {
        // A steady finish accent instead of a shower. No upward impulse or gravity.
        S.cere.beads = 4;
        App.fx.burst(me.x, me.y + 2.6, me.z, 4, CONFETTI[0], { speed: 0, up: 0, grav: 0, size: 0.12, life: 1, spread: 1.2 });
      }
    }
    const C = S.cere; if (!C || !me || S.pod) return;
    C.t += dt;
    if (C.t < 2.4 && C.place <= 3 && motionOn() && !frozen) { C.acc += dt; while (C.acc > 0.12) { C.acc -= 0.12; confetti(me.x, me.y + 3.2, me.z, 6, 3.4, 2.5); } }
    if (App.camOverride || App.reducedMotion || C.t > CERE) return;
    const cam = App.renderer.camera, w = ease(0, 0.5, C.t) * (1 - ease(CERE - 0.9, CERE, C.t));
    const chaseP = cam.position.clone(), chaseQ = cam.quaternion.clone();
    const a = C.start + C.t * 0.85, rad = C.rad0 + (7.5 - C.rad0) * ease(0, 0.8, C.t);
    const px = me.x + Math.sin(a) * rad, pz = me.z + Math.cos(a) * rad;
    let py = me.y + 2.5 + 0.7 * Math.sin(C.t * 1.1);
    const g = App.track.surface(px, pz, me.s).h; if (py < g + 1.4) py = g + 1.4;
    cam.position.set(px, py, pz); cam.lookAt(me.x, me.y + 1.2, me.z);
    const orbitP = cam.position.clone(), orbitQ = cam.quaternion.clone();
    cam.position.lerpVectors(chaseP, orbitP, w); cam.quaternion.copy(chaseQ).slerp(orbitQ, w);
  }

  // ------------------------------------------------------------------ the podium
  const STEP=[[1.5,0xF2CD37,0xDAAC25],[1,0xDAE1E6,0xB0B9C0],[0.62,0xD09168,0xA56D46]],{min,max,sin,cos,abs,tan,atan2,PI}=Math;
  const DK={id:0,vf:0,yawRate:0,drift:0,steer:0,boostT:0,air:false,state:'run',items:{towel:true,mat:true,soap:true,loofah:true},runPhase:0,water:{gal:38,cap:38,tf:0,tr:0}};
  const rgb=(h)=>[(h>>16&255)/255,(h>>8&255)/255,(h&255)/255],setMir=(on)=>(A.setMirror?A.setMirror(on):(App.mirror=!!on));
  function rankTex(n){
    let c=A.pixelText?.(String(n),{scale:8,fill:['#FFFFFF','#FFF2A6'],outline:'#1E1B18'});
    if(!c){c=document.createElement('canvas');c.width=48;c.height=64;const x=c.getContext('2d');x.clearRect?.(0,0,48,64);x.fillStyle='#FFF2A6';x.fillRect(16,8,16,48);}
    const t=new T.CanvasTexture(c);t.colorSpace=T.NoColorSpace;
    if(T.NearestFilter!=null){t.magFilter=t.minFilter=T.NearestFilter;t.generateMipmaps=false;}
    return{t,asp:(c.width||48)/(c.height||64)};
  }
  function pickFree(W,H,b){
    if(!b)return null;
    const cl=(v,m)=>min(m,max(0,v)),r=cl(b.right,W),l=cl(b.left,W),tp=cl(b.top,H),bt=cl(b.bottom,H);
    const cs=[[r,0,W-r,H,'right'],[0,0,W,tp,'top'],[0,0,l,H,'left'],[0,bt,W,H-bt,'bottom']],ok=(q)=>q[2]>=180&&q[3]>=120,pf=cs[W>H?0:1];
    const g=ok(pf)?pf:cs.reduce((a,q)=>(ok(q)&&(!a||q[2]*q[3]>a[2]*a[3])?q:a),null);
    return g&&{x:g[0],y:g[1],w:g[2],h:g[3],side:g[4]};
  }
  function readRect(P,pr){
    const ds=document.body.dataset;
    if(P.sup){if(!pr&&innerWidth===P.sw&&innerHeight===P.sh)return;ds.podium='1';}
    const el=document.querySelector('.panel.results');
    P.el=el;P.vw=innerWidth;P.vh=innerHeight;P.reads++;P.free=pickFree(P.vw,P.vh,el?.getBoundingClientRect()||null);
    if(P.free){P.sup=false;P.group.visible=true;ds.podium='1';setMir(false);}
    else{P.sup=true;P.sw=P.vw;P.sh=P.vh;P.group.visible=false;delete ds.podium;if(P.framed){App.renderer.camera.clearViewOffset();P.framed=false;}}
  }
  function framePodium(P){
    if(App.camOverride||!P.free||P.sup)return;
    const cam=App.renderer.camera,W=P.vw,H=P.vh,f=P.free,fpx=H/2/tan(App.renderer.baseFov*PI/360),sw=App.reducedMotion?0:sin(P.t*0.35)*0.32;
    const hW=(3*P.W+0.5)*0.5*cos(sw)+P.D*0.5*abs(sin(sw))+0.65,rad=max(11,P.D*0.5+2*hW*fpx/max(1,f.w*0.88),P.D*0.5+2*P.hH*fpx/max(1,f.h*0.84));
    const sf=sin(P.fwd),cf=cos(P.fwd),ca=cos(sw)*rad,cb=sin(sw)*rad,cx=P.ctr.x+sf*ca-cf*cb,cz=P.ctr.z+cf*ca+sf*cb;
    cam.position.set(cx,max(P.bY+(f.side==='right'||f.side==='left'?3.5:4.5),App.track.surface(cx,cz,P.c.s).h+1.5),cz);
    cam.lookAt(P.ctr.x,P.tY,P.ctr.z);cam.fov=App.renderer.baseFov;cam.setViewOffset(W,H,W/2-(f.x+f.w/2),H/2-(f.y+f.h/2),W,H);P.framed=true;
  }
  const refitPodium=(pr)=>{const P=S.pod;if(!P)return;readRect(P,pr!==false);if(!held()&&!P.sup)framePodium(P);};
  function buildPodium(data){
    const r=App.race,tr=App.track,rs=data.results;
    if(!r||!tr||r.phase!=='done'||data.mode==='timetrial'||data.mode==='row'||!rs||rs.length<3||rs.slice(0,3).some((x)=>x.out||x.dq)||rs.some((x)=>x.human&&(x.estimated||x.out||x.dq||x.eligible===false)))return;
    const top=rs.slice(0,3),s0=min(tr.length-40,16),c=tr.at(s0),W=max(3,min(3.8,(c.wl+c.wr)/3.3)),D=3.6;
    const group=new T.Group(),fwd=atan2(c.tx,c.tz),sf=sin(fwd),cf=cos(fwd),ctr=tr.point(s0,0),gy=tr.heightAt(c,0);group.name='podium';
    const rY=(x,z,fb)=>{const q=tr.surface?.(x,z,s0);return q&&Number.isFinite(q.h)?q.h:fb;};
    const info=[[0,0],[1,-1],[2,1]].map(([pl,u])=>{
      const d=u*(W+0.25),p=tr.point(s0,d),b=tr.heightAt(c,d),st=STEP[pl];
      const hs=[[-W/2,-D/2],[W/2,-D/2],[W/2,D/2],[-W/2,D/2],[0,D/2]].map(([lx,lz])=>rY(p.x+lx*cf+lz*sf,p.z-lx*sf+lz*cf,b));
      return{pl,p,st,minH:min(b,gy,...hs),maxH:max(b,...hs),fB:max(hs[2],hs[3],hs[4])};
    });
    const bY=max(gy,...info.map((s)=>s.maxH-s.st[0]+0.5)),views=[],mats=[],geos=[],tex=[],slots=[],dusk=/dusk|sunset/.test(tr.json?.env?.time||'');
    for(const s of info){s.topY=bY+s.st[0];s.botY=min(s.minH,gy)-0.5;}
    if(A.Geo&&A.worldMat){
      const bg=new A.Geo();
      for(const s of info){
        const i0=bg.p.length;bg.rbox([-W/2,s.botY,-D/2],[W/2,s.topY,D/2],rgb(s.st[2]),0.045,1,{top:rgb(s.st[1]),noBottom:true});
        for(let i=i0;i<bg.p.length;i+=3){const lx=bg.p[i],lz=bg.p[i+2],nx=bg.n[i],nz=bg.n[i+2];bg.p[i]=s.p.x+lx*cf+lz*sf;bg.p[i+2]=s.p.z-lx*sf+lz*cf;bg.n[i]=nx*cf+nz*sf;bg.n[i+2]=-nx*sf+nz*cf;}
      }
      const g=bg.build(T),m=A.worldMat({gloss:0.56}),bm=new T.Mesh(g,m);geos.push(g);mats.push(m);bm.name='podium-blocks';bm.frustumCulled=false;group.add(bm);
    }else{
      const bm=new T.MeshBasicMaterial({vertexColors:true,fog:false});mats.push(bm);
      for(const s of info){const g=new T.BoxGeometry(W,s.topY-s.botY,D);geos.push(g);const m=new T.Mesh(g,bm);m.position.set(s.p.x,(s.topY+s.botY)/2,s.p.z);m.rotation.y=fwd;group.add(m);}
    }
    for(const s of info){
      const {x,z}=s.p,{topY,botY,fB,pl}=s,rk=pl+1,{t:nt,asp}=rankTex(rk),eH=max(0.24,topY-fB),pd=max(0.04,eH*0.08),aH=max(0.16,eH-2*pd);
      let rH=min(0.86,aH),rW=rH*asp;if(rW>W*0.45){rW=W*0.45;rH=rW/asp;}
      const rY0=fB+pd+aH*0.5,ng=new T.PlaneGeometry(rW,rH);tex.push(nt);geos.push(ng);
      if(A.worldMat&&ng.attributes?.position)ng.setAttribute('color',new T.Float32BufferAttribute(new Float32Array(ng.attributes.position.count*3).fill(1),3));
      const nm=A.worldMat?A.worldMat({map:nt,alphaTest:0.5,bright:1.35,gloss:0.25,bevel:false}):new T.MeshBasicMaterial({map:nt,transparent:true,fog:false});
      nm.polygonOffset=true;nm.polygonOffsetFactor=-1;mats.push(nm);
      const t=top[pl],meta={place:rk,team:t.team,topY,bottomY:botY,faceBottom:fB,rankBottom:rY0-rH/2,rankTop:rY0+rH/2};
      const np=new T.Mesh(ng,nm);np.name='podium-rank-'+rk;np.userData=meta;np.position.set(x+sf*(D/2+0.015),rY0,z+cf*(D/2+0.015));np.rotation.y=fwd;group.add(np);
      const anc=new T.Group();anc.name='podium-slot-'+rk;anc.position.set(x,topY,z);group.add(anc);
      const view=new A.KartView(T,t.team,{hero:true});if(dusk&&view.mat?.uniforms?.uFill){view.mat.uniforms.uFill.value=0.32;view.mat.uniforms.uRim.value=0.6;}
      group.add(view.mesh);group.add(view.shadow);views.push({view,x,z,y:topY,place:pl,team:t.team,k:DK});slots.push(meta);
    }
    const lo=min(bY,...info.map((s)=>s.fB)),hi=bY+STEP[0][0]+2.2,wasMir=!!(App.mirror||App.raceOpts?.mirror);
    setMir(false);App.renderer.scene.add(group);document.body.dataset.podium='1';
    const P={race:r,group,views,mats,geos,tex,slots,t:0,ctr,bY,tY:(lo+hi)*0.5,hH:(hi-lo)*0.5+0.25,fwd,c,W,D,acc:0,places:top.map((x)=>x.place),wasMir,sup:false,sw:0,sh:0,el:null,free:null,vw:0,vh:0,reads:0,framed:false,ro:null,onR:()=>{if(S.pod===P)refitPodium(false);}};
    S.pod=P;readRect(P,true);
    if(P.el&&typeof ResizeObserver==='function'){P.ro=new ResizeObserver(P.onR);P.ro.observe(P.el);}
    addEventListener('resize',P.onR);addEventListener('orientationchange',P.onR);document.fonts?.ready?.then(()=>{if(S.pod===P)P.onR();});
    for(const v of views)v.view.shadow.visible=true;App.fx?.clearRace();
    if(!App.reducedMotion&&!P.sup)confetti(views[0].x,views[0].y+3.4,views[0].z,30,3.6,3);
  }
  function endPodium(){
    const P=S.pod;if(!P)return;S.pod=null;P.ro?.disconnect();removeEventListener('resize',P.onR);removeEventListener('orientationchange',P.onR);
    if(P.framed)App.renderer.camera.clearViewOffset();App.renderer.scene.remove(P.group);
    for(const v of P.views)v.view.geo.dispose();P.geos.forEach((g)=>g.dispose());P.mats.forEach((m)=>m.dispose());P.tex.forEach((t)=>t.dispose());
    for(const v of App.views){v.mesh.visible=true;v.shadow.visible=true;}App.footBlobs?.set(App.views);delete document.body.dataset.podium;
  }
  function endCeremony(fx){const had=S.cere||S.pod;S.cere=null;endPodium();if(fx&&had)App.fx?.clearRace();}
  function stepPodium(dt,frozen){
    const P=S.pod;if(!P)return;
    if(App.scene!=='race'||App.race!==P.race||App.screens.cur!=='results'){endPodium();return;}
    if(!held()&&(P.vw!==innerWidth||P.vh!==innerHeight||!P.el||!P.el.isConnected))readRect(P,false);
    if(P.sup){P.group.visible=false;App.footBlobs?.set([]);return;}
    if(!frozen)P.t+=dt;const red=App.reducedMotion;
    for(const v of App.views){v.mesh.visible=false;v.shadow.visible=false;}
    for(const g of [App.ghostView,App.parView])if(g)g.mesh.visible=false;
    for(const v of P.views){
      const hop=red?0:v.place===0?abs(sin(P.t*4.2))*0.14:sin(P.t*2.4+v.place)*0.03+0.03;
      v.view.update(v.k,{x:v.x,y:v.y+hop,z:v.z,yaw:P.fwd+(red?0:sin(P.t*0.6+v.place)*0.12),groundY:v.y,gn:[0,1,0]},frozen?0:dt,App.motionTime,red);
    }
    App.footBlobs.set(P.views.map((v)=>v.view));
    if(!frozen&&!red&&P.t<3.5&&motionOn()){P.acc+=dt;while(P.acc>0.2){P.acc-=0.2;confetti(P.views[0].x,P.views[0].y+3.4,P.views[0].z,4,3.6,2.5);}}
    if(!held())framePodium(P);
  }

  // ------------------------------------------------------------------ results banner
  const BANNERS = ['WINNER!', 'PODIUM FINISH', 'GOOD EFFORT'], PHRASE = ['You won', 'You finished on the podium', 'You finished, good effort'];
  function placeOf(data) { const h = (data.results || []).find((x) => x.human); return h && !h.estimated && !h.out && !h.dq && h.eligible !== false ? h.place : 0; }
  function bannerIndex(data) { const p = placeOf(data); return !p || data.mode === 'timetrial' ? -1 : p === 1 ? 0 : p <= 3 ? 1 : 2; }

  // ------------------------------------------------------------------ the frame hook
  function tick() {
    if (S.dead) return;
    const now = App.time;
    const frozen = !!(held() || App.visualHold || App.paused || App.resumeT > 0 || (App.testPaused && App.clock == null));
    const dt = frozen ? 0 : Math.min(0.25, Math.max(0, now - S.last)); S.last = now;
    if (!App.reducedMotion) S.clock += dt;
    if (App.world !== S.world) {
      S.world = App.world; S.kids = 0; S.near = 0;
      findEmitters(); bindCrowd(); buildBirds(); buildClouds();
    }
    if (!S.world) return;
    if (S.clouds.far !== App.renderer.camera.far) buildClouds();
    scanRoofs();
    stepSteam(dt); stepBirds();
    const cl = S.clouds, cam = App.renderer.camera.position;
    cl.group.position.copy(cam); if (motionOn()) cl.spin += dt * 0.012; cl.group.rotation.y = cl.spin;
    const C = S.cere && S.cere.race === App.race ? S.cere : null, big = (S.pod && !S.pod.sup) || (C && C.place <= 3);
    stepCrowd(dt, big ? 70 : C ? 28 : 22, !!big);
    stepCeremony(dt, frozen);
    stepPodium(dt, frozen);
  }

  function install() {
    S.plume = makePlume();
    const R = App.renderer, orig = R.render.bind(R);
    R.render = function (t) {
      try { tick(); } catch (e) { S.dead = true; console.warn('finale off: ' + e.message); }
      return orig(t);
    };
    const sc = App.screens, show = sc.show.bind(sc), hide = sc.hide.bind(sc);
    sc.show = function (name, data) {
      if (name !== 'results') endCeremony(true);
      const ix = name === 'results' ? bannerIndex(data || {}) : -1;
      if (name === 'results') sc.app.banner = ix >= 0 ? BANNERS[ix] : null;
      const out = show(name, data);
      if (name === 'results') {
        const dlg = sc.root.querySelector('[role="dialog"]');
        if (dlg && ix >= 0) dlg.setAttribute('aria-label', 'Race results. ' + PHRASE[ix] + '.');
        if (!S.dead) { try { endPodium(); buildPodium(data || {}); } catch (e) { S.dead = true; console.warn('finale off: ' + e.message); } }
      }
      return out;
    };
    sc.hide = function () {
      if (sc.cur === 'results' || S.pod || S.cere) endCeremony(true);
      return hide();
    };
  }

  G.TR_FINALE = {
    endPodium,
    endCeremony,
    refitPodium,
    state() {
      return {
        dead: S.dead, emitters: S.emit.map((e) => e.kind), live: S.plume ? S.plume.live : 0, steamOn: !!(S.plume && S.plume.pts.visible),
        cloudsOn: !!S.clouds, cloudSpin: S.clouds ? S.clouds.spin : 0, birdsOn: !!(S.birds && S.birds.mesh.visible),
        crowd: S.crowd ? { n: S.crowd.n, up: S.crowd.up } : null,
        ceremony: S.cere ? { t: S.cere.t, place: S.cere.place, beads: S.cere.beads } : null,
        podium: S.pod ? { places: S.pod.places, teams: S.pod.views.map((v) => v.team), t: S.pod.t, rectReads: S.pod.reads, shown: !S.pod.sup, suppressed: !!S.pod.sup, wasMirror: !!S.pod.wasMir, rankStyle: 'pixel', freeRect: S.pod.free ? { ...S.pod.free } : null, slots: S.pod.slots } : null,
      };
    },
    banners: BANNERS,
  };
  install();
})(window);
