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
let ctx = null, rev = null, comp = null, master = null, sfxBus = null, ambBus = null, musicLP = null, noiseBuf = null, kit = null;
const ct = () => ctx.currentTime, gn = (c = ctx) => c.createGain(), bf = (c = ctx) => c.createBiquadFilter(), bs = (c = ctx) => c.createBufferSource();
const sv = (p, v, t) => p.setValueAtTime(v, t), er = (p, v, t) => p.exponentialRampToValueAtTime(v, t), st = (p, v, t, tc) => p.setTargetAtTime(v, t, tc);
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
const KIT_SEED = 0x7B1;
// limiter between master and speakers (none before)
const COMP = { threshold: -14, ratio: 4, knee: 8, attack: 0.004, release: 0.25 };
const REVERB_WET = 0.7;
// the soft clip: straight up to 0.75, then curving towards 0.94 (0.91 at an input of 1 or more)
const CLIP_FROM = 0.75, CLIP_TOP = 0.94;
const SOFT_CLIP = (() => {
  const n = 4097, curve = new Float32Array(n), span = CLIP_TOP - CLIP_FROM;
  for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1, v = abs(x); curve[i] = M.sign(x) * (v <= CLIP_FROM ? v : CLIP_FROM + span * M.tanh((v - CLIP_FROM) / span)); }
  return curve;
})();
// music dips this much under the big cues
const DUCK_DB = 6, DUCK_MS = 300;
// Per-cue output trim, found with audioRender so every gameplay cue peaks 0.25 to 0.45 at the shipped volume.
const CUE_TRIM = { quack: 3.48, splash: 13.2, steam: 7.8, snap: 4.727, whistle: 2.303, cheer: 7.3, bump: 6.03, pickup: 3.096, regrip: 3.096, ticket: 4.856, boost: 6.7, hit: 4.2, ready: 6.581, go: 4.4, menu: 16.265, tick: 11, refuse: 4.8, confirm: 3.6, trophy: 2.2, lap: 2.55, finish: 2.2, finalLap: 3.66, charge: 8.188, land: 6.03, swish: 10.293, record: 2.35, unlock: 3.0, alert: 2.91, low: 3.42, dry: 5.42, fall: 10.3 };
const DUCKS = { boost: 1, hit: 1, finish: 1.9, trophy: 1.9, record: 1 };
// the crowd roars on a lap, the last lap and the finish
const SWELLS = { lap: 0.5, finalLap: 0.8, finish: 1 };
const state = { cues: [], cueN: 0, ducks: 0, cereStops: 0, on: true, music: true, ambience: true, vol: 0.6, musicVol: 1, started: false, theme: null, scene: null, intensity: 0, phase: 'idle', res: null, muffle: false, hidden: false, glLost: false, hostHold: false, swell: 0, swells: 0, crowd: 0, wind: 0 };
const S = state, CERE_CUES = new Set(['finish', 'record', 'trophy', 'unlock', 'cheer']), cereNodes = new Set();
let cereRec = false, offline = false;

// was 22000: a gentle low-pass keeps the tune under the cues; grid stays >= 2400 Hz (CD-WF4-06)
const OPEN_HZ = 5200, GRID_HZ = 2800, lpHz = () => (S.phase === 'grid' ? GRID_HZ : OPEN_HZ);
// seconds to crossfade between pieces and between places
const FADE_MUSIC = 1.6, FADE_AMB = 2.5;

// The bus tree is built by one function so a test can build the same tree on an OfflineAudioContext.
function makeBuses(c, vol) {
  const b = {};
  b.comp = c.createDynamicsCompressor();
  for (const k of Object.keys(COMP)) b.comp[k].value = COMP[k];
  // Last in the chain, a soft clip. The compressor evens levels out but is no limiter: with the Volume slider at its
  // maximum the busiest moments (a tune, the crowd and several cues together) reached 1.09 and clipped. The curve
  // leaves everything under CLIP_FROM alone and bends what is above it over smoothly, so nothing passes CLIP_TOP.
  b.clip = c.createWaveShaper(); b.clip.curve = SOFT_CLIP; b.clip.oversample = '4x';
  b.comp.connect(b.clip); b.clip.connect(c.destination);
  b.master = gn(c); b.master.gain.value = vol * MASTER_K; b.master.connect(b.comp);
  b.sfx = gn(c); b.sfx.gain.value = SFX_BUS; b.sfx.connect(b.master);
  b.lp = bf(c); b.lp.type = 'lowpass'; b.lp.frequency.value = OPEN_HZ; b.lp.connect(b.master);
  // the kit's music goes into b.lp, its ambience here
  b.amb = gn(c); b.amb.gain.value = 1; b.amb.connect(b.master);
  // a short room for splashes, cheers and whistles: 0.4 s of decaying noise, sent to the sfx bus at a low level
  b.rev = c.createConvolver(); b.rev.buffer = c.createBuffer(2, M.floor(c.sampleRate * 0.4), c.sampleRate);
  for (let ch = 0; ch < 2; ch++) { const d = b.rev.buffer.getChannelData(ch); for (let i = 0; i < d.length; i++) d[i] = (rnd() * 2 - 1) * (1 - i / d.length) ** 2.5; }
  const wet = gn(c); wet.gain.value = REVERB_WET; b.rev.connect(wet); wet.connect(b.sfx);
  b.noise = c.createBuffer(1, c.sampleRate, c.sampleRate);
  const d = b.noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = rnd() * 2 - 1;
  return b;
}
function bindBuses(b) { rev = b.rev; comp = b.comp; master = b.master; sfxBus = b.sfx; musicLP = b.lp; ambBus = b.amb; noiseBuf = b.noise; }
// o: the levels the two buses start at (the live kit starts at what the settings say; a test render at full level)
const newKit = (c, o = {}) => makeAudioKit(c, musicLP, { seed: KIT_SEED, ambOut: ambBus, music: o.music ?? MUSIC_BUS, ambience: o.ambience ?? AMBIENCE_BUS });
// Run fn with the module's audio graph pointed at another context (an offline one), then restore the live one.
// Everything inside fn is synchronous, so the live timers cannot interleave.
function withContext(c, vol, fn) {
  const saved = { rivalVoices, slide, rumble, tub, ctx, rev, comp, master, sfxBus, ambBus, musicLP, noiseBuf };
  ctx = c; slide = null; rumble = null; tub = null; rivalVoices = null; offline = true; bindBuses(makeBuses(c, vol));
  try { return fn(); } finally { offline = false; ({ rivalVoices, slide, rumble, tub, ctx, rev, comp, master, sfxBus, ambBus, musicLP, noiseBuf } = saved); }
}

