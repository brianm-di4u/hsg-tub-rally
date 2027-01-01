// Sound: WebAudio synthesis only (no audio files). Starts on the first key or touch (browser autoplay rules),
// quiet by default and mutable. Primitives after hsg-fishing/src/js/audio.js (tone, noise; Hot Springs Games,
// MIT). No motor: a pushed tub sounds like four sets of running feet, a wheel rumble and water slosh.
// Music (wave 2, S5-02): original pieces of about a minute with a form (AABA), written as scores in scores.js and
// played by the audio kit (audiokit.js): ragtime downtown, bluegrass in the mountains, a night swing, a march for
// Rules of the Row and the Water Fight, and a title and a results piece. Ambience (S5-04): one bed per place.

import { HOT_T } from '../sim/kart.js';
import { makeAudioKit } from './audiokit.js';
import { SCORES, SCENES } from './scores.js';

const M = Math, { max: mx, min: mn, abs, sqrt, hypot, round: rndN, random: rnd } = M;
let ctx = null, rev = null, comp = null, mG = null, sB = null, aB = null, mLP = null, nB = null, kit = null;
const ct = () => ctx.currentTime, gn = (c = ctx) => c.createGain(), bf = (c = ctx) => c.createBiquadFilter(), bs = (c = ctx) => c.createBufferSource(), os = (c = ctx) => c.createOscillator(), spn = (c = ctx) => c.createStereoPanner();
const sv = (p, v, t) => p.setValueAtTime(v, t), er = (p, v, t) => p.exponentialRampToValueAtTime(v, t), st = (p, v, t, tc) => p.setTargetAtTime(v, t, tc), cs = (p, t) => p.cancelScheduledValues(t);
// bus levels (the mix the game ships; audioRender measures them at SHIP_VOL, the default volume setting)
const SHIP_VOL = 0.6;
// Each line keeps the pre-wave value beside it (wave 2, S5-01): edit one line to reverse a step.
// was 0.5
const MASTER_K = 0.8;
// was 0.9
const SFX_BUS = 1.0;
// was 0.32 (the old tunes peaked at 0.02 on the output); each piece's own loudness is its trim in scores.js
const MUSIC_BUS = 1.0;
// the ambience beds are levelled by each scene's trim in scores.js
const AMBIENCE_BUS = 1.0;
// seeds the kit's ambience one-shots; every tune has its own seed in scores.js
const KS = 0x7B1;
// limiter between master and speakers (none before)
const COMP = { threshold: -14, ratio: 4, knee: 8, attack: 0.004, release: 0.25 };
const RW = 0.7;
// the soft clip: straight up to 0.75, then curving towards 0.86 so 4x oversample stays below 0.95 even under stacked full-volume cues
const CF = 0.75, CT = 0.86;
const SC = (() => {
  const n = 4097, c = new Float32Array(n), sp = CT - CF;
  for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1, v = abs(x); c[i] = M.sign(x) * (v <= CF ? v : CF + sp * M.tanh((v - CF) / sp)); }
  return c;
})();
// music dips this much under the big cues
const DD = 6, DM = 300;
// Per-cue output trim, found with audioRender so every gameplay cue peaks 0.25 to 0.45 at the shipped volume.
const TRM = { quack: 3.48, splash: 13.2, steam: 7.8, snap: 4.727, whistle: 2.303, cheer: 7.3, bump: 6.03, pickup: 3.096, regrip: 3.096, ticket: 4.856, boost: 6.7, hit: 4.2, ready: 6.581, go: 4.4, menu: 7.2, tick: 7.2, refuse: 5.6, confirm: 2.45, trophy: 2.2, lap: 2.55, finish: 2.2, finalLap: 3.66, charge: 8.188, land: 6.03, swish: 10.293, record: 2.35, unlock: 3.0, alert: 5.2, low: 3.42, dry: 5.42, dip: 2.2, fill: 3.2, tap: 6.8, miss: 2.3, fall: 10.3, soap: 8.6, bomb: 5.0, loofah: 2.1, fling: 7.3, block: 5.0, blaster: 6.5, bubble: 8.5, hose: 7.1 };
const DK = { boost: 1, hit: 1, alert: 1, finish: 1.9, trophy: 1.9, record: 1 };
// the crowd roars on a lap, the last lap and the finish
const SWL = { lap: 0.5, finalLap: 0.8, finish: 1 };
const SQ = 'square', TR = 'triangle', SW = 'sawtooth', SN = 'sine', HP = 'highpass', LP = 'lowpass', BP = 'bandpass';
const SG = 0.42, PO = M.PI / 2 + M.asin(0.3);
const S = { cues: [], cueN: 0, ducks: 0, cereStops: 0, on: true, music: true, ambience: true, vol: 0.6, musicVol: 1, started: false, theme: null, scene: null, intensity: 0, phase: 'idle', res: null, muffle: false, hidden: false, glLost: false, hostHold: false, swell: 0, swells: 0, crowd: 0, wind: 0 }, state = S;
const CC = new Set(['finish', 'record', 'trophy', 'unlock', 'cheer']), crN = new Set();
let cRec = false, sRec = false, stN = new Set(), off = false, sK = null, sT = 0, hC = 0;

// was 22000: a gentle low-pass keeps the tune under the cues; grid stays >= 2400 Hz (CD-WF4-06)
const OH = 5200, GH = 2800, lpHz = () => (S.phase === 'grid' ? GH : OH);
// seconds to crossfade between pieces and between places
const FM = 1.6, FA = 2.5;

// The bus tree is built by one function so a test can build the same tree on an OfflineAudioContext.
function mkBus(c, vol) {
  const b = {};
  b.c = c.createDynamicsCompressor();
  for (const k of Object.keys(COMP)) b.c[k].value = COMP[k];
  // Last in the chain, a soft clip. The compressor evens levels out but is no limiter: with the Volume slider at its
  // maximum the busiest moments (a tune, the crowd and several cues together) reached 1.09 and clipped. The curve
  // leaves everything under CLIP_FROM alone and bends what is above it over smoothly, so nothing passes CLIP_TOP.
  b.w = c.createWaveShaper(); b.w.curve = SC; b.w.oversample = '4x';
  b.c.connect(b.w); b.w.connect(c.destination);
  b.m = gn(c); b.m.gain.value = vol * MASTER_K; b.m.connect(b.c);
  b.s = gn(c); b.s.gain.value = SFX_BUS; b.s.connect(b.m);
  b.l = bf(c); b.l.type = LP; b.l.frequency.value = OH; b.l.connect(b.m);
  // the kit's music goes into b.lp, its ambience here
  b.a = gn(c); b.a.gain.value = 1; b.a.connect(b.m);
  // a short room for splashes, cheers and whistles: 0.4 s of decaying noise, sent to the sfx bus at a low level
  b.r = c.createConvolver(); b.r.buffer = c.createBuffer(2, M.floor(c.sampleRate * 0.4), c.sampleRate);
  for (let ch = 0; ch < 2; ch++) { const d = b.r.buffer.getChannelData(ch); for (let i = 0; i < d.length; i++) d[i] = (rnd() * 2 - 1) * (1 - i / d.length) ** 2.5; }
  const wet = gn(c); wet.gain.value = RW; b.r.connect(wet); wet.connect(b.s);
  b.n = c.createBuffer(1, c.sampleRate, c.sampleRate);
  const d = b.n.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = rnd() * 2 - 1;
  return b;
}
function bBus(b) { rev = b.r; comp = b.c; mG = b.m; sB = b.s; mLP = b.l; aB = b.a; nB = b.n; }
// o: the levels the two buses start at (the live kit starts at what the settings say; a test render at full level)
const newKit = (c, o = {}) => makeAudioKit(c, mLP, { seed: KS, ambOut: aB, music: o.music ?? MUSIC_BUS, ambience: o.ambience ?? AMBIENCE_BUS });
// Run fn with the module's audio graph pointed at another context (an offline one), then restore the live one.
// Everything inside fn is synchronous, so the live timers cannot interleave.
function wCtx(c, vol, fn) {
  const sv0 = { rV, slide, rmb, tub, ctx, rev, comp, mG, sB, aB, mLP, nB, stN };
  ctx = c; slide = null; rmb = null; tub = null; rV = null; stN = new Set(); off = true; bBus(mkBus(c, vol));
  try { return fn(); } finally { off = false; ({ rV, slide, rmb, tub, ctx, rev, comp, mG, sB, aB, mLP, nB, stN } = sv0); }
}

