// W1-P-N03 (slick-block-holds-line): Muted browser verification of protected slick contacts and blocked cue.
const opts = { seed: 42, mode: 'quick', count: 2, laps: 1, track: 'bathhouse-row', classId: 'soak', team: 'engine-six', paused: true };

async function start(t) {
  await t.waitIdle(12000);
  await t.game('setState', { settings: { sound: false, reducedMotion: true, seenIntro: true } });
  await t.game('newGame', opts);
  await t.game('act', 'skipCountdown');
}

export const tests = [{
  name: 'W1-P-N03 slick-block-holds-line: muted replay shows blocked cue on Loofah and zero spin/cue on Bubble Bath',
  viewports: ['desktop'],
  async run(t) {
    await start(t);
    const out = await t.page.evaluate(() => {
      const a = TR_APP.App, r = a.race, me = r.karts[r.player], rival = r.karts.find((k) => k !== me);
      a.track.zones = [];
      r.items.bubbles.length = 0; r.items.tickets.length = 0; r.items.judges.length = 0; r.items.live.length = 0;
      r.drivers = r.karts.map(() => null);
      const p0 = a.track.point(120, 0), c0 = a.track.at(120), yaw0 = Math.atan2(c0.tx, c0.tz);
      const place = () => {
        Object.assign(me, { x: p0.x, y: p0.y, z: p0.z, s: 120, d: 0, yaw: yaw0, vf: 0, vl: 0, yawRate: 0, state: 'run', stateT: 0, hitImmune: 0, bubbleT: 0, shield: 0, held: null, heldN: 0 });
        me.water.gal = me.water.cap;
        a.hud.clearCall();
        a.cam.shake = 0; a.cam.punch = 0;
      };
      const dropSlick = () => {
        r.items.live = [{ id: 8001, type: 'slick', owner: rival.id, x: me.x, y: me.y, z: me.z, s: me.s, t: 0, ttl: 22, arm: 0 }];
      };

      // Bubble Bath over slick for 12 ticks
      place(); me.bubbleT = 1; dropSlick();
      for (let i = 0; i < 12; i++) __game.step(1);
      const bubbleRes = { yaw: me.yaw - yaw0, yawRate: me.yawRate, gal: me.water.gal, state: me.state, slicks: r.items.live.length, call: a.hud.el.call.textContent, shake: a.cam.shake };

      // Loofah Shield (2 charges) over slick for 12 ticks (muted)
      place(); me.shield = 2; me.held = 'loofah'; me.heldN = 2; dropSlick();
      for (let i = 0; i < 12; i++) __game.step(1);
      const loofahRes = { yaw: me.yaw - yaw0, yawRate: me.yawRate, gal: me.water.gal, state: me.state, shield: me.shield, slicks: r.items.live.length, call: a.hud.el.call.textContent, shake: a.cam.shake, cues: a.audioState().cueN };

      return { bubbleRes, loofahRes };
    });
    t.log('W1-P-N03 browser', JSON.stringify(out));
    t.equal(out.bubbleRes.yaw, 0, 'Bubble Bath keeps straight heading');
    t.equal(out.bubbleRes.yawRate, 0, 'Bubble Bath adds zero yawRate');
    t.equal(out.bubbleRes.state, 'run', 'Bubble Bath stays running');
    t.equal(out.bubbleRes.slicks, 1, 'Bubble Bath does not consume slick');
    t.equal(out.bubbleRes.call, '', 'Bubble Bath raises no hit banner');

    t.equal(out.loofahRes.yaw, 0, 'Loofah block keeps straight heading');
    t.equal(out.loofahRes.yawRate, 0, 'Loofah block adds zero yawRate');
    t.equal(out.loofahRes.shield, 1, 'Loofah block spends one charge (2 -> 1)');
    t.equal(out.loofahRes.slicks, 0, 'Loofah block consumes slick');
    t.equal(out.loofahRes.shake, 0, 'Loofah block causes no hit camera shake');
    t.expect(/Blocked by your loofah/i.test(out.loofahRes.call), 'muted replay shows blocked HUD cue: ' + out.loofahRes.call);
    await t.waitFrames(2);
    await t.shot('w2-b01-slick-blocked');
  },
}];
