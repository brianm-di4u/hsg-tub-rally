// W4-S3-03 (fx-contact-outcome, tub-pose-single-impact, tr_motion_guarded_contact, tr_audio_protected, s3-defend):
// Browser verification across desktop Medium & mobile Low in sun (Bathhouse Row) & dusk (Park Avenue),
// normal & muted Reduced Motion, plus live audio cue verification for blocked vs unguarded contacts.
import fs from 'node:fs';
import path from 'node:path';

const SHOT_DIR = path.resolve(
  process.env.HSG_WORKSPACE || path.resolve(process.cwd(), '..', '..'),
  '_game_pipeline/runs/hsg-tub-rally-deep-1212/wf-7/wave-3-suites/w3-b03/contact-outcomes'
);

async function saveShot(page, viewport, name) {
  const dir = path.join(SHOT_DIR, viewport);
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
}

export const tests = [{
  name: 'W4-S3-03 contact outcomes: unguarded single spill vs guarded defense chips vs immune/Bubble across sun, dusk, Reduced Motion & audio',
  viewports: ['desktop', 'mobile'],
  async run(t) {
    await t.waitIdle(12000);
    await t.game('setState', { settings: { sound: false, tips: 'off', seenIntro: true, reducedMotion: false } });

    const setReduced = (val) => t.page.evaluate((v) => {
      document.body.classList.toggle('reduced-motion', v);
      if (window.TR_APP?.App) {
        window.TR_APP.App.reducedMotion = v;
        if (window.TR_APP.App.hud) window.TR_APP.App.hud.still = v;
      }
    }, val);

    const runScenario = async (track, team, reduced, tag) => {
      await setReduced(reduced);
      await t.game('newGame', {
        mode: 'quick', track, team, classId: 'soak',
        seed: 42, laps: 1, count: 8, paused: true,
      });
      await t.waitIdle(12000);
      await t.game('act', 'skipCountdown');
      await t.game('act', 'clock', 1400);

      // Helper: stage player at clean pack pose with one colliding soap + one independent live duck ahead-right
      const probeContact = async (mode, shotName = '') => {
        const res = await t.page.evaluate(({ m, red }) => {
          const { App } = window.TR_APP, r = App.race, tr = App.track;
          tr.zones = [];
          r.time = 10;
          r.items.bubbles.length = 0; r.items.tickets.length = 0; r.items.judges.length = 0; r.items.live.length = 0;
          r.drivers = r.karts.map(() => null);
          const me = r.karts[r.player], rv = r.karts.find((k) => k !== me);
          const p0 = tr.point(140, 0), c0 = tr.at(140), yaw0 = Math.atan2(c0.tx, c0.tz);
          Object.assign(me, {
            x: p0.x, y: p0.y, z: p0.z, s: 140, d: 0, yaw: yaw0,
            vf: 0, vl: 0, yawRate: 0, state: 'run', stateT: 0,
            bubbleT: m === 'bubble' ? 2.0 : 0,
            hitImmune: m === 'immune' ? 1.0 : 0,
            shield: m === 'guard1' ? 1 : m === 'guard3' ? 3 : 0,
            held: m === 'guard1' || m === 'guard3' ? 'loofah' : null,
            heldN: m === 'guard1' ? 1 : m === 'guard3' ? 3 : 0,
            dropped: null, events: [],
          });
          for (const key of Object.keys(me.items)) me.items[key] = true;
          me.water.gal = 30; me.water.spillFx = 0;
          // Position nearby pack rivals clearly ahead of the independent duck so duck 7002 stays live in view
          let ri = 0;
          r.karts.forEach((k) => {
            if (k === me) return;
            const sp = tr.wrapS(156 + ri * 5), dp = ri % 2 ? -2.2 : 2.2;
            ri++;
            const pk = tr.point(sp, dp), ck = tr.at(sp);
            Object.assign(k, { x: pk.x, y: pk.y, z: pk.z, s: sp, d: dp, yaw: Math.atan2(ck.tx, ck.tz), vf: 0, vl: 0, yawRate: 0, state: 'run', drift: 0, charge: 0, stage: 0, boostT: 0, hoseT: 0, sprayT: 0, events: [] });
            k.water.spillFx = 0;
          });
          App.fx.clear();
          App.hud.clearCall();
          App.cam.shake = 0; App.cam.punch = 0;
          App.prev = r.karts.map((k) => ({ x: k.x, y: k.y, z: k.z, yaw: k.yaw }));
          App.cam.snap();

          const fx = Math.sin(yaw0), fz = Math.cos(yaw0);
          // Colliding soap + second independent live duck 6 m ahead in open lane
          const pDuck = tr.point(146, 2.2);
          r.items.live.push(
            { id: 7001, type: 'soap', owner: rv.id, x: me.x - fx * 0.4, z: me.z - fz * 0.4, y: me.y + 0.25, vx: fx * 28, vz: fz * 28, s: me.s, bounces: 0, t: 0.8, ttl: 5 },
            { id: 7002, type: 'duck', owner: rv.id, target: rv.id, s: tr.wrapS(146), d: 2.2, x: pDuck.x, y: pDuck.y + 0.4, z: pDuck.z, v: 24, t: 0.8, ttl: 10 },
          );
          window.__game.step(1);
          const v = App.views[r.player];
          const fl = v.mat.uniforms.uFlash.value;
          const kinds = {};
          let liveLife = 0;
          for (let i = 0; i < App.fx.ps.length; i++) {
            if (App.fx.ps[i] > 0) { const k = Math.round(App.fx.pKind[i]); kinds[k] = (kinds[k] || 0) + 1; }
            if (App.fx.life[i] > 0) liveLife++;
          }
          return {
            gal: +me.water.gal.toFixed(2),
            state: me.state,
            shield: me.shield,
            heldN: me.heldN,
            lostPips: Object.values(me.items).filter((x) => !x).length,
            shake: +App.cam.shake.toFixed(3),
            punch: +App.cam.punch.toFixed(3),
            flashMag: +Math.hypot(fl.x, fl.y, fl.z).toFixed(4),
            secondThreatAlive: r.items.live.some((o) => o.id === 7002),
            effects: App.hud.el.effects.textContent,
            status: App.hud.el.itemStatus.textContent,
            call: App.hud.el.call.textContent,
            kinds,
            liveLife,
            litSubmitted: App.fx.stats.litSubmitted,
            draws: App.renderer.info.draws,
            tris: App.renderer.info.tris,
            tier: App.tier,
            reduced: red,
          };
        }, { m: mode, red: reduced });

        await t.waitFrames(2);
        // Re-read particle kinds & draws after render frame flushes frameEvents -> Fx.update
        const afterRender = await t.page.evaluate(() => {
          const { App } = window.TR_APP, v = App.views[App.race.player], fl = v.mat.uniforms.uFlash.value;
          const kinds = {};
          let liveLife = 0;
          for (let i = 0; i < App.fx.ps.length; i++) {
            if (App.fx.ps[i] > 0) { const k = Math.round(App.fx.pKind[i]); kinds[k] = (kinds[k] || 0) + 1; }
            if (App.fx.life[i] > 0) liveLife++;
          }
          return {
            kinds, liveLife,
            flashMag: +Math.hypot(fl.x, fl.y, fl.z).toFixed(4),
            draws: App.renderer.info.draws,
            tris: App.renderer.info.tris,
            effects: App.hud.el.effects.textContent,
            status: App.hud.el.itemStatus.textContent,
          };
        });
        if (shotName) await saveShot(t.page, t.viewport, shotName);
        return { ...res, ...afterRender };
      };

      const bare = await probeContact('bare', `${tag}-unguarded`);
      const guard1 = await probeContact('guard1', `${tag}-blocked`);
      const immune = await probeContact('immune');
      const bubble = await probeContact('bubble');
      t.log(tag, JSON.stringify({ bare, guard1, immune, bubble }));

      // Assertions: unguarded loss
      t.equal(bare.gal, 26.5, `${tag} bare: spends 3.5 gal`);
      t.equal(bare.state, 'circle', `${tag} bare: enters circle`);
      t.equal(bare.lostPips, 1, `${tag} bare: drops 1 gear item`);
      t.equal(bare.flashMag, 0, `${tag} bare: zero bleaching uFlash`);
      t.expect(bare.shake > 0 && bare.punch > 0, `${tag} bare: coordinated camera kick`);
      t.equal(bare.secondThreatAlive, true, `${tag} bare: independent second threat survives`);
      if (!reduced) {
        t.expect((bare.kinds[0] || 0) === 6 && (bare.kinds[2] || 0) === 4, `${tag} bare: single spill group 6 drops + 4 chips (${JSON.stringify(bare.kinds)})`);
      } else {
        t.equal(bare.liveLife, 0, `${tag} bare reduced: fxCount=0`);
        t.expect((bare.kinds[0] || 0) >= 2, `${tag} bare reduced: static rim spill drops shown`);
      }

      // Assertions: last Loofah guard block
      t.equal(guard1.gal, 30, `${tag} guard1: zero water loss`);
      t.equal(guard1.state, 'run', `${tag} guard1: stays running`);
      t.equal(guard1.shield, 0, `${tag} guard1: spent last layer`);
      t.equal(guard1.lostPips, 0, `${tag} guard1: crew cargo intact`);
      t.equal(guard1.shake, 0, `${tag} guard1: zero damage shake`);
      t.equal(guard1.punch, 0, `${tag} guard1: zero damage punch`);
      t.equal(guard1.flashMag, 0, `${tag} guard1: zero uFlash`);
      t.equal(guard1.secondThreatAlive, true, `${tag} guard1: independent second threat survives`);
      t.equal(guard1.kinds[0] || 0, 0, `${tag} guard1: zero water spill drops`);
      t.expect((guard1.kinds[2] || 0) >= 4, `${tag} guard1: local guard-break chips present (${JSON.stringify(guard1.kinds)})`);
      if (reduced) t.equal(guard1.liveLife, 0, `${tag} guard1 reduced: static guard chips keep fxCount=0`);

      // Assertions: immunity & Bubble Bath
      for (const [label, r, wantHud] of [['immune', immune, /Protected/], ['bubble', bubble, /Bubble/]]) {
        t.equal(r.gal, 30, `${tag} ${label}: zero water loss`);
        t.equal(r.state, 'run', `${tag} ${label}: stays running`);
        t.equal(r.shake, 0, `${tag} ${label}: zero damage shake`);
        t.equal(r.punch, 0, `${tag} ${label}: zero damage punch`);
        t.equal(r.liveLife, 0, `${tag} ${label}: zero particle births`);
        t.expect(wantHud.test(r.effects) && wantHud.test(r.status), `${tag} ${label}: HUD status distinguishes state (${r.effects} / ${r.status})`);
      }

      const maxD = bare.tier === 'low' ? 120 : 200;
      t.expect(bare.draws <= maxD && guard1.draws <= maxD, `${tag}: within draw cap (${bare.draws}/${guard1.draws} <= ${maxD})`);
      await t.game('act', 'clock', null);
    };

    await runScenario('bathhouse-row', 'engine-six', false, 'sun');
    await runScenario('park-avenue', 'trail-shredders', true, 'dusk-reduced');

    // Audio onset check (tr_audio_protected): sound ON, 3-layer guard -> block 2 ducks -> throw last -> unguarded hit + immune slick
    await setReduced(false);
    await t.game('setState', { settings: { sound: true, tips: 'off', seenIntro: true, reducedMotion: false } });
    await t.game('newGame', {
      mode: 'quick', track: 'bathhouse-row', team: 'engine-six', classId: 'soak',
      seed: 42, laps: 1, count: 8, paused: true,
    });
    await t.waitIdle(12000);
    await t.game('act', 'skipCountdown');
    await t.page.keyboard.press('Shift');
    await t.page.waitForFunction(() => window.__game.getState().audio.ctx === 'running', null, { timeout: 5000 });

    const audioRes = await t.page.evaluate(() => {
      const { App } = window.TR_APP, r = App.race, tr = App.track;
      tr.zones = []; r.time = 10;
      r.items.bubbles.length = 0; r.items.tickets.length = 0; r.items.judges.length = 0; r.items.live.length = 0;
      r.drivers = r.karts.map(() => null);
      const me = r.karts[r.player], rv = r.karts.find((k) => k !== me);
      const p0 = tr.point(140, 0), c0 = tr.at(140), yaw0 = Math.atan2(c0.tx, c0.tz);
      Object.assign(me, { x: p0.x, y: p0.y, z: p0.z, s: 140, d: 0, yaw: yaw0, vf: 0, vl: 0, yawRate: 0, state: 'run', hitImmune: 0, bubbleT: 0, shield: 3, held: 'loofah', heldN: 3 });
      me.water.gal = 30;
      const pR = tr.point(260, 0);
      Object.assign(rv, { x: pR.x, y: pR.y, z: pR.z, s: 260, d: 0, vf: 0, vl: 0 });

      const cuesSince = (n0) => {
        const st = App.audioState();
        const delta = st.cueN - n0;
        return delta > 0 ? st.cues.slice(-delta) : [];
      };
      const sendDuck = (id) => {
        r.items.live.push({ id, type: 'duck', owner: rv.id, target: me.id, s: tr.wrapS(me.s - 0.3), d: 0, x: me.x, y: me.y + 0.4, z: me.z, v: 30, t: 0.8, ttl: 10 });
      };

      // Block duck #1 (3 -> 2)
      let n0 = App.audioState().cueN; App.cam.shake = 0; App.cam.punch = 0;
      sendDuck(801); window.__game.step(1);
      const b1 = { shield: me.shield, heldN: me.heldN, gal: me.water.gal, shake: App.cam.shake, cues: cuesSince(n0) };

      // Block duck #2 (2 -> 1)
      n0 = App.audioState().cueN; App.cam.shake = 0; App.cam.punch = 0;
      sendDuck(802); window.__game.step(1);
      const b2 = { shield: me.shield, heldN: me.heldN, gal: me.water.gal, shake: App.cam.shake, cues: cuesSince(n0) };

      // Throw last layer (1 -> empty)
      n0 = App.audioState().cueN;
      window.__game.act('input', { asked: true, push: 0, steer: 0, rawSteer: 0, brake: false, item: true });
      window.__game.step(1);
      window.__game.act('input', null);
      const thr = { shield: me.shield, heldN: me.heldN, held: me.held, cues: cuesSince(n0) };

      // Unguarded duck hit -> one coordinated 'hit' cue, -4 gal, camera kick
      r.items.live.length = 0;
      n0 = App.audioState().cueN; App.cam.shake = 0; App.cam.punch = 0;
      sendDuck(803); window.__game.step(1);
      const unguarded = { state: me.state, gal: me.water.gal, shake: +App.cam.shake.toFixed(2), punch: +App.cam.punch.toFixed(2), cues: cuesSince(n0) };

      // Protected slick under hitImmune -> zero cues, zero spin, zero loss
      me.state = 'run'; me.stateT = 0; me.hitImmune = 1.0; me.yawRate = 0; me.water.gal = 30;
      r.items.live = [{ id: 804, type: 'slick', owner: rv.id, x: me.x, y: me.y, z: me.z, s: me.s, t: 1, ttl: 20, arm: 0, armed: true, liveT: 1 }];
      n0 = App.audioState().cueN; App.cam.shake = 0;
      window.__game.step(1);
      const immSlick = { gal: me.water.gal, yawRate: me.yawRate, shake: App.cam.shake, cues: cuesSince(n0) };

      return { b1, b2, thr, unguarded, immSlick };
    });

    t.log('tr_audio_protected', JSON.stringify(audioRes));
    t.equal([audioRes.b1.shield, audioRes.b1.heldN, audioRes.b1.gal, audioRes.b1.shake], [2, 2, 30, 0], 'block 1: 3->2, 0 gal, 0 shake');
    t.expect(audioRes.b1.cues.includes('block') && !audioRes.b1.cues.includes('hit') && !audioRes.b1.cues.includes('snap'), 'block 1 cues: block without hit/snap: ' + JSON.stringify(audioRes.b1.cues));
    t.equal([audioRes.b2.shield, audioRes.b2.heldN, audioRes.b2.gal, audioRes.b2.shake], [1, 1, 30, 0], 'block 2: 2->1, 0 gal, 0 shake');
    t.expect(audioRes.b2.cues.includes('block') && !audioRes.b2.cues.includes('hit') && !audioRes.b2.cues.includes('snap'), 'block 2 cues: block without hit/snap: ' + JSON.stringify(audioRes.b2.cues));
    t.equal([audioRes.thr.shield, audioRes.thr.heldN, audioRes.thr.held], [0, 0, null], 'throw last layer: 1->empty');
    t.equal(audioRes.unguarded.gal, 26, 'unguarded duck loses 4 gal');
    t.equal(audioRes.unguarded.state, 'circle', 'unguarded duck enters circle');
    t.expect(audioRes.unguarded.shake >= 0.7 && audioRes.unguarded.punch >= 3, 'unguarded hit delivers coordinated camera kick');
    t.equal(audioRes.unguarded.cues.filter((c) => c === 'hit').length, 1, 'unguarded hit plays exactly one hit cue: ' + JSON.stringify(audioRes.unguarded.cues));
    t.equal([audioRes.immSlick.gal, audioRes.immSlick.yawRate, audioRes.immSlick.shake], [30, 0, 0], 'immune slick: 0 gal, 0 yaw, 0 shake');
    t.expect(!audioRes.immSlick.cues.includes('hit') && !audioRes.immSlick.cues.includes('block') && !audioRes.immSlick.cues.includes('snap'), 'immune slick plays zero damage/block cues');
  },
}];