const xHd = () => !!(S.hidden || (typeof document !== 'undefined' && document.hidden) || S.glLost || S.hostHold);

function qLoop() {
  fPh = null;
  lR.clear();
  sInfo.on = false; sInfo.charge = 0; sInfo.hz = 0;
  tubInfo.air = false; tubInfo.boost = 0; tubInfo.slosh = 0;
  rInfo.voices = [];
  if (!ctx) return;
  const t = ct(), z = g => st(g.gain, 0, t, 0.02);
  if (rmb) z(rmb.g);
  if (slide) z(slide.g);
  if (tub) { z(tub.boost.g); z(tub.slosh.g); }
  if (rV) for (const v of rV) { v.id = -1; z(v.amp); z(v.lg); v.g = 0; v.p = 0; v.hz = 0; }
}

export function initAudio(o) {
  S.on = o.sound !== false; S.music = o.music !== false; S.ambience = o.ambience !== false; S.vol = o.volume ?? 0.6; S.musicVol = o.musicVol ?? 1;
  // Safari has asked for the unlock inside touchend or click; either may be the first gesture it accepts.
  for (const e of ['keydown', 'pointerdown', 'touchend', 'click']) window.addEventListener(e, wakeAudio);
}

// A gesture: the first one builds the audio, later ones wake it if the browser put it to sleep. A gamepad button press
// is one too (S5-29), so a player who never touches the keyboard or the screen still hears the game.
export function wakeAudio() {
  if (xHd()) return;
  if (!S.started) unlock();
  // iPad Safari can suspend an existing context while backgrounded. Resume it
  // inside the next user gesture instead of leaving a started game silent.
  if (ctx && ctx.state !== 'running') ctx.resume().catch(() => {});
}

function unlock() {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    // one attempt only: a failed build must not leave every later gesture making another context
    S.started = true;
    ctx = new AC();
    bBus(mkBus(ctx, S.vol));
    mLP.frequency.value = lpHz();
    mG.gain.value = S.on ? S.vol * MASTER_K : 0;
    kit = newKit(ctx, { music: S.music ? MUSIC_BUS * S.musicVol : 0, ambience: S.ambience ? AMBIENCE_BUS : 0 });
    kit.music.intensity(S.intensity);
    // a silent one-frame buffer on the gesture finishes the iOS unlock
    const sl = bs(); sl.buffer = ctx.createBuffer(1, 1, 22050); sl.connect(ctx.destination); sl.start(0);
    if (S.theme) kit.music.play(SCORES[S.theme] || null, { fade: FM });
    if (S.scene) kit.amb.play(SCENES[S.scene] || null, { fade: FA });
    setHd(true);
  } catch (e) { if (kit) kit.stop(); kit = null; if (ctx) ctx.close().catch(() => {}); ctx = null; }
}

// Music and ambience each have their own switch; the Sound switch (the master) silences everything.
function setLv(r = false) { if (!kit) return; kit.music.level(S.music ? MUSIC_BUS * S.musicVol : 0, r); kit.amb.level(S.ambience ? AMBIENCE_BUS : 0); }
function syncCtx() {
  if (!ctx) return;
  if (xHd()) { if (ctx.state === 'running') ctx.suspend().catch(() => {}); }
  else if (ctx.state !== 'running') ctx.resume().catch(() => {});
}
// Under Pause/resume hold, host dialog, graphics loss, or while hidden: stop scheduler timer and hold both buses.
function setHd(imm) {
  if (!kit) return;
  if (xHd() || S.muffle) { kit.stop(); kit.hold(imm ? 0 : 0.08); }
  else { kit.release(); if (S.started) kit.start(); }
}
export function setAudio(o) {
  S.on = o.sound !== false; S.music = o.music !== false; S.ambience = o.ambience !== false; S.vol = o.volume ?? S.vol; S.musicVol = o.musicVol ?? S.musicVol;
  if (!ctx) return;
  const t = ct(); cs(mG.gain, t); st(mG.gain, S.on ? S.vol * MASTER_K : 0, t, 0.05);
  setLv(!S.on);
}
export function setMuffle(on) {
  const b = !!on;
  if (S.muffle === b) return;
  S.muffle = b;
  if (b) qLoop();
  setHd();
}
export function setAudioHold(kind, on) {
  const k = kind === 'gl' ? 'glLost' : kind === 'host' ? 'hostHold' : '', b = !!on;
  if (!k || S[k] === b) return;
  S[k] = b;
  if (b) qLoop();
  setHd(); syncCtx();
}
// Page hidden: stop the clock so the rumble drone and the music scheduler do not run on in the background.
export function suspendAudio() { S.hidden = true; qLoop(); setHd(); syncCtx(); }
export function resumeAudio() {
  if (typeof document !== 'undefined' && document.hidden) return;
  S.hidden = false; setHd(); syncCtx();
}
export function stopCeremonyAudio() {
  const n = crN.size;
  if (!n) return 0;
  const now = ctx ? ct() : 0;
  for (const e of crN) {
    try { cs(e.g.gain, now); sv(e.g.gain, 1e-4, now); e.src.stop(now); e.src.disconnect(); e.g.disconnect(); } catch {}
  }
  crN.clear(); S.cereStops++;
  return n;
}
export function audioState() {
  const s = state;
  let cereLive = 0;
  if (ctx) { const t = ct(); for (const e of crN) if (e.end > t) cereLive++; }
  return { started: s.started, on: s.on, music: s.music, musicVol: s.musicVol, ambience: s.ambience, muffled: s.muffle, hidden: s.hidden, glLost: s.glLost, hostHold: s.hostHold, schedulerRunning: !!(kit && kit.running()), theme: s.theme, scene: s.scene, intensity: s.intensity, phase: s.phase, resolution: s.res, ctx: ctx ? ctx.state : 'none', ducks: s.ducks, cereLive, cereStops: s.cereStops, rivals: { ...rInfo, voices: rInfo.voices.slice() }, slide: { ...sInfo }, tub: { ...tubInfo }, cues: s.cues.slice(), cueN: s.cueN,
    amb: { crowd: +s.crowd.toFixed(3), wind: +s.wind.toFixed(3), swells: s.swells }, kit: kit ? { ...kit.levels(), info: kit.music.info() } : null,
    mix: ctx ? { master: +mG.gain.value.toFixed(3), sfx: sB.gain.value, musicLP: rndN(mLP.frequency.value), limiter: { threshold: comp.threshold.value, ratio: comp.ratio.value } } : null };
}