const extHeld = () => !!(S.hidden || (typeof document !== 'undefined' && document.hidden) || S.glLost || S.hostHold);

function silenceContinuous() {
  footPhase = null;
  lastRel.clear();
  slideInfo.on = false; slideInfo.charge = 0; slideInfo.hz = 0;
  tubInfo.air = false; tubInfo.boost = 0; tubInfo.slosh = 0;
  rivalInfo.voices = [];
  if (!ctx) return;
  const t = ct(), z = g => st(g.gain, 0, t, 0.02);
  if (rumble) z(rumble.g);
  if (slide) z(slide.g);
  if (tub) { z(tub.boost.g); z(tub.slosh.g); }
  if (rivalVoices) for (const v of rivalVoices) { v.id = -1; z(v.amp); z(v.lg); v.g = 0; v.p = 0; }
}

export function initAudio(o) {
  S.on = o.sound !== false; S.music = o.music !== false; S.ambience = o.ambience !== false; S.vol = o.volume ?? 0.6; S.musicVol = o.musicVol ?? 1;
  // Safari has asked for the unlock inside touchend or click; either may be the first gesture it accepts.
  for (const e of ['keydown', 'pointerdown', 'touchend', 'click']) window.addEventListener(e, wakeAudio);
}

// A gesture: the first one builds the audio, later ones wake it if the browser put it to sleep. A gamepad button press
// is one too (S5-29), so a player who never touches the keyboard or the screen still hears the game.
export function wakeAudio() {
  if (extHeld()) return;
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
    bindBuses(makeBuses(ctx, S.vol));
    musicLP.frequency.value = lpHz();
    master.gain.value = S.on ? S.vol * MASTER_K : 0;
    kit = newKit(ctx, { music: S.music ? MUSIC_BUS * S.musicVol : 0, ambience: S.ambience ? AMBIENCE_BUS : 0 });
    kit.music.intensity(S.intensity);
    // a silent one-frame buffer on the gesture finishes the iOS unlock
    const silent = bs(); silent.buffer = ctx.createBuffer(1, 1, 22050); silent.connect(ctx.destination); silent.start(0);
    if (S.theme) kit.music.play(SCORES[S.theme] || null, { fade: FADE_MUSIC });
    if (S.scene) kit.amb.play(SCENES[S.scene] || null, { fade: FADE_AMB });
    applyHold(true);
  } catch (e) { if (kit) kit.stop(); kit = null; if (ctx) ctx.close().catch(() => {}); ctx = null; }
}

// Music and ambience each have their own switch; the Sound switch (the master) silences everything.
function applyLevels() { if (!kit) return; kit.music.level(S.music ? MUSIC_BUS * S.musicVol : 0); kit.amb.level(S.ambience ? AMBIENCE_BUS : 0); }
function syncCtx() {
  if (!ctx) return;
  if (extHeld()) { if (ctx.state === 'running') ctx.suspend().catch(() => {}); }
  else if (ctx.state !== 'running') ctx.resume().catch(() => {});
}
// Under Pause/resume hold, host dialog, graphics loss, or while hidden: stop scheduler timer and hold both buses.
function applyHold(imm) {
  if (!kit) return;
  if (extHeld() || S.muffle) { kit.stop(); kit.hold(imm ? 0 : 0.08); }
  else { kit.release(); if (S.started) kit.start(); }
}
export function setAudio(o) {
  S.on = o.sound !== false; S.music = o.music !== false; S.ambience = o.ambience !== false; S.vol = o.volume ?? S.vol; S.musicVol = o.musicVol ?? S.musicVol;
  if (!ctx) return;
  st(master.gain, S.on ? S.vol * MASTER_K : 0, ct(), 0.05);
  applyLevels();
}
export function setMuffle(on) {
  const b = !!on;
  if (S.muffle === b) return;
  S.muffle = b;
  if (b) silenceContinuous();
  applyHold();
}
export function setAudioHold(kind, on) {
  const k = kind === 'gl' ? 'glLost' : kind === 'host' ? 'hostHold' : '', b = !!on;
  if (!k || S[k] === b) return;
  S[k] = b;
  if (b) silenceContinuous();
  applyHold(); syncCtx();
}
// Page hidden: stop the clock so the rumble drone and the music scheduler do not run on in the background.
export function suspendAudio() { S.hidden = true; silenceContinuous(); applyHold(); syncCtx(); }
export function resumeAudio() {
  if (typeof document !== 'undefined' && document.hidden) return;
  S.hidden = false; applyHold(); syncCtx();
}
export function stopCeremonyAudio() {
  const n = cereNodes.size;
  if (!n) return 0;
  const now = ctx ? ct() : 0;
  for (const e of cereNodes) {
    try { e.g.gain.cancelScheduledValues(now); sv(e.g.gain, 1e-4, now); e.src.stop(now); e.src.disconnect(); e.g.disconnect(); } catch {}
  }
  cereNodes.clear(); S.cereStops++;
  return n;
}
export function audioState() {
  const s = state;
  let cereLive = 0;
  if (ctx) { const t = ct(); for (const e of cereNodes) if (e.end > t) cereLive++; }
  return { started: s.started, on: s.on, music: s.music, musicVol: s.musicVol, ambience: s.ambience, muffled: s.muffle, hidden: s.hidden, glLost: s.glLost, hostHold: s.hostHold, schedulerRunning: !!(kit && kit.running()), theme: s.theme, scene: s.scene, intensity: s.intensity, phase: s.phase, resolution: s.res, ctx: ctx ? ctx.state : 'none', ducks: s.ducks, cereLive, cereStops: s.cereStops, rivals: { ...rivalInfo, voices: rivalInfo.voices.slice() }, slide: { ...slideInfo }, tub: { ...tubInfo }, cues: s.cues.slice(), cueN: s.cueN,
    amb: { crowd: +s.crowd.toFixed(3), wind: +s.wind.toFixed(3), swells: s.swells }, kit: kit ? { ...kit.levels(), info: kit.music.info() } : null,
    mix: ctx ? { master: +master.gain.value.toFixed(3), sfx: sfxBus.gain.value, musicLP: rndN(musicLP.frequency.value), limiter: { threshold: comp.threshold.value, ratio: comp.ratio.value } } : null };
}

