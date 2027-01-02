// Spa City Tub Rally: boot, scene flow, the fixed-step race loop and rendering.
// Fixed 60 Hz simulation with an accumulator (pattern after hsg-fishing/src/js/main.js, Hot Springs Games, MIT);
// the renderer draws between the last two sim states. Test hooks live in hooks.js.
import { Renderer } from './gfx/renderer.js';
import { buildTrackWorld } from './gfx/trackmesh.js';
import { buildSky } from './gfx/sky.js';
import { clearAround } from './gfx/bricktrees.js';
import { KartView, setCrewDetail, FootBlobs } from './gfx/karts3d.js';
import { Fx } from './gfx/fx.js';
import { TIERS, pickTier, Governor } from './gfx/tiers.js';
import { ChaseCam } from './gfx/camera.js';
import { SunShadow } from './gfx/shadows.js';
import { loadCrew } from './gfx/crew3d.js';
import { setShadowDefault, setLite, setAlphaCoverage, setBevel, setFocus, matVariantKey, worldMat } from './gfx/brickmat.js';
import { Geo } from './gfx/geom.js';
import { pixelText } from './ui/pixelfont.js';
import { labKartGeo, labCrowd, labStats } from './gfx/perflab.js';
import { loadPackTextures } from './gfx/textures.js';
import { loadModel, cloneModel, hasModel, decodeModelPack } from './gfx/models.js';
import { OWNERS, tagOwner, disposeOnce, disposeTree } from './gfx/dispose.js';
import { Track } from './sim/track.js';
import { landmarkPose } from './sim/landmarks.js';
import { makeRace, stepRace, finishRace, advanceFinish, humanWin, makeWrongWay, stepWrongWay, DT, COUNTDOWN } from './sim/race.js';
import { ITEMS, incoming, projectThreat, INCOMING_GAP } from './sim/items.js';
import { MIN_FINISH_GAL } from './sim/water.js';
import { assistSteer } from './sim/ai.js';
import { makeRecorder, record, packGhost, unpackGhost, unpackPar, ghostPose } from './sim/ghost.js';
import { parOf, medalTargets, medalOutcome, PAR_LAPS } from './sim/medals.js';
import { makeHeat, makeBracket, awards, BADGE_TEAMS } from './sim/rules-real.js';
import { makeBattle } from './sim/battle.js';
import { makeRng } from './rng.js';
import { trackData, TRACK_BY_ID, TRACKS, builtIds } from './data/tracks.js';
import { CUP_BY_ID } from './data/cups.js';
import { TEAMS, TEAM_BY_ID, CLASSES } from './data/teams.js';
import { haptic, setHaptics, stopHaptics } from './ui/haptics.js';
import { initInput, initTouch, rebaseTouch, releaseTouch, neutralizeDrive, releaseAllInputs, onViewChange, pollGamepads, readIntent, clearDriveEdges, consumeMenu, consumePause, setBindings, getBindings, keyName, formatKeys, canSkipTipCode, tipSkipHint, TIP_SKIP_CODE, READING_SCREENS, I as INPUT } from './ui/input.js';
import { IS_ANDROID, initBackGuard } from './ui/backguard.js';
import { Hud, fmtTime, threatText, pauseSnapshot } from './ui/hud.js';
import { Screens, armSpec } from './ui/screens.js';
import { availableTeam, loadSave, writeSave, resetSave, damagedSave, saveProblem, saveGrandfathered, storeCup, loadCup, clearCup, cupId, sameCup, withSaveLock, queueSave, pendingSettings, leaveSave, resumeSaves } from './save.js';
import { initAudio, setAudio, wakeAudio, sfx, sfxPan, stopCeremonyAudio, tubLoop, rivalLoop, rivalEvent, setListener, useCue, playTheme, playScene, setIntensity, setMusicPhase, setResolution, startIntensity, arenaPressure, raceOutcome, audioState, setMuffle, setAudioHold, suspendAudio, resumeAudio } from './ui/audio.js';
import { dateKey, dailyPlan, liveStreak } from './daily.js';
import { makeFactDeck, LANDMARK_NAMES, BATTLE_GOAL } from './data/facts.js';
import { installHooks } from './hooks.js';
import { connectScores, cupLegOk } from './scoreboard.js';

export const App = {
  scene: 'boot', save: null, renderer: null, cam: null, hud: null, screens: null,
  track: null, world: null, sky: null, views: [], race: null, raceOpts: null,
  paused: false, testPaused: false, glLost: false, hostHold: false, hostFocus: null, pendingFocus: null,
  acc: 0, time: 0, decoTime: 0, last: 0, loading: 0, prev: [], held: null,
  wrongWay: makeWrongWay(), navStack: [], camBearing: null, _pendingAlerts: [], _pendingRivals: [], _inFrame: false,
  reducedMotion: false, lastDraw: -1, drawn: 0, throttled: 0, steps: 0, ready: false, lookBack: false,
  get motionTime() { return this.reducedMotion ? 0 : this.decoTime; },
};

const A = App, { max, min, abs, hypot, sin, cos, atan2, floor } = Math;
const cfg = () => A.save.settings, rCam = () => A.renderer.camera;
const clrBuf = () => { if (A.race) for (const k of A.race.karts) k.hopBuf = 0; };
const dropAll = () => { clrBuf(); releaseAllInputs(); };
const dropDrive = () => { clrBuf(); neutralizeDrive(); };
const syncListener = (v) => { if (v) setListener(A.mirror ? v.fz : -v.fz, A.mirror ? -v.fx : v.fx); };

function rollbackAlert(e, r, me) {
  if (e.id == null || !r?.items) return;
  const o = r.items.live.find((x) => x.id === e.id && !x.dead);
  if (o) o.warned = false;
  if (me && e.warnAt != null && me.warnT === e.warnAt) me.warnT = e.prevWarnT ?? -9;
}
function resetWrongWay() {
  A.wrongWay = makeWrongWay();
  const r = A.race, me = r && r.player >= 0 ? r.karts[r.player] : null;
  for (let i = A._pendingAlerts.length - 1; i >= 0; i--) rollbackAlert(A._pendingAlerts[i], r, me);
  A._pendingAlerts.length = 0;
  A._pendingRivals.length = 0;
  if (A.hud) {
    A.hud.wrongWay = false;
    if (A.hud.el.call.classList.contains('wrongway')) A.hud.clearCall();
  }
}

function captureScroll() {
  return {
    root: sr()?.scrollTop ?? 0,
    sheet: qs('.sheet')?.scrollTop ?? 0,
    grid: qs('.team-grid')?.scrollTop ?? 0,
    info: qs('.team-info')?.scrollTop ?? 0,
  };
}
function activeFocusSel() {
  const e = document.activeElement;
  if (!e || !sr()?.contains(e) || !e.dataset) return null;
  const d = e.dataset;
  if (d.score) return `[data-score="${d.score}"]`;
  if (d.act === 'set' && d.k && d.v) return `[data-k="${d.k}"][data-v="${d.v}"]`;
  if (d.act === 'raceOpt' && d.k && d.v) return `[data-act="raceOpt"][data-k="${d.k}"][data-v="${d.v}"]`;
  if (d.act === 'mirror' && d.v) return `[data-act="mirror"][data-v="${d.v}"]`;
  if (d.act && d.id) return `[data-act="${d.act}"][data-id="${d.id}"]`;
  if (d.act && d.a) return `[data-act="${d.act}"][data-a="${d.a}"]`;
  if (d.act) return `[data-act="${d.act}"]`;
  return null;
}
function makeBookmark(focus) {
  const screen = curS();
  if (!screen) return null;
  return { screen, focus: focus || activeFocusSel(), scroll: captureScroll(), team: A.flow?.team, fact: A.pauseFact, landmark: A.pauseLandmark };
}
function pushBookmark(bm) {
  if (bm && bm.screen) A.navStack.push(bm);
}

const $ = (s) => document.querySelector(s);

// S1-08: after Resume the race waits this long, frozen but in view, with a 3-2-1, so held keys cannot throw the tub into a corner
const RESUME_HOLD = 1.05;

// Classic-script loader: three.js and the asset packs are plain scripts so they also load from file://
// (ES-module imports and fetch() of local files do not). Paths are relative to the built index.html.
export function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src; s.async = false;
    s.onload = () => resolve();
    s.onerror = () => { s.remove(); reject(new Error('could not load ' + src)); };
    document.head.appendChild(s);
  });
}

const motionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
function applyMotion() {
  const s = cfg(), reduced = s.reducedMotion ?? !!motionQuery?.matches;
  if (reduced && !A.reducedMotion) {
    A.fx.clear();
    A.frameEvents.length = 0;
    A.hud.el.item.classList.remove('pop');
    // A retained title tub's previous pose isn't a reduced-motion frame.
    if (A.preview) A.preview.pose = null;
  }
  A.reducedMotion = A.hud.still = reduced;
  document.body.classList.toggle('reduced-motion', reduced);
  setHaptics(s.vibration, reduced);
  A.screens.setMotion(reduced);
}

async function boot() {
    // keeps the touch buttons and the steering pad out of Android's Back-gesture edge strips (CSS --edge-guard)
  document.documentElement.classList.toggle('android', IS_ANDROID);
  await resumeSaves();
  A.save = loadSave(); A.saveProblem = saveProblem(); A.saveError = saveMessage(A.saveProblem);
  const scrApp = {
    save: A.save, onMenu, cup: null,
    get flow() { return A.flow; }, set flow(v) { A.flow = v; },
    get glLost() { return A.glLost; }, get hostHold() { return A.hostHold; },
    detail: () => ({ tier: A.tier, pref: cfg().quality, bootPref: A.bootQuality, govStart: A.governor?.start, govAuto: !!A.governor?.auto, res: A.renderer?.mode || cfg().res, unsaved: !!A.saveProblem, pend: A.savePend || 0 }),
    onArmLeave: (from, to) => { if (actArm?.btn === from && to !== from) disarmAction(false, !!A.screens.pDown); },
    onPtrUp: () => clearDrop(),
    onConfirmUp: () => { if (actArm) actArm.waitUp = false; },
    onDisarm: () => { clearDrop(); disarmAction(); },
  };
  A.screens = new Screens($('#screens'), scrApp);
  A.scores = connectScores(window, A.screens, { hold: setHostHold, isBlocked: () => !!A.glLost });
  A.loading++;
  await loadScript('vendor/three-r186.min.js');
  await loadScript('assets/pack-core.js');
  await loadScript('assets/tracks.js');
  refreshCup();
  A.loading--;
  const T = window.THREE;
  applyInputSettings(cfg());
  // tips name buttons, not keys
  if (window.matchMedia?.('(pointer: coarse)').matches) INPUT.last = 'touch';
  A.loading++;
  await loadPackTextures();
  // the Blender crews: optional (a missing pack or an old browser keeps the crews built in code)
  try { await loadScript('assets/crew.js'); await loadScript('assets/crew-prints.js'); await loadCrew(T); } catch (e) { console.warn(e.message); }
  A.bootQuality = cfg().quality || 'auto';
  A.tier = pickTier(A.bootQuality);
  A.governor = new Governor(A.tier, A.bootQuality === 'auto');
  const TT = TIERS[A.tier];
  A.renderer = new Renderer($('#gl'), { mode: cfg().res, antialias: TT.aa, dprCap: TT.dprCap, sceneScale: TT.sceneScale, ao: !!TT.ao });
  if (TT.shadow) A.renderer.shadow = A.shadow = new SunShadow(T, TT.shadow, TT.shadowR);
  // Set effective tier, context capabilities, material flags, shadow state and sizing before constructing views, FX or world.
  applyTier(A.tier, true);
  A.cam = new ChaseCam(rCam());
  A.footBlobs = new FootBlobs(T);
  A.renderer.scene.add(A.footBlobs.mesh);
  SHADOW_DIR = new T.Vector3();
  A.fx = new Fx(T, A.renderer.scene); A.fx.syncTier(A.tier);
  A.frameEvents = []; A.facts = makeFactDeck(); A.hud = new Hud($('#hud')); A.hud.onFactShown = (text) => A.facts.markShown(text);
  initInput(onKey); initAudio(cfg()); applyMotion();
  motionQuery?.addEventListener ? motionQuery.addEventListener('change', applyMotion) : motionQuery?.addListener?.(applyMotion);
  A.audioState = audioState;
  initTouch($('#touch-steer'), { push: $('#t-push'), brake: $('#t-brake'), hop: $('#t-hop'), item: $('#t-item') });
  $('#t-pause').onclick = () => { if (!A.glLost && !A.hostHold) togglePause(true); };
  A.backGuard = initBackGuard({ live: backGuardLive, caught: backCaught });
  initTouchMode();
  A.hud.el.skipB.onclick = () => skipReady() && skipToResults();
  window.addEventListener('resize', () => { rebaseTouch(); A.renderer.resize(); });
  // three.js re-creates its own resources after a lost context; suspend all live work until restored and resumed deliberately
  $('#gl').addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    A.glLost = true; A.last = 0; A.acc = 0;
    resetWrongWay(); disarmAll(); dropAll(); stopHaptics();
    setAudioHold('gl', true);
    if (A.scene === 'race' && A.race && A.race.phase !== 'done' && !A.paused && !A.testPaused && !A.hostHold) pauseRace();
    showGlNotice('Graphics were interrupted. Waiting for the browser to restore them...');
  });
  $('#gl').addEventListener('webglcontextrestored', () => {
    A.glLost = false; A.last = 0; A.acc = 0; A.lastDraw = -1;
    if (A.hud?.last) A.hud.last.map = '';
    applyMotion();
    A.renderer.onContextRestored();
    applyTier(A.tier, true);
    setAudioHold('gl', false);
    showGlNotice('');
    restorePendingFocus();
  });
  document.addEventListener('visibilitychange', () => document.hidden ? onAway() : onBack());
  window.addEventListener('pagehide', e => { if (!e.persisted) leaveSave(); onAway(); });
  window.addEventListener('pageshow', () => { if (!document.hidden) onBack(); });
  window.addEventListener('blur', () => { disarmAll(); dropAll(); stopHaptics(); if (!A.hostHold) pauseRace(); });
  installHooks(A, { startRace, gotoTitle, setScene, stepOnce, kartEvents, audioFrame, onMenu, perfLab, labStats: () => labStats(T), stepTierDown, setHostHold, dropDrive, backGuard: (o) => A.backGuard.state(o) });
  window.TR_APP = { App: A, KartView, setHostHold, setMirror, worldMat, Geo, pixelText };
  // the finish ceremony and ambient motion
  await loadScript('assets/finale.js').catch((e) => console.warn(e.message));
  // the title screen sits over a slow flyover of the first course
  // a save from before the unlock record keeps everything it had: write that record down now, once
  if (saveGrandfathered()) await withSaveLock(() => persistSave({}));
  await ensureTrack(builtIds()[0] || 'bathhouse-row');
  loadCourse(builtIds()[0] || 'bathhouse-row');
  gotoTitle(); A.loading--; A.ready = true;
  requestAnimationFrame(frame);
}

// P-N02: the on-screen controls show when the main pointer is coarse (a phone or tablet), or after the first touch or pen on a
// laptop or 2-in-1 whose main pointer is a mouse or trackpad. A key press there puts them away again.
function initTouchMode() {
  const coarse = () => !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
  const set = (on) => document.body.classList.toggle('touch-on', on);
  set(coarse());
  window.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch' || e.pointerType === 'pen') { INPUT.last = 'touch'; INPUT.padIndex = null; set(true); } }, true);
  window.addEventListener('keydown', () => { if (!coarse()) set(false); }, true);
}

