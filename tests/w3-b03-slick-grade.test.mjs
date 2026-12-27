// W4-S3-02 (fx-slick-grade-arming): Browser verification of road-projected Bath Bomb slicks across
// steep Goat Rock & Park Avenue grades, pending-vs-armed non-color distinction, exact tick-18 arming
// with 1.95 m vs 2.05 m center passes, and level forward bombArc landing without added grace.
import fs from 'node:fs';
import path from 'node:path';

const SHOT_DIR = path.resolve(
  process.env.HSG_WORKSPACE || path.resolve(process.cwd(), '..', '..'),
  '_game_pipeline/runs/hsg-tub-rally-deep-1212/wf-7/wave-3-suites/w3-b03/slick-grade'
);

async function saveShot(page, viewport, name) {
  const dir = path.join(SHOT_DIR, viewport);
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
}

export const tests = [{
  name: 'W4-S3-02 fx-slick-grade-arming: steep-grade road projection, pending/armed outlines, 1.95/2.05 m bounds & forward landing',
  viewports: ['desktop', 'mobile'],
  async run(t) {
    await t.waitIdle(12000);
    await t.game('setState', { settings: { sound: false, tips: 'off', seenIntro: true, reducedMotion: true } });

    const setReduced = (val) => t.page.evaluate((v) => {
      document.body.classList.toggle('reduced-motion', v);
      if (window.TR_APP?.App) {
        window.TR_APP.App.reducedMotion = v;
        if (window.TR_APP.App.hud) window.TR_APP.App.hud.still = v;
      }
    }, val);

    // 1. Steep rear drops on Goat Rock (352.00176 & 876.00438) and Park Avenue (412 & 352)
    const gradeCases = [
      { track: 'goat-rock-gulpha', sList: [352.00176, 876.00438], shotS: 352.00176, tag: 'goat' },
      { track: 'park-avenue', sList: [412, 352], shotS: 412, tag: 'park' },
    ];

    for (const gc of gradeCases) {
      await setReduced(true);
      await t.game('newGame', {
        mode: 'quick', track: gc.track, team: 'engine-six', classId: 'soak',
        seed: 7, laps: 1, count: 2, paused: true,
      });
      await t.waitIdle(12000);
      await t.game('act', 'skipCountdown');
      await t.game('act', 'clock', 1400);

      for (const sPos of gc.sList) {
        await t.page.evaluate(({ s }) => {
          const { App } = window.TR_APP, r = App.race, tr = App.track;
          const me = r.karts[r.player], rv = r.karts.find((k) => k !== me);
          r.items.bubbles.length = 0; r.items.tickets.length = 0; r.items.judges.length = 0; r.items.live.length = 0;
          r.drivers = r.karts.map(() => null);
          const place = (k, sp, d = 0) => {
            const c = tr.at(sp), p = tr.point(sp, d);
            Object.assign(k, { x: p.x, y: p.y, z: p.z, s: sp, d, yaw: Math.atan2(c.tx, c.tz), vf: 0, vl: 0, yawRate: 0, state: 'run', bubbleT: 0, hitImmune: 0, shield: 0, events: [] });
            k.water.gal = 30;
          };
          r.time = 5;
          place(me, s, 0);
          place(rv, tr.wrapS(s + 50), 0);
          me.held = 'bomb'; me.heldN = 1;
          window.__game.act('input', { asked: true, push: 0, steer: 0, rawSteer: 0, brake: true, back: true, item: true });
          window.__game.step(1);
          window.__game.act('input', null);
          // Park dropper behind and slightly right so chase camera frames the entire slick cleanly on the grade
          place(me, tr.wrapS(s - 12), 2.6);
          App.prev = r.karts.map((k) => ({ x: k.x, y: k.y, z: k.z, yaw: k.yaw }));
          App.camOverride = null;
          App.cam.snap();
        }, { s: sPos });

        await t.waitFrames(2);
        const res = await t.page.evaluate(({ s }) => {
          const { App } = window.TR_APP, r = App.race, tr = App.track;
          const slick = r.items.live.find((o) => o.type === 'slick');
          const geo = App.fx.slickMesh.geometry;
          const n = geo.drawRange.count;
          const pos = geo.attributes.position.array;
          const col = geo.attributes.color.array;
          let maxErr = 0, minRel = Infinity, maxRel = -Infinity, maxRad = 0, midVerts = 0;
          for (let i = 0; i < n; i++) {
            const vx = pos[i * 3], vy = pos[i * 3 + 1], vz = pos[i * 3 + 2];
            const rel = vy - tr.heightOnly(vx, vz, slick.s, 8);
            const err = Math.abs(rel - 0.048);
            if (err > maxErr) maxErr = err;
            if (rel < minRel) minRel = rel;
            if (rel > maxRel) maxRel = rel;
            const rad = Math.hypot(vx - slick.x, vz - slick.z);
            if (rad > maxRad) maxRad = rad;
            const yL = 0.2126 * col[i * 3] + 0.7152 * col[i * 3 + 1] + 0.0722 * col[i * 3 + 2];
            if (yL >= 0.15 && yL <= 0.85) midVerts++;
          }
          const sf = tr.surface(slick.x, slick.z, s);
          return {
            slickYErr: +Math.abs(slick.y - sf.h).toFixed(5),
            pendingArmed: slick.armed,
            pendingArm: +slick.arm.toFixed(4),
            pending: { n, maxErr: +maxErr.toFixed(5), minRel: +minRel.toFixed(4), maxRel: +maxRel.toFixed(4), maxRad: +maxRad.toFixed(4), midVerts },
            draws: App.renderer.info.draws,
            tier: App.tier,
          };
        }, { s: sPos });

        if (sPos === gc.shotS) {
          await saveShot(t.page, t.viewport, `${gc.tag}-pending-chase`);
        }

        // Advance to tick 17 (last pending), then tick 18 (first armed), then tick 22 (settled)
        const armedRes = await t.page.evaluate(() => {
          const { App } = window.TR_APP, r = App.race, tr = App.track;
          const slick = r.items.live.find((o) => o.type === 'slick');
          // Already ran 1 step during drop; run 16 more -> tick 17 (last pending)
          for (let i = 0; i < 16; i++) window.__game.step(1);
          const t17 = { armed: slick.armed, arm: +slick.arm.toFixed(5) };
          // Step 18 -> first armed
          window.__game.step(1);
          const t18 = { armed: slick.armed, arm: slick.arm, liveT: +slick.liveT.toFixed(5) };
          // Step 4 more -> settled
          for (let i = 0; i < 4; i++) window.__game.step(1);
          App.fx.update(r, tr, 0, 1.5, true, [], App.renderer.camera);
          const geo = App.fx.slickMesh.geometry;
          const n = geo.drawRange.count;
          const pos = geo.attributes.position.array;
          const col = geo.attributes.color.array;
          let maxErr = 0, minRel = Infinity, maxRel = -Infinity, maxRad = 0, midVerts = 0;
          for (let i = 0; i < n; i++) {
            const vx = pos[i * 3], vy = pos[i * 3 + 1], vz = pos[i * 3 + 2];
            const rel = vy - tr.heightOnly(vx, vz, slick.s, 8);
            const err = Math.abs(rel - 0.048);
            if (err > maxErr) maxErr = err;
            if (rel < minRel) minRel = rel;
            if (rel > maxRel) maxRel = rel;
            const rad = Math.hypot(vx - slick.x, vz - slick.z);
            if (rad > maxRad) maxRad = rad;
            const yL = 0.2126 * col[i * 3] + 0.7152 * col[i * 3 + 1] + 0.0722 * col[i * 3 + 2];
            if (yL >= 0.15 && yL <= 0.85) midVerts++;
          }
          return {
            t17, t18,
            armed: { n, maxErr: +maxErr.toFixed(5), minRel: +minRel.toFixed(4), maxRel: +maxRel.toFixed(4), maxRad: +maxRad.toFixed(4), midVerts },
            draws: App.renderer.info.draws,
            tier: App.tier,
          };
        });
        await t.waitFrames(2);
        if (sPos === gc.shotS) {
          await saveShot(t.page, t.viewport, `${gc.tag}-armed-chase`);
          // Also capture a low ground-level inspection shot right beside the slick on Goat Rock
          if (gc.tag === 'goat') {
            await t.page.evaluate(() => {
              const { App } = window.TR_APP, tr = App.track, slick = App.race.items.live.find((o) => o.type === 'slick');
              const c = tr.at(slick.s);
              const cx = slick.x - c.tx * 4.8 - c.tz * 2.6, cz = slick.z - c.tz * 4.8 + c.tx * 2.6;
              const cy = tr.heightOnly(cx, cz, slick.s, 8) + 0.95;
              App.camOverride = { pos: [cx, cy, cz], target: [slick.x, slick.y + 0.05, slick.z] };
            });
            await t.waitFrames(2);
            await saveShot(t.page, t.viewport, 'goat-armed-ground');
            await t.page.evaluate(() => { window.TR_APP.App.camOverride = null; });
          }
        }

        t.log(`${gc.tag}-${sPos}`, JSON.stringify({ res, armedRes }));
        t.expect(res.slickYErr <= 0.001, `${gc.tag} s=${sPos}: slick.y matches road surface (${res.slickYErr})`);
        t.equal(res.pendingArmed, false, `${gc.tag} s=${sPos}: rear drop starts pending`);
        t.equal(res.pending.n, 324, `${gc.tag} s=${sPos}: pending dashed silhouette = 324 verts`);
        t.equal(res.pending.midVerts, 0, `${gc.tag} s=${sPos}: pending has zero inner splash`);
        t.expect(res.pending.maxErr <= 0.003, `${gc.tag} s=${sPos}: pending vertices sit on road (${res.pending.maxErr})`);
        t.expect(Math.abs(res.pending.maxRad - 2.0) <= 0.005, `${gc.tag} s=${sPos}: pending outer radius 2.0 m (${res.pending.maxRad})`);
        t.equal(armedRes.t17.armed, false, `${gc.tag} s=${sPos}: tick 17 still pending`);
        t.equal(armedRes.t18.armed, true, `${gc.tag} s=${sPos}: tick 18 first armed`);
        t.equal(armedRes.t18.arm, 0, `${gc.tag} s=${sPos}: tick 18 arm=0`);
        t.equal(armedRes.armed.n, 972, `${gc.tag} s=${sPos}: armed notched+lobed silhouette = 972 verts`);
        t.expect(armedRes.armed.midVerts > 100, `${gc.tag} s=${sPos}: armed inner splash populated`);
        t.expect(armedRes.armed.maxErr <= 0.003, `${gc.tag} s=${sPos}: armed vertices sit on road (${armedRes.armed.maxErr})`);
        t.expect(Math.abs(armedRes.armed.maxRad - 2.0) <= 0.005, `${gc.tag} s=${sPos}: armed outer radius 2.0 m (${armedRes.armed.maxRad})`);
        const maxD = armedRes.tier === 'low' ? 120 : 200;
        t.expect(armedRes.draws <= maxD, `${gc.tag} s=${sPos}: draw cap ${armedRes.draws}/${maxD}`);
      }
    }

    // 2. Level Bathhouse Row: 1.95 m vs 2.05 m passes + forward bombArc landing (normal motion settle)
    await setReduced(false);
    await t.game('newGame', {
      mode: 'quick', track: 'bathhouse-row', team: 'engine-six', classId: 'soak',
      seed: 19, laps: 1, count: 2, paused: true,
    });
    await t.waitIdle(12000);
    await t.game('act', 'skipCountdown');
    await t.game('act', 'clock', 1400);

    const levelRes = await t.page.evaluate(() => {
      const { App } = window.TR_APP, r = App.race, tr = App.track;
      tr.zones = [];
      const me = r.karts[r.player], rv = r.karts.find((k) => k !== me);
      const reset = () => {
        r.items.bubbles.length = 0; r.items.tickets.length = 0; r.items.judges.length = 0; r.items.live.length = 0;
        r.drivers = r.karts.map(() => null);
        const place = (k, sp) => {
          const c = tr.at(sp), p = tr.point(sp, 0);
          Object.assign(k, { x: p.x, y: p.y, z: p.z, s: sp, d: 0, yaw: Math.atan2(c.tx, c.tz), vf: 0, vl: 0, yawRate: 0, state: 'run', bubbleT: 0, hitImmune: 0, shield: 0, events: [] });
          k.water.gal = 30;
        };
        place(me, 200); place(rv, 320);
      };

      // A. Rear drop: 1.95 m pending (tick 17) misses; 2.05 m armed (tick 18) misses; 1.95 m armed (tick 18) hits!
      reset();
      me.held = 'bomb'; me.heldN = 1;
      window.__game.act('input', { asked: true, push: 0, steer: 0, rawSteer: 0, brake: true, back: true, item: true });
      window.__game.step(1);
      window.__game.act('input', null);
      const s1 = r.items.live.find((o) => o.type === 'slick');
      Object.assign(me, { x: tr.point(260, 0).x, z: tr.point(260, 0).z, s: 260 });
      for (let i = 0; i < 15; i++) window.__game.step(1);
      // Tick 17: place rival at 1.95 m
      rv.x = s1.x + 1.95; rv.z = s1.z; rv.y = s1.y;
      window.__game.step(1);
      const pass17 = { armed: s1.armed, gal: rv.water.gal, yawRate: rv.yawRate, dead: !!s1.dead };
      // Tick 18: move rival to 2.05 m first -> misses armed slick
      rv.x = s1.x + 2.05; rv.z = s1.z;
      window.__game.step(1);
      const pass18Out = { armed: s1.armed, arm: s1.arm, gal: rv.water.gal, yawRate: rv.yawRate, dead: !!s1.dead };
      // Tick 19: move rival to 1.95 m -> hits immediately
      rv.x = s1.x + 1.95; rv.z = s1.z;
      window.__game.step(1);
      const pass19In = { gal: rv.water.gal, yawRate: rv.yawRate, dead: !!s1.dead };

      // B. Forward bombArc throw on level road
      reset();
      me.held = 'bomb'; me.heldN = 1;
      window.__game.act('input', { asked: true, push: 0, steer: 0, rawSteer: 0, brake: false, back: false, item: true });
      window.__game.step(1);
      window.__game.act('input', null);
      const arc = r.items.live[0];
      let landTick = -1;
      for (let i = 1; i <= 120; i++) {
        window.__game.step(1);
        if (arc.type === 'slick') { landTick = i; break; }
      }
      const fwdLand = { landTick, arm: arc.arm, armed: arc.armed, liveT: arc.liveT, flightT: +arc.t.toFixed(3), ttl: arc.ttl };
      App.fx.update(r, tr, 0, 2.0, false, [], App.renderer.camera);
      const landInner = App.fx.pool.slick[0]._slick.inner;
      // Next tick: 2.05 m misses, then 1.95 m hits with zero added grace
      rv.x = arc.x + 2.05; rv.z = arc.z; rv.y = arc.y;
      window.__game.step(1);
      const fwdOut = { gal: rv.water.gal, dead: !!arc.dead, liveT: +arc.liveT.toFixed(5) };
      rv.x = arc.x + 1.95; rv.z = arc.z;
      window.__game.step(1);
      const fwdIn = { gal: rv.water.gal, yawRate: rv.yawRate, dead: !!arc.dead };

      return { pass17, pass18Out, pass19In, fwdLand, landInner: +landInner.toFixed(3), fwdOut, fwdIn };
    });

    t.log('level-arming-and-forward', JSON.stringify(levelRes));
    t.equal(levelRes.pass17.armed, false, 'level tick 17 pending');
    t.equal(levelRes.pass17.gal, 30, '1.95 m pending pass loses 0 gal');
    t.equal(levelRes.pass17.dead, false, 'pending slick survives');
    t.equal(levelRes.pass18Out.armed, true, 'tick 18 armed');
    t.equal(levelRes.pass18Out.arm, 0, 'tick 18 exact 0 arm');
    t.equal(levelRes.pass18Out.gal, 30, '2.05 m armed pass loses 0 gal');
    t.equal(levelRes.pass18Out.dead, false, '2.05 m pass does not consume slick');
    t.equal(levelRes.pass19In.gal, 26.5, '1.95 m armed pass loses 3.5 gal');
    t.equal(levelRes.pass19In.yawRate, 4, '1.95 m armed pass adds +4 yawRate');
    t.equal(levelRes.pass19In.dead, true, '1.95 m armed pass consumes slick');
    t.expect(levelRes.fwdLand.landTick > 5, `forward bombArc flew before landing (${levelRes.fwdLand.landTick})`);
    t.equal(levelRes.fwdLand.arm, 0, 'forward landing adds zero grace');
    t.equal(levelRes.fwdLand.armed, true, 'forward landing immediately armed');
    t.equal(levelRes.fwdLand.liveT, 0, 'forward landing resets liveT=0');
    t.equal(levelRes.landInner, 0.42, 'forward landing begins cubic inner accent at 0.42');
    t.equal(levelRes.fwdOut.gal, 30, 'forward 2.05 m misses');
    t.equal(levelRes.fwdIn.gal, 26.5, 'forward 1.95 m hits without grace');
    t.equal(levelRes.fwdIn.dead, true, 'forward 1.95 m consumes slick');
  },
}];
