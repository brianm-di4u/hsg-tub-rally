// W2-B05 (W3-P-N03 / guard_and_throw_draw_ceiling): Batched dynamic lit/transparent effects, frustum culling,
// camera re-entry, simultaneous rival stress vs ordinary moving racing, 320x568 Engine Six grid, and Low/Medium/High draw/tri ceilings.
import fs from 'node:fs';
import path from 'node:path';

const SHOT_DIR = path.resolve(
  process.env.HSG_WORKSPACE || path.resolve(process.cwd(), '..', '..'),
  '_game_pipeline/runs/hsg-tub-rally-deep-1212/wf-7/wave-2-suites/w2-b05',
);

async function saveShot(t, name) {
  const dir = path.join(SHOT_DIR, t.viewport);
  fs.mkdirSync(dir, { recursive: true });
  await t.page.screenshot({ path: path.join(dir, `${name}.png`) });
}

async function sampleRender(page) {
  return page.evaluate(async () => {
    const { App } = window.TR_APP;
    const mainCam = App.renderer.camera, shadCam = App.shadow?.cam || null;
    let mainList = [], shadList = [];
    const origs = [];
    App.renderer.scene.traverse((o) => {
      if (!o.isMesh && !o.isPoints && !o.isSprite) return;
      origs.push([o, o.onBeforeRender]);
      const prev = o.onBeforeRender;
      o.onBeforeRender = function (r, s, c, g, m, grp) {
        const label = o.name || o.parent?.name || o.type;
        if (c === mainCam) mainList.push(label);
        else if (c === shadCam) shadList.push(label);
        if (prev) prev.call(this, r, s, c, g, m, grp);
      };
    });
    // Capture exactly one rendered frame
    await new Promise((r) => requestAnimationFrame(() => { mainList = []; shadList = []; requestAnimationFrame(r); }));
    for (const [o, fn] of origs) o.onBeforeRender = fn;
    const r = App.race, me = r.karts[r.player];
    const fxMain = mainList.filter((n) => n.startsWith('fx'));
    const fxShad = shadList.filter((n) => n.startsWith('fx'));
    const liveProj = r.items.live.map((o) => ({
      type: o.type, loofah: !!o.loofah, owner: o.owner,
      ndc: (() => {
        const v = new THREE.Vector3(o.x, o.y + 0.25, o.z).project(mainCam);
        return [+v.x.toFixed(3), +v.y.toFixed(3), +v.z.toFixed(3)];
      })(),
    }));
    return {
      tier: App.tier,
      draws: App.renderer.info.draws,
      tris: App.renderer.info.tris,
      mainCount: mainList.length,
      shadCount: shadList.length,
      fxMain,
      fxShad,
      fxStats: { ...App.fx.stats },
      fxGroupChildren: App.fx.group.children.length,
      shield: me.shield,
      held: me.held,
      heldN: me.heldN,
      crewGearOk: Object.values(me.items).every(Boolean),
      orbitVisible: (App.fx.pool.loofah || []).filter((m) => m.visible && Math.hypot(m.position.x - me.x, m.position.z - me.z) < 2.2).length,
      liveCount: r.items.live.length,
      liveProj,
    };
  });
}