function applyInputSettings(s) {
  INPUT.autoPush = !!s.autoPush; INPUT.steerAssist = !!s.steerAssist;
  document.body.classList.toggle('lefty', !!s.lefty);
  setBindings(s.keys);
  document.documentElement.style.setProperty('--hud-user', s.hudScale || 1);
}

// tips and the key screen: assets/teach.js, loaded when first needed
function cachedLoad(src, ok, init) {
  let d, q;
  const chk = (a) => { if (!ok(a)) throw Error(src); init?.(); return true; };
  return (a) => d && ok(a) ? (init?.(), Promise.resolve(true)) : (d = 0, q ? q.then(() => chk(a)) : (A.loading++, q = loadScript(src).then(() => (d = 1, chk(a))).catch((e) => { d = 0; console.warn(e.message); throw e; }).finally(() => { q = 0; A.loading--; })));
}
export const ensureTeach = cachedLoad('assets/teach.js', () => !!(tch()?.controlsHtml && tch()?.capture && tch()?.tipStart),
  () => { tch().api ||= { get: getBindings, set: setBindings, save: k => setPreferences({ keys: k }), keyName, formatKeys, canSkipTipCode, tipSkipHint, skipCode: TIP_SKIP_CODE }; });
const controlsScreen = (d = {}) => { A.capture = d.capture || null; show('controls', d); };

function showGlNotice(text) {
  const e = $('#boot-error'), m = $('#boot-error-msg'), b = $('#boot-error-reload');
  if (!e) return;
  if (m) m.textContent = text; else e.textContent = text;
  if (b) b.onclick = () => location.reload();
  e.hidden = !text;
  if (text && b && !A.hostHold) {
    if (!A.pendingFocus && document.activeElement && document.activeElement !== b && sr()?.contains(document.activeElement)) A.pendingFocus = document.activeElement;
    foc(b);
  }
}

// What the player is told when progress cannot be kept, by cause.
function saveMessage(problem) {
  if (problem === 'changed') return 'Saved data changed in another tab. Reload to use that progress.';
  if (problem === 'newer') return 'This visit is not being saved, because your saved data comes from a newer version of the game. It is left as it is, and will be there when you play that version again.';
  if (problem === 'damaged') return 'Your saved data is damaged and cannot be read, so changes are kept in this tab only. Use Reset saved data to start fresh; a copy of the old data is kept.';
  if (problem) return 'Saving is blocked in this browser, so changes are kept in this tab only. Allow site data for this page (or leave private browsing) and try again.';
  return '';
}

// S2-29: Esc and P pause or resume a race that is running or paused. On results, standings, Settings or Help they are
// not the race's: Esc reaches the menu's Back, as Backspace and the pad's B do.
const pauseKeyLive = () => A.scene === 'race' && !!A.race && A.race.phase !== 'done' && (!curS() || curS() === 'pause');

function onKey(e) {
  if (A.glLost || A.hostHold) return true;
  const c = curS();
  if (e.repeat && (e.code === 'Escape' || e.code === 'Backspace' || (c && /^(Enter|NumpadEnter|Space)$/.test(e.code)))) return true;
  if ((e.code === 'Escape' || e.code === 'Backspace') && !e.repeat) {
    if (arm) { A.screens.intent('back'); disarmResetSave(true); return true; }
    const armedBtn = actArm?.btn;
    if (disarmAction(true)) { A.screens.intent('back', armedBtn); return true; }
  }
  if (A.capture && c === 'controls' && tch()) {
    const cap = A.capture;
    return tch().capture(e, cap, (d = {}) => {
      controlsScreen(d);
      const btn = qs(`[data-a="${d.capture || d.focus || cap}"]`);
      A.screens.intent(d.capture ? 'refuse' : e.code === 'Escape' ? 'back' : 'accept', btn);
    });
  }
  if (c && !e.altKey && !e.metaKey && !e.ctrlKey) {
    const ae = document.activeElement;
    const onReadRegion = !!(ae && (ae.dataset?.readRegion != null || ae.getAttribute?.('role') === 'region'));
    const page = /^Page(Up|Down)$/.test(e.code);
    const endKey = e.code === 'Home' || e.code === 'End';
    const readArrow = READING_SCREENS.has(c) && /^Arrow(Up|Down)$/.test(e.code);
    if (page || endKey || readArrow) {
      // Let native browser scrolling move a focused reading region without preventing default.
      if (onReadRegion) return false;
      const box = qs('.sheet,.team-info'), pane = box?.clientHeight ? box : qs('.panel');
      if (pane && pane.scrollHeight > pane.clientHeight) {
        if (endKey) pane.scrollTop = e.code === 'Home' ? 0 : pane.scrollHeight;
        else pane.scrollBy(0, (e.code.endsWith('Up') ? -1 : 1) * (page ? max(48, Math.round(0.85 * pane.clientHeight)) : 56));
        return true;
      }
      if (readArrow) return false;
    }
  }
  if (A.scene === 'race' && !c && !A.paused && !(A.resumeT > 0) && !e.repeat && canSkipTipCode(e.code) && tch()?.tipVisible?.()) {
    tch().tipSkip();
    return true;
  }
  if (skipReady() && !e.repeat && (e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'Space')) { skipToResults(); return true; }
  if (pauseKeyLive() && (e.code === 'Escape' || e.code === 'KeyP')) { if (!e.repeat) togglePause(); return true; }
  return false;
}

// S1-07: once the player is over the line and the rest of the field is still coming in, Enter, Space, the pad's A or a tap on the
// prompt goes straight to the results. It waits SKIP_GRACE seconds after the line, so a key still being pressed as the tub
// crosses cannot skip the finish, and the prompt only shows when the wait is a real one (the field is usually in within two seconds).
const SKIP_GRACE = 2;
function skipReady() {
  const r = A.race, me = r && r.player >= 0 ? r.karts[r.player] : null;
  return !!me && !A.skipped && A.scene === 'race' && r.phase === 'race' && me.finished && !r.stepExtra && !A.raceOpts.autoplay && !A.paused && !A.screens.cur && r.time - me.finishT >= SKIP_GRACE;
}
function skipToResults() {
  A.skipped = true;
  if (A.race.mode === 'gp') return;
  finishRace(A.race, A.track);
  settleRace(A.race);
}
// the prompt names the key of the device in use
function skipPrompt() {
  const on = skipReady();
  A.hud.skip(on ? (INPUT.last === 'touch' ? 'Tap for results' : INPUT.last === 'gamepad' ? 'A: results' : 'Enter: results') : '');
}

// S2-08 / W5-S4-02: a locked card answers right beside the chosen control; role=status has it announced
function menuNote(text, target = null) {
  const panel = qs('.panel');
  if (!panel) return;
  let p = qs('[data-menu-note]') || el('p', 'unlock menu-note', '', { id: 'menu-note', 'data-menu-note': '', role: 'status' });
  p.textContent = text;
  const box = panel.querySelector('.team-info,.sheet');
  if (target && panel.contains(target)) {
    const ti = target.closest('.team-grid') && panel.querySelector('.team-info');
    const row = !ti && target.closest('.mirror-row,.card-row');
    if (ti) ti.prepend(p);
    else if (row) row.after(p);
    else if (target.closest('.menu')) target.after(p);
    else if (box) box.prepend(p); else panel.append(p);
    target.setAttribute('aria-describedby', 'menu-note');
    if (document.activeElement !== target) foc(target);
  } else if (box) box.prepend(p); else panel.append(p);
  p.scrollIntoView?.({ block: 'nearest' });
}

// Course packs (and the texture/model packs they use) load on demand as classic scripts.
const MKEY = { row: 'fordyce', downtown: 'medical-arts', mountain: 'hs-tower' }, ldP = new Set(), pdP = new Map();
function ensurePack(n, ok, after) {
  if (ldP.has(n) && (!ok || ok())) return Promise.resolve();
  ldP.delete(n);
  return pdP.get(n) || (pdP.set(n, loadScript(`assets/${n}.js`).then(() => { after?.(); if (ok && !ok()) throw Error(n); ldP.add(n); }).finally(() => pdP.delete(n))), pdP.get(n));
}
// The par ghosts (Time Trial targets) load the first time Time Trial needs them; without them there are no medals.
const parOk = (id) => { const p = parOf(id); return !!(p && p.total > 0 && p.lap > 0); };
export const ensurePar = cachedLoad('assets/par-ghosts.js', (id) => id ? parOk(id) : builtCourses().length > 0 && builtCourses().every((c) => parOk(c.id)));
export async function ensureTrack(id) {
  A.loading++;
  try {
    if (!trackData(id)) await ensurePack('track-' + id, () => !!trackData(id));
    const t = TRACK_BY_ID[id] || {};
    for (const k of [t.tex, t.tex2]) if (k) await ensurePack('pack-' + k, () => !!window.TR_PACKS?.[k]);
    for (const m of [].concat(t.models || [])) await ensurePack('models-' + m, MKEY[m] ? () => hasModel(MKEY[m]) : () => !!Object.keys(window.TR_MODELS2 || {}).length, () => decodeModelPack(m));
    await loadPackTextures();
  } finally { A.loading--; }
}

let txQ = 0, txA = null, arm = null, sn = null, fail = null;
const live = (id) => id === txQ, foc = (e) => e?.focus({ preventScroll: true }), sr = () => A.screens?.root, qs = (s) => sr()?.querySelector(s), curS = () => A.screens?.cur, show = (n, d) => A.screens.show(n, d), fl = (...a) => A.hud.flash(...a), tch = () => window.TR_TEACH;
const host = () => qs('.sheet,.team-grid,.title-wrap .menu') || sr()?.firstElementChild || sr();
const el = (t, c, txt, a, fn) => { const e = document.createElement(t); if (c) e.className = c; if (txt) e.textContent = txt; for (const k in a) e.setAttribute(k, a[k]); if (fn) { e.type = 'button'; e.onclick = fn; } return e; };
const mk = (t, a, fn, c = '') => el('button', c ? 'mbtn ' + c : 'mbtn', t, a, fn);
const beg = () => { const tx = { id: ++txQ, d: 0, localOnly: !!A.debugAction }; txA = tx; A.loading++; sr()?.firstElementChild?.setAttribute('aria-busy', 'true'); return tx; };
const end = (tx) => { if (!tx || tx.d) return; tx.d = 1; A.loading = max(0, A.loading - 1); if (txA === tx) { txA = null; sr()?.firstElementChild?.removeAttribute('aria-busy'); } };
const cancelTx = () => { txQ++; end(txA); A.transition = null; };
const clrErr = () => { fail = null; qs('[data-load-error]')?.remove(); };
function errUI(f, d, retry) {
  fail = retry;
  if (!sr() || !curS()) return;
  qs('[data-load-error]')?.remove();
  const b = el('div', 'sub long ui-status ui-danger', '', { 'data-load-error': '', role: 'alert' }), a = el('div', 'status-actions');
  const r = mk('Retry', { 'data-act': 'retryLoad', 'data-load-retry': '' }, () => (A.screens.intent('accept', r), onMenu('retryLoad')));
  a.append(r);
  if (!qs('[data-back],[data-act="quitCup"],[data-act="quit"]')) {
    const bk = mk('Back', { 'data-act': 'back', 'data-back': '' }, () => (A.screens.intent('back', bk), onMenu('back')), 'ui-util');
    a.append(bk);
  }
  b.append(el('span', '', `${f} could not be loaded. ${d}`, { 'data-load-msg': '' }), a);
  host().prepend(b); b.scrollIntoView?.({ block: 'nearest' }); foc(r);
}

function courseEnv(json, tier) {
  const tr = TIERS[tier] || TIERS.medium, env = { ...(json?.env || {}), boards: tr.boards, kit: tier !== 'low', shadowCrowd: !!tr.shadowCrowd };
  const f = env.fog || [90, 330];
  env.fog = [min(f[0], tr.fogFar * 0.4), min(f[1], tr.fogFar)];
  return env;
}

export function loadCourse(id) {
    applyTier(A.tier);
  const variant = matVariantKey();
  if (A.track && A.track.id === id && A.worldTier === A.tier && A.world?.userData?.variant === variant) {
    A.renderer.setEnv(courseEnv(A.track.json, A.tier));
    return A.track;
  }
  const json = trackData(id);
  if (!json) throw new Error('track data missing: ' + id);
  const T = window.THREE, sc = A.renderer.scene;
  if (A.world) { sc.remove(A.world); disposeTree(A.world); }
  if (A.sky) { sc.remove(A.sky); disposeTree(A.sky); }
  A.track = new Track(json);
  const env = courseEnv(json, A.tier);
  A.renderer.setEnv(env); A.world = buildTrackWorld(T, A.track, env); A.worldTier = A.tier; A.builtTier = A.tier;
  A.world.userData.tier = A.tier; A.world.userData.variant = variant;
  // Hot Springs Mountain rises right behind Bathhouse Row: a peak in the ridge ring toward the Row's bathhouses
  const row = (json.landmarks || []).filter((l) => /fordyce|quapaw|buckstaff|maurice|hale|superior|lamar|ozark/.test(l.id));
  if (row.length >= 3) {
    // the mountain lies behind the Row: the mean direction from the road out to each bathhouse
    let dx = 0, dz = 0;
    for (const l of row) { const ls = l.s ?? l.at * A.track.length, q = A.track.point(ls, l.d || 0), o = A.track.point(ls, 0), m = hypot(q.x - o.x, q.z - o.z) || 1; dx += (q.x - o.x) / m; dz += (q.z - o.z) / m; }
    // a broad summit with two shoulders, so it reads as a mountain behind the Row rather than one wall
    const az = atan2(dx, dz); env.peaks = [[az, 0.55, 70], [az - 0.7, 0.4, 38], [az + 0.75, 0.45, 44]];
  }
  A.sky = buildSky(T, env);
  // keep the sky inside the far plane (Low's shorter fog pulls the far plane in; a clipped dome shows as a disc)
  A.sky.scale.setScalar(min(1, (rCam().far - 15) / 400));
  sc.add(A.sky); sc.add(A.world); A.hud.setTrack(A.track); placeLandmarks(A.track, A.world);
  return A.track;
}

// Hero landmarks (Blender models) stand beside the road with their facade (+Z) facing it. Models that carry their own
// window panels skip the painted facade, whose windows would show beside them out of register.
const MODELLED_WINDOWS = new Set(['arlington']);
function placeLandmarks(track, world) {
  for (const lm of track.json.landmarks || []) {
    if (!hasModel(lm.model)) continue;
    A.loading++;
    loadModel(lm.model, { facades: MODELLED_WINDOWS.has(lm.model) ? null : lm.facades, wallTint: lm.wallTint }).then((tpl) => {
      if (A.world !== world) return;
      // how far the model reaches behind its front wall and in front of it (stairs, an arcaded base)
      if (tpl.userData.depth == null) { const bb = new window.THREE.Box3().setFromObject(tpl); tpl.userData.depth = max(0, -bb.min.z); tpl.userData.fwd = max(0, bb.max.z); }
      const q = landmarkPose(track, lm, tpl.userData), g = cloneModel(tpl, q.x, q.y, q.z, q.yaw, q.scale);
      g.name = 'landmark:' + lm.id; world.add(g);
    }).catch((e) => console.warn(e.message)).finally(() => { A.loading--; });
  }
}

function clearKarts() {
  const sc = A.renderer.scene;
  for (const v of A.views) { sc.remove(v.mesh); sc.remove(v.shadow); v.dispose(); }
  A.views = [];
  if (A.footBlobs) A.footBlobs.set([]);
}

function clearGhosts() {
  const sc = A.renderer.scene;
  if (A.ghostView) { sc.remove(A.ghostView.mesh); A.ghostView.dispose(); A.ghostView = null; }
  if (A.parView) { sc.remove(A.parView.mesh); A.parView.dispose(); A.parView = null; }
  A.ghost = A.par = null;
}