// trim, start offset, stereo pan, shared pitch ratio and distant-rival low-pass cutoff of the cue being played (set by pCue)
let cueG = 1, cueAt = 0, cuePan = 0, cueF = 1, cueLP = 0;
// every play of a cue differs: pitch within +/-20 cents, level down to -2 dB, a new noise offset
const CN = 20, SD = 2;
const jF = () => 2 ** (((rnd() * 2 - 1) * CN) / 1200), jG = () => 10 ** ((-rnd() * SD) / 20);
const c01 = (x) => mx(0, mn(1, x));
const tCue = (src, g, end) => {
  if (cRec) { const e = { src, g, end }; crN.add(e); src.onended = () => crN.delete(e); }
  else if (sRec) { const e = { src, g, end }; stN.add(e); src.onended = () => stN.delete(e); }
};
// Where a cue's gain node goes: optional distant-rival low-pass before sB/panner and reverb send (local cues and alerts stay direct).
function route(g, send) {
  let x = g, out = sB;
  if (cueLP) { const f = bf(); f.type = LP; f.frequency.value = cueLP; f.Q.value = 0.7; g.connect(f); x = f; }
  if (cuePan && ctx.createStereoPanner) { const p = spn(); p.pan.value = mx(-0.7, mn(0.7, cuePan)); p.connect(sB); out = p; }
  x.connect(out);
  if (send && rev) { const s = gn(); s.gain.value = send; x.connect(s); s.connect(rev); }
}
// det: cents; adds two more oscillators at +/-det. formants: [Hz, Hz], two parallel band-passes (a voice). rev: reverb send.
function T(fr, d, v = 0.2, tp = SQ, at = 0, sl = 0, fl = 0, dt = 0, sd = 0, ak = 0.005, fm = null) {
  if (!ctx) return;
  v *= cueG * jG(); fr *= cueF; at += cueAt;
  const t = ct() + at, g = gn(), n = dt ? 3 : 1;
  // a gain node starts at 1: until its first event the source may be heard for a sample (a click)
  g.gain.value = 0.0001;
  sv(g.gain, 0.0001, t); er(g.gain, mx(0.0002, v / sqrt(n)), t + ak); er(g.gain, 0.0001, t + d);
  let sk = g;
  if (fm) {
    sk = gn();
    for (const f of fm) { const b = bf(); b.type = BP; b.frequency.value = f; b.Q.value = 3; sk.connect(b); b.connect(g); }
  } else if (fl) { sk = bf(); sk.type = LP; sk.frequency.value = fl; sk.connect(g); }
  for (let i = 0; i < n; i++) {
    const o = os();
    o.type = tp; sv(o.frequency, fr, t); if (dt) o.detune.value = [0, -dt, dt][i];
    if (sl) er(o.frequency, mx(30, fr * sl), t + d);
    o.connect(sk); o.start(t); o.stop(t + d + 0.02); tCue(o, g, t + d + 0.02);
  }
  route(g, sd);
}
function N(d, v = 0.2, fr = 1200, q = 1, sw = 0, at = 0, tp = BP, sd = 0, ak = 0.01) {
  if (!ctx) return;
  v *= cueG * jG(); at += cueAt;
  const t = ct() + at, s = bs(), f = bf(), g = gn();
  // see T()
  g.gain.value = 0.0001;
  s.buffer = nB; s.loop = true;
  f.type = tp; sv(f.frequency, fr, t); f.Q.value = q;
  if (sw) er(f.frequency, mx(40, fr * sw), t + d);
  sv(g.gain, 0.0001, t); er(g.gain, v, t + ak); er(g.gain, 0.0001, t + d);
  s.connect(f); f.connect(g); route(g, sd);
  s.start(t, rnd()); s.stop(t + d + 0.02); tCue(s, g, t + d + 0.02);
}
// Molded-stud dry contact (3-4 ms attack, short filtered noise click + damped 400-1400 Hz triangle body, zero reverb send).
const stud = (f, d, v, ch, at = 0, sl = 0.9, lp = 2000, ov = 0) => {
  N(0.022, v * 0.85, ch, 2.2, sl, at, BP, 0, 0.003);
  T(f, d, v, TR, at, sl, lp, 5, 0, 0.004);
  if (ov) T(f * ov, d * 0.72, v * 0.35, SN, at, sl, 0, 0, 0, 0.004);
};

