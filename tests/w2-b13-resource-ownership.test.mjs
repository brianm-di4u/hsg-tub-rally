// W2-B13 (W3-S5-04 / W3-S4-10 / qa6_ownership): Ownership-aware GPU disposal, zero double/template disposal,
// clean Title teardown on Quit mid-effect / Time Trial ghost / Podium, and stabilized memory counters across 3 closed tours.
import fs from 'node:fs';
import path from 'node:path';

const SHOT_DIR = path.resolve(
  process.env.HSG_WORKSPACE || path.resolve(process.cwd(), '..', '..'),
  '_game_pipeline/runs/hsg-tub-rally-deep-1212/wf-7/wave-2-suites/w2-b13'
);

async function saveShot(page, subdir, name) {
  const dir = path.join(SHOT_DIR, subdir);
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
}

function installDisposeTracker() {
  window.__resTrack = {
    disposed: new WeakMap(),
    doubleDisposes: [],
    sharedDisposes: [],
    totals: { geo: 0, mat: 0, tex: 0, rt: 0 },
  };
  let threeVal;
  const wrapDispose = (proto, kind) => {
    if (!proto || proto.__w2b13Wrapped) return;
    const orig = proto.dispose;
    proto.dispose = function (...args) {
      const tr = window.__resTrack;
      const n = (tr.disposed.get(this) || 0) + 1;
      tr.disposed.set(this, n);
      tr.totals[kind]++;
      const owner = this.userData?.owner || null;
      if (n > 1) tr.doubleDisposes.push({ kind, owner, n, name: this.name || '' });
      if (owner === 'template' || owner === 'cache') tr.sharedDisposes.push({ kind, owner, name: this.name || '' });
      return orig.apply(this, args);
    };
    proto.__w2b13Wrapped = true;
  };
  Object.defineProperty(window, 'THREE', {
    configurable: true,
    get() { return threeVal; },
    set(v) {
      threeVal = v;
      if (v) {
        const matProto = v.Material?.prototype
          || (v.ShaderMaterial?.prototype ? Object.getPrototypeOf(v.ShaderMaterial.prototype) : null);
        wrapDispose(v.BufferGeometry?.prototype, 'geo');
        wrapDispose(matProto, 'mat');
        if (!matProto || matProto.dispose !== v.ShaderMaterial?.prototype?.dispose) wrapDispose(v.ShaderMaterial?.prototype, 'mat');
        if (!matProto || matProto.dispose !== v.MeshBasicMaterial?.prototype?.dispose) wrapDispose(v.MeshBasicMaterial?.prototype, 'mat');
        wrapDispose(v.Texture?.prototype, 'tex');
        wrapDispose(v.WebGLRenderTarget?.prototype, 'rt');
      }
    },
  });
}

function snapshotCheckpoint() {
  const { App } = window.TR_APP;
  const gl = App.renderer.gl;
  const sc = App.renderer.scene;
  const fxKids = App.fx?.group?.children?.map((c) => ({ name: c.name, vis: !!c.visible })) || [];
  const hasPodium = !!sc.getObjectByName('podium');
  const hasLightPools = !!(App.world?.getObjectByName('lightpools')
    || App.world?.children.some((c) => c.geometry?.attributes?.aLamp && 'LAMP_LIGHT' in (c.material?.defines || {})));
  const landmarks = App.world ? App.world.children.filter((c) => c.name.startsWith('landmark:')).map((c) => c.name) : [];
  const tr = window.__resTrack;
  return {
    scene: App.scene,
    screen: App.screens.cur,
    track: App.track?.id || null,
    mem: {
      geometries: gl.info.memory.geometries,
      textures: gl.info.memory.textures,
      programs: gl.info.programs ? gl.info.programs.length : 0,
    },
    views: App.views.length,
    hasGhost: !!App.ghostView,
    hasPar: !!App.parView,
    hasPreview: !!App.preview,
    hasPodium,
    hasLightPools,
    landmarks: landmarks.length,
    fxPickup: !!App.fx?.pickupMesh,
    fxTicket: !!App.fx?.ticketMesh,
    fxStatic: !!App.fx?.static,
    fxAlive: !!App.fx?.pAlive,
    fxVisibleRace: fxKids.filter((k) => k.vis).map((k) => k.name),
    sceneChildren: sc.children.length,
    totals: { ...tr.totals },
    doubleDisposes: tr.doubleDisposes.length,
    sharedDisposes: tr.sharedDisposes.length,
  };
}