// Today's date key (local), or the one a test set; and the Daily Race for it
const today = () => A.dateOverride || dateKey();
const dailyToday = () => dailyPlan(today(), builtCourses().map((c) => c.id));

// Mirror: a course raced flipped left for right. The sim is untouched (so every time and ghost still counts); the picture is
// flipped, and the steering, sound panning and minimap are flipped with it. Only when the mirror unlock is earned.
const mirrorOn = () => A.save.unlocked.mirror === true && cfg().mirror === true;
function setMirror(on) {
  A.mirror = !!on;
  $('#gl').style.transform = on ? 'scaleX(-1)' : '';
  A.hud.setMirror(!!on);
}

// The class the player last chose, or Soak when that class is not open to them (a hand-edited save, say).
const lastClass = () => (CLASSES[A.save.lastClass] && A.save.unlocked.classes.includes(A.save.lastClass) ? A.save.lastClass : 'soak');
// opts: { track, team, classId, laps, seed, mode, noItems, paused, autoplay }
// The governor found the frames slow: what a lower tier takes away goes at once, the rest from the next race.
function applyTier(tier, forceResize = false) {
    A.tier = TIERS[tier] ? tier : 'medium';
  const TT = TIERS[A.tier];
  if (!TT.ao && A.renderer?.ssao) { A.renderer.ssao.dispose(); A.renderer.ssao = null; }
  if (A.renderer) {
    A.renderer.dprCap = TT.dprCap;
    A.renderer.sceneScale = TT.sceneScale;
    A.renderer.resize(forceResize);
  }
  const hasMSAA = !!A.renderer?.hasMSAA;
  setLite(A.tier === 'low');
  setBevel(A.tier !== 'low');
  setAlphaCoverage(!!(TT.aa && hasMSAA));
  const on = !!TT.shadow;
  setShadowDefault(on);
  if (A.shadow) {
    if (on && A.shadow.setConfig) A.shadow.setConfig(TT.shadow, TT.shadowR);
    A.shadow.setEnabled(on);
    A.shadow.skip = TT.shadowCrowd ? null : /^crowd$/;
  }
  if (A.renderer) setCrewDetail(A.tier, rCam());
  if (A.fx && A.fx.syncTier) A.fx.syncTier(A.tier);
  A.screens?.setDetail?.();
}

function stepTierDown(down) {
  applyTier(down);
  A.renderer.setEnv(courseEnv(A.track?.json, A.tier));
  if (A.sky) A.sky.scale.setScalar(min(1, (rCam().far - 15) / 400));
}

// The governor stepped down in a race; the scene about to be built goes back up to a tier this visit already had.
function climbTier(tier) {
  applyTier(tier);
}

export async function startRace(opts = {}, tx) {
  tx ||= beg();
  stopCeremonyAudio(); window.TR_FINALE?.endCeremony?.(true);
  const o = { track: 'bathhouse-row', team: availableTeam(A.save, A.save.lastTeam), classId: lastClass(), laps: 3, seed: (Math.random() * 1e9) | 0, mode: 'quick', ...opts };
  if (A.debugAction || tx.localOnly || A.held || (o.daily && A.dateOverride)) o.localOnly = true;
  if (window.__TEST__ && opts.seed == null) o.seed = 7;
  o.mirror = opts.mirror ?? (o.daily ? false : mirrorOn() && o.mode !== 'battle' && o.mode !== 'row');
  // S2-01: first-run tips (not Row, Water Fight or autoplay)
  const tips = !cfg().seenIntro && !o.autoplay && o.mode !== 'row' && o.mode !== 'battle';
  try {
    await ensureTrack(o.track);
    if (live(tx.id) && o.mode === 'timetrial') await ensurePar(o.track);
    if (live(tx.id) && tips) await ensureTeach().catch(() => 0);
    if (!live(tx.id)) return (end(tx), null);
    if (!trackData(o.track)) throw Error('track data missing: ' + o.track);
  } catch (e) {
    const ok = live(tx.id); end(tx);
    if (!ok) return null;
    if (tx.onFail) return (tx.onFail(e), null);
    throw e;
  }
  end(tx); clrErr(); disarmAll(); tx.commit?.(o); A.raceOpts = o; A.pendingFocus = null; A.scores?.clear(); setPreview(null);
  // C4-03: a race that held its frame rate with room to spare lets this scene be built one tier higher
  const up = A.governor.climb((cfg().quality || 'auto') === 'auto');
  if (up) climbTier(up);
  A.governor.beginRace();
  // Apply the effective tier before building the world and crews so a mid-race step-down takes full effect.
  applyTier(A.tier);
  const track = loadCourse(o.track), sc = A.renderer.scene, T = window.THREE;
  clearKarts(); clearGhosts(); setMirror(o.mirror); A.builtTier = A.tier;
  const count = o.mode === 'timetrial' ? 1 : (o.count ?? 8);
  if (o.mode === 'battle') A.race = makeBattle(track, { human: o.team, seed: o.seed, classId: o.classId, autoplay: o.autoplay, count: o.count });
  else if (o.mode === 'row') A.race = makeHeat(track, { teams: o.heatTeams, human: o.team, seed: o.seed, stops: o.stops, tasks: o.tasks, label: o.label, round: o.round, exhibition: o.exhibition, autoplay: o.autoplay, classId: o.classId });
  else A.race = makeRace(track, { laps: o.laps, classId: o.classId, player: o.team, seed: o.seed, mode: o.mode, noItems: o.noItems ?? o.mode === 'timetrial', count, autoplay: o.autoplay, rivals: o.rivals, order: o.order });
  // dusk and sunset courses: a fill lifts the crews off the darker road
  const dusk = /dusk|sunset/.test(track.json?.env?.time || '');
  A.views = A.race.karts.map((k, i) => {
    const v = new KartView(T, k.team, { hero: i === A.race.player });
    v.mat.uniforms.uFill.value = dusk ? 0.32 : 0;
    if (dusk) v.mat.uniforms.uRim.value = 0.6;
    sc.add(v.shadow); sc.add(v.mesh);
    return v;
  });
  if (A.race.player >= 0 && A.views.length > 1) {
    A.views[A.race.player].showMarker(A.race.karts[A.race.player].team);
    A.views.forEach((v, i) => { if (i !== A.race.player) v.showRing(A.race.karts[i].team, true, dusk); });
  } else if (A.race.player >= 0 && A.views[A.race.player]) {
    A.views[A.race.player].showCharge();
  }
  A.prev = A.race.karts.map(poseOf); A.fx.setRace(A.race, track, A.world?.userData?.supportAt); A.fx.clear(); A.frameEvents.length = 0;
  A.hud.last.map = '';
  if (A.world) clearAround(A.world, A.fx.booths);
  // Time Trial: record this run; race the saved best as a see-through ghost
  A.rec = A.trialResult = A.dailyResult = null; A.newRecord = false;
  const mt = o.mode === 'timetrial' && medalTargets(o.track), par0 = o.mode === 'timetrial' ? parOf(o.track) : null;
  A.hud.setPar(mt ? mt.gold : null, par0 ? par0.total : null);
  if (o.mode === 'timetrial') {
    A.rec = makeRecorder();
    const g = A.save.ghosts[o.track];
    if (g) { try { A.ghost = unpackGhost(g); A.ghostView = new KartView(T, g.team, { ghost: true }); sc.add(A.ghostView.mesh); } catch { A.ghost = null; } }
    // the staff ghost (par): the first target, with a gold marker over it so it reads apart from the player's own ghost
    const par = parOf(o.track);
    if (par) {
      try {
        A.par = unpackPar(par, (x, z, h) => track.surface(x, z, h));
        A.parView = new KartView(T, par.team, { ghost: true });
        const gemGeo = tagOwner(new T.ConeGeometry(0.17, 0.28, 4).rotateX(Math.PI), OWNERS.VIEW);
        const gemMat = tagOwner(new T.MeshBasicMaterial({ color: 0xF2C230, fog: false }), OWNERS.VIEW);
        const gem = new T.Mesh(gemGeo, gemMat);
        gem.position.set(0, 2.2, 0); A.parView.mesh.add(gem); sc.add(A.parView.mesh);
      } catch { A.par = A.parView = null; }
    }
  }
  A.cam.snap(); A.acc = 0; clrBuf(); releaseTouch();
  A.paused = A.skipped = A._resultsShown = A._dryShown = A._lowShown = A._under10 = false; A._under10At = -9; A.resumeT = 0; A.testPaused = !!o.paused; A.navStack = [];
  setScene('race'); A.screens.hide(); setMuffle(false); setResolution(null); setIntensity(startIntensity(A.race)); setMusicPhase('grid', true); playScene(sceneFor(o));
  playTheme(o.mode === 'row' || o.mode === 'battle' ? 'march' : trackData(o.track)?.env?.music || (TRACK_BY_ID[o.track]?.cup === 'ouachita' ? 'grass' : 'rag'), true);
  document.body.classList.add('racing'); A.hud.root.classList.add('on'); A.hud.clearCall(); resetWrongWay(); $('#touch').style.display = '';
  const f0 = A.facts.start(o.track, !o.autoplay && o.mode !== 'battle');
  A.pauseFact = null; A.pauseLandmark = '';
  A.hud.last = {}; A.hud.fact = o.autoplay ? '' : o.mode === 'battle' ? BATTLE_GOAL.t : (f0?.t || '');
  A.hud.lmT = 0; A.hud.el.lm.classList.remove('show'); A.lmSeen = new Set(); A.lmS = null;
  if (tch()) {
    if (tips && tch().api) tch().tipStart(A.hud, () => setPreferences({ seenIntro: true }), { seen: cfg().seenTips || [], onProgress: (seenTips) => setPreferences({ seenTips }) });
    else tch().tipStop();
  }
  return A.race;
}

// Perf lab (tools/perf-gpu.mjs --scenes=lab): a real-time AI race with synthetic brick crews at a chosen detail
// level and an optional instanced brick crowd. opts: { lod, tubs, crowd, crowdLod, boards, track }
async function perfLab(o = {}) {
  await startRace({ track: o.track || 'bathhouse-row', team: 'engine-six', seed: 3, autoplay: true, count: o.tubs ?? 8, mode: 'quick' });
  const THREE = window.THREE, out = { tubTris: null, crowdTris: 0 };
  if (o.lod != null) {
    const geo = tagOwner(labKartGeo(THREE, o.lod), OWNERS.VIEW);
    for (const v of A.views) {
      disposeOnce(v.near); disposeOnce(v.farGeo);
      v.near = v.farGeo = v.mesh.geometry = geo;
      if (v.mesh.userData) v.mesh.userData.depthGeo = geo;
    }
    out.tubTris = geo.attributes.position.count / 3;
  }
  if (o.crowd) { const c = labCrowd(THREE, A.track, o.crowd, o.crowdLod ?? 1); tagOwner(c.mesh.geometry, OWNERS.SCENE); tagOwner(c.mesh.material, OWNERS.SCENE); A.world.add(c.mesh); out.crowdTris = c.tris; }
  if (o.boards === false) A.world.children.forEach((m) => { if (m.name.startsWith('boards:')) m.visible = false; });
  return out;
}

function poseOf(k) { return { x: k.x, y: k.y, z: k.z, yaw: k.yaw }; }

function setScene(name) { A.scene = name; document.body.dataset.scene = name; }

function gotoTitle() {
  cancelTx(); clrErr(); disarmAll(); resetWrongWay(); dropDrive(); stopHaptics(); stopCeremonyAudio();
  A.navStack = [];
  A.pendingFocus = null;
  A.scores?.clear();
  if (A.backGuard) A.backGuard.disarm();
  window.TR_FINALE?.endCeremony?.(true);
  clearKarts();
  clearGhosts();
  if (A.fx) A.fx.clearRace();
  A.frameEvents.length = 0;
  A.rec = null;
  A.race = null;
  A.newRecord = false; A.trialResult = null; A.dailyResult = null; A.skipped = false;
  A.facts?.clear(); A.pauseFact = null; A.pauseLandmark = '';
  A.paused = false; A.resumeT = 0; setMuffle(false);
  setScene('title');
  setMirror(false);
  if (tch()) tch().tipStop();
  document.body.classList.remove('racing');
  A.hud.root.classList.remove('on');
  A.titleTeam = null; titleTub();
  refreshCup();
  show('title'); showSaveStatus();
  setResolution(null); setIntensity(0); setMusicPhase('idle', true);
  playScene('town');
  playTheme('title');
}

// S2-24: the title's flyover carries a turning tub (a team the player has open, a different one each visit), so the first
// screen shows the game's hook: bathtubs pushed by crews. Going back to the title keeps the one already there.
function titleTub() {
  const open = TEAMS.filter((t) => t.unlocked || A.save.unlocked.teams.includes(t.id));
  if (!open.some((t) => t.id === A.titleTeam)) A.titleTeam = open[floor(Math.random() * open.length)].id;
  setPreview(A.titleTeam);
}

// The place a race is heard in: the plaza for the Water Fight, the mountain for the Ouachita cup, downtown otherwise.
function sceneFor(o) {
  const tr = TRACK_BY_ID[o.track] || {};
  return o.mode === 'battle' || tr.arena ? 'plaza' : tr.cup === 'ouachita' ? 'mountain' : 'town';
}

// Per-frame sound for a race: the player's tub, then the rivals placed by where the camera points.
function audioFrame(r, dt, live) {
  const me = r.player >= 0 ? r.karts[r.player] : null;
  tubLoop(me, dt, live && !me?.out && !me?.finished && r.phase !== 'done');
  syncListener(cameraBearing(rCam(), A.cam?.yaw || 0));
  rivalLoop(me, r.battle ? r.karts.filter(k => !k.out) : r.karts, live && r.phase === 'race', dt);
}

// A live race stops when the player leaves the page (tab switch, phone call, window blur); they resume it from the pause screen.
function pauseRace() {
  if (A.scene === 'race' && A.race && A.race.phase !== 'done') {
    if (!A.paused) togglePause(true);
    else dropDrive();
  }
}
function restorePendingFocus() {
  const el = A.pendingFocus;
  if (!el || A.hostHold || A.glLost || document.hidden) return;
  A.pendingFocus = null;
  if (el.isConnected && typeof el.focus === 'function') foc(el);
}
function onAway() { resetWrongWay(); disarmAll(); dropAll(); if (!A.hostHold) pauseRace(); stopHaptics(); suspendAudio(); A.last = 0; A.acc = 0; }
function onBack() { if (document.hidden) return; A.last = 0; A.acc = 0; A.lastDraw = -1; applyMotion(); resumeAudio(); restorePendingFocus(); }

// Independent hold for a mounted host/portal modal (W2-B18): freezes clocks, simulation, inputs and audio without
// disturbing Pause, glLost or screen state, and restores invoker focus on release.
export function setHostHold(on, invoker) {
  const next = !!on;
  if (A.hostHold === next) return;
  A.hostHold = next;
  if (next) {
    A.hostFocus = invoker || document.activeElement || null;
    A.pendingFocus = null;
    A.acc = 0; A.last = 0;
    resetWrongWay(); disarmAll(); dropAll(); stopHaptics();
    setAudioHold('host', true);
  } else {
    A.last = 0; A.acc = 0; A.lastDraw = -1;
    dropAll();
    setAudioHold('host', false);
    window.TR_FINALE?.refitPodium?.();
    const el = A.hostFocus; A.hostFocus = null;
    if (el && el.isConnected && typeof el.focus === 'function') {
      if (!A.glLost && !document.hidden) foc(el);
      else A.pendingFocus = el;
    }
  }
}

