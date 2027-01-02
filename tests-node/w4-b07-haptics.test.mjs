import test from 'node:test';
import assert from 'node:assert/strict';
import { I, initInput, initTouch, pollGamepads, neutralizeDrive, releaseAllInputs } from '../src/js/ui/input.js';
import { haptic, setHaptics, stopHaptics, hapticInfo } from '../src/js/ui/haptics.js';

function makeBtn(pressed = false, value = pressed ? 1 : 0) {
  return { pressed, value };
}

function makePad(index, opts = {}) {
  const calls = [], resets = [];
  const actuator = opts.noActuator ? null : {
    playEffect(type, params) {
      calls.push({ type, ...params });
      if (opts.throwPlay) throw new DOMException('Actuator failed', 'NotAllowedError');
      if (opts.rejectPlay) return Promise.reject(new Error('rejected playEffect'));
      return Promise.resolve('complete');
    },
    reset() {
      resets.push(true);
      if (opts.throwReset) throw new Error('reset failed');
      if (opts.rejectReset) return Promise.reject(new Error('rejected reset'));
      return Promise.resolve('complete');
    },
  };
  const pad = {
    index,
    connected: true,
    axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 16 }, () => makeBtn(false)),
    calls,
    resets,
  };
  if (opts.legacyActuator && actuator) pad.hapticActuators = [actuator];
  else if (actuator) pad.vibrationActuator = actuator;
  return pad;
}

function makeEl() {
  const et = new EventTarget();
  et.clientWidth = 200;
  et.disabled = false;
  et.classList = { add() {}, remove() {} };
  et.style = { setProperty() {} };
  et.setPointerCapture = () => {};
  et.releasePointerCapture = () => {};
  return et;
}

function withEnv(fn) {
  const oldNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const oldWin = globalThis.window;
  const oldDoc = globalThis.document;
  const origErr = console.error;
  const consoleErrors = [];
  const unhandled = [];
  const onRej = (e) => unhandled.push(e);
  process.on('unhandledRejection', onRej);
  console.error = (...a) => consoleErrors.push(a.map(String).join(' '));
  globalThis.window = new EventTarget();
  globalThis.document = { body: { dataset: {} }, hidden: false, featurePolicy: { allowsFeature: () => true } };
  const setNav = (getter) => Object.defineProperty(globalThis, 'navigator', { configurable: true, get: getter });
  const steer = makeEl(), pushBtn = makeEl(), brakeBtn = makeEl(), hopBtn = makeEl(), itemBtn = makeEl();
  initInput();
  initTouch(steer, { push: pushBtn, brake: brakeBtn, hop: hopBtn, item: itemBtn });
  const keyDown = (code) => globalThis.window.dispatchEvent(Object.assign(new Event('keydown'), { code, preventDefault() {} }));
  const keyUp = (code) => globalThis.window.dispatchEvent(Object.assign(new Event('keyup'), { code }));
  const touchDown = (el, id = 1) => el.dispatchEvent(Object.assign(new Event('pointerdown'), { pointerType: 'touch', pointerId: id, clientX: 50, preventDefault() {} }));
  const touchUp = (el, id = 1) => el.dispatchEvent(Object.assign(new Event('pointerup'), { pointerType: 'touch', pointerId: id }));
  return Promise.resolve()
    .then(() => fn({ setNav, steer, pushBtn, keyDown, keyUp, touchDown, touchUp, consoleErrors, unhandled }))
    .finally(() => {
      stopHaptics();
      setHaptics(false, false);
      releaseAllInputs();
      process.off('unhandledRejection', onRej);
      console.error = origErr;
      if (oldWin === undefined) delete globalThis.window; else globalThis.window = oldWin;
      if (oldDoc === undefined) delete globalThis.document; else globalThis.document = oldDoc;
      if (oldNav) Object.defineProperty(globalThis, 'navigator', oldNav); else delete globalThis.navigator;
    });
}

