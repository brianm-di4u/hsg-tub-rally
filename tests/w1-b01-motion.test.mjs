// W4-P-N03. Exercise real media changes, including the two explicit overrides.
import { DEFAULT_SAVE, createSaveWriter } from '../src/js/save.js';

const key = 'hsg-tub-rally-v1';
const chip = '.chip[data-k="reducedMotion"]';
const opts = { track: 'bathhouse-row', team: 'engine-six', classId: 'soak', seed: 42, laps: 1 };
const system = async (t, reduced) => {
  await t.page.emulateMedia({ reducedMotion: reduced ? 'reduce' : 'no-preference' });
  await t.waitFrames(3);
};
async function profile(t, reducedMotion = null) {
  await t.waitIdle(12000);
  const save = DEFAULT_SAVE();
  Object.assign(save.settings, { sound: false, vibration: true, reducedMotion, seenIntro: true });
  await t.page.evaluate(([k, s]) => localStorage.setItem(k, JSON.stringify(s)), [key, save]);
  await t.reload(); await t.waitIdle(12000);
}
async function check(t, saved, effective) {
  const result = await t.page.evaluate(async ([key, chip]) => {
    await TR_APP.App.saving;
    const a = TR_APP.App;
    return {
      system: matchMedia('(prefers-reduced-motion: reduce)').matches,
      stored: JSON.parse(localStorage.getItem(key)).settings.reducedMotion,
      live: a.save.settings.reducedMotion, resolved: a.reducedMotion,
      body: document.body.classList.contains('reduced-motion'),
      pressed: [...document.querySelectorAll(chip)].filter(e => e.ariaPressed === 'true' && e.classList.contains('sel')).map(e => e.dataset.v),
      inherited: /system/i.test(document.querySelector('.panel.settings').innerText),
      quiet: /Motion is Reduced, so Vibration is off too/.test(document.querySelector('.panel.settings').innerText),
      focus: document.activeElement.dataset.k,
    };
  }, [key, chip]);
  t.log('settings', JSON.stringify(result));
  t.equal([result.live, result.stored], [saved, saved], 'system changes never edit a save');
  t.equal([result.body, result.resolved, result.quiet], [effective, effective, effective], 'effective motion across body, renderer and vibration note');
  t.equal(result.inherited, saved === null, 'inheritance is identified');
  t.equal(result.pressed, [String(effective)], 'one visible, pressed choice');
}
const pose = (t) => t.page.evaluate(() => {
  const a = TR_APP.App, v = a.views[a.race.player];
  return { shader: v.mat.uniforms.uTime.value, bob: a.fx.bobT, marker: v.marker.position.y, spin: v.marker.getWorldQuaternion(new THREE.Quaternion()).toArray().map(n => +n.toFixed(6)), clouds: TR_FINALE.state().cloudSpin };
});
const feedback = async (t) => t.page.evaluate(async () => {
  const calls = [], motors = [];
  let leak = 0;
  Object.defineProperty(navigator, 'vibrate', { configurable: true, value: n => { if (n !== 0) calls.push(n); return true; } });
  const getPads = navigator.getGamepads;
  const pad = { index: 0, connected: true, axes: [0, 0, 0, 0], buttons: Array.from({ length: 16 }, () => ({ pressed: false, value: 0 })), vibrationActuator: { playEffect: (type, o) => { motors.push(o.duration); return Promise.resolve(); }, reset: () => Promise.resolve() } };
  navigator.getGamepads = () => [pad];
  // 1. Touch participating -> only phone vibrates, idle pad stays quiet
  window.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch', bubbles: true }));
  __game.act('event', { type: 'wall', v: 8 });
  if (motors.length) leak += motors.length;
  // 2. Active pad participating -> only pad rumbles, phone stays quiet
  const callsBeforePad = calls.length;
  await new Promise(requestAnimationFrame);
  pad.buttons[0] = { pressed: true, value: 1 };
  await new Promise(requestAnimationFrame);
  await new Promise(requestAnimationFrame);
  pad.buttons[0] = { pressed: false, value: 0 };
  await new Promise(requestAnimationFrame);
  __game.act('event', { type: 'wall', v: 8 });
  if (calls.length !== callsBeforePad) leak += calls.length - callsBeforePad;
  navigator.getGamepads = getPads;
  return { calls, motors, leak, edge: document.querySelector('.hud-warn').dataset.edge,
    anim: ['.hud-warn i', '.hud-item .bubble'].map(s => getComputedStyle(document.querySelector(s)).animationName),
    transitions: ['.hud-task', '.hud-call'].map(s => getComputedStyle(document.querySelector(s)).transitionDuration),
    playing: document.getAnimations().map(a => a.animationName || a.transitionProperty) };
});
const hazard = async t => {
  await t.page.evaluate(() => {
    const a = TR_APP.App, r = a.race, k = r.karts[r.player];
    __game.setState({ kart: { held: 'jet3' } });
    r.items.live = [{ id: 700, type: 'duck', owner: (k.id + 1) % r.karts.length, target: k.id,
      x: k.x - Math.sin(k.yaw) * 15, z: k.z - Math.cos(k.yaw) * 15, y: k.y, t: 5, ttl: 9, s: k.s - 15, d: k.d, v: 30 }];
  });
  await t.waitFrames(2);
};
export const tests = [
  {
    name: 'Motion keeps the nullable save contract',
    node: true,
    run(t) {
      for (const value of [null, true, false, 'false', {}, 1]) {
        const read = () => JSON.stringify({ v: 1, settings: { reducedMotion: value } });
        t.equal(createSaveWriter({ read }).load().settings.reducedMotion, typeof value === 'boolean' ? value : null, 'valid preference or inherit');
      }
    },
  },
  {
    name: 'Fresh motion controls the picker, preview and live hold without moving targets',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await t.waitIdle(12000);
      await t.page.evaluate(() => {
        window.__TEST__ = false;
        window.visits = [];
        document.addEventListener('click', () => {
          const heading = document.querySelector('.panel > canvas[data-pixel]:first-child, .logo');
          const frames = heading?.getAnimations()[0]?.effect.getKeyframes();
          visits.push([__game.getState().screen, document.activeElement.dataset.act, frames?.[0].transform || 'none']);
        });
      });
      const activate = async action => {
        const b = t.page.locator('[data-act="' + action + '"]');
        if (t.viewport === 'mobile') await b.tap();
        else await b.press('Enter');
      };
      await activate('quick');
      const preview = () => t.page.evaluate(() => {
        const p = TR_APP.App.preview;
        return [p.pose.yaw, p.k.runPhase, p.view.mat.uniforms.uTime.value];
      });
      await t.page.waitForFunction(() => !!TR_APP.App.preview?.pose);
      await activate('back');
      await system(t, true);
      await activate('quick');
      await t.page.waitForFunction(() => !!TR_APP.App.preview?.pose);
      const p = await preview(), draw = (await t.state()).render.drawn;
      await t.page.waitForFunction(n => __game.getState().render.drawn > n, draw);
      t.equal(await preview(), p, 'preview remains steady');
      await activate('back');
      const visits = await t.page.evaluate(() => visits);
      t.log('navigation', JSON.stringify(visits), 'preview', JSON.stringify(p));
      t.equal(visits.map(v => v[0]), ['teams', 'title', 'teams', 'title'], 'exactly one change per action');
      t.equal(visits.map(v => v[2]), ['translateX(8px)', 'translateX(-8px)', 'none', 'none'], 'direction only in Full');
      t.equal((await t.state()).settings.reducedMotion, null, 'fresh user still inherits');
      await activate('settings');
      await t.page.locator('[data-k=sound][data-v=false]').click();
      await t.page.locator('[data-k=vibration][data-v=true]').click();
      await check(t, null, true);
      await system(t, false);
      await t.game('newGame', { ...opts, track: 'park-avenue' });
      await t.game('act', 'skipCountdown');
      const trace = await t.page.evaluate(async () => {
        const a = TR_APP.App, k = a.race.karts[a.race.player], v = a.views[k.id];
        k.drift = 1; k.charge = 1.2; k.stage = 1;
        __game.act('event', { type: 'boost', kind: 'hot' });
        __game.scene('pause');
        const rows = [];
        const sample = () => rows.push({ hash: __game.act('hash'), charge: v.charge.material.uniforms.uFill.value,
          shader: v.mat.uniforms.uTime.value, bob: a.fx.bobT, wheel: v.wheelA, time: a.time, hold: a.resumeT });
        await new Promise(requestAnimationFrame); sample();
        await new Promise(requestAnimationFrame); sample();
        document.querySelector('[data-act=resume]').click();
        await new Promise(requestAnimationFrame); sample();
        return rows;
      });
      t.log('pause to resume', JSON.stringify(trace));
      t.expect(trace[2].hold > 0 && trace[0].charge > 0, 'charge visible across pause and resume');
      for (const { hold, ...row } of trace.slice(1)) t.equal(row, { ...trace[0], hold: undefined }, 'held visuals and simulation');
      await t.page.waitForFunction(() => __game.getState().resumeHold === 0);
      await t.page.waitForFunction(hash => __game.act('hash') !== hash, trace[0].hash);
    },
  },
  {
    name: 'Motion follows the system through focus and interruption, then keeps each explicit override',
    viewports: ['desktop', 'mobile'], reducedMotion: true,
    async run(t) {
      await profile(t);
      await t.game('scene', 'settings');
      await t.page.locator(chip).last().focus();
      await t.shot('motion-system');
      await check(t, null, true);
      await system(t, false); await check(t, null, false);
      t.expect(await t.page.locator(chip + ':focus').count() === 1, 'system change retained focus');
      await t.game('newGame', opts);
      await t.game('act', 'skipCountdown');
      t.log('renderer', JSON.stringify(await t.game('act', 'gfx')));
      const start = (await t.state()).steps;
      await system(t, true);
      const before = await pose(t);
      await t.waitFrames(4);
      const after = await pose(t), f = await feedback(t);
      t.log('live', JSON.stringify({ start, end: (await t.state()).steps, before, after, f }));
      t.expect((await t.state()).steps > start, 'race advances during preference change');
      t.equal(f.motors, [], 'live system reduction silences rumble');
      t.equal(f.calls, [], 'live system reduction silences vibration');
      t.equal([after.shader, after.bob, after.marker], [before.shader, before.bob, before.marker], 'world and marker stand still in a moving race');
      await t.page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { configurable: true, value: true });
        document.dispatchEvent(new Event('visibilitychange'));
      });
      const hash = await t.game('act', 'hash');
      await system(t, false);
      await t.page.evaluate(() => { delete document.hidden; document.dispatchEvent(new Event('visibilitychange')); });
      await t.page.click('[data-act=settings]'); await check(t, null, false);
      await system(t, true); await check(t, null, true);
      for (const value of [false, true]) {
        await t.page.locator(chip + '[data-v="' + value + '"]').click();
        await check(t, value, value);
        t.expect(await t.page.locator(chip + ':focus').count() === 1, 'explicit choice retains focus');
        await system(t, value); await check(t, value, value);
        await system(t, !value); await check(t, value, value);
      }
      await t.shot('motion-override');
      t.log('recovery', JSON.stringify({ hidden: hash, held: await t.game('act', 'hash') }));
      t.equal(await t.game('act', 'hash'), hash, 'settings kept the hidden race paused');
      await t.page.click('[data-act=back]'); await t.page.click('[data-act=resume]');
      await t.page.waitForFunction(h => __game.act('hash') !== h, hash);
      await t.reload(); await t.waitIdle(12000);
      await t.game('scene', 'settings'); await check(t, true, true);
    },
  },
  {
    name: 'Manual motion controls muted feedback, judge prompts and finish even against system defaults',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      for (const reduced of [false, true]) {
        await system(t, !reduced); await profile(t, reduced);
        await t.game('newGame', { ...opts, paused: true });
        await t.game('act', 'skipCountdown'); await hazard(t);
        const f = await feedback(t);
        t.log('override', reduced, JSON.stringify(f));
        t.equal(f.motors, reduced ? [] : [40], 'only Full rumbles');
        t.equal(f.calls, reduced ? [] : [15], 'only Full vibrates');
        t.equal(f.leak, 0, 'only participating device pulses');
        t.equal(f.edge, 'behind', 'bearing remains visible');
        t.equal(f.anim, reduced ? ['none', 'none'] : ['warn-pulse', 'pop'], 'warning and pickup use the override');
        if (reduced) {
          t.equal(f.playing, [], 'no animation in Reduced');
          t.equal(f.transitions, ['0s', '0s'], 'no judge or call scaling');
        }
        await t.game('act', 'input', { item: true, steer: 0, push: 0, hop: false, brake: false });
        const jet = await t.game('step', 1);
        await t.game('act', 'input', null);
        t.expect(jet.race.karts[jet.race.player].boostT > 0, 'Jet accepted');
        t.log('jet', jet.race.karts[jet.race.player].boostT);
        await t.waitFrames(2);
        t.expect(await t.game('act', 'hit', 4), 'four-gallon loss accepted');
        await t.game('step', 7);
        await t.waitFrames(2);
        await t.shot('motion-loss-' + (reduced ? 'reduced' : 'full'));
        await t.game('act', 'clock', 1400); await t.waitFrames(2);
        const p = await pose(t);
        await t.game('act', 'clock', 1600); await t.waitFrames(2);
        const q = await pose(t);
        t.log('pose', JSON.stringify({ p, q }));
        t.expect([...p.spin, ...q.spin].every(Number.isFinite), 'finite orientation after gear use');
        if (reduced) {
          t.equal(p, q, 'no optional drift or spin');
          t.equal(await t.game('act', 'fxCount'), 0, 'no decoration after boost or loss');
          t.equal(await t.page.evaluate(() => [TR_APP.App.cam.shake, TR_APP.App.cam.roll, TR_APP.App.cam.punch]), [0, 0, 0], 'no camera impulse');
        }
        else t.expect(p.shader !== q.shader && p.bob !== q.bob && p.marker !== q.marker, 'Full world moves');
        await t.game('act', 'clock', null);
      }
      await t.game('newGame', { ...opts, paused: true, mode: 'row', heatTeams: [opts.team, 'lather-linen'] });
      await t.game('act', 'skipCountdown');
      await t.page.evaluate(() => __game.act('teleport', TR_APP.App.race.row.stops[0].s, 0));
      await t.game('step', 5); await t.waitFrames(2);
      const task = () => t.page.evaluate(() => { const r = TR_APP.App.race; return r.karts[r.player].task; });
      const atStop = await task();
      t.expect(atStop && await t.page.locator('.hud-task.show').isVisible(), 'steady judge prompt');
      t.log('judge', JSON.stringify(atStop));
      await t.shot('motion-judge');
      await t.game('scene', 'pause');
      await t.page.evaluate(() => {
        window.lose = TR_APP.App.renderer.gl.getContext().getExtension('WEBGL_lose_context');
        window.lose.loseContext();
      });
      await t.page.waitForFunction(() => TR_APP.App.glLost);
      await system(t, true);
      await t.page.evaluate(() => window.lose.restoreContext());
      await t.page.waitForFunction(() => !TR_APP.App.glLost);
      await t.waitFrames(2);
      t.log('restored', JSON.stringify(await task()));
      t.equal(await task(), atStop, 'graphics interruption kept task state');
      await t.game('newGame', { ...opts, paused: true, autoplay: true });
      await t.stepUntil(s => !!s.race.karts[s.race.player].finished, { max: 60 * 300, chunk: 30 });
      await t.waitFrames(3);
      const ceremony = await t.page.evaluate(() => TR_FINALE.state().ceremony);
      t.log('finish', JSON.stringify(ceremony));
      t.expect(ceremony?.place > 0, 'finish remains readable');
      await t.shot('motion-finish');
      const decorate = () => t.page.evaluate(() => {
        const a = TR_APP.App, fx = a.fx, beads = [];
        for (let i = 0; i < fx.life.length; i++) if (fx.life[i] > 0) beads.push([...fx.pp.slice(3*i,3*i+3), fx.ps[i]]);
        return beads;
      });
      const badge = await decorate();
      await t.game('act', 'clock', 5000); await t.waitFrames(2);
      await t.game('act', 'clock', 5100); await t.waitFrames(2);
      const next = await decorate();
      t.log('static finish', badge.length, next.length, JSON.stringify({ before: badge.slice(0, 4), after: next.slice(0, 4) }));
      t.expect(badge.length > 0 && JSON.stringify(badge) === JSON.stringify(next), 'the small finish accent never flies or pulses');
    },
  },
];