// Android Back guard (ui/backguard.js): live from the countdown until the player's tub is over the line. The finish, the results
// and the title are not guarded, so Back leaves them at once.
function backGuardLive() {
  const r = A.race, me = r && r.player >= 0 ? r.karts[r.player] : null;
  return A.scene === 'race' && !!me && r.phase !== 'done' && !me.finished;
}
// One stray Back was caught. Settings, How to play or Controls opened from the pause menu go back to it (the screen's own
// Back); otherwise the race pauses (or stays paused: the pause menu's Back is Resume, which would restart a race the player
// may be trying to leave) and the pause menu says how to leave. The next Back leaves the page.
function backCaught() {
  disarmAll();
  dropAll();
  if (!backGuardLive()) return;
  const cur = A.screens.cur;
  if (cur && cur !== 'pause') { const b = A.screens.root.querySelector('[data-back]'); if (b) b.click(); return; }
  if (!A.paused) togglePause(true);
  if (A.screens.cur === 'pause') menuNote('Go back again to leave the race.');
}

// The Resume hold: the sim stands still, the camera and HUD live on, a 3-2-1 shows, and any key pressed meanwhile is forgotten.
function resumeCountdown(dt) {
  A.resumeT = max(0, A.resumeT - dt);
  dropDrive();
  const n = Math.ceil(A.resumeT / (RESUME_HOLD / 3) - 1e-6);
  if (!n && A.hud.el.call.classList.contains('resuming')) { A.hud.clearCall(true); A.hud.say('Racing resumed'); }
  if (n > 0 && n !== A.resumeN) { A.resumeN = n; fl('RESUMING ' + n, 'lap resuming', RESUME_HOLD / 3 + 0.05); }
}

function pauseGoalFor(r, o) {
  const cls = CLASSES[r.classId]?.name || CLASSES.soak.name;
  const me = r.player >= 0 ? r.karts[r.player] : null;
  if (r.battle) {
    if (me?.out) return `Water Fight · ${cls} · OUT · Watch to the end for placement points (8 to 1).`;
    const left = r.karts.filter((k) => !k.out).length;
    const secs = max(0, Math.ceil(r.battle.secs - max(0, r.time)));
    return `Water Fight · ${cls} · Survive above 0.2 gal · ${left} left · ${Math.round(me ? me.water.gal : 0)} gal · ${secs}s left · Most water at 150 seconds wins.`;
  }
  if (r.mode === 'row') {
    if (o?.exhibition || !r.row?.stopsOn) return `Battle of the Badge · ${cls} · No judge stops · Finish first with 10+ gal and all 4 items, or DQ.`;
    const total = r.row.stops.length, done = r.row.stops.filter((_, j) => me?.stopDone?.[j]).length, rem = max(0, total - done);
    return `Rules of the Row (${r.row?.label || 'Heat'}) · ${cls} · ${rem} of ${total} judge ${rem === 1 ? 'stop' : 'stops'} left · Finish first with 10+ gal and all 4 items, or DQ.`;
  }
  const lap = max(1, min(r.laps, me?.lap || 1));
  if (r.mode === 'timetrial') {
    const mt = medalTargets(r.trackId), par = parOf(r.trackId);
    const staffNote = par && (!mt || fmtTime(par.total) !== fmtTime(mt.gold)) ? ` · staff ghost ${fmtTime(par.total)}` : '';
    return `Time Trial · ${CLASSES.scald.name} · Lap ${lap}/${r.laps}, no items · Gold ${mt ? fmtTime(mt.gold) : 'target'}${staffNote} (best lap: laps 2–3).`;
  }
  if (o?.daily) return `Daily Race (${o.daily}) · ${cls} · Lap ${lap}/${r.laps} · Local best by place, then time.`;
  if (r.mode === 'gp') return `Grand Prix · ${cls} · Lap ${lap}/${r.laps} · Finish first for 10 pts (+1 Clean bonus with 10+ gal and all 4 items; not DQ).`;
  const isCustom = r.laps !== 3 || !!r.noItems || r.karts.length !== 8;
  return `Quick Race${isCustom ? ' (Custom)' : ''} · ${cls} · Lap ${lap}/${r.laps} · Finish first${r.noItems ? ' (items off)' : ''}; 10+ gal & 4 items earn Clean (bonus badge, not DQ).${isCustom ? ' Custom setup is not kept as a local standard record.' : ''}`;
}

function togglePause(force, fromPad = false) {
  const r = A.race;
  if (A.scene !== 'race' || !r || r.phase === 'done') return;
  const next = force ?? !A.paused;
  if (!next && (A.glLost || A.hostHold)) return;
  disarmAction();
  A.paused = next;
  dropDrive();
  onViewChange(!fromPad);
  if (A.paused) {
    resetWrongWay(); stopHaptics(); A.acc = 0; setMuffle(true);
    if (A.hud.el.call.classList.contains('resuming')) A.hud.clearCall();
    A.resumeT = 0; A.navStack = [];
    const sa = A.screens.app, bMe = r.battle && r.karts[r.player];
    sa.battle = bMe;
    sa.soloTrial = r.mode === 'timetrial';
    sa.battleInfo = r.battle ? { left: r.karts.filter((k) => !k.out).length, gal: bMe ? bMe.water.gal : 0, secs: max(0, Math.ceil(r.battle.secs - max(0, r.time))) } : null;
    sa.pauseGoal = pauseGoalFor(r, A.raceOpts);
    sa.pauseSnap = pauseSnapshot(r, A.raceOpts, A.hud?.last?.warn || '');
    const pf = A.raceOpts?.mode === 'battle' ? { fact: BATTLE_GOAL, landmark: '' } : A.facts.forPause(A.track?.id);
    A.pauseFact = pf.fact; A.pauseLandmark = pf.landmark;
    show('pause', pf);
  } else { A.resumeT = RESUME_HOLD; A.resumeN = 0; A.last = 0; A.screens.hide(); }
}

// courses that are built (data present) in registry order, with card info
function builtCourses() {
  return TRACKS.filter((t) => builtIds().includes(t.id) && !t.arena).map((t) => ({ id: t.id, name: t.name, length: (window.TR_LENGTHS || {})[t.id] || 0, blurb: t.blurb || '', cup: t.cup }));
}

// Menu flow: mode → team → class → cup/course → race. App.flow remembers the choices on the way.
// Adopt preferences from the same fresh merge that will be stored. Quality keeps
// its existing boot/reload semantics; do not rebuild the active race or tier here.
function applyPreferences() {
  const s = cfg();
  pendingSettings(s);
  if (A.renderer && A.renderer.mode !== s.res) A.renderer.setMode(s.res);
  applyInputSettings(s);
  applyMotion();
  setAudio(s);
}
function setPreferences(settings) {
  const intent = { settings };
  A.savePend = (A.savePend || 0) + 1;
  A.saving = queueSave(intent, () => persistSave(intent)).finally(() => { if (!(--A.savePend) && curS() === 'settings') A.screens.setDetail(); });
  applyPreferences();
  return A.saving;
}
let actArm = null, dropNote = null;
const clearDrop = () => { dropNote?.remove(); dropNote = null; };
function disarmAction(rf = false, hold = false) {
  const a = actArm;
  if (!a) return false;
  actArm = null;
  if (a.btn) { delete a.btn.dataset.armed; a.btn.removeAttribute('aria-describedby'); a.btn.textContent = a.label; }
  if (hold && a.note?.isConnected) {
    clearDrop();
    a.note.removeAttribute('id'); a.note.removeAttribute('data-arm-note'); a.note.removeAttribute('role');
    a.note.style.visibility = 'hidden';
    dropNote = a.note;
  } else { clearDrop(); a.note?.remove(); }
  if (rf && a.btn?.isConnected) foc(a.btn);
  return true;
}
const disarmResetSave = (rf = false) => { const a = arm; if (a) { arm = null; a.r?.(rf); } };
const disarmAll = () => { disarmResetSave(); clearDrop(); disarmAction(); };
function tryArm(act) {
  const r = A.race, me = r && r.player >= 0 ? r.karts[r.player] : null;
  const spec = armSpec(act, {
    screen: curS(), mode: r?.mode, phase: r?.phase, daily: !!A.raceOpts?.daily,
    rowLabel: r?.row?.label, exhibition: !!A.raceOpts?.exhibition, out: !!me?.out,
    hasCup: !!savedCup(), round: A.gp?.round ?? 0, rowNext: qs('[data-act="rowFinal"]') ? 'rowFinal' : '',
  });
  clearDrop();
  if (!spec) { disarmAction(); return false; }
  const b = qs(`[data-act="${act}"]`);
  if (!b) { disarmAction(); return false; }
  if (actArm && actArm.btn === b && actArm.act === act) {
    if (actArm.waitUp) return true;
    disarmAction();
    return false;
  }
  disarmAction();
  const label = b.textContent;
  b.dataset.armed = '1';
  b.textContent = spec.label;
  const note = el('p', 'arm-note', spec.note, { id: 'arm-note', 'data-arm-note': '', role: 'status' });
  b.setAttribute('aria-describedby', 'arm-note');
  const row = b.closest('.menu.row');
  if (row) row.before(note); else b.after(note);
  actArm = { act, btn: b, label, note, waitUp: !!(A.screens?.enterDown || A.screens?.spaceDown) };
  foc(b);
  note.scrollIntoView?.({ block: 'nearest' });
  return true;
}
const focusPanel = () => foc(qs('[autofocus],button:not([data-save-reset]):not([data-save-confirm]):not([data-save-cancel])'));

function renderSaveStatus(focus) {
  const cur = curS(); if (!sr() || !cur) return;
  const old = qs('[data-save-status]'); arm = null;
  if (sn?.s !== cur) sn = null;
  const text = sn ? sn.t : A.saveError;
  if (!text) return (old?.remove(), focus === 'panel' && focusPanel());
  // a newer build's save is explained once: on the first screen, and not again after the player moves on
  if (!sn && A.saveProblem === 'newer') {
    if (A.newerTold || (A.newerScreen && A.newerScreen !== cur)) return (A.newerTold = true, old?.remove());
    A.newerScreen = cur;
  }
  const p = el('p', 'sub long ui-status' + (A.saveProblem === 'damaged' ? ' ui-danger' : ''), '', { 'data-save-status': '', role: 'status' }), sp = el('span', '', text, { 'data-save-text': '' });
  p.append(sp);
  const exp = A.saveProblem === 'damaged' && sn?.ar !== false ? (typeof sn?.exp === 'string' ? sn.exp : damagedSave()) : null;
  let btn;
  if (typeof exp === 'string') {
    p.dataset.saveExpected = exp;
    const clr = () => p.querySelectorAll('.status-actions,button').forEach((e) => e.remove());
    const idle = (rf) => { clr(); sp.textContent = text; btn = mk('Reset saved data', { 'data-save-reset': '' }, () => { if (!arm?.b) { A.screens.intent('accept', btn); armUI(); } }, 'ui-danger'); p.append(' ', btn); if (rf) foc(btn); };
    const armUI = () => {
      clr(); sp.textContent = 'Back up the damaged save and start fresh with this tab’s changes?';
      const ok = mk('Confirm reset', { 'data-save-confirm': '', 'data-armed': '1' }, () => { if (arm?.el === p && !arm.b) { arm.b = 1; A.screens.intent('accept', ok); onMenu('resetSave', { expected: exp }); } }, 'ui-danger');
      const cn = mk('Cancel', { 'data-save-cancel': '' }, () => { A.screens.intent('back', cn); disarmResetSave(true); }, 'ui-util');
      const row = el('span', 'status-actions'); row.append(ok, cn);
      p.append(row); arm = { el: p, exp, b: 0, r: (rf) => p.isConnected && idle(rf) }; foc(ok);
    };
    p.addEventListener('focusout', (e) => { if (arm?.el === p && !arm.b && !p.contains(e.relatedTarget)) disarmResetSave(false); });
    idle(false);
  }
  old ? old.replaceWith(p) : host().appendChild(p);
  focus === 'reset' && btn ? foc(btn) : focus === 'panel' && focusPanel();
}

const RNOTE = {
  repaired: [0, 'Saved data was restored in another tab. Saved progress intact.'],
  removed: [0, 'Damaged save removed in another tab. Tab progress kept.'],
  changed: [1, 'Saved data changed and is still damaged. Review and reset again.'],
  backup: [1, 'Backup failed; nothing was reset. Free storage and try again.'],
  write: [1, 'Could not save reset; damaged data untouched. Try again.'],
};
function persistSave(intent) {
  const isR = !!intent?.reset, res = isR ? resetSave(A.save, intent.expected) : writeSave(A.save, intent);
  applyPreferences();
  const prev = A.saveProblem, cur = curS();
  A.saveProblem = res.stored ? null : res.problem; A.saveError = saveMessage(A.saveProblem);
  if (A.saveProblem === 'newer' && prev !== 'newer') { A.newerTold = false; A.newerScreen = cur || null; }
  refreshCup();
  if (isR) {
    arm = null;
    if (res.stored) { sn = null; qs('[data-save-status]')?.remove(); A.hud && fl('Saved data reset · backup kept', '', 2); focusPanel(); }
    else if (RNOTE[res.reason]) { const [ar, t] = RNOTE[res.reason]; sn = { s: cur, ar: !!ar, exp: ar ? damagedSave() : null, t }; renderSaveStatus(ar ? 'reset' : 'panel'); }
    else { sn = null; renderSaveStatus('panel'); }
    if (cur === 'settings') A.screens.setDetail();
    return res;
  }
  // a newer build's save is explained once by showSaveStatus, not flashed on every change
  if (A.saveError) {
    if (A.saveProblem !== 'newer') fl('Changes not saved · kept in this tab', 'bad', 3);
    if (cur && (qs('[data-save-status]') || A.saveProblem === 'newer')) { sn = null; renderSaveStatus(); }
  } else {
    sn = arm = null; qs('[data-save-status]')?.remove();
    // Retire only our own stale warning; leave later lap/boost callouts intact.
    if (A.hud.el.call.textContent === 'Changes not saved · kept in this tab') fl('Changes saved', '', 1.4);
  }
  if (!txA && (cur === 'courses' || cur === 'cups')) show(cur, (cur === 'courses' ? courseView : cupView)({ keepNotes: true }));
  if (!A.savePend && cur === 'settings') A.screens.setDetail();
  return res;
}
const showSaveStatus = () => { if (curS() && !qs('[data-save-status]') && (A.saveError || sn?.s === curS())) renderSaveStatus(); };

function activeFlow(F = A.flow || {}, trial = F.mode === 'timetrial', pin = false) {
  const st = cfg(), o = {
    classId: trial ? 'scald' : (CLASSES[F.classId] ? F.classId : lastClass()),
    team: availableTeam(A.save, F.team || A.save.lastTeam),
    laps: F.laps ?? st.raceLaps, items: F.items ?? (st.raceItems !== false), rivals: F.rivals ?? st.raceRivals,
    mirror: !!(A.save.unlocked.mirror && (F.mirror ?? st.mirror === true)),
  };
  if (pin) Object.assign(F, o);
  return o;
}
const courseView = (x = {}) => { const F = A.flow || {}, trial = x.trial ?? F.mode === 'timetrial'; return { list: builtCourses(), trial, ...activeFlow(F, trial), ...x }; };
const cupView = (x = {}) => ({ built: builtCourses().map((c) => c.id), ...activeFlow(A.flow, false), ...x });

const ASYNC = /^(nextRace|cup|cupNew|course|dailyGo|rowStart|badge|rowFinal|rowRetry|restart|teamOk|cls|controls|retryLoad)$/;
const STAY = /^(raceOpt|raceSetup|mirror|helpAll|locked|rebind|rebindReset|set|resetSave|fanVote)$/;
const TMSG = 'Medals unavailable until loaded. Retry or go Back.', RMSG = 'Progress intact. Retry or go Back.';

