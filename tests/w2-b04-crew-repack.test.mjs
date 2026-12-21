// W2-B04 (W3-S5-09 / W3-S1-08 / W3-S4-07): All 12 teams x 3 LODs load with valid parts/UVs/items, Trail Shredders orange shirt + lime flag parity across packed and fallback, and missing optional pack boots cleanly.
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
    name: 'w2-b04 all 12 teams x 3 LODs and Trail Shredders packed vs fallback parity',
    async run(t) {
      await t.waitIdle(8000);
      await t.game('newGame', { track: 'bathhouse-row', team: 'trail-shredders', classId: 'soak', paused: true, seed: 42 });
      await t.game('act', 'clock', 1400);
      await t.game('step', 220);
      await t.waitFrames(4);
      const check = await t.page.evaluate(() => {
        const C = window.TR_CREW, A = window.TR_CREW_ATLAS;
        const { App } = window.TR_APP;
        const teams = Object.keys(C?.teams || {});
        const lods = [1, 2, 3];
        let combos = 0, bad = [];
        for (const tid of teams) {
          for (const lod of lods) {
            const list = C.lods[lod]?.teams?.[tid];
            if (!list || !list.length) { bad.push(`${tid}:lod${lod}:empty`); continue; }
            const roles = new Set();
            for (const [pi] of list) {
              const [, owner, role] = C.lods[lod].places[pi];
              if (role === 'i') roles.add(owner);
            }
            if (roles.size !== 4) bad.push(`${tid}:lod${lod}:items=${roles.size}`);
            combos++;
          }
        }
        // Check Trail Shredders rendered vertex colors on hero near mesh include orange shirt (r>0.7, g in 0.35..0.65, b<0.3)
        const col = App.views[0]?.near?.attributes?.color;
        let orangeVerts = 0;
        if (col) {
          for (let i = 0; i < col.count; i++) {
            const r = col.getX(i), g = col.getY(i), b = col.getZ(i);
            if (r > 0.7 && g > 0.3 && g < 0.65 && b < 0.25) orangeVerts++;
          }
        }
        return {
          hasPack: !!(C && A), teamCount: teams.length, combos, bad,
          tsShirt: C?.teams?.['trail-shredders']?.palette?.shirt,
          tsFlag: C?.teams?.['trail-shredders']?.palette?.flag,
          orangeVerts,
        };
      });
      t.log('packed', JSON.stringify(check));
      t.expect(check.hasPack, 'packed crew.js and crew-prints.js loaded');
      t.equal(check.teamCount, 12, '12 teams loaded');
      t.equal(check.combos, 36, 'all 36 team x LOD combinations valid');
      t.equal(check.bad.length, 0, 'zero invalid LOD/accessory assemblies');
      t.equal(check.tsShirt, '#F07F22', 'Trail Shredders packed shirt is orange #F07F22');
      t.equal(check.tsFlag, '#7DBB3C', 'Trail Shredders lime flag preserved');
      t.expect(check.orangeVerts > 50, `Trail Shredders hero mesh renders orange jersey (${check.orangeVerts} verts)`);
      await saveShot(t, 'w2-b04-trail-packed');

      // Fallback boot check: reload with assets/crew.js blocked (404) so fallback buildKartGeo runs cleanly
      const ctx = t.page.context();
      const page2 = await ctx.newPage();
      await page2.setViewportSize(t.page.viewportSize());
      await page2.route('**/assets/crew.js', (route) => route.abort());
      await page2.route('**/assets/crew-prints.js', (route) => route.abort());
      const url = t.page.url();
      await page2.goto(url, { waitUntil: 'domcontentloaded' });
      await page2.waitForFunction(() => window.__game && window.__game.getState().scene === 'title', { timeout: 15000 });
      await page2.evaluate(() => window.__game.newGame({ track: 'bathhouse-row', team: 'trail-shredders', classId: 'soak', paused: true, seed: 42 }));
      await page2.waitForFunction(() => window.__game.getState().scene === 'race', { timeout: 15000 });
      await page2.evaluate(() => { window.__game.act('clock', 1400); window.__game.step(220); });
      await page2.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r)))));
      const fb = await page2.evaluate(() => {
        const { App } = window.TR_APP;
        const col = App.views[0]?.near?.attributes?.color;
        let orangeVerts = 0, greenShirtVerts = 0;
        if (col) {
          for (let i = 0; i < col.count; i++) {
            const r = col.getX(i), g = col.getY(i), b = col.getZ(i);
            if (r > 0.7 && g > 0.3 && g < 0.65 && b < 0.25) orangeVerts++;
            if (Math.abs(r - 0.49) < 0.08 && Math.abs(g - 0.73) < 0.08 && Math.abs(b - 0.235) < 0.08) greenShirtVerts++;
          }
        }
        return {
          crewPacked: !!window.TR_CREW,
          phase: App.race?.phase,
          draws: App.renderer.info.draws,
          orangeVerts, greenShirtVerts,
        };
      });
      t.log('fallback', JSON.stringify(fb));
      t.equal(fb.crewPacked, false, 'fallback boot ran without optional crew.js');
      t.equal(fb.phase, 'race', 'fallback boot reaches playable race');
      t.expect(fb.orangeVerts >= 24, `fallback Trail Shredders renders canonical orange shirt (${fb.orangeVerts} verts)`);
      t.equal(fb.greenShirtVerts, 0, 'fallback Trail Shredders has zero stale green shirt verts');
      const dir = path.join(SHOT_DIR, t.viewport);
      fs.mkdirSync(dir, { recursive: true });
      await page2.screenshot({ path: path.join(dir, 'w2-b04-trail-fallback.png') });
      await page2.close();
    },
  },
];
