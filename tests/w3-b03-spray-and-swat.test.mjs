// W4-S3-04 (fx-spray-and-swat): Browser verification of Water Blaster tapered outer cone bounds
// (12 m ahead, 6.0 m in vs 6.7 m out) and Towel Snap folded sweep (<= 3.6 m) + 4.4 m intercept notch,
// across desktop Medium & mobile Low, pack, sound off, Reduced Motion, and rear camera.
import fs from 'node:fs';
import path from 'node:path';

const SHOT_DIR = path.resolve(
  process.env.HSG_WORKSPACE || path.resolve(process.cwd(), '..', '..'),
  '_game_pipeline/runs/hsg-tub-rally-deep-1212/wf-7/wave-3-suites/w3-b03/spray-and-swat'
);

async function saveShot(page, viewport, name, gray = false) {
  const dir = path.join(SHOT_DIR, viewport);
  fs.mkdirSync(dir, { recursive: true });
  if (gray) await page.evaluate(() => { document.body.style.filter = 'grayscale(1)'; });
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
  if (gray) await page.evaluate(() => { document.body.style.filter = ''; });
}

export const tests = [{
  name: 'W4-S3-04 fx-spray-and-swat: tapered spray cone bounds, Towel 4.4 m intercept & 3.61 m spare across normal, Reduced Motion & rear view',
  viewports: ['desktop', 'mobile'],
  async run(t) {
    await t.waitIdle(12000);
    await t.game('setState', { settings: { sound: false, tips: 'off', seenIntro: true, reducedMotion: false } });

    const setReduced = (val) => t.page.evaluate((v) => {
      document.body.classList.toggle('reduced-motion', v);
      if (window.TR_APP?.App) {
        window.TR_APP.App.reducedMotion = v;
        if (window.TR_APP.App.hud) window.TR_APP.App.hud.still = v;
      }
    }, val);

    await setReduced(false);
    await t.game('newGame', {
      mode: 'quick', track: 'bathhouse-row', team: 'engine-six', classId: 'soak',
      seed: 21, laps: 1, count: 8, paused: true,
    });
    await t.waitIdle(12000);
    await t.game('act', 'skipCountdown');
    await t.game('act', 'clock', 1400);

    // 1. Water Blaster 60-tick trial on straight (yaw=0): targets 12 m ahead at 6.0 m (in) & 6.7 m (out)
    const sprayRes = await t.page.evaluate(() => {
      const { App } = window.TR_APP, r = App.race, tr = App.track;
      tr.zones = []; r.time = 10;
      r.items.bubbles.length = 0; r.items.tickets.length = 0; r.items.judges.length = 0; r.items.live.length = 0;
      r.drivers = r.karts.map(() => null);
      const me = r.karts[r.player];
      const rivals = r.karts.filter((k) => k !== me);
      const p0 = tr.point(140, 0);
      const resetK = (k, x, y, z) => {
        Object.assign(k, { x, y, z, s: 140, d: 0, yaw: 0, vf: 0, vl: 0, yawRate: 0, state: 'run', bubbleT: 0, hitImmune: 0, shield: 0, sprayT: 0, hoseT: 0, boostT: 0, drift: 0, events: [] });
        k.water.gal = 30; k.water.spillFx = 0;
      };
      // Park all rivals far ahead first to measure source-only particle extent in pure isolation
      resetK(me, p0.x, p0.y, p0.z);
      const nearTgt = rivals[0], outTgt = rivals[1];
      for (let i = 0; i < rivals.length; i++) {
        const pf = tr.point(300 + i * 8, 0);
        resetK(rivals[i], pf.x, pf.y, pf.z);
      }
      App.fx.clear();
      App.prev = r.karts.map((k) => ({ x: k.x, y: k.y, z: k.z, yaw: k.yaw }));
      App.cam.snap();

      me.sprayT = 1.6;
      let maxAlong = 0, maxLeft = 0, maxRight = 0;
      for (let step = 0; step < 35; step++) {
        App.fx.update(r, tr, 1 / 60, 1 + step / 60, false, [], App.renderer.camera);
        for (let i = 0; i < App.fx.ps.length; i++) {
          if (App.fx.ps[i] <= 0 || Math.round(App.fx.pKind[i]) !== 0) continue;
          const dx = App.fx.pp[i * 3] - me.x, dz = App.fx.pp[i * 3 + 2] - me.z;
          if (dz > maxAlong) maxAlong = dz;
          if (-dx > maxRight) maxRight = -dx;
          if (dx > maxLeft) maxLeft = dx;
        }
      }

      // Now stage isolated targets 12 m ahead at 6.0 m (in) & 6.7 m (out) and run 60 sim ticks
      App.fx.clear();
      resetK(me, p0.x, p0.y, p0.z);
      resetK(nearTgt, p0.x - 6.0, p0.y, p0.z + 12.0);
      resetK(outTgt, p0.x + 6.7, p0.y, p0.z + 12.0);
      me.held = 'blaster'; me.heldN = 1;
      window.__game.act('input', { asked: true, push: 0, steer: 0, rawSteer: 0, brake: false, item: true });
      window.__game.step(1);
      window.__game.act('input', null);
      for (let step = 1; step < 60; step++) {
        me.x = p0.x; me.z = p0.z; me.yaw = 0; me.vf = 0; me.vl = 0;
        nearTgt.x = p0.x - 6.0; nearTgt.z = p0.z + 12.0; nearTgt.yaw = 0; nearTgt.vf = 0; nearTgt.vl = 0;
        outTgt.x = p0.x + 6.7; outTgt.z = p0.z + 12.0; outTgt.yaw = 0; outTgt.vf = 0; outTgt.vl = 0;
        window.__game.step(1);
        App.fx.update(r, tr, 1 / 60, 2 + step / 60, false, [], App.renderer.camera);
      }
      return {
        nearLost: +(30 - nearTgt.water.gal).toFixed(4),
        outLost: +(30 - outTgt.water.gal).toFixed(4),
        nearHit: !!nearTgt._sprayHit,
        outHit: !!outTgt._sprayHit,
        maxAlong: +maxAlong.toFixed(2),
        maxLeft: +maxLeft.toFixed(2),
        maxRight: +maxRight.toFixed(2),
        draws: App.renderer.info.draws,
        tier: App.tier,
      };
    });

    await t.waitFrames(2);
    await saveShot(t.page, t.viewport, 'spray-chase-normal', true);

    // Let spray terminate -> verify clean termination frame (no lingering spray flecks)
    const termRes = await t.page.evaluate(() => {
      const { App } = window.TR_APP, r = App.race, tr = App.track, me = r.karts[r.player];
      me.sprayT = 0;
      for (const k of r.karts) { k.water.spillFx = 0; k._sprayHit = false; }
      for (let i = 0; i < 40; i++) {
        window.__game.step(1);
        App.fx.update(r, tr, 1 / 60, 3 + i / 60, false, [], App.renderer.camera);
      }
      let liveDrops = 0;
      for (let i = 0; i < App.fx.ps.length; i++) if (App.fx.ps[i] > 0 && Math.round(App.fx.pKind[i]) === 0) liveDrops++;
      return { sprayT: me.sprayT, liveDrops };
    });
    await t.waitFrames(2);
    await saveShot(t.page, t.viewport, 'spray-terminated', true);

    // 2. Reduced Motion static tapered spray fan in pack (sound off)
    await setReduced(true);
    const redSpray = await t.page.evaluate(() => {
      const { App } = window.TR_APP, r = App.race, tr = App.track, me = r.karts[r.player];
      const p0 = tr.point(140, 0), c0 = tr.at(140), yaw0 = Math.atan2(c0.tx, c0.tz);
      const fx = Math.sin(yaw0), fz = Math.cos(yaw0), rx = -fz, rz = fx;
      Object.assign(me, { x: p0.x, y: p0.y, z: p0.z, s: 140, d: 0, yaw: yaw0, vf: 0, vl: 0, sprayT: 1.2 });
      App.fx.clear();
      App.prev = r.karts.map((k) => ({ x: k.x, y: k.y, z: k.z, yaw: k.yaw }));
      App.cam.snap();
      App.fx.update(r, tr, 0, 4.0, true, [], App.renderer.camera);
      let maxA = 0, maxS = 0, minAbsS = Infinity, count = 0, liveLife = 0;
      for (let i = 0; i < App.fx.ps.length; i++) {
        if (App.fx.life[i] > 0) liveLife++;
        if (App.fx.ps[i] <= 0 || Math.round(App.fx.pKind[i]) !== 0) continue;
        const dx = App.fx.pp[i * 3] - me.x, dz = App.fx.pp[i * 3 + 2] - me.z;
        const along = dx * fx + dz * fz, side = Math.abs(dx * rx + dz * rz);
        if (along > 0.4) {
          count++;
          if (along > maxA) maxA = along;
          if (side > maxS) maxS = side;
          if (side < minAbsS) minAbsS = side;
        }
      }
      return { count, liveLife, maxA: +maxA.toFixed(2), maxS: +maxS.toFixed(2), minAbsS: +minAbsS.toFixed(2) };
    });
    await t.waitFrames(2);
    await saveShot(t.page, t.viewport, 'spray-chase-reduced', true);

    // 3. Towel swat: cancel soap at 4.4 m (ahead, then behind in rear camera!), spare rival at 3.61 m, keep second duck live
    const swatProbe = async (reduced, rearView, shotName) => {
      await setReduced(reduced);
      const out = await t.page.evaluate(({ red, rear }) => {
        const { App } = window.TR_APP, r = App.race, tr = App.track;
        r.items.live.length = 0;
        const me = r.karts[r.player], rv = r.karts.find((k) => k !== me);
        const p0 = tr.point(140, 0), c0 = tr.at(140), yaw0 = Math.atan2(c0.tx, c0.tz);
        const fx = Math.sin(yaw0), fz = Math.cos(yaw0), rx = -fz, rz = fx;
        Object.assign(me, { x: p0.x, y: p0.y, z: p0.z, s: 140, d: 0, yaw: yaw0, vf: 0, vl: 0, yawRate: 0, state: 'run', sprayT: 0, held: 'towel', heldN: 1, events: [] });
        me.water.gal = 30;
        // Rival strictly outside 3.6 m towel tub reach (at 3.61 m lateral)
        Object.assign(rv, { x: p0.x + rx * 3.61, y: p0.y, z: p0.z + rz * 3.61, s: 140, d: 3.61, yaw: yaw0, vf: 0, vl: 0, state: 'run', sprayT: 0, events: [] });
        rv.water.gal = 30;
        // Soap at exact 4.4 m (ahead in normal view, behind in rear camera view) + second live duck at 7.5 m
        const dir = rear ? -1 : 1;
        const sx = p0.x + fx * 4.4 * dir, sz = p0.z + fz * 4.4 * dir;
        const ds = tr.wrapS(140 + 7.5 * dir), dp = tr.point(ds, 1.4);
        r.items.live.push(
          { id: 9101, type: 'soap', owner: rv.id, x: sx, z: sz, y: p0.y + 0.25, vx: -fx * 18 * dir, vz: -fz * 18 * dir, s: tr.wrapS(140 + 4.4 * dir), bounces: 0, t: 0.6, ttl: 5 },
          { id: 9102, type: 'duck', owner: rv.id, target: me.id, s: ds, d: 1.4, x: dp.x, y: dp.y + 0.4, z: dp.z, v: 22, t: 0.6, ttl: 10 },
        );
        App.fx.clear();
        App.prev = r.karts.map((k) => ({ x: k.x, y: k.y, z: k.z, yaw: k.yaw }));
        App.cam.snap();
        window.__game.act('input', { asked: true, push: 0, steer: 0, rawSteer: 0, brake: false, item: true });
        window.__game.step(1);
        window.__game.act('input', null);
        return {
          soapDead: !r.items.live.some((o) => o.id === 9101),
          duckAlive: r.items.live.some((o) => o.id === 9102),
          rivalGal: rv.water.gal,
          rivalState: rv.state,
          rivalVl: rv.vl,
          sx, sz,
          reduced: red,
          rear,
        };
      }, { red: reduced, rear: rearView });

      if (rearView) await t.page.keyboard.down('KeyC');
      await t.waitFrames(3);
      const visual = await t.page.evaluate(({ sx, sz }) => {
        const { App } = window.TR_APP, me = App.race.karts[App.race.player];
        let interceptChips = 0, sweepChips = 0, maxSweepR = 0, liveLife = 0;
        for (let i = 0; i < App.fx.ps.length; i++) {
          if (App.fx.life[i] > 0) liveLife++;
          if (App.fx.ps[i] <= 0 || Math.round(App.fx.pKind[i]) !== 2) continue;
          const x = App.fx.pp[i * 3], z = App.fx.pp[i * 3 + 2];
          if (Math.hypot(x - sx, z - sz) < 0.85) interceptChips++;
          else {
            sweepChips++;
            const rad = Math.hypot(x - me.x, z - me.z);
            if (rad > maxSweepR) maxSweepR = rad;
          }
        }
        return { interceptChips, sweepChips, maxSweepR: +maxSweepR.toFixed(2), liveLife, draws: App.renderer.info.draws, tier: App.tier };
      }, { sx: out.sx, sz: out.sz });
      if (shotName) await saveShot(t.page, t.viewport, shotName, true);
      if (rearView) await t.page.keyboard.up('KeyC');
      return { ...out, ...visual };
    };

    const swatNormal = await swatProbe(false, false, 'swat-intercept-chase');
    const swatRearRed = await swatProbe(true, true, 'swat-intercept-rear-reduced');

    t.log('fx-spray-and-swat', JSON.stringify({ sprayRes, termRes, redSpray, swatNormal, swatRearRed }));

    // Spray assertions
    t.expect(Math.abs(sprayRes.nearLost - 4.5) < 0.05, `60-tick near-edge target loses 4.5 gal (${sprayRes.nearLost})`);
    t.equal(sprayRes.outLost, 0, '60-tick outside 6.7 m target loses 0 gal');
    t.equal(sprayRes.nearHit, true, 'near-edge target marked as paid spray hit');
    t.equal(sprayRes.outHit, false, 'outside target not marked as spray hit');
    t.expect(sprayRes.maxAlong >= 12.0 && sprayRes.maxAlong <= 13.05, `normal spray reaches 12..13 m forward (${sprayRes.maxAlong})`);
    t.expect(sprayRes.maxLeft >= 6.0 && sprayRes.maxRight >= 6.0, `normal spray bilateral reach >= 6.0 m (L=${sprayRes.maxLeft}, R=${sprayRes.maxRight})`);
    t.equal(termRes.liveDrops, 0, 'spray terminates cleanly without lingering flecks');
    t.equal(redSpray.liveLife, 0, 'Reduced Motion spray uses static life=0 points');
    t.expect(redSpray.maxA >= 12.0 && redSpray.maxS >= 6.0 && redSpray.minAbsS >= 1.5, `Reduced Motion spray renders broken tapered outer edges, not 1D center line (${JSON.stringify(redSpray)})`);

    // Towel swat assertions (normal chase & Reduced Motion rear view)
    for (const [label, sw] of [['normal-chase', swatNormal], ['reduced-rear', swatRearRed]]) {
      t.equal(sw.soapDead, true, `${label}: soap at 4.4 m canceled`);
      t.equal(sw.duckAlive, true, `${label}: independent second duck stays trackable`);
      t.equal([sw.rivalGal, sw.rivalState, sw.rivalVl], [30, 'run', 0], `${label}: rival at 3.61 m unaffected`);
      t.equal(sw.interceptChips, 4, `${label}: visible intercept notch at 4.4 m canceled soap`);
      t.equal(sw.sweepChips, 7, `${label}: folded towel sweep crescent emitted`);
      t.expect(sw.maxSweepR <= 3.6, `${label}: sweep stays within 3.6 m (${sw.maxSweepR})`);
      if (sw.reduced) t.equal(sw.liveLife, 0, `${label}: Reduced Motion sweep & intercept keep fxCount=0`);
      const maxD = sw.tier === 'low' ? 120 : 200;
      t.expect(sw.draws <= maxD, `${label}: draw cap ${sw.draws}/${maxD}`);
    }
    await t.game('act', 'clock', null);
  },
}];