function txGo(load, ok, f, d, retry, tx) {
  tx ||= beg();
  return (A.transition = tx.p = Promise.resolve().then(load).then((v) => live(tx.id) ? (end(tx), clrErr(), ok(v), true) : null)
    .catch(() => { const ok2 = live(tx.id); end(tx); if (ok2) errUI(f, d, retry); return null; }).finally(() => end(tx)));
}
function go(opts, x = {}, tx) {
  dropAll();
  tx ||= beg(); tx.commit = x.commit;
  const f = x.f || TRACK_BY_ID[opts.track]?.name || 'Race', d = x.d || (opts.mode === 'timetrial' ? TMSG : RMSG);
  tx.onFail = () => errUI(f, d, x.retry || (() => go(opts, x)));
  return (A.transition = tx.p = startRace(opts, tx));
}
function ltx(under, after) {
  const p = sr().firstElementChild; const tx = beg();
  const lock = withSaveLock(() => (!live(tx.id) || p !== sr().firstElementChild ? (end(tx), null) : under(tx)));
  A.transition = tx.p = lock.then((st) => (!st || !live(tx.id) ? (end(tx), null) : after(st, tx))).catch(() => (end(tx), null));
  return lock;
}
function teamMode(st, tx) {
  if (st.mode === 'battle') return go({ mode: 'battle', track: 'hill-wheatley', team: st.team, classId: st.classId }, { f: 'Water Fight' }, tx);
  if (st.mode === 'row') {
    const reuse = A.row && A.row.team === st.team && !A.row.heats.length;
    const seed = reuse ? A.row.seed : (window.__TEST__ ? 7 : (Math.random() * 1e9) | 0);
    const b = reuse ? A.row.bracket : makeBracket(TEAMS.find((t) => t.id === st.team).div, st.team, makeRng(seed));
    b.classId = st.classId; b.seed = seed;
    return txGo(() => ensureTrack('bathhouse-row'), () => {
      pushBookmark(st.from);
      A.row = { team: st.team, bracket: b, heats: [], classId: st.classId, seed };
      loadCourse('bathhouse-row');
      show('rowIntro', { team: st.team, classId: st.classId, bracket: b, choosing: true });
    }, 'Rules of the Row', RMSG, () => teamMode(st), tx);
  }
  if (st.mode === 'timetrial') return txGo(() => ensurePar(), () => { pushBookmark(st.from); show('courses', courseView({ trial: true, team: st.team, classId: 'scald' })); }, 'Time Trial par targets', TMSG, () => teamMode(st), tx);
  return (end(tx), Promise.resolve(null));
}
function popNav() {
  const F = A.flow || {};
  A.capture = null;
  if (curS() === 'replaceCup') {
    A.navStack = [];
    titleTub();
    show('title', { focus: '[data-act="continueCup"]', back: true });
    return;
  }
  if (A.navStack.length) {
    const fr = A.navStack.pop();
    if (fr.screen === 'title') { titleTub(); show('title', { focus: fr.focus, scroll: fr.scroll, back: true }); return; }
    if (fr.screen === 'teams') { showTeams(F.team || fr.team, true, { focus: fr.focus || '.tcard.sel', scroll: fr.scroll, back: true }); return; }
    if (fr.screen === 'classes') { show('classes', { focus: F.choice || fr.focus || `[data-id="${F.classId || lastClass()}"]`, scroll: fr.scroll, back: true }); return; }
    if (fr.screen === 'courses') { show('courses', courseView({ focus: fr.focus, scroll: fr.scroll, back: true })); return; }
    if (fr.screen === 'cups') { show('cups', cupView({ focus: fr.focus, scroll: fr.scroll, back: true })); return; }
    if (fr.screen === 'pause') { show('pause', { fact: A.pauseFact ?? fr.fact, landmark: A.pauseLandmark || fr.landmark || '', focus: fr.focus, scroll: fr.scroll, back: true }); return; }
    if (fr.screen === 'settings') { show('settings', { focus: fr.focus, scroll: fr.scroll, back: true }); return; }
    show(fr.screen, { ...(fr.data || {}), focus: fr.focus, scroll: fr.scroll, back: true });
    return;
  }
  if (A.scene === 'race' && A.paused) show('pause', { fact: A.pauseFact, landmark: A.pauseLandmark || '', back: true });
  else if (curS() === 'controls') show('settings', { focus: '[data-act="controls"]', back: true });
  else if (curS() === 'classes' || (curS() === 'courses' && F.mode === 'timetrial')) showTeams(F.team, true, { back: true });
  else if (['courses', 'cups', 'rowIntro'].includes(curS())) show('classes', { focus: F.choice || `[data-id="${F.classId || lastClass()}"]`, back: true });
  else {
    const focus = curS() === 'teams' ? `[data-act="${F.mode}"]` : null;
    titleTub(); show('title', { focus, back: true });
  }
}
function onMenu(act, data = {}, srcEl = null) {
  if (A.hostHold || A.scores?.busy) return;
  if (ASYNC.test(act) && txA) return txA.p;
  if (!ASYNC.test(act) && !STAY.test(act)) { cancelTx(); clrErr(); }
    if (act === 'teamOk') return ltx((tx) => {
    const F = A.flow ||= {}; persistSave({ lastTeam: F.team });
    // A sibling may have replaced this profile since the preview opened.
    if (A.save.lastTeam !== F.team) { end(tx); showTeams(A.save.lastTeam, true); return null; }
    const from = makeBookmark('.tcard.sel');
    if (F.mode === 'timetrial') { activeFlow(F, true, true); return { mode: F.mode, team: F.team, classId: 'scald', from }; }
    end(tx); pushBookmark(from); show('classes', { focus: F.choice || `[data-id="${F.classId || lastClass()}"]` }); return null;
  }, teamMode);
  if (act === 'cls') return ltx((tx) => {
    const F = A.flow ||= {}, cid = data.id;
    if (!CLASSES[cid] || !A.save.unlocked.classes.includes(cid)) return (end(tx), null);
    F.choice = `[data-id="${cid}"]`; F.classId = cid; persistSave({ lastClass: cid });
    if (availableTeam(A.save, F.team) !== F.team) { end(tx); showTeams(A.save.lastTeam, true); return null; }
    const from = makeBookmark(`[data-id="${cid}"]`);
    if (F.mode === 'battle' || F.mode === 'row') return { mode: F.mode, team: F.team, classId: F.classId, from };
    end(tx); pushBookmark(from); activeFlow(F, F.mode === 'timetrial', true);
    if (F.mode === 'gp') show('cups', cupView());
    else show('courses', courseView({ trial: F.mode === 'timetrial' }));
    return null;
  }, teamMode);
  if (act === 'cup' || act === 'cupNew') return ltx((tx) => {
    const F = A.flow ||= {}, cup = CUP_BY_ID[data.id];
    // a cup that is not open (a stale card, a hand-edited choice) is never raced
    if (!cup || !A.save.unlocked.cups.includes(cup.id)) return (end(tx), null);
    // C4-04: a cup that can be continued is only replaced when the player says so
    const kept = savedCup();
    if (kept && (act === 'cup' || !sameCup(kept, F.replace))) { F.replace = kept; end(tx); show('replaceCup', { id: cup.id, keptName: kept.name, done: kept.round + 1, of: kept.tracks.length, newName: cup.name }); return null; }
    const tracks = cup.tracks.filter((tid) => builtIds().includes(tid));
    return tracks.length ? { cup, tracks, kept, ...activeFlow(F, false) } : (end(tx), null);
  }, (st, tx) => go({ mode: 'gp', track: st.tracks[0], team: st.team, classId: st.classId, mirror: st.mirror, seed: (Math.random() * 1e9) | 0 }, {
    f: TRACK_BY_ID[st.tracks[0]]?.name || st.cup.name, d: 'Saved cup intact. Retry or go Back.', retry: () => onMenu(act, data),
    commit() { A.gp = { id: cupId(), expected: st.kept, eligible: true, cup: st.cup.id, name: st.cup.name, tracks: st.tracks, round: 0, table: {} }; (A.flow ||= {}).replace = null; },
  }, tx));
  if (/^(resetSave|trophy)$/.test(act)) {
    const p = sr().firstElementChild, req = txQ;
    return withSaveLock(() => { if (req === txQ && p === sr().firstElementChild) selectMenu(act, data, srcEl); });
  }
  return selectMenu(act, data, srcEl);
}
function selectMenu(act, data = {}, srcEl = null) {
  const s = A.save, F = A.flow ||= {}, sa = A.screens.app;
  if (actArm && actArm.act !== act) disarmAction();
  switch (act) {
    case 'retryLoad': fail?.(); break;
    case 'battle': case 'row': pushBookmark(makeBookmark(`[data-act="${act}"]`)); A.row = null; A.flow = { mode: act, team: s.lastTeam, classId: lastClass() }; showTeams(s.lastTeam); break;
    case 'rowStart': go({ mode: 'row', track: 'bathhouse-row', team: F.team, heatTeams: A.row.bracket.semis.find((p) => p.includes(F.team)), tasks: A.row.bracket.tasks, label: 'Semifinal', round: 'semifinal', classId: A.row.classId || F.classId, seed: A.row.seed }, { f: 'Rules of the Row' }); break;
    case 'badge': go({ mode: 'row', track: 'bathhouse-row', team: BADGE_TEAMS.includes(F.team) ? F.team : 'engine-six', heatTeams: BADGE_TEAMS, stops: false, label: 'Battle of the Badge', exhibition: true, classId: A.row?.classId || F.classId }, { f: 'Battle of the Badge' }); break;
    case 'rowIntroBack': A.scores?.clear(); show('rowIntro', { team: F.team, classId: A.row?.classId || F.classId, bracket: A.row.bracket, choosing: !A.row?.heats?.length }); break;
    case 'rowFinal': go({ mode: 'row', track: 'bathhouse-row', team: F.team, heatTeams: A.row.bracket.final, tasks: A.row.bracket.tasks, label: 'Final', round: 'final', classId: A.row.classId || F.classId, seed: (A.row.seed ?? 7) + 23 }, { f: 'Rules of the Row Final' }); break;
    case 'rowAwards': showRowAwards(); break;
    case 'rowRetry': {
      const R = A.row, prev = A.race;
      go({ ...A.raceOpts }, { f: 'Rules of the Row', commit() {
        const i = R.heats.indexOf(prev); if (i >= 0) R.heats.length = i;
        if (prev?.row?.label === 'Semifinal') R.bracket.final = null; R.bracket.champion = null;
      } });
      break;
    }
    case 'fanVote': A.row.vote = data.id; showRowAwards(); qs('[data-act="fanVote"][aria-pressed="true"]')?.focus(); break;
    case 'gp': case 'quick': case 'timetrial': pushBookmark(makeBookmark(`[data-act="${act}"]`)); A.flow = { mode: act, team: s.lastTeam, classId: act === 'timetrial' ? 'scald' : lastClass() }; sa.setupOpen = null; showTeams(s.lastTeam); break;
    case 'daily': pushBookmark(makeBookmark('[data-act="daily"]')); show('daily', dailyView()); break;
    case 'dailyGo': {
      const p = A.dailyOffer;
      if (!p || p.date !== today()) { show('daily', { ...dailyView(), changed: true }); break; }
      go({ mode: 'quick', count: 8, track: p.track, team: p.team, classId: p.classId, laps: p.laps, seed: p.seed, daily: p.date }, { commit() { A.dailyOffer = null; } });
      break;
    }
    case 'records': pushBookmark(makeBookmark('[data-act="records"]')); show('records', recordsView()); break;
    case 'team': showTeams(data.id); break;
    case 'course': {
      // P-N06: the Quick Race setup (pinned from active flow, immune to sibling preference writes)
      const q = activeFlow(F);
      go(F.mode === 'timetrial'
        ? { mode: 'timetrial', count: 1, track: data.id, team: q.team, classId: 'scald', mirror: q.mirror }
        : { mode: 'quick', count: q.rivals + 1, laps: q.laps, noItems: !q.items, mirror: q.mirror, track: data.id, team: q.team, classId: q.classId });
      break;
    }
    case 'nextRace': {
      const g = A.gp;
      if (!g || g.recorded !== g.round || g.round + 1 >= g.tracks.length) break;
      const r = g.round + 1;
      // S1-19: the grid follows the standings
      go({ mode: 'gp', track: g.tracks[r], team: A.raceOpts?.team || g.team, classId: A.raceOpts?.classId || g.classId, mirror: A.raceOpts?.mirror, seed: (A.raceOpts?.seed ?? g.seed ?? 0) + 17, rivals: g.rivals, order: gpRows().map((x) => x.team) }, { commit() { g.round = r; } });
      break;
    }
    case 'standingsGo': showStandings(); break;
    case 'trophy': showTrophy(); break;
    case 'locked': menuNote(data.why || 'Locked for now.', srcEl); break;
    // the laps, items and rivals chips under the Quick Race course list
    case 'raceOpt': {
      const v = data.v === 'true' ? true : data.v === 'false' ? false : +data.v;
      activeFlow(F, false, true);
      if (data.k === 'raceLaps') F.laps = v; else if (data.k === 'raceItems') F.items = v; else if (data.k === 'raceRivals') F.rivals = v;
      setPreferences({ [data.k]: v });
      show('courses', courseView({ trial: false, focus: `[data-act="raceOpt"][data-k="${data.k}"][data-v="${data.v}"]` }));
      return A.saving;
    }
    // C4-14: the Race setup button opens and closes the chips on a phone
    case 'raceSetup':
      sa.setupOpen = qs('.setup-toggle')?.getAttribute('aria-expanded') !== 'true';
      show('courses', courseView({ trial: false, focus: '[data-act="raceSetup"]' })); break;
    // the Mirror switch on the course and cup screens
    case 'mirror':
      if (!s.unlocked.mirror) break;
      activeFlow(F, F.mode === 'timetrial', true);
      F.mirror = data.v === 'true';
      setPreferences({ mirror: F.mirror });
      curS() === 'cups'
        ? show('cups', cupView({ focus: `[data-act="mirror"][data-v="${data.v}"]` }))
        : show('courses', courseView({ focus: `[data-act="mirror"][data-v="${data.v}"]` }));
      return A.saving;
    case 'help': pushBookmark(makeBookmark('[data-act="help"]')); sa.helpAll = false; show('help'); break;
    case 'helpAll': sa.helpAll = !sa.helpAll; show('help', { focus: '[data-act="helpAll"]' }); break;
    case 'credits': pushBookmark(makeBookmark('[data-act="credits"]')); show('credits'); break;
    case 'controls': {
      const from = makeBookmark('[data-act="controls"]');
      const retry = () => txGo(() => ensureTeach(), () => { if (tch()?.api) { pushBookmark(from); controlsScreen(); } }, 'Controls', 'Key settings unavailable. Retry or select Done.', retry);
      retry(); break;
    }
    case 'rebind': A.capture = data.a; controlsScreen({ capture: data.a }); break;
    case 'rebindReset': if (tryArm(act)) break; setPreferences({ keys: null }); controlsScreen({ msg: 'Keys are back to their defaults.' }); return A.saving;
    case 'settings': {
      const from = curS();
      A.capture = null; A.prevScreen = from;
      if (from === 'controls') { popNav(); break; }
      pushBookmark(makeBookmark('[data-act="settings"]'));
      show('settings');
      break;
    }
    case 'back': popNav(); break;
    case 'continueCup': {
      const c = savedCup();
      if (!c) { refreshCup(); show('title'); break; }
      A.navStack = [];
      setPreview(null);
      A.gp = { ...c, expected: c, recorded: c.round, eligible: c.eligible === true && !!c.runId && !c.id.startsWith('legacy-') };
      A.raceOpts = { team: c.team, classId: c.classId, seed: c.seed };
      A.flow = { mode: 'gp', team: c.team, classId: c.classId };
      A.scores?.resume(A.gp, A.raceOpts);
      showStandings(); break;
    }
    case 'resume': togglePause(false); break;
    case 'resetSave': persistSave({ reset: true, expected: data.expected }); break;
    // the day's race keeps its seed
    case 'restart': if (tryArm(act)) break; go({ ...A.raceOpts, seed: A.raceOpts.daily ? A.raceOpts.seed : A.raceOpts.seed + 1 }); break;
    // abandoning a live attempt or cup needs a second, deliberate press; Back and Esc disarm without quitting
    case 'quitCup': case 'quit': if (tryArm(act)) break; A.gp = null; gotoTitle(); break;
    case 'set': {
      let v = data.v;
      if (v === 'true') v = true; else if (v === 'false') v = false; else if (data.k === 'hudScale' || data.k === 'volume' || data.k === 'musicVol') v = +v;
      setPreferences(data.k === 'seenIntro' && v === false ? { seenIntro: false, seenTips: [] } : { [data.k]: v });
      if (data.k !== 'reducedMotion') show('settings', { focus: `[data-k="${data.k}"][data-v="${data.v}"]` });
      else { const b = qs(`[data-k="reducedMotion"][data-v="${String(A.reducedMotion)}"]`); foc(b); b?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
      return A.saving;
    }
    default: break;
  }
}

// Rules of the Row: run an AI-only heat instantly (same sim, no rendering)
function simulateHeat(teams, label, tasks, classId = 'soak', seed = null, round = null) {
  const h = makeHeat(A.track, { teams, human: null, seed: seed ?? ((Math.random() * 1e9) | 0), classId, label, round, tasks });
  for (let i = 0; i < 60 * 130 && h.phase !== 'done'; i++) stepRace(h, A.track, [], DT);
  return h;
}
function heatWinner(h) { return h.results.find(r => r.eligible)?.team || null; }
function onHeatDone(r) {
  if (!A.flow || A.flow.mode !== 'row') A.flow = { mode: 'row', team: A.raceOpts.team, classId: r.classId };
  if (!A.row) {
    const b = makeBracket(TEAMS.find((t) => t.id === A.flow.team).div, A.flow.team, makeRng(r.seed));
    b.classId = r.classId; b.seed = r.seed;
    A.row = { team: A.flow.team, bracket: b, heats: [], classId: r.classId, seed: r.seed };
  }
  const R = A.row, label = r.row.label, cid = R.classId || r.classId || A.flow.classId || 'soak';
  const me = r.results.find((x) => x.human);
  if (label === 'Battle of the Badge') {
    show('rowResult', { results: r.results, stops: r.row.stops.length, title: 'BATTLE OF THE BADGE', msg: `Exhibition heat (${CLASSES[cid]?.name || 'Soak'}): fire, police and sheriff teams, no judge stops.`, next: { act: 'rowIntroBack', label: 'Back to the bracket' } });
    return;
  }
  R.heats.push(r);
  if (label === 'Semifinal') {
    const other = R.bracket.semis.find((p) => !p.includes(A.flow.team));
    const oh = simulateHeat(other, 'Semifinal', R.bracket.tasks, cid, (R.seed ?? r.seed ?? 7) + 11, 'semifinal');
    R.heats.push(oh);
    const myWin = humanWin(r);
    R.bracket.final = [heatWinner(r), heatWinner(oh)].filter(Boolean);
    const msg = myWin ? `You won your heat! ${heatWinner(oh) ? 'The other semifinal went to ' + teamName(heatWinner(oh)) + '.' : 'No one qualified in the other semifinal.'}` : me && me.dq ? `Disqualified: ${me.dq}.` : 'Out in the semifinal.';
    show('rowResult', { results: r.results, stops: r.row.stops.length, title: myWin ? 'INTO THE FINAL!' : 'SEMIFINAL', msg, next: myWin ? { act: 'rowFinal', label: 'Race the final' } : { act: 'rowAwards', label: 'Final and awards' } });
  } else {
    R.bracket.champion = heatWinner(r);
    const won = humanWin(r);
    show('rowResult', { results: r.results, stops: r.row.stops.length, title: won ? 'DIVISION CHAMPS!' : 'FINAL', msg: won ? 'You win the Division Cup!' : me && me.dq ? `Disqualified: ${me.dq}.` : `${teamName(R.bracket.champion)} take the Division Cup.`, next: { act: 'rowAwards', label: 'Awards ceremony' } });
  }
}
function teamName(id) { const t = TEAMS.find((x) => x.id === id); return t ? t.name : '–'; }
function showRowAwards() {
  const R = A.row, cid = R.classId || A.flow?.classId || 'soak';
  if (!R.bracket.champion && !R.heats.some(h => h.row.label === 'Final')) {
    if (R.bracket.final && R.bracket.final.length === 2 && !R.bracket.final.includes(A.flow.team)) {
      const fh = simulateHeat(R.bracket.final, 'Final', R.bracket.tasks, cid, (R.seed ?? 7) + 23, 'final');
      R.heats.push(fh); R.bracket.champion = heatWinner(fh);
    } else if (R.bracket.final && R.bracket.final.length === 1) R.bracket.champion = R.bracket.final[0];
  }
  show('awards', { a: awards(R.heats, null, R.vote), champion: R.bracket.champion, division: R.bracket.division });
}

// What the Daily Race and Records screens show: the saved results against today's date
function dailyView() {
  const p = dailyToday(), s = A.save;
  A.dailyOffer = Object.freeze(p);
  return { plan: p, today: p.date, done: s.daily[p.date] || null, streak: liveStreak(s.dailyStreak, p.date), best: s.stats.bestStreak };
}
function recordsView() {
  const courses = builtCourses();
  return { courses, today: today(), streak: liveStreak(A.save.dailyStreak, today()) };
}

function showTeams(id, returning, extra = {}) {
  id = availableTeam(A.save, id);
  (A.flow || (A.flow = {})).team = id;
  show('teams', { sel: id, focus: extra.focus ?? (returning && '.tcard.sel'), scroll: extra.scroll, back: extra.back });
  setPreview(id);
}

// Team preview: the chosen tub turns slowly on the road in front of the title camera.
function setPreview(teamId) {
  A.lastDraw = -1;
  const { camera, size } = A.renderer;
  if (!teamId && camera.view?.enabled) {
    camera.aspect = size.w / size.h;
    camera.clearViewOffset();
  }
  if (A.preview && A.preview.team === teamId) return;
  if (A.preview) { A.renderer.scene.remove(A.preview.view.mesh); A.renderer.scene.remove(A.preview.view.shadow); A.preview.view.dispose(); A.preview = null; }
  if (!teamId) { if (A.footBlobs) A.footBlobs.set([]); return; }
  const view = new KartView(window.THREE, teamId, { hero: true });
  A.renderer.scene.add(view.mesh); A.renderer.scene.add(view.shadow);
  A.preview = { team: teamId, view, k: { id: 0, vf: 0, yawRate: 0, drift: 0, steer: 0, boostT: 0, air: false, state: 'run', items: { towel: true, mat: true, soap: true, loofah: true }, runPhase: 0, water: { gal: 38, cap: 38, tf: 0, tr: 0 } } };
}

// Grand Prix bookkeeping after each race: add points, then show standings (or the trophy after the last race)
function prepareLeg(r) {
  const g = A.gp;
  if (!g || g.recorded === g.round) return;
  const sequential = g.recorded == null ? g.round === 0 : g.round === g.recorded + 1;
  if (!sequential) { g.eligible = false; return; }
  g.recorded = g.round;
  g.rivals = g.rivals || r.karts.filter((k) => !k.human).map((k) => k.team);
  for (const res of r.results) {
    const row = g.table[res.team] || (g.table[res.team] = { team: res.team, points: 0, clean: 0, human: res.human, bribes: 0 });
    row.points += res.points; row.clean += res.clean ? 1 : 0; row.bribes += res.tickets || 0;
  }
  const o = A.raceOpts;
  g.eligible = !!(g.eligible && sequential && cupLegOk(g, r, o));
  g.runId ||= cupId();
  const next = { v: 1, id: g.id, revision: cupId(), cup: g.cup, name: g.name, tracks: g.tracks,
    round: g.round, table: g.table, rivals: g.rivals, team: o.team, classId: o.classId, seed: o.seed,
    eligible: g.eligible, runId: g.runId };
  return { next, expected: g.expected };
}
function recordGp({ next, expected }) {
  const g = A.gp;
  if (storeCup(next, expected)) { g.expected = next; g.unsaved = null; }
  else g.unsaved = next;
  refreshCup();
}
// The cup in progress is kept after every recorded race so a reload or a discarded tab can pick it up again.
function savedCup() {
  const c = loadCup();
  return c && c.tracks.every(id => builtIds().includes(id)) ? c : null;
}
function refreshCup() { if (A.screens && A.screens.app) A.screens.app.cup = savedCup(); }
function gpRows() {
  return Object.values(A.gp.table).sort((a, b) => b.points - a.points || b.bribes - a.bribes);
}
function showStandings() {
  const g = A.gp, final = g.round >= g.tracks.length - 1;
  show('standings', { rows: gpRows(), round: g.round + 1, rounds: g.tracks.length, cupName: g.name, final, unsaved: !!g.unsaved });
}
function showTrophy() {
  const g = A.gp;
  if (!g || g.round !== 3 || g.recorded !== 3) return;
  const rows = gpRows(), place = rows.findIndex((r) => r.human) + 1;
  if (g.unsaved && storeCup(g.unsaved, g.expected)) { g.expected = g.unsaved; g.unsaved = null; }
  const current = loadCup();
  if (!saveProblem() && !sameCup(current, g.expected)) {
    A.scores?.clear();
    show('trophy', { place, cupName: g.name, changed: true });
    A.gp = null;
    refreshCup();
    return;
  }
  const saved = persistSave({ cup: { token: g, id: g.id, key: g.cup + ':' + A.raceOpts.classId, place,
    soak: A.raceOpts.classId === 'soak', scald: A.raceOpts.classId === 'scald', teamOrder: TEAMS.filter((t) => !t.unlocked).map((t) => t.id) } });
  const unlockedTeam = saved.unlockedTeam, unlockedClass = saved.unlockedClass || null, unlockedCup = saved.unlockedCup || null, unlockedMirror = !!saved.unlockedMirror;
  if (saved.stored && g.expected?.id === g.id) clearCup(g.expected);
  refreshCup();
  show('trophy', { place, cupName: g.name, unlockedTeam, unlockedClass, unlockedCup, unlockedMirror, retry: !saved.stored });
  // S4-22
  sfx('trophy', place);
  // S5-06: a chime after the fanfare for what the cup opened
  if (unlockedTeam || unlockedClass || unlockedCup || unlockedMirror) sfx('unlock');
  if (saved.stored) A.gp = null;
}

function cameraBearing(cam, fallbackYaw = 0) {
  if (cam && SHADOW_DIR) {
    cam.getWorldDirection(SHADOW_DIR);
    const l = hypot(SHADOW_DIR.x, SHADOW_DIR.z);
    if (l > 1e-4) return { fx: SHADOW_DIR.x / l, fz: SHADOW_DIR.z / l };
  }
  return { fx: sin(fallbackYaw), fz: cos(fallbackYaw) };
}
function emitIncomingAlert(e, r, me, view) {
  let vec = e, id = e.id;
  if (id != null && r && me) {
    const cur = incoming(r, me)[0];
    if (!cur || cur.id !== id) {
      rollbackAlert(e, r, me);
      const alt = cur && r.items.live.find((x) => x.id === cur.id && !x.dead);
      if (!alt || alt.warned || r.time - (me.warnT ?? -9) < INCOMING_GAP - 1e-6) return false;
      alt.warned = true; me.warnT = r.time;
      id = cur.id; vec = { dx: cur.dx, dz: cur.dz };
    } else vec = { dx: cur.dx, dz: cur.dz };
  }
  const p = projectThreat(vec, view, A.mirror);
  sfxPan('alert', p.pan);
  if (me && ((me.state === 'circle' && !me.out && me.dropped && !me.items[me.dropped]) || me.task || (A.hud?.wrongWay && !r?.row && !r?.battle))) return true;
  if (id != null && A.hud) A.hud.last.warnId = id;
  A.hud.say(threatText(p.edge));
  return true;
}

// One fixed simulation tick for the current race.
// sounds, call-outs and camera shake from the player's sim events this step
function playerFeedback(me, events = me.events) {
  if (A._resultsShown) return;
  for (const e of events) {
    if (me.out && e.type !== 'drained') continue;
    if (e.type === 'drained') { releaseTouch(); $('#touch').style.display = 'none'; }
    if (e.type === 'jug') fl('Fountain +' + e.gain.toFixed(1) + ' gal', 'lap');
    if ((e.type === 'jug' || e.type === 'refill') && !A._inStep) sfx('fill');
    const snd = { boost: 'boost', falsestart: 'bump', fumble: 'hit', regrip: 'regrip', wall: 'bump', bump: 'bump', pickup: 'pickup', ticket: 'ticket', bribe: 'whistle', judge: 'whistle', taskStep: 'tap', taskDone: 'cheer', taskMiss: 'miss', blocked: 'block', drained: 'splash', sprayed: 'splash', hosed: 'bump', charge: 'charge', land: 'land', fall: 'fall' }[e.type];
    // the one argument a cue takes: splash(big), bump, land(speed), boost(kind), charge(stage), tap(n)
    if (snd) sfx(snd, e.type === 'drained' ? true : e.type === 'sprayed' ? false : e.type === 'hosed' ? 7 : e.type === 'taskStep' ? (e.n || 1) : e.type === 'wall' || e.type === 'bump' || e.type === 'land' ? e.v : e.type === 'boost' ? e.kind : e.type === 'charge' ? e.stage : undefined);
    if (e.type === 'taskFail' && !events.some((x) => x.type === 'fumble')) sfx('miss');
    if (e.type === 'use') { const c = useCue(e); if (c) sfx(c); }
    // S1-14, S5-21, W2-P-N04: project alert through the same active damped camera bearing and Mirror as HUD
    if (e.type === 'incoming') {
      if (A._inFrame) A._pendingAlerts.push(e);
      else emitIncomingAlert(e, A.race, me, A.camBearing || (A.cam?.init ? cameraBearing(rCam(), A.cam.yaw) : null));
    }
    // S5-19: wall, bump, land, boost, fumble; the rest are not felt
    haptic(e.type === 'wall' ? (e.v > 3 ? 'wall' : '') : e.type === 'charge' ? (e.stage >= 2 ? 'hot' : 'warm') : e.type);
    if (e.type === 'boost') { fl(e.kind === 'hot' ? 'HOT STEAM!' : e.kind === 'start' ? 'GREAT START!' : e.kind === 'whim' ? 'JUDGES’ HEAD START!' : 'WARM STEAM', 'boost', 1); A.cam.punch = e.kind === 'hot' ? 6 : 4; A.cam.shake = max(A.cam.shake, 0.25); }
    else if (e.type === 'falsestart') fl('FALSE START! Too early on Push', 'bad', 1.6);
    else if (e.type === 'fumble') A.cam.shake = 0.8;
    // S2-02: say what it is
    else if (e.type === 'pickup' && ITEMS[e.item] && !(A.hud.callT > 0)) fl(ITEMS[e.item].name + ': ' + ITEMS[e.item].tip, 'lap', 1.6);
    else if (e.type === 'wall' && e.v > 7) A.cam.shake = min(1, e.v / 14);
    else if (e.type === 'land' && e.v > 7) A.cam.shake = 0.4;
    else if (e.type === 'hit') {
      if (!e.blocked) { A.cam.shake = max(A.cam.shake, 0.7); A.cam.punch = max(A.cam.punch, 3); }
      // S4-04: a rival's captain answers the first hit from their team in a race
      const r = A.race, o = r.karts[e.owner], tm = o && !o.human && TEAM_BY_ID[o.team], said = (r.said = r.said || new Set());
      if (tm && !e.blocked && !said.has(o.team) && !(A.hud.callT > 0)) { said.add(o.team); fl(`${tm.captain}: “${tm.say}”`, 'lap', 1.6); }
    }
    else if (e.type === 'bump') A.cam.shake = max(A.cam.shake, 0.35);
    else if (e.type === 'fall') fl('Over the edge! The refs will tow you back', 'bad', 2);
    else if (e.type === 'bribe') fl('Bribe accepted: HEAD START!', 'boost', 1.4);
    else if (e.type === 'blocked') fl('Blocked by your loofah!', 'lap', 1);
    else if (e.type === 'parry') fl(e.count > 1 ? `Swatted ${e.count} shots!` : 'Swatted away!', 'lap', 1);
    else if (e.type === 'scored') fl('Splash! Got one!', 'lap', 0.9);
    else if (e.type === 'taskDone') A.hud.say('Task complete. Driving resumed.');
  }
}
// Snapshot contact origin, slosh, and sim time so multi-step frames keep urgent bursts anchored at exact contact.
const snapEv = (k, e, r) => ({ k, e, x: k.x, y: k.y, z: k.z, yaw: k.yaw, tf: k.water?.tf || 0, tr: k.water?.tr || 0, t: r ? r.time : 0 });
// test hooks that act on a kart outside a sim step (act('hit')) hand its events to the frame here, as a step would
function kartEvents(k, first) {
  if (A._resultsShown) return;
  const events = k.events.slice(first);
  for (const e of events) A.frameEvents.push(snapEv(k, e, A.race));
  const r = A.race, me = r && r.player >= 0 ? r.karts[r.player] : null;
  if (me === k) playerFeedback(k, events);
  else if (me) { syncListener(A.camBearing); for (const e of events) rivalEvent(me, k, e, r.time); }
}

// S2-04: the way to a GREAT START, in the words of the device in use (Push pressed in the last 0.45 s before SCRUB!
// and held through the line: a tap let go before it earns nothing, C4-10)
function startHint(r) {
  if (INPUT.autoPush) return 'Auto-push takes over at SCRUB!';
  const code = (getBindings().push || ['ArrowUp'])[0] || 'ArrowUp';
  const how = INPUT.last === 'touch' ? 'Press and hold Push' : INPUT.last === 'gamepad' ? 'Press and hold A or RT' : 'Press and hold ' + keyName(code);
  if (r && r.time >= -0.45) return `NOW! ${how} through SCRUB! for a GREAT START`;
  return `${how} just before SCRUB! for a GREAT START`;
}

// gallons
const LOW_WATER = 5;
// a mirrored picture reverses what the player means by left and right
function mirrored(i) { if (A.mirror) i.steer = -i.steer; return i; }

function stepOnce() {
  const r = A.race;
  if (!r || r.phase === 'done') return;
  A.prev = r.karts.map(poseOf);
  const me = r.player >= 0 ? r.karts[r.player] : null;
  const prevMeS = me ? me.s : null;
  const inputs = [];
  if (me) inputs[r.player] = me.finished ? (clearDriveEdges(), { steer: 0, push: 0, brake: false, hop: false }) : A.held ? { ...A.held } : assistSteer(A.track, me, mirrored(readIntent()), INPUT.steerAssist);
  // S2-04: Auto-push does not push through the countdown (it would be a false start every race); it takes over at SCRUB!
  if (r.phase === 'countdown' && INPUT.autoPush && !A.held && inputs[r.player]) inputs[r.player].push = 0;
  stepRace(r, A.track, inputs, DT);
  A.steps++;
  if (A.rec && r.phase === 'race' && me && !me.finished) record(A.rec, me, r.time);
  // HUD call-outs and camera shake from sim events; effects get every kart's events for this frame
  for (const kk of r.karts) for (const e of kk.events) A.frameEvents.push(snapEv(kk, e, r));
  stepWrongWay(A.wrongWay, r, A.track, me, prevMeS, DT);
  A.hud.wrongWay = !!(A.wrongWay.active && !A.raceOpts?.autoplay);
  // the other tubs are heard too (projected against the post-update camera bearing when inside a draw frame)
  if (me) for (const kk of r.karts) if (kk !== me) for (const e of kk.events) {
    if (A._inFrame) A._pendingRivals.push({ k: kk, e, t: r.time });
    else { syncListener(A.camBearing); rivalEvent(me, kk, e, r.time); }
  }
  // countdown beeps
  const tPrev = r.time - DT;
  if (r.phase === 'countdown' || (r.phase === 'race' && r.time < DT * 1.5)) {
    // READY
    if (r.phase === 'countdown' && tPrev < -COUNTDOWN + DT * 0.5) sfx('ready', 0);
    // SET
    if (tPrev < -2.1 && r.time >= -2.1) sfx('ready', 1);
    // the blank before SCRUB!
    if (tPrev < -1.0 && r.time >= -1.0) sfx('ready', 2);
    // the step the race begins on only (it was two steps, so the cue played twice a frame apart)
    if (r.phase === 'race' && r.time < DT * 0.5) sfx('go');
  }
  if (r.phase === 'race' && !r._liveAudio) {
    r._liveAudio = true;
    if (r.row?.final) { r._pressure = true; setMusicPhase('pressure'); }
    else setMusicPhase('live');
  }
  if (me) { A._inStep = true; try { playerFeedback(me); } finally { A._inStep = false; } }
  if (me && !me.out && !me.finished && !A.raceOpts.autoplay && r.phase === 'race') landmarkCaption(me.s);
  if (me && !me.finished && window.TR_TEACH) { const i = inputs[r.player]; window.TR_TEACH.tipStep({ race: r, track: A.track, me, steer: i.steer, hop: i.hop, brake: i.brake, dev: INPUT.last, auto: INPUT.autoPush, binds: getBindings(), lefty: !!cfg().lefty, wrongWay: !!A.hud.wrongWay, warn: !!A.hud.lastWarnId, daily: !!A.raceOpts?.daily }); }
  for (const e of r.events) {
    if (me && e.kart === me.id && e.type === 'lap') {
      if (e.lap === r.laps) {
        if (!r._pressure) { r._pressure = true; setIntensity(1); setMusicPhase('pressure'); }
        sfx('finalLap'); fl('FINAL LAP!', 'lap', 1.4);
      } else if (e.lap > r.laps) {
        applyOutcome(r, me, true); fl('FINISH!', 'lap', 1.4);
      } else {
        sfx('lap'); fl(`LAP ${e.lap}`, 'lap', 1.4);
      }
    } else if (r.row && me && e.kart === me.id && e.type === 'finish') {
      const out = applyOutcome(r, me, true);
      if (out) fl(out.kind === 'dq' ? (r.row.dq[me.id] ? 'DISQUALIFIED: ' + r.row.dq[me.id] : 'DISQUALIFIED!') : 'FINISH!', out.kind === 'dq' ? 'bad' : 'lap', out.kind === 'dq' ? 1.8 : 1.4);
    }
  }
  if (r.phase === 'race') {
    if (!r._pressure && ((!r.row && !r.battle && r.laps === 1 && me && !me.finished && me.lapMax >= 1) || arenaPressure(r, me))) {
      r._pressure = true; setIntensity(1); setMusicPhase('pressure');
    } else if (r.battle && me?.out && r._pressure && !r._outCalm) {
      r._outCalm = true; setIntensity(0); setMusicPhase('live');
    }
  }
  if (me && !me.out) {
    const g = me.water.gal, liveRace = r.phase === 'race';
    const dryEdge = g <= 0.01 && !A._dryShown;
    if (dryEdge) { fl('BONE DRY!', 'bad', 1.4); A._dryShown = true; }
    else if (g > 1) A._dryShown = false;
    const lowEdge = liveRace && g <= LOW_WATER && !A._lowShown;
    if (lowEdge) { A.hud.say('Critical water, 5 gallons or less'); A._lowShown = true; }
    else if (g > LOW_WATER + 1) A._lowShown = false;
    const under10 = !r.battle && g < MIN_FINISH_GAL;
    const dipEdge = liveRace && under10 && !A._under10 && (r.time - (A._under10At ?? -9) >= 1.2 - 1e-6);
    if (dipEdge) A._under10At = r.time;
    A._under10 = under10;
    const fillEv = liveRace && me.events.some((e) => e.type === 'refill' || e.type === 'jug');
    const wCue = dryEdge ? 'dry' : lowEdge ? 'low' : dipEdge ? 'dip' : fillEv ? 'fill' : '';
    if (wCue) sfx(wCue);
  }
  if (r.phase === 'done') settleRace(r);
}

function applyOutcome(r, me, crossing) {
  if (r._resolved) return null;
  r._resolved = true;
  const out = raceOutcome(r, me, crossing);
  setResolution(out.kind);
  if (out.cue) sfx(out.cue, out.arg);
  return out;
}

function settleRace(r) {
    if (!A._resultsShown) {
    A._resultsShown = true;
    const me = r.player >= 0 ? r.karts[r.player] : null;
    if (me) applyOutcome(r, me, false);
    resetWrongWay(); dropAll(); stopHaptics(); A.held = null; A.frameEvents.length = 0; $('#touch').style.display = 'none'; setIntensity(0); setMusicPhase('results');
    for (const o of r.karts) { o._sprayHit = o._sprayed = o._hoseHit = o._hosed = false; o._hoseSide = 0; }
    if (tch()) tch().tipFinish();
    playTheme('results');
    let record = null;
    // a race with a custom setup (laps, items or field size changed) is a different race: its time is not a course best
    const custom = r.mode !== 'timetrial' && (r.laps !== 3 || !!r.noItems || r.karts.length !== 8);
    const human = r.results.find(x => x.human);
    if (me && human?.eligible && r.mode !== 'row' && r.mode !== 'battle' && !custom) {
      const lap = me.lapTimes.length ? min(...me.lapTimes.slice(1).concat(me.lapTimes.length === 1 ? me.lapTimes : [])) : null;
      record = { track: A.track.id, finishT: me.finishT,
        value: { race: +me.finishT.toFixed(3), lap: lap ? +lap.toFixed(3) : null, team: me.team, cls: r.classId },
        ghost: A.rec && A.rec.t.length > 10 ? packGhost(A.rec, { team: me.team, total: +me.finishT.toFixed(3) }) : null };
    }
    // Time Trial runs of the par length are scored against the par ghost's raw medal predicate
    const mo = record && r.mode === 'timetrial' && r.classId === 'scald' && r.laps === PAR_LAPS ? medalOutcome(record.track, record.finishT) : null;
    const trial = mo ? { track: record.track, race: record.value.race, lap: record.value.lap, medal: mo.medal, ghost: record.ghost } : null;
    // the Daily Race is its own board: its fixed field and short length never touch a course's best time
    const daily = A.raceOpts.daily && human?.eligible ? { date: A.raceOpts.daily, track: A.track.id, team: human.team, place: human.place, time: +human.time.toFixed(3) } : null;
    if (daily) record = null;
    const intent = { race: { token: r, won: humanWin(r), record, trial, daily, spilled: human?.spilled ?? me?.water.spilled ?? 0 },
      leg: r.mode === 'gp' ? prepareLeg(r) : null };
    A.scores?.finish(r, A.raceOpts, A.gp);
    const describe = (saved, model) => {
      A.newRecord = !!saved.recordAccepted && (saved.hadBest || r.mode === 'timetrial');
      A.trialResult = trial ? { ...mo, ...trial, ghost: undefined, finishT: record.finishT, laps: me.lapTimes ? [...me.lapTimes] : null,
        medalNew: !!saved.medalNew, trialBest: !!saved.trialBest, lapBest: !!saved.lapBest, parLap: parOf(trial.track).lap } : null;
      A.dailyResult = daily ? { ...daily, local: model.daily[daily.date], streak: saved.streak, streakBest: !!saved.streakBest, first: !!saved.dailyFirst, better: !!saved.dailyBest } : null;
    };
    // Score, medal and ghost become observable at the same boundary, and the settled panel opens immediately beside any ceremony.
    A.settling = queueSave(intent, () => {
      const saved = persistSave(intent);
      if (A.race !== r) return;
      describe(saved, A.save);
      if (A.trialResult?.medalNew) sfx('cheer');
      if (intent.leg) recordGp(intent.leg);
      if (r.mode === 'row') { onHeatDone(r); return; }
      show('results', { results: r.results, laps: r.laps, trackName: A.track.name, classId: r.classId, gp: r.mode === 'gp', newRecord: A.newRecord, mode: r.mode, trial: A.trialResult, daily: A.dailyResult, fact: A.facts.forResults(A.track?.id), custom: custom && !A.raceOpts.daily && r.mode === 'quick' });
      if (A.newRecord || A.trialResult?.medalNew) sfx('record');
    });
  }
}

// S4-03 / W6-S2-07: name each landmark once on HUD, and remember the latest passed landmark for Pause recall
// metres: a tub never moves this far in one step, so a bigger jump is a respawn, not a pass
const LANDMARK_JUMP = 10;
function landmarkCaption(s) {
  const prev = A.lmS;
  A.lmS = s;
  // the start line, a respawn or a spin backwards
  if (prev == null || s < prev || s - prev > LANDMARK_JUMP) return;
  for (const lm of A.track.json.landmarks || []) {
    const name = LANDMARK_NAMES[lm.id];
    if (!name || lm.s == null || !(lm.s > prev && lm.s <= s)) continue;
    A.facts.setLandmark(name);
    if (!A.lmSeen.has(lm.id)) { A.lmSeen.add(lm.id); A.hud.landmark(name); }
  }
}

// One exception in a frame must not freeze the picture: report it (once per message), then still draw.
let lastFrameError = '';
function frame(t) {
  requestAnimationFrame(frame);
  try { frameStep(t); } catch (e) {
    if (String(e) !== lastFrameError) { lastFrameError = String(e); console.error(e); }
    try { if (!A.glLost && !document.hidden) A.renderer.render(A.motionTime); } catch (e2) { /* the next frame tries again */ }
  }
}

function frameStep(t) {
    if (document.hidden || A.glLost) { A.last = 0; return; }
  const t0 = performance.now(), now = t / 1000;
  let dt = A.last ? now - A.last : 0;
  A.last = now;
  dt = min(0.25, max(0, dt));
  // review captures freeze the render clock (act('clock')): animation, particles and HUD timers hold still, and
  // moving the frozen clock forward hands exactly that step to one frame (motion strips)
  if (A.clock != null) dt = min(0.25, max(0, A.clock - A.time));
  if (!A.hostHold) {
    const view = curS() || '';
    pollGamepads();
    if (INPUT.padPress) { INPUT.padPress = false; wakeAudio(); }
    const p = consumePause(view), m = consumeMenu(view);
    if (p && pauseKeyLive()) togglePause(undefined, true);
    else if (view && curS() === view) { const ab = actArm?.btn; if (m.cancel && disarmAction(true)) A.screens.intent('back', ab); else A.screens.nav(m); }
    else if (!view && !curS() && m.skip && skipReady()) skipToResults();
  }
  const raceHeld = A.scene === 'race' && (!!A.paused || A.resumeT > 0);
  setMuffle(raceHeld);
  showSaveStatus();
  const r = A.race;
  // Capture the hold before decrementing the countdown. Its final frame is still frozen.
  const held = !!A.hostHold || raceHeld;
  const frozenDeco = held || (A.scene === 'race' && A.testPaused && A.clock == null);
  if (held !== A.visualHold) { A.visualHold = held; A.hud.root.classList.toggle('held', held); }
  const activeDt = held ? 0 : dt;
  if (!held) A.time = A.clock ?? A.time + dt;
  if (!frozenDeco && !A.reducedMotion) A.decoTime += activeDt;
  const still = A.reducedMotion && A.scene !== 'race' && A.clock == null && now - A.lastDraw < 0.1;
  // frames the still-menu throttle left undrawn, for the tests to count by state
  if (still) A.throttled++;
  // the finish line, the results or a quit ends the guard: step off its history entry
  if (A.backGuard.armed && !A.backGuard.isLive()) A.backGuard.disarm();
  if (A.scene === 'race' && r) {
    const done = r.phase === 'done';
    if (!A.hostHold) {
      if (done) A.acc = 0;
      else if (A.skipped && r.mode === 'gp' && r.phase === 'race' && !held) {
        advanceFinish(r, A.track);
        A.prev = r.karts.map(poseOf);
        if (r.phase === 'done') settleRace(r);
      } else if (!A.paused && !A.testPaused && A.resumeT > 0) resumeCountdown(dt);
      else if (!A.paused && !A.testPaused) {
        A.acc += dt;
        let n = 0;
        A._inFrame = true;
        try { while (A.acc >= DT && n < 15) { stepOnce(); A.acc -= DT; n++; } } finally { A._inFrame = false; }
        if (n === 15) A.acc = 0;
      }
    }
    const alpha = A.testPaused ? 1 : A.acc / DT;
    const poseDt = frozenDeco ? 0 : activeDt;
    const live = !held && !A.paused && !A.testPaused && !(A.resumeT > 0) && !A.hostHold && r.phase !== 'done';
    drawRace(r, alpha, poseDt, held, activeDt);
    skipPrompt();
    audioFrame(r, activeDt, live);
    const down = A.governor.frame(poseDt, live, A.cpuMs, r.phase !== 'countdown');
    if (r.phase === 'done') A.governor.endRace();
    if (down) stepTierDown(down);
  } else {
    tubLoop(null, activeDt, false);
    rivalLoop(null, [], false, activeDt);
    if (!still) drawAttract(activeDt);
  }
  // S6-07: a menu under Reduced motion is a still scene, so it is drawn ten times a second at most; a hidden page is not drawn at all
  if (still || A.glLost) return;
  A.lastDraw = now; A.drawn++;
  // the shadow map follows the action: a little ahead of the chased tub, or ahead of the attract camera
  if (A.shadow) {
    const cam = rCam(), p = A.scene === 'race' && A.camPose && !A.camOverride ? A.camPose.pose : null;
    if (p) A.renderer.shadowFocus = [p.x + sin(p.yaw) * 12, p.y, p.z + cos(p.yaw) * 12];
    else { cam.getWorldDirection(SHADOW_DIR); A.renderer.shadowFocus = [cam.position.x + SHADOW_DIR.x * 22, cam.position.y - 4, cam.position.z + SHADOW_DIR.z * 22]; }
  }
  A.renderer.render(A.motionTime);
  const ms = performance.now() - t0;
  A.cpuMs = A.cpuMs == null ? ms : A.cpuMs * 0.9 + ms * 0.1;
}

let SHADOW_DIR = null;
function lerpAngle(a, b, t) { const d = atan2(sin(b - a), cos(b - a)); return a + d * t; }

// S1-22: three or more rival tubs close ahead of the player's: within 10 m, or within 25 m while the grid is still packed (the first 6 s)
function crowded(r) {
  const me = r.karts[r.player];
  if (!me) return false;
  const ks = r.karts, L = A.track.length, reach = r.time < 6 ? 25 : 10;
  let n = 0;
  for (let i = 0; i < ks.length; i++) {
    const o = ks[i];
    if (o !== me && ((o.s - me.s + L) % L) < reach && ++n >= 3) return true;
  }
  return false;
}
function drawRace(r, alpha, dt, held, camDt = dt) {
  const tr = A.track, done = r.phase === 'done', watching = r.karts[r.player]?.out;
  if (watching && (!r.watch || r.watch.out)) { r.watch = r.karts.find(k => k.place === 1 && !k.out); A.cam.snap(); }
  const follow = watching && r.watch ? r.watch.id : r.player;
  for (let i = 0; i < r.karts.length; i++) {
    const k = r.karts[i], view = A.views[i];
    if (k.out) { view.mesh.visible = view.shadow.visible = false; continue; }
    const p = A.prev[i] || k, pose = view.pose || (view.pose = { x: 0, y: 0, z: 0, yaw: 0, groundY: 0, gn: null });
    pose.x = p.x + (k.x - p.x) * alpha; pose.y = p.y + (k.y - p.y) * alpha; pose.z = p.z + (k.z - p.z) * alpha;
    pose.yaw = lerpAngle(p.yaw, k.yaw, alpha);
    // The contact plane depends only on the baked terrain, interpolated x/z and
    // the route hint (nearby switchbacks can have very different heights).
    let contact = view.contact;
    if (!contact || contact.track !== tr || contact.x !== pose.x || contact.z !== pose.z || contact.s !== k.s) {
      const h = tr.heightOnly(pose.x, pose.z, k.s), hs = tr._sd[0];
      const hx = tr.heightOnly(pose.x + 1.2, pose.z, hs, 8) - tr.heightOnly(pose.x - 1.2, pose.z, hs, 8);
      const hz = tr.heightOnly(pose.x, pose.z + 1.2, hs, 8) - tr.heightOnly(pose.x, pose.z - 1.2, hs, 8);
      const gl = hypot(hx, 2.4, hz);
      if (!contact) contact = view.contact = { track: tr, x: 0, z: 0, s: 0, h: 0, gn: [0, 1, 0] };
      contact.track = tr; contact.x = pose.x; contact.z = pose.z; contact.s = k.s; contact.h = h;
      contact.gn[0] = -hx / gl; contact.gn[1] = 2.4 / gl; contact.gn[2] = -hz / gl;
    }
    pose.groundY = contact.h; pose.gn = contact.gn;
    view.update(k, pose, k.finished || done ? 0 : dt, A.motionTime, A.reducedMotion, tr);
    // a rival tub in the sightline from the chase camera to the player's tub steps aside (fades out over a short band,
    // since a half-faded tub that close reads as a ghost) so the player's own tub stays in view; never in close-ups
    if (i !== follow && follow >= 0) {
      const cam = rCam().position, pp = r.karts[follow], ax = pp.x - cam.x, az = pp.z - cam.z, l2 = ax * ax + az * az || 1;
      const t = max(0, min(1, ((pose.x - cam.x) * ax + (pose.z - cam.z) * az) / l2)), off = hypot(pose.x - cam.x - ax * t, pose.z - cam.z - az * t);
      const fade = !A.camOverride && t > 0.02 && t < 0.9 && off < 2.4 ? min(1, (2.4 - off) / 0.5) : 0;
      view.mat.uniforms.uFade.value = fade; view.shadow.visible = fade < 0.5;
      if (fade > 0) view.shadow.material.uniforms.uBlobA.value *= max(0, 1 - fade * 2);
    }
    else if (watching) { view.mat.uniforms.uFade.value = 0; view.shadow.visible = true; }
    if (i === follow || (r.player < 0 && i === 0)) { A.camPose = { k, pose }; setFocus(pose.x, pose.y, pose.z); }
  }
  A.footBlobs.set(A.views);
  // the player's marker waits out the countdown (READY sits where it floats)
  const pv = A.views[r.player];
  if (pv && pv.marker) pv.marker.visible = r.phase !== 'countdown';
  drawGhost(A.ghost, A.ghostView, r, dt); drawGhost(A.par, A.parView, r, dt);
  const lookBack = !watching && !held && !done && !curS() && (INPUT.back || INPUT.pad?.back);
  if (A.camPose) {
    if (A._camGroundTr !== tr) {
      A._camGroundTr = tr;
      A._camGroundS = 0;
      A._camGroundAt = (x, z, inner) => {
        const h = tr.heightOnly(x, z, inner ? A._camGroundS : A.camPose.k.s, inner ? 12 : undefined);
        if (!inner) A._camGroundS = tr._sd[0];
        return h;
      };
    }
    A.cam.update(A.camPose.k, A.camPose.pose, held ? 0 : camDt || 1 / 60, {
      crowded: crowded(r), fxDt: dt, lookBack, time: A.motionTime, reducedMotion: A.reducedMotion, baseFov: A.renderer.baseFov, portrait: A.renderer.size.h > A.renderer.size.w,
      groundAt: A._camGroundAt, groundKey: A.camPose.k.s,
    });
  }
  // Parade of Tubs: during READY the camera sweeps from in front of the grid back to the chase view
  if (r.phase === 'countdown' && A.camPose && !A.reducedMotion && !window.__TEST__) {
    const t = r.time + 3.2, f = min(1, t / 1.8), e = f * f * (3 - 2 * f);
    if (f < 1) {
      const k = A.camPose.k, c = tr.at(k.s + 22), cam = rCam();
      const ix = c.x - c.tz * 9, iz = c.z + c.tx * 9, iy = c.y + 6;
      cam.position.set(ix + (cam.position.x - ix) * e, iy + (cam.position.y - iy) * e, iz + (cam.position.z - iz) * e);
      const lx = k.x + (sin(k.yaw) * 6) * e, lz = k.z + (cos(k.yaw) * 6) * e;
      cam.lookAt(lx, k.y + 1, lz);
    }
  }
  if (A.camOverride) {
    const o = A.camOverride, cam = rCam();
    cam.position.set(o.pos[0], o.pos[1], o.pos[2]); cam.lookAt(o.target[0], o.target[1], o.target[2]);
  }
  A.fx.setScale(A.renderer.sceneSize.h || A.renderer.size.h);
  // effects hold still while paused, except when a review capture steps the frozen clock (motion strips)
  A.fx.update(r, tr, dt, A.motionTime, A.reducedMotion, held || done ? [] : A.frameEvents, rCam());
  if (!held || done) A.frameEvents.length = 0;
  if (A.sky) A.sky.position.copy(rCam().position).setY(0);
  const me = r.player >= 0 ? r.karts[r.player] : null;
  const view = A.camPose ? cameraBearing(rCam(), A.cam.yaw) : null;
  A.camBearing = view;
  syncListener(view);
  A.hud.startHint = r.phase === 'countdown' && r.player >= 0 && !A.raceOpts.autoplay ? startHint(r) : '';
  A.hud.update(r, tr, me, camDt, view);
  if (!held && me && r.phase !== 'done') {
    if (A._pendingRivals.length) {
      for (const x of A._pendingRivals.splice(0)) if (!x.k.out) rivalEvent(me, x.k, x.e, x.t);
    }
    if (A._pendingAlerts.length) {
      let sounded = false;
      for (const ev of A._pendingAlerts.splice(0)) {
        if (sounded && ev.id != null) { rollbackAlert(ev, r, me); continue; }
        if (emitIncomingAlert(ev, r, me, view)) sounded = true;
      }
    }
  }
}

// A see-through Time Trial ghost (the player's own, or the staff par) at the race clock's pose.
function drawGhost(G, view, r, dt) {
  if (!G || !view) return;
  const gp = ghostPose(G, r.time);
  view.mesh.visible = !!gp;
  if (!gp) return;
  gp.groundY = gp.y;
  const gk = A._ghostK || (A._ghostK = { id: 99, vf: 16, yawRate: 0, drift: 0, steer: 0, boostT: 0, air: false, state: 'run', items: { towel: true, mat: true, soap: true, loofah: true }, runPhase: 0, water: { gal: 30, cap: 38, tf: 0, tr: 0 } });
  gk.runPhase = r.time * 9;
  view.update(gk, gp, dt, A.motionTime, A.reducedMotion);
  view.shadow.visible = false;
}

// Title/attract: a slow camera glide along the course
function drawAttract(dt) {
  const tr = A.track;
  if (!tr) return;
  const reduce = A.reducedMotion || window.__TEST__;
  const s = ((reduce ? 40 : A.decoTime * 9) + 30) % tr.length;
  const c = tr.at(s), ahead = tr.at(s + 28);
  const cam = rCam();
  cam.position.set(c.x - c.tz * 6, c.y + 7, c.z + c.tx * 6);
  cam.lookAt(ahead.x, ahead.y + 2, ahead.z);
  const stage = A.screens.root.querySelector('.crew-stage')?.getBoundingClientRect();
  if ((!stage || A.camOverride) && cam.view?.enabled) {
    cam.aspect = A.renderer.size.w / A.renderer.size.h;
    cam.clearViewOffset();
  }
  if (A.preview && stage?.width && stage.height) {
    A.preview.view.mesh.visible = A.preview.view.shadow.visible = true;
    // the chosen team's tub, turning on the road in front of the camera
    const ps = s + 11, pc = tr.at(ps), pp = tr.point(ps, 0);
    const pose = { x: pp.x, y: pp.y, z: pp.z, yaw: atan2(pc.tx, pc.tz) + Math.PI - .74 + (reduce ? 0 : A.decoTime * .7), groundY: pp.y };
    A.preview.k.runPhase = A.motionTime * 3;
    A.preview.pose = pose;
    A.preview.view.update(A.preview.k, pose, dt, A.motionTime, A.reducedMotion, tr);
    A.footBlobs.set([A.preview.view]);
    // Frame the entire group, including the pennant, in the panel's free rectangle.
    // Shift the optical centre, keeping verticals upright even on narrow phones.
    if (!A.camOverride) {
      const f = innerHeight / 2 / Math.tan(A.renderer.baseFov * Math.PI / 360);
      const back = 1.15 + f * max(3.45 / stage.width, 3.12 / stage.height);
      // Centre the wheelbase and rear runners together, looking over the near hats.
      const x = pp.x - .26 * sin(pose.yaw), z = pp.z - .26 * cos(pose.yaw);
      cam.position.set(x - back * (.36 * pc.tz + .93 * pc.tx), pp.y + .96 + .75 * back,
        z + back * (.36 * pc.tx - .93 * pc.tz));
      cam.lookAt(x, pp.y + .96, z);
      cam.setViewOffset(innerWidth, innerHeight, (innerWidth - stage.width) / 2 - stage.left,
        (innerHeight - stage.height) / 2 - stage.top, innerWidth, innerHeight);
    }
  } else {
    if (A.preview) A.preview.view.mesh.visible = A.preview.view.shadow.visible = false;
    A.footBlobs.set([]);
  }
  if (A.camOverride) { const o = A.camOverride; cam.position.set(o.pos[0], o.pos[1], o.pos[2]); cam.lookAt(o.target[0], o.target[1], o.target[2]); }
  if (cam.fov !== A.renderer.baseFov) { cam.fov = A.renderer.baseFov; cam.updateProjectionMatrix(); }
  if (A.sky) A.sky.position.copy(cam.position).setY(0);
}

// S6-20 / W5-S2-04: a start that fails shows a shared-plate card with a plain-language reason and Reload, keeping raw paths in console
export function bootReason(e) {
  const m = String(e?.message || e || '');
  if (/webgl|context|gpu|shader|renderer/i.test(m)) return 'graphics could not start in this browser.';
  if (/could not load|track|pack|script|load|fetch|network|404/i.test(m)) return 'a required game file did not finish loading.';
  return 'an unexpected startup problem occurred.';
}
function bootFailed(e) {
  console.error(e);
  const card = document.querySelector('#boot-fail');
  if (!card) return;
  const why = card.querySelector('#boot-fail-why'), again = card.querySelector('#boot-reload');
  if (why) why.textContent = 'Could not start: ' + bootReason(e);
  if (again) again.onclick = () => location.reload();
  card.hidden = false;
  if (again) again.focus();
}
boot().catch(bootFailed);
