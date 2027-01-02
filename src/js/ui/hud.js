// Race HUD (DOM at full resolution over the low-res 3D canvas): position badge, lap and time, the water gauge
// with the 10-gallon line (real rule 9), the four attendant items (rule 8), the item bubble, bath tickets,
// a street-shaped minimap, the countdown and short call-outs. Everything redraws only when its value changes.
import { pixelText } from './pixelfont.js';
import { MIN_FINISH_GAL } from '../sim/water.js';
import { TEAM_BY_ID } from '../data/teams.js';
import { I, getBindings, keyName } from './input.js';
import { TASKS, TASK_LIMIT, TOSS_LO, TOSS_HI, TOSS_MISS } from '../sim/rules-real.js';
import { ITEMS, incoming, projectThreat } from '../sim/items.js';

const ORD = ['', '1ST', '2ND', '3RD', '4TH', '5TH', '6TH', '7TH', '8TH'];
const PLACE_FILL = [null, ['#FFF6C8', '#F2C230'], ['#F4F6FA', '#A9B4C2'], ['#FFE1C4', '#C8783C']];
const ITEM_ICONS = { towel: '#F4F1EA', mat: '#3FA8C0', soap: '#F7B6CE', loofah: '#D9B77A' };
const ITEM_NAMES = { towel: 'Towel', mat: 'Bath mat', soap: 'Soap', loofah: 'Loofah mitt' };
// whole words that fit a 46 px pip
const ITEM_LABELS = { towel: 'Towel', mat: 'Mat', soap: 'Soap', loofah: 'Loofah' };

// S1-15: the water gauge leans with the slosh (tilt in radians, at most TILT_MAX either way) and says SPILLING while the
// spill glow is above SPILL_SHOW; a call-out names the cause when it passes SPILL_CALL, at most SPILL_CALLS a race and
// SPILL_GAP seconds apart, and never over another call-out.
const TILT_MAX = 0.25, TILT_SLOPE = 1, SPILL_SHOW = 0.2, SPILL_CALL = 0.5, SPILL_CALLS = 2, SPILL_GAP = 10;

// What was spilling the water: a slide, a landing, or the turns and bumps of plain driving.
export function spillHint(k) {
  if (k.drift) return 'Slides spill water. Ease off to keep it.';
  if (k.air) return 'Big jumps spill water. Land softly.';
  return 'Hard turns and bumps spill water.';
}

const { max, min, abs, hypot, sin, cos, atan2, floor, round, ceil } = Math;
export function fmtTime(t) {
  if (!Number.isFinite(t)) return '-:--.--';
  const c = round(max(0, t) * 100), s = floor(c / 100), p = (n) => (n < 10 ? '0' : '') + n;
  return `${floor(s / 60)}:${p(s % 60)}.${p(c % 100)}`;
}

export const threatText = (e) => ({ left: 'Incoming from left', right: 'Incoming from right', ahead: 'Incoming ahead', behind: 'Incoming behind' }[e] || 'Incoming');

