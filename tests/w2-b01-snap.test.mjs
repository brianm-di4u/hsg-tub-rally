// W1-S3-08 (snap-before-contact): Browser verification of last-tick Towel Snap confirmation cue and control hit.
const opts = { seed: 42, mode: 'quick', count: 2, laps: 1, track: 'bathhouse-row', classId: 'soak', team: 'engine-six', paused: true };

async function start(t) {
  await t.waitIdle(12000);
  await t.game('setState', { settings: { sound: false, reducedMotion: true, seenIntro: true } });
  await t.game('newGame', opts);
  await t.game('act', 'skipCountdown');
}

export const tests = [{
  name: 'W1-S3-08 snap-before-contact: muted browser last-tick Towel Snap shows confirmation and prevents fumble',
  viewports: ['desktop'],
  async run(t) {
    await start(t);
    const res = await t.page.evaluate(() => {
      const a = TR_APP.App, r = a.race, me = r.karts[r.player], rival = r.karts.find((k) => k !== me);
      a.track.zones = [];
      r.items.bubbles.length = 0; r.items.tickets.length = 0; r.items.judges.length = 0; r.items.live.length = 0;
      r.drivers = r.karts.map(() => null);
      r.time = 10;
      const p0 = a.track.point(120, 0), c0 = a.track.at(120), yaw0 = Math.atan2(c0.tx, c0.tz);
      const stage = () => {
        Object.assign(me, { x: p0.x, y: p0.y, z: p0.z, s: 120, d: 0, yaw: yaw0, vf: 0, vl: 0, yawRate: 0, state: 'run', stateT: 0, hitImmune: 0, bubbleT: 0, shield: 0, held: 'towel', heldN: 1 });
        me.items = { towel: true, mat: true, soap: true, loofah: true };
        me.dropped = null;
        me.water.gal = me.water.cap;
        a.hud.clearCall();
        const s = a.track.wrapS(me.s - 2.1), p = a.track.point(s, 0);
        r.items.live = [{ id: 701, type: 'duck', owner: rival.id, target: me.id, s, d: 0, x: p.x, y: p.y + 0.4, z: p.z, v: 30, t: 1, ttl: 10 }];
      };

      // Control without snap -> hit
      stage();
      __game.act('input', { steer: 0, push: 0, brake: false, hop: false, item: false });
      __game.step(1);
      const ctrl = { state: me.state, gal: me.water.gal, items: Object.values(me.items).filter(Boolean).length };

      // Last-tick snap -> parried cleanly with HUD confirmation
      stage();
      __game.act('input', { steer: 0, push: 0, brake: false, hop: false, item: true });
      __game.step(1);
      __game.act('input', null);
      const parried = { state: me.state, gal: me.water.gal, held: me.held, live: r.items.live.length, call: a.hud.el.call.textContent, items: Object.values(me.items).filter(Boolean).length };
      return { ctrl, parried };
    });
    t.log('W1-S3-08 browser', JSON.stringify(res));
    t.equal(res.ctrl.state, 'circle', 'control without snap hits');
    t.equal(res.ctrl.items, 3, 'control drops one gear item');
    t.equal(res.parried.state, 'run', 'last-tick snap prevents fumble');
    t.equal(res.parried.gal, 42, 'no water spill on parry');
    t.equal(res.parried.held, null, 'towel spent');
    t.equal(res.parried.live, 0, 'incoming duck removed');
    t.equal(res.parried.items, 4, 'all 4 gear items retained');
    t.expect(/Swatted/i.test(res.parried.call), 'visible parry confirmation: ' + res.parried.call);
    await t.game('act', 'clock', 10000);
    await t.waitFrames(2);
    await t.shot('w2-b01-snap-parry');
  },
}];