// Cues are layers: a transient (noise or a short click), a body (detuned tones) and, where it suits, a low thump
// underneath and a short reverb tail. Impact cues take the speed of the hit (m/s) and scale with it.
// was 440 for both beeps
const RH = [392, 494, 587];
// was 880: the octave above the last beep
const GZ = 1175;
// s after the trophy fanfare starts: the gold one is over by then
const UA = 1.5;
export const SFX = {
  quack() { const b = 520 * 2 ** (((rnd() * 2 - 1) * 90) / 1200); T(b, 0.09, 0.14, SW, 0, 0.7, 0, 9, 0.12, 0.005, [700, 1200]); T(b * 0.9, 0.11, 0.14, SW, 0.1, 0.65, 0, 9, 0.12, 0.005, [650, 1150]); },
  soap() { N(0.19, 0.16, 2400, 2.2, 0.35, 0, BP, 0.1); T(760, 0.16, 0.11, TR, 0, 0.48, 1600, 6, 0.08, 0.004); N(0.045, 0.14, 3400, 1.8, 0.65); },
  bomb() { T(175, 0.11, 0.24, SN, 0, 1.55, 0, 0, 0.12, 0.004); T(310, 0.08, 0.1, TR, 0, 0.55, 800, 0, 0, 0.004); N(0.24, 0.14, 3200, 0.8, 1.25, 0.055, HP, 0.18); N(0.18, 0.1, 1900, 1.4, 1.4, 0.07); },
  loofah() { T(360, 0.085, 0.15, TR, 0, 1.38, 1800, 8, 0.1, 0.004); T(540, 0.11, 0.16, TR, 0.075, 1.32, 2200, 8, 0.12, 0.004); N(0.05, 0.09, 1400, 1.3, 1.4); },
  fling() { T(620, 0.07, 0.16, TR, 0, 1.45, 2000, 6, 0, 0.004); N(0.045, 0.16, 1850, 2.2, 1.35); },
  block() { T(460, 0.065, 0.18, TR, 0, 0.48, 900, 6, 0, 0.004); N(0.04, 0.15, 1100, 2.4, 0.65); T(125, 0.075, 0.16, SN, 0, 0.65, 0, 0, 0, 0.004); },
  blaster() { N(0.26, 0.18, 3400, 0.9, 1.2, 0, HP, 0.15); N(0.2, 0.14, 4400, 1.6, 0.85, 0.015); T(1180, 0.04, 0.08, TR, 0, 1.25, 0, 0, 0, 0.004); },
  bubble() { T(260, 0.14, 0.24, SN, 0, 2.3, 0, 0, 0.16); T(520, 0.1, 0.1, SN, 0.02, 1.8, 0, 0, 0.16); N(0.05, 0.07, 1600, 1.8, 1.5, 0.025); },
  hose() { N(0.38, 0.2, 620, 0.85, 1.8, 0, BP, 0.22); N(0.3, 0.14, 950, 0.7, 0.7, 0.02, LP); T(145, 0.24, 0.09, SW, 0, 1.5, 480, 8); T(82, 0.22, 0.18, SN, 0, 0.75); },
  splash(big = false) {
    const d = big ? 0.5 : 0.28, v = big ? 0.3 : 0.18;
    N(d, v * 0.6, 1200, 0.8, 0.4, 0, BP, 0.3); N(d * 0.8, v * 0.5, 2600, 1, 0.5, 0.02); N(d * 0.55, v * 0.35, 4800, 1.2, 0.6, 0.01);
  },
  steam() {
    if (sRec && stN.size) {
      const now = ct() + cueAt;
      for (const e of stN) { try { cs(e.g.gain, now); st(e.g.gain, 1e-4, now, 0.012); sv(e.g.gain, 0, now + 0.08); } catch {} }
      stN.clear();
    }
    N(0.5, 0.1, 3500, 0.5, 0, 0, HP, 0.25); N(0.4, 0.07, 1800, 0.7, 0.6, 0.03);
  },
  snap() { N(0.06, 0.3, 2600, 2); T(180, 0.07, 0.15, TR, 0, 0, 0, 8); T(90, 0.08, 0.12, SN, 0, 0.6); },
  whistle() { for (let i = 0; i < 3; i++) T(2400 + (i % 2) * 300, 0.09, 0.12, SN, i * 0.09, 0, 0, 10, 0.3); },
  cheer() { N(1.2, 0.1, 900, 0.4, 0, 0, BP, 0.4); N(0.9, 0.06, 2200, 0.6, 0, 0.15); N(0.7, 0.04, 1500, 0.5, 1.3, 0.3); },
  bump(v = 10) {
    // soft nudge to hard crash
    const s = mx(0.35, c01(v / 14));
    T(60, 0.12 + 0.12 * s, 0.34 * s, SN, 0, 0.6);
    T(130, 0.1 + 0.06 * s, 0.14 * s, TR, 0, 0.5, 500 + 900 * s, 8);
    N(0.05 + 0.07 * s, 0.13 * s, 350 + 1500 * s, 1, 0, 0, LP);
  },
  // A short, dry two-note clasp on actual retrieval. No tail to mask the next pickup.
  regrip() { N(0.035, 0.05, 4200, 1, 0, 0, HP); T(440, 0.085, 0.12, TR, 0, 0, 0, 7); T(660, 0.09, 0.12, TR, 0.046, 0, 0, 7); },
  pickup() { [660, 880, 1320].forEach((f, i) => T(f, 0.09, 0.12, TR, i * 0.05, 0, 0, 7, 0.12)); N(0.04, 0.05, 5000, 1, 0, 0, HP); T(1760, 0.14, 0.05, SN, 0.12); },
  ticket() { T(1568, 0.25, 0.12, SN, 0, 0, 0, 6, 0.3); T(2093, 0.3, 0.08, SN, 0.05, 0, 0, 6, 0.3); N(0.03, 0.04, 6000, 1, 0, 0, HP); },
  boost(kind) {
    N(0.6, 0.14, 600, 0.8, 4, 0, BP, 0.12); T(220, 0.5, 0.06, SW, 0, 2, 1200, 9); T(70, 0.3, 0.2, SN, 0, 0.7);
    if (kind === 'hot') { T(440, 0.55, 0.05, SW, 0, 2, 1800, 9); N(0.5, 0.08, 4000, 1, 1.5, 0, HP); }
  },
  hit() { this.splash(true); T(300, 0.2, 0.08, SQ, 0, 0.5, 900, 8); T(60, 0.28, 0.3, SN, 0, 0.6); },
  // the countdown (S5-09): three beeps that climb with the words READY, SET and the blank before SCRUB! (stage 0, 1, 2: G, B and D),
  // then go an octave above the last. Before, READY was silent and both beeps were 440 Hz.
  ready(stage = 0) { const f = RH[stage] || RH[0]; T(f, 0.18, 0.1, SQ, 0, 0, 2000, 7); T(f * 2, 0.12, 0.05, SN); },
  go() { T(GZ, 0.5, 0.12, SQ, 0, 0, 2400, 7, 0.2); T(GZ * 1.5, 0.5, 0.06, TR, 0, 0, 0, 7); T(110, 0.3, 0.14, SN, 0, 0.7); },
  // Menu stud-contact vocabulary (W4-S4-06 / W4-S5-02): neutral focus tick, shorter deadened refusal, rising accept / falling Back.
  menu() { stud(780, 0.045, 0.09, 2500, 0, 0.9, 1800); },
  tick() { stud(960, 0.048, 0.09, 2900, 0, 0.92, 2200); },
  refuse() { stud(420, 0.036, 0.11, 1050, 0, 0.68, 760, 0.5); },
  confirm(back = false) {
    const [a, b, ca, cb] = back ? [740, 494, 2400, 1800] : [560, 840, 2300, 3000];
    stud(a, 0.046, 0.085, ca, 0, back ? 0.95 : 1.04, 2000);
    stud(b, 0.072, 0.095, cb, 0.052, back ? 0.94 : 1.02, back ? 1500 : 2400, 2);
  },
  // the cup ceremony: gold gets the full fanfare and a cheer, silver and bronze a shorter one, the rest a low-key two notes
  trophy(place = 1) {
    if (place >= 1 && place <= 3) {
      const notes = place === 1 ? [392, 523, 659, 784, 1047] : [392, 523, 659, 784];
      notes.forEach((f, i) => { const at = i * 0.14 + (i === notes.length - 1 ? 0.06 : 0), d = i === notes.length - 1 ? 0.7 : 0.2; T(f, d, 0.09, SQ, at, 0, 2600, 7, 0.25); T(f / 2, d, 0.05, TR, at); });
      if (place === 1) this.cheer();
    } else [440, 523].forEach((f, i) => T(f, 0.3, 0.09, TR, i * 0.2, 0, 2200, 7, 0.2));
  },
  lap() { [523, 659, 784].forEach((f, i) => { T(f, 0.12, 0.08, SQ, i * 0.08, 0, 2500, 7, 0.1); T(f * 2, 0.1, 0.03, SN, i * 0.08); }); },
  finalLap() { [587, 784, 988, 1175].forEach((f, i) => { T(f, 0.16, 0.07, SW, i * 0.09, 0, 2600, 8, 0.25); T(f / 2, 0.16, 0.06, TR, i * 0.09); }); },
  // place: podium (1 to 3) gets the full arpeggio and a cheer, the others a shorter minor one
  finish(place = 1) {
    if (place >= 1 && place <= 3) {
      [523, 659, 784, 1047, ...(place === 1 ? [1319] : [])].forEach((f, i) => { T(f, 0.22, 0.09, SQ, i * 0.12, 0, 2600, 7, 0.25); T(f / 2, 0.22, 0.05, TR, i * 0.12); });
      this.cheer();
    } else {
      [440, 523, 659].forEach((f, i) => T(f, 0.2, 0.09, TR, i * 0.12, 0, 2200, 7, 0.2));
      N(0.8, 0.05, 900, 0.4, 0, 0, BP, 0.25);
    }
  },
  // power-slide stages: Warm 880 Hz, Hot 1320 Hz and a hiss
  charge(stage = 1) {
    if (stage >= 2) { T(1320, 0.12, 0.12, TR, 0, 0, 0, 8); T(2640, 0.09, 0.05, SN); N(0.18, 0.07, 4200, 1, 0, 0, HP); }
    else { T(880, 0.1, 0.11, TR, 0, 0, 0, 8); T(1760, 0.07, 0.04, SN); }
  },
  land(v = 8) { const s = c01(v / 14); T(75, 0.14 + 0.1 * s, 0.2 + 0.2 * s, SN, 0, 0.55); N(0.07, 0.08 + 0.06 * s, 500 + 900 * s, 1, 0, 0, LP); },
  // a rival goes by: a band of air sweeping up
  swish() { N(0.38, 0.14, 500, 0.9, 5); N(0.3, 0.06, 3000, 1, 0, 0.05, HP); },
  // Incoming threat warning (W4-S4-06): asymmetric descending high pair (1560->1120 Hz), clear of all UI pitch/rhythm families, dry.
  alert() {
    N(0.025, 0.06, 3600, 1.4, 0, 0, HP, 0, 0.003);
    T(1560, 0.062, 0.095, SW, 0, 0.96, 4200, 8, 0, 0.003); T(3120, 0.05, 0.04, SN, 0, 0.96, 0, 0, 0, 0.003);
    T(1120, 0.145, 0.1, SW, 0.072, 0.9, 3600, 8, 0, 0.003); T(2240, 0.12, 0.045, SN, 0.072, 0.9, 0, 0, 0, 0.003);
  },
  // S5-06: a new record on the results card (four rising bell notes and a sparkle), and a chime for what a cup unlocked that
  // starts after the trophy fanfare has finished
  record() { [784, 988, 1319, 1568].forEach((f, i) => { T(f, 0.3, 0.1, SN, i * 0.09, 0, 0, 6, 0.3); T(f * 2, 0.18, 0.04, SN, i * 0.09); }); N(0.3, 0.04, 6000, 1, 0, 0.3, HP); },
  unlock() { [523, 659, 784, 1047].forEach((f, i) => { T(f, 0.5, 0.09, TR, UA + i * 0.1, 0, 0, 6, 0.3); T(f * 3, 0.3, 0.025, SN, UA + i * 0.1); }); },
  // the water is nearly gone (5 gallons): two quick ticks; gone: hollow thunk; raw <10 qualifying drop: descending pair; paying refill/ford: upward fill
  low() { [0, 0.13].forEach((at) => { T(784, 0.05, 0.1, TR, at, 0, 0, 6); N(0.03, 0.05, 2400, 1.5, 0, at); }); },
  dry() { T(150, 0.3, 0.22, SN, 0, 0.45); T(300, 0.14, 0.08, TR, 0, 0.6, 700, 8); N(0.1, 0.07, 500, 1, 0, 0, LP); },
  dip() { T(620, 0.085, 0.14, TR, 0, 0.88, 1600, 6, 0.1, 0.004); T(440, 0.12, 0.15, TR, 0.085, 0.84, 1400, 6, 0.12, 0.004); N(0.04, 0.08, 1900, 1.8, 0.65); },
  fill() { T(420, 0.08, 0.14, SN, 0, 1.32, 0, 0, 0.12, 0.004); T(630, 0.11, 0.15, TR, 0.065, 1.24, 2200, 6, 0.14, 0.004); N(0.08, 0.09, 2400, 1.4, 1.45, 0.01); },
  tap(n = 1) { const f = 520 + mn(5, mx(0, n - 1)) * 56; T(f, 0.055, 0.16, TR, 0, 0.9, 1600, 5, 0, 0.004); N(0.025, 0.11, 2400, 2.2, 0.8); },
  miss() { T(480, 0.09, 0.16, SW, 0, 0.68, 1200, 6, 0.08, 0.004); T(290, 0.13, 0.16, TR, 0.075, 0.65, 900, 6, 0.1, 0.004); N(0.045, 0.09, 1300, 1.8, 0.55); },
  // over the edge: a falling whistle and a small splash
  fall() { T(760, 0.55, 0.1, TR, 0, 0.3, 0, 8, 0.15); N(0.22, 0.06, 1500, 0.8, 0.4, 0.45, BP, 0.2); },
};
// pos: { pan, gain, lp } puts the cue somewhere in the stereo field, quieter and gently low-passed (a rival's cue); null for the player's own.
function pCue(nm, ps, ...a) {
  cueG = (TRM[nm] ?? 1) * (ps ? ps.gain : 1); cuePan = ps ? ps.pan : 0; cueF = jF(); cueLP = ps?.lp || 0;
  const pc = cRec, pS = sRec;
  if (!off && CC.has(nm)) cRec = true;
  if (nm === 'steam' && !ps) sRec = true;
  if (!off && !ps && nm === 'hit') { hC = mx(hC, 0.52); sT = 0; }
  try { SFX[nm](...a); } finally { cRec = pc; sRec = pS; cueG = 1; cuePan = 0; cueF = 1; cueLP = 0; }
}
// cueN counts every cue ever played; cues keeps only the last 24, so a test counts events by cueN
function lCue(nm, ps, a) { S.cueN++; S.cues.push(nm + (a.length && a[0] !== undefined ? ':' + a.map(String).join(',') : '') + (ps ? '@' + ps.pan.toFixed(2) + '*' + ps.gain.toFixed(2) : '')); if (S.cues.length > 24) S.cues.shift(); }
// Shared local priority dispatcher (sfx and sfxPan): duck before panning; rivalEvent/rivalLoop bypass this.
function loC(nm, ps, a) {
  if (!ctx || !S.on || xHd() || !SFX[nm]) return;
  const d = DK[nm];
  if (d && S.music && S.musicVol > 0 && (!kit || kit.music.duck(DD, DM * d))) S.ducks++;
  pCue(nm, ps, ...a); lCue(nm, ps, a);
  if (!ps && SWL[nm]) crowdSwell(SWL[nm]);
}
export const sfxPan = (nm, pan, ...a) => loC(nm, { pan: mx(-MP, mn(MP, pan || 0)), gain: 1 }, a);
export const sfx = (nm, ...a) => loC(nm, null, a);