// trim of the cue being played (set by playCue)
let cueG = 1;
// offline mixes only: start the cue this many seconds in
let cueAt = 0;
// stereo position of the cue being played, -0.7..0.7 (0 = centre)
let cuePan = 0;
// every play of a cue differs: pitch within +/-20 cents, level down to -2 dB, a new noise offset
const CENTS = 20, SPREAD_DB = 2;
const jitterF = () => 2 ** (((rnd() * 2 - 1) * CENTS) / 1200), jitterG = () => 10 ** ((-rnd() * SPREAD_DB) / 20);
const clamp01 = (x) => mx(0, mn(1, x));
const trackCere = (src, g, end) => { if (cereRec) { const e = { src, g, end }; cereNodes.add(e); src.onended = () => cereNodes.delete(e); } };
// Where a cue's gain node goes: its bus, through a panner when the cue has a position, plus an optional reverb send.
function route(g, bus, cue, send) {
  let out = bus;
  if (cue && cuePan && ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = mx(-0.7, mn(0.7, cuePan)); p.connect(bus); out = p; }
  g.connect(out);
  if (cue && send && rev) { const s = gn(); s.gain.value = send; g.connect(s); s.connect(rev); }
}
// det: cents; adds two more oscillators at +/-det. formants: [Hz, Hz], two parallel band-passes (a voice). rev: reverb send.
function tone(freq, dur, { type = 'square', vol = 0.2, at = 0, slide = 0, attack = 0.005, bus = sfxBus, filter = 0, det = 0, rev: send = 0, formants = null } = {}) {
  if (!ctx) return;
  const cue = bus === sfxBus;
  if (cue) { vol *= cueG * jitterG(); freq *= jitterF(); at += cueAt; }
  const t = ct() + at, g = gn(), n = det ? 3 : 1;
  // a gain node starts at 1: until its first event the source may be heard for a sample (a click)
  g.gain.value = 0.0001;
  sv(g.gain, 0.0001, t); er(g.gain, mx(0.0002, vol / sqrt(n)), t + attack); er(g.gain, 0.0001, t + dur);
  let sink = g;
  if (formants) {
    sink = gn();
    for (const f of formants) { const b = bf(); b.type = 'bandpass'; b.frequency.value = f; b.Q.value = 3; sink.connect(b); b.connect(g); }
  } else if (filter) { sink = bf(); sink.type = 'lowpass'; sink.frequency.value = filter; sink.connect(g); }
  for (let i = 0; i < n; i++) {
    const o = ctx.createOscillator();
    o.type = type; sv(o.frequency, freq, t); if (det) o.detune.value = [0, -det, det][i];
    if (slide) er(o.frequency, mx(30, freq * slide), t + dur);
    o.connect(sink); o.start(t); o.stop(t + dur + 0.02); trackCere(o, g, t + dur + 0.02);
  }
  route(g, bus, cue, send);
}
function noise(dur, { vol = 0.2, at = 0, type = 'bandpass', freq = 1200, q = 1, sweep = 0, bus = sfxBus, rev: send = 0 } = {}) {
  if (!ctx) return;
  const cue = bus === sfxBus;
  if (cue) { vol *= cueG * jitterG(); at += cueAt; }
  const t = ct() + at, s = bs(), f = bf(), g = gn();
  // see tone()
  g.gain.value = 0.0001;
  s.buffer = noiseBuf; s.loop = true;
  f.type = type; sv(f.frequency, freq, t); f.Q.value = q;
  if (sweep) er(f.frequency, mx(40, freq * sweep), t + dur);
  sv(g.gain, 0.0001, t); er(g.gain, vol, t + 0.01); er(g.gain, 0.0001, t + dur);
  s.connect(f); f.connect(g); route(g, bus, cue, send);
  s.start(t, rnd()); s.stop(t + dur + 0.02); trackCere(s, g, t + dur + 0.02);
}

