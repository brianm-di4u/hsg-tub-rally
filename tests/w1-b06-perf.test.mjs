// W1-B06 (W6-S6-08): Low scene resolution, tier-before-construct, frustum culling, contact cache, minimap & FX invalidation.
export const tests = [
  {
    name: 'w1-b06 low buffer cap and tier-before-construct',
    async run(t) {
      await t.waitIdle(8000);
      if (t.viewport === 'mobile') {
        await t.game('newGame', { track: 'bathhouse-row', paused: true, seed: 7 });
        const s = await t.state();
        t.equal(s.render.tier, 'low', 'mobile starts on Low tier');
        t.equal(s.render.mode, 'native', 'native presentation mode preserved');
        t.expect(s.render.w >= 390 && s.render.h >= 844, `native backing store covers 390x844 (got ${s.render.w}x${s.render.h})`);
        t.expect(s.render.sceneW <= 332 && s.render.sceneH <= 717, `Low scene at 390x844 is at most 332x717 (got ${s.render.sceneW}x${s.render.sceneH})`);
        const hudRect = await t.page.evaluate(() => {
          const r = document.getElementById('hud').getBoundingClientRect();
          return { w: Math.round(r.width), h: Math.round(r.height) };
        });
        t.expect(hudRect.w >= 390 && hudRect.h >= 844, `HUD remains native viewport size (${hudRect.w}x${hudRect.h})`);
      } else {
        await t.game('newGame', { track: 'bathhouse-row', paused: true, seed: 7 });
        let s = await t.state();
        t.equal(s.render.builtTier, 'medium', 'desktop starts at Medium');
        await t.game('act', 'governorDown', 'low');
        await t.game('newGame', { track: 'bathhouse-row', paused: true, seed: 7 });
        s = await t.state();
        t.equal(s.render.builtTier, 'low', 'next race builds at stepped-down Low tier');
        t.expect(s.render.w === 1280 && s.render.h === 800, `native presentation keeps 1280x800 backing store (got ${s.render.w}x${s.render.h})`);
        t.expect(s.render.sceneW === Math.round(1280 * 0.85) && s.render.sceneH === Math.round(800 * 0.85), `Low desktop scene uses 0.85 scale (got ${s.render.sceneW}x${s.render.sceneH})`);
      }
    },
  },
  {
    name: 'w1-b06 culling, contact cache, minimap and fx upload guards',
    async run(t) {
      await t.waitIdle(8000);
      await t.game('newGame', { track: 'graybox', team: 'engine-six', classId: 'soak', paused: true, seed: 7 });
      await t.game('step', 240);
      await t.waitFrames(3);
      const res = await t.page.evaluate(async () => {
        const { App } = window.TR_APP;
        const v0 = App.views[0];
        const cullBefore = v0.mesh.frustumCulled === true && v0.water.frustumCulled === true;
        // Count minimap clears and particle uploads across 3 idle frames
        const mapCtx = App.hud.el.map.getContext('2d');
        const origClear = mapCtx.clearRect.bind(mapCtx);
        let mapClears = 0;
        mapCtx.clearRect = (...a) => { mapClears++; return origClear(...a); };
        const posAttr = App.fx.points.geometry.attributes.position;
        const posVer0 = posAttr.version;
        const blobVer0 = App.footBlobs.mesh.instanceMatrix.version;
        const waitF = (n) => new Promise(r => { const f = () => --n <= 0 ? r() : requestAnimationFrame(f); requestAnimationFrame(f); });
        await waitF(4);
        const idleMapClears = mapClears;
        const idlePosUploads = posAttr.version - posVer0;
        const idleBlobUploads = App.footBlobs.mesh.instanceMatrix.version - blobVer0;

        // Now move the kart and toggle mirror: minimap & contact cache must invalidate
        const contactBefore = { ...v0.contact };
        window.__game.act('teleport', 400, 0);
        window.__game.step(10);
        await waitF(2);
        const movedMapClears = mapClears - idleMapClears;
        const contactMoved = v0.contact.x !== contactBefore.x || v0.contact.z !== contactBefore.z || v0.contact.s !== contactBefore.s;
        App.hud.setMirror(!App.hud.mirror);
        await waitF(2);
        const mirrorMapClears = mapClears - idleMapClears - movedMapClears;
        App.hud.setMirror(!App.hud.mirror);

        // Fail-open culling guard when a part exceeds rigid envelope
        v0.setPart(0, 3.0, 0, 0);
        const failOpen = v0.mesh.frustumCulled === false && v0.water.frustumCulled === false;
        mapCtx.clearRect = origClear;
        return { cullBefore, idleMapClears, idlePosUploads, idleBlobUploads, movedMapClears, contactMoved, mirrorMapClears, failOpen };
      });
      t.log('guards', JSON.stringify(res));
      t.expect(res.cullBefore, 'crew and water meshes enable frustum culling with padded spheres');
      t.equal(res.idleMapClears, 0, 'minimap skips redundant redraws on unchanged frames');
      t.equal(res.idlePosUploads, 0, 'particle buffers skip redundant GPU uploads when idle');
      t.equal(res.idleBlobUploads, 0, 'FootBlobs skips redundant instanceMatrix uploads when idle');
      t.expect(res.movedMapClears >= 1, 'minimap redraws immediately after kart movement');
      t.expect(res.contactMoved, 'terrain contact cache invalidates on movement/teleport');
      t.expect(res.mirrorMapClears >= 1, 'minimap redraws immediately on mirror toggle');
      t.expect(res.failOpen, 'frustum culling fails open if a part exceeds rigid envelope');
    },
  },
];