async function runClosedTour(page, cycle) {
  const raf = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(r)));

  // 1) Team preview cycling on Team Select (tests preview KartView create/dispose)
  await page.evaluate(() => window.__game.act('menu', 'quick'));
  await page.waitForFunction(() => window.__game.getState().screen === 'teams', null, { timeout: 10000 });
  for (const tid of ['gator-gang', 'lather-linen', 'engine-six']) {
    await page.evaluate((id) => window.__game.act('menu', 'team', { id }), tid);
    await raf();
  }

  // 2) Park Avenue dusk race: verify lamp lightpools, fire item/effects, then Quit mid-effect
  await page.evaluate(() => window.__game.newGame({ track: 'park-avenue', team: 'engine-six', classId: 'soak', laps: 1, seed: 42, paused: true }));
  await page.waitForFunction(() => window.__game.isIdle() && window.__game.getState().scene === 'race', null, { timeout: 25000 });
  await page.evaluate(() => {
    window.__game.act('clock', 1400);
    window.__game.act('skipCountdown');
    window.__game.setState({ kart: { held: 'duck' } });
    window.__game.act('input', { steer: 0, push: 1, brake: false, hop: false, item: true });
    window.__game.step(12);
    window.__game.act('event', { type: 'boost', kind: 'hot' });
  });
  await raf();
  const parkSnap = await page.evaluate(snapshotCheckpoint);

  // Quit mid-effect back to Title -> verify zero stray race effects/actors
  await page.evaluate(() => window.__game.scene('title'));
  await raf();
  const titleAfterPark = await page.evaluate(snapshotCheckpoint);

  // 3) Time Trial with personal ghost + par ghost on Bathhouse Row -> Quit to Title -> verify zero stray ghosts
  await page.evaluate(() => {
    const A = window.TR_APP.App;
    // Seed a valid minimal personal ghost for bathhouse-row so both ghostView and parView spawn
    if (!A.save.ghosts['bathhouse-row']) {
      A.save.ghosts['bathhouse-row'] = { team: 'engine-six', total: 45, t: [0, 1, 2], x: [0, 0, 0], y: [0, 0, 0], z: [0, 5, 10], yaw: [0, 0, 0] };
    }
    return window.__game.newGame({ mode: 'timetrial', track: 'bathhouse-row', team: 'engine-six', classId: 'scald', count: 1, seed: 7, paused: true });
  });
  await page.waitForFunction(() => window.__game.isIdle() && window.__game.getState().scene === 'race', null, { timeout: 25000 });
  await page.evaluate(() => {
    window.__game.act('skipCountdown');
    window.__game.step(20);
  });
  await raf();
  const ttSnap = await page.evaluate(snapshotCheckpoint);
  await page.evaluate(() => window.__game.scene('title'));
  await raf();
  const titleAfterTT = await page.evaluate(snapshotCheckpoint);

  // 4) Water Fight arena on Hill Wheatley Plaza
  await page.evaluate(() => window.__game.newGame({ mode: 'battle', track: 'hill-wheatley', team: 'engine-six', classId: 'soak', seed: 7, paused: true }));
  await page.waitForFunction(() => window.__game.isIdle() && window.__game.getState().scene === 'race', null, { timeout: 25000 });
  await page.evaluate(() => { window.__game.act('skipCountdown'); window.__game.step(10); });
  await raf();
  const arenaSnap = await page.evaluate(snapshotCheckpoint);

  // 5) Bathhouse Row podium finish -> verify podium mounts, then Quit to Title -> verify podium detached & disposed
  await page.evaluate(() => window.__game.newGame({ mode: 'quick', track: 'bathhouse-row', team: 'engine-six', classId: 'soak', laps: 1, seed: 42, paused: true }));
  await page.waitForFunction(() => window.__game.isIdle() && window.__game.getState().scene === 'race', null, { timeout: 25000 });
  await page.evaluate(() => {
    window.__game.act('skipCountdown');
    const r = window.TR_APP.App.race;
    const me = r.karts[r.player];
    me.lap = 2; me.finished = true; me.finishT = 40.5; r.time = 43.0; r.finishOrder = [me.id];
    r.karts.forEach((k, i) => {
      if (k !== me) { k.lap = 2; k.finished = true; k.finishT = 41 + i * 0.5; r.finishOrder.push(k.id); }
    });
    window.__game.step(1);
  });
  await page.waitForFunction(() => window.__game.getState().screen === 'results', null, { timeout: 10000 });
  await raf();
  const podiumSnap = await page.evaluate(snapshotCheckpoint);

  // Return to Title (standard end-of-cycle checkpoint on bathhouse-row)
  await page.evaluate(() => {
    window.__game.act('clock', 1400);
    window.__game.scene('title');
  });
  await raf();
  const titleEnd = await page.evaluate(snapshotCheckpoint);
  return { cycle, parkSnap, titleAfterPark, ttSnap, titleAfterTT, arenaSnap, podiumSnap, titleEnd };
}

