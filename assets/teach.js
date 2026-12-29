// Spa City Tub Rally: first-run race tips (S2-01) and the key-binding screen (S2-06).
// Hand-written classic script (not a generated pack): it loads on demand, for a new player's first race and when
// Settings > Controls opens, so the first-race download stays inside its budget. main.js hands it an API in TR_TEACH.api.
(function (G) {
  'use strict';
  const NAMES = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', ShiftLeft: 'Shift', ShiftRight: 'Shift', ControlLeft: 'Ctrl', ControlRight: 'Ctrl', AltLeft: 'Alt', AltRight: 'Alt', Space: 'Space', Enter: 'Enter', Backspace: 'Backspace', Tab: 'Tab', Escape: 'Esc' };
  const fbKey = (c) => NAMES[c] || String(c || '').replace(/^(Key|Digit)/, '').replace(/^Numpad/, 'Num ');
  const keyName = (c) => (G.TR_TEACH?.api?.keyName ? G.TR_TEACH.api.keyName(c) : fbKey(c));
  const fmtKeys = (cs) => (G.TR_TEACH?.api?.formatKeys ? G.TR_TEACH.api.formatKeys(cs, ' or ') : [...new Set((cs || []).map(keyName).filter(Boolean))].join(' or '));
  const first = (b, a) => keyName((b[a] || [])[0] || '');
  const hasCode = (b, code) => !!b && Object.values(b).some((codes) => Array.isArray(codes) && codes.includes(code));
  const skipHint = (dev, b) => (G.TR_TEACH?.api?.tipSkipHint ? G.TR_TEACH.api.tipSkipHint(dev, b) : (dev === 'keyboard' && !hasCode(b, 'KeyT') ? 'Skip tips (T)' : 'Skip tips'));
  const ACTIONS = [['left', 'Steer left'], ['right', 'Steer right'], ['push', 'Push'], ['brake', 'Brake'], ['hop', 'Hop and slide'], ['item', 'Use item'], ['back', 'Look back']];
  const actLabel = (a) => ACTIONS.find((x) => x[0] === a)?.[1] || a;
  const RESERVED = new Set(['Escape', 'Tab', 'Enter', 'Backspace']);

  // ---- the wording of each tip, by the input in use (twelve words or fewer)
  function say(id, dev, auto, b, lefty, ctx) {
    const t = dev === 'touch', p = dev === 'gamepad';
    if (id === 'launch') {
      if (auto) return `Wait for SCRUB! Auto-push starts on go; drag the ${lefty ? 'right' : 'left'} side to steer.`;
      const tm = ctx && typeof ctx.time === 'number' ? ctx.time : null;
      if (tm != null && tm >= -0.45) {
        if (t) return 'Now! Hold Push through SCRUB! for a GREAT START.';
        if (p) return 'Now! Hold A or RT through SCRUB! for a GREAT START.';
        return `Now! Hold ${first(b, 'push')} through SCRUB! for a GREAT START.`;
      }
      if (tm != null && tm >= -2.1) {
        if (t) return 'Wait! Hold Push in the final 0.45 s before SCRUB! for a boost.';
        if (p) return 'Wait! Hold A or RT in the final 0.45 s before SCRUB! for a boost.';
        return `Wait! Hold ${first(b, 'push')} in the final 0.45 s before SCRUB! for a boost.`;
      }
      if (t) return 'Wait for SET, then hold Push just before SCRUB! for a boost.';
      if (p) return 'Wait for SET, then hold A just before SCRUB! for a boost.';
      return `Wait for SET, then hold ${first(b, 'push')} just before SCRUB! for a boost.`;
    }
    if (id === 'goal') {
      const head = ctx?.mode === 'timetrial' ? 'Goal: beat the clock.' : ctx?.daily ? 'Daily: best place, then time.' : 'Goal: finish first.';
      return t ? `${head} ${auto ? 'Drag' : 'Hold Push; drag'} the ${lefty ? 'right' : 'left'} side to steer.`
        : p ? `${head} Hold A to push, stick to steer.` : `${head} Hold ${first(b, 'push')} to push, ${first(b, 'left')} ${first(b, 'right')} to steer.`;
    }
    if (id === 'auto') return 'Auto-push is on. Hold Brake to stop; change it in Settings.';
    if (id === 'slide') return `Hold ${t ? 'Hop' : p ? 'RB' : first(b, 'hop')} and steer to slide; let go for a boost.`;
    if (id === 'item') {
      if (ctx?.held === 'jet3') return t ? 'Tap Item to fire Thermal Jet; space the three bursts.' : p ? 'Press LB to fire Thermal Jet; space the three bursts.' : `Press ${first(b, 'item')} to fire Thermal Jet; space the three bursts.`;
      return t ? 'Tap Item to use your item.' : p ? 'Press LB to use your item.' : `Press ${first(b, 'item')} to use your item.`;
    }
    if (id === 'refill') return 'Wet edge and pail ahead: steer in to refill water.';
    return 'Keep 10 gallons or more for a Clean Finish.';
  }
  const nearRefill = (c) => {
    const tr = c.track;
    if (!tr || !c.race || c.race.phase !== 'race' || c.race.battle || c.race.row) return false;
    if (!c.me || c.me.water.gal >= c.me.water.cap - 2) return false;
    return (tr.zones || []).some((z) => {
      if (z.type !== 'refill' && z.type !== 'ford') return false;
      const ds = tr.ds(c.me.s, z.s0);
      return ds >= 18 && ds <= 85;
    });
  };
  // Each tip: when it may appear, when doing the thing dismisses it, and the longest it stays (seconds).
  // Countdown keeps launch timing separate; sustained Push starts only once driving begins (SCRUB!).
  const SEQ = [
    { id: 'launch', go: (c) => c.race.phase === 'countdown', end: (c) => c.race.phase !== 'countdown', max: 4, gap: 0 },
    { id: 'goal', go: (c) => c.race.phase !== 'countdown', end: (c) => c.race.time > 0.3 && c.me.vf > 5, max: 7 },
    { id: 'auto', go: (c) => c.race.phase !== 'countdown' && c.auto && c.dev === 'touch', end: (c) => c.brake, max: 5 },
    { id: 'slide', go: (c, T) => c.race.phase !== 'countdown' && T.steerT > 0.5 && c.race.time > 2 && c.me.vf > 8 && !c.me.drift, end: (c) => !!c.me.drift || c.hop, max: 7 },
    { id: 'item', go: (c) => c.race.phase !== 'countdown' && !c.race.noItems && !!c.me.held, end: (c) => !c.me.held, max: 6 },
    { id: 'refill', go: (c) => nearRefill(c), end: (c) => (c.me.water.refillFx || 0) > 0.15, max: 6 },
    { id: 'water', go: (c) => c.race.phase !== 'countdown' && c.race.time > 4 && c.me.water.gal < 10, end: () => false, max: 5 },
  ];
  const T = { on: false, cur: null, said: null, shown: null, done: {}, age: 0, gap: 0, steerT: 0, el: null, txt: null, h: null, onSeen: null, onProgress: null };
  function blurTip() {
    const ae = G.document?.activeElement;
    if (T.el && ae && T.el.contains?.(ae) && typeof ae.blur === 'function') ae.blur();
  }
  function dom(h) {
    if (T.el && T.el.isConnected) return;
    T.el = document.createElement('div'); T.el.className = 'hud-tip'; T.el.hidden = true;
    T.el.innerHTML = '<span></span><button type="button" class="ui-util">Skip tips</button>';
    h.root.appendChild(T.el);
    T.txt = T.el.firstChild;
    T.el.lastChild.addEventListener('click', () => G.TR_TEACH.tipSkip());
    T.el.firstChild.addEventListener('click', () => { if (T.cur) finish(T.cur); });
  }
  function show(id, c) {
    const ctx = { time: c.race.time, mode: c.race.mode, daily: !!c.daily, held: c.me.held };
    const text = say(id, c.dev, c.auto, c.binds, c.lefty, ctx);
    const skipLabel = skipHint(c.dev, c.binds);
    const sayKey = id === 'launch' && !c.auto && c.race.time >= -0.45 ? 'launch:now' : id;
    if (T.shown !== text || T.el.lastChild.textContent !== skipLabel) {
      T.shown = text; T.txt.textContent = text;
      T.el.lastChild.textContent = skipLabel;
      if (T.said !== sayKey) { T.said = sayKey; if (T.h.say) T.h.say(text); else T.h.el.sr.textContent = text; }
    }
    T.el.hidden = false;
  }
  function finish(id, gap = 0.8) { T.done[id] = true; T.cur = null; T.age = 0; T.gap = gap; T.shown = null; blurTip(); if (T.el) T.el.hidden = true; }
  function end() { T.on = false; T.cur = null; blurTip(); if (T.el) T.el.hidden = true; }

  G.TR_TEACH = {
    api: null,
    keyName,
    say,
    // tips run across races until skipped or completed; seen carries prior completed tip IDs without burning unseen ones
    tipStart(h, onSeen, opts = {}) {
      const done = {};
      for (const id of opts.seen || []) if (typeof id === 'string' && id) done[id] = true;
      Object.assign(T, { on: true, h, onSeen, onProgress: opts.onProgress || null, cur: null, said: null, shown: null, done, age: 0, gap: 0, steerT: 0 });
      dom(h); T.el.hidden = true;
    },
    // once per sim step: c = { race, me, steer, hop, brake, dev, auto, binds, lefty, wrongWay, warn, daily }
    tipStep(c) {
      if (!T.on) return;
      if (c.me.task || c.me.state === 'circle' || c.me.finished || c.wrongWay || c.warn) {
        blurTip();
        T.el.hidden = true;
        return;
      }
      T.steerT = Math.abs(c.steer) > 0.6 ? T.steerT + 1 / 60 : 0;
      if (T.gap > 0) T.gap -= 1 / 60;
      if (!T.cur && T.gap <= 0) { const n = SEQ.find((s) => !T.done[s.id] && s.go(c, T)); if (n) { T.cur = n.id; T.age = 0; } }
      if (!T.cur) return;
      const s = SEQ.find((x) => x.id === T.cur);
      T.age += 1 / 60;
      if (T.age > s.max || s.end(c)) finish(T.cur, s.gap ?? 0.8); else show(T.cur, c);
    },
    tipStop() { end(); },
    tipVisible() {
      if (!(T.on && T.cur && T.el && !T.el.hidden)) return false;
      if (T.el.nodeType === 1 && typeof G.getComputedStyle === 'function') {
        const cs = G.getComputedStyle(T.el);
        if (cs.display === 'none' || cs.visibility === 'hidden') return false;
      }
      return true;
    },
    tipSkip() { if (!G.TR_TEACH.tipVisible()) return false; end(); if (T.onSeen) T.onSeen(); return true; },
    // Finish saves completed lessons without opting out of unseen lessons (CD-WF2-07).
    tipFinish() {
      if (!T.on) return;
      const done = Object.keys(T.done);
      end();
      if (T.onProgress) T.onProgress(done);
    },
    tipState() { return { on: T.on, tip: T.cur, text: G.TR_TEACH.tipVisible() ? T.txt.textContent : '', done: Object.keys(T.done) }; },
    // ---- the Controls screen
    controlsHtml(app, d) {
      const b = G.TR_TEACH.api.get();
      const rows = ACTIONS.map(([a, label]) => {
        const keys = fmtKeys(b[a]);
        const cap = d.capture === a, foc = cap || d.focus === a;
        return `<div class="set-row two" role="group" aria-label="${label}"><span id="ctrl-${a}">${label}</span><button type="button" class="chip ${cap ? 'sel' : ''}" id="ctrl-b-${a}" aria-labelledby="ctrl-${a} ctrl-b-${a}" data-act="rebind" data-a="${a}" data-capturing="${cap ? '1' : '0'}" aria-pressed="${cap}"${foc ? ' autofocus' : ''}>${cap ? 'Press a key...' : keys}</button></div>`;
      }).join('');
      const sub = d.msg || (d.capture ? `Press a key for ${actLabel(d.capture)}. Esc cancels.` : 'Choose a control, then press the key you want. Esc cancels.');
      return `<div class="panel settings controls" role="dialog" aria-modal="true" aria-label="Controls">
      <canvas data-pixel="CONTROLS" data-scale="5"></canvas>
      <p class="sub" role="status">${sub}</p>${rows}
      <p class="fineprint">Pause stays on Esc and P. Gamepad and touch controls are fixed.</p>
      <nav class="menu row"><button type="button" class="mbtn ui-danger" data-act="rebindReset">Reset keys</button><button type="button" class="mbtn ui-util" data-act="settings" data-back>Done</button></nav>
    </div>`;
    },
    // a key press while a control waits to be rebound; always consumed. show(data) redraws the Controls screen.
    capture(e, a, show) {
      if (e.repeat) return true;
      const A = G.TR_TEACH.api, label = actLabel(a);
      if (e.code === 'Escape') { show({ focus: a, msg: `Cancelled. ${label} stays ${fmtKeys(A.get()[a])}.` }); return true; }
      const b = JSON.parse(JSON.stringify(A.get()));
      if (RESERVED.has(e.code) || (b.pause || []).includes(e.code)) { show({ capture: a, msg: 'That key is kept for menus and Pause. Try another.' }); return true; }
      const old = b[a];
      let swapped = null;
      for (const [o, lbl] of ACTIONS) if (o !== a && b[o].includes(e.code)) { b[o] = old.slice(); swapped = lbl; } // a key already in use swaps places
      b[a] = [e.code];
      A.set(b); A.save(b);
      const note = swapped ? ` ${swapped} is now ${fmtKeys(old)}.` : '';
      show({ focus: a, msg: `${label} is now ${keyName(e.code)}.${note}` });
      return true;
    },
  };
})(globalThis);