// Continuous tub sounds, driven every frame by the player's tub: footsteps tick faster with speed, a rumble
// rises with speed, slosh follows spilling.
let fPh = null, fMode = -1, fRp = 0, rmb = null, slide = null, tub = null;
// Power-slide voice: a tone and a hiss that climb with the charge, so Warm and Hot can be heard coming.
// output level of the whole voice (cues sit well above it)
const SL = 0.13;
// tone: 260 Hz uncharged, 875 Hz fully charged (the Hot tick is 1320 Hz)
const SH = 260, SO = 1.75;
const sInfo = { on: false, charge: 0, hz: 0 };
function sUpd(k, a, w, r) {
  if (!slide) {
    const o = os(), og = gn(), n = bs(), nf = bf(), ng = gn(), g = gn();
    o.type = TR; o.frequency.value = SH; og.gain.value = 0.5;
    n.buffer = nB; n.loop = true; nf.type = BP; nf.Q.value = 1.2; nf.frequency.value = 900; ng.gain.value = 0.5; g.gain.value = 0;
    o.connect(og); og.connect(g); n.connect(nf); nf.connect(ng); ng.connect(g); g.connect(sB); o.start(); n.start();
    slide = { o, nf, g };
  }
  const on = !!(a && k && k.drift && k.state === 'run' && !k.air && abs(k.vf) > 5);
  const c = on ? c01(k.charge / HOT_T) : 0, hz = SH * 2 ** (SO * c);
  st(slide.g.gain, on ? SL : 0, w, 0.05);
  if (on) { st(slide.o.frequency, hz, w, 0.04); st(slide.nf.frequency, 900 + 2200 * c, w, 0.06); }
  if (r) { sInfo.on = on; sInfo.charge = +c.toFixed(3); sInfo.hz = rndN(on ? hz : 0); }
}
// S5-18: two more continuous voices, so the tub is heard doing what it does: a whoosh while a boost lasts (it dies away over the
// last BOOST_TAIL seconds) and the water, a low wash that follows how full the tub is and how hard it is slopping. In the air
// the rumble, the feet and the water all stop (the landing thud is a cue).
const BL = 0.1, WL = 0.15, BT = 0.4;
const tubInfo = { air: false, boost: 0, slosh: 0, feet: 0, spills: 0 };
function tUpd(k, a, w, r) {
  if (!tub) {
    const mk = (tp, fr, q) => { const n = bs(), f = bf(), g = gn(); n.buffer = nB; n.loop = true; f.type = tp; f.frequency.value = fr; f.Q.value = q; g.gain.value = 0; n.connect(f); f.connect(g); g.connect(sB); n.start(0, rnd()); return { f, g }; };
    tub = { boost: mk(BP, 700, 0.8), slosh: mk(LP, 300, 0.7) };
  }
  const rn = !!(a && k && k.state !== 'judge'), v = rn ? abs(k.vf) : 0, air = !!(rn && k.air);
  const bst = rn ? c01(mx(k.boostT || 0, k.hoseT || 0) / BT) : 0;
  const fl = rn && k.water ? c01(k.water.gal / (k.water.cap || 1)) : 0;
  const sl = rn && !air ? fl * c01(0.2 + 1.5 * (k.water.spillFx || 0)) * c01(v / 6) : 0;
  st(tub.boost.g.gain, BL * bst, w, 0.06); st(tub.boost.f.frequency, 600 + 45 * v, w, 0.1);
  st(tub.slosh.g.gain, WL * sl, w, 0.12); st(tub.slosh.f.frequency, 220 + 140 * fl + 300 * (rn ? k.water.spillFx || 0 : 0), w, 0.15);
  if (r) { tubInfo.air = air; tubInfo.boost = +bst.toFixed(3); tubInfo.slosh = +sl.toFixed(3); }
  return air;
}
// ---- ambience: one bed per place (scores.js SCENES). The crowd bed rises with speed, a swell on a lap or a pass and
// the last lap; the wind bed rises with speed. amb.set() moves each bed's level.
// m/s at which the crowd and wind beds reach their full level from speed
const AT = 20;
// the crowd: standing level, speed share, last-lap lift, seconds a swell takes to die away
const CB = 0.2, CS = 0.5, CFN = 0.2, SS = 3;
const WB = 0.15;
export function crowdSwell(x) { S.swell = mx(S.swell, x); S.swells++; }
function aUpd(k, dt, a) {
  if (!kit) return;
  const v = a && k ? c01(abs(k.vf) / AT) : 0;
  S.swell = mx(0, S.swell - dt / SS);
  const c = c01(CB * (a ? 1 : 0.5) + CS * v + 0.4 * S.swell + (S.intensity > 0.5 ? CFN : 0));
  const w = c01(WB + (1 - WB) * v);
  if (abs(c - S.crowd) > 0.02) { S.crowd = c; kit.amb.set('crowd', c, 0.4); }
  if (abs(w - S.wind) > 0.02) { S.wind = w; kit.amb.set('wind', w, 0.6); }
}
export function playScene(name) {
  if (S.scene === name) return;
  S.scene = name;
  if (kit) kit.amb.play(SCENES[name] || null, { fade: FA });
}
const pIdx = (rp, i) => M.floor((rp * 2 + i * 1.7 - PO) / M.PI);
export function tubLoop(k, dt, active) {
  if (k !== sK) {
    if (!k || sK) hC = 0;
    sK = k; sT = 0; fPh = null; fMode = -1; fRp = 0;
  }
  if (!ctx || !S.on || xHd()) { fPh = null; return; }
  aUpd(k, dt, active);
  if (!rmb) {
    const s = bs(), f = bf(), g = gn();
    s.buffer = nB; s.loop = true; f.type = LP; f.frequency.value = 220; g.gain.value = 0;
    s.connect(f); f.connect(g); g.connect(sB); s.start();
    rmb = { s, f, g };
  }
  const ok = !!(active && !S.muffle && k && !k.out && !k.finished && k.state !== 'rescue');
  const v = ok ? abs(k.vf) : 0, t = ct(), stp = ok ? mx(0, mn(0.25, dt || 0)) : 0;
  const air = tUpd(k, ok, t, true);
  st(rmb.g.gain, air ? 0 : mn(0.12, v * 0.006), t, air ? 0.03 : 0.08);
  st(rmb.f.frequency, 160 + v * 18, t, 0.1);
  sUpd(k, ok, t, true);
  if (!ok) { fPh = null; return; }
  // Bounded clustered foot taps from all 4 attendants' actual planted phases (karts3d.js: |cos(rp*2 + i*1.7)| > 0.30),
  // including fumble circle and Ring Around the Tub orbit; silent in air, other judge stops, slow/stopped run, holds, or OUT.
  const rg = k.state === 'judge' && k.task?.id === 'ring', ra = k.state === 'circle' || rg ? 1 : c01((v - 0.5) / 2.5);
  if (air || (k.state === 'judge' && !rg) || ra <= 0.01) {
    fPh = null;
  } else {
    const md = rg ? 1 : 0, rp = rg ? (k.task?.t || 0) * 9 : k.runPhase;
    if (!fPh || md !== fMode || rp < fRp) {
      fMode = md; fRp = rp;
      const b = md && fPh ? mx(0, rp - 9 * stp) : rp;
      fPh = [0, 1, 2, 3].map((i) => pIdx(b, i));
    } else fRp = rp;
    let h = 0;
    for (let i = 0; i < 4; i++) {
      const p = pIdx(rp, i);
      if (p > fPh[i]) {
        fPh[i] = p;
        if (h < 2) { N(0.032, 0.038 * (0.55 + 0.45 * ra), 480 + (i & 1) * 70 + rnd() * 240, 1.6, 0.8, h * 0.015, BP, 0, 0.004); tubInfo.feet++; }
        h++;
      }
    }
  }
  if (stp <= 0) return;
  const ph = hC;
  if (hC > 0) hC = mx(0, hC - stp);
  const ss = mx(0, stp - ph);
  if (ss <= 0) return;
  if (!air && k.state !== 'judge' && k.water?.spillFx > 0.25) {
    sT -= ss;
    if (sT <= 0) { sfx('splash'); tubInfo.spills++; sT += SG; if (sT <= 0) sT = SG; }
  } else sT = mx(0, sT - ss);
}

