// W4-B01 (W2-S5-08 / sight-mountain-trio): Live browser verification of Hot Springs Mountain first ticket trio
// (283.5 / 288.5 / 293.5 m) readable one-side line, smooth zero-reversal collection & bypass (normal & Mirror),
// HUD ticket counter, 3-ticket judge trade reward, and 10 s respawn cooldown on desktop & mobile.
import fs from 'node:fs';
import path from 'node:path';

const OUT_DIR = process.env.W4_B01_SHOTS || '';

async function saveShot(t, name) {
  const buf = await t.page.screenshot();
  if (OUT_DIR) {
    fs.mkdirSync(OUT_DIR, { recursive: true });
    fs.writeFileSync(path.join(OUT_DIR, `${name}-${t.viewport}.png`), buf);
  }
  await t.shot(name);
}

export const tests = [
  {
    name: 'W2-S5-08 sight-mountain-trio: Hot Springs Mountain trio 0 smooth collection, bypass, Mirror parity, judge trade & cooldown',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await t.waitIdle(12000);
      await t.game('setState', { settings: { sound: false, tips: 'off', seenIntro: true, reducedMotion: true } });

      const runMode = async (mirror) => {
        const tag = mirror ? 'mirror' : 'normal';
        await t.game('newGame', { track: 'hs-mountain', team: 'engine-six', classId: 'soak', seed: 42, laps: 1, count: 1, mirror, paused: true });
        await t.waitIdle(12000);
        await t.game('act', 'skipCountdown');
        await t.game('act', 'clock', 1400);

        // Stage approach at s=273, d=2.9 looking directly down the smooth 3-ticket line (283.5 / 288.5 / 293.5 m)
        const layout = await t.page.evaluate(() => {
          const a = window.TR_APP.App, r = a.race, tr = a.track, me = r.karts[r.player];
          const s0 = 273, c0 = tr.at(s0), p0 = tr.point(s0, 2.9);
          Object.assign(me, { x: p0.x, y: p0.y, z: p0.z, s: s0, d: 2.9, yaw: Math.atan2(c0.tx, c0.tz), vf: 0, vl: 0, yawRate: 0, tickets: 0 });
          a.cam.snap();
          return r.items.tickets.slice(0, 3).map((tk) => ({ s: +tk.s.toFixed(1), d: +tk.d.toFixed(2), on: tk.on }));
        });
        await t.waitFrames(3);
        await saveShot(t, `w4-b01-hsm-trio-${tag}`);

        // 1. Smooth unbroken single-sign steering path through trio 0 (visual steer flips under Mirror!)
        const collect = await t.page.evaluate((mir) => {
          const a = window.TR_APP.App, r = a.race, tr = a.track, me = r.karts[r.player];
          for (let k = 0; k < 3; k++) { r.items.tickets[k].on = true; r.items.tickets[k].t = 0; }
          const s0 = 278, c0 = tr.at(s0), p0 = tr.point(s0, 2.9);
          Object.assign(me, { x: p0.x, y: p0.y, z: p0.z, s: s0, d: 2.9, yaw: Math.atan2(c0.tx, c0.tz), vf: 15, vl: 0, yawRate: 0, tickets: 0 });
          const visualSteer = mir ? 0.20 : -0.20;
          const simSteer = mir ? -visualSteer : visualSteer;
          __game.act('input', { push: 1, steer: simSteer, brake: false, hop: false, item: false });
          const pickups = [], trail = [];
          let prevTickets = 0;
          for (let i = 0; i < 110 && me.s < 298; i++) {
            __game.step(1);
            if (i % 10 === 0) trail.push({ s: +me.s.toFixed(1), d: +me.d.toFixed(2) });
            if (me.tickets > prevTickets) {
              prevTickets = me.tickets;
              pickups.push({ s: +me.s.toFixed(1), d: +me.d.toFixed(2), n: me.tickets });
            }
          }
          __game.act('input', null);
          return {
            visualSteer, simSteer, tickets: me.tickets, pickups, trail,
            endD: +me.d.toFixed(2),
            t0On: r.items.tickets[0].on,
            t0Cooldown: +r.items.tickets[0].t.toFixed(2),
          };
        }, mirror);
        await t.waitFrames(2);
        collect.hudTickets = await t.page.evaluate(() => document.querySelector('.hud-item .tickets')?.textContent?.trim() || '');
        t.log(`hsm-collect-${tag}`, JSON.stringify({ layout, collect }));
        t.equal(collect.tickets, 3, `${tag}: smooth zero-reversal steer collects all 3 mountain tickets`);
        t.equal(collect.pickups.length, 3, `${tag}: 3 distinct pickup events logged`);
        t.equal(collect.t0On, false, `${tag}: collected tickets enter cooldown`);
        t.expect(collect.t0Cooldown > 8 && collect.t0Cooldown <= 10, `${tag}: 10 s ticket cooldown intact (${collect.t0Cooldown} s)`);
        t.expect(/3/.test(collect.hudTickets), `${tag}: HUD shows 3 tickets (${collect.hudTickets})`);

        // 2. Deliberate bypass on the inside racing line keeps 0 tickets
        const bypass = await t.page.evaluate((mir) => {
          const a = window.TR_APP.App, r = a.race, tr = a.track, me = r.karts[r.player];
          for (let k = 0; k < 3; k++) { r.items.tickets[k].on = true; r.items.tickets[k].t = 0; }
          const s0 = 278, c0 = tr.at(s0), p0 = tr.point(s0, -2.2);
          Object.assign(me, { x: p0.x, y: p0.y, z: p0.z, s: s0, d: -2.2, yaw: Math.atan2(c0.tx, c0.tz), vf: 15, vl: 0, yawRate: 0, tickets: 0 });
          const visualSteer = mir ? 0.35 : -0.35;
          const simSteer = mir ? -visualSteer : visualSteer;
          __game.act('input', { push: 1, steer: simSteer, brake: false, hop: false, item: false });
          for (let i = 0; i < 110 && me.s < 298; i++) __game.step(1);
          __game.act('input', null);
          return { tickets: me.tickets, endS: +me.s.toFixed(1), endD: +me.d.toFixed(2), allOn: r.items.tickets.slice(0, 3).every((tk) => tk.on) };
        }, mirror);
        t.log(`hsm-bypass-${tag}`, JSON.stringify(bypass));
        t.equal(bypass.tickets, 0, `${tag}: deliberate inside bypass collects 0 tickets`);
        t.equal(bypass.allOn, true, `${tag}: bypassed tickets remain active`);

        // 3. On normal run, also verify 3-ticket judge trade stays unchanged (spends 3 for 1.5 s headstart)
        if (!mirror) {
          const trade = await t.page.evaluate(() => {
            const a = window.TR_APP.App, r = a.race, tr = a.track, me = r.karts[r.player], j = r.items.judges[0];
            me.tickets = 3; me.bribes = 0; me.boostT = 0; me.boostKind = null; me._judge = null;
            const dMid = (j.d0 + j.d1) / 2, sStart = tr.wrapS(j.s - 9), c = tr.at(sStart), p = tr.point(sStart, dMid);
            Object.assign(me, { x: p.x, y: p.y, z: p.z, s: sStart, d: dMid, yaw: Math.atan2(c.tx, c.tz), vf: 14, vl: 0 });
            __game.act('input', { push: 1, steer: 0, brake: false, hop: false, item: false });
            for (let i = 0; i < 60 && me.bribes < 1; i++) __game.step(1);
            __game.act('input', null);
            return { tickets: me.tickets, bribes: me.bribes, boostKind: me.boostKind, boostT: +me.boostT.toFixed(2) };
          });
          t.log('hsm-judge-trade', JSON.stringify(trade));
          t.expect(trade.tickets === 0 && trade.bribes === 1 && trade.boostKind === 'headstart' && trade.boostT >= 1.4,
            `3-ticket judge trade grants 1.5 s headstart boost (${JSON.stringify(trade)})`);
        }
      };

      await runMode(false);
      await runMode(true);
      await t.game('act', 'clock', null);
    },
  },
];
