// W2-B04 (W3-S3-05 / W3-S4-02): Shared commercial floor schedule, grounded doorways, Low UV match, and <=75,262 Medium Row commercial tris.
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
    name: 'w2-b04 commercial storefronts across tiers, Bathhouse Row, Park Ave dusk, and Plaza',
    async run(t) {
      await t.waitIdle(8000);
      // 1. Bathhouse Row (daylight): inspect mesh family tris/draws and Low UV band alignment
      await t.game('newGame', { track: 'bathhouse-row', team: 'engine-six', classId: 'soak', paused: true, seed: 42 });
      await t.game('act', 'clock', 1400);
      await t.game('step', 200);
      await t.game('act', 'input', { steer: 0, push: 1, brake: false, hop: false });
      await t.game('step', 100);
      await t.waitFrames(4);
      const rowStats = await t.page.evaluate(() => {
        const { App } = window.TR_APP;
        const fam = {};
        let upperLowStoreRepeatBugs = 0;
        App.world.traverse((o) => {
          if (!o.isMesh || !o.geometry) return;
          const base = (o.name || '').split('#')[0];
          if (/^(kitwall|kittrim|kitglass|bldg|facade:)/.test(base)) {
            const tris = o.geometry.index ? o.geometry.index.count / 3 : o.geometry.attributes.position.count / 3;
            (fam[base] ||= { draws: 0, tris: 0 }).draws++;
            fam[base].tris += tris;
          }
          // On Low, facade:store* must not repeat ground-floor v < 0.50 on upper storeys (> local deck + 4.35 m)
          if (base.startsWith('facade:store') && o.geometry.attributes.uv) {
            const pos = o.geometry.attributes.position, uv = o.geometry.attributes.uv;
            for (let i = 0; i < pos.count; i += 3) {
              const cx = (pos.getX(i) + pos.getX(i + 1) + pos.getX(i + 2)) / 3;
              const cz = (pos.getZ(i) + pos.getZ(i + 1) + pos.getZ(i + 2)) / 3;
              const yMin = Math.min(pos.getY(i), pos.getY(i + 1), pos.getY(i + 2));
              const vMin = Math.min(uv.getY(i), uv.getY(i + 1), uv.getY(i + 2));
              const sf = App.track.surface(cx, cz);
              const localDeck = sf.verge === 1 ? App.track.heightAt(sf.c, (Math.sign(sf.d) || 1) * sf.w) + 0.16 : sf.h;
              if (yMin > localDeck + 4.35 && vMin < 0.50) upperLowStoreRepeatBugs++;
            }
          }
        });
        const kitTotal = ['kitwall', 'kittrim', 'kitglass', 'bldg'].reduce((s, k) => s + (fam[k]?.tris || 0), 0);
        // Frame the long right-hand commercial row near Gangster Museum / Lauray's (s≈60..95)
        const c = App.track.at(75);
        return {
          tier: App.tier, draws: App.renderer.info.draws, tris: App.renderer.info.tris,
          fam, kitTotal, upperLowStoreRepeatBugs,
          camFront: [c.x + c.tz * 2, c.y + 2.2, c.z - c.tx * 2],
          tgtFront: [c.x - c.tz * 11, c.y + 3.2, c.z + c.tx * 11],
          camReturn: [c.x - c.tz * 4 + c.tx * 16, c.y + 2.2, c.z + c.tx * 4 + c.tz * 16],
          tgtReturn: [c.x - c.tz * 12, c.y + 3.0, c.z + c.tx * 12],
        };
      });
      t.log('rowStats', JSON.stringify({ tier: rowStats.tier, draws: rowStats.draws, tris: rowStats.tris, kitTotal: rowStats.kitTotal, fam: rowStats.fam, upperLowStoreRepeatBugs: rowStats.upperLowStoreRepeatBugs }));
      if (t.viewport === 'desktop') {
        t.expect(rowStats.kitTotal <= 75262, `Medium Row commercial geometry ${rowStats.kitTotal} tris <= 75262`);
        t.expect(rowStats.draws <= 200 && rowStats.tris <= 450000, `Medium Row within 200 draws / 450k tris (${rowStats.draws} / ${rowStats.tris})`);
      } else {
        t.equal(rowStats.upperLowStoreRepeatBugs, 0, 'Low commercial upper storeys never repeat ground shop UV v<0.50');
        t.expect(rowStats.draws <= 120 && rowStats.tris <= 120000, `Low Row within 120 draws / 120k tris (${rowStats.draws} / ${rowStats.tris})`);
      }
      await t.game('act', 'camAt', rowStats.camFront, rowStats.tgtFront);
      await t.waitFrames(4);
      await saveShot(t, 'w2-b04-row-storefront-front');
      await t.game('act', 'camAt', rowStats.camReturn, rowStats.tgtReturn);
      await t.waitFrames(4);
      await saveShot(t, 'w2-b04-row-storefront-return');
      await t.game('act', 'camAt', null);
      await t.game('act', 'input', { steer: 0, push: 0, brake: false, hop: false });

      // 2. Park Avenue (dusk): verify commercial fronts + neon + crowd
      await t.game('newGame', { track: 'park-avenue', team: 'engine-six', classId: 'soak', paused: true, seed: 42 });
      await t.game('act', 'clock', 1400);
      await t.game('step', 240);
      await t.waitFrames(4);
      const parkStats = await t.page.evaluate(() => {
        const { App } = window.TR_APP;
        return { tier: App.tier, draws: App.renderer.info.draws, tris: App.renderer.info.tris };
      });
      t.log('parkStats', JSON.stringify(parkStats));
      t.expect(parkStats.draws <= (t.viewport === 'mobile' ? 120 : 200), `Park Ave draws ${parkStats.draws} within cap`);
      t.expect(parkStats.tris <= (t.viewport === 'mobile' ? 120000 : 450000), `Park Ave tris ${parkStats.tris} within cap`);
      await saveShot(t, 'w2-b04-park-storefront-dusk');

      // 3. Hill Wheatley Plaza: verify far plaza commercial front across tiers
      await t.game('newGame', { mode: 'battle', track: 'hill-wheatley', team: 'engine-six', classId: 'soak', paused: true, seed: 42 });
      await t.game('act', 'clock', 1400);
      await t.game('step', 220);
      await t.waitFrames(4);
      const plazaStats = await t.page.evaluate(() => {
        const { App } = window.TR_APP;
        return { tier: App.tier, draws: App.renderer.info.draws, tris: App.renderer.info.tris };
      });
      t.log('plazaStats', JSON.stringify(plazaStats));
      await saveShot(t, 'w2-b04-plaza-storefront');
    },
  },
];