// ---- rivals: the seven other tubs are heard where they are ----
// A pool of three feet-and-water voices follows the nearest rivals inside RIVAL_RANGE: quieter with distance,
// panned to the side of the screen they are on, pulsing faster when they are quicker. Their item hits, bumps and
// falls play as the ordinary cues, quieter and panned. A rival going by within 4 m gets a swish.
// m
const RV = 3, RR = 25, ER = 30;
// voice level at 0 m and full speed (output peak is measured by audioRender)
const RL = 0.16;
// a rival's cue at 0 m, against the same cue for the player
const RG = 0.8;
const MP = 0.7;
const fo = (d, rg) => c01(1 - d / rg) ** 1.5;
// Close rival footsteps stay at warm 520 Hz (CD-WF4-06) and soften gently with distance; rival events roll off upper detail before reverb.
const rvLP = (d) => 520 * 0.35 ** c01(d / RR), evLP = (d) => 7200 * 0.125 ** c01(d / ER);
let rV = null, lsn = { rx: 1, rz: 0 };
const rInfo = { voices: [], passes: 0 }, lR = new Map(), lP = new Map();
export const USE_CUE = { duck: 'quack', soap: 'soap', bomb: 'bomb', loofah: 'loofah', towel: 'snap', jet: 'steam', jet3: 'steam', blaster: 'blaster', bubble: 'bubble', hose: 'hose' };
export function useCue(e) {
  if (!e || !e.item) return null;
  if (e.item === 'loofah' && e.action === 'throw') return 'fling';
  return USE_CUE[e.item] || null;
}
const RC = { wall: 'bump', bump: 'bump', fumble: 'hit', blocked: 'block', pickup: 'pickup', boost: 'boost', fall: 'splash' };
// where the camera's right-hand side points on the ground, set every frame
export function setListener(rx, rz) { const n = hypot(rx, rz) || 1; lsn = { rx: rx / n, rz: rz / n }; }
function spAt(me, k, rg) {
  const dx = k.x - me.x, dz = k.z - me.z, dist = hypot(dx, dz);
  return { dx, dz, dist, pan: dist < 0.01 ? 0 : mx(-MP, mn(MP, MP * ((dx * lsn.rx + dz * lsn.rz) / dist))), gain: fo(dist, rg) };
}
function mkRV() {
  return Array.from({ length: RV }, () => {
    const n = bs(), f = bf(), amp = gn(), lfo = os(), lg = gn(), pan = spn();
    n.buffer = nB; n.loop = true; f.type = LP; f.frequency.value = 520; f.Q.value = 0.9; amp.gain.value = 0; lfo.frequency.value = 4; lg.gain.value = 0;
    n.connect(f); f.connect(amp); lfo.connect(lg); lg.connect(amp.gain); amp.connect(pan); pan.connect(sB); n.start(0, rnd()); lfo.start();
    return { id: -1, f, amp, lfo, lg, pan, hz: 520 };
  });
}
// list: [{ id, dist, pan, speed }] nearest first. Each voice keeps following the rival it started with.
function rUpd(list, w, rec) {
  if (!rV) rV = mkRV();
  const take = list.slice(0, RV), free = rV.filter((v) => !take.some((r) => r.id === v.id));
  for (const v of rV) if (!take.some((r) => r.id === v.id)) v.id = -1;
  for (const r of take) { let v = rV.find((x) => x.id === r.id); if (!v) { v = free.shift(); v.id = r.id; sv(v.pan.pan, r.pan, w); sv(v.f.frequency, rvLP(r.dist), w); } r.v = v; }
  for (const v of rV) {
    const r = take.find((x) => x.v === v), g = r ? RL * fo(r.dist, RR) * c01(r.speed / 16) : 0, hz = r ? rvLP(r.dist) : 0;
    st(v.amp.gain, g, w, 0.08); st(v.lg.gain, g * 0.8, w, 0.08);
    if (r) { st(v.lfo.frequency, 2.5 + r.speed * 0.28, w, 0.15); st(v.pan.pan, r.pan, w, 0.08); st(v.f.frequency, hz, w, 0.08); }
    v.g = g; v.p = r ? r.pan : 0; v.hz = hz;
  }
  if (rec) rInfo.voices = rV.filter((v) => v.id >= 0).map((v) => ({ id: v.id, pan: +v.p.toFixed(3), gain: +v.g.toFixed(4), hz: rndN(v.hz) }));
}
// every frame of a race: rivals = all karts; `me` is the player's tub, or null when nothing should be heard
export function rivalLoop(me, karts, active, dt) {
  if (!ctx || !S.on || xHd() || (!rV && !(active && me))) return;
  const list = [];
  if (active && me) {
    const fx = M.sin(me.yaw), fz = M.cos(me.yaw);
    for (const k of karts) {
      if (k === me) continue;
      const sp = spAt(me, k, RR), rel = sp.dx * fx + sp.dz * fz, prev = lR.get(k.id);
      lR.set(k.id, rel);
      if (sp.dist < RR) list.push({ id: k.id, dist: sp.dist, pan: sp.pan, speed: abs(k.vf) });
      // passing: it crossed the player's side-line within 4 m, fast enough to be a pass and not a wobble
      if (prev !== undefined && sp.dist < 4 && M.sign(prev) !== M.sign(rel) && abs(rel - prev) / mx(dt, 1e-3) >= 1.5 && (rT - (lP.get(k.id) ?? -9)) > 1.2) {
        lP.set(k.id, rT); rInfo.passes++;
        // 1: it overtook the player; 0.7: the player overtook it
        const ps = { pan: sp.pan, gain: prev < rel ? 1 : 0.7 };
        if (prev > rel) crowdSwell(0.5);
        pCue('swish', ps); lCue('swish', ps, []);
      }
    }
    list.sort((a, b) => a.dist - b.dist);
  }
  else lR.clear();
  if (active && dt > 0) rT += dt;
  rUpd(list, ct(), true);
}
let rT = 0;
// a rival's sim event: heard if it is close enough, from its side, never twice for the same bump
export function rivalEvent(me, k, e, time) {
  if (!ctx || !S.on || xHd()) return;
  const nm = e.type === 'use' ? useCue(e) : RC[e.type];
  if (!nm || (e.type === 'wall' && !(e.v > 4))) return;
  const sp = spAt(me, k, ER), near = { pickup: 14, boost: 22 }[e.type] ?? ER;
  if (sp.gain < 0.05 || sp.dist > near) return;
  // the player's own bump already sounds; both karts of a pair report it
  if (e.type === 'bump') {
    if (sp.dist < 3 || (lB && time - lB.t < 0.15 && hypot(k.x - lB.x, k.z - lB.z) < 4)) return;
    lB = { t: time, x: k.x, z: k.z };
  }
  const a = e.type === 'wall' || e.type === 'bump' ? [e.v] : e.type === 'boost' ? [e.kind] : [];
  const ps = { pan: sp.pan, gain: sp.gain * RG, lp: evLP(sp.dist) };
  pCue(nm, ps, ...a); lCue(nm, ps, a);
}
let lB = null;

