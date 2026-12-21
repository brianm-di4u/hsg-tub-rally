// W2-B04 (W3-S3-06 / W3-S4-03): Conifer interlock, canopy-only instanced fade, and slope-grounded Ridge benches.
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
    name: 'w2-b04 ridge conifers, fade separation and slope benches',
    async run(t) {
      await t.waitIdle(8000);
      for (const trackId of ['sunset-ridge', 'goat-rock-gulpha']) {
        await t.game('newGame', { track: trackId, team: 'engine-six', classId: 'soak', paused: true, seed: 42 });
        await t.game('act', 'clock', 1400);
        await t.game('step', 200);
        await t.game('act', 'input', { steer: 0, push: 1, brake: false, hop: false });
        await t.game('step', 125);
        await t.waitFrames(4);
        const info = await t.page.evaluate(() => {
          const { App } = window.TR_APP;
          const flora = [], nonFloraNearFade = [];
          let benchCount = 0;
          for (const p of App.track.json.props || []) if (p.type === 'bench') benchCount++;
          App.world.traverse((o) => {
            if (o.isInstancedMesh) {
              const nf = 'NEAR_FADE' in (o.material?.defines || {});
              if (o.name.startsWith('flora:')) flora.push({ name: o.name, count: o.count, nearFade: nf });
              else if (nf) nonFloraNearFade.push(o.name);
            }
          });
          return {
            flora, nonFloraNearFade, benchCount,
            tier: App.renderer.tier || App.tier,
            draws: App.renderer.info.draws, tris: App.renderer.info.tris,
          };
        });
        t.log(trackId, JSON.stringify(info));
        const kinds = info.flora.map((f) => f.name);
        t.expect(kinds.includes('flora:pine') && kinds.includes('flora:spruce'), `${trackId} retains both pine and spruce instanced kinds`);
        t.expect(info.flora.every((f) => f.nearFade), `${trackId} tree flora retain instanced canopy fade`);
        t.equal(info.nonFloraNearFade.length, 0, `${trackId} keeps instanced NEAR_FADE off crowds and ground dressing`);
        const maxD = t.viewport === 'mobile' ? 120 : 200;
        const maxT = t.viewport === 'mobile' ? 120000 : 450000;
        t.expect(info.draws <= maxD, `${trackId} draws ${info.draws} <= ${maxD}`);
        t.expect(info.tris <= maxT, `${trackId} tris ${info.tris} <= ${maxT}`);

        if (trackId === 'sunset-ridge') {
          await saveShot(t, 'w2-b04-sunset-chase');
          // Side view of start-area bench prop#488 (s≈3.9) from 7.5 m so both slope-grounded legs read crisply
          const b488 = await t.page.evaluate(() => {
            const { App } = window.TR_APP;
            const b = App.track.json.props.find((p) => p.type === 'bench');
            if (!b) return null;
            const sf = App.track.surface(b.x, b.z, b.s);
            return { x: b.x, y: sf.h, z: b.z, yaw: b.yaw };
          });
          if (b488) {
            const cy = Math.cos(b488.yaw), sy = Math.sin(b488.yaw);
            await t.game('act', 'camAt', [b488.x + 5.6 * cy + 5.0 * sy, b488.y + 1.4, b488.z - 5.6 * sy + 5.0 * cy], [b488.x, b488.y + 0.4, b488.z]);
            await t.waitFrames(4);
            await saveShot(t, 'w2-b04-sunset-bench-side');
            await t.game('act', 'camAt', null);
          }
          // Mirrored chase check on Sunset Ridge
          await t.game('setState', { mirror: true });
          await t.waitFrames(4);
          await saveShot(t, 'w2-b04-sunset-mirror');
          await t.game('setState', { mirror: false });
        } else {
          await saveShot(t, 'w2-b04-goat-chase');
        }
      }
    },
  },
];
