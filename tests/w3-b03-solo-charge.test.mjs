// W4-S2-10 (tr_motion_solo_slide): Browser verification comparing solo Scald Time Trial vs pack Scald run
// with sound off and reduced motion on, through below-Warm, Warm, Hot, release, spill cancellation, and ghost distinction.
import fs from 'node:fs';
import path from 'node:path';

const SHOT_DIR = path.resolve(
  process.env.HSG_WORKSPACE || path.resolve(process.cwd(), '..', '..'),
  '_game_pipeline/runs/hsg-tub-rally-deep-1212/wf-7/wave-3-suites/w3-b03/solo-charge'
);

async function saveShot(page, viewport, name) {
  const dir = path.join(SHOT_DIR, viewport);
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
}

export const tests = [{
  name: 'W4-S2-10 tr_motion_solo_slide: solo Scald Time Trial matches pack charge arc thresholds without hue, clears on release/spill, and keeps ghosts distinct',
  viewports: ['desktop', 'mobile'],
  async run(t) {
    await t.waitIdle(12000);
    await t.game('setState', { settings: { sound: false, tips: 'off', seenIntro: true, reducedMotion: true } });

    const runMode = async (mode, tag) => {
      await t.page.evaluate(() => {
        document.body.classList.add('reduced-motion');
        if (window.TR_APP?.App) {
          window.TR_APP.App.reducedMotion = true;
          if (window.TR_APP.App.hud) window.TR_APP.App.hud.still = true;
        }
      });
      await t.game('newGame', {
        mode, track: 'bathhouse-row', team: 'engine-six', classId: 'scald',
        seed: 42, laps: 3, count: mode === 'timetrial' ? 1 : 8, paused: true,
      });
      await t.waitIdle(12000);
      await t.game('act', 'skipCountdown');
      await t.game('act', 'clock', 1400);

      // Place player on clean straight with identical starting speed & heading
      const readCharge = () => t.page.evaluate(() => {
        const { App } = window.TR_APP, r = App.race, me = r.karts[r.player], v = App.views[r.player];
        const cu = v.charge ? v.charge.material.uniforms : null;
        return {
          hasCharge: !!v.charge,
          hasMarker: !!v.marker,
          ringA: +v.shadow.material.uniforms.uRingA.value.toFixed(2),
          chargeVis: !!v.charge?.visible,
          uFill: cu ? +cu.uFill.value.toFixed(3) : 0,
          uStage: cu ? cu.uStage.value : -1,
          uWarm: cu ? +cu.uWarm.value.toFixed(4) : 0,
          drift: me.drift,
          charge: +me.charge.toFixed(3),
          stage: me.stage,
          boostT: +me.boostT.toFixed(3),
          boostKind: me.boostKind,
          state: me.state,
          parHasCharge: !!App.parView?.charge,
          parHasMarker: !!App.parView?.marker,
          parAlpha: App.parView ? +(App.parView.mat.uniforms.uAlpha?.value ?? 1).toFixed(2) : null,
          parExists: !!App.parView,
          ghostHasCharge: !!App.ghostView?.charge,
          draws: App.renderer.info.draws,
          tris: App.renderer.info.tris,
          tier: App.tier,
        };
      });

      const stageSlide = async (charge, stage) => {
        await t.page.evaluate(({ ch, st }) => {
          const { App } = window.TR_APP, r = App.race, me = r.karts[r.player], tr = App.track;
          const p = tr.point(80, 0), c = tr.at(80);
          Object.assign(me, {
            x: p.x, y: p.y, z: p.z, s: 80, d: 0, yaw: Math.atan2(c.tx, c.tz),
            vf: 16, vl: 0, yawRate: 0, state: 'run', stateT: 0, air: false,
            drift: 1, driftT: ch, charge: ch, stage: st, boostT: 0, boostKind: '',
          });
          App.prev = r.karts.map((k) => ({ x: k.x, y: k.y, z: k.z, yaw: k.yaw }));
          App.cam.snap();
        }, { ch: charge, st: stage });
        await t.waitFrames(2);
      };

      // 1. Below Warm (0.48 s)
      await stageSlide(0.48, 0);
      const below = await readCharge();
      t.log(`${tag}-below`, JSON.stringify(below));
      t.equal(below.hasCharge, true, `${tag}: charge arc present`);
      t.equal(below.chargeVis, true, `${tag}: charge arc visible below Warm`);
      t.equal(below.uStage, 0, `${tag}: stage 0 below Warm`);
      if (mode === 'timetrial') {
        t.equal(below.hasMarker, false, 'solo omits pack overhead cone');
        t.equal(below.ringA, 0, 'solo omits pack gold ground ring');
        t.equal(below.parHasCharge, false, 'par ghost omits charge arc');
        t.equal(below.parHasMarker, false, 'par ghost omits player marker');
        t.equal(below.ghostHasCharge, false, 'player ghost omits charge arc');
        if (below.parExists) t.expect(below.parAlpha <= 0.5, `par ghost stays translucent (${below.parAlpha})`);
      } else {
        t.equal(below.hasMarker, true, 'pack retains player marker');
        t.expect(below.ringA >= 0.9, 'pack retains player gold ground ring');
      }

      // 2. Warm threshold (0.90 s, stage 1)
      await stageSlide(0.92, 1);
      const warm = await readCharge();
      t.log(`${tag}-warm`, JSON.stringify(warm));
      t.equal(warm.chargeVis, true, `${tag}: visible at Warm`);
      t.equal(warm.uStage, 1, `${tag}: stage 1 at Warm`);
      t.expect(Math.abs(warm.uWarm - 0.85 / 1.9) < 1e-3, `${tag}: Warm notch at authoritative 0.85/1.9`);
      await saveShot(t.page, t.viewport, `${tag}-warm`);

      // 3. Hot threshold (1.92 s, stage 2)
      await stageSlide(1.92, 2);
      const hot = await readCharge();
      t.log(`${tag}-hot`, JSON.stringify(hot));
      t.equal(hot.chargeVis, true, `${tag}: visible at Hot`);
      t.equal(hot.uStage, 2, `${tag}: stage 2 at Hot`);
      t.expect(hot.uFill >= 0.99, `${tag}: full arc at Hot`);
      const maxD = hot.tier === 'low' ? 120 : 200;
      t.expect(hot.draws <= maxD, `${tag}: within draw cap (${hot.draws}/${maxD})`);
      await saveShot(t.page, t.viewport, `${tag}-hot`);

      // 4. Release at Hot via real step -> awards hot boost and clears charge display
      await t.game('act', 'input', { asked: true, push: 1, steer: 0, rawSteer: 0, brake: false, hop: false, hopHeld: false, hopP: false });
      await t.game('step', 1);
      await t.game('act', 'input', null);
      await t.waitFrames(2);
      const rel = await readCharge();
      t.log(`${tag}-release`, JSON.stringify(rel));
      t.equal(rel.chargeVis, false, `${tag}: release clears charge display`);
      t.equal(rel.boostKind, 'hot', `${tag}: Hot release awards hot boost`);
      t.expect(rel.boostT > 1.0, `${tag}: Hot boost timer active`);

      // 5. Slide interrupted by spill (fumble) -> clears display immediately and awards ZERO boost
      await stageSlide(1.40, 1);
      const preSpill = await readCharge();
      t.equal(preSpill.chargeVis, true, `${tag}: armed Warm before spill`);
      await t.game('act', 'hit', 4);
      await t.waitFrames(2);
      const afterSpill = await readCharge();
      t.log(`${tag}-spill`, JSON.stringify(afterSpill));
      t.equal(afterSpill.state, 'circle', `${tag}: spill enters circle`);
      t.equal(afterSpill.chargeVis, false, `${tag}: spill clears charge display immediately`);
      t.equal(afterSpill.boostT, 0, `${tag}: canceled slide awards zero boost`);
      t.equal(afterSpill.boostKind, '', `${tag}: canceled slide sets no boostKind`);

      await t.game('act', 'clock', null);
      return { below, warm, hot };
    };

    const solo = await runMode('timetrial', 'solo');
    const pack = await runMode('quick', 'pack');
    t.equal(solo.below.uFill, pack.below.uFill, 'solo and pack match below-Warm fill');
    t.equal(solo.warm.uFill, pack.warm.uFill, 'solo and pack match Warm fill');
    t.equal(solo.warm.uStage, pack.warm.uStage, 'solo and pack match Warm stage');
    t.equal(solo.hot.uFill, pack.hot.uFill, 'solo and pack match Hot fill');
    t.equal(solo.hot.uStage, pack.hot.uStage, 'solo and pack match Hot stage');
  },
}];