// ---- music: scores in scores.js, played by the kit ----
export function playTheme(name, force = false) {
  if (S.theme === name && !force) return;
  S.theme = name;
  if (kit) kit.music.play(SCORES[name] || null, { fade: FM, force });
}
// 0 to 1: the last lap, Row Final, or late Water Fight runs the tune 8% faster, lifts the lead an octave where the score allows it and adds its second percussion line.
export function setIntensity(x) { S.intensity = c01(x); if (kit) kit.music.intensity(S.intensity); }
export function setMusicPhase(p, imm) {
  if (S.phase === p && !imm) return;
  S.phase = p;
  if (!mLP || !ctx) return;
  const t = ct(), hz = lpHz(), f = mLP.frequency;
  cs(f, t);
  if (imm) sv(f, hz, t);
  else { sv(f, f.value, t); f.linearRampToValueAtTime(hz, t + 0.08); }
}
export function setResolution(k) { S.res = k || null; }
export const BATTLE_LEFT = 2, BATTLE_SECS_LATE = 30;
export const startIntensity = (r) => (r?.row?.final ? 1 : 0);
export function arenaPressure(r, me) {
  if (!r?.battle || r.phase !== 'race' || !me || me.out) return false;
  let n = 0;
  for (const k of r.karts) if (!k.out) n++;
  return n <= BATTLE_LEFT || (r.battle.secs - r.time) <= BATTLE_SECS_LATE + 1e-6;
}
export function raceOutcome(r, me, cross) {
  const h = r.results?.find((x) => x.human), fin = (kind, arg) => ({ kind, cue: 'finish', arg }), dq = (kind) => ({ kind, cue: 'whistle' });
  if (r.battle) return h?.out || me?.out ? { kind: 'out', cue: null } : h?.place === 1 && h.eligible ? fin('win', 1) : fin('finish', 4);
  if (r.row) {
    if (h) return h.dq || !h.eligible ? dq('dq') : h.place === 1 ? fin('win', 1) : fin('finish', 4);
    return r.row.dq[me.id] ? dq('dq') : !r.finishOrder.some((id) => id !== me.id && !r.row.dq[id]) ? fin('win', 1) : fin('finish', 4);
  }
  if (!cross && (h?.estimated || !h?.eligible)) return dq('timeout');
  const p = cross ? (r.finishOrder.indexOf(me.id) + 1 || me.place) : (h?.place || me?.place || 4);
  return fin(p === 1 ? 'win' : p <= 3 ? 'podium' : 'finish', p);
}
export const musicNames = () => Object.keys(SCORES);
export function stopTheme() { S.theme = null; if (kit) kit.music.stop(); }

