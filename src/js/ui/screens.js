// Menu screens (DOM): title, pause, results, settings, how-to-play. Keyboard, gamepad and touch friendly:
// every action is a real <button>, arrow keys / d-pad move focus, Enter / A confirms, Esc / B goes back.
import { pixelText } from './pixelfont.js';
import { fmtTime, drawItemIcon } from './hud.js';
import { ITEMS } from '../sim/items.js';
import { MIN_FINISH_GAL } from '../sim/water.js';
import { POINTS } from '../sim/race.js';
import { BADGE_TEAMS, TASKS } from '../sim/rules-real.js';
import { TEAM_BY_ID, TEAMS, DIVISIONS, CLASSES, teamCardBars } from '../data/teams.js';
import { CUPS, CUP_BY_ID, TROPHY } from '../data/cups.js';
import { factFor } from '../data/facts.js';
import { MEDAL_NAMES, medalTimes } from '../sim/medals.js';
import { addDays } from '../daily.js';
import { availableTeam, bestFor, bestEntries } from '../save.js';
import { TRACK_BY_ID } from '../data/tracks.js';
import { I as INPUT, getBindings, keyName, keyNames, READING_SCREENS, onViewChange } from './input.js';
import { sfx, stopCeremonyAudio } from './audio.js';

const CERE_SCR = new Set(['results', 'rowResult', 'trophy']);

const BG_IDS = ['gl', 'hud', 'touch', 't-pause'];
function setBgInert(on) {
  for (const id of BG_IDS) {
    const el = document.getElementById(id);
    if (!el) continue;
    el.inert = !!on;
    if (on) el.setAttribute('inert', '');
    else el.removeAttribute('inert');
  }
}
const READ_LABELS = {
  credits: 'Credits',
  records: 'Records',
  help: 'How to play',
  results: 'Standings and details',
  standings: 'Standings and details',
  rowResult: 'Standings and details',
};

// S4-22 / W2-S4-01 / W5-S4-02 / W5-S2-13: one intent router for nav, accept, back and refusal cues
const CTRL = 'button:not([disabled]),a[data-score]';
export function menuIntentKind(el) {
  const d = el?.dataset;
  if (!d) return 'accept';
  if (d.act === 'locked' || el.getAttribute?.('aria-disabled') === 'true') return 'refuse';
  return d.act === 'back' || d.saveCancel != null || (d.back != null && d.act !== 'resume') ? 'back' : 'accept';
}
export function playMenuIntent(k) {
  if (k === 'nav') sfx('tick');
  else if (k === 'refuse') sfx('refuse');
  else if (k === 'back' || k === 'accept') sfx('confirm', k === 'back');
}

// C4-09: a Space still held as a screen appears (the Hop key through the finish, say) must not press the button the
// focus lands on when it is let go, and a Space pressed in the first half second is not meant for the screen either.
export const SPACE_GRACE = 500;

// Shared inline arming policy for destructive menu actions (W5-S1-04).
export function armSpec(act, c = {}) {
  const live = c.screen === 'pause' && c.phase !== 'done', m = c.mode, pa = '? Press again', rt = ' and returns to Title.';
  if (act === 'rebindReset' && c.screen === 'controls') return { label: 'Reset keys' + pa, note: 'Restores default driving keys. Saved progress stays.' };
  if (act === 'quitCup' && (c.screen === 'results' || c.screen === 'standings')) return { label: 'Quit cup' + pa, note: c.hasCup ? 'Returns to Title. Saved cup stays on Continue.' : 'Leaves this cup' + rt };
  if (act === 'restart' && live) {
    if (m === 'timetrial') return null;
    const w = m === 'gp' ? (c.hasCup ? `this race and restarts race ${(c.round || 0) + 1}. Earlier cup legs stay saved.` : 'this race and restarts race 1.')
      : m === 'row' ? (c.exhibition ? 'this exhibition heat and restarts it.' : `this live ${c.rowLabel || 'heat'} and restarts it.`)
      : c.daily ? "this Daily Race attempt and restarts today's race."
      : m === 'battle' ? 'this Water Fight match and restarts it.'
      : 'this live race and restarts from the grid.';
    return { label: 'Restart race' + pa, note: 'Discards ' + w };
  }
  if (act === 'quit' && live) {
    const note = m === 'gp' ? (c.hasCup ? 'Ends this race. Saved cup stays on Continue.' : 'Ends this race. Race 1 is not saved yet.')
      : m === 'row' ? (c.exhibition ? 'Ends this exhibition' + rt : `Ends this live ${c.rowLabel || 'heat'} and discards the bracket.`)
      : m === 'battle' ? (c.out ? 'Leaves before final placement points.' : 'Ends this Water Fight' + rt)
      : `Ends this ${c.daily ? 'Daily Race attempt' : m === 'timetrial' ? 'Time Trial run' : 'live race'}${rt}`;
    return { label: 'Quit to title' + pa, note };
  }
  if (act === 'quit' && c.screen === 'rowResult' && c.rowNext === 'rowFinal') return { label: 'Quit to title' + pa, note: 'Leaves the bracket before the Final' + rt };
  return null;
}

// Spatial grid neighbor selection across reflowing multi-column screens (W5-S3-10).
export function buildSpatialRows(zones) {
  const rows = [];
  for (const z of zones) {
    const zRows = [];
    for (const it of z) {
      const row = zRows.find((r) => Math.min(r.b, it.b) - Math.max(r.t, it.t) > 4 || Math.abs(r.cy - it.cy) < 12);
      if (row) {
        row.items.push(it);
        row.t = Math.min(row.t, it.t); row.b = Math.max(row.b, it.b); row.cy = (row.t + row.b) / 2;
      } else zRows.push({ t: it.t, b: it.b, cy: it.cy, items: [it] });
    }
    zRows.sort((a, b) => a.t - b.t);
    for (const r of zRows) { r.items.sort((a, b) => a.l - b.l); rows.push(r.items); }
  }
  return rows;
}

export function spatialNext(rows, curEl, dir) {
  if (!rows.length) return null;
  let ri = -1, ci = -1;
  for (let i = 0; i < rows.length; i++) {
    const j = rows[i].findIndex((x) => x.el === curEl);
    if (j >= 0) { ri = i; ci = j; break; }
  }
  if (ri < 0) return (dir === 'up' || dir === 'left') ? rows[rows.length - 1][rows[rows.length - 1].length - 1].el : rows[0][0].el;
  const row = rows[ri];
  if (dir === 'right') return ci + 1 < row.length ? row[ci + 1].el : rows[(ri + 1) % rows.length][0].el;
  if (dir === 'left') {
    if (ci > 0) return row[ci - 1].el;
    const prev = rows[(ri - 1 + rows.length) % rows.length];
    return prev[prev.length - 1].el;
  }
  if (dir === 'down' || dir === 'up') {
    if (rows.length === 1) return row[(ci + (dir === 'down' ? 1 : -1) + row.length) % row.length].el;
    const nextRow = rows[(ri + (dir === 'down' ? 1 : -1) + rows.length) % rows.length], cur = row[ci];
    let best = nextRow[0], bestKey = Infinity;
    for (const cand of nextRow) {
      const ov = Math.max(0, Math.min(cur.r, cand.r) - Math.max(cur.l, cand.l));
      const key = (ov > 0 ? 0 : 1e6) + Math.abs(cand.cx - cur.cx);
      if (key < bestKey - 0.5) { bestKey = key; best = cand; }
    }
    return best.el;
  }
  return null;
}

function screenZones(root, btns) {
  const item = (el, dy = 0) => {
    const r = el.getBoundingClientRect(), t = r.top + dy, b = r.bottom + dy;
    return { el, l: r.left, r: r.right, t, b, cx: (r.left + r.right) / 2, cy: (t + b) / 2 };
  };
  const panel = root.querySelector('.panel'), foot = panel?.querySelector(':scope > .menu.row'), body = panel?.querySelector(':scope > .sheet, :scope > .team-grid');
  if (!panel || !foot) {
    const sc = root.querySelector('.scr-title .menu'), dy = sc ? sc.scrollTop : 0;
    return [btns.map((b) => item(b, sc?.contains(b) ? dy : 0))];
  }
  const bodyB = [], footB = [], otherB = [];
  for (const b of btns) {
    if (foot.contains(b)) footB.push(item(b, 0));
    else if (body && body.contains(b)) bodyB.push(item(b, body.scrollTop));
    else otherB.push(item(b, 0));
  }
  const zones = [], footTop = body && foot.getBoundingClientRect().bottom <= body.getBoundingClientRect().top + 4;
  if (footTop && footB.length) zones.push(footB);
  if (otherB.length) zones.push(otherB);
  if (bodyB.length) zones.push(bodyB);
  if (!footTop && footB.length) zones.push(footB);
  return zones;
}

function revealTarget(el, center = false) {
  if (!el || typeof el.getBoundingClientRect !== 'function') return;
  const box = el.closest?.('.sheet, .team-grid, .scr-title .menu');
  if (box && box.scrollHeight > box.clientHeight + 1) {
    const br = box.getBoundingClientRect(), er = el.getBoundingClientRect(), pad = 10;
    if (er.height >= box.clientHeight - pad * 2) box.scrollTop += er.top - br.top - pad;
    else if (center || er.top < br.top + pad || er.bottom > br.bottom - pad) {
      const want = box.scrollTop + (er.top + er.height / 2) - (br.top + br.height / 2);
      box.scrollTop = Math.max(0, Math.min(box.scrollHeight - box.clientHeight, want));
    }
    return;
  }
  el.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
}