// Cues are layers: a transient (noise or a short click), a body (detuned tones) and, where it suits, a low thump
// underneath and a short reverb tail. Impact cues take the speed of the hit (m/s) and scale with it.
// was 440 for both beeps
const READY_HZ = [392, 494, 587];
// was 880: the octave above the last beep
const GO_HZ = 1175;
// s after the trophy fanfare starts: the gold one is over by then
const UNLOCK_AT = 1.5;
export const SFX = {
  quack() { const b = 520 * 2 ** (((Math.random() * 2 - 1) * 90) / 1200); tone(b, 0.09, { type: 'sawtooth', vol: 0.14, slide: 0.7, formants: [700, 1200], det: 9, rev: 0.12 }); tone(b * 0.9, 0.11, { type: 'sawtooth', vol: 0.14, slide: 0.65, at: 0.1, formants: [650, 1150], det: 9, rev: 0.12 }); },
  splash(big = false) {
    const d = big ? 0.5 : 0.28, v = big ? 0.3 : 0.18;
    noise(d, { vol: v * 0.6, freq: 1200, q: 0.8, sweep: 0.4, rev: 0.3 }); noise(d * 0.8, { vol: v * 0.5, freq: 2600, q: 1, sweep: 0.5, at: 0.02 }); noise(d * 0.55, { vol: v * 0.35, freq: 4800, q: 1.2, sweep: 0.6, at: 0.01 });
  },
  steam() { noise(0.5, { vol: 0.1, type: 'highpass', freq: 3500, q: 0.5, rev: 0.25 }); noise(0.4, { vol: 0.07, freq: 1800, q: 0.7, sweep: 0.6, at: 0.03 }); },
  snap() { noise(0.06, { vol: 0.3, freq: 2600, q: 2 }); tone(180, 0.07, { type: 'triangle', vol: 0.15, det: 8 }); tone(90, 0.08, { type: 'sine', vol: 0.12, slide: 0.6 }); },
  whistle() { for (let i = 0; i < 3; i++) tone(2400 + (i % 2) * 300, 0.09, { type: 'sine', vol: 0.12, at: i * 0.09, det: 10, rev: 0.3 }); },
  cheer() { noise(1.2, { vol: 0.1, freq: 900, q: 0.4, rev: 0.4 }); noise(0.9, { vol: 0.06, freq: 2200, q: 0.6, at: 0.15 }); noise(0.7, { vol: 0.04, freq: 1500, q: 0.5, at: 0.3, sweep: 1.3 }); },
  bump(v = 10) {
    // soft nudge to hard crash
    const s = Math.max(0.35, clamp01(v / 14));
    tone(60, 0.12 + 0.12 * s, { type: 'sine', vol: 0.34 * s, slide: 0.6 });
    tone(130, 0.1 + 0.06 * s, { type: 'triangle', vol: 0.14 * s, slide: 0.5, filter: 500 + 900 * s, det: 8 });
    noise(0.05 + 0.07 * s, { vol: 0.13 * s, type: 'lowpass', freq: 350 + 1500 * s });
  },
  // A short, dry two-note clasp on actual retrieval. No tail to mask the next pickup.
  regrip() {
    noise(0.035, { vol: 0.05, type: 'highpass', freq: 4200 });
    tone(440, 0.085, { type: 'triangle', vol: 0.12, det: 7 });
    tone(660, 0.09, { type: 'triangle', vol: 0.12, at: 0.046, det: 7 });
  },
  pickup() {
    [660, 880, 1320].forEach((f, i) => tone(f, 0.09, { type: 'triangle', vol: 0.12, at: i * 0.05, det: 7, rev: 0.12 }));
    noise(0.04, { vol: 0.05, type: 'highpass', freq: 5000 }); tone(1760, 0.14, { type: 'sine', vol: 0.05, at: 0.12 });
  },
  ticket() { tone(1568, 0.25, { type: 'sine', vol: 0.12, det: 6, rev: 0.3 }); tone(2093, 0.3, { type: 'sine', vol: 0.08, at: 0.05, det: 6, rev: 0.3 }); noise(0.03, { vol: 0.04, type: 'highpass', freq: 6000 }); },
  boost(kind) {
    const hot = kind === 'hot';
    noise(0.6, { vol: 0.14, freq: 600, q: 0.8, sweep: 4, rev: 0.12 }); tone(220, 0.5, { type: 'sawtooth', vol: 0.06, slide: 2, filter: 1200, det: 9 });
    tone(70, 0.3, { type: 'sine', vol: 0.2, slide: 0.7 });
    if (hot) { tone(440, 0.55, { type: 'sawtooth', vol: 0.05, slide: 2, filter: 1800, det: 9 }); noise(0.5, { vol: 0.08, type: 'highpass', freq: 4000, sweep: 1.5 }); }
  },
  hit() { this.splash(true); tone(300, 0.2, { type: 'square', vol: 0.08, slide: 0.5, filter: 900, det: 8 }); tone(60, 0.28, { type: 'sine', vol: 0.3, slide: 0.6 }); },
  // the countdown (S5-09): three beeps that climb with the words READY, SET and the blank before SCRUB! (stage 0, 1, 2: G, B and D),
  // then go an octave above the last. Before, READY was silent and both beeps were 440 Hz.
  ready(stage = 0) { const f = READY_HZ[stage] || READY_HZ[0]; tone(f, 0.18, { type: 'square', vol: 0.1, filter: 2000, det: 7 }); tone(f * 2, 0.12, { type: 'sine', vol: 0.05 }); },
  go() { tone(GO_HZ, 0.5, { type: 'square', vol: 0.12, filter: 2400, det: 7, rev: 0.2 }); tone(GO_HZ * 1.5, 0.5, { type: 'triangle', vol: 0.06, det: 7 }); tone(110, 0.3, { type: 'sine', vol: 0.14, slide: 0.7 }); },
  menu() { tone(990, 0.04, { type: 'square', vol: 0.06, filter: 3000 }); },
  // the menus (S4-22): a short tick when focus moves, a two-note chirp when a button is pressed (rising, or falling for Back),
  // and a trophy fanfare. They sit with 'menu', under the gameplay cues (UI_CUES in the tests).
  tick() { tone(1320, 0.035, { type: 'square', vol: 0.05, filter: 3200, det: 6 }); },
  refuse() {
    tone(250, 0.055, { type: 'triangle', vol: 0.075, slide: 0.72, filter: 850, det: 5 });
    tone(185, 0.065, { type: 'triangle', vol: 0.065, at: 0.045, slide: 0.78, filter: 720, det: 5 });
  },
  confirm(back = false) {
    const [a, b] = back ? [740, 520] : [660, 990];
    tone(a, 0.05, { type: 'square', vol: 0.06, filter: 3000, det: 6 }); tone(b, 0.09, { type: 'square', vol: 0.06, at: 0.055, filter: 3000, det: 6 }); tone(b * 2, 0.07, { type: 'sine', vol: 0.02, at: 0.055 });
  },
  // the cup ceremony: gold gets the full fanfare and a cheer, silver and bronze a shorter one, the rest a low-key two notes
  trophy(place = 1) {
    if (place >= 1 && place <= 3) {
      const notes = place === 1 ? [392, 523, 659, 784, 1047] : [392, 523, 659, 784];
      notes.forEach((f, i) => { const at = i * 0.14 + (i === notes.length - 1 ? 0.06 : 0), d = i === notes.length - 1 ? 0.7 : 0.2; tone(f, d, { type: 'square', vol: 0.09, at, filter: 2600, det: 7, rev: 0.25 }); tone(f / 2, d, { type: 'triangle', vol: 0.05, at }); });
      if (place === 1) this.cheer();
    } else [440, 523].forEach((f, i) => tone(f, 0.3, { type: 'triangle', vol: 0.09, at: i * 0.2, filter: 2200, det: 7, rev: 0.2 }));
  },
  lap() { [523, 659, 784].forEach((f, i) => { tone(f, 0.12, { type: 'square', vol: 0.08, at: i * 0.08, filter: 2500, det: 7, rev: 0.1 }); tone(f * 2, 0.1, { type: 'sine', vol: 0.03, at: i * 0.08 }); }); },
  finalLap() { [587, 784, 988, 1175].forEach((f, i) => { tone(f, 0.16, { type: 'sawtooth', vol: 0.07, at: i * 0.09, filter: 2600, det: 8, rev: 0.25 }); tone(f / 2, 0.16, { type: 'triangle', vol: 0.06, at: i * 0.09 }); }); },
  // place: podium (1 to 3) gets the full arpeggio and a cheer, the others a shorter minor one
  finish(place = 1) {
    if (place >= 1 && place <= 3) {
      [523, 659, 784, 1047, ...(place === 1 ? [1319] : [])].forEach((f, i) => { tone(f, 0.22, { type: 'square', vol: 0.09, at: i * 0.12, filter: 2600, det: 7, rev: 0.25 }); tone(f / 2, 0.22, { type: 'triangle', vol: 0.05, at: i * 0.12 }); });
      this.cheer();
    } else {
      [440, 523, 659].forEach((f, i) => tone(f, 0.2, { type: 'triangle', vol: 0.09, at: i * 0.12, filter: 2200, det: 7, rev: 0.2 }));
      noise(0.8, { vol: 0.05, freq: 900, q: 0.4, rev: 0.25 });
    }
  },
  // power-slide stages: Warm 880 Hz, Hot 1320 Hz and a hiss
  charge(stage = 1) {
    if (stage >= 2) { tone(1320, 0.12, { type: 'triangle', vol: 0.12, det: 8 }); tone(2640, 0.09, { type: 'sine', vol: 0.05 }); noise(0.18, { vol: 0.07, type: 'highpass', freq: 4200 }); }
    else { tone(880, 0.1, { type: 'triangle', vol: 0.11, det: 8 }); tone(1760, 0.07, { type: 'sine', vol: 0.04 }); }
  },
  land(v = 8) { const s = clamp01(v / 14); tone(75, 0.14 + 0.1 * s, { type: 'sine', vol: 0.2 + 0.2 * s, slide: 0.55 }); noise(0.07, { vol: 0.08 + 0.06 * s, type: 'lowpass', freq: 500 + 900 * s }); },
  // a rival goes by: a band of air sweeping up
  swish() { noise(0.38, { vol: 0.14, freq: 500, q: 0.9, sweep: 5 }); noise(0.3, { vol: 0.06, type: 'highpass', freq: 3000, at: 0.05 }); },
  // something is coming at the player (S1-14, S5-21): a rising two-tone alert, quicker and higher than any pickup
  alert() { [660, 988].forEach((f, i) => { tone(f, 0.1, { type: 'square', vol: 0.09, at: i * 0.1, filter: 2800, det: 7 }); tone(f * 2, 0.08, { type: 'sine', vol: 0.04, at: i * 0.1 }); }); },
  // S5-06: a new record on the results card (four rising bell notes and a sparkle), and a chime for what a cup unlocked that
  // starts after the trophy fanfare has finished
  record() { [784, 988, 1319, 1568].forEach((f, i) => { tone(f, 0.3, { type: 'sine', vol: 0.1, at: i * 0.09, det: 6, rev: 0.3 }); tone(f * 2, 0.18, { type: 'sine', vol: 0.04, at: i * 0.09 }); }); noise(0.3, { vol: 0.04, type: 'highpass', freq: 6000, at: 0.3 }); },
  unlock() { [523, 659, 784, 1047].forEach((f, i) => { tone(f, 0.5, { type: 'triangle', vol: 0.09, at: UNLOCK_AT + i * 0.1, det: 6, rev: 0.3 }); tone(f * 3, 0.3, { type: 'sine', vol: 0.025, at: UNLOCK_AT + i * 0.1 }); }); },
  // the water is nearly gone (5 gallons): two quick ticks; and gone: a hollow thunk of an empty tub
  low() { [0, 0.13].forEach((at) => { tone(784, 0.05, { type: 'triangle', vol: 0.1, at, det: 6 }); noise(0.03, { vol: 0.05, at, freq: 2400, q: 1.5 }); }); },
  dry() { tone(150, 0.3, { type: 'sine', vol: 0.22, slide: 0.45 }); tone(300, 0.14, { type: 'triangle', vol: 0.08, slide: 0.6, filter: 700, det: 8 }); noise(0.1, { vol: 0.07, type: 'lowpass', freq: 500 }); },
  // over the edge: a falling whistle and a small splash
  fall() { tone(760, 0.55, { type: 'triangle', vol: 0.1, slide: 0.3, det: 8, rev: 0.15 }); noise(0.22, { vol: 0.06, at: 0.45, freq: 1500, q: 0.8, sweep: 0.4, rev: 0.2 }); },
};
// pos: { pan, gain } puts the cue somewhere in the stereo field and quieter (a rival's cue); null for the player's own.
function playCue(name, pos, ...a) {
  cueG = (CUE_TRIM[name] ?? 1) * (pos ? pos.gain : 1); cuePan = pos ? pos.pan : 0;
  const prev = cereRec; if (!offline && CERE_CUES.has(name)) cereRec = true;
  try { SFX[name](...a); } finally { cereRec = prev; cueG = 1; cuePan = 0; }
}
// cueN counts every cue ever played; cues keeps only the last 24, so a test counts events by cueN
function logCue(name, pos, a) { S.cueN++; S.cues.push(name + (a.length && a[0] !== undefined ? ':' + a.map(String).join(',') : '') + (pos ? '@' + pos.pan.toFixed(2) + '*' + pos.gain.toFixed(2) : '')); if (S.cues.length > 24) S.cues.shift(); }
// A cue placed on one side (pan -0.7 to 0.7) without the distance a rival's cue has: the warning knows where the threat is.
export function sfxPan(name, pan, ...a) {
  if (!ctx || !S.on || extHeld() || !SFX[name]) return;
  const pos = { pan: mx(-MAX_PAN, mn(MAX_PAN, pan || 0)), gain: 1 };
  playCue(name, pos, ...a); logCue(name, pos, a);
}
// Dip the music under a big cue: DUCK_DB for about DUCK_MS, then back to its own level.
function duckMusic() { if (kit) kit.music.duck(DUCK_DB, DUCK_MS); }
export function sfx(name, ...a) {
  if (!ctx || !S.on || extHeld() || !SFX[name]) return;
  playCue(name, null, ...a); logCue(name, null, a);
  if (DUCKS[name] && S.music) { duckMusic(); S.ducks++; }
  if (SWELLS[name]) crowdSwell(SWELLS[name]);
}