export const tests = [
  {
    name: 'w2-b05 m3 seed 6 guard, throw, block, camera turn, rear view, and injected rival stress',
    async run(t) {
      await t.waitIdle(12000);
      const maxD = t.viewport === 'mobile' ? 120 : 200;
      const maxT = t.viewport === 'mobile' ? 120000 : 450000;

      // Exact m3 Bathhouse Row pose: seed 6, Trail Shredders, 200 steps (+1 step clean baseline at identical clock & camera pose)
      await t.game('act', 'clock', 1);
      await t.game('newGame', { track: 'bathhouse-row', team: 'trail-shredders', paused: true, seed: 6 });
      await t.game('step', 201);
      await t.waitIdle(8000);
      await t.page.evaluate(() => { window.TR_APP.App.cam.snap(); });
      await t.waitFrames(2);
      const clean = await sampleRender(t.page);
      t.log('clean baseline', JSON.stringify(clean));
      t.expect(clean.draws <= maxD, `clean baseline draws ${clean.draws} <= ${maxD} (${clean.tier})`);
      t.expect(clean.tris <= maxT, `clean baseline tris ${clean.tris} <= ${maxT} (${clean.tier})`);
      t.equal(clean.fxMain.includes('fx-lit'), false, 'clean baseline has 0 fx-lit draws');

      // 1. Activate 3-layer Loofah guard at the exact same tick-201 fixed pose -> <= +1 color draw, 0 extra shadow draws
      await t.game('newGame', { track: 'bathhouse-row', team: 'trail-shredders', paused: true, seed: 6 });
      await t.game('step', 200);
      await t.waitIdle(8000);
      await t.game('setState', { kart: { held: 'loofah' } });
      await t.game('act', 'input', { steer: 0, push: 0, brake: false, hop: false, item: true });
      await t.game('step', 1);
      await t.game('act', 'input', null);
      await t.page.evaluate(() => { window.TR_APP.App.cam.snap(); });
      await t.waitFrames(2);
      const guard3 = await sampleRender(t.page);
      t.log('guard3', JSON.stringify(guard3));
      await saveShot(t, 'w2-b05-m3-guard3');
      t.equal(guard3.shield, 3, '3 guard layers active');
      t.equal(guard3.heldN, 3, 'heldN matches 3');
      t.equal(guard3.orbitVisible, 3, '3 orbiting loofahs around player');
      t.equal(guard3.fxStats.litSubmitted, 3, '3 loofah layers submitted in fx-lit');
      t.equal(guard3.fxMain.filter((n) => n === 'fx-lit').length, 1, 'all 3 guard layers draw in 1 fx-lit call');
      t.equal(guard3.fxShad.length, clean.fxShad.length, 'guard adds 0 shadow draws');
      t.expect(guard3.draws - clean.draws <= 1, `3-layer guard adds <= 1 draw (${clean.draws} -> ${guard3.draws})`);
      t.expect(guard3.draws <= maxD && guard3.tris <= maxT, `guard3 within ${guard3.tier} caps (${guard3.draws} draws, ${guard3.tris} tris)`);
      await t.game('act', 'clock', null);

      // 2. Fling 1 loofah -> thrown piece visible on departure, 2 orbiting + 1 flung still = 1 fx-lit draw
      await t.game('act', 'input', { steer: 0, push: 0, brake: false, hop: false, item: true });
      await t.game('step', 1);
      await t.game('act', 'input', null);
      await t.game('step', 4);
      await t.waitFrames(2);
      const flung = await sampleRender(t.page);
      t.log('flung', JSON.stringify(flung));
      await saveShot(t, 'w2-b05-m3-fling');
      t.equal(flung.shield, 2, '2 guard layers remain after fling');
      t.equal(flung.heldN, 2, 'heldN matches 2');
      t.equal(flung.liveProj.filter((o) => o.loofah).length, 1, '1 flung loofah live');
      const [nx, ny, nz] = flung.liveProj.find((o) => o.loofah).ndc;
      t.expect(Math.abs(nx) <= 1 && Math.abs(ny) <= 1 && nz >= -1 && nz <= 1, `flung loofah projects inside camera [${nx},${ny},${nz}]`);
      t.equal(flung.fxMain.filter((n) => n === 'fx-lit').length, 1, 'guard + flung loofah share 1 fx-lit call');
      t.expect(flung.fxStats.litSubmitted >= 3, '2 orbiting + 1 flung submitted in batch');

      // 3. Block another hit -> guard drops 2 -> 1, crew gear untouched
      const blocked = await t.game('act', 'hit', 4);
      await t.waitFrames(2);
      const afterBlock = await sampleRender(t.page);
      t.log('afterBlock', JSON.stringify(afterBlock));
      t.equal(blocked, false, 'second layer absorbs hit');
      t.equal(afterBlock.shield, 1, '1 guard layer left after block');
      t.equal(afterBlock.heldN, 1, 'heldN matches 1');
      t.equal(afterBlock.crewGearOk, true, 'all 4 crew gear articles intact');

      // 4. Turn camera 180° away from player & projectiles -> fx-lit culls to 0 draws
      await t.page.evaluate(() => {
        const { App } = window.TR_APP, me = App.race.karts[App.race.player];
        const fx = Math.sin(me.yaw), fz = Math.cos(me.yaw);
        __game.act('camAt', [me.x - fx * 12, me.y + 3.4, me.z - fz * 12], [me.x - fx * 45, me.y + 1.0, me.z - fz * 45]);
      });
      await t.waitFrames(2);
      const turnedAway = await sampleRender(t.page);
      t.log('turnedAway', JSON.stringify(turnedAway));
      t.equal(turnedAway.fxStats.litSubmitted, 0, 'off-camera guard/throw submits 0 lit items');
      t.equal(turnedAway.fxMain.includes('fx-lit'), false, 'fx-lit omitted when pieces leave camera');

      // Turn camera back to chase view -> immediate re-entry with zero disappearance
      await t.game('act', 'camAt', null);
      await t.waitFrames(2);
      const returned = await sampleRender(t.page);
      t.expect(returned.fxStats.litSubmitted >= 1 && returned.fxMain.includes('fx-lit'), 'pieces reappear immediately on camera return');

      // 5. Rear view (KeyC) with an incoming rival duck behind the player -> visible on entry, within caps
      await t.page.evaluate(() => {
        const { App } = window.TR_APP, r = App.race, me = r.karts[r.player];
        const fx = Math.sin(me.yaw), fz = Math.cos(me.yaw);
        r.items.live.push({
          id: 8801, type: 'duck', owner: (me.id + 1) % r.karts.length, target: me.id,
          s: App.track.wrapS(me.s - 8), d: me.d,
          x: me.x - fx * 8, y: me.y + 0.4, z: me.z - fz * 8, v: 30, ttl: 6, t: 0.2,
        });
      });
      await t.page.keyboard.down('KeyC');
      await t.waitFrames(3);
      const rear = await sampleRender(t.page);
      await saveShot(t, 'w2-b05-m3-rear-incoming');
      await t.page.keyboard.up('KeyC');
      // Snap ChaseCam back to settled forward view after KeyC release
      await t.page.evaluate(() => { window.TR_APP.App.cam.snap(); });
      t.log('rearIncoming', JSON.stringify(rear));
      t.expect(rear.fxMain.includes('fx-lit') && rear.fxStats.litSubmitted >= 2, 'incoming rear threat visible in rear view');
      t.expect(rear.draws <= maxD && rear.tris <= maxT, `rear view within ${rear.tier} caps (${rear.draws} draws, ${rear.tris} tris)`);

      // 6. [INJECTED STRESS] Simultaneous multi-rival guards, ducks, soaps, bombs, slicks, globes, and particles
      await t.page.evaluate(() => {
        const { App } = window.TR_APP, r = App.race, me = r.karts[r.player];
        const fx = Math.sin(me.yaw), fz = Math.cos(me.yaw), rx = -fz, rz = fx;
        for (const k of r.karts) { k.shield = 3; k.bubbleT = 2.5; }
        r.items.live.push(
          { id: 9101, type: 'duck', owner: 1, target: me.id, s: App.track.wrapS(me.s + 7), d: 0, x: me.x + fx * 7 + rx * 1.4, y: me.y + 0.4, z: me.z + fz * 7 + rz * 1.4, v: 30, ttl: 8, t: 0.2 },
          { id: 9102, type: 'soap', owner: 2, x: me.x + fx * 6 - rx * 1.5, y: me.y + 0.3, z: me.z + fz * 6 - rz * 1.5, vx: fx * 20, vz: fz * 20, s: me.s + 6, bounces: 0, ttl: 6, t: 0.2 },
          { id: 9103, type: 'bombArc', owner: 3, x: me.x + fx * 9, y: me.y + 1.8, z: me.z + fz * 9, vx: fx * 15, vz: fz * 15, vy: 2, s: me.s + 9, ttl: 2, t: 0.2 },
          { id: 9104, type: 'slick', owner: 4, x: me.x + fx * 11, y: me.y, z: me.z + fz * 11, s: me.s + 11, ttl: 15, arm: 0, t: 1.0 },
        );
        App.fx.burst(me.x, me.y + 1.0, me.z, 24, [0.6, 0.85, 1], { speed: 2.5, up: 3, size: 0.2, life: 1.0 });
      });
      await t.waitFrames(2);
      const stress = await sampleRender(t.page);
      t.log('[injected stress] peak', JSON.stringify(stress));
      await saveShot(t, 'w2-b05-m3-stress-peak');
      t.equal(stress.fxMain.filter((n) => n === 'fx-lit').length, 1, '[injected stress] all 24+ lit guards & projectiles share 1 fx-lit draw');
      t.equal(stress.fxMain.filter((n) => n === 'fx-slick').length, 1, '[injected stress] slicks share 1 fx-slick InstancedMesh draw');
      t.equal(stress.fxMain.filter((n) => n === 'fx-globe').length, 1, '[injected stress] globes share 1 fx-globe InstancedMesh draw');
      t.expect(stress.draws <= maxD, `[injected stress] peak draws ${stress.draws} <= ${maxD} (${stress.tier})`);
      t.expect(stress.tris <= maxT, `[injected stress] peak tris ${stress.tris} <= ${maxT} (${stress.tier})`);
    },
  },
  {
    name: 'w2-b05 ordinary moving race near pickups, 320x568 Engine Six grid, and desktop High tier ceiling',
    async run(t) {
      await t.waitIdle(12000);
      const maxD = t.viewport === 'mobile' ? 120 : 200;
      const maxT = t.viewport === 'mobile' ? 120000 : 450000;

      // 1. [ORDINARY RACING] Moving field on Bathhouse Row seed 6 through real pickups
      await t.game('newGame', { track: 'bathhouse-row', team: 'trail-shredders', paused: true, seed: 6, autoplay: true });
      await t.game('step', 60 * 14);
      await t.waitFrames(3);
      const ordinary = await sampleRender(t.page);
      t.log('[ordinary racing] mid-pack near pickups', JSON.stringify(ordinary));
      await saveShot(t, 'w2-b05-ordinary-racing');
      t.expect(ordinary.draws <= maxD, `[ordinary racing] draws ${ordinary.draws} <= ${maxD} (${ordinary.tier})`);
      t.expect(ordinary.tris <= maxT, `[ordinary racing] tris ${ordinary.tris} <= ${maxT} (${ordinary.tier})`);

      // 2. [MOBILE 320x568 GRID] Reproduce w1-b02 Engine Six 320x568 70-tick Low grid (clean + guard3 + particles)
      if (t.viewport === 'mobile') {
        const origVp = t.page.viewportSize();
        await t.page.setViewportSize({ width: 320, height: 568 });
        await t.game('newGame', { track: 'bathhouse-row', seed: 42, classId: 'soak', team: 'engine-six', laps: 1, paused: true });
        await t.game('act', 'input', { steer: 0, push: 0 });
        await t.game('act', 'skipCountdown');
        await t.game('step', 70);
        await t.waitFrames(2);
        const gridClean = await sampleRender(t.page);
        t.log('[320x568 Engine Six grid] clean', JSON.stringify(gridClean));
        t.expect(gridClean.draws <= 120, `320x568 Engine Six clean draws ${gridClean.draws} <= 120`);
        t.expect(gridClean.tris <= 120000, `320x568 Engine Six clean tris ${gridClean.tris} <= 120000`);

        await t.game('setState', { kart: { held: 'loofah' } });
        await t.game('act', 'input', { steer: 0, push: 0, brake: false, hop: false, item: true });
        await t.game('step', 1);
        await t.game('act', 'input', null);
        await t.page.evaluate(() => {
          const me = TR_APP.App.race.karts[TR_APP.App.race.player];
          TR_APP.App.fx.burst(me.x, me.y + 1.0, me.z, 16, [0.6, 0.85, 1], { speed: 2, up: 3, size: 0.2, life: 1.0 });
        });
        await t.waitFrames(2);
        const gridGuard = await sampleRender(t.page);
        t.log('[320x568 Engine Six grid] + guard3 + particles', JSON.stringify(gridGuard));
        await saveShot(t, 'w2-b05-grid-320x568');
        t.expect(gridGuard.draws <= 120, `320x568 Engine Six + guard3 + particles draws ${gridGuard.draws} <= 120`);
        t.expect(gridGuard.tris <= 120000, `320x568 Engine Six + guard3 + particles tris ${gridGuard.tris} <= 120000`);
        await t.page.setViewportSize(origVp);
      }

      // 3. [DESKTOP HIGH TIER] Fresh High-tier boot on m3 seed 6 with guard + simultaneous rival stress (<= 220 draws / <= 1.6M tris)
      if (t.viewport === 'desktop') {
        const ctx = t.page.context();
        const page2 = await ctx.newPage();
        await page2.setViewportSize(t.page.viewportSize());
        await page2.addInitScript(() => {
          localStorage.setItem('hsg-tub-rally-v1', JSON.stringify({ v: 1, settings: { quality: 'high', sound: false, music: false, seenIntro: true } }));
        });
        await page2.goto(t.page.url(), { waitUntil: 'domcontentloaded' });
        await page2.waitForFunction(() => window.__game && window.__game.getState().scene === 'title', { timeout: 20000 });
        await page2.evaluate(async () => {
          await __game.newGame({ track: 'bathhouse-row', team: 'trail-shredders', paused: true, seed: 6 });
          __game.step(200);
          const { App } = window.TR_APP, r = App.race, me = r.karts[r.player];
          const fx = Math.sin(me.yaw), fz = Math.cos(me.yaw);
          for (const k of r.karts) { k.shield = 3; k.bubbleT = 2.5; }
          r.items.live.push(
            { id: 9201, type: 'duck', owner: 1, target: me.id, s: App.track.wrapS(me.s + 7), d: 0, x: me.x + fx * 7, y: me.y + 0.4, z: me.z + fz * 7, v: 30, ttl: 8, t: 0.2 },
            { id: 9202, type: 'slick', owner: 2, x: me.x + fx * 11, y: me.y, z: me.z + fz * 11, s: me.s + 11, ttl: 15, arm: 0, t: 1.0 },
          );
          App.fx.burst(me.x, me.y + 1.0, me.z, 24, [0.6, 0.85, 1], { speed: 2.5, up: 3, size: 0.2, life: 1.0 });
        });
        await page2.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
        const hi = await sampleRender(page2);
        const dir = path.join(SHOT_DIR, 'desktop');
        fs.mkdirSync(dir, { recursive: true });
        await page2.screenshot({ path: path.join(dir, 'w2-b05-high-stress.png') });
        await page2.close();
        t.log('[injected stress] High tier peak', JSON.stringify(hi));
        t.equal(hi.tier, 'high', 'boots cleanly into High tier');
        t.equal(hi.fxMain.filter((n) => n === 'fx-lit').length, 1, 'High tier batches all lit items into 1 draw');
        t.expect(hi.draws <= 220, `High tier peak draws ${hi.draws} <= 220`);
        t.expect(hi.tris <= 1600000, `High tier peak tris ${hi.tris} <= 1600000`);
      }
    },
  },
];
