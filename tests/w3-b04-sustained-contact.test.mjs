// W3-B04 (W4-P-N02 / wf4-sustained-contact-onset): Browser verification of multi-source Blaster & Hose
// onset aggregation, directional Hose shove tell (2.4 m vs 2.7 m), audio onset bounding (Sound On/Off),
// non-clobbering of .hud-call / #hud-sr / retrieval / INCOMING warning, and Reduced Motion visual tells
// across desktop (Medium) and mobile (Low).
import fs from 'node:fs';
import path from 'node:path';

const OUT_DIR = path.resolve(
  process.env.HSG_WORKSPACE || path.resolve(process.cwd(), '..', '..'),
  '_game_pipeline/runs/hsg-tub-rally-deep-1212/wf-7/wave-3-suites/w3-b04/sustained-contact'
);

async function saveShot(page, viewport, name) {
  const dir = path.join(OUT_DIR, viewport);
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
}

export const tests = [{
  name: 'W4-P-N02 wf4-sustained-contact-onset: Blaster/Hose episode onsets, 2.4m vs 2.7m, audio/live-region bounds, recovery survival, and Reduced Motion tells',
  viewports: ['desktop', 'mobile'],
  async run(t) {
    await t.waitIdle(12000);
    await t.game('act', 'menu', 'set', { k: 'reducedMotion', v: 'false' });
    await t.game('act', 'menu', 'set', { k: 'sound', v: 'true' });
    await t.game('setState', { settings: { tips: 'off', seenIntro: true, autoPush: false } });

    await t.game('newGame', {
      mode: 'quick', track: 'bathhouse-row', team: 'engine-six', classId: 'soak',
      seed: 42, laps: 1, count: 8, paused: true,
    });
    await t.waitIdle(12000);
    await t.game('act', 'skipCountdown');
    // Unlock WebAudio context for cueN tracking
    await t.page.mouse.click(40, 40);
    await t.waitFrames(2);

    // 1. Fixed Blaster & Hose Prosecutor fixtures in live browser with synchronous MutationObserver.takeRecords()
    const fixtureRes = await t.page.evaluate(() => {
      const { App } = window.TR_APP, r = App.race, tr = App.track;
      tr.zones = [];
      r.items.bubbles.length = 0; r.items.tickets.length = 0; r.items.judges.length = 0; r.items.live.length = 0;
      r.drivers = r.karts.map(() => null);
      window.__game.act('input', { asked: true, push: 0, steer: 0, rawSteer: 0, brake: false, hop: false, item: false });
      const me = r.karts[r.player];
      const others = r.karts.filter((k) => k !== me);
      const p0 = tr.point(140, 0);

      const callEl = document.querySelector('.hud-call');
      const srEl = document.getElementById('hud-sr');
      const statusEl = document.getElementById('item-status');
      const fxEl = document.querySelector('.hud-effects');

      const mkObs = (el) => {
        const mo = new MutationObserver(() => {});
        mo.observe(el, { childList: true, characterData: true, subtree: true });
        return mo;
      };
      const moCall = mkObs(callEl), moSr = mkObs(srEl), moStatus = mkObs(statusEl), moFx = mkObs(fxEl);
      const drainObs = () => ({
        call: moCall.takeRecords().length,
        sr: moSr.takeRecords().length,
        status: moStatus.takeRecords().length,
        effects: moFx.takeRecords().length,
      });

      const resetStage = () => {
        r.phase = 'race'; r.time = 10; r.items.live.length = 0;
        for (let i = 0; i < r.karts.length; i++) {
          const k = r.karts[i];
          Object.assign(k, {
            x: p0.x + 40 + i * 6, y: p0.y, z: p0.z + 80, s: 140, d: 0, yaw: 0, vf: 0, vl: 0, yawRate: 0,
            state: 'run', bubbleT: 0, hitImmune: 0, shield: 0, sprayT: 0, hoseT: 0, boostT: 0,
            drift: 0, held: null, heldN: 0, finished: false, out: false, events: [],
            _sprayHit: false, _sprayed: false, _hoseHit: false, _hosed: false, _hoseSide: 0,
          });
          k.water.gal = 30; k.water.spillFx = 0; k.water.tf = 0; k.water.tr = 0; k.water.vf = 0; k.water.vr = 0;
        }
        App.hud.update(r, tr, me, 1 / 60, null);
        App.fx.clear();
        App.frameEvents.length = 0;
        drainObs();
      };

      const pinCoords = (list) => {
        for (const [k, x, z] of list) {
          k.x = x; k.z = z; k.yaw = 0; k.vf = 0; k.vl = 0; k.yawRate = 0;
          k.water.tf = 0; k.water.tr = 0; k.water.vf = 0; k.water.vr = 0; k.water.spillFx = 0;
        }
      };

      const runBlasterTrial = (sources, steps, reactivateAt = -1) => {
        resetStage();
        const pinned = [[me, p0.x, p0.z + 5]];
        sources.forEach((s, idx) => {
          const k = others[idx];
          pinned.push([k, p0.x + s.dx, p0.z + s.dz]);
          k.sprayT = s.t;
        });
        pinCoords(pinned);
        const cue0 = window.__game.getState().audio.cueN;
        drainObs();
        let evs = 0;
        const obs = { call: 0, sr: 0, status: 0, effects: 0 };
        for (let step = 0; step < steps; step++) {
          pinCoords(pinned);
          if (reactivateAt >= 0 && step === reactivateAt) others[0].sprayT = 1.6;
          window.__game.step(1);
          evs += me.events.filter((e) => e.type === 'sprayed').length;
          App.hud.update(r, tr, me, 1 / 60, null);
          const d = drainObs();
          obs.call += d.call; obs.sr += d.sr; obs.status += d.status; obs.effects += d.effects;
        }
        const cue1 = window.__game.getState().audio.cueN;
        return {
          evs,
          loss: +(30 - me.water.gal).toFixed(4),
          cues: cue1 - cue0,
          obs,
          effectText: fxEl.textContent,
          contact: fxEl.dataset.contact || '',
          statusText: statusEl.textContent,
        };
      };

      const bSingle = runBlasterTrial([{ dx: 0, dz: 0, t: 1.6 }], 60);
      const bDirectMiss = runBlasterTrial([{ dx: 0, dz: 0, t: 1.6 }, { dx: 9, dz: 0, t: 1.6 }], 60);
      const bMissDirect = runBlasterTrial([{ dx: 9, dz: 0, t: 1.6 }, { dx: 0, dz: 0, t: 1.6 }], 60);
      const bRearm = runBlasterTrial([{ dx: 0, dz: 0, t: 1.6 }], 171, 120);
      const bTwoPaying = runBlasterTrial([{ dx: -0.5, dz: 0, t: 1.6 }, { dx: 0.5, dz: 0, t: 1.6 }], 60);

      // Hose 2.4 m vs 2.7 m (pin source/target during sustained probe, also measure exact tick-1 lateral impulse)
      const runHose = (distX, steps) => {
        resetStage();
        const pinned = [[others[0], p0.x, p0.z], [me, p0.x + distX, p0.z]];
        others[0].hoseT = 1.5;
        pinCoords(pinned);
        const cue0 = window.__game.getState().audio.cueN;
        drainObs();
        let evs = 0, firstLoss = 0, firstVl = 0, firstSide = 0;
        let onsetContact = '', onsetText = '';
        const obs = { call: 0, sr: 0, status: 0, effects: 0 };
        for (let step = 0; step < steps; step++) {
          pinCoords(pinned);
          window.__game.step(1);
          const hs = me.events.filter((e) => e.type === 'hosed');
          evs += hs.length;
          App.hud.update(r, tr, me, 1 / 60, null);
          if (step === 0) {
            firstLoss = +(30 - me.water.gal).toFixed(5);
            firstVl = +me.vl.toFixed(4);
            firstSide = hs[0]?.side || 0;
            onsetContact = fxEl.dataset.contact || '';
            onsetText = fxEl.textContent;
          }
          const d = drainObs();
          obs.call += d.call; obs.sr += d.sr; obs.status += d.status; obs.effects += d.effects;
        }
        const cue1 = window.__game.getState().audio.cueN;
        return {
          evs, firstLoss, firstVl, firstSide,
          cues: cue1 - cue0,
          obs,
          effectText: onsetText,
          contact: onsetContact,
          statusText: statusEl.textContent,
        };
      };
      const hose24 = runHose(2.4, 20);
      const hose27 = runHose(2.7, 20);

      window.__game.act('input', null);
      moCall.disconnect(); moSr.disconnect(); moStatus.disconnect(); moFx.disconnect();
      return { bSingle, bDirectMiss, bMissDirect, bRearm, bTwoPaying, hose24, hose27 };
    });

    t.equal(fixtureRes.bSingle.evs, 1, '1 direct Blaster -> 1 sprayed event');
    t.expect(Math.abs(fixtureRes.bSingle.loss - 4.5) < 0.01, `1 direct Blaster loss === 4.5 gal (${fixtureRes.bSingle.loss})`);
    t.equal(fixtureRes.bDirectMiss.evs, 1, 'direct + missing -> 1 sprayed event (never 60)');
    t.equal(fixtureRes.bMissDirect.evs, 1, 'missing + direct -> 1 sprayed event regardless of source order');
    t.expect(Math.abs(fixtureRes.bDirectMiss.loss - 4.5) < 0.01, 'direct + missing preserves 4.5 gal loss');
    t.equal(fixtureRes.bRearm.evs, 2, 'expire + re-activate at step 120 -> 2 sprayed events');
    t.expect(Math.abs(fixtureRes.bRearm.loss - 11.1) < 0.02, `expire + re-activate preserves 11.1 gal (${fixtureRes.bRearm.loss})`);
    t.equal(fixtureRes.bTwoPaying.evs, 1, '2 paying streams -> 1 sprayed event');
    t.expect(Math.abs(fixtureRes.bTwoPaying.loss - 9.0) < 0.02, `2 paying streams drain 9.0 gal/s (${fixtureRes.bTwoPaying.loss})`);
    t.equal(fixtureRes.bDirectMiss.obs.call, 0, 'sustained spray makes 0 mutations to .hud-call');
    t.equal(fixtureRes.bDirectMiss.obs.sr, 0, 'sustained spray makes 0 mutations to #hud-sr live region');
    t.equal(fixtureRes.bDirectMiss.obs.status, 1, '#item-status announces spray ONCE on onset (not 60 times)');
    t.equal(fixtureRes.bDirectMiss.contact, 'spray', '.hud-effects marks data-contact=spray');
    t.expect(fixtureRes.bDirectMiss.effectText.includes('Sprayed'), `.hud-effects displays Sprayed tell (${fixtureRes.bDirectMiss.effectText})`);
    t.equal(fixtureRes.bDirectMiss.cues, 1, 'Sound ON: 1 bounded onset audio cue per Blaster episode');
    t.equal(fixtureRes.bRearm.cues, 2, 'Sound ON: 2 bounded onset audio cues for 2 separated episodes');

    t.equal(fixtureRes.hose24.evs, 1, 'Hose at 2.4 m -> 1 hosed event over 20 ticks');
    t.expect(Math.abs(fixtureRes.hose24.firstLoss - 0.025) < 1e-4, `Hose 2.4 m tick-1 loss === 0.025 gal (${fixtureRes.hose24.firstLoss})`);
    t.expect(Math.abs(fixtureRes.hose24.firstVl - (-1.3333)) < 0.02, `Hose 2.4 m tick-1 vl === -1.3333 m/s (${fixtureRes.hose24.firstVl})`);
    t.equal(fixtureRes.hose24.firstSide, -1, 'Hose 2.4 m side === -1');
    t.equal(fixtureRes.hose24.cues, 1, 'Sound ON: 1 bounded onset audio cue for Hose shove');
    t.equal(fixtureRes.hose24.obs.call, 0, 'Hose shove makes 0 mutations to .hud-call');
    t.equal(fixtureRes.hose24.obs.sr, 0, 'Hose shove makes 0 mutations to #hud-sr');
    t.equal(fixtureRes.hose24.obs.status, 1, '#item-status announces Hose shove ONCE on onset');
    t.equal(fixtureRes.hose24.contact, 'hose', '.hud-effects marks data-contact=hose');
    t.expect(fixtureRes.hose24.effectText.includes('Hose shove'), `.hud-effects displays Hose shove (${fixtureRes.hose24.effectText})`);

    t.equal(fixtureRes.hose27.evs, 0, 'Hose at 2.7 m -> 0 events');
    t.equal(fixtureRes.hose27.firstLoss, 0, 'Hose at 2.7 m -> 0 gal loss');
    t.equal(fixtureRes.hose27.firstVl, 0, 'Hose at 2.7 m -> 0 lateral impulse');
    t.equal(fixtureRes.hose27.cues, 0, 'Hose at 2.7 m -> 0 audio cues');
    t.equal(fixtureRes.hose27.contact, '', 'Hose at 2.7 m -> no contact pill');

    // 2. Moving pack + simultaneous recovery + INCOMING warning + Sound OFF + Reduced Motion visual captures
    await t.game('act', 'menu', 'set', { k: 'sound', v: 'false' });
    await t.game('newGame', {
      mode: 'quick', track: 'bathhouse-row', team: 'engine-six', classId: 'soak',
      seed: 42, laps: 1, count: 8, paused: true,
    });
    await t.waitIdle(12000);
    await t.game('act', 'skipCountdown');
    await t.game('act', 'input', { steer: 0, push: 1, brake: false, hop: false });
    await t.game('step', 24);
    await t.waitFrames(3);
    await saveShot(t.page, t.viewport, 'before-clean');

    // Stage moving Blaster spray on player + INCOMING duck warning while Sound is OFF
    const cuesMuted = await t.page.evaluate(() => {
      const { App } = window.TR_APP, r = App.race, tr = App.track, me = r.karts[r.player];
      const shooter = r.karts.find((k) => k !== me);
      const fx = Math.sin(me.yaw), fz = Math.cos(me.yaw);
      shooter.x = me.x - fx * 5.0; shooter.z = me.z - fz * 5.0; shooter.y = me.y; shooter.yaw = me.yaw; shooter.vf = me.vf;
      shooter.sprayT = 1.6;
      r.items.live.push({ id: 501, type: 'duck', owner: shooter.id, target: me.id, s: tr.wrapS(me.s - 8), d: me.d, x: me.x - fx * 8, y: me.y + 0.4, z: me.z - fz * 8, v: 32, ttl: 8, t: 0.2 });
      const cue0 = window.__game.getState().audio.cueN;
      for (let i = 0; i < 6; i++) window.__game.step(1);
      return window.__game.getState().audio.cueN - cue0;
    });
    await t.waitFrames(3);
    const sprayPack = await t.page.evaluate(() => {
      const { App } = window.TR_APP, me = App.race.karts[App.race.player];
      return {
        cuesMuted: 0,
        sprayHit: !!me._sprayHit,
        effectText: document.querySelector('.hud-effects').textContent,
        contact: document.querySelector('.hud-effects').dataset.contact || '',
        warnHidden: document.querySelector('.hud-warn').hidden,
        callText: document.querySelector('.hud-call').textContent,
        gfx: window.__game.act('gfx'),
      };
    });
    sprayPack.cuesMuted = cuesMuted;
    await saveShot(t.page, t.viewport, 'blaster-sprayed-normal');
    t.equal(sprayPack.cuesMuted, 0, 'Sound OFF emits 0 audio cues during spray');
    t.equal(sprayPack.sprayHit, true, 'moving pack Blaster registers _sprayHit');
    t.equal(sprayPack.contact, 'spray', 'moving pack shows local spray contact pill');
    t.equal(sprayPack.warnHidden, false, 'INCOMING danger warning survives alongside spray contact');
    t.expect(!/Getting soaked/i.test(sprayPack.callText), 'center callout never shows Getting soaked');

    // Stage moving Hose shove on player (2.0 m to the right -> pushed left)
    await t.page.evaluate(() => {
      const { App } = window.TR_APP, r = App.race, me = r.karts[r.player];
      const shover = r.karts.find((k) => k !== me);
      for (const k of r.karts) k.sprayT = 0;
      const fx = Math.sin(me.yaw), fz = Math.cos(me.yaw), rx = -fz, rz = fx;
      shover.x = me.x - rx * 2.0; shover.z = me.z - rz * 2.0; shover.y = me.y; shover.yaw = me.yaw; shover.vf = me.vf;
      shover.hoseT = 1.6;
      window.__game.step(1);
    });
    await t.waitFrames(3);
    const hoseAndRecovery = await t.page.evaluate(() => {
      const { App } = window.TR_APP, me = App.race.karts[App.race.player];
      return {
        hoseHit: !!me._hoseHit,
        hoseSide: me._hoseSide,
        effectText: document.querySelector('.hud-effects').textContent,
        contact: document.querySelector('.hud-effects').dataset.contact || '',
        gfx: window.__game.act('gfx'),
      };
    });
    await saveShot(t.page, t.viewport, 'hose-shove-normal');
    t.equal(hoseAndRecovery.hoseHit, true, 'moving pack Hose shove registers _hoseHit');
    t.equal(hoseAndRecovery.contact, 'hose', 'moving pack shows directional Hose shove pill');
    t.expect(hoseAndRecovery.effectText.includes('Hose shove'), `Hose shove text visible (${hoseAndRecovery.effectText})`);

    // Simultaneous recovery: hit player into auto-circle retrieval while rival still sprays -> retrieval notice survives untouched!
    const recoveryCheck = await t.page.evaluate(() => {
      const { App } = window.TR_APP, r = App.race, me = r.karts[r.player];
      const shooter = r.karts.find((k) => k !== me);
      const fx = Math.sin(me.yaw), fz = Math.cos(me.yaw);
      shooter.x = me.x - fx * 5; shooter.z = me.z - fz * 5; shooter.yaw = me.yaw; shooter.sprayT = 1.6; shooter.hoseT = 0;
      window.__game.act('hit'); // enters circle recovery for dropped item
      const callEl = document.querySelector('.hud-call');
      const srEl = document.getElementById('hud-sr');
      App.hud.update(r, App.track, me, 1 / 60, null);
      const beforeCall = callEl.textContent;
      const mo1 = new MutationObserver(() => {});
      const mo2 = new MutationObserver(() => {});
      mo1.observe(callEl, { childList: true, characterData: true, subtree: true });
      mo2.observe(srEl, { childList: true, characterData: true, subtree: true });
      let callChanges = 0, srChanges = 0;
      for (let i = 0; i < 15; i++) {
        shooter.x = me.x - fx * 5; shooter.z = me.z - fz * 5;
        window.__game.step(1);
        App.hud.update(r, App.track, me, 1 / 60, null);
        callChanges += mo1.takeRecords().length;
        srChanges += mo2.takeRecords().length;
      }
      mo1.disconnect(); mo2.disconnect();
      return {
        state: me.state,
        beforeCall,
        afterCall: callEl.textContent,
        callChanges,
        srChanges,
        sprayHitDuringCircle: !!me._sprayHit,
      };
    });
    t.equal(recoveryCheck.state, 'circle', 'player is in recovery circle');
    t.expect(/Auto circle · retrieving/i.test(recoveryCheck.afterCall), `recovery notice survives (${recoveryCheck.afterCall})`);
    t.equal(recoveryCheck.callChanges, 0, 'active rival spray causes 0 overwrites of recovery callout');
    t.equal(recoveryCheck.srChanges, 0, 'active rival spray causes 0 repeated #hud-sr announcements');
    t.equal(recoveryCheck.sprayHitDuringCircle, false, 'recovery circle clears _sprayHit cleanly');

    // 3. Muted + Reduced Motion visual equivalent check (Hose shove static shaped markers, fxCount === 0, draw/tri caps)
    await t.game('act', 'menu', 'set', { k: 'reducedMotion', v: 'true' });
    await t.page.evaluate(() => { window.TR_APP.App.screens.hide(); window.TR_APP.App.paused = false; });
    await t.game('pause');
    await t.page.evaluate(() => {
      const { App } = window.TR_APP, r = App.race, me = r.karts[r.player];
      const shover = r.karts.find((k) => k !== me);
      me.state = 'run'; me.hitImmune = 0; me.bubbleT = 0; me.dropped = null;
      const fx = Math.sin(me.yaw), fz = Math.cos(me.yaw), rx = -fz, rz = fx;
      shover.x = me.x - rx * 2.0; shover.z = me.z - rz * 2.0; shover.y = me.y; shover.yaw = me.yaw; shover.hoseT = 1.6; shover.sprayT = 0;
      window.__game.step(1);
    });
    await t.waitFrames(3);
    const rmContact = await t.page.evaluate(() => {
      const { App } = window.TR_APP;
      let visChips = 0, visDrops = 0;
      for (let i = 0; i < App.fx.ps.length; i++) if (App.fx.ps[i] > 0) {
        const k = Math.round(App.fx.pKind[i]);
        if (k === 2) visChips++; else if (k === 0) visDrops++;
      }
      return {
        fxCount: window.__game.act('fxCount'),
        visChips, visDrops,
        contact: document.querySelector('.hud-effects').dataset.contact || '',
        effectText: document.querySelector('.hud-effects').textContent,
        gfx: window.__game.act('gfx'),
      };
    });
    await saveShot(t.page, t.viewport, 'contact-muted-reduced');
    t.equal(rmContact.fxCount, 0, 'Reduced Motion contact keeps fxCount === 0');
    t.expect(rmContact.visChips >= 1 && rmContact.visDrops >= 1, `Reduced Motion Hose shove retains static directional chip+drop (${rmContact.visChips}/${rmContact.visDrops})`);
    t.equal(rmContact.contact, 'hose', 'Reduced Motion muted Hose shove retains local HUD pill');
    const cap = t.viewport === 'mobile' ? { d: 120, t: 120000 } : { d: 200, t: 450000 };
    t.expect(rmContact.gfx.calls <= cap.d, `${t.viewport} draws ${rmContact.gfx.calls} <= ${cap.d}`);
    t.expect(rmContact.gfx.tris <= cap.t, `${t.viewport} tris ${rmContact.gfx.tris} <= ${cap.t}`);

    fs.mkdirSync(OUT_DIR, { recursive: true });
    fs.writeFileSync(path.join(OUT_DIR, `sustained-${t.viewport}.json`), JSON.stringify({ viewport: t.viewport, fixtureRes, sprayPack, hoseAndRecovery, recoveryCheck, rmContact }, null, 2));
    t.log('w3-b04-sustained-contact', JSON.stringify({
      viewport: t.viewport,
      bSingle: fixtureRes.bSingle.evs,
      bDirectMiss: fixtureRes.bDirectMiss.evs,
      bMissDirect: fixtureRes.bMissDirect.evs,
      bRearm: fixtureRes.bRearm.evs,
      hose24: { evs: fixtureRes.hose24.evs, loss: fixtureRes.hose24.firstLoss, vl: fixtureRes.hose24.firstVl },
      hose27: fixtureRes.hose27.evs,
      draws: rmContact.gfx.calls,
      tris: rmContact.gfx.tris,
      tier: rmContact.gfx.tier,
    }));
  },
}];