test('W6-S5-05: routes haptics strictly to the single participating device across touch, pad 0, pad 1, and keyboard', async () => {
  await withEnv(async ({ setNav, pushBtn, keyDown, keyUp, touchDown, touchUp, consoleErrors, unhandled }) => {
    const vibs = [];
    const p0 = makePad(0), p1 = makePad(1);
    let pads = [p0, p1];
    setNav(() => ({ vibrate: (ms) => { vibs.push(ms); return true; }, getGamepads: () => pads }));
    setHaptics(true, false);

    // 1. Touch participating -> ONLY navigator.vibrate fires (both connected pads stay silent)
    touchDown(pushBtn, 1); touchUp(pushBtn, 1);
    assert.equal(I.last, 'touch');
    assert.equal(I.padIndex, null);
    haptic('fumble');
    assert.deepEqual(vibs, [40], 'touch fumble vibrates phone once (40 ms)');
    assert.equal(p0.calls.length, 0, 'idle pad 0 stays silent during touch fumble');
    assert.equal(p1.calls.length, 0, 'idle pad 1 stays silent during touch fumble');
    assert.equal(hapticInfo().device, 'touch');

    // 2. Pad 0 participates (press A, then release) -> ONLY pad 0 rumbles, phone cancels active touch and does not buzz again
    vibs.length = 0;
    p0.buttons[0] = makeBtn(true);
    pollGamepads();
    assert.equal(I.last, 'gamepad');
    assert.equal(I.padIndex, 0);
    p0.buttons[0] = makeBtn(false);
    pollGamepads();
    assert.equal(I.last, 'gamepad', 'idle poll keeps participating gamepad');
    assert.equal(I.padIndex, 0, 'idle poll keeps participating pad index 0');
    haptic('fumble');
    assert.deepEqual(vibs, [0], 'switching mid-effect from touch to pad 0 cancels touch cleanly without vibrating');
    assert.equal(p0.calls.length, 1, 'pad 0 receives fumble rumble');
    assert.equal(p0.calls[0].duration, 40);
    assert.equal(p1.calls.length, 0, 'idle pad 1 receives zero calls');

    // 3. Pad 1 participates via analog RT > PAD_TRIGGER_DEAD (0.35 < 0.5) -> ONLY pad 1 rumbles, pad 0 resets
    vibs.length = 0; p0.calls.length = 0; p0.resets.length = 0;
    p1.buttons[7] = { pressed: false, value: 0.35 };
    pollGamepads();
    assert.equal(I.last, 'gamepad');
    assert.equal(I.padIndex, 1, 'analog RT pull claims pad 1 ownership');
    haptic('fumble');
    assert.deepEqual(vibs, [], 'phone stays silent when pad 1 drives');
    assert.equal(p0.calls.length, 0, 'pad 0 gets no new rumble when pad 1 drives');
    assert.equal(p0.resets.length, 1, 'switching mid-effect from pad 0 to pad 1 cancels pad 0');
    assert.equal(p1.calls.length, 1, 'pad 1 receives fumble rumble');

    // 4. Pad 0 stays held while Pad 1 keeps holding -> ownership stays on Pad 1; fresh press on Pad 0 switches back
    p0.buttons[0] = makeBtn(true);
    pollGamepads();
    assert.equal(I.padIndex, 0, 'fresh press on pad 0 claims ownership while pad 1 merely holds');
    pollGamepads();
    assert.equal(I.padIndex, 0, 'holding both keeps stable ownership on pad 0');
    p0.buttons[0] = makeBtn(false);
    p1.buttons[7] = makeBtn(false);
    pollGamepads();

    // 5. Switch back to Touch -> ONLY vibrate fires, pad 1 cancels cleanly
    p1.calls.length = 0; p1.resets.length = 0;
    touchDown(pushBtn, 2); touchUp(pushBtn, 2);
    haptic('boost');
    assert.deepEqual(vibs, [[20, 30, 20]], 'touch boost vibrates phone only');
    assert.equal(p0.calls.length, 0);
    assert.equal(p1.calls.length, 0);
    assert.equal(p1.resets.length, 1, 'switching mid-effect back to touch cancels active pad 1');

    // 6. Keyboard participates -> ZERO actuators vibrate/rumble, and prior active touch stops cleanly
    vibs.length = 0;
    keyDown('ArrowUp'); keyUp('ArrowUp');
    assert.equal(I.last, 'keyboard');
    assert.equal(I.padIndex, null);
    haptic('fumble');
    assert.deepEqual(vibs, [0], 'switching to keyboard cancels in-flight touch and does not buzz');
    vibs.length = 0;
    haptic('fumble');
    assert.deepEqual(vibs, [], 'keyboard never buzzes phone');
    assert.equal(p0.calls.length, 0, 'keyboard never rumbles pad 0');
    assert.equal(p1.calls.length, 0, 'keyboard never rumbles pad 1');

    // 7. Locked-out held pad after neutralizeDrive must not steal ownership from touch
    p0.buttons[0] = makeBtn(true);
    pollGamepads();
    neutralizeDrive();
    touchDown(pushBtn, 3); touchUp(pushBtn, 3);
    pollGamepads(); // pad 0 still held from before neutralizeDrive -> locked out
    assert.equal(I.last, 'touch', 'locked-out stale pad cannot steal ownership from touch');
    p0.buttons[0] = makeBtn(false);
    pollGamepads();

    // 8. Unsupported active pad (no actuator) falls back silently without hitting pad 1 or phone
    const pNoMotor = makePad(0, { noActuator: true });
    const pLegacy = makePad(2, { legacyActuator: true });
    pads = [pNoMotor, p1, pLegacy];
    pNoMotor.buttons[0] = makeBtn(true);
    pollGamepads();
    assert.equal(I.padIndex, 0);
    haptic('fumble');
    assert.deepEqual(vibs, [], 'unsupported active pad never falls back to phone vibrate');
    assert.equal(p1.calls.length, 0, 'unsupported active pad never falls back to pad 1');
    pNoMotor.buttons[0] = makeBtn(false);

    // 9. Legacy hapticActuators[0] works on participating pad 2 without hitting pad 1 or phone
    pLegacy.buttons[0] = makeBtn(true);
    pollGamepads();
    assert.equal(I.padIndex, 2);
    haptic('wall');
    assert.equal(pLegacy.calls.length, 1, 'legacy hapticActuators[0] rumbles when active');
    assert.equal(p1.calls.length, 0);
    assert.deepEqual(vibs, []);

    // 10. Disconnecting participating pad clears padIndex and falls back silently
    pLegacy.connected = false;
    pollGamepads();
    assert.equal(I.padIndex, null, 'disconnecting active pad clears padIndex');
    haptic('fumble');
    assert.equal(p1.calls.length, 0, 'disconnected active pad does not fall back to pad 1');
    assert.deepEqual(vibs, [], 'disconnected active pad does not fall back to phone');

    assert.deepEqual(consoleErrors, [], 'zero console errors');
    assert.deepEqual(unhandled, [], 'zero unhandled rejections');
  });
});