// Continuous tub sounds, driven every frame by the player's tub: footsteps tick faster with speed, a rumble
// rises with speed, slosh follows spilling.
let footPhase = null, rumble = null, slide = null, tub = null;
// Power-slide voice: a tone and a hiss that climb with the charge, so Warm and Hot can be heard coming.
// output level of the whole voice (cues sit well above it)
const SLIDE_LEVEL = 0.13;
// tone: 260 Hz uncharged, 875 Hz fully charged (the Hot tick is 1320 Hz)
const SLIDE_HZ = 260, SLIDE_OCT = 1.75;
const slideInfo = { on: false, charge: 0, hz: 0 };
function slideUpdate(k, active, when, record) {
  if (!slide) {
    const o = ctx.createOscillator(), og = gn(), n = bs(), nf = bf(), ng = gn(), g = gn();
    o.type = 'triangle'; o.frequency.value = SLIDE_HZ; og.gain.value = 0.5;
    n.buffer = noiseBuf; n.loop = true; nf.type = 'bandpass'; nf.Q.value = 1.2; nf.frequency.value = 900; ng.gain.value = 0.5; g.gain.value = 0;
    o.connect(og); og.connect(g); n.connect(nf); nf.connect(ng); ng.connect(g); g.connect(sfxBus); o.start(); n.start();
    slide = { o, nf, g };
  }
  const on = !!(active && k && k.drift && k.state === 'run' && !k.air && abs(k.vf) > 5);
  const c = on ? clamp01(k.charge / HOT_T) : 0, hz = SLIDE_HZ * 2 ** (SLIDE_OCT * c);
  st(slide.g.gain, on ? SLIDE_LEVEL : 0, when, 0.05);
  if (on) { st(slide.o.frequency, hz, when, 0.04); st(slide.nf.frequency, 900 + 2200 * c, when, 0.06); }
  if (record) { slideInfo.on = on; slideInfo.charge = +c.toFixed(3); slideInfo.hz = rndN(on ? hz : 0); }
}
// S5-18: two more continuous voices, so the tub is heard doing what it does: a whoosh while a boost lasts (it dies away over the
// last BOOST_TAIL seconds) and the water, a low wash that follows how full the tub is and how hard it is slopping. In the air
// the rumble, the feet and the water all stop (the landing thud is a cue).
const BOOST_LEVEL = 0.1, SLOSH_LEVEL = 0.15, BOOST_TAIL = 0.4;
const tubInfo = { air: false, boost: 0, slosh: 0 };
function tubUpdate(k, active, when, record) {
  if (!tub) {
    const mk = (type, freq, q) => { const n = bs(), f = bf(), g = gn(); n.buffer = noiseBuf; n.loop = true; f.type = type; f.frequency.value = freq; f.Q.value = q; g.gain.value = 0; n.connect(f); f.connect(g); g.connect(sfxBus); n.start(0, rnd()); return { f, g }; };
    tub = { boost: mk('bandpass', 700, 0.8), slosh: mk('lowpass', 300, 0.7) };
  }
  const run = !!(active && k && k.state !== 'judge'), v = run ? abs(k.vf) : 0, air = !!(run && k.air);
  const boost = run ? clamp01(mx(k.boostT || 0, k.hoseT || 0) / BOOST_TAIL) : 0;
  const fill = run && k.water ? clamp01(k.water.gal / (k.water.cap || 1)) : 0;
  const slosh = run && !air ? fill * clamp01(0.2 + 1.5 * (k.water.spillFx || 0)) * clamp01(v / 6) : 0;
  st(tub.boost.g.gain, BOOST_LEVEL * boost, when, 0.06); st(tub.boost.f.frequency, 600 + 45 * v, when, 0.1);
  st(tub.slosh.g.gain, SLOSH_LEVEL * slosh, when, 0.12); st(tub.slosh.f.frequency, 220 + 140 * fill + 300 * (run ? k.water.spillFx || 0 : 0), when, 0.15);
  if (record) { tubInfo.air = air; tubInfo.boost = +boost.toFixed(3); tubInfo.slosh = +slosh.toFixed(3); }
  return air;
}
// ---- ambience: one bed per place (scores.js SCENES). The crowd bed rises with speed, a swell on a lap or a pass and
// the last lap; the wind bed rises with speed. amb.set() moves each bed's level.
// m/s at which the crowd and wind beds reach their full level from speed
const AMB_TOP = 20;
// the crowd: standing level, speed share, last-lap lift, seconds a swell takes to die away
const CROWD_BASE = 0.2, CROWD_SPEED = 0.5, CROWD_FINAL = 0.2, SWELL_S = 3;
const WIND_BASE = 0.15;
export function crowdSwell(x) { S.swell = mx(S.swell, x); S.swells++; }
function ambUpdate(k, dt, active) {
  if (!kit) return;
  const v = active && k ? clamp01(abs(k.vf) / AMB_TOP) : 0;
  S.swell = mx(0, S.swell - dt / SWELL_S);
  const crowd = clamp01(CROWD_BASE * (active ? 1 : 0.5) + CROWD_SPEED * v + 0.4 * S.swell + (S.intensity > 0.5 ? CROWD_FINAL : 0));
  const wind = clamp01(WIND_BASE + (1 - WIND_BASE) * v);
  if (abs(crowd - S.crowd) > 0.02) { S.crowd = crowd; kit.amb.set('crowd', crowd, 0.4); }
  if (abs(wind - S.wind) > 0.02) { S.wind = wind; kit.amb.set('wind', wind, 0.6); }
}
export function playScene(name) {
  if (S.scene === name) return;
  S.scene = name;
  if (kit) kit.amb.play(SCENES[name] || null, { fade: FADE_AMB });
}
export function tubLoop(k, dt, active) {
  if (!ctx || !S.on || extHeld()) return;
  ambUpdate(k, dt, active);
  if (!rumble) {
    const s = bs(), f = bf(), g = gn();
    s.buffer = noiseBuf; s.loop = true; f.type = 'lowpass'; f.frequency.value = 220; g.gain.value = 0;
    s.connect(f); f.connect(g); g.connect(sfxBus); s.start();
    rumble = { s, f, g };
  }
  const v = active && k ? abs(k.vf) : 0, t = ct();
  const air = tubUpdate(k, active, t, true);
  st(rumble.g.gain, air ? 0 : mn(0.12, v * 0.006), t, air ? 0.03 : 0.08);
  st(rumble.f.frequency, 160 + v * 18, t, 0.1);
  slideUpdate(k, active, t, true);
  // The lead attendant lands at each zero of sin(2 * runPhase), even during a slow recovery.
  if (!active || !k || (v < 0.8 && k.state !== 'circle') || k.state === 'judge' || air) { footPhase = null; return; }
  const phase = M.floor(k.runPhase * 2 / M.PI);
  if (footPhase != null && phase > footPhase) noise(0.035, { vol: 0.05, freq: 500 + rnd() * 300, q: 1.5 });
  footPhase = phase;
  if (k.water.spillFx > 0.25 && rnd() < 0.06) sfx('splash');
}

