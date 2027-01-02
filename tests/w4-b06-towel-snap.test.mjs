// W4-B06 (W6-P-N02 / snap-impulse-relative-heading):
// Browser verification on desktop & mobile of mirrored playback of paid and rejected Towel Snap contacts
// in the Hill Wheatley Plaza Water Fight arena (and mirrored Bathhouse Row normal 2-gal control),
// covering both sides (2.5 m), parallel/perpendicular/opposite headings, moving target, protected Loofah/Bubble
// controls, and single-pass nearby incoming projectile parry.
import fs from 'node:fs';
import path from 'node:path';

const OUT_DIR = process.env.W4_B06_OUT || '';

async function saveShot(page, vp, name) {
  if (!OUT_DIR) return;
  const dir = path.join(OUT_DIR, vp);
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
}

export const tests = [{
  name: 'W4-B06 (W6-P-N02): mirrored arena paid & rejected Towel Snap recoil across headings, moving target & incoming parry',
  viewports: ['desktop', 'mobile'],
  async run(t) {
    const page = t.page, vp = t.viewport;
    await t.waitIdle(12000);
    await t.game('setState', { settings: { sound: false, tips: 'off', seenIntro: true, reducedMotion: false } });

    // 1. Mirrored Water Fight arena (Hill Wheatley Plaza)
    await t.game('newGame', {
      mode: 'battle', track: 'hill-wheatley', team: 'engine-six', classId: 'soak',
      seed: 7, count: 2, mirror: true, paused: true,
    });
    await t.waitIdle(12000);
    await t.game('act', 'skipCountdown');
    await t.game('act', 'clock', 1200);

    const runArenaProbe = async (cfg, shotName = '') => {
      const beforeAndSnap = await page.evaluate((c) => {
        const { App } = window.TR_APP, r = App.race, tr = App.track;
        tr.zones = [];
        r.phase = 'race';
        r.time = 10;
        r.items.bubbles.length = 0;
        r.items.tickets.length = 0;
        r.items.judges.length = 0;
        r.items.live.length = 0;
        r.drivers = r.karts.map(() => null);

        const me = r.karts[r.player], rv = r.karts.find((k) => k !== me);
        const s0 = 30, ct = tr.at(s0), p0 = tr.point(s0, 0);
        const yaw0 = Math.atan2(ct.tx, ct.tz);
        const fx = Math.sin(yaw0), fz = Math.cos(yaw0), rx = -fz, rz = fx;
        const ux = c.side * rx, uz = c.side * rz;

        Object.assign(me, {
          x: p0.x, y: p0.y, z: p0.z, s: s0, d: 0, yaw: yaw0,
          vf: 0, vl: 0, vy: 0, vyG: 0, yawRate: 0, air: false,
          state: 'run', stateT: 0, hitImmune: 0, bubbleT: 0, shield: 0,
          held: 'towel', heldN: 1, dropped: null, out: false, finished: false, events: [],
        });
        me.items = { towel: true, mat: true, soap: true, loofah: true };
        Object.assign(me.water, { gal: 35, tf: 0, tr: 0, vf: 0, vr: 0, spillFx: 0, refillFx: 0 });

        const rvx = p0.x + ux * 2.5, rvz = p0.z + uz * 2.5;
        const sf = tr.surface(rvx, rvz, s0);
        Object.assign(rv, {
          x: rvx, y: sf.h, z: rvz, s: sf.s, d: sf.d, yaw: yaw0 + c.yawOff,
          vf: c.rvVf || 0, vl: c.rvVl || 0, vy: 0, vyG: 0, yawRate: 0, air: false,
          state: 'run', stateT: 0,
          hitImmune: c.protect === 'immune' ? 1.0 : 0,
          bubbleT: c.protect === 'bubble' ? 2.0 : 0,
          shield: c.protect === 'loofah' ? 2 : 0,
          held: c.protect === 'loofah' ? 'loofah' : null,
          heldN: c.protect === 'loofah' ? 2 : 0,
          dropped: null, out: false, finished: false, events: [],
        });
        rv.items = { towel: true, mat: true, soap: true, loofah: true };
        Object.assign(rv.water, { gal: 35, tf: 0, tr: 0, vf: 0, vr: 0, spillFx: 0, refillFx: 0 });

        if (c.proj === 'soap') {
          r.items.live.push({
            id: 9501, type: 'soap', owner: rv.id,
            x: p0.x + fx * 2.2, z: p0.z + fz * 2.2, y: p0.y + 0.25,
            vx: -fx * 28, vz: -fz * 28, s: tr.wrapS(s0 + 2.2), bounces: 0, t: 0.8, ttl: 5,
          });
        } else if (c.proj === 'duck') {
          const ds = tr.wrapS(s0 - 2.1), dp = tr.point(ds, 0);
          r.items.live.push({
            id: 9502, type: 'duck', owner: rv.id, target: me.id,
            s: ds, d: 0, x: dp.x, y: dp.y + 0.4, z: dp.z, v: 30, t: 0.8, ttl: 10,
          });
        }

        App.fx.clear();
        App.hud.clearCall();
        App.prev = r.karts.map((k) => ({ x: k.x, y: k.y, z: k.z, yaw: k.yaw }));
        App.cam.snap();
        App.cam.update(me, { x: me.x, y: me.y, z: me.z, yaw: me.yaw }, 0);

        const wv = (k) => {
          const kfx = Math.sin(k.yaw), kfz = Math.cos(k.yaw);
          return { x: kfx * k.vf - kfz * k.vl, z: kfz * k.vf + kfx * k.vl };
        };
        const screenNdcX = (k) => {
          const cam = App.renderer.camera;
          cam.updateMatrixWorld();
          const v = new window.THREE.Vector3(k.x, k.y + 0.8, k.z).project(cam);
          return App.mirror ? -v.x : v.x;
        };

        const dist0 = Math.hypot(rv.x - me.x, rv.z - me.z);
        const meX0 = screenNdcX(me), rvX0 = screenNdcX(rv);

        const v0 = wv(rv);
        const gal0 = rv.water.gal;
        window.__game.act('input', { asked: true, steer: 0, push: 0, brake: false, hop: false, item: true });
        window.__game.step(1);
        window.__game.act('input', null);

        const v1 = wv(rv);
        const dGal = +(gal0 - rv.water.gal).toFixed(4);
        const rvVlSnap = +rv.vl.toFixed(6);
        const dvx = v1.x - v0.x, dvz = v1.z - v0.z;
        const outward = dvx * ux + dvz * uz;
        const cross = dvx * -uz + dvz * ux;
        const parryEvs = me.events.filter((e) => e.type === 'parry');
        const scoredEvs = me.events.filter((e) => e.type === 'scored' && e.by === 'towel');
        const rvBlocked = rv.events.filter((e) => e.type === 'blocked').length;

        // Step 6 more ticks so visible displacement & FX particles develop on the mirrored frame
        if (c.followTicks) window.__game.step(c.followTicks);
        const dist1 = Math.hypot(rv.x - me.x, rv.z - me.z);
        const meX1 = screenNdcX(me), rvX1 = screenNdcX(rv);

        return {
          mirror: App.mirror,
          glTransform: document.querySelector('#gl').style.transform,
          hudMirror: App.hud.mirror,
          outward: +outward.toFixed(4),
          cross: +cross.toFixed(4),
          mag: +Math.hypot(dvx, dvz).toFixed(4),
          rvVlSnap,
          dGal,
          dGalFollow: +(gal0 - rv.water.gal).toFixed(4),
          rvState: rv.state,
          rvShield: rv.shield,
          rvLostPips: Object.values(rv.items).filter((x) => !x).length,
          rvBlocked,
          meState: me.state,
          meGal: +me.water.gal.toFixed(2),
          meHeld: me.held,
          liveCount: r.items.live.length,
          parryCount: parryEvs.length,
          parryTotal: parryEvs[0]?.count || 0,
          scoredCount: scoredEvs.length,
          call: App.hud.el.call.textContent,
          dist0: +dist0.toFixed(4),
          dist1: +dist1.toFixed(4),
          meX0: +meX0.toFixed(4),
          rvX0: +rvX0.toFixed(4),
          meX1: +meX1.toFixed(4),
          rvX1: +rvX1.toFixed(4),
        };
      }, cfg);

      await t.waitFrames(2);
      const vis = await page.evaluate(() => {
        const { App } = window.TR_APP;
        const kinds = {};
        for (let i = 0; i < App.fx.ps.length; i++) {
          if (App.fx.ps[i] > 0) { const k = Math.round(App.fx.pKind[i]); kinds[k] = (kinds[k] || 0) + 1; }
        }
        return { kinds, draws: App.renderer.info.draws, tier: App.tier };
      });
      if (shotName) await saveShot(page, vp, shotName);
      return { ...beforeAndSnap, ...vis };
    };

    // Matrix of mirrored arena paid contacts: both sides (+1 right / -1 left) x parallel/perp/opposite + incoming soap
    for (const side of [-1, 1]) {
      for (const [label, yawOff, shot] of [
        ['parallel', 0, ''],
        ['perp+90', Math.PI / 2, ''],
        ['perp-90', -Math.PI / 2, ''],
        ['opposite', Math.PI, side === 1 ? '01-arena-mirror-paid-opposite' : ''],
      ]) {
        const r = await runArenaProbe({ side, yawOff, proj: 'soap', followTicks: shot ? 6 : 0 }, shot);
        t.log(`arena-paid side=${side} ${label}`, JSON.stringify(r));
        t.equal(r.mirror, true, 'mirror active in arena');
        t.equal(r.glTransform, 'scaleX(-1)', '#gl CSS mirror active');
        t.equal(r.hudMirror, true, 'HUD mirror active');
        t.expect(Math.abs(r.outward - 6) < 0.05, `arena side=${side} ${label}: outward=${r.outward} ~= 6`);
        t.expect(Math.abs(r.cross) < 0.05, `arena side=${side} ${label}: cross=${r.cross} ~= 0`);
        t.expect(Math.abs(r.dGal - 3.2) < 0.01, `arena side=${side} ${label}: Water Fight loss 3.2 gal (${r.dGal})`);
        t.equal(r.rvState, 'circle', `arena side=${side} ${label}: enters circle`);
        t.equal(r.rvLostPips, 1, `arena side=${side} ${label}: drops 1 gear item`);
        t.equal(r.scoredCount, 1, `arena side=${side} ${label}: attacker scored once`);
        t.equal(r.meHeld, null, 'towel consumed');
        t.equal(r.meState, 'run', 'incoming soap parried before hitting user');
        t.equal(r.meGal, 35, 'user loses 0 gal on parry');
        t.equal(r.liveCount, 0, 'incoming soap removed');
        t.equal(r.parryCount, 1, 'incoming soap parried exactly once');
        t.equal(r.parryTotal, 1, 'parry count === 1');
        if (shot) {
          t.expect(r.dist1 > r.dist0 + 0.3, `mirrored paid opposite displaced outward in world (${r.dist0} -> ${r.dist1})`);
          t.expect(Math.abs(r.rvX1 - r.meX1) > Math.abs(r.rvX0 - r.meX0), `mirrored screen X moved outward (${r.rvX0} -> ${r.rvX1} vs me ${r.meX1})`);
          t.equal(Math.sign(r.rvX1 - r.meX1), Math.sign(r.rvX0 - r.meX0), 'stayed on same mirrored side while moving away');
        }
        const maxD = r.tier === 'low' ? 120 : 200;
        t.expect(r.draws <= maxD, `arena draws ${r.draws} <= ${maxD}`);
      }
    }

    // Moving target in mirrored arena (opposite heading, pre-existing travel kept separate)
    {
      const r = await runArenaProbe({ side: -1, yawOff: Math.PI, rvVf: 10, rvVl: 0, proj: 'duck', followTicks: 0 });
      t.log('arena-moving-opposite', JSON.stringify(r));
      t.expect(Math.abs(r.outward - 6) < 0.1, `moving opposite target retains +6 m/s outward impulse (${r.outward})`);
      t.expect(Math.abs(r.dGal - 3.2) < 0.02, `moving opposite target loses ~3.2 gal (${r.dGal})`);
      t.equal(r.parryCount, 1, 'duck parried once alongside moving target hit');
      t.equal(r.liveCount, 0, 'duck removed');
    }

    // Mirrored arena REJECTED contacts: Loofah shield & Bubble Bath + nearby incoming duck still parried once
    for (const [protect, shot] of [
      ['loofah', '02-arena-mirror-rejected-loofah'],
      ['bubble', '03-arena-mirror-rejected-bubble'],
    ]) {
      const r = await runArenaProbe({ side: 1, yawOff: Math.PI, protect, proj: 'duck', followTicks: 6 }, shot);
      t.log(`arena-rejected-${protect}`, JSON.stringify(r));
      t.equal(r.outward, 0, `${protect}: zero outward impulse`);
      t.equal(r.rvVlSnap, 0, `${protect}: zero lateral recoil`);
      t.expect(r.mag < 0.005, `${protect}: zero Snap velocity delta (only <=0.001 m/s slope gravity: ${r.mag})`);
      t.equal(r.dGal, 0, `${protect}: zero water loss on Snap tick`);
      t.equal(r.dGalFollow, 0, `${protect}: zero water loss through follow ticks`);
      t.equal(r.rvState, 'run', `${protect}: stays running`);
      t.equal(r.rvLostPips, 0, `${protect}: zero dropped gear`);
      t.equal(r.scoredCount, 0, `${protect}: zero attacker scored credit`);
      t.expect(Math.abs(r.dist1 - r.dist0) < 0.01, `${protect}: rival stayed stationary (${r.dist0} -> ${r.dist1})`);
      t.equal(r.parryCount, 1, `${protect}: incoming duck still parried once`);
      t.equal(r.liveCount, 0, `${protect}: incoming duck removed`);
      t.equal(r.meState, 'run', `${protect}: user spared`);
      t.expect(/Swatted/i.test(r.call), `${protect}: parry HUD callout visible (${r.call})`);
      if (protect === 'loofah') {
        t.equal(r.rvShield, 1, 'loofah spent 1 shield layer');
        t.equal(r.rvBlocked, 1, 'loofah emitted blocked event');
        t.expect((r.kinds[2] || 0) >= 4, `loofah rendered guard/sweep chips (${JSON.stringify(r.kinds)})`);
      }
    }

    // 2. Mirrored standard Quick Race (Bathhouse Row) control: aligned & opposite 2.5 m hits retain 6 m/s + normal 2.0 gal loss
    await t.game('newGame', {
      mode: 'quick', track: 'bathhouse-row', team: 'engine-six', classId: 'soak',
      seed: 7, laps: 1, count: 2, mirror: true, paused: true,
    });
    await t.waitIdle(12000);
    await t.game('act', 'skipCountdown');
    await t.game('act', 'clock', 1200);

    for (const [label, yawOff, shot] of [['aligned', 0, ''], ['opposite', Math.PI, '04-race-mirror-paid-opposite']]) {
      const r = await page.evaluate(({ yOff, follow }) => {
        const { App } = window.TR_APP, r = App.race, tr = App.track;
        tr.zones = []; r.phase = 'race'; r.time = 10;
        r.items.bubbles.length = 0; r.items.tickets.length = 0; r.items.judges.length = 0; r.items.live.length = 0;
        r.drivers = r.karts.map(() => null);
        const me = r.karts[r.player], rv = r.karts.find((k) => k !== me);
        const s0 = 140, ct = tr.at(s0), p0 = tr.point(s0, 0), p1 = tr.point(s0, 2.5);
        const yaw0 = Math.atan2(ct.tx, ct.tz), fx = Math.sin(yaw0), fz = Math.cos(yaw0);
        const ux = (p1.x - p0.x) / 2.5, uz = (p1.z - p0.z) / 2.5;
        Object.assign(me, { x: p0.x, y: p0.y, z: p0.z, s: s0, d: 0, yaw: yaw0, vf: 0, vl: 0, yawRate: 0, state: 'run', stateT: 0, shield: 0, bubbleT: 0, hitImmune: 0, held: 'towel', heldN: 1, events: [] });
        me.water.gal = 42;
        Object.assign(rv, { x: p1.x, y: p1.y, z: p1.z, s: s0, d: 2.5, yaw: yaw0 + yOff, vf: 0, vl: 0, yawRate: 0, state: 'run', stateT: 0, shield: 0, bubbleT: 0, hitImmune: 0, held: null, heldN: 0, events: [] });
        rv.items = { towel: true, mat: true, soap: true, loofah: true };
        rv.water.gal = 42;
        r.items.live.push({ id: 9601, type: 'soap', owner: rv.id, x: p0.x + fx * 2.2, z: p0.z + fz * 2.2, y: p0.y + 0.25, vx: -fx * 28, vz: -fz * 28, s: tr.wrapS(s0 + 2.2), bounces: 0, t: 0.8, ttl: 5 });
        App.fx.clear(); App.hud.clearCall();
        App.prev = r.karts.map((k) => ({ x: k.x, y: k.y, z: k.z, yaw: k.yaw }));
        App.cam.snap();
        const dist0 = Math.hypot(rv.x - me.x, rv.z - me.z);
        window.__game.act('input', { asked: true, steer: 0, push: 0, brake: false, hop: false, item: true });
        window.__game.step(1);
        window.__game.act('input', null);
        const rfx = Math.sin(rv.yaw), rfz = Math.cos(rv.yaw);
        const vx = rfx * rv.vf - rfz * rv.vl, vz = rfz * rv.vf + rfx * rv.vl;
        const outward = vx * ux + vz * uz;
        const galLoss = +(42 - rv.water.gal).toFixed(4);
        const parried = me.events.filter((e) => e.type === 'parry').length;
        if (follow) window.__game.step(follow);
        const dist1 = Math.hypot(rv.x - me.x, rv.z - me.z);
        return { mirror: App.mirror, outward: +outward.toFixed(4), galLoss, state: rv.state, parried, live: r.items.live.length, dist0: +dist0.toFixed(4), dist1: +dist1.toFixed(4) };
      }, { yOff: yawOff, follow: shot ? 6 : 0 });
      await t.waitFrames(2);
      if (shot) await saveShot(page, vp, shot);
      t.log(`race-mirror-${label}`, JSON.stringify(r));
      t.equal(r.mirror, true, 'race mirror active');
      t.expect(Math.abs(r.outward - 6) < 0.05, `race ${label}: exact 6 m/s outward (${r.outward})`);
      t.equal(r.galLoss, 2, `race ${label}: exact 2-gal loss`);
      t.equal(r.state, 'circle', `race ${label}: enters circle`);
      t.equal(r.parried, 1, `race ${label}: incoming soap parried once`);
      t.equal(r.live, 0, `race ${label}: incoming soap removed`);
      if (shot) t.expect(r.dist1 > r.dist0 + 0.3, `race ${label}: rival moved outward (${r.dist0} -> ${r.dist1})`);
    }

    await t.game('act', 'clock', null);
  },
}];
