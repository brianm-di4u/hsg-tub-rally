// W2-B04 (W3-S4-01 / W3-S1-10 / W3-S3-10 / W3-S5-02): Independent dual-camera culling, off-screen caster preservation, heightOnly/nearRail savings, live advancing pack, and Low/Medium/High budgets.
import fs from 'node:fs';
import path from 'node:path';

const SHOT_DIR = path.resolve(process.env.HSG_WORKSPACE || path.resolve(process.cwd(), '..', '..'),
  '_game_pipeline/runs/hsg-tub-rally-deep-1212/wf-7/wave-2-suites/w2-b04');

async function saveShot(t, name) {
  const dir = path.join(SHOT_DIR, t.viewport);
  fs.mkdirSync(dir, { recursive: true });
  await t.page.screenshot({ path: path.join(dir, `${name}.png`) });
}

export const tests = [
  {
    name: 'w2-b04 dual-camera crew culling on m0 hairpin and off-screen caster preservation',
    async run(t) {
      await t.waitIdle(8000);
      // Reproduce exact m0 graybox hairpin pose: seed 7, 440 forward, teleport 400, 90 forward, 40 steer+hop
      await t.game('newGame', { track: 'graybox', team: 'engine-six', classId: 'soak', paused: true, seed: 7 });
      await t.game('act', 'input', { steer: 0, push: 1, brake: false, hop: false });
      await t.game('step', 440);
      await t.game('act', 'teleport', 400, 0);
      await t.game('step', 90);
      await t.game('act', 'input', { steer: 1, push: 1, brake: false, hop: true });
      await t.game('step', 40);
      await t.waitFrames(3);
      await saveShot(t, 'w2-b04-m0-hairpin');

      const cull = await t.page.evaluate(async () => {
        const { App } = window.TR_APP;
        const pi = App.race.player, ri = pi === 0 ? 1 : 0;
        const mainCam = App.renderer.camera, shadCam = App.shadow?.cam || null;
        const counts = App.views.map(() => ({ mainBody: 0, mainWater: 0, shadowBody: 0 }));
        const origs = App.views.map((v) => [v.mesh.onBeforeRender, v.water.onBeforeRender]);
        App.views.forEach((v, i) => {
          v.mesh.onBeforeRender = (r, s, c) => {
            if (c === mainCam) counts[i].mainBody++;
            else if (c === shadCam) counts[i].shadowBody++;
          };
          v.water.onBeforeRender = (r, s, c) => {
            if (c === mainCam) counts[i].mainWater++;
          };
        });
        // Count track.surface() calls during 2 held frames (contact cache + nearRail guard should hit 0)
        const origSurf = App.track.surface.bind(App.track);
        let heldSurfaceCalls = 0;
        App.track.surface = (...a) => { heldSurfaceCalls++; return origSurf(...a); };

        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const snap = counts.map((c) => ({ ...c }));
        const surfAfterHeld = heldSurfaceCalls;

        // Off-screen shadow caster check (when sun shadows are enabled): place rival behind chase camera yet inside shadow frustum
        let offscreenShadow = null;
        if (shadCam) {
          const hero = App.race.karts[pi], rv = App.race.karts[ri];
          const saved = { x: rv.x, y: rv.y, z: rv.z, s: rv.s, d: rv.d };
          const bx = hero.x - Math.sin(hero.yaw) * 14, bz = hero.z - Math.cos(hero.yaw) * 14;
          rv.x = bx; rv.z = bz; rv.y = App.track.heightOnly(bx, bz, hero.s); rv.s = hero.s;
          if (App.prev[ri]) Object.assign(App.prev[ri], { x: rv.x, y: rv.y, z: rv.z });
          counts[ri].mainBody = counts[ri].shadowBody = 0;
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          offscreenShadow = { mainBody: counts[ri].mainBody, shadowBody: counts[ri].shadowBody };
          Object.assign(rv, saved);
          if (App.prev[ri]) Object.assign(App.prev[ri], { x: saved.x, y: saved.y, z: saved.z });
        }

        App.track.surface = origSurf;
        App.views.forEach((v, i) => { v.mesh.onBeforeRender = origs[i][0]; v.water.onBeforeRender = origs[i][1]; });
        const remotes = snap.filter((_, i) => i !== pi);
        const remoteMainBody = remotes.reduce((s, c) => s + c.mainBody, 0);
        const remoteMainWater = remotes.reduce((s, c) => s + c.mainWater, 0);
        const remoteShadow = remotes.reduce((s, c) => s + c.shadowBody, 0);
        return {
          pi, hero: snap[pi], remoteMainBody, remoteMainWater, remoteShadow,
          heldSurfaceCalls: surfAfterHeld,
          offscreenShadow,
          draws: App.renderer.info.draws, tris: App.renderer.info.tris, tier: App.tier,
        };
      });
      t.log('hairpinCull', JSON.stringify(cull));
      t.expect(cull.hero.mainBody >= 1 && cull.hero.mainWater >= 1, 'hero renders body and water in main camera');
      t.equal(cull.remoteMainBody, 0, 'all 7 remote rivals submit 0 off-volume bodies to main camera');
      t.equal(cull.remoteMainWater, 0, 'all 7 remote rivals submit 0 off-volume water sheets to main camera');
      t.equal(cull.remoteShadow, 0, 'all 7 remote rivals submit 0 off-volume depth passes to shadow camera');
      t.equal(cull.heldSurfaceCalls, 0, 'contact cache and nearRail guard avoid redundant track.surface() calls on held frames');
      if (cull.offscreenShadow) {
        t.equal(cull.offscreenShadow.mainBody, 0, 'behind-camera rival is culled from main camera');
        t.expect(cull.offscreenShadow.shadowBody >= 1, 'behind-camera rival inside sun frustum still casts shadow (CD-WF3-16)');
      }
    },
  },
  {
    name: 'w2-b04 live advancing pack, rear view, mirror, and integrated Low/Medium/High budgets',
    async run(t) {
      await t.waitIdle(8000);
      const courses = [
        { mode: 'quick', track: 'bathhouse-row' },
        { mode: 'quick', track: 'park-avenue' },
        { mode: 'battle', track: 'hill-wheatley' },
      ];
      const maxD = t.viewport === 'mobile' ? 120 : 200;
      const maxT = t.viewport === 'mobile' ? 120000 : 450000;

      for (const c of courses) {
        await t.game('newGame', { ...c, team: 'engine-six', classId: 'soak', paused: true, seed: 42 });
        await t.game('act', 'input', { steer: 0, push: 0, brake: false, hop: false });
        await t.game('step', 200);
        await t.game('act', 'input', { steer: 0, push: 1, brake: false, hop: false });
        await t.game('step', 90);
        await t.waitFrames(3);
        const st = await t.page.evaluate(() => {
          const { App } = window.TR_APP;
          const me = App.race.karts[App.race.player];
          return {
            track: App.track.id, tier: App.tier, draws: App.renderer.info.draws, tris: App.renderer.info.tris,
            w: App.renderer.size.w, h: App.renderer.size.h,
            sceneW: App.renderer.sceneSize.w, sceneH: App.renderer.sceneSize.h,
            s: +me.s.toFixed(2),
          };
        });
        t.log('live', JSON.stringify(st));
        t.expect(st.draws <= maxD, `${c.track} (${st.tier}) draws ${st.draws} <= ${maxD}`);
        t.expect(st.tris <= maxT, `${c.track} (${st.tier}) tris ${st.tris} <= ${maxT}`);

        if (c.track === 'bathhouse-row') {
          await saveShot(t, 'w2-b04-live-row-pack');
          // Rear view check via KeyC: verify draws stay within cap and rivals behind render cleanly
          await t.page.keyboard.down('KeyC');
          await t.waitFrames(4);
          await saveShot(t, 'w2-b04-live-row-rear');
          const rearSt = await t.page.evaluate(() => ({ draws: window.TR_APP.App.renderer.info.draws, tris: window.TR_APP.App.renderer.info.tris }));
          await t.page.keyboard.up('KeyC');
          t.expect(rearSt.draws <= maxD && rearSt.tris <= maxT, `rear view within caps (${rearSt.draws} draws, ${rearSt.tris} tris)`);
          await t.game('act', 'input', { steer: 0, push: 0, brake: false, hop: false });
        }
      }

      // Desktop High tier check on fresh boot (<= 220 draws / <= 1,600,000 tris including 2048 shadow + AO)
      if (t.viewport === 'desktop') {
        const ctx = t.page.context();
        const page2 = await ctx.newPage();
        await page2.setViewportSize(t.page.viewportSize());
        await page2.addInitScript(() => {
          localStorage.setItem('hsg-tub-rally-v1', JSON.stringify({ v: 1, settings: { quality: 'high', sound: false, music: false } }));
        });
        await page2.goto(t.page.url(), { waitUntil: 'domcontentloaded' });
        await page2.waitForFunction(() => window.__game && window.__game.getState().scene === 'title', { timeout: 20000 });
        await page2.evaluate(() => window.__game.newGame({ track: 'bathhouse-row', team: 'engine-six', classId: 'soak', paused: true, seed: 42 }));
        await page2.waitForFunction(() => window.__game.getState().scene === 'race', { timeout: 20000 });
        await page2.evaluate(() => { window.__game.step(290); });
        await page2.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r)))));
        const hi = await page2.evaluate(() => {
          const { App } = window.TR_APP;
          return { tier: App.tier, builtTier: App.builtTier || App.tier, draws: App.renderer.info.draws, tris: App.renderer.info.tris, ssao: !!App.renderer.ssao };
        });
        await page2.close();
        t.log('highTier', JSON.stringify(hi));
        t.equal(hi.tier, 'high', 'desktop boots cleanly into High tier');
        t.expect(hi.draws <= 220, `High tier draws ${hi.draws} <= 220`);
        t.expect(hi.tris <= 1600000, `High tier tris ${hi.tris} <= 1600000`);
      }
    },
  },
];