// ---- rivals: the seven other tubs are heard where they are ----
// A pool of three feet-and-water voices follows the nearest rivals inside RIVAL_RANGE: quieter with distance,
// panned to the side of the screen they are on, pulsing faster when they are quicker. Their item hits, bumps and
// falls play as the ordinary cues, quieter and panned. A rival going by within 4 m gets a swish.
// m
const RIVAL_VOICES = 3, RIVAL_RANGE = 25, EVENT_RANGE = 30;
// voice level at 0 m and full speed (output peak is measured by audioRender)
const RIVAL_LEVEL = 0.16;
// a rival's cue at 0 m, against the same cue for the player
const RIVAL_CUE_GAIN = 0.8;
const MAX_PAN = 0.7;
const falloff = (dist, range) => clamp01(1 - dist / range) ** 1.5;
let rivalVoices = null, listener = { rx: 1, rz: 0 };
const rivalInfo = { voices: [], passes: 0 }, lastRel = new Map(), lastPass = new Map();
export const USE_CUE = { duck: 'quack', towel: 'snap', blaster: 'splash', hose: 'splash', jet: 'steam', jet3: 'steam', bubble: 'pickup' };
const RIVAL_CUE = { wall: 'bump', bump: 'bump', fumble: 'hit', pickup: 'pickup', boost: 'boost', fall: 'splash' };
// where the camera's right-hand side points on the ground, set every frame
export function setListener(rx, rz) { const n = hypot(rx, rz) || 1; listener = { rx: rx / n, rz: rz / n }; }
function spatial(me, k, range) {
  const dx = k.x - me.x, dz = k.z - me.z, dist = hypot(dx, dz);
  return { dx, dz, dist, pan: dist < 0.01 ? 0 : mx(-MAX_PAN, mn(MAX_PAN, MAX_PAN * ((dx * listener.rx + dz * listener.rz) / dist))), gain: falloff(dist, range) };
}
function makeRivalVoices() {
  return Array.from({ length: RIVAL_VOICES }, () => {
    const n = bs(), f = bf(), amp = gn(), lfo = ctx.createOscillator(), lg = gn(), pan = ctx.createStereoPanner();
    n.buffer = noiseBuf; n.loop = true; f.type = 'lowpass'; f.frequency.value = 520; f.Q.value = 0.9; amp.gain.value = 0; lfo.frequency.value = 4; lg.gain.value = 0;
    n.connect(f); f.connect(amp); lfo.connect(lg); lg.connect(amp.gain); amp.connect(pan); pan.connect(sfxBus); n.start(0, rnd()); lfo.start();
    return { id: -1, amp, lfo, lg, pan, hz: 0 };
  });
}
// list: [{ id, dist, pan, speed }] nearest first. Each voice keeps following the rival it started with.
function rivalUpdate(list, when, record) {
  if (!rivalVoices) rivalVoices = makeRivalVoices();
  const take = list.slice(0, RIVAL_VOICES), free = rivalVoices.filter((v) => !take.some((r) => r.id === v.id));
  for (const v of rivalVoices) if (!take.some((r) => r.id === v.id)) v.id = -1;
  for (const r of take) { let v = rivalVoices.find((x) => x.id === r.id); if (!v) { v = free.shift(); v.id = r.id; sv(v.pan.pan, r.pan, when); } r.v = v; }
  for (const v of rivalVoices) {
    const r = take.find((x) => x.v === v), g = r ? RIVAL_LEVEL * falloff(r.dist, RIVAL_RANGE) * clamp01(r.speed / 16) : 0;
    st(v.amp.gain, g, when, 0.08); st(v.lg.gain, g * 0.8, when, 0.08);
    if (r) { st(v.lfo.frequency, 2.5 + r.speed * 0.28, when, 0.15); st(v.pan.pan, r.pan, when, 0.08); }
    v.g = g; v.p = r ? r.pan : 0;
  }
  if (record) rivalInfo.voices = rivalVoices.filter((v) => v.id >= 0).map((v) => ({ id: v.id, pan: +v.p.toFixed(3), gain: +v.g.toFixed(4) }));
}
// every frame of a race: rivals = all karts; `me` is the player's tub, or null when nothing should be heard
export function rivalLoop(me, karts, active, dt) {
  if (!ctx || !S.on || extHeld() || (!rivalVoices && !(active && me))) return;
  const list = [];
  if (active && me) {
    const fx = M.sin(me.yaw), fz = M.cos(me.yaw);
    for (const k of karts) {
      if (k === me) continue;
      const sp = spatial(me, k, RIVAL_RANGE), rel = sp.dx * fx + sp.dz * fz, prev = lastRel.get(k.id);
      lastRel.set(k.id, rel);
      if (sp.dist < RIVAL_RANGE) list.push({ id: k.id, dist: sp.dist, pan: sp.pan, speed: abs(k.vf) });
      // passing: it crossed the player's side-line within 4 m, fast enough to be a pass and not a wobble
      if (prev !== undefined && sp.dist < 4 && M.sign(prev) !== M.sign(rel) && abs(rel - prev) / mx(dt, 1e-3) >= 1.5 && (rivalPassT - (lastPass.get(k.id) ?? -9)) > 1.2) {
        lastPass.set(k.id, rivalPassT); rivalInfo.passes++;
        // 1: it overtook the player; 0.7: the player overtook it
        const pos = { pan: sp.pan, gain: prev < rel ? 1 : 0.7 };
        if (prev > rel) crowdSwell(0.5);
        playCue('swish', pos); logCue('swish', pos, []);
      }
    }
    list.sort((a, b) => a.dist - b.dist);
  }
  else lastRel.clear();
  if (active && dt > 0) rivalPassT += dt;
  rivalUpdate(list, ct(), true);
}
let rivalPassT = 0;
// a rival's sim event: heard if it is close enough, from its side, never twice for the same bump
export function rivalEvent(me, k, e, time) {
  if (!ctx || !S.on || extHeld()) return;
  const name = e.type === 'use' ? USE_CUE[e.item] : RIVAL_CUE[e.type];
  if (!name || (e.type === 'wall' && !(e.v > 4))) return;
  const sp = spatial(me, k, EVENT_RANGE), near = { pickup: 14, boost: 22 }[e.type] ?? EVENT_RANGE;
  if (sp.gain < 0.05 || sp.dist > near) return;
  // the player's own bump already sounds; both karts of a pair report it
  if (e.type === 'bump') {
    if (sp.dist < 3 || (lastRivalBump && time - lastRivalBump.t < 0.15 && hypot(k.x - lastRivalBump.x, k.z - lastRivalBump.z) < 4)) return;
    lastRivalBump = { t: time, x: k.x, z: k.z };
  }
  const a = e.type === 'wall' || e.type === 'bump' ? [e.v] : e.type === 'boost' ? [e.kind] : [];
  const pos = { pan: sp.pan, gain: sp.gain * RIVAL_CUE_GAIN };
  playCue(name, pos, ...a); logCue(name, pos, a);
}
let lastRivalBump = null;

