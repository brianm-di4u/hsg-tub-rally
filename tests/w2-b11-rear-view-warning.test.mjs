// W2-B11 (W2-P-N04 / W4-S3-10): rear-view & damped-camera incoming warning edge, stereo pan,
// Mirror parity, HUD size / hand layout clearance, and fact deferral.
export const tests = [
  {
    name: 'W2-P-N04 rear_view_incoming: warning edge and pan follow damped camera across Look Back, return, Mirror, HUD sizes, drift, and reduced motion',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await t.waitIdle(12000);
      await t.game('setState', { settings: { sound: true, music: true, ambience: true, volume: 0.6, seenIntro: true, hudSize: 'normal', reducedMotion: false } });
      // Unlock WebAudio via real gesture so sfxPan logs alert cues
      await t.page.mouse.click(20, 20);
      await t.game('newGame', { track: 'bathhouse-row', classId: 'soak', seed: 42, laps: 1, count: 8, paused: true });
      await t.waitIdle(12000);
      await t.game('act', 'skipCountdown');
      let clk = 1000;
      const tickClock = async (ms, frames = 2) => {
        clk += ms;
        await t.game('act', 'clock', clk);
        await t.waitFrames(frames);
      };
      await t.game('act', 'clock', clk);
      await t.waitFrames(2);

      const stageThreat = async (along, side, kind, id = 9001) => t.page.evaluate(([al, sd, kd, oid]) => {
        const { App } = window.TR_APP, r = App.race, me = r.karts[r.player];
        const fx = Math.sin(me.yaw), fz = Math.cos(me.yaw), rx = -fz, rz = fx;
        const x = me.x + fx * al + rx * sd, z = me.z + fz * al + rz * sd;
        const dx = me.x - x, dz = me.z - z, l = Math.hypot(dx, dz) || 1;
        r.items.live = kd === 'duck'
          ? [{ id: oid, type: 'duck', owner: 1, target: me.id, s: App.track.wrapS(me.s + al), d: me.d + sd, x, y: me.y + 0.4, z, v: 26, ttl: 12, t: 0.2 }]
          : [{ id: oid, type: 'soap', owner: 2, x, y: me.y + 0.3, z, vx: (dx / l) * 20, vz: (dz / l) * 20, s: me.s, bounces: 0, ttl: 12, t: 0.2 }];
      }, [along, side, kind, id]);

      const inspect = async () => t.page.evaluate(() => {
        const { App } = window.TR_APP, r = App.race, me = r.karts[r.player];
        const w = document.querySelector('.hud-warn');
        const rect = w.getBoundingClientRect();
        const o = r.items.live[0];
        let ndcX = null;
        if (o) {
          const v = new window.THREE.Vector3(o.x, o.y + 0.3, o.z).project(App.renderer.camera);
          ndcX = +(App.mirror ? -v.x : v.x).toFixed(3);
        }
        const cb = App.camBearing || { fx: 0, fz: 1 };
        const dx = o ? +(o.x - me.x).toFixed(2) : 0, dz = o ? +(o.z - me.z).toFixed(2) : 0;
        const along = dx * cb.fx + dz * cb.fz;
        const rawSide = -dx * cb.fz + dz * cb.fx;
        const dispSide = App.mirror ? -rawSide : rawSide;
        const expectedEdge = o ? (Math.abs(along) >= Math.abs(dispSide) ? (along < 0 ? 'behind' : 'ahead') : dispSide < 0 ? 'left' : 'right') : '';
        return {
          mirror: !!App.mirror,
          cam: { fx: +cb.fx.toFixed(3), fz: +cb.fz.toFixed(3), yaw: +App.cam.yaw.toFixed(3) },
          rel: { dx, dz },
          ndcX,
          expectedEdge,
          edge: w.dataset.edge || '',
          hidden: w.hidden,
          pan: +(App.hud.lastWarnPan || 0).toFixed(3),
          still: w.classList.contains('still'),
          anim: getComputedStyle(w.querySelector('i')).animationName,
          rect: { x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.width), h: Math.round(rect.height) },
        };
      });

      // 1. Side approaching soap at +10 m to kart-right: forward -> right, Look Back (keyboard KeyC) -> mid-sweep -> left
      await stageThreat(0, 10, 'soap', 9001);
      await tickClock(20);
      const fwd = await inspect();
      t.log('fwd-soap-right', JSON.stringify(fwd));
      t.equal(fwd.edge, 'right', 'forward view: soap on kart-right warns on right');
      t.expect(fwd.pan > 0.5, 'forward right pan positive: ' + fwd.pan);

      await t.page.keyboard.down('KeyC');
      // 25 ms step captures real mid-sweep damped camera angle between forward and rear
      await tickClock(25);
      const turning = await inspect();
      t.log('lookback-turning', JSON.stringify(turning));
      t.equal(turning.edge, turning.expectedEdge, 'mid-turn edge matches damped camera space');
      await t.shot('w2-b11-lookback-turning');

      // Advance clock across settled rear view (~400 ms total)
      await tickClock(200);
      await tickClock(200);
      const rear = await inspect();
      t.log('lookback-settled', JSON.stringify(rear));
      t.equal(rear.edge, 'left', 'settled rear view: kart-right threat warns on left');
      t.expect(rear.pan < -0.5, 'settled rear view pan negative (left): ' + rear.pan);
      await t.shot('w2-b11-lookback-settled');

      // Mirror in rear view flips once back to right
      await t.page.evaluate(() => { const a = window.TR_APP.App; a.mirror = true; a.hud.setMirror(true); });
      await tickClock(20);
      const rearMir = await inspect();
      t.log('lookback-mirror', JSON.stringify(rearMir));
      t.equal(rearMir.edge, 'right', 'Mirror exchanges rear-view left once to right');
      t.expect(rearMir.pan > 0.5, 'Mirror rear pan positive (right): ' + rearMir.pan);
      await t.shot('w2-b11-lookback-mirror');

      // Release Look Back: damped return sweep (lambda=5.5) tracks intermediate camera bearing before settling
      await t.page.keyboard.up('KeyC');
      await tickClock(40);
      const retMid = await inspect();
      t.log('return-turning-mirror', JSON.stringify(retMid));
      t.equal(retMid.edge, retMid.expectedEdge, 'return sweep edge follows damped camera');
      for (let i = 0; i < 6; i++) await tickClock(200, 1);
      await t.waitFrames(1);
      const retSettled = await inspect();
      t.log('return-settled-mirror', JSON.stringify(retSettled));
      t.equal(retSettled.edge, 'left', 'settled forward Mirror returns to left');
      t.expect(retSettled.pan < -0.5, 'settled forward Mirror pan negative: ' + retSettled.pan);

      // 2. Gamepad Look Back (button 3 = Y) + Large HUD + front/rear threats during drift
      await t.page.evaluate(() => {
        const a = window.TR_APP.App;
        a.mirror = false; a.hud.setMirror(false);
        a.save.settings.hudSize = 'large';
        document.documentElement.style.setProperty('--hud-k', '1.3225');
        document.documentElement.style.setProperty('--hud-user', '1.25');
        a.race.karts[a.race.player].drift = 1;
        window.__padBack = false;
        navigator.getGamepads = () => [{
          index: 0, connected: true, axes: [0, 0, 0, 0],
          buttons: Array.from({ length: 16 }, (_, i) => ({ pressed: i === 3 && !!window.__padBack, value: i === 3 && window.__padBack ? 1 : 0 })),
        }];
      });
      await stageThreat(-15, 0, 'duck', 9002);
      for (let i = 0; i < 3; i++) await tickClock(200, 1);
      await t.waitFrames(1);
      const duckFwd = await inspect();
      t.equal(duckFwd.edge, 'behind', 'rear duck in forward drift warns behind');

      await t.page.evaluate(() => { window.__padBack = true; });
      await tickClock(200);
      await tickClock(200);
      const duckRear = await inspect();
      t.log('pad-lookback-duck-drift', JSON.stringify(duckRear));
      t.equal(duckRear.edge, 'ahead', 'rear duck while pad Look Back during drift warns ahead');

      await stageThreat(14, 0, 'soap', 9003);
      await tickClock(20);
      const frontSoapRear = await inspect();
      t.equal(frontSoapRear.edge, 'behind', 'front soap while looking back warns behind');

      // 3. Muted + reduced motion: chevrons stay still and edge still tracks camera
      await t.page.evaluate(() => {
        const a = window.TR_APP.App;
        window.__padBack = false;
        a.save.settings.sound = false;
        a.reducedMotion = true;
        a.hud.still = true;
        a.race.karts[a.race.player].drift = 0;
      });
      await stageThreat(0, 10, 'soap', 9004);
      for (let i = 0; i < 6; i++) await tickClock(200, 1);
      await t.waitFrames(1);
      const reducedFwd = await inspect();
      t.equal(reducedFwd.edge, 'right', 'reduced-motion muted warning still tracks camera');
      t.expect(reducedFwd.still && reducedFwd.anim === 'none', 'reduced-motion warning holds chevrons still');
      await t.game('act', 'clock', null);
    },
  },
  {
    name: 'W2-P-N04 fx-warning-camera: onset pan/edge agree under rear view, fact defers, single alert per threat, and zero HUD/control collisions across hands',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await t.waitIdle(12000);
      await t.game('setState', { settings: { sound: true, music: true, ambience: true, volume: 0.6, seenIntro: true, hudSize: 'normal', reducedMotion: false } });
      await t.page.mouse.click(20, 20);
      await t.game('newGame', { track: 'bathhouse-row', classId: 'soak', seed: 42, laps: 1, count: 8, paused: true });
      await t.waitIdle(12000);
      await t.game('act', 'skipCountdown');
      let clk = 1000;
      const tickClock = async (ms, frames = 2) => {
        clk += ms;
        await t.game('act', 'clock', clk);
        await t.waitFrames(frames);
      };
      await t.game('act', 'clock', clk);
      await t.waitFrames(2);

      // Hold Look Back until settled rear view, enable a visible local fact caption, then stage soap + more distant duck
      await t.page.keyboard.down('KeyC');
      await tickClock(200);
      await tickClock(200);
      const cueBefore = await t.page.evaluate(() => window.TR_APP.App.audioState().cueN);
      await t.page.evaluate(() => {
        const { App } = window.TR_APP, r = App.race, me = r.karts[r.player];
        r.time = 0.2;
        App.hud.fact = 'Bathhouse Row test fact caption for overlap check.';
        const fx = Math.sin(me.yaw), fz = Math.cos(me.yaw), rx = -fz, rz = fx;
        const sx = me.x + rx * 11, sz = me.z + rz * 11;
        const dx = me.x - fx * 20, dz = me.z - fz * 20;
        r.items.live = [
          { id: 9101, type: 'soap', owner: 2, x: sx, y: me.y + 0.3, z: sz, vx: -rx * 18, vz: -rz * 18, s: me.s, bounces: 0, ttl: 10, t: 0.2 },
          { id: 9102, type: 'duck', owner: 3, target: me.id, s: App.track.wrapS(me.s - 20), d: me.d, x: dx, y: me.y + 0.4, z: dz, v: 26, ttl: 10, t: 0.2 },
        ];
      });
      // Step once so stepItems fires incoming alert while rear view is active
      await t.game('step', 1);
      await tickClock(20);
      const onset = await t.page.evaluate((prevN) => {
        const { App } = window.TR_APP;
        const au = App.audioState();
        const delta = au.cueN - prevN;
        const alerts = delta > 0 ? au.cues.slice(-delta).filter((c) => c.startsWith('alert@')) : [];
        const w = document.querySelector('.hud-warn');
        const fact = document.querySelector('.hud-fact');
        const wr = w.getBoundingClientRect();
        const factVis = !!(fact && getComputedStyle(fact).display !== 'none' && fact.getBoundingClientRect().height > 0);
        const hit = (sel) => {
          const e = document.querySelector(sel);
          if (!e) return false;
          const r = e.getBoundingClientRect();
          if (!r.width || !r.height || getComputedStyle(e).visibility === 'hidden' || getComputedStyle(e).display === 'none') return false;
          return wr.left < r.right - 1 && wr.right > r.left + 1 && wr.top < r.bottom - 1 && wr.bottom > r.top + 1;
        };
        const overlaps = ['.hud-bl', '.hud-pips', '.hud-item', '.hud-tl', '.hud-tr', '#touch-steer', '#t-hop', '#t-push', '#t-brake', '#t-item', '#t-pause'].filter(hit);
        return {
          alerts,
          edge: w.dataset.edge,
          pan: +(App.hud.lastWarnPan || 0).toFixed(3),
          factVis,
          overlaps,
          wr: { x: Math.round(wr.x), y: Math.round(wr.y), w: Math.round(wr.width), h: Math.round(wr.height) },
          cueN: au.cueN,
        };
      }, cueBefore);
      t.log('onset-rear', JSON.stringify(onset));
      t.equal(onset.edge, 'left', 'onset edge in rear view is left');
      t.equal(onset.alerts.length, 1, 'nearest threat sounds alert once at onset');
      const alertPan = parseFloat(onset.alerts[0].split('@')[1]);
      t.expect(alertPan < -0.45 && onset.pan < -0.45, `onset stereo pan (${alertPan}) and HUD pan (${onset.pan}) agree on left`);
      t.equal(onset.factVis, false, 'fact caption defers while incoming warning is active');
      t.equal(onset.overlaps.length, 0, 'warning has zero overlap with gear or controls: ' + JSON.stringify(onset.overlaps));

      // Step again with the same live soap -> must NOT re-sound alert
      await t.game('step', 3);
      const afterAlerts = await t.page.evaluate((n0) => {
        const au = window.TR_APP.App.audioState();
        const delta = au.cueN - n0;
        return delta > 0 ? au.cues.slice(-delta).filter((c) => c.startsWith('alert@')) : [];
      }, onset.cueN);
      t.equal(afterAlerts.length, 0, 'already-warned soap does not repeat alert');

      // Release Look Back and check lefty + mirrored hand layout clearance too
      await t.page.keyboard.up('KeyC');
      await t.page.evaluate(() => {
        document.body.classList.add('lefty');
        const a = window.TR_APP.App;
        a.mirror = true; a.hud.setMirror(true);
      });
      for (let i = 0; i < 6; i++) await tickClock(200, 1);
      await t.waitFrames(1);
      const settledLefty = await t.page.evaluate(() => {
        const w = document.querySelector('.hud-warn');
        const wr = w.getBoundingClientRect();
        const hit = (sel) => {
          const e = document.querySelector(sel);
          if (!e) return false;
          const r = e.getBoundingClientRect();
          if (!r.width || !r.height || getComputedStyle(e).visibility === 'hidden' || getComputedStyle(e).display === 'none') return false;
          return wr.left < r.right - 1 && wr.right > r.left + 1 && wr.top < r.bottom - 1 && wr.bottom > r.top + 1;
        };
        const overlaps = ['.hud-bl', '.hud-pips', '.hud-item', '.hud-tl', '.hud-tr', '#touch-steer', '#t-hop', '#t-push', '#t-brake', '#t-item', '#t-pause'].filter(hit);
        return { edge: w.dataset.edge, hidden: w.hidden, overlaps };
      });
      t.log('settled-lefty-mirror', JSON.stringify(settledLefty));
      t.expect(!settledLefty.hidden && settledLefty.edge !== '', 'warning remains visible through transition');
      t.equal(settledLefty.overlaps.length, 0, 'lefty + Mirror has zero overlap with gear or controls: ' + JSON.stringify(settledLefty.overlaps));
      await t.shot('w2-b11-onset-lefty-mirror');
      await t.game('act', 'clock', null);
    },
  },
];