test('W6-S5-05: mid-effect opt-out, reduced motion, and suspension cancel only the active device safely', async () => {
  await withEnv(async ({ setNav, pushBtn, touchDown, touchUp, consoleErrors, unhandled }) => {
    const vibs = [];
    const p0 = makePad(0), p1 = makePad(1);
    setNav(() => ({ vibrate: (ms) => { vibs.push(ms); return true; }, getGamepads: () => [p0, p1] }));
    pollGamepads(); // establish neutral baseline after previous test's releaseAllInputs()
    setHaptics(true, false);

    // Mid-effect Vibration Off on touch -> cancels ONLY vibrate(0), never touches pads
    touchDown(pushBtn, 1); touchUp(pushBtn, 1);
    haptic('fumble');
    setHaptics(false, false);
    assert.deepEqual(vibs, [40, 0], 'Vibration Off mid-effect cancels active touch with vibrate(0)');
    assert.equal(p0.resets.length, 0, 'touch cancellation never resets pad 0');
    assert.equal(p1.resets.length, 0, 'touch cancellation never resets pad 1');
    // Further fumbles stay suppressed while off
    vibs.length = 0;
    haptic('fumble');
    assert.deepEqual(vibs, [], 'new fumbles suppressed when Vibration is Off');

    // Mid-effect Reduced Motion On on pad 0 -> cancels ONLY pad 0 reset(), never calls vibrate(0) or pad 1
    setHaptics(true, false);
    p0.buttons[0] = makeBtn(true); pollGamepads(); p0.buttons[0] = makeBtn(false); pollGamepads();
    haptic('fumble');
    setHaptics(true, true);
    assert.equal(p0.calls.length, 1);
    assert.equal(p0.resets.length, 1, 'Reduced Motion On mid-effect cancels active pad 0');
    assert.equal(p1.resets.length, 0, 'pad 1 never reset when pad 0 was active');
    assert.deepEqual(vibs, [], 'phone vibrate(0) not called when pad 0 was active');
    haptic('fumble');
    assert.equal(p0.calls.length, 1, 'new fumbles suppressed in Reduced Motion');

    // Mid-effect suspension (stopHaptics) on pad 1 -> cancels ONLY pad 1
    setHaptics(true, false);
    p1.buttons[0] = makeBtn(true); pollGamepads(); p1.buttons[0] = makeBtn(false); pollGamepads();
    haptic('boost');
    stopHaptics();
    assert.equal(p1.calls.length, 1);
    assert.equal(p1.resets.length, 1, 'stopHaptics cancels active pad 1');
    assert.equal(p0.resets.length, 1, 'pad 0 unaffected');
    assert.deepEqual(vibs, [], 'phone vibrate(0) not called');

    // Hidden document blocks new haptics cleanly
    globalThis.document.hidden = true;
    haptic('fumble');
    assert.equal(p1.calls.length, 1, 'hidden document suppresses new pad rumble');
    globalThis.document.hidden = false;

    assert.deepEqual(consoleErrors, [], 'zero console errors');
    assert.deepEqual(unhandled, [], 'zero unhandled rejections');
  });
});