// ---- music: scores in scores.js, played by the kit ----
export function playTheme(name, force = false) {
  if (S.theme === name && !force) return;
  S.theme = name;
  if (kit) kit.music.play(SCORES[name] || null, { fade: FADE_MUSIC, force });
}
// 0 to 1: the last lap, Row Final, or late Water Fight runs the tune 8% faster, lifts the lead an octave where the score allows it and adds its second percussion line.
export function setIntensity(x) { S.intensity = clamp01(x); if (kit) kit.music.intensity(S.intensity); }
export function setMusicPhase(p, imm) {
  if (S.phase === p && !imm) return;
  S.phase = p;
  if (!musicLP || !ctx) return;
  const t = ct(), hz = lpHz(), f = musicLP.frequency;
  f.cancelScheduledValues(t);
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
async function measureAudio(build, seconds, o = {}) {
  const rate = o.rate || 22050, OC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const oc = new OC(2, M.ceil(rate * seconds), rate), made = build(oc, oc.destination);
  const buf = await oc.startRendering(), L = buf.getChannelData(0), R = buf.getChannelData(1), n = L.length;
  let peak = 0, peakAt = 0, eL = 0, eR = 0, mid = 0, side = 0, run = 0, longest = 0; const secs = [];
  for (let s = 0; s * rate < n; s++) {
    const end = mn(n, (s + 1) * rate); let e = 0;
    for (let i = s * rate; i < end; i++) { const a = (L[i] + R[i]) / 2, d = (L[i] - R[i]) / 2, p = mx(abs(L[i]), abs(R[i])); if (p > peak) { peak = p; peakAt = i; } e += a * a; side += d * d; eL += L[i] * L[i]; eR += R[i] * R[i]; }
    mid += e; const r = sqrt(e / (end - s * rate)); secs.push(+r.toFixed(5));
    if (r < 0.001) { run++; longest = mx(longest, run); } else run = 0;
  }
  const rms = sqrt(mid / n), db = (x) => +(20 * M.log10(mx(x, 1e-9))).toFixed(1), sR = sqrt(eR), sL = sqrt(eL);
  const res = { seconds, peakAt: +(peakAt / rate).toFixed(3), peak: +peak.toFixed(4), rms: +rms.toFixed(4), peakDb: db(peak), rmsDb: db(rms), longestSilence: longest, stereo: +(sqrt(side / n) / (rms || 1)).toFixed(3), balance: +((sR - sL) / (sL + sR || 1)).toFixed(3), secs, built: typeof made === 'function' ? made() : made };
  if (o.wav) {
    const bytes = new Uint8Array(44 + n * 4), v = new DataView(bytes.buffer), str = (at, t) => { for (let i = 0; i < t.length; i++) bytes[at + i] = t.charCodeAt(i); };
    const u32 = (k, x) => v.setUint32(k, x, true), u16 = (k, x) => v.setUint16(k, x, true), cl = (x) => mx(-1, mn(1, x)) * 32767;
    str(0, 'RIFF'); u32(4, 36 + n * 4); str(8, 'WAVEfmt '); u32(16, 16); u16(20, 1); u16(22, 2); u32(24, rate); u32(28, rate * 4); u16(32, 4); u16(34, 16); str(36, 'data'); u32(40, n * 4);
    for (let i = 0; i < n; i++) { v.setInt16(44 + i * 4, cl(L[i]), true); v.setInt16(46 + i * 4, cl(R[i]), true); }
    let bin = ''; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); res.wav = btoa(bin);
  }
  return res;
}
export function audioList() { return { music: musicNames(), ambience: Object.keys(SCENES), cues: Object.keys(SFX) }; }
// name: a music piece ('rag'), an ambience scene ('town'), 'mix:<piece>' or 'cue:<name>' (args for the cue in `args`).
// For a piece args[0] is the intensity (0 to 1, default 0); for a scene args[0] is the crowd and wind level (default 0.5).
// `vol` is the Volume setting to render at (the shipped one unless a test asks for another, such as 1 for the maximum).
export function audioRender(name, seconds = 10, wantWav = false, args = [], vol = SHIP_VOL) {
  const T0 = 0.05, LOUD = [['finish', 2], ['hit', 2.3], ['go', 2.4], ['boost', 2.5], ['bump', 2.6], ['pickup', 2.7]];
  const build = (oc) => withContext(oc, vol, () => {
    // 'cue:swish@-0.7' is panned left
    if (name.startsWith('cue:')) { const [c, pan] = name.slice(4).split('@'); playCue(c, pan ? { pan: +pan, gain: 1 } : null, ...args); return null; }
    // a slide held for the whole render: the charge climbs from 0 to just past Hot
    if (name === 'loop:slide') {
      const track = [];
      for (let t = 0; t < seconds; t += 0.05) { const k = { drift: 1, state: 'run', air: false, vf: 15, charge: (t / seconds) * HOT_T * 1.05 }; slideUpdate(k, true, t, false); track.push([+t.toFixed(2), +(k.charge / HOT_T).toFixed(3), rndN(SLIDE_HZ * 2 ** (SLIDE_OCT * clamp01(k.charge / HOT_T)))]); }
      return { track };
    }
    // the boost and water voices held for the whole render; args[0] is the kart's state: { vf, boostT, air, gal, cap, spillFx }
    if (name === 'loop:tub') {
      const a = { vf: 15, boostT: 0, air: false, gal: 30, cap: 42, spillFx: 0, ...(args[0] || {}) };
      tubUpdate({ state: 'run', vf: a.vf, boostT: a.boostT, air: a.air, water: { gal: a.gal, cap: a.cap, spillFx: a.spillFx } }, true, 0, false);
      return null;
    }
    // one rival held at a pan and a distance, running: 'loop:rivals:-0.7:8'
    if (name.startsWith('loop:rivals:')) {
      const [, , pan, dist] = name.split(':'); rivalUpdate([{ id: 1, dist: +dist, pan: +pan, speed: 18 }], 0, false);
      return null;
    }
    const k = newKit(ctx), level = args[0];
    // the busiest moment: a tune and the town crowd at full level, with the loudest cues stacked on them
    if (name.startsWith('mix:')) {
      const piece = name.slice(4); if (!SCORES[piece]) throw new Error('no such piece: ' + piece);
      k.music.intensity(level ?? 1); k.music.play(SCORES[piece], { at: T0, fade: 0.02 }); k.amb.play(SCENES.town, { at: T0, fade: 0.02 }); k.amb.set('crowd', 1, 0.01);
      k.scheduleUntil(seconds + 0.2);
      for (const [c, t] of LOUD) { cueAt = t; try { playCue(c, null); } finally { cueAt = 0; } }
      return () => k.music.info();
    }
    // a piece by itself
    if (SCORES[name]) {
      k.music.intensity(level ?? 0); k.music.play(SCORES[name], { at: T0, fade: 0.02 }); k.scheduleUntil(seconds + 0.2);
      return () => { const i = k.music.info(); return { ...i, formSeconds: +((i.formBars * 240) / (SCORES[name].bpm * (1 + 0.08 * (level ?? 0)))).toFixed(1) }; };
    }
    // an ambience scene by itself, with the crowd and wind beds held at one level
    if (SCENES[name]) {
      k.amb.set('crowd', level ?? 0.5, 0.01); k.amb.set('wind', level ?? 0.5, 0.01); k.amb.play(SCENES[name], { at: T0, fade: 0.02 }); k.scheduleUntil(seconds + 0.2);
      return null;
    }
    throw new Error('no such piece or scene: ' + name);
  });
  return measureAudio(build, seconds, { wav: wantWav });
}
