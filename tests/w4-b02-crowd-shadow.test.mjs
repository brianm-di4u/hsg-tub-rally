// W4-B02 (W3-P-N05 / cheer_shadow_pose): Verify High-tier cheering crowd shadows match visible raised/lowered
// hands in real WebGL light-space depth captures on sunlit Bathhouse Row and dusk Park Avenue, hold identically
// through Pause and Resume 3-2-1, stop ornamental waving in Reduced Motion, dispose cleanly on course switch,
// and preserve Medium/Low caster exclusions and draw/triangle budgets.
import fs from 'node:fs';
import path from 'node:path';

const OUT_DIR = process.env.W4_B02_SHOTS || '';

function savePng(name, buf) {
  if (!OUT_DIR) return;
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, `${name}.png`), buf);
}

function installDisposeTracker() {
  window.__w4b02Res = { disposed: new WeakMap(), doubleDisposes: 0, sharedDisposes: 0, crowdDepthDisposes: 0 };
  let threeVal;
  const wrap = (proto) => {
    if (!proto || proto.__w4b02Wrapped) return;
    const orig = proto.dispose;
    proto.dispose = function (...args) {
      const tr = window.__w4b02Res;
      const n = (tr.disposed.get(this) || 0) + 1;
      tr.disposed.set(this, n);
      const owner = this.userData?.owner || null;
      if (n > 1) tr.doubleDisposes++;
      if (owner === 'template' || owner === 'cache') tr.sharedDisposes++;
      if (typeof this.vertexShader === 'string' && this.vertexShader.includes('iBoost') && this.fragmentShader?.includes('gl_FragColor = packDepth')) {
        tr.crowdDepthDisposes++;
      }
      return orig.apply(this, args);
    };
    proto.__w4b02Wrapped = true;
  };
  Object.defineProperty(window, 'THREE', {
    configurable: true,
    get() { return threeVal; },
    set(v) {
      threeVal = v;
      if (v) {
        const mp = v.Material?.prototype || (v.ShaderMaterial?.prototype ? Object.getPrototypeOf(v.ShaderMaterial.prototype) : null);
        wrap(mp);
        if (!mp || mp.dispose !== v.ShaderMaterial?.prototype?.dispose) wrap(v.ShaderMaterial?.prototype);
      }
    },
  });
}