test('W6-S5-05: denied gamepad policy, SecurityError, and throwing/rejecting actuators fail silently without leaking to other devices', async () => {
  await withEnv(async ({ setNav, pushBtn, touchDown, touchUp, consoleErrors, unhandled }) => {
    const vibs = [];
    const pThrow = makePad(0, { throwPlay: true, throwReset: true });
    const pRej = makePad(1, { rejectPlay: true, rejectReset: true });
    setNav(() => ({ vibrate: (ms) => { vibs.push(ms); return true; }, getGamepads: () => [pThrow, pRej] }));
    pollGamepads(); // establish neutral baseline
    setHaptics(true, false);

    // 1. Throwing playEffect on pad 0 does not throw or fall back to phone/pad 1
    pThrow.buttons[0] = makeBtn(true); pollGamepads(); pThrow.buttons[0] = makeBtn(false); pollGamepads();
    assert.doesNotThrow(() => haptic('fumble'));
    assert.equal(pThrow.calls.length, 1);
    assert.equal(pRej.calls.length, 0);
    assert.deepEqual(vibs, []);

    // 2. Rejecting playEffect + rejecting reset on pad 1 produce zero unhandled rejections
    pRej.buttons[0] = makeBtn(true); pollGamepads(); pRej.buttons[0] = makeBtn(false); pollGamepads();
    assert.doesNotThrow(() => haptic('fumble'));
    assert.doesNotThrow(() => setHaptics(false, false));
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(pRej.calls.length, 1);
    assert.equal(pRej.resets.length, 1);
    assert.deepEqual(vibs, []);

    // 3. Throwing navigator.vibrate on touch fails silently and does not fall back to pads
    setHaptics(true, false);
    setNav(() => ({
      vibrate() { throw new DOMException('Blocked', 'SecurityError'); },
      getGamepads: () => [pThrow, pRej],
    }));
    touchDown(pushBtn, 1); touchUp(pushBtn, 1);
    assert.doesNotThrow(() => haptic('fumble'));
    assert.doesNotThrow(() => stopHaptics());

    // 4. Denied getGamepads() (SecurityError) clears padIndex silently with zero console errors
    let padReads = 0;
    const okPad = makePad(0);
    setNav(() => ({ vibrate: (ms) => { vibs.push(ms); return true; }, getGamepads: () => [okPad] }));
    pollGamepads();
    okPad.buttons[0] = makeBtn(true); pollGamepads(); okPad.buttons[0] = makeBtn(false); pollGamepads();
    assert.equal(I.padIndex, 0);
    setNav(() => ({
      vibrate: (ms) => { vibs.push(ms); return true; },
      getGamepads() { padReads++; throw new DOMException('Denied', 'SecurityError'); },
    }));
    assert.doesNotThrow(() => haptic('fumble'));
    assert.equal(pollGamepads(), false);
    assert.equal(I.padIndex, null, 'denied getGamepads clears padIndex');
    assert.equal(vibs.length, 0, 'denied gamepad API never falls back to phone vibrate');
    assert.ok(padReads >= 1, 'SecurityError path exercised');

    // 5. featurePolicy.allowsFeature('gamepad') === false avoids invoking getGamepads entirely
    let policyReads = 0;
    globalThis.document.featurePolicy = { allowsFeature: (f) => f !== 'gamepad' };
    setNav(() => ({
      vibrate: (ms) => { vibs.push(ms); return true; },
      getGamepads() { policyReads++; return [okPad]; },
    }));
    I.last = 'gamepad'; I.padIndex = 0;
    assert.equal(pollGamepads(), false);
    haptic('fumble');
    assert.equal(policyReads, 0, 'denied featurePolicy never invokes getGamepads');

    // 6. Throwing navigator getter itself is caught silently
    setNav(() => { throw new DOMException('Denied', 'SecurityError'); });
    touchDown(pushBtn, 2); touchUp(pushBtn, 2);
    assert.doesNotThrow(() => haptic('fumble'));
    assert.doesNotThrow(() => stopHaptics());

    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(consoleErrors, [], 'zero console errors across all denial and actuator failures');
    assert.deepEqual(unhandled, [], 'zero unhandled promise rejections across all failures');
  });
});