export const tests = [
  {
    name: 'w2-b13 W3-S5-04 graphics-resource-roundtrip & scene-resource-ownership: stabilized counts, zero double/shared disposal, clean Title on Quit',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await t.waitIdle(10000);
      const isMob = t.viewport === 'mobile';
      const ctx = await t.page.context().browser().newContext({
        viewport: isMob ? { width: 390, height: 844 } : { width: 1280, height: 800 },
        deviceScaleFactor: 1,
        hasTouch: isMob,
        isMobile: isMob,
      });
      const page = await ctx.newPage();
      await page.addInitScript(installDisposeTracker);
      await page.addInitScript(() => {
        window.__TEST__ = true;
        localStorage.setItem('hsg-tub-rally-v1', JSON.stringify({ v: 1, settings: { sound: false, music: false, seenIntro: true } }));
      });
      await page.goto(t.page.url(), { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => window.__game && window.__game.isIdle() && window.__game.getState().scene === 'title', null, { timeout: 25000 });

      // Warmup cycle (cycle 0) + 3 measured closed tours (cycles 1, 2, 3)
      const runs = [];
      for (let c = 0; c < 4; c++) {
        const r = await runClosedTour(page, c);
        runs.push(r);
        if (c === 3) {
          await saveShot(page, t.viewport, 'w2-b13-title-after-tour');
          // Revisit Park Avenue dusk once more to verify lamp lightpools & landmarks survive revisits visually
          await page.evaluate(() => window.__game.newGame({ track: 'park-avenue', team: 'engine-six', classId: 'soak', laps: 1, seed: 42, paused: true }));
          await page.waitForFunction(() => window.__game.isIdle() && window.__game.getState().scene === 'race', null, { timeout: 25000 });
          await page.evaluate(() => { window.__game.act('clock', 1400); window.__game.act('skipCountdown'); window.__game.step(40); window.__game.act('camSnap'); });
          await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
          await saveShot(page, t.viewport, 'w2-b13-park-revisit');
        }
      }

      const [warm, c1, c2, c3] = runs;
      t.log('tourSummary', JSON.stringify(runs.map((r) => ({
        cycle: r.cycle,
        titleMem: r.titleEnd.mem,
        parkLightPools: r.parkSnap.hasLightPools,
        podiumMounted: r.podiumSnap.hasPodium,
        ttPar: r.ttSnap.hasPar,
        titleStray: {
          views: r.titleEnd.views, ghost: r.titleEnd.hasGhost, par: r.titleEnd.hasPar,
          podium: r.titleEnd.hasPodium, fxPickup: r.titleEnd.fxPickup, fxTicket: r.titleEnd.fxTicket,
          fxStatic: r.titleEnd.fxStatic, fxVis: r.titleEnd.fxVisibleRace,
        },
        totals: r.titleEnd.totals,
        doubleDisposes: r.titleEnd.doubleDisposes,
        sharedDisposes: r.titleEnd.sharedDisposes,
      }))));

      // 1) Zero double disposals & zero template/cache disposals across the entire 4-cycle tour
      t.equal(c3.titleEnd.doubleDisposes, 0, 'zero double disposals across all 4 cycles');
      t.equal(c3.titleEnd.sharedDisposes, 0, 'zero shared template or cached texture disposals');
      t.expect(c3.titleEnd.totals.geo > warm.titleEnd.totals.geo && c3.titleEnd.totals.mat > warm.titleEnd.totals.mat && c3.titleEnd.totals.tex > warm.titleEnd.totals.tex,
        'owned geometries, materials, and private textures actively emit disposal events on every cycle');

      // 2) Title checkpoints contain ZERO stray race actors, ghosts, par, podium, or race effects
      for (const r of [c1, c2, c3]) {
        for (const [label, snap] of [['afterPark', r.titleAfterPark], ['afterTT', r.titleAfterTT], ['titleEnd', r.titleEnd]]) {
          t.equal(snap.views, 0, `c${r.cycle} ${label}: 0 race karts on Title`);
          t.equal(snap.hasGhost, false, `c${r.cycle} ${label}: no stray personal ghost on Title`);
          t.equal(snap.hasPar, false, `c${r.cycle} ${label}: no stray par ghost on Title`);
          t.equal(snap.hasPodium, false, `c${r.cycle} ${label}: no stray podium on Title`);
          t.equal(snap.fxPickup, false, `c${r.cycle} ${label}: no stray fx-pickups on Title`);
          t.equal(snap.fxTicket, false, `c${r.cycle} ${label}: no stray fx-tickets on Title`);
          t.equal(snap.fxStatic, false, `c${r.cycle} ${label}: no stray fx-static on Title`);
          t.equal(snap.fxVisibleRace.length, 0, `c${r.cycle} ${label}: zero visible race FX meshes on Title (${snap.fxVisibleRace.join(',')})`);
        }
        t.equal(r.parkSnap.hasLightPools, true, `c${r.cycle}: Park Avenue dusk lamp pools survive revisit`);
        t.equal(r.ttSnap.hasPar, true, `c${r.cycle}: Time Trial par ghost spawns cleanly`);
        t.equal(r.podiumSnap.hasPodium, true, `c${r.cycle}: Podium spawns on finish`);
        t.expect(r.titleEnd.landmarks >= 8, `c${r.cycle}: Bathhouse Row landmarks intact on revisit (${r.titleEnd.landmarks})`);
      }

      // 3) Renderer memory counters & scene child count stabilize after warmup (cycle 1 == cycle 2 == cycle 3)
      t.equal(c2.titleEnd.mem.geometries, c1.titleEnd.mem.geometries, `geometries stabilize c1=${c1.titleEnd.mem.geometries} c2=${c2.titleEnd.mem.geometries}`);
      t.equal(c3.titleEnd.mem.geometries, c2.titleEnd.mem.geometries, `geometries stabilize c2=${c2.titleEnd.mem.geometries} c3=${c3.titleEnd.mem.geometries}`);
      t.equal(c2.titleEnd.mem.textures, c1.titleEnd.mem.textures, `textures stabilize c1=${c1.titleEnd.mem.textures} c2=${c2.titleEnd.mem.textures}`);
      t.equal(c3.titleEnd.mem.textures, c2.titleEnd.mem.textures, `textures stabilize c2=${c2.titleEnd.mem.textures} c3=${c3.titleEnd.mem.textures}`);
      t.equal(c3.titleEnd.mem.programs, c2.titleEnd.mem.programs, `programs stabilize c2=${c2.titleEnd.mem.programs} c3=${c3.titleEnd.mem.programs}`);
      t.equal(c3.titleEnd.sceneChildren, c2.titleEnd.sceneChildren, `scene children stabilize c2=${c2.titleEnd.sceneChildren} c3=${c3.titleEnd.sceneChildren}`);

      await ctx.close();
    },
  },
];