export class Screens {
  constructor(root, app) {
    this.root = root; this.app = app;
    this.cur = null; this.pressed = null; this.resp = null; this.entrance = null;
    this.shownAt = 0; this.spaceDown = this.spaceCarry = this.enterDown = this.pDown = false;
    const on = (t, e, f, c) => t.addEventListener(e, f, c);
    const ctrlOf = (n) => { const b = n?.closest?.(CTRL); return b && root.contains(b) ? b : null; };
    const down = (el, m) => { this.cancelAccents(el); this.clearPress(); this.pressed = { el, ...m }; el.dataset.uiResp = 'press'; };
    const reveal = () => {
      if (this.pDown) return;
      const b = document.activeElement;
      if (root.contains(b) && b.matches('button,a[href]')) revealTarget(b, false);
    };
    on(root, 'focusin', reveal);
    on(root, 'focusout', (e) => {
      if (this.pressed?.el === e.target) this.clearPress();
      if (e.target?.dataset?.uiResp === 'refuse' && e.relatedTarget !== e.target && root.contains(e.relatedTarget)) this.clearRefuse();
      if (e.relatedTarget !== e.target) this.app.onArmLeave?.(e.target, e.relatedTarget);
    });
    on(root, 'pointerdown', (e) => {
      this.pDown = true;
      if (e.button > 0) return;
      const b = ctrlOf(e.target);
      if (b) down(b, { id: e.pointerId }); else this.cancelAccents();
    }, true);
    on(window, 'pointermove', (e) => {
      const pr = this.pressed;
      if (!pr || pr.id !== e.pointerId || !pr.el.isConnected) return;
      const r = pr.el.getBoundingClientRect();
      const hit = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
      if (hit) { if (!pr.el.dataset.uiResp) pr.el.dataset.uiResp = 'press'; }
      else if (pr.el.dataset.uiResp === 'press') delete pr.el.dataset.uiResp;
    }, true);
    const endPtr = (e) => {
      if (this.pressed && (e.type === 'pointercancel' || this.pressed.id === e.pointerId)) this.clearPress();
      setTimeout(() => { this.pDown = false; this.app.onPtrUp?.(); }, 0);
    };
    on(window, 'pointerup', endPtr, true);
    on(window, 'pointercancel', endPtr, true);
    on(window, 'resize', reveal);
    // in the capture phase, before the focused button's own key handling
    on(window, 'keydown', (e) => {
      this.pDown = false;
      const ent = e.code === 'Enter' || e.code === 'NumpadEnter', sp = e.code === 'Space';
      if (ent) this.enterDown = true;
      if (this.cur && e.repeat && (ent || sp)) { e.preventDefault(); return; }
      if (sp) { this.spaceDown = true; if (this.spaceBlocked()) e.preventDefault(); }
      if (this.cur && !e.repeat && (ent || (sp && !this.spaceBlocked()))) {
        const b = ctrlOf(document.activeElement);
        if (b && (ent || b.tagName === 'BUTTON')) down(b, { key: e.code });
      }
    }, true);
    on(window, 'blur', () => { this.clearPress(); this.cancelAccents(); this.spaceDown = this.spaceCarry = this.enterDown = false; this.app.onConfirmUp?.(); });
    on(window, 'keyup', (e) => {
      if (this.pressed?.key === e.code) this.clearPress();
      if (e.code === 'Enter' || e.code === 'NumpadEnter') { this.enterDown = false; this.app.onConfirmUp?.(); }
      if (e.code === 'Space') { if (this.spaceBlocked()) e.preventDefault(); this.spaceDown = this.spaceCarry = false; this.app.onConfirmUp?.(); }
    }, true);
    // Keep Tab and Shift+Tab inside the active modal silently (zero audio cue).
    on(window, 'keydown', (e) => {
      if (e.code !== 'Tab' || !this.cur || this.app.glLost || this.app.hostHold) return;
      this.cancelAccents();
      const list = this.tabbables();
      if (!list.length) { e.preventDefault(); return; }
      const idx = list.indexOf(document.activeElement);
      const go = (t) => { e.preventDefault(); t.focus({ preventScroll: true }); if (t.matches('button,a[href]')) revealTarget(t, false); };
      if (idx < 0) go(e.shiftKey ? list[list.length - 1] : list[0]);
      else if (!e.shiftKey && idx === list.length - 1) go(list[0]);
      else if (e.shiftKey && idx === 0) go(list[list.length - 1]);
    });
  }
  cancelAccents(keep = null) {
    if (this.entrance) { this.entrance.cancel(); this.entrance = null; }
    if (this.resp && this.resp.el !== keep) {
      clearTimeout(this.resp.t);
      if (this.resp.el?.dataset?.uiResp === this.resp.kind) delete this.resp.el.dataset.uiResp;
      this.resp = null;
    }
  }
  clearPress() {
    if (this.pressed?.el?.dataset?.uiResp === 'press') delete this.pressed.el.dataset.uiResp;
    this.pressed = null;
  }
  clearRefuse(keep = null) {
    for (const el of this.root.querySelectorAll('[data-ui-resp="refuse"]')) {
      if (el === keep) continue;
      delete el.dataset.uiResp;
      if (el.getAttribute('aria-describedby') === 'menu-note') el.removeAttribute('aria-describedby');
    }
  }
  intent(kind, el = null) {
    this.cancelAccents(el); this.clearPress();
    if (kind !== 'refuse') this.clearRefuse();
    playMenuIntent(kind);
    if (!el?.isConnected) return kind;
    if (kind === 'refuse') { this.clearRefuse(el); el.dataset.uiResp = 'refuse'; }
    else if (kind === 'accept' || kind === 'back') {
      clearTimeout(this.resp?.t);
      el.dataset.uiResp = kind;
      this.resp = { el, kind, t: setTimeout(() => { if (this.resp?.el === el) this.resp = null; if (el.dataset.uiResp === kind) delete el.dataset.uiResp; }, 90) };
    }
    return kind;
  }
  clickAct(b) { this.intent(menuIntentKind(b), b); this.app.onMenu(b.dataset.act, b.dataset, b); }
  bindActs(n) { n.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', () => this.clickAct(b))); }
  spaceBlocked() { return !!this.cur && (this.spaceCarry || performance.now() - this.shownAt < SPACE_GRACE); }
  tabbables() {
    const sel = 'button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';
    return [...this.root.querySelectorAll(sel)].filter((el) => {
      if (el.closest('[hidden],[inert]')) return false;
      if (el.getClientRects().length === 0) return false;
      const cs = getComputedStyle(el);
      return cs.visibility !== 'hidden' && cs.display !== 'none';
    });
  }
  setMotion(reduced) {
    this.app.reducedMotion = reduced;
    if (reduced) this.cancelAccents();
    if (this.cur !== 'settings') return;
    const s = this.app.save.settings;
    for (const b of this.root.querySelectorAll('[data-k="reducedMotion"]')) {
      const active = b.dataset.v === String(reduced);
      b.classList.toggle('sel', active);
      b.setAttribute('aria-pressed', String(active));
      b.setAttribute('aria-describedby', 'motion-note');
    }
    const note = this.root.querySelector('#motion-note');
    const source = s.reducedMotion == null ? 'Following system. ' : '';
    const text = source + (reduced && s.vibration ? 'Motion is Reduced, so Vibration is off too.' : 'Motion is ' + (reduced ? 'Reduced.' : 'Full.'));
    if (note.textContent !== text) note.textContent = text;
    const ae = document.activeElement;
    if (ae && this.root.contains(ae) && ae.matches('button')) ae.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  show(name, data = {}) {
    this.app.onDisarm?.();
    const p = this.root.firstElementChild;
    const applyScroll = (sc) => {
      if (!sc) return;
      if (sc.root != null) this.root.scrollTop = sc.root;
      const sh = this.root.querySelector('.sheet'); if (sh && sc.sheet != null) sh.scrollTop = sc.sheet;
      const gr = this.root.querySelector('.team-grid'); if (gr && sc.grid != null) gr.scrollTop = sc.grid;
      const inf = this.root.querySelector('.team-info'); if (inf && sc.info != null) inf.scrollTop = sc.info;
    };
    if (p && this.cur === name && ['settings','teams','cups','courses','controls','help'].includes(name)) {
      if (this.entrance) { this.entrance.cancel(); this.entrance = null; }
      const savedScroll = {
        root: this.root.scrollTop,
        sheet: p.querySelector('.sheet')?.scrollTop ?? 0,
        grid: p.querySelector('.team-grid')?.scrollTop ?? 0,
        info: p.querySelector('.team-info')?.scrollTop ?? 0,
      };
      const draft = document.createElement('template');
      draft.innerHTML = TEMPLATES[name](this.app, data);
      if (name === 'controls') {
        p.querySelector('.sub').textContent = draft.content.querySelector('.sub').textContent;
        for (const key of draft.content.querySelectorAll('[data-a]')) {
          const live = p.querySelector('[data-a="' + key.dataset.a + '"]');
          if (!live) continue;
          live.className = key.className; live.textContent = key.textContent;
          live.dataset.capturing = key.dataset.capturing || '0';
          live.setAttribute('aria-pressed', key.getAttribute('aria-pressed') || 'false');
        }
        applyScroll(savedScroll);
        const who = data.capture || data.focus;
        const target = who ? p.querySelector('[data-a="' + who + '"]') : (p.contains(document.activeElement) ? document.activeElement : null);
        if (target && typeof target.focus === 'function') {
          target.focus({ preventScroll: true });
          target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        }
        return;
      }
      if (name === 'help') {
        const curCols = p.querySelector('.help-cols'), nextCols = draft.content.querySelector('.help-cols');
        if (curCols && nextCols) { curCols.replaceWith(nextCols); this.bindActs(nextCols); }
        applyScroll(savedScroll);
        const target = (data.focus && p.querySelector(data.focus)) || p.querySelector('[data-act="helpAll"]');
        if (target) { target.focus({ preventScroll: true }); target.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
        return;
      }
      const om = p.querySelector('.mirror-row'), nm = draft.content.querySelector('.mirror-row');
      if (om && nm && !!om.querySelector('[data-act="mirror"]') !== !!nm.querySelector('[data-act="mirror"]')) { om.replaceWith(nm); this.bindActs(nm); }
      const buttons = draft.content.querySelectorAll('[aria-pressed]');
      p.querySelectorAll('[aria-pressed]').forEach((b, i) => {
        if (!buttons[i]) return;
        b.className = buttons[i].className;
        b.setAttribute('aria-pressed', buttons[i].getAttribute('aria-pressed'));
      });
      if (!data.keepNotes) {
        p.querySelector('[data-menu-note]')?.remove();
        p.querySelector('[data-load-error]')?.remove();
        this.clearRefuse();
      }
      if (name === 'settings') {
        this.setMotion(this.app.reducedMotion);
        p.querySelectorAll('.set-note').forEach(n => n.remove());
        draft.content.querySelectorAll('.set-note').forEach(n => {
          const k = n.previousElementSibling.querySelector('button').dataset.k;
          p.querySelector('[data-k="' + k + '"]').parentNode.after(n);
        });
      }
      if (name === 'teams') {
        p.querySelector('.team-info').replaceWith(draft.content.querySelector('.team-info'));
        p.querySelector('[data-act=teamOk]').textContent = draft.content.querySelector('[data-act=teamOk]').textContent;
      }
      if (name === 'courses' || name === 'cups') {
        if (name === 'cups') { const os = p.querySelector('.sub'), ns = draft.content.querySelector('.sub'); if (os && ns) os.textContent = ns.textContent; }
        for (const nc of draft.content.querySelectorAll('.ccard[data-id]')) {
          const oc = p.querySelector(`.ccard[data-id="${nc.dataset.id}"]`);
          if (!oc) continue;
          if (oc.dataset.act !== nc.dataset.act) { oc.replaceWith(nc); nc.addEventListener('click', () => this.clickAct(nc)); continue; }
          const oe = oc.querySelector('em'), ne = nc.querySelector('em');
          if (oe && ne && oe.textContent !== ne.textContent) oe.textContent = ne.textContent;
          const ot = oc.querySelector('.tt'), nt = nc.querySelector('.tt');
          if (ot && nt && ot.innerHTML !== nt.innerHTML) ot.innerHTML = nt.innerHTML;
        }
      }
      if (p.querySelector('.setup-toggle')) {
        const old = p.querySelector('.setup-toggle'), next = draft.content.querySelector('.setup-toggle');
        old.textContent = next.textContent;
        old.setAttribute('aria-expanded', next.getAttribute('aria-expanded'));
        p.querySelector('.race-opts').hidden = draft.content.querySelector('.race-opts').hidden;
      }
      const oldNote = p.querySelector('.mode-note'), nextNote = draft.content.querySelector('.mode-note');
      if (oldNote && nextNote) oldNote.textContent = nextNote.textContent;
      applyScroll(savedScroll);
      const focusTarget = (data.focus && p.querySelector(data.focus)) || (p.contains(document.activeElement) ? document.activeElement : null);
      if (focusTarget && typeof focusTarget.focus === 'function') {
        if (focusTarget !== document.activeElement) focusTarget.focus({ preventScroll: true });
        if (!data.keepNotes && focusTarget.matches('button')) focusTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
      return;
    }
    // a screen redrawing itself (a chip pressed in Settings) is not a new screen
    const previous = this.cur;
    this.clearPress(); this.cancelAccents();
    if (previous !== name) {
      if (CERE_SCR.has(previous)) stopCeremonyAudio();
      this.shownAt = performance.now(); this.spaceCarry = this.spaceDown;
      onViewChange(false);
    }
    this.cur = name;
    const html = TEMPLATES[name] ? TEMPLATES[name](this.app, data) : '';
    this.root.innerHTML = html + (name === 'teams' || name === 'title' ? '<div class="crew-stage" aria-hidden="true"></div>' : '');
    this.root.className = 'screens ' + (html ? 'on scr-' + name : '');
    setBgInert(!!html);
    if (name === 'settings') this.setMotion(this.app.reducedMotion);
    this.root.scrollTop = 0;
    this.root.querySelectorAll('[role="dialog"],[role="alertdialog"]').forEach((d) => d.setAttribute('aria-modal', 'true'));
    const panel = this.root.querySelector('.panel:not(.teams)');
    if (panel) {
      const sheet = document.createElement('div');
      sheet.className = 'sheet';
      const middle = panel.querySelectorAll(':scope > :not(canvas,.menu.row,.finish)');
      (panel.querySelector('.finish') || panel.firstElementChild).after(sheet);
      if (READ_LABELS[name]) {
        sheet.tabIndex = 0;
        sheet.dataset.readRegion = name;
        sheet.setAttribute('role', 'region');
        sheet.setAttribute('aria-label', READ_LABELS[name]);
      }
      sheet.append(...middle);
    }
    document.body.dataset.screen = name;
    this.root.querySelectorAll('canvas[data-pixel]').forEach((c) => pixelText(c.dataset.pixel, { scale: +c.dataset.scale || 6, canvas: c, fill: (c.dataset.fill || '#FFF6C8,#F2A541').split(',') }));
    this.bindActs(this.root);
    this.scores?.show();
    applyScroll(data.scroll);
    // the screen's own choice of first button wins over the first one in the page (S2-13)
    const first = (data.focus && this.root.querySelector(data.focus)) || this.root.querySelector('[autofocus]') || this.root.querySelector('button');
    if (!data.scroll) this.root.querySelector('.tcard.sel')?.scrollIntoView({ block: 'nearest' });
    first?.focus({ preventScroll: true });
    if (data.focus && first) first.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    // Move only the heading (140 ms, reversed on Back, immediately interruptible). Hit targets and results panel stay fixed.
    if (previous && previous !== name && !this.app.reducedMotion) {
      const heading = this.root.querySelector('.panel > canvas[data-pixel]:first-child, .logo');
      const back = data.back ?? (name === 'title' || name === 'pause' || previous === 'controls');
      const anim = heading?.animate?.([{ transform: 'translateX(' + (back ? -8 : 8) + 'px)' }, { transform: 'none' }], { duration: 140, easing: 'ease-out' });
      if (anim) { this.entrance = anim; anim.onfinish = anim.oncancel = () => { if (this.entrance === anim) this.entrance = null; }; }
    }
  }
  hide() {
    this.app.onDisarm?.();
    if (CERE_SCR.has(this.cur)) stopCeremonyAudio();
    this.clearPress(); this.cancelAccents();
    this.cur = null; this.root.innerHTML = ''; this.root.className = 'screens'; delete document.body.dataset.screen;
    onViewChange(false);
    setBgInert(false);
  }
  // arrow-key / d-pad focus movement scoped by active screen
  nav(m) {
    if (!this.cur || !(m.cancel || m.ok || m.up || m.down || m.left || m.right)) return false;
    this.cancelAccents();
    if (m.cancel) { const back = this.root.querySelector('[data-back]'); if (back) back.click(); return true; }
    // Keep vertical input scrolling long reading sheets (credits, records, help, results/standings)
    // without swallowing arrows into a 1-button Back loop.
    const readingScreen = READING_SCREENS.has(this.cur);
    const readSheet = this.root.querySelector(readingScreen ? '.panel > .sheet' : '.results > .sheet');
    if (readSheet && (m.up || m.down) && (readingScreen || !readSheet.contains(document.activeElement))) {
      const y = readSheet.scrollTop;
      readSheet.scrollTop += (m.up ? -1 : 1) * Math.max(48, Math.round(readSheet.clientHeight * 0.75));
      if (readSheet.scrollTop !== y || readingScreen) return true;
    }
    // a button that is not on screen (the Touch layout row without touch controls) cannot take the focus
    const btns = [...this.root.querySelectorAll(CTRL)].filter((b) => b.getClientRects().length > 0);
    if (!btns.length) return false;
    const cur = document.activeElement;
    let i = btns.indexOf(cur);
    if (m.ok) {
      if (i >= 0) {
        const b = btns[i];
        if (b.dataset.score && !b.href) this.scores?.activate(b);
        else b.click();
        return true;
      }
      return false;
    }
    const dir = m.down ? 'down' : m.up ? 'up' : m.right ? 'right' : m.left ? 'left' : '';
    if (!dir) return false;
    const rows = buildSpatialRows(screenZones(this.root, btns));
    const target = spatialNext(rows, cur, dir);
    if (!target || target === cur) return false;
    target.focus({ preventScroll: true });
    revealTarget(target, true);
    // S4-22 / W5-S2-13: focus moved by arrow key or d-pad through unified intent
    this.intent('nav');
    return true;
  }
}

// a medal as a coloured disc with its name, so it reads without colour
const medalChip = (m) => (m > 0 ? `<b class="medal m${m}">${MEDAL_NAMES[m]}</b>` : '');
// Active course/cup selection: explicit view data and live flow take precedence over merged saved preferences (W6-P-N01).
export function activeSel(app, d = {}, trial = false) {
  const f = d.flow || app.flow, s = app.save.settings, rawC = d.classId ?? f?.classId;
  const cid = trial ? 'scald' : CLASSES[rawC] ? rawC : CLASSES[app.save.lastClass] ? app.save.lastClass : 'soak';
  return {
    cid,
    team: availableTeam(app.save, d.team ?? f?.team ?? app.save.lastTeam),
    laps: d.laps ?? f?.laps ?? s.raceLaps,
    items: d.items ?? f?.items ?? (s.raceItems !== false),
    rivals: d.rivals ?? f?.rivals ?? s.raceRivals,
    mirror: d.mirror ?? f?.mirror ?? (s.mirror === true),
  };
}
// The Mirror switch under the course and cup cards: locked until a cup is won on Scald
const mirrorRow = (app, mirror) => {
  const ok = app.save.unlocked.mirror === true, on = ok && (mirror != null ? !!mirror : app.save.settings.mirror === true);
  const chip = (v, label, cur) => `<button type="button" class="chip ${cur ? 'sel' : ''}" id="m-${v}" aria-labelledby="s-mirror m-${v}" data-act="mirror" data-v="${v}" aria-pressed="${cur}">${label}</button>`;
  return `<div class="set-row two mirror-row" role="group" aria-label="Mirror"><span id="s-mirror">Mirror</span>${ok ? chip('false', 'Off', !on) + chip('true', 'On', on) + '<small>Same course, left for right. Signs read backwards.</small>' : '<button type="button" class="chip" id="m-lk" aria-labelledby="s-mirror m-lk" data-act="locked" data-why="Win a cup on Scald to unlock Mirror." aria-disabled="true">Win a cup on Scald to unlock</button>'}</div>`;
};
const btn = (act, label, extra = '') => `<button type="button" class="mbtn" data-act="${act}" ${extra}>${label}</button>`;

const ord = (n) => n + (['th', 'st', 'nd', 'rd'][n % 100 >= 11 && n % 100 <= 13 ? 0 : n % 10] || 'th');
const days = (n) => `${n} ${n === 1 ? 'day' : 'days'}`;
const dateLabel = (key) => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }); };

// Daily Race results: the day's board and the streak
function dailyLines(d) {
  return `<div class="trial-lines">
        <p>Daily Race, ${dateLabel(d.date)} · ${ord(d.place)} in ${fmtTime(d.time)}${d.better ? ' <b class="clean">NEW BEST</b>' : ''}</p>
        <p>Streak: ${days(d.streak)}${d.streakBest && d.streak > 1 ? ' <b class="clean">LONGEST</b>' : ''}</p>
        ${d.local ? `<p>Local best by place, then time · ${ord(d.local.place)} in ${fmtTime(d.local.time)}</p>` : ''}</div>`;
}

// Time Trial results: the medal, the best lap and the staff ghost's time to beat
function trialLines(t) {
  const m = t.times;
  const next = t.medal >= 3 ? 'You beat the staff ghost.' : `Next medal: ${MEDAL_NAMES[t.medal + 1]} at ${fmtTime(t.medal === 2 ? m.gold : t.medal === 1 ? m.silver : m.bronze)}.`;
  return `<div class="trial-lines">
        <p>${t.medal ? `${medalChip(t.medal)} medal${t.medalNew ? ' <b class="clean">NEW</b>' : ''}` : 'No medal this run.'} ${next}</p>
        <p>Fastest lap ${fmtTime(t.lap)} (better of laps 2–3)${t.lapBest ? ' <b class="clean">NEW</b>' : ''} · staff ghost ${fmtTime(m.gold)}, best lap ${fmtTime(t.parLap)}</p></div>`;
}

// How to Play (S2-11): the controls of the device the player is using come first, the others fold away.
// Keyboard lines are generated from the live bindings so remaps always agree with Help.
const kbdList = (codes) => keyNames(codes).map((k) => `<kbd>${k}</kbd>`).join('/');
const kbdFirst = (codes) => `<kbd>${keyName((codes || [])[0] || '')}</kbd>`;
function keyboardHelpLines(b) {
  const binds = b || getBindings();
  return [
    `${kbdList(binds.push)} push · ${kbdList(binds.brake)} brake (hold past a stop to reverse) · ${kbdList(binds.left)} / ${kbdList(binds.right)} steer`,
    `${kbdList(binds.hop)} hop. Hold it while steering into a turn to <b>power slide</b>; let go for a steam boost (Warm, then Hot).`,
    `${kbdList(binds.item)} use item (hold ${kbdFirst(binds.brake)} to aim back with Bar of Soap or Bath Bomb; other shots go forward) · ${kbdList(binds.back)} look back · ${kbdList(binds.pause)} pause`,
  ];
}
const CONTROLS = {
  keyboard: { name: 'Keyboard', lines: () => keyboardHelpLines(getBindings()) },
  touch: { name: 'Touch', lines: [
    'Drag inside the bottom-{side} <b>Steer</b> pad ({hand} layout) to steer.',
    'Hold <b>Push</b> to run (Auto-push in Settings waits for SCRUB!, then does it for you). Hold <b>Brake</b> to slow down, or keep holding past a stop to reverse.',
    'Hold <b>Hop</b> while steering into a turn to <b>power slide</b>; let go for a steam boost (Warm, then Hot).',
    'Tap <b>Item</b> to use your item. Hold <b>Brake</b> while you tap it to throw it backwards (Bar of Soap and Bath Bomb only; other shots go forward). <b>Pause</b> is above Hop ({actSide} side).'] },
  gamepad: { name: 'Gamepad', lines: [
    'Stick or D-pad steer · A or RT push · B or LT brake (hold past a stop to reverse)',
    'RB hop. Hold it while steering into a turn to <b>power slide</b>; let go for a steam boost (Warm, then Hot).',
    'LB or X use item (hold B or LT to throw it backwards) — rear drop works for Bar of Soap and Bath Bomb; other shots go forward · Y look back · Start pause'] },
};
function driveHelp(open, lefty) {
  const first = CONTROLS[INPUT.last] ? INPUT.last : 'keyboard';
  const linesOf = (k) => (typeof CONTROLS[k].lines === 'function' ? CONTROLS[k].lines() : CONTROLS[k].lines);
  const list = (k) => `<ul>${linesOf(k).map((l) => `<li>${l.replace('{side}', lefty ? 'right' : 'left').replace('{actSide}', lefty ? 'left' : 'right').replace('{hand}', lefty ? 'Mirrored' : 'Standard')}</li>`).join('')}</ul>`;
  const others = Object.keys(CONTROLS).filter((k) => k !== first), label = others.map((k) => CONTROLS[k].name).join(' and ') + ' controls';
  return `<section><h3>Drive: ${CONTROLS[first].name}</h3>${list(first)}
          <button type="button" class="chip help-more" data-act="helpAll" aria-expanded="${!!open}">${open ? 'Hide' : 'Show'} ${label}</button>
          ${open ? others.map((k) => `<h4>${CONTROLS[k].name}</h4>${list(k)}`).join('') : ''}</section>`;
}

// S2-09: the player's Clean Finish, or what cost it. Visible text, not a tooltip, so it reads on touch too.
const ITEM_WORDS = { towel: 'towel', mat: 'bath mat', soap: 'soap', loofah: 'loofah mitt' };
function waterResult(r) {
  if (r.out) return 'OUT';
  if (r.dry && Math.round(r.gal) >= MIN_FINISH_GAL) return 'LOW · &lt;10 gal';
  return (r.gal > 0 && r.gal < 1 ? r.gal.toFixed(1) : r.gal.toFixed(0)) + ' gal';
}
function cleanLine(r, gp) {
  if (!r) return '';
  if (r.estimated) return '<p class="sub">Time ran out. Estimated time only. No win or record.</p>';
  if (r.clean) return `<p class="clean-note"><b class="clean">CLEAN</b> Clean Finish: ${MIN_FINISH_GAL} gallons or more and all four items${gp ? ', for a bonus point' : ''}.</p>`;
  const why = [];
  if (r.lost && r.lost.length) why.push('lost the ' + r.lost.map((i) => ITEM_WORDS[i] || i).join(' and the '));
  if (r.dry) why.push(r.gal >= MIN_FINISH_GAL ? `finished just under ${MIN_FINISH_GAL} gal` : `finished with ${r.gal.toFixed(1)} gal, under the ${MIN_FINISH_GAL} needed`);
  return `<p class="clean-note">No Clean Finish: ${why.join(' and ') || 'something was missing'}.</p>`;
}

// S2-02: the items list in How to Play is made from ITEMS, so it cannot drift from the game
const iconCache = {};
function itemIconUrl(id) {
  if (iconCache[id] == null) {
    try { const c = document.createElement('canvas'); c.width = c.height = 40; drawItemIcon(c.getContext('2d'), id, 20, 20, 15); iconCache[id] = c.toDataURL(); } catch (e) { iconCache[id] = ''; }
  }
  return iconCache[id];
}
const itemsHelp = () => `<section><h3>Items and tickets</h3>
          <p class="help-lead">Drive through a soap bubble to pick up an item, then press the item button to use it. The further back you are, the stronger the item a bubble gives.</p>
          <ul class="item-list">${Object.entries(ITEMS).map(([id, it]) => `<li><img alt="" width="28" height="28" src="${itemIconUrl(id)}"><span><b>${it.name}</b> ${it.tip}</span></li>`).join('')}</ul>
          <p class="help-lead">Collect bath tickets. Drive through a judge's lane with three for a head start.</p></section>`;

// S3-08: the rubber band, in words. Its strength is each class's `rubber` (teams.js); a test keeps the order below true to it.
const rivalsHelp = () => `<section><h3>Rival tubs</h3><ul>
          <li>A rival far ahead of you eases off a little, and one far behind speeds up, so the race stays close. It fades away over the last third.</li>
          <li>${CLASSES.splash.name} does this most, ${CLASSES.soak.name} a bit less, ${CLASSES.scald.name} hardly at all and ${CLASSES.boil.name} not at all.</li></ul></section>`;

// S3-15: how a cup is scored, where the choices are made (cup card, standings) and not only in a tooltip
const CLEAN_RULE = `10+ gallons and all four items`;
const cupPoints = () => `<p class="cup-rules"><b>Points each race:</b> ${POINTS.map((p, i) => `${ord(i + 1)} ${p}`).join(', ')}. A <b class="clean">CLEAN</b> finish (${MIN_FINISH_GAL}+ gallons and all four items) is one more. Tickets break a tie. Win a cup to unlock new teams and speed classes.</p>`;
// where the player stands after a cup race: a Faucet trophy goes to the top three after the last race
const pts = (n) => `${n} ${n === 1 ? 'point' : 'points'}`;
// The finish card uses the same rounded millisecond as a timed board. Carry
// over to the next minute before formatting the seconds.
function finishTime(t) {
  if (t == null || !Number.isFinite(t)) return '–';
  const ms = Math.round(t * 1000);
  return Math.floor(ms / 60000) + ':' + String(Math.floor(ms / 1000) % 60).padStart(2,'0') + '.' + String(ms % 1000).padStart(3,'0');
}
function finishCard(metric, reason) {
  return '<p class="finish" id="finish-summary" role="status"><b>' + metric + '</b>' + (reason ? ' <span>' + reason + '</span>' : '') + '</p>';
}
function resultCard(rows, mode, gp, trial, daily, custom, record) {
  if (mode === 'battle') return '<p class="finish sub" id="finish-summary" role="status">' + arenaResult(rows) + '</p>';
  const me = rows.find(r => r.human);
  if (!me) return '';
  const time = finishTime(me.time);
  if (me.estimated) return finishCard('Estimated · ' + time, 'No win or record · time ran out');
  const metric = (trial ? 'Your time' : 'You #' + me.place) + ' · ' + time;
  const misses = me.lost?.length ? 'missing ' + (ITEM_WORDS[me.lost[0]] || 'gear') : 'gear missing';
  const reason = me.clean ? 'Clean' : 'No Clean · ' + (me.dry ? 'under 10 gal' : misses);
  if (daily) {
    const bestTxt = daily.better ? 'new local best' : daily.local ? `best #${daily.local.place} (${fmtTime(daily.local.time)})` : 'local best';
    const strk = daily.streak ? ` · ${days(daily.streak)} streak` : '';
    return finishCard(metric, `Daily ${daily.date} · ${bestTxt} (place, then time)${strk}`);
  }
  if (trial) {
    const m = trial.times;
    const nxt = trial.medal >= 3 ? 'beat staff ghost' : m ? `${MEDAL_NAMES[trial.medal + 1]} ${fmtTime(trial.medal === 2 ? m.gold : trial.medal === 1 ? m.silver : m.bronze)}` : 'Time Trial';
    return finishCard(metric, `${MEDAL_NAMES[trial.medal] || 'No medal'} · ${nxt}${trial.trialBest ? ' · new best' : ''}`);
  }
  const status = gp ? pts(me.points) + ' this race' : custom ? 'Custom · no local record' : record ? 'New record' : 'Standard race';
  return finishCard(metric, status + ' · ' + reason);
}
function heatCard(rows, next, stops) {
  const me = rows.find(r => r.human);
  if (!me) return '';
  const n = stops != null ? stops : (next.act === 'rowIntroBack' ? 0 : 3);
  const stopTxt = n === 0 ? '0 stops' : `${n} stops`;
  const verdict = next.act === 'rowIntroBack' ? 'Badge exhibition'
    : next.act === 'rowFinal' ? 'Into the final' : me.place === 1 ? 'Division champion' : 'Heat complete';
  return finishCard((me.dq ? 'DQ' : 'You #' + me.place) + (me.time == null ? '' : ' · ' + finishTime(me.time)), (me.dq || verdict) + ' · ' + stopTxt);
}
const tkt = (n) => `${n || 0} ${(n || 0) === 1 ? 'ticket' : 'tickets'}`;
const tname = (id) => TEAM_BY_ID[id]?.name || id;
export function cupCard(rows, final, round) {
  const i = rows.findIndex((r) => r.human), h = rows[i];
  if (!h) return '';
  const cmp = i > 0 && rows[i - 1].points === h.points ? (h.points === rows[0].points ? rows[0] : rows[i - 1])
    : rows[i + 1]?.points === h.points ? rows[i + 1] : null;
  const st = final ? (i === 0 ? 'Cup winner' : i < 3 ? 'Faucet trophy' : 'Outside the top three') : 'After race ' + round;
  const rule = cmp ? ((cmp.bribes || 0) === (h.bribes || 0) ? ' · points and tickets tied' : ' · tickets decide the tie') : '';
  return finishCard('You #' + (i + 1) + ' · ' + pts(h.points), st + rule);
}

export function cupStanding(rows, round, rounds) {
  const me = rows.findIndex((r) => r.human), left = rounds - round;
  if (me < 0) return '';
  const h = rows[me], r0 = rows[0], t0 = r0.bribes || 0, tMe = h.bribes || 0, lName = tname(r0.team);
  const gap = r0.points - h.points, tiedTop = !gap && rows[1]?.points === r0.points;
  const tieBy = (a, b) => (a > b ? `on tickets (${a} vs ${b})` : `(${a} tickets each, table order)`);
  if (left <= 0) {
    const ab = me > 0 && rows[me - 1].points === h.points ? rows[me - 1] : null;
    const peer = tiedTop ? (me > 0 ? h : rows[1]) : ab || (rows[me + 1]?.points === h.points ? rows[me + 1] : null);
    if (!peer) return '';
    const tp = peer.bribes || 0;
    const msg = tiedTop ? `Final tie on points: ${me === 0 ? 'you win' : lName + ' win'} ${tieBy(t0, tp)}.`
      : ab ? `Final tie for ${ord(me)}: ${tname(ab.team)} ahead ${tieBy(tp, tMe)}.`
      : `Final tie for ${ord(me + 1)}: you finish ahead of ${tname(peer.team)} ${tieBy(tMe, tp)}.`;
    return `<p class="clean-note">${msg}</p>`;
  }
  const max = (POINTS[0] + 1 - POINTS[POINTS.length - 1]) * left, inter = me > 1 ? ' and pass crews ahead' : '';
  const state = tiedTop ? `Tied on points. ${me === 0 ? 'You lead' : lName + ' lead'} ${tieBy(t0, (me > 0 ? h : rows[1]).bribes || 0)}.`
    : me === 0 ? (rows[1] ? `You lead by ${pts(r0.points - rows[1].points)}.` : 'You lead.')
    : `You are ${pts(gap)} behind the leader.`;
  const pod = me > 2 && rows[2] ? ` Third place has ${rows[2].points}.` : '';
  let win = '';
  if (tiedTop) win = me === 0 ? ' Keep collecting tickets or finish ahead to hold first.' : ` Finish ahead or win the ticket tie${inter}.`;
  else if (!me) {
    const lead = rows[1] ? r0.points - rows[1].points : 0;
    if (rows[1] && lead > max) win = ' You have clinched the cup.';
    else if (rows[1] && lead === max) win = ' Only a tie on points can catch you; hold the ticket edge.';
  } else if (gap > max) {
    let g = me === 1 ? ' Hold 2nd for a Faucet trophy.' : me === 2 ? (rows[1].points - h.points <= max ? ' Hold top three or aim for 2nd.' : ' Hold 3rd for a Faucet trophy.') : '';
    if (me > 2 && rows[2]) {
      const pg = rows[2].points - h.points;
      if (!pg) g = ` Tied for 3rd (${rows[2].bribes || 0} vs ${tMe} tickets): beat ${tname(rows[2].team)} or win tickets for top three.`;
      else if (pg <= max) g = pg < max ? ` Aim for top three (${pts(pg)} back).` : ' Aim for top three (tie in reach; tickets decide).';
      else {
        const best = rows.findIndex((r, k) => k >= 3 && k < me && r.points - h.points <= max);
        g = ` Top three out of reach; ${best >= 0 ? `aim for ${ord(best + 1)} (${rows[best].points - h.points === max ? 'tie on tickets' : pts(rows[best].points - h.points) + ' back'})` : `hold ${ord(me + 1)}`}.`;
      }
    }
    win = ` First is out of reach (max ${pts(max)} swing).${g}`;
  } else {
    const tk = tMe > t0 ? `you lead tickets ${tMe} vs ${t0}` : tMe === t0 ? `tickets even, ${tMe} each` : `${lName} lead tickets ${t0} vs ${tMe}`;
    win = gap === max ? ` Only a tie on points is in reach (max ${pts(max)} swing); ${tk}, so tickets decide${inter}.`
      : ` Outscore ${lName} by ${pts(gap)} to tie (${tk}) or by ${pts(gap + 1)} to pass outright${inter} in ${left === 1 ? 'the last race' : left + ' races'}.`;
  }
  return `<p class="clean-note">${state}${pod}${win} ${left} ${left === 1 ? 'race' : 'races'} to go: the top three win a Faucet trophy.</p>`;
}

// the CLEAN badge in a rival's row, explained in text (it was a tooltip, which touch never shows)
function arenaResult(rows) {
  const h = rows.find(r => r.human), live = rows.filter(r => !r.out);
  const cause = live.length === 1 ? 'Last tub standing' : !live.length ? 'Last tub out'
    : live[0].rawGal === live[1].rawGal ? 'Water tied at time · grid order' : 'Most water at time';
  return (h ? 'You ' + (h.out ? 'OUT ' : '') + '#' + h.place + ' · ' + h.points + ' placement ' + (h.points === 1 ? 'point' : 'points') + '<br>' : '') + cause;
}
const cleanLegend = (results, gp) => (results || []).some((r) => r.clean && !r.human) && !(results || []).some((r) => r.clean && r.human) ? `<p class="clean-legend"><b class="clean">CLEAN</b> = ${CLEAN_RULE}${gp ? ', one more point' : ''}.</p>` : '';

// P-N06: Quick Race setup under the course list: laps, items, rivals
const RACE_LAPS = [1, 3, 5], RACE_RIVALS = [3, 7];
function raceOptsRow(app, opt) {
  const s = app.save.settings;
  const laps = opt?.laps ?? s.raceLaps, items = opt?.items ?? (s.raceItems !== false), rivals = opt?.rivals ?? s.raceRivals;
  const chip = (k, v, label, cur) => `<button type="button" class="chip ${cur ? 'sel' : ''}" id="ro-${k}-${v}" aria-labelledby="ro-${k} ro-${k}-${v}" data-act="raceOpt" data-k="${k}" data-v="${v}" aria-pressed="${cur}">${label}</button>`;
  const grp = (k, name, chips) => `<div class="opt-grp" role="group" aria-label="${name}"><b id="ro-${k}">${name}</b>${chips}</div>`;
  // C4-14: on a phone the three groups sit behind one "Race setup" button that says what is chosen, so the first course card is on
  // screen; where there is room (a wide, tall window) they stay open as before. The player's own choice holds while the screen is open.
  const open = app.setupOpen != null ? app.setupOpen : !(window.matchMedia && window.matchMedia('(max-width: 700px), (max-height: 640px)').matches);
  const sum = `${laps} ${laps === 1 ? 'lap' : 'laps'} · Items ${items ? 'on' : 'off'} · ${rivals} rivals`;
  const head = `<button type="button" class="chip setup-toggle" data-act="raceSetup" aria-expanded="${open}" aria-controls="race-opts">Race setup: ${sum}</button>`;
  return `<div class="set-row race-setup">${head}<div id="race-opts" class="race-opts" ${open ? '' : 'hidden'}>${grp('raceLaps', 'Laps', RACE_LAPS.map((n) => chip('raceLaps', n, n, laps === n)).join(''))}${grp('raceItems', 'Items', chip('raceItems', 'true', 'On', items) + chip('raceItems', 'false', 'Off', !items))}${grp('raceRivals', 'Rivals', RACE_RIVALS.map((n) => chip('raceRivals', n, n, rivals === n)).join(''))}</div></div>`;
}

// S4-05 / W2-S5-06: each course postcard shows its own sky, actual closed route silhouette, authorized local landmark/maneuver motif, and postmark
const SKY = { 'bathhouse-row': ['#79B3E2', '#DCEEF6'], 'park-avenue': ['#2B2350', '#E8875A'], 'whittington-valley': ['#86B8DE', '#E2EEE8'], 'bridge-street': ['#6FA9DC', '#E4EEF2'], 'hs-mountain': ['#6FA8DC', '#DDEFF5'], 'goat-rock-gulpha': ['#6FA8DC', '#DDEFF5'], 'west-mountain': ['#6AA6D8', '#E3F0F4'], 'hill-wheatley': ['#79B3E2', '#DCEEF6'], 'sunset-ridge': ['#5B4A8A', '#F7B267'] };
export const COURSE_MOTIFS = {
  'bathhouse-row': {
    motif: 'dome',
    route: '27,25 27,32 26,43 32,43 33,33 34,22 38,14 35,10 29,14 28,21',
    start: [27, 25],
    art: '<rect x="-90" y="45" width="400" height="10" fill="#293845"/><line x1="-90" y1="45" x2="310" y2="45" class="o"/><rect x="70" y="25" width="112" height="20" class="i"/><path d="M108 25L126 17L144 25Z" fill="#2A4256" class="o"/><path d="M113 21A13 13 0 0 1 139 21Z" class="i o"/><rect x="124" y="5" width="4" height="5" class="l"/><path d="M77 45V34A4 4 0 0 1 85 34V45M91 45V34A4 4 0 0 1 99 34V45M105 45V34A4 4 0 0 1 113 34V45M122 45V32A4 4 0 0 1 130 32V45M139 45V34A4 4 0 0 1 147 34V45M153 45V34A4 4 0 0 1 161 34V45M167 45V34A4 4 0 0 1 175 34V45" class="l"/><path d="M64 45V26M60 28H68M187 45V26M183 28H191" stroke="#182734" stroke-width="1.6"/><circle cx="64" cy="24" r="2.2" class="g"/><circle cx="187" cy="24" r="2.2" class="g"/>',
  },
  'park-avenue': {
    motif: 'neon-canopy',
    route: '44,26 48,13 40,13 31,11 17,14 17,18 23,25 31,37 38,44 40,36',
    start: [44, 26],
    art: '<rect x="-90" y="44" width="400" height="11" fill="#141B2B"/><line x1="66" y1="49" x2="188" y2="49" class="s" stroke-dasharray="6 4"/><rect x="72" y="18" width="32" height="26" class="i"/><rect x="108" y="11" width="54" height="33" fill="#141C2E"/><rect x="166" y="21" width="24" height="23" class="i"/><rect x="100" y="23" width="70" height="9" fill="#0E1522" class="o"/><rect x="104" y="26" width="62" height="3" class="g"/><path d="M104 32H166" stroke="#FF8A3D" stroke-width="2" stroke-dasharray="4 3"/><path d="M77 24H83M89 24H95M77 31H83M89 31H95M115 16H123M131 16H139M147 16H155M172 28H182" stroke="#FFF6C8" stroke-width="2.2"/><circle cx="80" cy="10" r="1.4" class="g"/><circle cx="98" cy="7" r="1.2" class="g"/><path d="M178 9A5 5 0 1 0 183 14A3.8 3.8 0 1 1 178 9Z" class="g"/>',
  },
  'whittington-valley': {
    motif: 'valley-bend',
    route: '37,29 54,26 47,23 34,24 22,26 10,27 16,31 29,31',
    start: [37, 29],
    art: '<path d="M-90 54V36L86 20L128 38L168 18L310 34V54Z" class="h"/><path d="M126 37Q103 42 132 46Q158 50 116 54" class="d"/><path d="M126 37Q103 42 132 46Q158 50 116 54" class="s"/><path d="M78 36L84 18L90 36ZM92 37L98 22L104 37ZM104 39L109 27L114 39ZM144 38L150 23L156 38ZM158 35L165 15L172 35ZM173 36L179 20L185 36Z" fill="#172D24" stroke="#DCEEF6" stroke-width=".6"/>',
  },
  'bridge-street': {
    motif: 'street-corner',
    route: '35,23 35,28 48,35 45,43 32,36 18,36 14,33 18,24 27,18 31,10 35,17',
    start: [35, 23],
    art: '<rect x="-90" y="42" width="400" height="13" fill="#242E38"/><path d="M74 53L102 45H182" class="s" stroke-dasharray="6 4"/><path d="M70 42V15H84V11H104V15H118V42ZM124 42V19H142V13H164V19H184V42Z" class="i o"/><path d="M76 42V32H86V42M94 42V32H104V42M132 42V32H144V42M154 42V32H166V42" class="l"/><path d="M78 21H84M96 21H102M134 24H142M156 24H164" stroke="#FFF6C8" stroke-width="2"/><path d="M84 19Q128 31 174 18" fill="none" stroke="#142332" stroke-width="1.3"/><path d="M92 22L97 29L102 23ZM110 25L115 32L120 26ZM128 26L133 33L138 26ZM146 24L151 31L156 23ZM162 21L167 28L171 20Z" fill="#F2C230" stroke="#142332" stroke-width=".8"/>',
  },
  'hs-mountain': {
    motif: 'tower-switchback',
    route: '15,33 11,43 19,40 31,37 43,30 54,16 52,11 38,18 27,19 19,29',
    start: [15, 33],
    art: '<path d="M-90 54V43L82 41L136 24L176 21L310 38V54Z" class="h"/><path d="M72 51L120 43L94 37L138 30L116 26L146 22" class="d"/><path d="M72 51L120 43L94 37L138 30L116 26L146 22" class="s"/><path d="M148 23L151 7H155L158 23Z" class="i o"/><rect x="141" y="9" width="24" height="5" class="i o"/><line x1="144" y1="11.5" x2="162" y2="11.5" stroke="#FFF6C8" stroke-width="1.6"/><line x1="153" y1="3" x2="153" y2="8" stroke="#182734" stroke-width="1.5"/>',
  },
  'goat-rock-gulpha': {
    motif: 'twin-fords',
    route: '29,24 32,13 41,11 38,21 48,22 48,32 39,39 23,42 14,41 22,33',
    start: [29, 24],
    art: '<path d="M-90 54V32L82 14L102 22L108 38H148L156 16L174 12L192 26L310 32V54Z" class="h"/><rect x="96" y="36" width="64" height="18" fill="#1B4D6B"/><path d="M84 39H172V44H84ZM80 47H176V52H80Z" fill="#E9FBFF" stroke="#142332" stroke-width="1.2"/><path d="M92 41.5Q104 39.5 116 41.5T140 41.5T164 41.5M88 49.5Q100 47.5 112 49.5T136 49.5T160 49.5" fill="none" stroke="#2478A8" stroke-width="1.4"/><circle cx="88" cy="36" r="2.2" class="l"/><circle cx="168" cy="36" r="2.2" class="l"/>',
  },
  'west-mountain': {
    motif: 'summit-shelter',
    route: '25,25 13,31 21,35 26,43 34,34 44,23 50,10 43,16 34,21',
    start: [25, 25],
    art: '<path d="M-90 54V45L74 41Q128 21 182 41L310 45V54Z" class="h"/><path d="M72 46Q128 32 184 46" class="d"/><path d="M72 46Q128 32 184 46" class="s"/><path d="M98 22L110 12H146L158 22Z" class="i o"/><path d="M106 22H110.5V34H106ZM119 22H123.5V34H119ZM132 22H136.5V34H132ZM145 22H149.5V34H145Z" class="i o"/><line x1="102" y1="34" x2="154" y2="34" class="s"/>',
  },
  'sunset-ridge': {
    motif: 'sunset-switchback',
    route: '35,19 24,32 17,43 24,41 33,33 45,21 47,12 40,12',
    start: [35, 19],
    art: '<circle cx="122" cy="27" r="12" class="g" stroke="#182734" stroke-width="1.1"/><path d="M104 22H140M108 28H136" stroke="#E8875A" stroke-width="1.4"/><path d="M-90 54V40L82 31L136 36L164 27L310 38V54Z" fill="#2B243E"/><path d="M70 51C92 41 134 45 144 39C152 34 110 34 94 37" class="d"/><path d="M70 51C92 41 134 45 144 39C152 34 110 34 94 37" class="s"/><path d="M144 25Q162 28 180 25L173 20H151ZM149 17Q162 20 175 17L168 12H156Z" class="i o"/><path d="M155 25V31M169 25V31M162 8V12" stroke="#FFF6C8" stroke-width="1.4"/>',
  },
};
export function coursePostcardSvg(id) {
  const m = COURSE_MOTIFS[id];
  if (!m) return '';
  const [sx, sy] = m.start;
  return `<svg class="pc-svg" data-motif="${m.motif}" viewBox="0 0 220 54" preserveAspectRatio="xMidYMax meet" aria-hidden="true">${m.art}<polygon points="${m.route}" class="d"/><polygon points="${m.route}" class="s"/><circle cx="${sx}" cy="${sy}" r="2.3" fill="#F2C230" stroke="#142332" stroke-width="1"/></svg>`;
}

// S4-04: the winning captain's line on the results
const voice = (rs) => { const w = rs && rs.length > 1 && rs.find((r) => r.place === 1 && !r.estimated && !r.dq && !r.out), tm = w && TEAM_BY_ID[w.team]; return tm ? `<p class="voice">${tm.captain}${w.human ? ' (you)' : ''}: “${tm.say}”</p>` : ''; };

// S4-11: a winner's name with one line from its team bio (captain, who the team is inspired by, division), nothing more
const awardWinner = (id) => { const t = TEAM_BY_ID[id]; return t ? `<span class="aw-win">${t.name}<small>${t.captain} · ${t.archetype} · ${DIVISIONS[t.div].name} division</small></span>` : '–'; };

const TEMPLATES = {
  title: (app) => `
    <div class="title-wrap">
      <div class="logo"><canvas data-pixel="SPA CITY" data-scale="7" data-fill="#E9FBFF,#3FA8C0"></canvas><canvas data-pixel="TUB RALLY" data-scale="11"></canvas>
        <p class="tagline">Bathtub racing on the streets and mountain roads of Hot Springs, Arkansas</p></div>
      <nav class="menu" aria-label="Main menu">
        ${app.cup ? btn('continueCup', 'Continue cup', 'autofocus') : ''}
        ${btn('gp', 'Grand Prix', app.cup ? '' : 'autofocus')}
        ${btn('quick', 'Quick Race')}
        ${btn('timetrial', 'Time Trial')}
        ${btn('daily', 'Daily Race')}
        ${btn('row', 'Rules of the Row')}
        ${btn('battle', 'Water Fight')}
        ${btn('records', 'Records')}
        ${btn('help', 'How to Play')}
        ${btn('settings', 'Settings')}
        ${btn('credits', 'Credits')}
      </nav>
      <p class="title-note">Inspired by the World Championship Running of the Tubs. Not affiliated with the event.</p>
    </div>`,
  pause: (app, { fact } = {}) => `
    <div class="panel pause" role="dialog" aria-label="Paused" aria-describedby="pause-goal${app.pauseSnap ? ' pause-snap' : ''}">
      <canvas data-pixel="PAUSED" data-scale="6"></canvas>
      <p class="sub" id="pause-goal">${app.pauseGoal || (app.battle ? app.battle.out ? 'OUT · Watch to the end for placement points.' : `Survive above 0.2 gal · ${app.battleInfo ? `${app.battleInfo.left} left · ${Math.round(app.battleInfo.gal)} gal · ` : ''}Most water at 150 seconds wins.` : 'Goal: finish first, with 10 gallons or more.')}</p>
      ${app.pauseSnap ? `<p class="pause-snap" id="pause-snap">${app.pauseSnap}</p>` : ''}
      ${fact ? `<p class="fact-line">${fact.t}</p>` : ''}
      <nav class="menu">${btn('resume', app.battle?.out ? 'Keep watching' : 'Resume', 'autofocus data-back')}${app.soloTrial ? btn('restart', 'Restart race') : ''}${btn('help', 'How to play')}${btn('settings', 'Settings')}${app.soloTrial ? '' : btn('restart', 'Restart race')}${btn('quit', 'Quit to title')}</nav>
    </div>`,
  results: (app, { results, laps, trackName, classId, gp, newRecord, mode, trial, daily, fact, custom }) => `
    <div class="panel results" role="dialog" aria-label="Race results" aria-describedby="finish-summary">
      <canvas data-pixel="${app.banner || 'RESULTS'}" data-scale="6"></canvas>
      ${resultCard(results || [], mode, gp, trial, daily, custom, newRecord)}
      ${mode === 'battle' ? '' : `<p class="sub">${trackName || ''}${classId && CLASSES[classId] ? ' · ' + CLASSES[classId].name : ''} · ${laps} ${laps === 1 ? 'lap' : 'laps'}${newRecord ? ' · <b class="clean">NEW RECORD</b>' : ''}${custom ? ' · custom setup, not kept as a record for the standard race' : ''}</p>`}
      <table class="rtable"><thead><tr><th>#</th><th>Team</th><th>Time</th><th>Water</th>${gp ? '<th>Pts</th>' : ''}</tr></thead><tbody>
      ${(results || []).map((r) => `<tr class="${r.human ? 'me' : ''}"><td>${r.place}</td><td><span class="sw" style="background:${TEAM_BY_ID[r.team].colors.tub}"></span>${TEAM_BY_ID[r.team].name}${r.human ? ' (you)' : ''}</td><td>${r.estimated ? '<small>Est.</small>' : ''}${finishTime(r.time)}</td><td>${waterResult(r)}${r.clean ? ' <b class="clean">CLEAN</b>' : ''}</td>${gp ? `<td>${r.points}</td>` : ''}</tr>`).join('')}
      </tbody></table>
      ${mode === 'battle' ? '' : cleanLine((results || []).find((r) => r.human), gp)}${mode === 'battle' ? '' : cleanLegend(results, gp)}
      ${trial ? trialLines(trial) : ''}${daily ? dailyLines(daily) : ''}
      ${voice(results)}${fact ? `<p class="fact-line">${fact.t}</p>` : ''}
      <nav class="menu row">${gp ? btn('standingsGo', 'Standings', 'autofocus') : btn('restart', mode === 'timetrial' ? 'Try again' : 'Race again', 'autofocus')}${gp ? btn('quitCup', 'Quit cup') : btn('quit', 'Title', 'data-back')}</nav>
    </div>`,
  daily: (app, { plan, done, streak, best, changed }) => `
    <div class="panel daily" role="dialog" aria-label="Daily race">
      <canvas data-pixel="DAILY RACE" data-scale="5"></canvas>
      <p class="sub" role="status">${changed ? 'New day! Check the new race. ' : ''}${dateLabel(plan.date)}</p>
      <ul class="daily-card">
        <li><b>Course</b>${TRACK_BY_ID[plan.track].name}</li>
        <li><b>Tub</b>${TEAM_BY_ID[plan.team].name}</li>
        <li><b>Class</b>${CLASSES[plan.classId].name} · ${plan.laps} laps</li>
        <li><b>Rivals</b>the same seven for everyone today</li>
        <li><b>Local best</b>place first, then time</li>
        <li><b>Today</b>${done ? `best ${ord(done.place)}, ${fmtTime(done.time)}` : 'not raced yet'}</li>
        <li><b>Streak</b>${days(streak)}${best > streak ? ` · longest ${days(best)}` : ''}</li>
      </ul>
      <nav class="menu row">${btn('dailyGo', done ? 'Race again' : 'Race', 'autofocus')}${btn('back', 'Back', 'data-back')}</nav>
    </div>`,
  records: (app, { courses, today, streak }) => {
    const sv = app.save, st = sv.stats, rate = st.races ? Math.round((st.wins / st.races) * 100) : 0;
    const tile = (label, v) => `<div class="rtile"><b>${v}</b><span>${label}</span></div>`;
    const cupCell = (place) => (place ? (place <= 3 ? `<b class="medal m${4 - place}" title="${TROPHY[place - 1]}">${ord(place)}</b>` : ord(place)) : '–');
    const cal = Array.from({ length: 14 }, (_, i) => addDays(today, i - 13));
    // a race time is a record of its own class (C4-05): one line for each class that has a time, slowest class first
    const raceCell = (id) => {
      const order = Object.keys(CLASSES), rank = (cls) => (cls === null ? -1 : order.indexOf(cls));
      const rows = bestEntries(sv, id).filter((e) => e.cls === null || CLASSES[e.cls]).sort((a, b) => rank(a.cls) - rank(b.cls));
      return rows.length ? rows.map((e) => `<span class="bc">${e.cls ? `<small>${CLASSES[e.cls].name}</small> ` : ''}${timeCell(e.rec)}</span>`).join('') : '–';
    };
    const timeCell = (r) => (r ? fmtTime(r.race) + (r.lap ? `<small> lap ${fmtTime(r.lap)}</small>` : '') : '–');
    return `
    <div class="panel records" role="dialog" aria-label="Records">
      <canvas data-pixel="RECORDS" data-scale="5"></canvas>
      <div class="rtiles">${tile('races', st.races)}${tile('wins', st.wins)}${tile('win rate', rate + '%')}${tile('gallons spilled', Math.round(st.gallonsSpilled))}${tile('daily streak', days(streak))}${tile('longest streak', days(st.bestStreak))}</div>
      <h3>Cups</h3>
      <table class="rtable" aria-label="Best cup finish by class"><thead><tr><th>Cup</th>${Object.values(CLASSES).map((c) => `<th>${c.name}</th>`).join('')}</tr></thead><tbody>
      ${CUPS.map((cp) => `<tr><td>${cp.name}</td>${Object.values(CLASSES).map((c) => `<td>${sv.unlocked.classes.includes(c.id) || sv.cups[cp.id + ':' + c.id] ? cupCell(sv.cups[cp.id + ':' + c.id]) : '<i class="lk">locked</i>'}</td>`).join('')}</tr>`).join('')}
      </tbody></table>
      <h3>Courses</h3>
      <table class="rtable" aria-label="Best times by course"><thead><tr><th>Course</th><th>Race best</th><th>Time Trial</th><th>Medal</th></tr></thead><tbody>
      ${courses.map((c) => { const t = (sv.trial || {})[c.id]; return `<tr><td>${c.name}</td><td>${raceCell(c.id)}</td><td>${timeCell(t)}</td><td>${t && t.medal ? medalChip(t.medal) : '–'}</td></tr>`; }).join('')}
      </tbody></table>
      <p class="fineprint">Best lap compares flying laps (better of laps 2–3).</p>
      <h3>Daily Races, last 14 days</h3>
      <ol class="cal" aria-label="Daily Races played in the last 14 days">${cal.map((k) => { const d = sv.daily[k]; return `<li class="${d ? 'done' : ''} ${k === today ? 'today' : ''}" title="${dateLabel(k)}${d ? ': ' + ord(d.place) : ''}"><b>${+k.slice(8)}</b><i>${d ? ord(d.place) : ''}</i></li>`; }).join('')}</ol>
      <nav class="menu row">${btn('back', 'Back', 'autofocus data-back')}</nav>
    </div>`;
  },
  help: (app) => `
<div class="panel help" role="dialog" aria-label="How to play">
<canvas data-pixel="HOW TO PLAY" data-scale="5"></canvas>
<p class="sub long">Beat the field, the clock, or the surviving water total. Slide through turns for steam boosts.</p>
<div class="help-cols">
${driveHelp(app.helpAll, app.save.settings.lefty)}
<section><h3>The start</h3><ul>
<li>Wait through <b>READY</b> and <b>SET</b>, then press and hold <b>Push</b> in the final 0.45 s before <b>SCRUB!</b> for a GREAT START boost.</li>
<li>Push too early, from <b>READY</b>, and it is a false start: you stumble for 0.7 s. With <b>Auto-push</b> on, wait for <b>SCRUB!</b> — thrust starts automatically on go.</li></ul></section>
<section><h3>Keep your water</h3><ul>
<li>Your tub starts full. Hard turns, slides, landings and hits slosh water out. Crowds' water blasters, refill buckets, fountains and creek fords top you up.</li>
<li>More water is heavier: steadier, but slower to get going.</li>
<li>Cross the line with <b>10 gallons or more</b> and all four attendant items for a <b>Clean Finish</b> (+1 bonus point in Grand Prix; in Rules of the Row, falling short is a DQ).</li></ul></section>
<section><h3>Modes</h3><ul>
<li><b>Grand Prix:</b> four-race cup scored by place points (10–1) plus 1 for Clean. Retained tickets break ties.</li>
<li><b>Quick Race &amp; Daily:</b> standard 3-lap Quick keeps class bests (custom setups record timed results only). Daily runs a fixed 2-lap Soak race ranked locally by place, then time.</li>
<li><b>Time Trial:</b> solo Scald, 3 laps, no items. Beat the staff ghost for Gold; best lap compares flying laps (laps 2–3).</li>
<li><b>Rules of the Row &amp; Badge:</b> straight Central Avenue heats with 3 ordered judge stops (0 stops in Battle of the Badge). Under 10 gallons or missing gear at the line disqualifies.</li></ul></section>
${itemsHelp()}
${rivalsHelp()}
<section><h3>Water Fight</h3><ul>
<li>Eight tubs circle the plaza fountain. Item hits spill more water here, and 0.2 gallons or less puts you OUT. No circuit tickets, judge lanes, gear pips or 10-gallon Clean Finish apply.</li>
<li>Drive through a marked wet fountain approach in either direction for a +2.5 gal refill, then leave the zone to rearm. Outer spectators add only a passive 0.08 gal/s trickle.</li>
<li>Fire Hose adds up to 12 gal (capped at tub capacity), and Water Blaster transfers 35% of the water sprayed from a tub ahead.</li>
<li>The last tub with water wins, or the fullest after 150 seconds. Ties favor the earlier grid spot. Resolved finishes earn 8 to 1 placement points.</li></ul></section>
<section><h3>The real rules</h3><ul>
<li>Inspired by Hot Springs' World Championship Running of the Tubs (since 2006): a captain rides and steers, four bath attendants push, each carrying a towel, bath mat, soap or loofah mitt.</li>
<li>Get hit and an attendant drops their item: everyone stops and runs once around the tub, just like rule 7.</li></ul></section>
</div>
<nav class="menu row">${btn('back', 'Back', 'autofocus data-back')}</nav>
    </div>`,
  controls: (app, d) => (window.TR_TEACH && window.TR_TEACH.api ? window.TR_TEACH.controlsHtml(app, d || {}) : ''),
  teams: (app, { sel }) => {
    const unlocked = (t) => t.unlocked || app.save.unlocked.teams.includes(t.id);
    const cur = TEAM_BY_ID[availableTeam(app.save, sel)];
    // C4-12: a cup win opens the first team still locked, in the order of the list (the same one the trophy uses)
    const next = TEAMS.filter((x) => !x.unlocked).find((x) => !app.save.unlocked.teams.includes(x.id));
    const isTrial = app.flow?.mode === 'timetrial';
    const cid = isTrial ? 'scald' : CLASSES[app.flow?.classId] ? app.flow.classId : CLASSES[app.save.lastClass] ? app.save.lastClass : 'soak';
    const bars = teamCardBars(cur.id, cid), d = DIVISIONS[cur.div];
    const basis = isTrial ? 'Full-tub stats · Scald (Time Trial)' : 'Full-tub stats · within speed class';
    const basisAria = isTrial ? 'Full-tub comparison (Scald, Time Trial): Push and Handling include full water weight.'
      : 'Full-tub comparison (within speed class): Push and Handling include full water weight.';
    // S2-14: each bar says its value as text for a screen reader and a hover, and a caption says what a full Water bar means
    const bar = (label, pct) => `<div class="stat" role="img" aria-label="${label}: ${pct} out of 100" title="${label}: ${pct} out of 100"><span>${label}</span><i><b style="width:${pct}%"></b></i></div>`;
    return `
    <div class="panel teams" role="dialog" aria-label="Choose your team">
      <canvas data-pixel="CHOOSE YOUR TEAM" data-scale="4"></canvas>
      <div class="team-grid">${TEAMS.map((t) => `<button type="button" class="tcard ${t.id === cur.id ? 'sel' : ''}" data-act="${unlocked(t) ? 'team' : 'locked'}" data-id="${t.id}" ${unlocked(t) ? '' : `data-why="${t.sig ? t.name + ': ' + t.sig + ' ' : ''}Win a Grand Prix cup to unlock ${t === next ? 'this team: it is next' : 'the next team'}." aria-disabled="true"`} aria-pressed="${t.id === cur.id}">
        <span class="tsw" style="background:${t.colors.tub};border-color:${t.colors.flag}"></span><b>${t.name.replace(/-/g, '‑')}</b><small>${DIVISIONS[t.div].name}${unlocked(t) ? '' : '<i class="lk">locked</i>'}</small></button>`).join('')}</div>
      <div class="team-info" role="region" aria-label="Selected team details" tabindex="0" data-read-region="teams">
        <h3>${cur.name}</h3>
        <p><b>Captain:</b> ${cur.captain} · <b>Inspired by:</b> ${cur.archetype} (fictional team)</p>
        <p><b>${d.name} division</b>: ${d.tub}. ${d.blurb}</p>
        ${cur.sig ? `<p class="sig"><b>Signature:</b> ${cur.sig}</p>` : ''}
        <div class="stat-basis">${basis}</div>
        <div class="stats" role="group" aria-label="${basisAria}">${bar('Top speed', bars.top)}${bar('Push', bars.push)}${bar('Handling', bars.handling)}${bar('Water', bars.water)}</div>
        <p class="stat-note">Water: a bigger tub holds more, but is heavier and slower to get going.</p>
      </div>
      <nav class="menu row">${btn('teamOk', 'Choose ' + cur.name.replace(/^The /, ''), 'autofocus')}${btn('back', 'Back', 'data-back')}</nav>
    </div>`;
  },
  classes: (app) => {
    const ok = (id) => app.save.unlocked.classes.includes(id);
    const modeNames = { gp: 'Grand Prix', quick: 'Quick Race', row: 'Rules of the Row', battle: 'Water Fight' };
    const mode = app.flow?.mode && modeNames[app.flow.mode];
    const team = app.flow?.team && TEAM_BY_ID[app.flow.team]?.name;
    const lead = mode && team ? `${mode} · ${team} · Choose Water Temperature (difficulty)` : 'Speed class: game difficulty, named for bath temperatures';
    return `
    <div class="panel classes" role="dialog" aria-label="Choose a speed class">
      <canvas data-pixel="WATER TEMPERATURE" data-scale="4"></canvas>
      <p class="sub">${lead}</p>
      <nav class="menu">${Object.values(CLASSES).map((c, i) => `<button type="button" class="mbtn" data-act="${ok(c.id) ? 'cls' : 'locked'}" data-id="${c.id}" ${i === 1 ? 'autofocus' : ''} ${ok(c.id) ? '' : `data-why="${c.unlock || 'Win a cup'} to unlock ${c.name}." aria-disabled="true"`}>${c.name}${ok(c.id) ? '' : ` (${c.unlock || 'Win a cup'})`}<small class="cls-how">${c.how} Rivals at ${Math.round(c.ai * 100)}% pace.</small></button>`).join('')}${btn('back', 'Back', 'data-back')}</nav>
    </div>`;
  },
  cups: (app, d) => {
    const sel = activeSel(app, d), tm = TEAM_BY_ID[sel.team];
    return `
    <div class="panel cups" role="dialog" aria-label="Choose a cup">
      <canvas data-pixel="CHOOSE A CUP" data-scale="4"></canvas>
      <p class="sub">${tm.name} · ${CLASSES[sel.cid].name} · 4-race cup</p>
      ${mirrorRow(app, sel.mirror)}
      <div class="card-row">${CUPS.map((c, i) => { const n = c.tracks.filter((id) => d.built.includes(id)).length, open = app.save.unlocked.cups.includes(c.id); return `<button type="button" class="ccard" data-act="${n && open ? 'cup' : 'locked'}" data-id="${c.id}" ${i === 0 ? 'autofocus' : ''} ${open ? (n ? '' : 'data-why="Its courses are coming soon."') : `data-why="${c.unlock || 'Win a cup'} to unlock the ${c.name}." aria-disabled="true"`}><b>${c.name}</b><small>${c.blurb}</small><em>${!open ? `Locked: ${c.unlock || 'win a cup'}` : n ? `${n} of 4 courses ready` : 'courses coming soon'}</em></button>`; }).join('')}</div>
      ${cupPoints()}
      <nav class="menu row">${btn('back', 'Back', 'data-back')}</nav>
    </div>`;
  },
  // C4-04: a cup that can be continued is not replaced without asking; Keep is where the focus starts
  replaceCup: (app, { id, keptName, done, of, newName }) => `
    <div class="panel replace" role="alertdialog" aria-label="Start a new cup?" aria-describedby="rc-msg">
      <canvas data-pixel="NEW CUP?" data-scale="5"></canvas>
      <p class="sub long" id="rc-msg">Your ${keptName} is waiting after race ${done} of ${of}. Starting ${keptName === newName ? 'it again' : 'the ' + newName} replaces it.</p>
      <nav class="menu row">${btn('back', 'Keep my cup', 'autofocus data-back')}${btn('cupNew', 'Start new cup', `data-id="${id}"`)}</nav>
    </div>`,
  courses: (app, d) => {
    const { list, trial } = d, sel = activeSel(app, d, trial), cid = sel.cid, tm = TEAM_BY_ID[sel.team];
    const isCustom = sel.laps !== 3 || !sel.items || sel.rivals !== 7;
    return `
    <div class="panel courses" role="dialog" aria-label="Choose a course">
      <canvas data-pixel="CHOOSE A COURSE" data-scale="4"></canvas>
      ${trial
        ? `<p class="sub trial-note">Time Trial runs at ${CLASSES.scald.name} speed with no items.</p><p class="sub mode-note">${tm.name} · 3 laps · Best lap compares flying laps (laps 2–3).</p>`
        : `<p class="sub mode-note">${tm.name} · ${CLASSES[cid].name} · ${isCustom ? 'Custom setup (no local standard record)' : `Standard race (counts for ${CLASSES[cid].name} records)`}</p>`}
      ${mirrorRow(app, sel.mirror)}
      ${trial ? '' : raceOptsRow(app, sel)}
      <div class="card-row">${list.map((t, i) => { const best = bestFor(app.save, t.id, cid), tt = (app.save.trial || {})[t.id], mt = medalTimes(t.id); return `<button type="button" class="ccard postcard" data-act="course" data-id="${t.id}" ${i === 0 ? 'autofocus' : ''}><span class="pc-pic" aria-hidden="true" style="--a:${(SKY[t.id] || SKY['hill-wheatley'])[0]};--b:${(SKY[t.id] || SKY['hill-wheatley'])[1]}">${coursePostcardSvg(t.id)}</span><b>${t.name}</b><small>${t.blurb || ''}</small><i class="fact">${factFor(t.id).t}</i><em>${Math.round(t.length || 0)} m lap${(window.TR_INFO || {})[t.id] && window.TR_INFO[t.id].real ? ` · real streets ${(window.TR_INFO[t.id].real / 1000).toFixed(1)} km, compressed` : ''}${trial ? '' : best ? ` · best ${fmtTime(best.race)}${best.lap ? ` · lap ${fmtTime(best.lap)}` : ''}${CLASSES[best.cls] ? ` (${CLASSES[best.cls].name})` : ''}` : ` · no ${CLASSES[cid].name} time yet`}</em>${trial ? `<span class="tt">${tt ? `${medalChip(tt.medal)} <span>Best ${fmtTime(tt.race)}${tt.lap ? ` · lap ${fmtTime(tt.lap)}` : ''}</span>` : '<span>No time set yet</span>'}${mt ? `<span class="tgt">Gold ${fmtTime(mt.gold)} · Silver ${fmtTime(mt.silver)} · Bronze ${fmtTime(mt.bronze)}</span>` : ''}</span>` : ''}</button>`; }).join('')}</div>
      <nav class="menu row">${btn('back', 'Back', 'data-back')}</nav>
    </div>`;
  },
  standings: (app, { rows, round, rounds, cupName, final, unsaved }) => `
    <div class="panel results standings" role="dialog" aria-label="Cup standings" aria-describedby="finish-summary">
      <canvas data-pixel="${final ? 'FINAL STANDINGS' : 'STANDINGS'}" data-scale="5"></canvas>
      ${cupCard(rows, final, round)}
      <p class="sub">${cupName} · after race ${round} of ${rounds}</p>
      ${unsaved ? '<p class="sub" role="status">This leg is only in this tab. The saved cup may have changed.</p>' : ''}
      <table class="rtable"><thead><tr><th>#</th><th>Team</th><th>Pts</th><th title="Points behind the leader">Gap</th><th>Clean</th></tr></thead><tbody>
      ${rows.map((r, i) => `<tr class="${r.human ? 'me' : ''}"><td>${i + 1}</td><td><span class="sw" style="background:${TEAM_BY_ID[r.team].colors.tub}"></span>${TEAM_BY_ID[r.team].name}${r.human ? ' (you)' : ''}<small> · ${tkt(r.bribes)}</small></td><td>${r.points}</td><td>${i ? rows[0].points === r.points ? 'Tie' : '−' + (rows[0].points - r.points) : '–'}</td><td>${r.clean}</td></tr>`).join('')}
      </tbody></table>
      ${cupStanding(rows, round, rounds)}
      <p class="cup-rules"><b class="clean">CLEAN</b> = ${CLEAN_RULE}: one more point. Tickets break a tie.</p>
      <nav class="menu row">${final ? btn('trophy', 'Trophy ceremony', 'autofocus') : btn('nextRace', 'Next race', 'autofocus')}${btn('quitCup', 'Quit cup')}</nav>
    </div>`,
  trophy: (app, { place, cupName, unlockedTeam, unlockedClass, unlockedCup, unlockedMirror, retry, changed }) => `
    <div class="panel trophy" role="dialog" aria-label="Trophy">
      <canvas data-pixel="${place <= 3 ? TROPHY[place - 1].toUpperCase() : 'GOOD EFFORT'}" data-scale="5" data-fill="${place === 1 ? '#FFF6C8,#F2C230' : place === 2 ? '#F4F6FA,#A9B4C2' : '#FFE1C4,#C8783C'}"></canvas>
      <p class="sub">${cupName}: you finished ${place}${['st', 'nd', 'rd'][place - 1] || 'th'} overall.</p>
      ${unlockedTeam ? `<p class="unlock">New team unlocked: <b>${TEAM_BY_ID[unlockedTeam].name}</b></p>` : ''}
      ${unlockedClass && CLASSES[unlockedClass] ? `<p class="unlock">New speed class unlocked: <b>${CLASSES[unlockedClass].name}</b></p>` : ''}
      ${unlockedCup && CUP_BY_ID[unlockedCup] ? `<p class="unlock">New cup unlocked: <b>${CUP_BY_ID[unlockedCup].name}</b></p>` : ''}
      ${unlockedMirror ? '<p class="unlock">Mirror unlocked: <b>race any course left for right</b></p>' : ''}
      ${changed ? '<p class="sub" role="status">The saved cup changed in another tab. Your saved progress is intact.</p>' : ''}
      <nav class="menu row">${retry ? btn('trophy', 'Retry save') : ''}${btn('quit', 'Back to title', 'autofocus data-back')}</nav>
    </div>`,
  rowIntro: (app, { team, classId, bracket, choosing }) => {
    const cid = CLASSES[classId] ? classId : CLASSES[bracket?.classId] ? bracket.classId : CLASSES[app.flow?.classId] ? app.flow.classId : 'soak';
    const clsName = CLASSES[cid].name;
    const badgeTeam = BADGE_TEAMS.includes(team) ? team : 'engine-six';
    const taskLine = (bracket.tasks || []).map((id) => TASKS[id]?.name || id).join(' → ');
    return `
    <div class="panel rowintro" role="dialog" aria-label="Rules of the Row">
      <canvas data-pixel="RULES OF THE ROW" data-scale="4"></canvas>
      <p class="sub">${clsName} speed · ${TEAM_BY_ID[team].name} (3 judge stops) · head-to-head heats down Central Avenue</p>
      <div class="help-cols">
        <section><h3>The rules (from the real event)</h3><ul>
          <li>Captain rides and steers; four bath attendants push, each holding a towel, bath mat, soap or loofah mitt.</li>
          <li>Stop at every <b>blue feather flag</b> and do the judges' task. Take too long and you drop an item and circle the tub.</li>
          <li>Cross the line with <b>10 gallons or more</b> and all four items, or you are <b>disqualified</b>.</li>
          <li>In semifinals, the judges may give one team a brief head start on a whim (never in the final).</li></ul></section>
        <section><h3>${DIVISIONS[TEAM_BY_ID[team].div].name} division bracket (${clsName})</h3><ul class="bracket">
          ${bracket.semis.map((p, i) => `<li><b>Semifinal ${i + 1}:</b> ${p.map((t) => TEAM_BY_ID[t].name + (t === team ? ' (you)' : '')).join(' vs ')}</li>`).join('')}
          <li><b>Final:</b> the two heat winners</li>
          ${taskLine ? `<li><b>Stops:</b> ${taskLine}</li>` : ''}
          <li><b>Battle of the Badge:</b> exhibition with ${TEAM_BY_ID[badgeTeam].name} (${clsName}, no judge stops; keeps your ${TEAM_BY_ID[team].name} bracket)</li></ul>
          <p class="fineprint">Inspired by the World Championship Running of the Tubs (since 2006). Game rules; fictional teams.</p></section>
      </div>
      <nav class="menu row">${btn('rowStart', 'Start my heat', 'autofocus')}${btn('badge', 'Battle of the Badge')}${btn(choosing ? 'back' : 'quit', 'Back', 'data-back')}</nav>
    </div>`;
  },
  rowResult: (app, { results, title, msg, next, stops }) => `
    <div class="panel results" role="dialog" aria-label="Heat result" aria-describedby="finish-summary">
      <canvas data-pixel="${title}" data-scale="5"></canvas>
      ${heatCard(results, next, stops)}
      <p class="sub long">${msg}</p>
      ${results.filter(r => r.human && r.dq && r.lost?.length).map(r => `<p class="sub">Missing at the line · ${r.lost.map(id => ITEM_WORDS[id]).join(', ')}</p>`).join('')}
      <table class="rtable"><thead><tr><th>#</th><th>Team</th><th>Time</th><th>Water</th><th>Items</th><th></th></tr></thead><tbody>
      ${results.map((r) => `<tr class="${r.human ? 'me' : ''}"><td>${r.dq ? '–' : r.place}</td><td><span class="sw" style="background:${TEAM_BY_ID[r.team].colors.tub}"></span>${TEAM_BY_ID[r.team].name}${r.human ? ' (you)' : ''}</td><td>${finishTime(r.time)}</td><td>${waterResult(r)}</td><td>${r.items}/4</td><td>${r.dq ? `<b class="dq">DQ: ${r.dq}</b>` : ''}</td></tr>`).join('')}
      </tbody></table>
      ${results.some(r => r.human && r.dq) ? `<div class="menu">${btn('rowRetry', 'Retry this heat')}</div>` : ''}
      <nav class="menu row">${btn(next.act, next.label, 'autofocus')}${btn('quit', 'Title', next.act === 'rowFinal' ? '' : 'data-back')}</nav>
    </div>`,
  awards: (app, { a, champion, division }) => `
    <div class="panel trophy awards" role="dialog" aria-label="Awards ceremony">
      <canvas data-pixel="AWARDS CEREMONY" data-scale="4"></canvas>
      <p class="sub">${DIVISIONS[division].name} Division Cup: <b>${champion ? TEAM_BY_ID[champion].name : 'no finisher'}</b></p>
      <ul class="award-list">
        <li><b>Best Overall Tub</b>${awardWinner(a.bestOverall)}</li>
        <li><b>Most Spirit</b>${awardWinner(a.mostSpirit)}</li>
        <li><b>Most Original</b>${awardWinner(a.mostOriginal)}</li>
        <li><b>Fan Favorite</b>${awardWinner(a.fanAward)}</li>
      </ul>
      <p class="fineprint">Most Original goes to the crew with the most successful timed tasks. Ties go to the higher average water level. Fan Favorite goes to the crew that refilled the most water unless you vote.</p>
      ${a.candidates?.length ? `<div class="menu" role="group" aria-label="Vote for Fan Favorite">${a.candidates.map(id => btn('fanVote', 'Vote for ' + TEAM_BY_ID[id].name, `data-id="${id}" aria-pressed="${id === a.fanAward}"`)).join('')}</div>` : ''}
      <nav class="menu row">${btn('quit', 'Back to title', 'autofocus data-back')}</nav>
    </div>`,
  credits: () => `
    <div class="panel help" role="dialog" aria-label="Credits">
      <canvas data-pixel="CREDITS" data-scale="5"></canvas>
      <div class="help-cols">
        <section><h3>The real race</h3><ul>
          <li>Inspired by the World Championship Running of the Tubs, held each June on Central Avenue. Fictional teams; not affiliated with the event or any business shown.</li>
          <li>The real race has run in Hot Springs, Arkansas, since 2006 and is organized by Visit Hot Springs. It is named for downtown businessman Stueart Pennington.</li>
          <li>This is an independent fan-made game. It is not affiliated with or endorsed by the event, Visit Hot Springs, the National Park Service or any business shown. Every team in the game is fictional.</li></ul></section>
        <section><h3>Maps and facts</h3><ul>
          <li>Streets and buildings: © OpenStreetMap contributors (ODbL 1.0). Elevation: USGS 3D Elevation Program (public domain).</li>
          <li>Facts: the event's 2026 official rules and website, NPS Hot Springs National Park pages, and the Hot Springs Games research corpus (sources listed in the game's research/town-content.md).</li>
          <li>Courses are compressed real streets; game-only links (racing on the Grand Promenade and the like) are game courses, not real roads.</li></ul></section>
        <section><h3>Made with</h3><ul>
          <li>Art: painted with AI image tools for this game.</li>
          <li>three.js (MIT). Textures painted for this game with Codex; landmark models built with scripted Blender; music and sound synthesized live with WebAudio.</li>
          <li>Menu, race and results text: Jost SemiBold, SIL Open Font License.</li>
          <li>Part of the open-source (MIT) Hot Springs Games collection.</li></ul></section>
      </div>
      <nav class="menu row">${btn('back', 'Back', 'autofocus data-back')}</nav>
    </div>`,
  settings: (app) => {
    const s = app.save.settings;
    const opt = (k, val, label, cur) => {
      const id = `s-${k}-${String(val).replace(/\W/g, '')}`;
      return `<button type="button" class="chip ${cur === val ? 'sel' : ''}" id="${id}" aria-labelledby="s-${k} ${id}" data-act="set" data-k="${k}" data-v="${val}" aria-pressed="${cur === val}">${label}</button>`;
    };
    const row = (k, label, body, cls = 'two') => `<div class="set-row${cls ? ' ' + cls : ''}" role="group" aria-label="${label}"><span id="s-${k}">${label}</span>${body}</div>`;
    return `
    <div class="panel settings" role="dialog" aria-label="Settings">
      <canvas data-pixel="SETTINGS" data-scale="5"></canvas>
      ${row('res', 'Picture', opt('res', 'native', 'Sharp', s.res) + opt('res', 'crisp', '480p', s.res) + opt('res', 'authentic', 'Retro 240p', s.res), '')}
      ${row('quality', 'Detail', opt('quality', 'auto', 'Auto', s.quality) + opt('quality', 'low', 'Low', s.quality) + opt('quality', 'medium', 'Medium', s.quality) + opt('quality', 'high', 'High', s.quality), '')}
      ${row('autoPush', 'Auto-push', opt('autoPush', 'true', 'On', String(s.autoPush)) + opt('autoPush', 'false', 'Off', String(s.autoPush)))}
      ${row('lefty', 'Touch layout', opt('lefty', 'false', 'Standard', String(s.lefty)) + opt('lefty', 'true', 'Mirrored', String(s.lefty)), 'two touch-only')}
      ${row('steerAssist', 'Steer assist', opt('steerAssist', 'true', 'On', String(s.steerAssist)) + opt('steerAssist', 'false', 'Off', String(s.steerAssist)))}
      ${row('hudScale', 'HUD size', [['0.85', 'Small'], ['1', 'Medium'], ['1.15', 'Large']].map(([v, l]) => opt('hudScale', v, l, String(s.hudScale))).join(''))}
      ${row('sound', 'Sound', opt('sound', 'true', 'On', String(s.sound)) + opt('sound', 'false', 'Off', String(s.sound)))}
      ${row('volume', 'Volume', [['0.3', 'Quiet'], ['0.6', 'Normal'], ['1', 'Loud']].map(([v, l]) => opt('volume', v, l, s.volume < 0.45 ? '0.3' : s.volume < 0.8 ? '0.6' : '1')).join(''))}
      ${row('music', 'Music', opt('music', 'true', 'On', String(s.music)) + opt('music', 'false', 'Off', String(s.music)))}
      ${row('musicVol', 'Music level', [['0.4', 'Low'], ['0.7', 'Medium'], ['1', 'Normal']].map(([v, l]) => opt('musicVol', v, l, s.musicVol < 0.55 ? '0.4' : s.musicVol < 0.85 ? '0.7' : '1')).join(''))}
      ${row('ambience', 'Ambience', opt('ambience', 'true', 'On', String(s.ambience)) + opt('ambience', 'false', 'Off', String(s.ambience)))}
      ${s.sound === false && (s.music !== false || s.ambience !== false) ? '<p class="set-note" role="status">Sound is Off, so Music and Ambience are silent too.</p>' : ''}
      ${row('vibration', 'Vibration', opt('vibration', 'true', 'On', String(s.vibration)) + opt('vibration', 'false', 'Off', String(s.vibration)))}
      ${row('reducedMotion', 'Motion', opt('reducedMotion', 'false', 'Full', String(app.reducedMotion)) + opt('reducedMotion', 'true', 'Reduced', String(app.reducedMotion)))}
      <p role="status" id="motion-note"></p>
      ${row('seenIntro', 'Race tips', opt('seenIntro', 'false', 'Show', String(s.seenIntro)) + opt('seenIntro', 'true', 'Hide', String(s.seenIntro)))}
      ${row('controls', 'Controls', '<button type="button" class="chip" id="s-controls-go" aria-labelledby="s-controls s-controls-go" data-act="controls">Change keys</button>')}
      <nav class="menu row">${btn('back', 'Done', 'data-back')}</nav>
    </div>`;
  },
};