async function openFresh(t, { viewport, quality, reducedMotion = false, trackDispose = false }) {
  const isMob = viewport.width < 600;
  const ctx = await t.page.context().browser().newContext({
    viewport,
    deviceScaleFactor: 1,
    hasTouch: isMob,
    isMobile: isMob,
  });
  const page = await ctx.newPage();
  if (trackDispose) await page.addInitScript(installDisposeTracker);
  await page.addInitScript(({ q, rm }) => {
    window.__TEST__ = true;
    localStorage.setItem('hsg-tub-rally-v1', JSON.stringify({
      v: 1,
      settings: { quality: q, reducedMotion: rm, sound: false, music: false, seenIntro: true },
    }));
  }, { q: quality, rm: reducedMotion });
  await page.goto(t.page.url(), { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__game && window.__game.isIdle() && window.__game.getState().scene === 'title', null, { timeout: 25000 });
  return { ctx, page };
}

async function startCourse(page, track, opts = {}) {
  await page.evaluate(({ track, opts }) => window.__game.newGame({
    track, team: 'engine-six', classId: 'soak', laps: 1, seed: 42, count: 2, paused: true, ...opts,
  }), { track, opts });
  await page.waitForFunction(() => window.__game.isIdle() && window.__game.getState().scene === 'race', null, { timeout: 25000 });
  await page.evaluate(() => { window.__game.act('skipCountdown'); });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
}

// Find an unoccluded, sunlit cheering spectator (iPhase > 0.5) on the current course,
// along with a companion proximity-boost spectator (iPhase <= 0.5) on the same or nearby board.
async function pickSunlitSpectator(page) {
  return page.evaluate(async () => {
    const { App } = window.TR_APP, T = window.THREE;
    const crowd = App.world?.getObjectByName('crowd');
    if (!crowd) return null;
    const tr = App.track;
    const a = crowd.instanceMatrix.array;
    const ph = crowd.geometry.attributes.iPhase.array;
    const sh = App.shadow;
    const gl = App.renderer.gl;
    const sz = sh.size;

    const unpack = (buf, o) => (buf[o] + buf[o + 1] / 255 + buf[o + 2] / 65025 + buf[o + 3] / 16581375) / 255;

    // Collect non-zero cheering fans (iPhase > 0.55) paired with a nearby boost fan (iPhase <= 0.49)
    const cands = [];
    for (let i = 0; i < crowd.count; i++) {
      const m0 = a[i * 16], m5 = a[i * 16 + 5], m10 = a[i * 16 + 10];
      if (Math.abs(m0) + Math.abs(m5) + Math.abs(m10) < 0.1) continue;
      if (ph[i] <= 0.55) continue;
      const fx = a[i * 16 + 12], fy = a[i * 16 + 13], fz = a[i * 16 + 14];
      const loc = tr.locate(fx, fz);
      // Find a nearby iPhase <= 0.49 fan on the same board
      let boostIdx = -1, bestD = 9;
      for (let j = 0; j < crowd.count; j++) {
        if (ph[j] > 0.49) continue;
        if (Math.abs(a[j * 16]) + Math.abs(a[j * 16 + 5]) < 0.1) continue;
        const d = Math.hypot(a[j * 16 + 12] - fx, a[j * 16 + 14] - fz);
        if (d < bestD) { bestD = d; boostIdx = j; }
      }
      if (boostIdx >= 0) cands.push({ idx: i, boostIdx, x: fx, y: fy, z: fz, s: loc.s, d: loc.d, phase: ph[i], boostPhase: ph[boostIdx] });
    }

    // Check candidate fans in sunlight by centering the shadow map near each and checking head depth vs shadow map
    const pxBuf = new Uint8Array(4 * 9);
    const v = new T.Vector3();
    for (let c = 0; c < cands.length; c += Math.max(1, Math.floor(cands.length / 24))) {
      const f = cands[c];
      window.__game.act('teleport', f.s, 0);
      window.__game.act('camSnap');
      // Hide karts temporarily out of the way by putting player 12 m ahead of fan so fan's shadow is clean
      const sAhead = tr.wrapS(f.s + 10);
      window.__game.act('teleport', sAhead, 0);
      App.renderer.shadowFocus = [f.x, f.y, f.z];
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      sh.render(gl, App.renderer.scene, [f.x, f.y, f.z], App.renderer.sunDir);
      const sm = sh.u.uShadowMatrix.value;
      // Check fan's head (y + 1.35) is directly lit (zBuf matches p.z closely) and open sky/ground around hand
      v.set(f.x, f.y + 1.35, f.z).applyMatrix4(sm);
      const ux = (v.x * 0.5 + 0.5) * sz, uy = (v.y * 0.5 + 0.5) * sz, pz = v.z * 0.5 + 0.5;
      if (ux < 50 || ux > sz - 50 || uy < 50 || uy > sz - 50) continue;
      const ix = Math.floor(ux) - 1, iy = Math.floor(uy) - 1;
      gl.readRenderTargetPixels(sh.rt, ix, iy, 3, 3, pxBuf);
      let minD = 1;
      for (let k = 0; k < 9; k++) minD = Math.min(minD, unpack(pxBuf, k * 4));
      // Direct sunlight: head is the closest surface (within 0.0025 of its own projected depth, not blocked by a tall roof)
      if (Math.abs(minD - pz) < 0.0025) {
        // Also check the space 0.45 m above the fan's head is NOT occluded by an awning/canopy/tree
        v.set(f.x, f.y + 2.0, f.z).applyMatrix4(sm);
        const ax = Math.floor((v.x * 0.5 + 0.5) * sz) - 1, ay = Math.floor((v.y * 0.5 + 0.5) * sz) - 1, az = v.z * 0.5 + 0.5;
        gl.readRenderTargetPixels(sh.rt, ax, ay, 3, 3, pxBuf);
        let aboveMin = 1;
        for (let k = 0; k < 9; k++) aboveMin = Math.min(aboveMin, unpack(pxBuf, k * 4));
        if (aboveMin > az + 0.003) {
          return { ...f, headMinZ: +minD.toFixed(5), headZ: +pz.toFixed(5), aboveMinZ: +aboveMin.toFixed(5) };
        }
      }
    }
    return cands[0] || null;
  });
}

// Measure both color & depth transformed hand world vertices, actual GPU shadow-map depth at raised & resting
// hand light-space coordinates, pass/draw stats, and optionally export a magnified light-space silhouette PNG.
async function probeFanShadow(page, fanIdx, boostIdx, wantSilhouettePng = false) {
  return page.evaluate(({ fanIdx, boostIdx, wantSilhouettePng }) => {
    const { App } = window.TR_APP, T = window.THREE;
    const crowd = App.world?.getObjectByName('crowd');
    const sh = App.shadow, gl = App.renderer.gl;
    const dm = crowd.userData.depthMat;
    const cm = crowd.material;
    const uTimeC = cm.uniforms.uTime.value;
    const uTimeD = dm ? dm.uniforms.uTime.value : null;
    const phArr = crowd.geometry.attributes.iPhase.array;
    const boostArr = crowd.geometry.attributes.iBoost ? crowd.geometry.attributes.iBoost.array : null;

    const evalHand = (idx, part, uTime, useAnim) => {
      const side = part > 1.5 ? -1 : 1;
      const lx = side > 0 ? 0.245 : -0.245, ly = 0.62, lz = 0.0; // center of hand box
      const phase = phArr[idx], boost = boostArr ? boostArr[idx] : 0;
      let px = lx, py = ly, pz = lz, up = 0;
      if (useAnim) {
        const t0 = 0.25 * Math.sin(uTime * 2.0 + phase * 9.0);
        const t1 = 2.5 * (0.55 + 0.45 * Math.sin(uTime * 7.0 + phase * 6.2831));
        up = t0 + (t1 - t0) * (phase > 0.5 ? 1.0 : boost);
        const vx = 0.24 * side, vy = 1.02, vz = 0.0;
        const c = Math.cos(up), s = Math.sin(up);
        const qx = px - vx, qy = py - vy, qz = pz - vz;
        px = vx + qx; py = vy + qy * c + qz * s; pz = vz - qy * s + qz * c;
      }
      const m = new T.Matrix4().fromArray(crowd.instanceMatrix.array, idx * 16);
      const wp = new T.Vector3(px, py, pz).applyMatrix4(m);
      return { world: [wp.x, wp.y, wp.z], local: [px, py, pz], up, phase, boost };
    };

    const hasCheerDepth = !!(dm && dm.vertexShader.includes('iBoost') && dm.vertexShader.includes('1.02'));
    const visR = evalHand(fanIdx, 1, uTimeC, true);
    const depR = evalHand(fanIdx, 1, uTimeD ?? 0, hasCheerDepth);
    const restR = evalHand(fanIdx, 1, 0, false);
    const visL = evalHand(fanIdx, 2, uTimeC, true);
    const depL = evalHand(fanIdx, 2, uTimeD ?? 0, hasCheerDepth);
    const restL = evalHand(fanIdx, 2, 0, false);
    const boostVisR = evalHand(boostIdx, 1, uTimeC, true);
    const boostDepR = evalHand(boostIdx, 1, uTimeD ?? 0, hasCheerDepth);

    const d3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

    // Render shadow pass centered tightly on this fan so it sits dead center in the 2048x2048 map
    const m = new T.Matrix4().fromArray(crowd.instanceMatrix.array, fanIdx * 16);
    const base = new T.Vector3(0, 0, 0).applyMatrix4(m);
    let crowdShadowDraws = 0, crowdShadowMatIsDepth = false;
    const origRender = gl.render.bind(gl);
    gl.render = (sc, cam) => {
      if (cam === sh.cam) {
        sc.traverseVisible((o) => {
          if (o.name === 'crowd') {
            crowdShadowDraws++;
            crowdShadowMatIsDepth = o.material === dm;
          }
        });
      }
      return origRender(sc, cam);
    };
    try {
      sh.render(gl, App.renderer.scene, [base.x, base.y, base.z], App.renderer.sunDir);
    } finally {
      gl.render = origRender;
    }

    const sm = sh.u.uShadowMatrix.value;
    const sz = sh.size;
    const unpack = (buf, o) => (buf[o] + buf[o + 1] / 255 + buf[o + 2] / 65025 + buf[o + 3] / 16581375) / 255;

    const proj = (wp) => {
      const v = new T.Vector3(wp[0], wp[1], wp[2]).applyMatrix4(sm);
      return { ux: (v.x * 0.5 + 0.5) * sz, uy: (v.y * 0.5 + 0.5) * sz, z: v.z * 0.5 + 0.5 };
    };

    // Sample minimum depth in a 3x3 texel window (hand width ~10 cm vs 5.37 cm texel)
    const sampleDepth = (p) => {
      const ix = Math.max(0, Math.min(sz - 3, Math.floor(p.ux) - 1));
      const iy = Math.max(0, Math.min(sz - 3, Math.floor(p.uy) - 1));
      const buf = new Uint8Array(3 * 3 * 4);
      gl.readRenderTargetPixels(sh.rt, ix, iy, 3, 3, buf);
      let minZ = 1, centerZ = unpack(buf, 4 * 4);
      for (let k = 0; k < 9; k++) minZ = Math.min(minZ, unpack(buf, k * 4));
      return { minZ: +minZ.toFixed(6), centerZ: +centerZ.toFixed(6), targetZ: +p.z.toFixed(6), deltaZ: +(minZ - p.z).toFixed(6), hit: Math.abs(minZ - p.z) < 0.0022, tx: +p.ux.toFixed(1), ty: +p.uy.toFixed(1) };
    };

    // Also probe an extended raised hand tip (local y=0.56, z=-0.06 — exact prosecutor vertex)
    const evalTip = (idx, part, uTime, useAnim) => {
      const side = part > 1.5 ? -1 : 1;
      let px = side > 0 ? 0.195 : -0.195, py = 0.56, pz = -0.06;
      const phase = phArr[idx], boost = boostArr ? boostArr[idx] : 0;
      if (useAnim) {
        const t0 = 0.25 * Math.sin(uTime * 2.0 + phase * 9.0);
        const t1 = 2.5 * (0.55 + 0.45 * Math.sin(uTime * 7.0 + phase * 6.2831));
        const up = t0 + (t1 - t0) * (phase > 0.5 ? 1.0 : boost);
        const vx = 0.24 * side, vy = 1.02;
        const c = Math.cos(up), s = Math.sin(up);
        const qx = px - vx, qy = py - vy, qz = pz;
        px = vx + qx; py = vy + qy * c + qz * s; pz = -qy * s + qz * c;
      }
      const wp = new T.Vector3(px, py, pz).applyMatrix4(m);
      return [wp.x, wp.y, wp.z];
    };

    // Test a point well above shoulder along the raised hand (far from torso) vs resting arm side
    const pVisR = proj(visR.world), pRestR = proj(restR.world);
    const pVisL = proj(visL.world), pRestL = proj(restL.world);
    const sVisR = sampleDepth(pVisR), sRestR = sampleDepth(pRestR);
    const sVisL = sampleDepth(pVisL), sRestL = sampleDepth(pRestL);

    let silhouetteB64 = '';
    if (wantSilhouettePng) {
      const half = 36, W = half * 2;
      const center = proj([base.x, base.y + 0.9, base.z]);
      const x0 = Math.max(0, Math.min(sz - W, Math.floor(center.ux) - half));
      const y0 = Math.max(0, Math.min(sz - W, Math.floor(center.uy) - half));
      const raw = new Uint8Array(W * W * 4);
      gl.readRenderTargetPixels(sh.rt, x0, y0, W, W, raw);
      const depths = new Float32Array(W * W);
      let zMin = 1, zMax = 0;
      for (let i = 0; i < W * W; i++) {
        const z = unpack(raw, i * 4);
        depths[i] = z;
        if (z < 0.999) { zMin = Math.min(zMin, z); zMax = Math.max(zMax, z); }
      }
      // Stretch contrast around fan depth (nearer to sun = brighter white, background ground = dark charcoal)
      const zLo = Math.max(0, center.z - 0.008), zHi = Math.min(1, center.z + 0.012);
      const scale = 5;
      const c = document.createElement('canvas');
      c.width = W * scale; c.height = W * scale;
      const ctx = c.getContext('2d');
      for (let row = 0; row < W; row++) {
        for (let col = 0; col < W; col++) {
          const z = depths[(W - 1 - row) * W + col]; // flip Y for image top-down display
          const v = Math.max(0, Math.min(1, (zHi - z) / Math.max(1e-5, zHi - zLo)));
          const g = Math.round(v * 245);
          ctx.fillStyle = `rgb(${g},${g},${Math.min(255, g + 10)})`;
          ctx.fillRect(col * scale, row * scale, scale, scale);
        }
      }
      // Draw crosshairs: GREEN = live visible hands, RED = static resting hands
      const mark = (p, color) => {
        const mx = (p.ux - x0) * scale, my = (W - (p.uy - y0)) * scale;
        ctx.strokeStyle = color; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(mx - 8, my); ctx.lineTo(mx + 8, my); ctx.moveTo(mx, my - 8); ctx.lineTo(mx, my + 8); ctx.stroke();
      };
      mark(pRestR, '#ff3b30'); mark(pRestL, '#ff3b30');
      mark(pVisR, '#22e564'); mark(pVisL, '#22e564');
      silhouetteB64 = c.toDataURL('image/png').split(',')[1];
    }

    const visTip = evalTip(fanIdx, 1, uTimeC, true);
    const depTip = evalTip(fanIdx, 1, uTimeD ?? 0, hasCheerDepth);
    const restTip = evalTip(fanIdx, 1, 0, false);

    return {
      uTimeC: +uTimeC.toFixed(5),
      uTimeD: uTimeD == null ? null : +uTimeD.toFixed(5),
      sharesUTime: dm ? dm.uniforms.uTime === cm.uniforms.uTime : false,
      hasCheerDepth,
      crowdShadowDraws,
      crowdShadowMatIsDepth,
      draws: App.renderer.info.draws,
      tris: App.renderer.info.tris,
      passes: App.renderer.info.passes,
      shadowSoft: +App.renderer.shadowSoft.toFixed(3),
      visR: { up: +visR.up.toFixed(4), world: visR.world.map((n) => +n.toFixed(4)) },
      depR: { up: +depR.up.toFixed(4), world: depR.world.map((n) => +n.toFixed(4)) },
      visL: { up: +visL.up.toFixed(4), world: visL.world.map((n) => +n.toFixed(4)) },
      depL: { up: +depL.up.toFixed(4), world: depL.world.map((n) => +n.toFixed(4)) },
      colorVsDepthErrR: +d3(visR.world, depR.world).toFixed(6),
      colorVsDepthErrL: +d3(visL.world, depL.world).toFixed(6),
      tipErr: +d3(visTip, depTip).toFixed(6),
      tipDispFromRest: +d3(visTip, restTip).toFixed(4),
      boostFan: {
        boost: +(boostVisR.boost).toFixed(4),
        up: +boostVisR.up.toFixed(4),
        colorVsDepthErr: +d3(boostVisR.world, boostDepR.world).toFixed(6),
      },
      gpuDepth: { visR: sVisR, restR: sRestR, visL: sVisL, restL: sRestL },
      silhouetteB64,
    };
  }, { fanIdx, boostIdx, wantSilhouettePng });
}

// Position review camera looking at the target spectator and their cast shadow on the sidewalk/road
async function frameSpectator(page, fanIdx) {
  await page.evaluate((idx) => {
    const { App } = window.TR_APP, T = window.THREE;
    const crowd = App.world.getObjectByName('crowd');
    const m = new T.Matrix4().fromArray(crowd.instanceMatrix.array, idx * 16);
    const base = new T.Vector3(0, 0, 0).applyMatrix4(m);
    const fwd = new T.Vector3(0, 0, 1).transformDirection(m);
    const right = new T.Vector3(1, 0, 0).transformDirection(m);
    const sun = App.renderer.sunDir;
    // Place camera slightly to the front-side so both spectator arms and cast ground shadow are clearly framed
    const camPos = [
      base.x + fwd.x * 3.8 + right.x * 2.2 - sun.x * 1.4,
      base.y + 2.6,
      base.z + fwd.z * 3.8 + right.z * 2.2 - sun.z * 1.4,
    ];
    const target = [base.x - sun.x * 0.6, base.y + 0.85, base.z - sun.z * 0.6];
    window.__game.act('hud', false);
    window.__game.act('camAt', camPos, target);
    App.renderer.shadowFocus = [base.x, base.y, base.z];
  }, fanIdx);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
}

export const tests = [
  {
    name: 'w4-b02 W3-P-N05 (cheer_shadow_pose): High sunlit Row & dusk Park light-space depth parity, Pause/Resume hold, Reduced Motion stillness, and disposal',
    viewports: ['desktop'],
    async run(t) {
      await t.waitIdle(12000);
      const { ctx, page } = await openFresh(t, { viewport: { width: 1280, height: 800 }, quality: 'high', trackDispose: true });

      // ===== 1) HIGH ON SUNLIT BATHHOUSE ROW =====
      await startCourse(page, 'bathhouse-row');
      const rowFan = await pickSunlitSpectator(page);
      t.expect(!!rowFan, 'found sunlit cheering + boost spectator pair on Bathhouse Row');

      // Compute exact wave trough (sin = -1 -> up = 0.25 rad) and wave peak (sin = +1 -> up = 2.50 rad) times (>= 1.5 s so peak - 800 ms > 0)
      const twoPi = 2 * Math.PI;
      const peakT = ((((0.5 * Math.PI - rowFan.phase * 6.2831) % twoPi) + twoPi) % twoPi) / 7.0 + 2 * twoPi / 7.0;
      const troughT = ((((1.5 * Math.PI - rowFan.phase * 6.2831) % twoPi) + twoPi) % twoPi) / 7.0 + 2 * twoPi / 7.0;
      const rowNearD = (rowFan.d >= 0 ? 1 : -1) * 4.5;

      // 1a) Lowered extreme (far from player so boost fan is also lowered)
      await page.evaluate(({ s, tMs }) => {
        const L = window.TR_APP.App.track.length;
        window.__game.act('teleport', (s + 80) % L, 0);
        window.__game.act('clock', null);
        window.__game.act('clock', tMs);
      }, { s: rowFan.s, tMs: Math.round(troughT * 1000) });
      await frameSpectator(page, rowFan.idx);
      const rowLow = await probeFanShadow(page, rowFan.idx, rowFan.boostIdx, true);
      savePng('w4-b02-high-row-lowered-cam', await page.screenshot());
      if (rowLow.silhouetteB64) savePng('w4-b02-high-row-lowered-lightspace', Buffer.from(rowLow.silhouetteB64, 'base64'));

      // 1b) Raised extreme with player passing right beside the spectator (boost fan ramps up!)
      const rowStartMs = Math.round(peakT * 1000) - 800;
      await page.evaluate(({ s, d, startMs }) => {
        const tr = window.TR_APP.App.track;
        window.__game.act('teleport', tr.wrapS(s + 1.5), d);
        window.__game.act('clock', null);
        window.__game.act('clock', startMs);
      }, { s: rowFan.s, d: rowNearD, startMs: rowStartMs });
      for (let step = 1; step <= 8; step++) {
        await page.evaluate((m) => window.__game.act('clock', m), rowStartMs + step * 100);
        await page.evaluate(() => new Promise(requestAnimationFrame));
      }
      await frameSpectator(page, rowFan.idx);
      const rowHigh = await probeFanShadow(page, rowFan.idx, rowFan.boostIdx, true);
      savePng('w4-b02-high-row-raised-cam', await page.screenshot());
      if (rowHigh.silhouetteB64) savePng('w4-b02-high-row-raised-lightspace', Buffer.from(rowHigh.silhouetteB64, 'base64'));

      t.log('rowHigh', JSON.stringify({
        fan: rowFan,
        low: { ...rowLow, silhouetteB64: undefined },
        high: { ...rowHigh, silhouetteB64: undefined },
      }));

      t.equal(rowHigh.sharesUTime, true, 'High Row crowdDepthMat shares exact uTime uniform ref with color mat');
      t.equal(rowHigh.hasCheerDepth, true, 'High Row crowdDepthMat executes shared CHEER arm rotation');
      t.equal(rowHigh.crowdShadowDraws, 1, 'High Row renders exactly 1 instanced crowd draw in shadow pass');
      t.equal(rowHigh.crowdShadowMatIsDepth, true, 'High Row shadow pass binds crowdDepthMat');
      t.expect(rowHigh.draws <= 220 && rowHigh.tris <= 1600000, `High Row within budget (${rowHigh.draws} draws, ${rowHigh.tris} tris)`);
      t.equal(rowLow.colorVsDepthErrR, 0, 'Row lowered right hand color vs depth error === 0 m');
      t.equal(rowLow.colorVsDepthErrL, 0, 'Row lowered left hand color vs depth error === 0 m');
      t.equal(rowHigh.colorVsDepthErrR, 0, 'Row raised right hand color vs depth error === 0 m');
      t.equal(rowHigh.colorVsDepthErrL, 0, 'Row raised left hand color vs depth error === 0 m');
      t.equal(rowHigh.tipErr, 0, 'Row raised prosecutor hand tip color vs depth error === 0 m');
      t.expect(rowHigh.tipDispFromRest > 0.85, `Row raised hand tip moves full ~0.880 m from rest (${rowHigh.tipDispFromRest} m)`);
      t.expect(rowHigh.visR.up > 2.45 && rowLow.visR.up < 0.30, `Row wave spans lowered (${rowLow.visR.up}) to raised (${rowHigh.visR.up} rad)`);
      t.expect(rowHigh.boostFan.boost > 0.55, `Row proximity boost fan ramps up as player passes (iBoost=${rowHigh.boostFan.boost})`);
      t.equal(rowHigh.boostFan.colorVsDepthErr, 0, 'Row boost fan color vs depth error === 0 m');

      // Live GPU shadow-map verification: raised hands hit shadow depth at their raised light-space coords!
      t.expect(rowHigh.gpuDepth.visR.hit || rowHigh.gpuDepth.visL.hit,
        `Row GPU shadow map records raised hand depth (R=${JSON.stringify(rowHigh.gpuDepth.visR)}, L=${JSON.stringify(rowHigh.gpuDepth.visL)})`);
      // And lowered pose clears the raised hand's overhead light-space position (depth moves away when arms drop)!
      const rowCleared = await page.evaluate(({ fanIdx, troughMs, raisedWorldR, raisedWorldL }) => {
        const { App } = window.TR_APP, T = window.THREE;
        const sh = App.shadow, gl = App.renderer.gl, sz = sh.size;
        const crowd = App.world.getObjectByName('crowd');
        const m = new T.Matrix4().fromArray(crowd.instanceMatrix.array, fanIdx * 16);
        const base = new T.Vector3(0, 0, 0).applyMatrix4(m);
        window.__game.act('clock', null);
        window.__game.act('clock', troughMs);
        return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => {
          sh.render(gl, App.renderer.scene, [base.x, base.y, base.z], App.renderer.sunDir);
          const sm = sh.u.uShadowMatrix.value;
          const unpack = (buf, o) => (buf[o] + buf[o + 1] / 255 + buf[o + 2] / 65025 + buf[o + 3] / 16581375) / 255;
          const at = (wp) => {
            const v = new T.Vector3(wp[0], wp[1], wp[2]).applyMatrix4(sm);
            const ux = (v.x * 0.5 + 0.5) * sz, uy = (v.y * 0.5 + 0.5) * sz, pz = v.z * 0.5 + 0.5;
            const buf = new Uint8Array(3 * 3 * 4);
            gl.readRenderTargetPixels(sh.rt, Math.floor(ux) - 1, Math.floor(uy) - 1, 3, 3, buf);
            let minZ = 1; for (let k = 0; k < 9; k++) minZ = Math.min(minZ, unpack(buf, k * 4));
            return { minZ: +minZ.toFixed(6), targetZ: +pz.toFixed(6), cleared: minZ > pz + 0.0025 };
          };
          resolve({ R: at(raisedWorldR), L: at(raisedWorldL) });
        })));
      }, { fanIdx: rowFan.idx, troughMs: Math.round(troughT * 1000), raisedWorldR: rowHigh.visR.world, raisedWorldL: rowHigh.visL.world });
      t.expect(rowCleared.R.cleared || rowCleared.L.cleared,
        `Row GPU shadow map clears overhead raised-hand texels when arms lower (${JSON.stringify(rowCleared)})`);

      // 1c) Pause & Resume 3-2-1 interruption check (live clock, un-frozen)
      await page.evaluate(({ s, d }) => {
        window.__game.act('hud', true);
        window.__game.act('clock', null);
        window.__game.act('teleport', s, d);
        window.__game.resume();
      }, { s: rowFan.s, d: rowNearD });
      // Let live race run briefly so boost ramps and uTime advances, then pause
      await page.evaluate(() => new Promise((r) => {
        let n = 0;
        const tick = () => (++n >= 10 ? r() : requestAnimationFrame(tick));
        requestAnimationFrame(tick);
      }));
      await page.evaluate(() => window.__game.scene('pause'));
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      const p0 = await probeFanShadow(page, rowFan.idx, rowFan.boostIdx, false);
      await page.evaluate(() => new Promise((r) => {
        let n = 0;
        const tick = () => (++n >= 6 ? r() : requestAnimationFrame(tick));
        requestAnimationFrame(tick);
      }));
      const p1 = await probeFanShadow(page, rowFan.idx, rowFan.boostIdx, false);
      t.equal(p1.uTimeC, p0.uTimeC, 'Pause freezes color uTime');
      t.equal(p1.uTimeD, p0.uTimeD, 'Pause freezes depth uTime identically');
      t.equal(p1.boostFan.boost, p0.boostFan.boost, 'Pause freezes crowd iBoost');
      t.equal(p1.visR.world, p0.visR.world, 'Pause holds visible raised hand still');
      t.equal(p1.depR.world, p0.depR.world, 'Pause holds depth hand identical to visible');
      t.equal(p1.gpuDepth.visR.minZ, p0.gpuDepth.visR.minZ, 'Pause holds GPU shadow-map depth identical');

      // Resume 3-2-1 countdown: hands & shadow hold frozen until countdown finishes, then resume advancing
      await page.evaluate(() => document.querySelector('[data-act="resume"]').click());
      await page.evaluate(() => new Promise(requestAnimationFrame));
      const rc0 = await probeFanShadow(page, rowFan.idx, rowFan.boostIdx, false);
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      const rc1 = await probeFanShadow(page, rowFan.idx, rowFan.boostIdx, false);
      t.equal(rc0.uTimeC, p0.uTimeC, 'Resume 3-2-1 starts with frozen color uTime');
      t.equal(rc1.uTimeD, p0.uTimeD, 'Resume 3-2-1 keeps depth uTime frozen');
      t.equal(rc1.boostFan.boost, p0.boostFan.boost, 'Resume 3-2-1 keeps crowd iBoost frozen');
      t.equal(rc1.colorVsDepthErrR, 0, 'Resume 3-2-1 preserves 0 m color/depth hand parity');
      // Wait for 3-2-1 countdown to complete and live play to resume
      await page.waitForFunction(() => window.TR_APP.App.resumeT <= 0 && window.TR_APP.App.decoTime > 0, null, { timeout: 6000 });
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r)))));
      const afterResume = await probeFanShadow(page, rowFan.idx, rowFan.boostIdx, false);
      t.expect(afterResume.uTimeC > p0.uTimeC, `after Resume 3-2-1 ends, uTime advances (${p0.uTimeC} -> ${afterResume.uTimeC})`);
      t.equal(afterResume.uTimeD, afterResume.uTimeC, 'after Resume, depth uTime advances in exact lockstep with color');

      // 1d) Reduced Motion on High: zero ornamental waving (uTime === 0, iBoost === 0 across passing frames)
      await page.evaluate(() => {
        window.TR_APP.App.screens.app.onMenu('set', { k: 'reducedMotion', v: 'true' });
      });
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r)))));
      await frameSpectator(page, rowFan.idx);
      const rm0 = await probeFanShadow(page, rowFan.idx, rowFan.boostIdx, true);
      await page.evaluate(() => new Promise((r) => {
        let n = 0;
        const tick = () => (++n >= 6 ? r() : requestAnimationFrame(tick));
        requestAnimationFrame(tick);
      }));
      const rm1 = await probeFanShadow(page, rowFan.idx, rowFan.boostIdx, false);
      savePng('w4-b02-high-row-reduced-cam', await page.screenshot());
      if (rm0.silhouetteB64) savePng('w4-b02-high-row-reduced-lightspace', Buffer.from(rm0.silhouetteB64, 'base64'));
      t.equal(rm0.uTimeC, 0, 'Reduced Motion holds color uTime at 0');
      t.equal(rm0.uTimeD, 0, 'Reduced Motion holds depth uTime at 0');
      t.equal(rm1.uTimeD, 0, 'Reduced Motion keeps depth uTime at 0 across live frames');
      t.equal(rm0.boostFan.boost, 0, 'Reduced Motion zeros crowd iBoost');
      t.equal(rm1.boostFan.boost, 0, 'Reduced Motion keeps crowd iBoost at 0 as player passes');
      t.equal(rm1.visR.world, rm0.visR.world, 'Reduced Motion stops ornamental waving on visible arms');
      t.equal(rm1.depR.world, rm0.depR.world, 'Reduced Motion stops ornamental waving on depth arms');
      t.equal(rm1.colorVsDepthErrR, 0, 'Reduced Motion maintains 0 m color/depth hand parity');
      t.equal(rm1.gpuDepth.visR.minZ, rm0.gpuDepth.visR.minZ, 'Reduced Motion holds GPU shadow-map depth completely still');

      // Turn Reduced Motion back off before dusk Park Avenue test
      await page.evaluate(() => {
        window.__game.act('hud', true);
        window.__game.act('camAt', null);
        window.TR_APP.App.screens.app.onMenu('set', { k: 'reducedMotion', v: 'false' });
      });

      // ===== 2) HIGH ON DUSK PARK AVENUE NIGHTS (also exercises Row crowdDepthMat disposal!) =====
      const disposesBeforePark = await page.evaluate(() => window.__w4b02Res.crowdDepthDisposes);
      await startCourse(page, 'park-avenue');
      const disposesAfterPark = await page.evaluate(() => ({ ...window.__w4b02Res }));
      t.equal(disposesAfterPark.crowdDepthDisposes, disposesBeforePark + 1, 'switching Row -> Park disposes Row crowdDepthMat strictly once');
      t.equal(disposesAfterPark.doubleDisposes, 0, 'zero double disposals on High course switch');
      t.equal(disposesAfterPark.sharedDisposes, 0, 'zero shared/template disposals on High course switch');

      const parkFan = await pickSunlitSpectator(page);
      t.expect(!!parkFan, 'found dusk cheering + boost spectator pair on Park Avenue');
      const parkPeakT = ((((0.5 * Math.PI - parkFan.phase * 6.2831) % twoPi) + twoPi) % twoPi) / 7.0 + 2 * twoPi / 7.0;
      const parkTroughT = ((((1.5 * Math.PI - parkFan.phase * 6.2831) % twoPi) + twoPi) % twoPi) / 7.0 + 2 * twoPi / 7.0;
      const parkNearD = (parkFan.d >= 0 ? 1 : -1) * 4.5;

      // Dusk lowered
      await page.evaluate(({ s, tMs }) => {
        const L = window.TR_APP.App.track.length;
        window.__game.act('teleport', (s + 80) % L, 0);
        window.__game.act('clock', null);
        window.__game.act('clock', tMs);
      }, { s: parkFan.s, tMs: Math.round(parkTroughT * 1000) });
      await frameSpectator(page, parkFan.idx);
      const parkLow = await probeFanShadow(page, parkFan.idx, parkFan.boostIdx, true);
      savePng('w4-b02-high-park-dusk-lowered-cam', await page.screenshot());
      if (parkLow.silhouetteB64) savePng('w4-b02-high-park-dusk-lowered-lightspace', Buffer.from(parkLow.silhouetteB64, 'base64'));

      // Dusk raised with player passing
      const parkStartMs = Math.round(parkPeakT * 1000) - 800;
      await page.evaluate(({ s, d, startMs }) => {
        const tr = window.TR_APP.App.track;
        window.__game.act('teleport', tr.wrapS(s + 1.5), d);
        window.__game.act('clock', null);
        window.__game.act('clock', startMs);
      }, { s: parkFan.s, d: parkNearD, startMs: parkStartMs });
      for (let step = 1; step <= 8; step++) {
        await page.evaluate((m) => window.__game.act('clock', m), parkStartMs + step * 100);
        await page.evaluate(() => new Promise(requestAnimationFrame));
      }
      await frameSpectator(page, parkFan.idx);
      const parkHigh = await probeFanShadow(page, parkFan.idx, parkFan.boostIdx, true);
      savePng('w4-b02-high-park-dusk-raised-cam', await page.screenshot());
      if (parkHigh.silhouetteB64) savePng('w4-b02-high-park-dusk-raised-lightspace', Buffer.from(parkHigh.silhouetteB64, 'base64'));

      t.log('parkHigh', JSON.stringify({
        fan: parkFan,
        low: { ...parkLow, silhouetteB64: undefined },
        high: { ...parkHigh, silhouetteB64: undefined },
      }));

      t.equal(parkHigh.sharesUTime, true, 'High Park dusk crowdDepthMat shares uTime ref');
      t.equal(parkHigh.crowdShadowDraws, 1, 'High Park dusk renders exactly 1 instanced crowd draw in shadow pass');
      t.expect(parkHigh.shadowSoft > 1.5, `High Park dusk preserves low-sun shadow softness (${parkHigh.shadowSoft})`);
      t.expect(parkHigh.draws <= 220 && parkHigh.tris <= 1600000, `High Park dusk within budget (${parkHigh.draws} draws, ${parkHigh.tris} tris)`);
      t.equal(parkLow.colorVsDepthErrR, 0, 'Park dusk lowered hand color/depth parity === 0 m');
      t.equal(parkHigh.colorVsDepthErrR, 0, 'Park dusk raised hand color/depth parity === 0 m');
      t.expect(parkHigh.tipDispFromRest > 0.85, `Park dusk raised hand tip moves full ~0.880 m from rest (${parkHigh.tipDispFromRest} m)`);
      t.expect(parkHigh.boostFan.boost > 0.55, `Park dusk boost fan ramps up as player passes (iBoost=${parkHigh.boostFan.boost})`);
      t.expect(parkHigh.gpuDepth.visR.hit || parkHigh.gpuDepth.visL.hit,
        `Park dusk GPU shadow map records raised hand depth (R=${JSON.stringify(parkHigh.gpuDepth.visR)}, L=${JSON.stringify(parkHigh.gpuDepth.visL)})`);

      // Switch back to Bathhouse Row -> Park's crowdDepthMat disposed cleanly too
      await page.evaluate(() => { window.__game.act('hud', true); window.__game.act('camAt', null); });
      await startCourse(page, 'bathhouse-row');
      const disposesAfterReturn = await page.evaluate(() => ({ ...window.__w4b02Res }));
      t.equal(disposesAfterReturn.crowdDepthDisposes, disposesBeforePark + 2, 'returning Park -> Row disposes Park crowdDepthMat strictly once');
      t.equal(disposesAfterReturn.doubleDisposes, 0, 'zero double disposals after Row -> Park -> Row');

      await ctx.close();
    },
  },
  {
    name: 'w4-b02 W3-P-N05 (cheer_shadow_pose): Medium and Low still controls preserve crowd caster exclusions, draw/tri budgets, and Reduced Motion',
    viewports: ['desktop'],
    async run(t) {
      await t.waitIdle(12000);

      // ===== 1) MEDIUM DESKTOP CONTROL (1280x800, Reduced Motion) =====
      const med = await openFresh(t, { viewport: { width: 1280, height: 800 }, quality: 'medium', reducedMotion: true });
      await startCourse(med.page, 'bathhouse-row');
      await med.page.evaluate(() => {
        window.__game.act('clock', 1400);
        window.__game.act('input', { steer: 0, push: 1, brake: false, hop: false });
        window.__game.step(80);
        window.__game.act('camSnap');
      });
      await med.page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      const medInfo = await med.page.evaluate(() => {
        const { App } = window.TR_APP, gl = App.renderer.gl, sh = App.shadow;
        const crowd = App.world.getObjectByName('crowd');
        let crowdShadowDraws = 0;
        const orig = gl.render.bind(gl);
        gl.render = (sc, cam) => {
          if (sh && cam === sh.cam) sc.traverseVisible((o) => { if (o.name === 'crowd') crowdShadowDraws++; });
          return orig(sc, cam);
        };
        try {
          if (sh) sh.render(gl, App.renderer.scene, App.renderer.shadowFocus || [0, 0, 0], App.renderer.sunDir);
        } finally { gl.render = orig; }
        return {
          tier: App.tier,
          hasDepthMat: !!crowd.userData.depthMat,
          skipCrowd: !!(sh && sh.skip && sh.skip.test('crowd')),
          crowdShadowDraws,
          uTime: crowd.material.uniforms.uTime.value,
          crowdUp: window.TR_FINALE?.state()?.crowd?.up ?? 0,
          draws: App.renderer.info.draws,
          tris: App.renderer.info.tris,
          passes: App.renderer.info.passes,
        };
      });
      savePng('w4-b02-medium-control-desktop', await med.page.screenshot());
      t.log('mediumControl', JSON.stringify(medInfo));
      t.equal(medInfo.tier, 'medium');
      t.equal(medInfo.hasDepthMat, false, 'Medium does not bind crowdDepthMat');
      t.equal(medInfo.skipCrowd, true, 'Medium retains SunShadow.skip = /^crowd$/ exclusion');
      t.equal(medInfo.crowdShadowDraws, 0, 'Medium excludes crowd from shadow pass (0 shadow draws)');
      t.equal(medInfo.uTime, 0, 'Medium reduced-motion control keeps uTime === 0');
      t.equal(medInfo.crowdUp, 0, 'Medium reduced-motion control keeps crowd boost === 0');
      t.expect(medInfo.draws <= 200 && medInfo.tris <= 450000, `Medium control within budget (${medInfo.draws} <= 200 draws, ${medInfo.tris} <= 450000 tris)`);
      await med.ctx.close();

      // ===== 2) LOW MOBILE CONTROL (390x844, Reduced Motion) =====
      const low = await openFresh(t, { viewport: { width: 390, height: 844 }, quality: 'low', reducedMotion: true });
      await startCourse(low.page, 'bathhouse-row');
      await low.page.evaluate(() => {
        window.__game.act('clock', 1400);
        window.__game.act('input', { steer: 0, push: 1, brake: false, hop: false });
        window.__game.step(80);
        window.__game.act('camSnap');
      });
      await low.page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      const lowInfo = await low.page.evaluate(() => {
        const { App } = window.TR_APP;
        const crowd = App.world.getObjectByName('crowd');
        return {
          tier: App.tier,
          hasDepthMat: !!crowd.userData.depthMat,
          shadowOn: !!(App.shadow && App.shadow.on !== false),
          uTime: crowd.material.uniforms.uTime.value,
          crowdUp: window.TR_FINALE?.state()?.crowd?.up ?? 0,
          draws: App.renderer.info.draws,
          tris: App.renderer.info.tris,
          passes: App.renderer.info.passes,
        };
      });
      savePng('w4-b02-low-control-mobile', await low.page.screenshot());
      t.log('lowControl', JSON.stringify(lowInfo));
      t.equal(lowInfo.tier, 'low');
      t.equal(lowInfo.hasDepthMat, false, 'Low does not bind crowdDepthMat');
      t.equal(lowInfo.shadowOn, false, 'Low keeps sun shadows disabled');
      t.equal(lowInfo.uTime, 0, 'Low reduced-motion control keeps uTime === 0');
      t.equal(lowInfo.crowdUp, 0, 'Low reduced-motion control keeps crowd boost === 0');
      t.expect(lowInfo.draws <= 120 && lowInfo.tris <= 120000, `Low control within budget (${lowInfo.draws} <= 120 draws, ${lowInfo.tris} <= 120000 tris)`);
      await low.ctx.close();
    },
  },
];