export function pauseSnapshot(race, opts, warnEdge = '') {
  const me = race && race.player >= 0 ? race.karts[race.player] : null;
  if (!me) return '';
  const arena = !!race.battle, parts = [];
  const t = arena ? max(0, race.battle.secs - max(0, race.time)) : race.phase === 'countdown' ? 0 : me.finished ? me.finishT : race.time;
  const lap = max(1, min(race.laps, me.lap || 1));
  if (race.mode === 'timetrial') parts.push(`Time Trial · Lap ${lap}/${race.laps}`);
  else if (arena) parts.push(`${me.out ? 'OUT' : ORD[me.place] || `#${me.place}`} · ${race.karts.filter((k) => !k.out).length} left`);
  else parts.push(`${ORD[me.place] || `#${me.place}`} · ${race.row ? race.row.label : `Lap ${lap}/${race.laps}`}`);
  parts.push(`${arena ? 'Time left' : 'Clock'} ${fmtTime(t)}`);
  const gal = me.water.gal;
  const galTxt = arena && (me.out || gal <= 0.2) ? 'OUT'
    : (gal > 0 && gal < 1 ? gal.toFixed(1) : round(gal)) + ' gal' + ((!arena && gal < MIN_FINISH_GAL) || (arena && gal <= 1.5) ? ' (LOW)' : '');
  parts.push(`Water ${galTxt}`);
  if (!arena) {
    const lost = ['towel', 'mat', 'soap', 'loofah'].filter((k) => !me.items[k]);
    parts.push(me.state === 'circle' && me.dropped ? `Retrieving ${ITEM_NAMES[me.dropped] || me.dropped}` : lost.length ? `Missing ${lost.map((k) => ITEM_NAMES[k]).join(', ')}` : 'Gear 4/4');
  }
  if (!race.noItems && !me.out) parts.push(`Item ${me.held && ITEMS[me.held] ? ITEMS[me.held].name : 'None'}${me.shield > 0 ? ` · Guard ×${me.shield}` : ''}`);
  if (me.task && TASKS[me.task.id]) {
    const def = TASKS[me.task.id], lim = TASK_LIMIT[def.kind] ?? def.secs;
    parts.push(`Task ${def.name} (${max(0, lim - me.task.t).toFixed(1)}s left)`);
  }
  if (warnEdge) parts.push(threatText(warnEdge));
  return parts.join(' · ');
}

const HUD_FONT = '"Jost", "Trebuchet MS", sans-serif';
export class Hud {
  constructor(root) {
    this.root = root;
    root.innerHTML = `<div class="hud-tl"><canvas class="hud-lap" aria-hidden="true"></canvas><div class="hud-time" role="timer" aria-live="off"><canvas class="hud-timec" aria-hidden="true"></canvas></div></div>`
      + `<div class="hud-tr empty"><small class="hud-par" aria-hidden="true" hidden>GOLD</small><canvas class="hud-place" aria-hidden="true"></canvas></div>`
      + `<div class="hud-item" aria-hidden="true"><div class="bubble"><canvas class="item-icon" width="48" height="48"></canvas></div><div class="tickets"><span class="tk-ico"></span><b class="tk-n">0</b><small class="tk-l">tickets</small></div><small class="item-name" aria-hidden="true"></small></div>`
      + `<div class="hud-bl"><div class="hud-volume"><canvas class="hud-water" width="150" height="96" role="img"></canvas><b aria-hidden="true"></b></div><div class="hud-pips" aria-hidden="true"></div></div>`
      + `<div class="hud-effects" aria-hidden="true" hidden></div><div class="sr-only" id="item-status"></div><div class="sr-only" id="water-status"></div><canvas class="hud-map" width="150" height="150" aria-hidden="true"></canvas>`
      + `<div class="hud-center"><canvas class="hud-count" aria-hidden="true"></canvas><div class="hud-call" aria-hidden="true"></div><p class="hud-fact" aria-hidden="true"></p><p class="hud-start" aria-hidden="true"></p><p class="hud-lm" aria-hidden="true"></p><button type="button" class="hud-skip" hidden></button></div>`
      + `<div class="hud-warn" aria-hidden="true" hidden><b>INCOMING</b><span><i></i><i></i><i></i></span></div>`
      + `<div class="hud-task"><b class="t-name"></b><span class="t-how"></span><span class="t-time" aria-hidden="true"></span><span class="sr-only t-sr"></span><canvas class="t-meter" width="220" height="26" aria-hidden="true"></canvas></div>`
      + `<div class="sr-only" role="status" aria-live="polite" aria-atomic="true" id="hud-sr"></div>`;
    const q = (s) => root.querySelector(s);
    this.el = { itemStatus: q('#item-status'), effects: q('.hud-effects'), waterStatus: q('#water-status'), use: document.getElementById('t-item'), warn: q('.hud-warn'), lap: q('.hud-lap'), time: q('.hud-time'), timeC: q('.hud-timec'), place: q('.hud-place'), water: q('.hud-water'), amount: q('.hud-volume b'), pips: q('.hud-pips'), map: q('.hud-map'), count: q('.hud-count'), call: q('.hud-call'), fact: q('.hud-fact'), start: q('.hud-start'), lm: q('.hud-lm'), skipB: q('.hud-skip'), iname: q('.item-name'), icon: q('.item-icon'), tk: q('.tk-n'), tkL: q('.tk-l'), parL: q('.hud-par'), sr: q('#hud-sr'), item: q('.hud-item'), task: q('.hud-task'), tname: q('.t-name'), thow: q('.t-how'), timeLeft: q('.t-time'), tsr: q('.t-sr'), tmeter: q('.t-meter') };
    this.el.pips.innerHTML = Object.keys(ITEM_ICONS).map((k) => `<span class="pip pip-${k}" title="${ITEM_NAMES[k]}"><i></i><em>${ITEM_LABELS[k]}</em></span>`).join('');
    this.last = {}; this.lastSr = ''; this.callT = 0; this.fact = ''; this.onFactShown = null; this.mapCache = null; this.wrongWay = false;
    this.fontRepaints = 0; this._fontDone = false; this._wArgs = null; this._iArgs = null;
    if (typeof document !== 'undefined' && document.fonts?.ready) document.fonts.ready.then(() => this.invalidateFonts());
  }
  invalidateFonts() {
    if (this._fontDone) return;
    this._fontDone = true; this.fontRepaints++;
    this.last.water = undefined; this.last.item = undefined;
    if (this._wArgs) this.drawWater(...this._wArgs);
    if (this._iArgs) this.drawItem(...this._iArgs);
  }
  // a mirrored race flips the minimap with the picture (the course map is drawn again from the track)
  setMirror(on) {
    if (!!on === !!this.mirror) return;
    this.mirror = !!on;
    this.last.map = '';
    if (this.track) this.setTrack(this.track);
  }
  setTrack(track) {
    this.track = track;
    this.last.map = '';
    // minimap: project the centreline (or both legal edges in the arena) into the canvas, north up
    const a = track.a, n = track.n, isArena = !!(track.json?.arena || track.json?.env?.noStartLine);
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = 0; i < n; i++) {
      if (isArena) {
        const s = i * track.step, fr = track.at(s);
        for (const d of [-fr.limL, fr.limR]) {
          const p = track.point(s, d);
          x0 = min(x0, p.x); x1 = max(x1, p.x); z0 = min(z0, p.z); z1 = max(z1, p.z);
        }
      } else { x0 = min(x0, a.x[i]); x1 = max(x1, a.x[i]); z0 = min(z0, a.z[i]); z1 = max(z1, a.z[i]); }
    }
    const W = 150, pad = 12, k = min((W - pad * 2) / (x1 - x0 || 1), (W - pad * 2) / (z1 - z0 || 1));
    const ox = (W - (x1 - x0) * k) / 2, oz = (W - (z1 - z0) * k) / 2;
    this.mapT = (x, z) => [this.mirror ? W - (ox + (x - x0) * k) : ox + (x - x0) * k, oz + (z - z0) * k];
    this.mapMeta = { arena: isArena, W, pad, k, ox, oz, x0, x1, z0, z1 };
    const c = document.createElement('canvas'); c.width = c.height = W;
    const g = c.getContext('2d'); g.lineJoin = g.lineCap = 'round';
    const path = () => { g.beginPath(); for (let i = 0; i <= n; i++) { const [px, pz] = this.mapT(a.x[i % n], a.z[i % n]); i ? g.lineTo(px, pz) : g.moveTo(px, pz); } };
    if (isArena) {
      const outer = [], inner = [];
      for (let i = 0; i < n; i++) {
        const s = i * track.step, fr = track.at(s), po = track.point(s, fr.limR), pi = track.point(s, -fr.limL);
        outer.push(this.mapT(po.x, po.z)); inner.push(this.mapT(pi.x, pi.z));
      }
      const trc = (pts, rev) => { for (let i = 0; i <= pts.length; i++) { const [px, pz] = pts[rev ? (pts.length - (i % pts.length)) % pts.length : i % pts.length]; i ? g.lineTo(px, pz) : g.moveTo(px, pz); } g.closePath(); };
      g.beginPath(); trc(outer); trc(inner, 1); g.fillStyle = '#E8E4DA'; g.fill('evenodd');
      g.strokeStyle = '#102339'; g.lineWidth = 3; g.beginPath(); trc(outer); g.stroke();
      g.lineWidth = 2.5; g.beginPath(); trc(inner); g.stroke();
      g.save(); path(); g.setLineDash([3, 3]); g.strokeStyle = 'rgba(42,26,16,0.35)'; g.lineWidth = 1.5; g.stroke(); g.restore();
      const jug = (track.json.props || []).find((p) => p.type === 'jug'), [cx, cz] = jug ? this.mapT(jug.x, jug.z) : [W / 2, W / 2], jr = max(7, 4.4 * (jug?.sc || 1.3) * k);
      g.fillStyle = '#B9AE9A'; g.strokeStyle = '#102339'; g.lineWidth = 2; g.beginPath(); g.arc(cx, cz, jr, 0, 6.29); g.fill(); g.stroke();
      g.fillStyle = '#3FA8C0'; g.beginPath(); g.arc(cx, cz, jr * 0.68, 0, 6.29); g.fill();
      for (const zn of (track.zones || []).filter((z) => z.type === 'refill' && !z.full && z.d0 != null && z.d1 != null)) {
        const dMid = (zn.d0 + zn.d1) / 2;
        for (const [s0, s1] of track.zoneSpans(zn)) {
          const st = max(4, ceil((s1 - s0) / 2));
          const arc = () => { g.beginPath(); for (let i = 0; i <= st; i++) { const p = track.point(s0 + ((s1 - s0) * i) / st, dMid), [px, pz] = this.mapT(p.x, p.z); i ? g.lineTo(px, pz) : g.moveTo(px, pz); } };
          arc(); g.strokeStyle = '#102339'; g.lineWidth = 7; g.stroke();
          arc(); g.strokeStyle = '#4FE3FF'; g.lineWidth = 3.5; g.stroke();
        }
      }
    } else {
      path(); g.strokeStyle = 'rgba(20,24,40,0.85)'; g.lineWidth = 9; g.stroke();
      path(); g.strokeStyle = '#F4F1EA'; g.lineWidth = 4; g.stroke();
      const [sx, sz] = this.mapT(a.x[0], a.z[0]);
      g.fillStyle = '#C8322A'; g.fillRect(sx - 4, sz - 4, 8, 8);
    }
    this.mapCache = c;
    this.mapExtent = `${isArena ? 'A' : 'C'}:${x0.toFixed(1)},${x1.toFixed(1)},${z0.toFixed(1)},${z1.toFixed(1)}`;
  }
  // Time Trial: the reachable gold-medal target under GOLD, with staff ghost kept distinct in accessible text
  // (the top-right tile shows it in place of the position, which is always 1st when racing alone)
  setPar(secs, staffSecs = null) {
    this.par = secs; this.parStaff = staffSecs;
    this.el.parL.textContent = 'GOLD'; this.el.parL.hidden = secs == null;
    const tile = this.el.parL.parentNode;
    tile.classList.toggle('par', secs != null);
    if (secs != null) {
      const gt = fmtTime(secs), st = staffSecs != null ? fmtTime(staffSecs) : '';
      tile.setAttribute('role', 'img');
      tile.setAttribute('aria-label', st && st !== gt ? `Gold target ${gt}, staff ghost ${st}` : `Gold target ${gt}`);
    } else { tile.removeAttribute?.('role'); tile.removeAttribute?.('aria-label'); }
    this.last.place = this.last.parShow = this.last.parText = undefined;
  }
  clearCall(keepSr = false) {
    this.callT = 0;
    this.el.call.className = 'hud-call';
    this.el.call.textContent = '';
    if (!keepSr) { this.lastSr = ''; this.el.sr.textContent = ''; }
  }
  flash(text, kind = '', secs = 1.4) {
    this.el.call.textContent = text;
    this.el.call.className = 'hud-call show ' + kind;
    this.callT = secs;
    this.say(text);
  }
  // Single deduplicated screen-reader event channel (#hud-sr) with no per-frame chatter.
  say(text) {
    if (!text || text === this.lastSr) return;
    this.lastSr = text;
    this.el.sr.textContent = text;
  }
  skip(text) {
    if (this.el.skipB.hidden === !text && this.el.skipB.textContent === text) return;
    this.el.skipB.hidden = !text; this.el.skipB.textContent = text;
  }
  // S4-03: a quiet caption for a landmark the tub has just passed
  landmark(text, secs = 2.6) {
    this.el.lm.textContent = text;
    this.el.lm.classList.add('show');
    this.lmT = secs;
  }
  update(race, track, me, dt, view = null) {
    const L = this.last, el = this.el;
    let tipEl = this._tipEl;
    if (!tipEl || !tipEl.isConnected) tipEl = this._tipEl = this.root.querySelector('.hud-tip');
    const tipOpen = !!(tipEl && !tipEl.hidden);
    const tipState = globalThis.TR_TEACH?.tipState?.();
    const tipPending = !!(tipState?.on && ((race.phase === 'countdown' && !tipState.done?.includes('launch')) || (race.phase === 'race' && race.time < 0.9 && !tipState.done?.includes('goal'))));
    const tipHide = tipOpen || tipPending;
    // countdown / go
    const ct = me?.out ? '' : race.phase === 'countdown' ? (race.time + 3.2 < 1.1 ? 'READY' : race.time + 3.2 < 2.2 ? 'SET' : '') : race.time < 0.9 ? 'SCRUB!' : '';
    if (ct !== L.ct) {
      L.ct = ct;
      this.root.classList.toggle('starting', !!ct);
      this.root.classList.toggle('scrub', ct === 'SCRUB!');
      if (ct) pixelText(ct, { scale: window.innerWidth < 600 ? 6 : 9, canvas: el.count, fill: ct === 'SCRUB!' ? ['#E9FBFF', '#3FA8C0'] : ['#FFF6C8', '#F2A541'] });
      el.count.style.display = ct ? 'block' : 'none';
      if (ct && !tipOpen) this.say(ct);
    }
    // S1-14, W2-P-N04: a chevron on the displayed screen edge the threat is coming from (damped camera space, Mirror applied once)
    const th = me && race.phase === 'race' && !me.finished && race.items?.live?.length ? incoming(race, me)[0] : null;
    const proj = th ? projectThreat(th, view, this.mirror) : null;
    const edge = proj ? proj.edge : '';
    this.lastWarnPan = proj ? proj.pan : 0;
    this.lastWarnId = th ? th.id : null;
    if (edge !== L.warn) {
      const prev = L.warn;
      L.warn = edge; el.warn.dataset.edge = edge; el.warn.hidden = !edge;
      if (!edge) { L.warnId = null; if (prev && this.lastSr === threatText(prev)) this.lastSr = ''; }
    }
    const urgent = !!(me && ((me.state === 'circle' && !me.out && me.dropped && !me.items[me.dropped]) || me.task || (this.wrongWay && !race.row && !race.battle)));
    if (edge && th.id !== L.warnId && !urgent) {
      L.warnId = th.id;
      this.say(threatText(edge));
    }
    if (!!this.still !== L.still) { L.still = !!this.still; el.warn.classList.toggle('still', L.still); }
    // S2-25 / W6-S2-07: a local fact under READY and SET, unless a first-run tip or urgent race cue is showing
    const factOn = !me?.out && !edge && !urgent && !!this.fact && (race.phase === 'countdown' || race.time < (race.battle ? 6 : 0.9)) && !tipHide;
    if (factOn !== L.factOn || (factOn && el.fact.textContent !== this.fact)) { L.factOn = factOn; el.fact.textContent = this.fact; el.fact.classList.toggle('show', factOn); }
    // S2-04: how to get a GREAT START, from SET until SCRUB!
    const startOn = !!this.startHint && race.phase === 'countdown' && race.time >= -2.1 && !tipHide;
    if (startOn !== L.startOn || (startOn && el.start.textContent !== this.startHint)) { L.startOn = startOn; el.start.textContent = this.startHint || ''; el.start.classList.toggle('show', startOn); }
    const skipOn = !!(el.skipB && !el.skipB.hidden && el.skipB.textContent);
    if (factOn && !startOn && !skipOn && !el.call.classList.contains('show') && !this.root.classList.contains('held') && this.root.classList.contains('on')) this.onFactShown?.(this.fact);
    if (!me) return;
    // lap
    const lap = max(1, min(race.laps, me.lap || 1));
    const lapTxt = race.row ? race.row.label.toUpperCase() : race.battle ? `${race.karts.filter((k) => !k.out).length} LEFT` : `LAP ${lap}/${race.laps}`;
    if (lapTxt !== L.lap) { L.lap = lapTxt; pixelText(lapTxt, { scale: 3, canvas: el.lap, fill: ['#FFFFFF', '#BFD7EA'] }); }
    const t = race.battle ? max(0, race.battle.secs - max(0, race.time)) : race.phase === 'countdown' ? 0 : me.finished ? me.finishT : race.time;
    const tt = fmtTime(t);
    if (tt !== L.tt) { L.tt = tt; pixelText(tt, { scale: 3, canvas: el.timeC, fill: ['#FFFFFF', '#BFD7EA'] }); el.time.setAttribute('aria-label', tt); }
    // place (and live water lead/gap in Water Fight)
    const arena = !!race.battle;
    const placeKey = this.par != null ? 'par' : me.place;
    if (placeKey !== L.place) {
      L.place = placeKey;
      if (this.par != null) pixelText(fmtTime(this.par), { scale: 4, canvas: el.place, fill: ['#FFF6C8', '#F2C230'] });
      else pixelText(ORD[me.place] || '', { scale: 7, canvas: el.place, fill: PLACE_FILL[me.place] || ['#FFFFFF', '#9FB3C8'] });
      // no empty tile before places are known
      el.place.parentNode.classList.toggle('empty', this.par == null && !ORD[me.place]);
    }
    let gapTxt = '';
    if (arena) {
      const alive = race.karts.filter((k) => !k.out);
      if (me.out) gapTxt = 'OUT';
      else if (alive.length <= 1) gapTxt = 'LAST TUB';
      else {
        let top = -1, second = -1;
        for (const k of alive) {
          if (k.water.gal >= top) { second = top; top = k.water.gal; }
          else if (k.water.gal > second) second = k.water.gal;
        }
        if (me.place === 1) {
          const lead = me.water.gal - max(0, second);
          gapTxt = lead < 0.05 ? 'TIED 1ST' : '+' + lead.toFixed(1) + ' GAL';
        } else {
          const behind = top - me.water.gal;
          gapTxt = behind < 0.05 ? 'TIED 1ST' : '−' + behind.toFixed(1) + ' GAL';
        }
      }
    }
    const rowMode = !!race.row;
    const rowStopsTxt = rowMode
      ? (race.row.stopsOn && race.row.stops.length
        ? `STOPS ${race.row.stops.filter((_, j) => me.stopDone?.[j]).length}/${race.row.stops.length}`
        : '0 STOPS')
      : '';
    const parShow = this.par != null || arena || rowMode;
    const parText = this.par != null ? 'GOLD' : arena ? gapTxt : rowMode ? rowStopsTxt : 'GOLD';
    if (parShow !== L.parShow || parText !== L.parText) {
      L.parShow = parShow; L.parText = parText;
      el.parL.textContent = parText;
      el.parL.hidden = !parShow;
      el.parL.parentNode.classList.toggle('par', parShow);
    }
    // water gauge
    const arenaOut = arena && (me.out || me.water.gal <= 0.2);
    const low = !arena && me.water.gal < MIN_FINISH_GAL;
    const arenaLow = arena && !arenaOut && me.water.gal <= 1.5;
    const gal = me.water.gal < 1 ? round(me.water.gal * 100) / 100 : round(me.water.gal * 2) / 2;
    const amount = arenaOut ? 'OUT' : low && me.water.gal >= 9.5 ? '<10 GAL'
      : me.water.gal > 0 && me.water.gal < 0.25 ? me.water.gal.toFixed(2) + ' GAL'
      : me.water.gal > 0 && me.water.gal < 1 ? me.water.gal.toFixed(1) + ' GAL' : round(me.water.gal) + ' GAL';
    const label = (low || arenaLow ? 'LOW ' : '') + amount;
    const refilling = !arenaOut && (me.water.refillFx || 0) > 0.15;
    if (arena !== L.arena || low !== L.low || arenaLow !== L.arenaLow || arenaOut !== L.out || refilling !== L.refilling) {
      el.waterStatus.textContent = refilling ? 'Refilling water'
        : arena ? (arenaOut ? 'Out of water' : arenaLow ? 'Low water, above 0.2 gallons' : 'Survive above 0.2 gallons')
        : low ? 'Low water, below ten gallons' : 'Water at or above ten gallons';
      if (L.low !== undefined && race.phase === 'race') {
        if (!arena && low !== L.low) this.say(low ? 'Low water, below 10 gallons' : 'Water recovered above 10 gallons');
        else if (arena && arenaOut && !L.out) this.say('Out of water');
        else if (arena && arenaLow && !L.arenaLow) this.say('Low water, above 0.2 gallons');
      }
      el.amount.parentNode.classList.toggle('refilling', refilling);
      el.amount.parentNode.dataset.refill = refilling ? '1' : '0';
    }
    // S1-15: the surface tilts with the slosh, and a spill says what caused it
    const tilt = round(max(-TILT_MAX, min(TILT_MAX, me.water.tf)) * 40), spilling = !arenaOut && me.water.spillFx > SPILL_SHOW;
    if (low !== L.low || arenaLow !== L.arenaLow || arenaOut !== L.out || label !== L.label || arena !== L.arena || gal !== L.gal || me.water.cap !== L.cap || tilt !== L.tilt || spilling !== L.spilling || refilling !== L.refilling) {
      Object.assign(L, { gal, cap: me.water.cap, tilt, spilling, refilling, low, arenaLow, label, arena, out: arenaOut });
      el.water.setAttribute('aria-label', label);
      el.amount.textContent = (low || arenaLow) ? 'LOW ' + amount.replace(' GAL', '') : label;
      this.drawWater(me.water, tilt / 40, spilling, low, arena, label, refilling, arenaOut, arenaLow);
    }
    if (me.water.spillFx > SPILL_CALL && !(this.callT > 0) && !this.wrongWay && (L.spillN || 0) < SPILL_CALLS && race.time - (L.spillAt ?? -99) >= SPILL_GAP && race.phase === 'race' && !race.battle) {
      L.spillN = (L.spillN || 0) + 1; L.spillAt = race.time;
      this.flash(spillHint(me), 'bad', 2);
    }
    // attendant items
    const it = me.items;
    const held = (it.towel ? 1 : 0) | (it.mat ? 2 : 0) | (it.soap ? 4 : 0) | (it.loofah ? 8 : 0);
    if (held !== L.held) {
      L.held = held;
      for (const k of ['towel', 'mat', 'soap', 'loofah']) el.pips.querySelector('.pip-' + k).classList.toggle('lost', !it[k]);
    }
    // held item and tickets (heats without items have neither, so the orb and the counter are not shown)
    const noOrb = !!(race.noItems || me.out);
    const useOn = !noOrb || (race.phase !== 'done' && me.task?.id === 'toss');
    if (L.use !== useOn) {
      L.use = useOn;
      if (el.use) { el.use.style.visibility = L.use ? '' : 'hidden'; el.use.disabled = !L.use; }
    }
    if (arena !== L.survival) {
      L.survival = arena;
      el.item.classList.toggle('survival', arena);
      el.amount.parentNode.classList.toggle('survival', arena);
      el.pips.style.display = el.tk.parentNode.style.display = arena ? 'none' : '';
    }
    // Stock and remaining thrust are different quantities. A shield block consumes a layer too.
    const protectedGrip = !me.out && me.hitImmune > 0;
    const bubbleOn = !me.out && me.bubbleT > 0;
    const jetOn = !me.out && me.boostT > 0 && me.boostKind === 'jet';
    const hoseOn = !me.out && me.hoseT > 0;
    const activeRace = !me.out && !me.finished && race.phase === 'race';
    const sprayHit = activeRace && !!me._sprayHit;
    const hoseHit = activeRace && !!me._hoseHit;
    const hoseDir = hoseHit ? ((this.mirror ? -1 : 1) * (me._hoseSide || 1)) : 0;
    const effects = [];
    if (protectedGrip) effects.push('Protected');
    if (bubbleOn) effects.push('Bubble ' + (ceil(me.bubbleT * 10) / 10).toFixed(1) + 's');
    if (jetOn) effects.push('Jet ' + (ceil(me.boostT * 10) / 10).toFixed(1) + 's');
    if (hoseOn) effects.push('Hose ' + (ceil(me.hoseT * 10) / 10).toFixed(1) + 's');
    if (!me.out && me.shield > 0) effects.push('Guard ×' + me.shield);
    if (sprayHit) effects.push('≈ Sprayed');
    if (hoseHit) effects.push((hoseDir < 0 ? '◀ ' : '▶ ') + 'Hose shove');
    const effect = effects.join(' · ');
    if (effect !== L.effect) {
      L.effect = effect; el.effects.hidden = !effect; el.effects.textContent = effect;
    }
    const contactKind = sprayHit && hoseHit ? 'both' : hoseHit ? 'hose' : sprayHit ? 'spray' : '';
    if (contactKind !== L.contact) { L.contact = contactKind; el.effects.dataset.contact = contactKind; }
    const thrustKind = hoseOn ? 'hose' : jetOn ? 'jet' : '';
    const thrustFrac = hoseOn ? min(1, me.hoseT / 3.6) : jetOn ? min(1, me.boostT / 1.5) : 0;
    const thrustPct = round(thrustFrac * 1000) / 1000;
    const boostSeq = thrustKind ? (me.boostSeq || 0) : 0;
    if (thrustKind !== L.thrustKind || thrustPct !== L.thrustPct || boostSeq !== L.boostSeq) {
      L.thrustKind = thrustKind; L.thrustPct = thrustPct; L.boostSeq = boostSeq;
      el.effects.dataset.thrust = thrustKind;
      el.effects.dataset.refresh = String(boostSeq);
      el.effects.style.setProperty('--thrust', String(thrustPct));
    }
    if (noOrb !== L.noOrb) { L.noOrb = noOrb; el.item.style.display = noOrb ? 'none' : ''; }
    const activeShield = me.held === 'loofah' && me.shield > 0 ? me.shield : 0;
    const uses = activeShield || me.heldN;
    const itemKey = (me.held || '') + ':' + (uses || 0) + (me.held === 'loofah' ? ':' + activeShield : '');
    if (itemKey !== L.item || jetOn !== L.boost || hoseOn !== L.hose || L.layers !== me.shield || L.safe !== protectedGrip || L.bubble !== bubbleOn || L.sprayHit !== sprayHit || L.hoseHit !== hoseHit) {
      L.safe = protectedGrip; L.bubble = bubbleOn; L.boost = jetOn; L.hose = hoseOn; L.layers = me.shield; L.sprayHit = sprayHit; L.hoseHit = hoseHit;
      el.itemStatus.textContent = [me.held ? ITEMS[me.held]?.name + (uses > 1 || me.held === 'jet3' || activeShield > 0 ? ' ×' + uses : '') : '',
        protectedGrip ? 'Protected' : '', bubbleOn ? 'Bubble active' : '', jetOn ? 'Jet active' : '', hoseOn ? 'Hose active' : '', me.shield ? 'Guard ×' + me.shield : '',
        sprayHit ? 'Sprayed' : '', hoseHit ? 'Hose shove' : ''].filter(Boolean).join('. ');
    }
    if (itemKey !== L.item) { L.item = itemKey; this.drawItem(me.held, uses, activeShield); }
    if (me.tickets !== L.tk) { L.tk = me.tickets; el.tk.textContent = me.tickets; el.tkL.textContent = me.tickets === 1 ? 'ticket' : 'tickets'; }
    // minimap with every tub (rivals as dots, you as an arrow)
    this.drawMap(race, me);
    // Recovery belongs to the missing article, not to a timer or a stale impact event.
    const lost = me.state === 'circle' && !me.out && me.dropped && !me.items[me.dropped] ? me.dropped : '';
    const lostMsg = lost ? (me.fumbleWhy === 'taskFail' ? 'Time up! -3 gal · Auto circle · retrieving ' : 'Auto circle · retrieving ') + ITEM_NAMES[lost] : '';
    const wrongWay = !!this.wrongWay && race.phase === 'race' && !race.row && !race.battle && !me.out && !me.finished && !lost && !me.task;
    const resuming = el.call.classList.contains('resuming');
    if (me.out && !resuming && !el.call.classList.contains('watching'))
      this.flash('OUT · Watching · Pause to leave', 'bad watching', Infinity);
    if (!resuming) {
      if (lost && (!el.call.classList.contains('retrieving') || L.lost !== lostMsg))
        this.flash(lostMsg, 'bad retrieving', Infinity);
      else if (!lost && el.call.classList.contains('retrieving')) {
        this.clearCall(true);
        if (L.lostItem && !me.out && race.phase !== 'done') this.say(`${ITEM_NAMES[L.lostItem] || 'Item'} restored. Driving resumed.`);
        else { this.lastSr = ''; el.sr.textContent = ''; }
      }
      if (wrongWay && !el.call.classList.contains('wrongway'))
        this.flash('↺ WRONG WAY · Turn around', 'bad wrongway', Infinity);
      else if (!wrongWay && el.call.classList.contains('wrongway')) this.clearCall();
    }
    L.lost = lostMsg; L.lostItem = lost;
    // Rules of the Row: the judges' task prompt and its meter
    const tk = race.phase === 'done' ? null : me.task;
    const binds = getBindings();
    const key = (a) => I.last === 'touch' ? a : I.last === 'gamepad'
      ? ({ ITEM: 'LB / X', PUSH: 'A / RT', HOP: 'RB', LEFT: '←', RIGHT: '→' }[a] || a)
      : keyName((binds[a.toLowerCase()] || [])[0]);
    const tkey = tk ? `${tk.j}:${tk.id}:${I.last}:${['push', 'item', 'hop', 'left', 'right'].map((k) => (binds[k] || [])[0] || '').join(':')}` : '';
    if (tkey !== L.task) {
      L.task = tkey;
      el.task.classList.toggle('show', !!tk);
      el.task.classList.remove('miss');
      if (tk) {
        if (!resuming) this.clearCall(true);
        const def = TASKS[tk.id];
        const prompt = {
          auto: 'Auto · crew circles the tub',
          timing: `Press ITEM over the blue bar (-${TOSS_MISS} s miss)`,
          mash: 'Tap PUSH six times',
          alt: I.last === 'touch' ? 'Steer LEFT / RIGHT six times' : 'Alternate LEFT / RIGHT six times',
          hold: 'Hold HOP for 1.3 s',
        };
        el.tname.textContent = def.name.toUpperCase();
        el.thow.textContent = prompt[def.kind].replace(/ITEM|PUSH|HOP|LEFT|RIGHT/g, key);
        const limit = TASK_LIMIT[def.kind] ?? def.secs;
        el.tsr.textContent = def.kind === 'auto' ? `${limit.toFixed(1)} s automatic` : `${limit} s limit`;
        L.taskSr = el.tsr.textContent;
        L.taskTime = '';
        this.say(`${def.name}: ${el.thow.textContent}. ${el.tsr.textContent}.`);
      } else {
        el.tname.textContent = el.thow.textContent = el.timeLeft.textContent = el.tsr.textContent = L.taskTime = L.taskSr = '';
      }
    }
    if (tk) {
      const def = TASKS[tk.id], limit = TASK_LIMIT[def.kind] ?? def.secs, left = max(0, limit - tk.t);
      const miss = def.kind === 'timing' && tk.missFx > 0;
      const nd = def.kind === 'alt' ? (tk.waitSteer ? -tk.waitSteer : tk.last ? -tk.last : 0) * (this.mirror ? -1 : 1) : 0;
      el.task.classList.toggle('miss', miss);
      const time = (miss ? `MISS -${TOSS_MISS} s · ` : '')
        + (def.need ? `${tk.n}/${def.need} · ` : def.kind === 'hold' ? `${min(def.secs, tk.hold).toFixed(1)}/${def.secs.toFixed(1)} s · ` : '')
        + (nd ? `Next ${nd < 0 ? '◀ ' + key('LEFT') : key('RIGHT') + ' ▶'} · ` : '')
        + `${left.toFixed(1)} s`;
      if (time !== L.taskTime) el.timeLeft.textContent = L.taskTime = time;
      const sr = def.kind === 'alt' && nd ? (tk.n > 0 ? `${tk.n} of ${def.need}, next ${nd < 0 ? 'left' : 'right'}` : `Next ${nd < 0 ? 'left' : 'right'}`)
        : def.need && tk.n > 0 ? `${tk.n} of ${def.need}`
        : def.kind === 'timing' && tk.misses > 0 ? `Miss ${tk.misses}, minus ${TOSS_MISS} s`
        : def.kind === 'hold' && tk.hold > 0 ? 'Holding'
        : L.taskSr;
      if (sr !== L.taskSr) { el.tsr.textContent = L.taskSr = sr; this.say(sr); }
      this.drawTask(tk, nd);
    }
    // call-outs
    if (this.lmT > 0 && !tk && !lost && !wrongWay && !resuming) { this.lmT -= dt; if (this.lmT <= 0) el.lm.classList.remove('show'); }
    if (this.callT > 0 && !tk && !lost && !wrongWay) { this.callT -= dt; if (this.callT <= 0) el.call.className = 'hud-call'; }
  }
  drawTask(tk, nd = 0) {
    const c = this.el.tmeter, g = c.getContext('2d'), W = c.width, H = c.height, def = TASKS[tk.id], fr = (x, y, w, h) => g.fillRect(x, y, w, h);
    g.clearRect(0, 0, W, H);
    g.fillStyle = 'rgba(16,20,34,0.8)'; fr(0, 0, W, H);
    const f = def.kind === 'mash' || def.kind === 'alt' ? tk.n / def.need : def.kind === 'hold' ? tk.hold / def.secs : def.kind === 'auto' ? tk.t / def.secs : 0;
    if (def.kind === 'timing') {
      const m = tk.marker, inB = m > TOSS_LO && m < TOSS_HI, x0 = W * TOSS_LO, x1 = W * TOSS_HI, xm = W * m;
      tk.shownMarker = m;
      g.fillStyle = inB ? '#67D8EE' : '#3FA8C0'; fr(x0, 2, x1 - x0, H - 4);
      g.fillStyle = '#101422'; fr(x0 - 1, 2, 2, H - 4); fr(x1 - 1, 2, 2, H - 4);
      if (inB) { g.fillStyle = '#FFF6C8'; fr(x0 + 2, 2, x1 - x0 - 4, 3); fr(x0 + 2, H - 5, x1 - x0 - 4, 3); }
      g.fillStyle = tk.missFx > 0 ? '#E2574C' : inB ? '#FFF6C8' : '#F7B6CE'; fr(xm - 4, 4, 8, H - 8);
      g.strokeStyle = '#2A1A10'; g.lineWidth = 2; g.strokeRect(xm - 4, 4, 8, H - 8);
      g.fillStyle = tk.missFx > 0 ? '#FFF6C8' : '#101422'; fr(xm - 1, 2, 2, H - 4);
      if (tk.missFx > 0) { g.strokeStyle = '#FFF6C8'; g.beginPath(); g.moveTo(xm - 5, 5); g.lineTo(xm + 5, H - 5); g.moveTo(xm + 5, 5); g.lineTo(xm - 5, H - 5); g.stroke(); }
    } else {
      g.fillStyle = '#F2A541'; fr(2, 2, (W - 4) * min(1, f), H - 4);
      if (def.kind === 'alt') {
        for (const [x, on, dir] of [[2, nd <= 0, -1], [W - 22, nd >= 0, 1]]) {
          g.fillStyle = on ? '#FFF6C8' : 'rgba(16,20,34,0.75)'; fr(x, 2, 20, H - 4);
          g.fillStyle = on ? '#101422' : '#8EA6BC'; g.beginPath();
          g.moveTo(x + 10 + dir * 5, H / 2); g.lineTo(x + 10 - dir * 4, 6); g.lineTo(x + 10 - dir * 4, H - 6); g.closePath(); g.fill();
        }
      }
    }
    g.strokeStyle = '#FFF6C8'; g.lineWidth = 2; g.strokeRect(1, 1, W - 2, H - 2);
  }
  drawWater(w, tilt, spilling, low, arena, label, refilling = false, arenaOut = false, arenaLow = false) {
    this._wArgs = [w, tilt, spilling, low, arena, label, refilling, arenaOut, arenaLow];
    const c = this.el.water, g = c.getContext('2d'), W = c.width, H = c.height;
    g.clearRect(0, 0, W, H);
    const fill = w.cap ? max(0, min(1, w.gal / w.cap)) : 0;
    const dry = arenaOut || w.gal <= 0.01, warnLow = low || arenaLow;
    // tub silhouette (side view): rim, bowl, claw feet
    const x0 = 12, x1 = W - 12, top = 18, bot = 70;
    const bowl = () => { g.beginPath(); g.moveTo(x0, top); g.lineTo(x1, top); g.quadraticCurveTo(x1 - 4, bot, x1 - 26, bot); g.lineTo(x0 + 26, bot); g.quadraticCurveTo(x0 + 4, bot, x0, top); g.closePath(); };
    g.save();
    bowl(); g.fillStyle = '#E9E4DA'; g.fill();
    g.clip();
    if (!dry) {
      const wy = bot - max(4, (bot - top) * fill);
      g.fillStyle = warnLow ? '#E2574C' : '#3FA8C0';
      // the surface leans with the slosh: water banks up behind the tub when it accelerates (tf < 0)
      const lean = -tilt * TILT_SLOPE * (W / 2);
      g.beginPath(); g.moveTo(0, wy - lean); g.lineTo(W, wy + lean); g.lineTo(W, H); g.lineTo(0, H); g.closePath(); g.fill();
      // stripes on the water (pattern cue, not colour alone)
      g.fillStyle = 'rgba(255,255,255,0.28)'; for (let x = -20; x < W; x += 12) { g.beginPath(); g.moveTo(x, wy); g.lineTo(x + 6, wy); g.lineTo(x + 6 - 30, bot + 10); g.lineTo(x - 30, bot + 10); g.fill(); }
      if (refilling) {
        g.strokeStyle = '#E9FBFF'; g.lineWidth = 3;
        g.beginPath(); g.moveTo(0, wy - lean); g.lineTo(W, wy + lean); g.stroke();
      }
    }
    if (warnLow) {
      // Cross the whole bowl even when there is too little liquid for a visible stripe.
      g.strokeStyle = '#401D26'; g.lineWidth = 3; g.beginPath();
      for (let x = -60; x < W; x += 14) {
        g.moveTo(x, top); g.lineTo(x + 52, bot);
        g.moveTo(x, bot); g.lineTo(x + 52, top);
      }
      g.stroke();
    }
    // 10-gallon line
    const ly = bot - (bot - top) * (MIN_FINISH_GAL / w.cap);
    g.restore();
    g.strokeStyle = '#2A1A10'; g.lineWidth = 3; bowl(); g.stroke();
    if (!arena) {
      g.setLineDash([5, 3]); g.strokeStyle = '#FFF6C8'; g.lineWidth = 2; g.beginPath(); g.moveTo(x0 + 4, ly); g.lineTo(x1 - 4, ly); g.stroke(); g.setLineDash([]);
      // the 10-gallon mark on its own dark tile inside the gauge, large enough to read at a glance on a phone
      g.fillStyle = '#2A1A10'; g.beginPath(); g.roundRect(x1 - 30, ly - 9, 24, 18, 4); g.fill();
      g.fillStyle = '#FFF6C8'; g.font = '600 13px ' + HUD_FONT; g.textAlign = 'center'; g.fillText('10', x1 - 18, ly + 5); g.textAlign = 'left';
    }
    for (const fx of [x0 + 22, x1 - 22]) { g.fillStyle = '#C9A24A'; g.fillRect(fx - 4, bot, 8, 7); }
    if (refilling) {
      g.fillStyle = '#102339'; g.strokeStyle = '#71DDF0'; g.lineWidth = 1.5;
      g.beginPath(); g.roundRect(W / 2 - 42, 1, 84, 15, 4); g.fill(); g.stroke();
      g.fillStyle = '#E9FBFF'; g.font = '600 11px ' + HUD_FONT; g.textAlign = 'center'; g.fillText('▲ +WATER', W / 2, 12); g.textAlign = 'left';
    } else if (spilling) { g.fillStyle = '#FF9A8C'; g.font = '600 12px ' + HUD_FONT; g.textAlign = 'center'; g.fillText('SPILLING', W / 2, 14); }
    g.fillStyle = '#FFFFFF'; g.font = (label.length > 9 ? '600 17px ' : '600 20px ') + HUD_FONT; g.textAlign = 'center';
    g.fillText(label, W / 2, H - 5); g.textAlign = 'left';
  }
  drawItem(id, n, shield = 0) {
    this._iArgs = [id, n, shield];
    const g = this.el.icon.getContext('2d');
    g.clearRect(0, 0, 48, 48);
    this.el.item.classList.toggle('has', !!id);
    this.el.item.classList.toggle('pop', !!id && !this.still);
    // S2-02
    this.el.iname.textContent = id && ITEMS[id] ? ITEMS[id].name : '';
    if (!id) return;
    drawItemIcon(g, id, 24, 24, 18, id === 'loofah' && shield > 0 ? shield : 0);
    if (n > 1 || id === 'jet3' || (id === 'loofah' && shield > 0)) { g.fillStyle = '#1A1410'; g.beginPath(); g.roundRect(26, 30, 22, 18, 5); g.fill(); g.fillStyle = '#FFFFFF'; g.font = '600 14px ' + HUD_FONT; g.textAlign = 'center'; g.fillText('×' + n, 37, 44); g.textAlign = 'left'; }
  }
  drawMap(race, me) {
    if (!this.mapCache) return;
    const c = this.el.map, vis = !c.hidden && c.style.display !== 'none';
    if (!vis) { this.last.map = 'hidden'; return; }
    let key = `${c.width}x${c.height}|${this.track?.id || ''}|${this.mapExtent || ''}|${this.mirror ? 1 : 0}|`;
    const cl = (v) => max(0, min(1, v));
    if (race.row) {
      const rw = race.row, len = rw.len || 1, dm = rw.stops.reduce((m, _, j) => m | (me.stopDone?.[j] ? 1 << j : 0), 0);
      key += `row|${rw.s0}|${rw.s1}|${len}|${dm}|${rw.stops.map(st => round((this.track.ds(rw.s0, st.s) / len) * 504)).join(',')}|`;
      for (const k of race.karts) key += `${k.id}:${k === me ? 1 : 0}:${round(cl(k.rowDist / len) * 504)},`;
      if (key === this.last.map) return;
      this.last.map = key;
      const g = c.getContext('2d'), x0 = 16, x1 = 134, yM = 75, x = d => x0 + (x1 - x0) * (this.mirror ? 1 - d : d);
      g.clearRect(0, 0, c.width, c.height); g.lineCap = 'round';
      for (const [st, w] of [['#1A1410', 10], ['#F4F1EA', 5]]) { g.strokeStyle = st; g.lineWidth = w; g.beginPath(); g.moveTo(x0, yM); g.lineTo(x1, yM); g.stroke(); }
      g.fillStyle = '#FFF6C8'; g.fillRect(x(0) - 1.5, yM - 8, 3, 16);
      const fx = x(1) - 4;
      for (let r = 0; r < 4; r++) for (let q = 0; q < 2; q++) { g.fillStyle = (r + q) % 2 ? '#1E1D1C' : '#F4F1EA'; g.fillRect(fx + q * 4, yM - 8 + r * 4, 4, 4); }
      g.strokeStyle = '#1A1410'; g.lineWidth = 1; g.strokeRect(fx, yM - 8, 8, 16);
      rw.stops.forEach((st, j) => {
        const sx = x(cl(this.track.ds(rw.s0, st.s) / len));
        g.fillStyle = me.stopDone?.[j] ? 'rgba(113,221,240,0.45)' : '#71DDF0'; g.strokeStyle = '#1A1410'; g.lineWidth = 1.5;
        g.fillRect(sx - 3, yM - 15, 6, 30); g.strokeRect(sx - 3, yM - 15, 6, 30);
      });
      for (const k of race.karts) {
        if (k === me) continue;
        g.fillStyle = TEAM_BY_ID[k.team].colors.tub; g.strokeStyle = '#111'; g.lineWidth = 1.5;
        g.beginPath(); g.arc(x(cl(k.rowDist / len)), yM - 20 - (k.id % 2) * 10, 4.5, 0, 6.29); g.fill(); g.stroke();
      }
      const dir = this.mirror ? -1 : 1;
      g.save(); g.translate(x(cl(me.rowDist / len)), yM);
      g.fillStyle = '#FFF6C8'; g.strokeStyle = '#2A1A10'; g.lineWidth = 2; g.lineJoin = 'round';
      g.beginPath(); g.moveTo(dir * 8, 0); g.lineTo(-dir * 6, -6); g.lineTo(-dir * 6, 6); g.closePath(); g.fill(); g.stroke();
      g.restore();
      return;
    }
    const pts = [];
    for (let i = 0; i < race.karts.length; i++) {
      const k = race.karts[i];
      if (k === me) continue;
      if (k.out) { key += `${k.id}:out;`; continue; }
      const [x, z] = this.mapT(k.x, k.z);
      pts.push(x, z, k.team);
      key += `${k.team}:${round(x * 4)},${round(z * 4)};`;
    }
    let mx = 0, mz = 0, ma = 0;
    if (!me.out) {
      [mx, mz] = this.mapT(me.x, me.z);
      ma = atan2(cos(me.yaw), this.mirror ? -sin(me.yaw) : sin(me.yaw)) + Math.PI / 2;
      key += `me:${round(mx * 4)},${round(mz * 4)},${round(ma * 200)}`;
    } else key += 'me:out';
    if (key === this.last.map) return;
    this.last.map = key;
    const g = c.getContext('2d');
    g.clearRect(0, 0, c.width, c.height);
    g.drawImage(this.mapCache, 0, 0);
    for (let i = 0; i < pts.length; i += 3) {
      g.fillStyle = TEAM_BY_ID[pts[i + 2]].colors.tub; g.strokeStyle = '#111'; g.lineWidth = 1.5;
      g.beginPath(); g.arc(pts[i], pts[i + 1], 4, 0, 6.29); g.fill(); g.stroke();
    }
    if (me.out) return;
    g.save(); g.translate(mx, mz); g.rotate(ma);
    g.fillStyle = '#FFF6C8'; g.strokeStyle = '#2A1A10'; g.lineWidth = 2; g.lineJoin = 'round'; g.lineCap = 'round';
    g.beginPath(); g.moveTo(0, -8); g.lineTo(6, 6); g.lineTo(-6, 6); g.closePath(); g.fill(); g.stroke();
    g.restore();
  }
}

// Item icons drawn in code (shape + colour, so they read without colour vision)
export function drawItemIcon(g, id, cx, cy, r, activeCount = 0) {
  g.save(); g.translate(cx, cy); g.lineWidth = 2; g.strokeStyle = '#2A1A10';
  const fs = () => { g.fill(); g.stroke(); }, T = Math.PI * 2;
  switch (id) {
    case 'duck': g.fillStyle = '#F5D547'; g.beginPath(); g.ellipse(0, 4, r * 0.75, r * 0.5, 0, 0, T); fs(); g.beginPath(); g.arc(r * 0.3, -r * 0.35, r * 0.38, 0, T); fs(); g.fillStyle = '#F07F22'; g.beginPath(); g.moveTo(r * 0.62, -r * 0.4); g.lineTo(r, -r * 0.3); g.lineTo(r * 0.62, -r * 0.18); fs(); g.fillStyle = '#111'; g.fillRect(r * 0.32, -r * 0.5, 3, 3); break;
    case 'soap': g.fillStyle = '#F7B6CE'; g.beginPath(); g.roundRect(-r * 0.8, -r * 0.45, r * 1.6, r * 0.9, 6); fs(); g.fillStyle = 'rgba(255,255,255,0.7)'; g.fillRect(-r * 0.5, -r * 0.25, r * 0.6, 3); break;
    case 'bomb': g.fillStyle = '#9B4DCA'; g.beginPath(); g.arc(0, 2, r * 0.75, 0, T); fs(); g.fillStyle = '#F5D547'; for (let i = 0; i < 5; i++) { g.beginPath(); g.arc(cos(i * 1.3) * r * 0.4, 2 + sin(i * 1.3) * r * 0.4, 2.5, 0, T); g.fill(); } break;
    case 'loofah': {
      const live = activeCount > 0 ? min(3, activeCount) : 3;
      for (let i = 0; i < 3; i++) {
        const a = i * 2.1 - 1.57;
        g.beginPath(); g.arc(cos(a) * r * 0.45, sin(a) * r * 0.45, r * 0.42, 0, T);
        if (i < live) { g.setLineDash([]); g.fillStyle = '#D9B77A'; g.strokeStyle = '#2A1A10'; fs(); }
        else { g.setLineDash([3, 2]); g.strokeStyle = 'rgba(233,251,255,0.75)'; g.stroke(); }
      }
      g.setLineDash([]);
      break;
    }
    case 'towel': g.fillStyle = '#F4F1EA'; g.beginPath(); g.moveTo(-r, -r * 0.4); g.quadraticCurveTo(0, -r, r, -r * 0.2); g.lineTo(r * 0.6, r * 0.5); g.quadraticCurveTo(0, 0, -r * 0.8, r * 0.4); g.closePath(); fs(); g.strokeStyle = '#C8322A'; g.beginPath(); g.moveTo(-r * 0.7, -r * 0.2); g.quadraticCurveTo(0, -r * 0.7, r * 0.75, -r * 0.05); g.stroke(); break;
    case 'jet': case 'jet3': g.fillStyle = '#E9FBFF'; for (let i = 0; i < (id === 'jet3' ? 3 : 1); i++) { const ox = (i - (id === 'jet3' ? 1 : 0)) * r * 0.55; g.beginPath(); g.moveTo(ox, -r); g.quadraticCurveTo(ox + r * 0.5, 0, ox, r); g.quadraticCurveTo(ox - r * 0.5, 0, ox, -r); fs(); } break;
    case 'blaster': g.fillStyle = '#3FA8C0'; g.fillRect(-r * 0.9, -r * 0.35, r * 1.4, r * 0.55); g.strokeRect(-r * 0.9, -r * 0.35, r * 1.4, r * 0.55); g.fillStyle = '#F5D547'; g.fillRect(-r * 0.3, r * 0.2, r * 0.4, r * 0.55); g.strokeRect(-r * 0.3, r * 0.2, r * 0.4, r * 0.55); g.fillStyle = '#7FD3F0'; g.beginPath(); g.arc(r * 0.8, -r * 0.1, 4, 0, T); g.fill(); break;
    case 'bubble': g.fillStyle = 'rgba(190,240,255,0.7)'; g.beginPath(); g.arc(0, 0, r * 0.9, 0, T); fs(); g.fillStyle = 'rgba(255,255,255,0.9)'; g.beginPath(); g.arc(-r * 0.35, -r * 0.35, r * 0.2, 0, T); g.fill(); break;
    case 'hose': g.fillStyle = '#C8322A'; g.beginPath(); g.arc(0, 0, r * 0.8, 0, T); fs(); g.fillStyle = '#F2C230'; g.beginPath(); g.arc(0, 0, r * 0.35, 0, T); fs(); break;
    default: g.fillStyle = '#ccc'; g.fillRect(-r / 2, -r / 2, r, r);
  }
  g.restore();
}
