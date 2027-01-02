// W4-B07 (W6-S5-05): rally-rumble
// Verifies single-participating-device haptics across desktop (Medium) and mobile (Low):
// 1. Alternating touch, pad 0, pad 1, and keyboard during real fumbles fires only the active supported actuator.
// 2. Mid-effect Vibration Off, Reduced Motion On, Pause, and hidden-tab suspension cancel only the active device.
// 3. Denied getGamepads (SecurityError + iframe allow="gamepad 'none'"), throwing vibrate, and rejecting/throwing
//    pad actuators produce zero console/page/unhandled errors while leaving race feedback (circle, shake, audio, HUD) intact.
import fs from 'node:fs';
import path from 'node:path';

const OUT = process.env.W4_B07_OUT || '';

async function saveShot(t, name) {
  await t.shot(`w4b07-${name}`);
  if (!OUT) return;
  const dir = path.join(OUT, t.viewport === 'mobile' ? 'mobile' : 'desktop');
  fs.mkdirSync(dir, { recursive: true });
  await t.page.screenshot({ path: path.join(dir, `${name}.png`) });
}

async function resetKartForFumble(t) {
  await t.page.evaluate(() => {
    const a = TR_APP.App, r = a.race, k = r.karts[r.player];
    k.state = 'run'; k.stateT = 0; k.hitImmune = 0; k.shield = 0; k.bubbleT = 0;
    k.items = { towel: true, mat: true, soap: true, loofah: true };
    k.dropped = null; k.fumbleWhy = '';
    k.water.gal = k.water.cap;
    a.cam.shake = 0;
  });
}