// ---- test hooks: render a piece or a cue by itself, faster than real time, and measure it ----
// Never touches the live context or the settings: it builds the same bus tree on an OfflineAudioContext.
// peak, rms: linear 0..1 (peakDb, rmsDb in dBFS). longestSilence: seconds in a row below -60 dBFS. stereo: side
// level over mid level. balance: -1 all left to +1 all right. secs: RMS of each second. wav: base64 16-bit WAV when asked. (After hsg audio kit.)
async function mAud(bld, sec, o = {}) {
  const sr = o.rate || 22050, OC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const oc = new OC(2, M.ceil(sr * sec), sr), md = bld(oc, oc.destination);
  const bf0 = await oc.startRendering(), L = bf0.getChannelData(0), R = bf0.getChannelData(1), n = L.length;
  let pk = 0, pAt = 0, eL = 0, eR = 0, mid = 0, sd = 0, run = 0, lng = 0; const secs = [];
  for (let s = 0; s * sr < n; s++) {
    const end = mn(n, (s + 1) * sr); let e = 0;
    for (let i = s * sr; i < end; i++) { const a = (L[i] + R[i]) / 2, d = (L[i] - R[i]) / 2, p = mx(abs(L[i]), abs(R[i])); if (p > pk) { pk = p; pAt = i; } e += a * a; sd += d * d; eL += L[i] * L[i]; eR += R[i] * R[i]; }
    mid += e; const r = sqrt(e / (end - s * sr)); secs.push(+r.toFixed(5));
    if (r < 0.001) { run++; lng = mx(lng, run); } else run = 0;
  }
  const rms = sqrt(mid / n), db = (x) => +(20 * M.log10(mx(x, 1e-9))).toFixed(1), sR = sqrt(eR), sL = sqrt(eL);
  const res = { seconds: sec, peakAt: +(pAt / sr).toFixed(3), peak: +pk.toFixed(4), rms: +rms.toFixed(4), peakDb: db(pk), rmsDb: db(rms), longestSilence: lng, stereo: +(sqrt(sd / n) / (rms || 1)).toFixed(3), balance: +((sR - sL) / (sL + sR || 1)).toFixed(3), secs, built: typeof md === 'function' ? md() : md };
  if (o.wav) {
    const by = new Uint8Array(44 + n * 4), v = new DataView(by.buffer), str = (at, t) => { for (let i = 0; i < t.length; i++) by[at + i] = t.charCodeAt(i); };
    const u32 = (k, x) => v.setUint32(k, x, true), u16 = (k, x) => v.setUint16(k, x, true), cl = (x) => mx(-1, mn(1, x)) * 32767;
    str(0, 'RIFF'); u32(4, 36 + n * 4); str(8, 'WAVEfmt '); u32(16, 16); u16(20, 1); u16(22, 2); u32(24, sr); u32(28, sr * 4); u16(32, 4); u16(34, 16); str(36, 'data'); u32(40, n * 4);
    for (let i = 0; i < n; i++) { v.setInt16(44 + i * 4, cl(L[i]), true); v.setInt16(46 + i * 4, cl(R[i]), true); }
    let bin = ''; for (let i = 0; i < by.length; i += 0x8000) bin += String.fromCharCode.apply(null, by.subarray(i, i + 0x8000)); res.wav = btoa(bin);
  }
  return res;
}
export function audioList() { return { music: musicNames(), ambience: Object.keys(SCENES), cues: Object.keys(SFX) }; }
// name: a music piece ('rag'), an ambience scene ('town'), 'mix:<piece>' or 'cue:<name>' (args for the cue in `args`).
// For a piece args[0] is the intensity (0 to 1, default 0); for a scene args[0] is the crowd and wind level (default 0.5).
// `vol` is the Volume setting to render at (the shipped one unless a test asks for another, such as 1 for the maximum).
export function audioRender(nm, sec = 10, wav = false, args = [], vol = SHIP_VOL) {
  const T0 = 0.05, LOUD = [['finish', 2], ['hit', 2.3], ['go', 2.4], ['boost', 2.5], ['bump', 2.6], ['pickup', 2.7]], sw = (p) => nm.startsWith(p);
  const bld = (oc) => wCtx(oc, vol, () => {
    // 'cue:swish@-0.7' is panned left; 'cue:splash@-0.7:12' is a rival event at 12 m
    if (sw('cue:')) {
      const [c, p] = nm.slice(4).split('@'), [pan, d] = p ? p.split(':') : [], g = d != null ? fo(+d, ER) : 1;
      if (d == null || (g >= 0.05 && +d <= ER)) pCue(c, p ? { pan: +pan, gain: d != null ? g * RG : 1, lp: d != null ? evLP(+d) : 0 } : null, ...args);
      return null;
    }
    // a slide held for the whole render: the charge climbs from 0 to just past Hot
    if (nm === 'loop:slide') {
      const track = [];
      for (let t = 0; t < sec; t += 0.05) { const k = { drift: 1, state: 'run', air: false, vf: 15, charge: (t / sec) * HOT_T * 1.05 }; sUpd(k, true, t, false); track.push([+t.toFixed(2), +(k.charge / HOT_T).toFixed(3), rndN(SH * 2 ** (SO * c01(k.charge / HOT_T)))]); }
      return { track };
    }
    // the boost and water voices held for the whole render; args[0] is the kart's state: { vf, boostT, air, gal, cap, spillFx }
    if (nm === 'loop:tub') {
      const a = { vf: 15, boostT: 0, air: false, gal: 30, cap: 42, spillFx: 0, ...(args[0] || {}) };
      tUpd({ state: 'run', vf: a.vf, boostT: a.boostT, air: a.air, water: { gal: a.gal, cap: a.cap, spillFx: a.spillFx } }, true, 0, false);
      return null;
    }
    // one rival held at a pan and a distance, running: 'loop:rivals:-0.7:8'
    if (sw('loop:rivals:')) {
      const [, , pan, dist] = nm.split(':'); rUpd([{ id: 1, dist: +dist, pan: +pan, speed: 18 }], 0, false);
      return null;
    }
    const k = newKit(ctx), lv = args[0];
    // the busiest moment: a tune and the town crowd at full level, with the loudest cues stacked on them
    if (sw('mix:')) {
      const pc = nm.slice(4); if (!SCORES[pc]) throw new Error('no such piece: ' + pc);
      k.music.intensity(lv ?? 1); k.music.play(SCORES[pc], { at: T0, fade: 0.02 }); k.amb.play(SCENES.town, { at: T0, fade: 0.02 }); k.amb.set('crowd', 1, 0.01);
      k.scheduleUntil(sec + 0.2);
      const list = (args[2] ? args[1] || [] : args[1] ? LOUD.concat(args[1]) : LOUD).slice().sort((a, b) => a[1] - b[1]);
      for (const [c, t, ...ca] of list) { const d = DK[c]; if (d) k.music.duck(DD, DM * d, t); cueAt = t; try { pCue(c, null, ...ca); } finally { cueAt = 0; } }
      return () => k.music.info();
    }
    // a piece by itself
    if (SCORES[nm]) {
      k.music.intensity(lv ?? 0); k.music.play(SCORES[nm], { at: T0, fade: 0.02 }); k.scheduleUntil(sec + 0.2);
      return () => { const i = k.music.info(); return { ...i, formSeconds: +((i.formBars * 240) / (SCORES[nm].bpm * (1 + 0.08 * (lv ?? 0)))).toFixed(1) }; };
    }
    // an ambience scene by itself, with the crowd and wind beds held at one level
    if (SCENES[nm]) {
      k.amb.set('crowd', lv ?? 0.5, 0.01); k.amb.set('wind', lv ?? 0.5, 0.01); k.amb.play(SCENES[nm], { at: T0, fade: 0.02 }); k.scheduleUntil(sec + 0.2);
      return null;
    }
    throw new Error('no such piece or scene: ' + nm);
  });
  return mAud(bld, sec, { wav });
}