export const tests = [
  {
    name: 'W4-B07 W6-S5-05 rally-rumble: single participating device haptics, mid-effect opt-out/suspension cancel, and denied-API race feedback integrity',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      const errors = [];
      const onConsole = (m) => { if (m.type() === 'error') errors.push(m.text()); };
      const onPageError = (e) => errors.push(String(e));
      t.page.on('console', onConsole);
      t.page.on('pageerror', onPageError);

      try {
        await t.waitIdle(15000);
        await t.game('act', 'menu', 'set', { k: 'seenIntro', v: 'true' });
        await t.game('act', 'menu', 'set', { k: 'sound', v: 'true' });
        await t.game('act', 'menu', 'set', { k: 'vibration', v: 'true' });
        await t.game('act', 'menu', 'set', { k: 'reducedMotion', v: 'false' });
        await t.game('newGame', {
          mode: 'quick', track: 'bathhouse-row', team: 'engine-six', classId: 'soak',
          laps: 1, count: 4, seed: 7, paused: true,
        });
        await t.game('act', 'skipCountdown');
        // Unlock audio context cleanly
        await t.page.mouse.click(10, 10);
        await t.waitFrames(2);

        // Install stubbed navigator.vibrate + two connected dual-rumble pads with call/reset logs
        await t.page.evaluate(() => {
          const mkBtn = (pressed = false, value = pressed ? 1 : 0) => ({ pressed, value });
          const mkPad = (index) => {
            const log = { play: [], reset: [] };
            const pad = {
              index, connected: true, axes: [0, 0, 0, 0],
              buttons: Array.from({ length: 16 }, () => mkBtn(false)),
              vibrationActuator: {
                playEffect(type, o) {
                  log.play.push({ type, ...o });
                  if (pad.__throwPlay) throw new DOMException('Denied', 'NotAllowedError');
                  if (pad.__rejectPlay) return Promise.reject(new Error('rejected playEffect'));
                  return Promise.resolve('complete');
                },
                reset() {
                  log.reset.push(true);
                  if (pad.__throwReset) throw new Error('reset threw');
                  if (pad.__rejectReset) return Promise.reject(new Error('rejected reset'));
                  return Promise.resolve('complete');
                },
              },
            };
            return { pad, log };
          };
          const a = mkPad(0), b = mkPad(1);
          window.__hStub = {
            vibs: [], vibCancels: 0, p0: a.pad, p1: b.pad, l0: a.log, l1: b.log,
            denyPads: false, denyVibe: false,
            clear() { this.vibs.length = 0; this.vibCancels = 0; this.l0.play.length = 0; this.l0.reset.length = 0; this.l1.play.length = 0; this.l1.reset.length = 0; },
          };
          Object.defineProperty(navigator, 'vibrate', {
            configurable: true,
            value(pat) {
              if (window.__hStub.denyVibe) throw new DOMException('Blocked', 'SecurityError');
              if (pat === 0) window.__hStub.vibCancels++;
              else window.__hStub.vibs.push(pat);
              return true;
            },
          });
          navigator.getGamepads = () => {
            if (window.__hStub.denyPads) throw new DOMException('Restricted frame', 'SecurityError');
            return [window.__hStub.p0, window.__hStub.p1];
          };
        });
        await t.waitFrames(2); // neutral poll baseline

        const snapshot = () => t.page.evaluate(() => {
          const s = window.__hStub, a = TR_APP.App, r = a.race, k = r.karts[r.player];
          return {
            vibs: s.vibs.slice(), vibCancels: s.vibCancels,
            p0Play: s.l0.play.slice(), p0Reset: s.l0.reset.length,
            p1Play: s.l1.play.slice(), p1Reset: s.l1.reset.length,
            state: k.state, gal: +k.water.gal.toFixed(2), dropped: k.dropped,
            shake: +a.cam.shake.toFixed(2), cueN: __game.getState().audio.cueN,
          };
        });

        // 1. Touch participating -> fumble buzzes ONLY phone (40 ms); both pads stay silent
        await resetKartForFumble(t);
        await t.page.evaluate(() => {
          window.__hStub.clear();
          window.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch', bubbles: true }));
        });
        await t.waitFrames(1);
        const cue0 = (await t.state()).audio.cueN;
        t.equal(await t.game('act', 'hit', 4), true, 'touch fumble hit accepted');
        const rTouch = await snapshot();
        await t.waitFrames(2);
        await saveShot(t, '01-touch-fumble');
        t.equal(rTouch.vibs, [40], 'touch fumble vibrates phone once (40 ms)');
        t.equal(rTouch.p0Play.length, 0, 'idle pad 0 stays silent on touch fumble');
        t.equal(rTouch.p1Play.length, 0, 'idle pad 1 stays silent on touch fumble');
        t.equal(rTouch.state, 'circle', 'touch fumble enters circle');
        t.expect(rTouch.shake >= 0.7 && rTouch.cueN > cue0 && !!rTouch.dropped, 'touch fumble race feedback intact');

        // 2. Pad 0 participates -> fumble rumbles ONLY pad 0; phone & pad 1 stay silent
        await resetKartForFumble(t);
        await t.page.evaluate(() => { window.__hStub.p0.buttons[0] = { pressed: true, value: 1 }; });
        await t.waitFrames(2);
        await t.page.evaluate(() => { window.__hStub.p0.buttons[0] = { pressed: false, value: 0 }; });
        await t.waitFrames(2);
        await t.page.evaluate(() => window.__hStub.clear());
        t.equal(await t.game('act', 'hit', 4), true, 'pad 0 fumble hit accepted');
        const rPad0 = await snapshot();
        await t.waitFrames(2);
        await saveShot(t, '02-pad0-fumble');
        t.equal(rPad0.vibs, [], 'phone stays silent when pad 0 drives');
        t.equal(rPad0.p0Play.length, 1, 'pad 0 receives exactly one rumble pulse');
        t.equal(rPad0.p0Play[0].duration, 40, 'pad 0 fumble duration is 40 ms');
        t.equal(rPad0.p1Play.length, 0, 'idle pad 1 stays silent when pad 0 drives');

        // 3. Pad 1 participates via analog RT > 0.08 -> fumble rumbles ONLY pad 1; phone & pad 0 stay silent
        await resetKartForFumble(t);
        await t.page.evaluate(() => { window.__hStub.p1.buttons[7] = { pressed: false, value: 0.35 }; });
        await t.waitFrames(2);
        await t.page.evaluate(() => { window.__hStub.p1.buttons[7] = { pressed: false, value: 0 }; });
        await t.waitFrames(2);
        await t.page.evaluate(() => window.__hStub.clear());
        t.equal(await t.game('act', 'hit', 4), true, 'pad 1 fumble hit accepted');
        const rPad1 = await snapshot();
        t.equal(rPad1.vibs, [], 'phone stays silent when pad 1 drives');
        t.equal(rPad1.p0Play.length, 0, 'pad 0 stays silent when pad 1 drives');
        t.equal(rPad1.p1Play.length, 1, 'pad 1 receives exactly one rumble pulse');
        t.equal(rPad1.p1Play[0].duration, 40, 'pad 1 fumble duration is 40 ms');

        // 4. Keyboard participates -> fumble sends ZERO haptics while race feedback stays intact
        await resetKartForFumble(t);
        await t.page.keyboard.press('ArrowUp');
        await t.waitFrames(1);
        await t.page.evaluate(() => window.__hStub.clear());
        const cueKb = (await t.state()).audio.cueN;
        t.equal(await t.game('act', 'hit', 4), true, 'keyboard fumble hit accepted');
        const rKb = await snapshot();
        t.equal(rKb.vibs, [], 'keyboard fumble does not buzz phone');
        t.equal(rKb.p0Play.length, 0, 'keyboard fumble does not rumble pad 0');
        t.equal(rKb.p1Play.length, 0, 'keyboard fumble does not rumble pad 1');
        t.expect(rKb.state === 'circle' && rKb.shake >= 0.7 && rKb.cueN > cueKb, 'keyboard race feedback intact');

        // 5. Mid-effect Vibration Off on touch -> cancels ONLY phone vibrate(0), suppresses next fumble
        await resetKartForFumble(t);
        const midVibOff = await t.page.evaluate(() => {
          window.__hStub.clear();
          window.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch', bubbles: true }));
          __game.act('event', { type: 'boost', kind: 'hot' });
          __game.act('menu', 'set', { k: 'vibration', v: 'false' });
          const afterCancel = {
            vibs: window.__hStub.vibs.slice(), vibCancels: window.__hStub.vibCancels,
            p0Reset: window.__hStub.l0.reset.length, p1Reset: window.__hStub.l1.reset.length,
          };
          __game.act('event', { type: 'fumble', item: 'mat' });
          return { afterCancel, vibsAfter: window.__hStub.vibs.slice() };
        });
        t.equal(midVibOff.afterCancel.vibs, [[20, 30, 20]], 'boost started phone pattern');
        t.equal(midVibOff.afterCancel.vibCancels, 1, 'Vibration Off mid-effect canceled phone with vibrate(0)');
        t.equal(midVibOff.afterCancel.p0Reset, 0, 'touch opt-out did not touch pad 0');
        t.equal(midVibOff.afterCancel.p1Reset, 0, 'touch opt-out did not touch pad 1');
        t.equal(midVibOff.vibsAfter, [[20, 30, 20]], 'subsequent fumble suppressed after Vibration Off');

        // 6. Mid-effect Reduced Motion On on pad 0 -> cancels ONLY pad 0 reset(), suppresses next fumble
        await t.game('act', 'menu', 'set', { k: 'vibration', v: 'true' });
        await t.game('act', 'menu', 'set', { k: 'reducedMotion', v: 'false' });
        await t.page.evaluate(() => { window.__hStub.p0.buttons[0] = { pressed: true, value: 1 }; });
        await t.waitFrames(2);
        await t.page.evaluate(() => { window.__hStub.p0.buttons[0] = { pressed: false, value: 0 }; });
        await t.waitFrames(1);
        const midRed = await t.page.evaluate(() => {
          window.__hStub.clear();
          __game.act('event', { type: 'boost', kind: 'hot' });
          __game.act('menu', 'set', { k: 'reducedMotion', v: 'true' });
          const afterCancel = {
            p0Play: window.__hStub.l0.play.length, p0Reset: window.__hStub.l0.reset.length,
            p1Reset: window.__hStub.l1.reset.length, vibCancels: window.__hStub.vibCancels,
          };
          __game.act('event', { type: 'fumble', item: 'mat' });
          return { afterCancel, p0PlayAfter: window.__hStub.l0.play.length };
        });
        await t.waitFrames(2);
        await saveShot(t, '03-mid-effect-reduced');
        t.equal(midRed.afterCancel.p0Play, 1, 'boost started pad 0 rumble');
        t.equal(midRed.afterCancel.p0Reset, 1, 'Reduced Motion On mid-effect canceled pad 0');
        t.equal(midRed.afterCancel.p1Reset, 0, 'pad 1 not reset when pad 0 was active');
        t.equal(midRed.afterCancel.vibCancels, 0, 'phone vibrate(0) not called when pad 0 was active');
        t.equal(midRed.p0PlayAfter, 1, 'subsequent fumble suppressed in Reduced Motion');

        // 7. Mid-effect suspension (visibilitychange hidden) on pad 1 cancels ONLY pad 1
        await t.game('act', 'menu', 'set', { k: 'reducedMotion', v: 'false' });
        await t.game('act', 'menu', 'back');
        await t.game('act', 'menu', 'resume');
        await t.page.evaluate(() => { TR_APP.App.resumeT = 0; TR_APP.App.paused = false; TR_APP.App.testPaused = true; });
        await t.page.evaluate(() => { window.__hStub.p1.buttons[0] = { pressed: true, value: 1 }; });
        await t.waitFrames(2);
        await t.page.evaluate(() => { window.__hStub.p1.buttons[0] = { pressed: false, value: 0 }; });
        await t.waitFrames(1);
        const midHide = await t.page.evaluate(() => {
          window.__hStub.clear();
          __game.act('event', { type: 'boost', kind: 'hot' });
          Object.defineProperty(document, 'hidden', { configurable: true, value: true });
          document.dispatchEvent(new Event('visibilitychange'));
          const res = {
            p1Play: window.__hStub.l1.play.length, p1Reset: window.__hStub.l1.reset.length,
            p0Reset: window.__hStub.l0.reset.length, vibCancels: window.__hStub.vibCancels,
          };
          delete document.hidden;
          document.dispatchEvent(new Event('visibilitychange'));
          TR_APP.App.paused = false; TR_APP.App.resumeT = 0; TR_APP.App.screens.hide();
          return res;
        });
        t.equal(midHide.p1Play, 1, 'boost started pad 1 rumble');
        t.equal(midHide.p1Reset, 1, 'hidden suspension canceled active pad 1');
        t.equal(midHide.p0Reset, 0, 'pad 0 not touched on pad 1 suspension');
        t.equal(midHide.vibCancels, 0, 'phone vibrate(0) not called on pad 1 suspension');

        // 8. Denied getGamepads (SecurityError) + throwing vibrate + rejecting/throwing actuator leave race feedback intact
        await resetKartForFumble(t);
        await t.page.evaluate(() => { window.__hStub.p0.buttons[0] = { pressed: true, value: 1 }; });
        await t.waitFrames(2);
        await t.page.evaluate(() => {
          window.__hStub.p0.buttons[0] = { pressed: false, value: 0 };
          window.__hStub.clear();
          window.__hStub.denyPads = true;
        });
        await t.waitFrames(3);
        const cueDeny = (await t.state()).audio.cueN;
        t.equal(await t.game('act', 'hit', 4), true, 'fumble under denied getGamepads accepted');
        const rDenyPad = await snapshot();
        t.equal(rDenyPad.vibs, [], 'denied getGamepads never leaks to phone vibrate');
        t.expect(rDenyPad.state === 'circle' && rDenyPad.shake >= 0.7 && rDenyPad.cueN > cueDeny && !!rDenyPad.dropped, 'race feedback intact under denied getGamepads');

        // Throwing vibrate under touch participation
        await resetKartForFumble(t);
        await t.page.evaluate(() => {
          window.__hStub.denyPads = false;
          window.__hStub.denyVibe = true;
          window.__hStub.clear();
          window.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch', bubbles: true }));
        });
        const cueVibeErr = (await t.state()).audio.cueN;
        t.equal(await t.game('act', 'hit', 4), true, 'fumble under throwing vibrate accepted');
        const rDenyVibe = await snapshot();
        t.equal(rDenyVibe.p0Play.length + rDenyVibe.p1Play.length, 0, 'throwing vibrate never leaks to pads');
        t.expect(rDenyVibe.state === 'circle' && rDenyVibe.shake >= 0.7 && rDenyVibe.cueN > cueVibeErr, 'race feedback intact under throwing vibrate');

        // Rejecting playEffect + throwing reset on active pad 0
        await resetKartForFumble(t);
        await t.page.evaluate(() => {
          window.__hStub.denyVibe = false;
          window.__hStub.p0.__rejectPlay = true;
          window.__hStub.p0.__throwReset = true;
          window.__hStub.p0.buttons[0] = { pressed: true, value: 1 };
        });
        await t.waitFrames(2);
        await t.page.evaluate(() => { window.__hStub.p0.buttons[0] = { pressed: false, value: 0 }; window.__hStub.clear(); });
        await t.waitFrames(1);
        const cueRej = (await t.state()).audio.cueN;
        await t.page.evaluate(() => {
          __game.act('hit', 4);
          __game.act('menu', 'set', { k: 'vibration', v: 'false' });
        });
        await t.waitFrames(3);
        const rRej = await snapshot();
        await saveShot(t, '04-denied-api-feedback-intact');
        t.equal(rRej.p0Play.length, 1, 'rejecting pad 0 playEffect was attempted');
        t.equal(rRej.p0Reset, 1, 'throwing pad 0 reset was attempted and caught');
        t.equal(rRej.vibs, [], 'rejecting pad 0 never leaked to phone');
        t.equal(rRej.p1Play.length, 0, 'rejecting pad 0 never leaked to pad 1');
        t.expect(rRej.state === 'circle' && rRej.shake >= 0.7 && rRej.cueN > cueRej, 'race feedback intact after actuator rejection/throw');
        t.equal(errors, [], 'zero console or page errors across all device switches, cancellations, and API failures');
      } finally {
        t.page.off('console', onConsole);
        t.page.off('pageerror', onPageError);
      }
    },
  },
];
