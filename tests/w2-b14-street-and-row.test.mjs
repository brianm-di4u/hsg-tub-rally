// W2-B14 browser verification:
//   - W3-S3-01 (street_deck_contact): fans, lamps, trunks, rails, and Quick + 3-stop Row judge booths on rendered deck
//   - W3-S3-04 (bench_grade_support): Bridge Street 866-906 m and Sunset Ridge start benches grounded on deck outside lane
//   - W3-S3-02 (row_bay_orientation): upright painted Row bathhouse arches (Maurice/Quapaw/Fordyce), ground glass, and revisit parity
import fs from 'node:fs';
import path from 'node:path';

const SHOT_DIR = path.resolve(
  process.env.HSG_WORKSPACE || path.resolve(process.cwd(), '..', '..'),
  '_game_pipeline/runs/hsg-tub-rally-deep-1212/wf-7/wave-2-suites/w2-b14',
);

async function saveShot(t, name) {
  const dir = path.join(SHOT_DIR, t.viewport);
  fs.mkdirSync(dir, { recursive: true });
  await t.page.screenshot({ path: path.join(dir, `${name}.png`) });
}

export const tests = [
  {
    name: 'W3-S3-01 street_deck_contact: Bathhouse Row, Park Avenue, Bridge Street and 3-stop Row grounding (regular & Mirror)',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await t.waitIdle(12000);
      await t.game('act', 'menu', 'set', { k: 'sound', v: 'false' });
      const mobile = t.viewport === 'mobile';
      const maxD = mobile ? 120 : 200;
      const maxT = mobile ? 120000 : 450000;

      for (const trackId of ['bathhouse-row', 'park-avenue', 'bridge-street']) {
        await t.game('newGame', { mode: 'quick', track: trackId, team: 'engine-six', classId: 'soak', seed: 42, paused: true });
        await t.waitIdle(12000);
        await t.game('step', 200);
        await t.waitFrames(4);

        const stats = await t.page.evaluate(() => {
          const { App } = window.TR_APP;
          const THREE = window.THREE;
          const tr = App.track;
          const world = App.world;
          world.updateMatrixWorld(true);
          const sw = [], all = [];
          let railMeshes = 0;
          world.traverse((o) => {
            if (!o.isMesh) return;
            if (o.name.startsWith('rail#')) railMeshes++;
            if (o.name.startsWith('sidewalk#')) { sw.push(o); all.push(o); }
            else if (o.name.startsWith('terrain#') || o.name.startsWith('road:')) all.push(o);
          });
          const ray = new THREE.Raycaster(), down = new THREE.Vector3(0, -1, 0);
          const rayY = (x, z, refY) => {
            const pick = (m) => {
              ray.set(new THREE.Vector3(x, 1000, z), down);
              const h = ray.intersectObjects(m, false);
              if (!h.length) return null;
              h.sort((a, b) => Math.abs(a.point.y - refY) - Math.abs(b.point.y - refY));
              return h[0].point.y;
            };
            const ySw = pick(sw);
            if (ySw != null && Math.abs(ySw - refY) < 4) return ySw;
            return pick(all);
          };

          let fanN = 0, fanBad = 0, fanMax = 0;
          const crowd = world.getObjectByName('crowd');
          if (crowd) {
            const a = crowd.instanceMatrix.array;
            for (let i = 0; i < crowd.count; i++) {
              // Skip instances collapsed by clearAround near booths
              if (a[i * 16] === 0 && a[i * 16 + 5] === 0 && a[i * 16 + 10] === 0) continue;
              const x = a[i * 16 + 12], y = a[i * 16 + 13], z = a[i * 16 + 14];
              const gy = rayY(x, z, y);
              if (gy == null) continue;
              fanN++;
              const err = Math.abs(y - gy);
              if (err > fanMax) fanMax = err;
              if (err > 0.05) fanBad++;
            }
          }

          let lampN = 0, lampBad = 0, lampMax = 0;
          const sup = world.userData.supportAt;
          for (const p of tr.json.props || []) {
            if (p.type !== 'lamp') continue;
            const sp = tr.locate(p.x, p.z, p.s), sf = tr.surface(p.x, p.z, sp.s);
            let px = p.x, pz = p.z;
            if (tr.isStreetRail(sf.limType, sf.verge) && sf.ad < sf.lim + 0.35) {
              const q = tr.point(sf.s, (Math.sign(sf.d) || 1) * (sf.lim + 0.35));
              px = q.x; pz = q.z;
            }
            const py = sup(px, pz, sp.s);
            const gy = rayY(px, pz, py);
            if (gy == null) continue;
            lampN++;
            const err = Math.abs(py - gy);
            if (err > lampMax) lampMax = err;
            if (err > 0.05) lampBad++;
          }

          let treeN = 0, treeBad = 0, treeMax = 0;
          world.traverse((o) => {
            if (!o.isInstancedMesh || !o.name.startsWith('flora:')) return;
            const a = o.instanceMatrix.array;
            for (let i = 0; i < o.count; i++) {
              if (a[i * 16] === 0 && a[i * 16 + 5] === 0 && a[i * 16 + 10] === 0) continue;
              const x = a[i * 16 + 12], y = a[i * 16 + 13] + 0.1, z = a[i * 16 + 14];
              const gy = rayY(x, z, y);
              if (gy == null) continue;
              treeN++;
              const err = Math.abs(y - gy);
              if (err > treeMax) treeMax = err;
              if (err > 0.05) treeBad++;
            }
          });

          return {
            tier: App.builtTier || App.tier,
            hasSupportAt: typeof sup === 'function',
            railMeshes,
            fanN, fanBad, fanMax: +fanMax.toFixed(4),
            lampN, lampBad, lampMax: +lampMax.toFixed(4),
            treeN, treeBad, treeMax: +treeMax.toFixed(4),
            draws: App.renderer.info.draws,
            tris: App.renderer.info.tris,
          };
        });

        t.log(`${trackId}-deck`, JSON.stringify(stats));
        t.expect(stats.hasSupportAt, `${trackId} exposes world.userData.supportAt`);
        t.expect(stats.railMeshes >= 1, `${trackId} retains continuous street rail (${stats.railMeshes})`);
        t.equal(stats.fanBad, 0, `${trackId} active fans within 5 cm (max=${stats.fanMax} m, n=${stats.fanN})`);
        t.equal(stats.lampBad, 0, `${trackId} lamps within 5 cm (max=${stats.lampMax} m, n=${stats.lampN})`);
        t.equal(stats.treeBad, 0, `${trackId} trunks within 5 cm (max=${stats.treeMax} m, n=${stats.treeN})`);
        t.expect(stats.draws <= maxD, `${trackId} draws ${stats.draws} <= ${maxD}`);
        t.expect(stats.tris <= maxT, `${trackId} tris ${stats.tris} <= ${maxT}`);

        if (trackId === 'bridge-street') {
          await saveShot(t, 'w2-b14-bridge-chase');
        } else if (trackId === 'park-avenue') {
          // Move camera beside a graded Park Avenue lamp/crowd stretch (s ~ 600 m, previously +29.5 cm lamp error)
          const cam = await t.page.evaluate(() => {
            const { App } = window.TR_APP, tr = App.track;
            const c = tr.at(600), p = tr.point(600, 0), sup = App.world.userData.supportAt;
            const lp = tr.point(600, 7.0);
            const ly = sup(lp.x, lp.z, 600);
            return { pos: [p.x - c.tx * 12, p.y + 3.2, p.z - c.tz * 12], tgt: [lp.x, ly + 1.2, lp.z] };
          });
          await t.game('act', 'camAt', cam.pos, cam.tgt);
          await t.waitFrames(4);
          await saveShot(t, 'w2-b14-park-side');
          await t.game('act', 'camAt', null);
          await t.game('newGame', { mode: 'quick', track: 'park-avenue', team: 'engine-six', classId: 'soak', seed: 42, mirror: true, paused: true });
          await t.waitIdle(12000);
          await t.game('step', 200);
          await t.game('act', 'camAt', cam.pos, cam.tgt);
          await t.waitFrames(4);
          const mir = await t.page.evaluate(() => ({ mirror: window.TR_APP.App.mirror, tf: document.querySelector('#gl')?.style?.transform || '' }));
          t.expect(mir.mirror === true && mir.tf.includes('scaleX(-1)'), `Park Avenue Mirror view active (${JSON.stringify(mir)})`);
          await saveShot(t, 'w2-b14-park-side-mirror');
          await t.game('act', 'camAt', null);
        }
      }

      // Three-stop Rules of the Row: verify active booths and judge figures on sidewalk
      await t.game('newGame', { mode: 'row', track: 'bathhouse-row', team: 'engine-six', heatTeams: ['engine-six', 'lather-linen'], classId: 'soak', seed: 42, paused: true });
      await t.waitIdle(12000);
      await t.game('step', 200);
      await t.waitFrames(4);

      const rowBooths = await t.page.evaluate(() => {
        const { App } = window.TR_APP, THREE = window.THREE, tr = App.track, sup = App.world.userData.supportAt;
        const sw = [];
        App.world.updateMatrixWorld(true);
        App.world.traverse((o) => { if (o.isMesh && o.name.startsWith('sidewalk#')) sw.push(o); });
        const ray = new THREE.Raycaster(), down = new THREE.Vector3(0, -1, 0);
        const out = [];
        for (const st of App.race.row?.stops || []) {
          const c = tr.at(st.s), off = c.limL + 1.75, p = tr.point(st.s, -off);
          const yaw = Math.atan2(c.tx, c.tz) - Math.PI / 2, cy = Math.cos(yaw), sy = Math.sin(yaw);
          const figs = [-0.85, 0.85].map((dx) => {
            const fx = p.x + dx * cy + 1.45 * sy, fz = p.z - dx * sy + 1.45 * cy;
            const fy = sup(fx, fz, st.s);
            ray.set(new THREE.Vector3(fx, 1000, fz), down);
            const h = ray.intersectObjects(sw, false);
            return h.length ? +(fy - h[0].point.y).toFixed(4) : null;
          });
          out.push({ s: +st.s.toFixed(1), x: p.x, y: sup(p.x, p.z, st.s), z: p.z, figs });
        }
        return { count: out.length, booths: out, fxBooths: App.fx.booths.length, draws: App.renderer.info.draws, tris: App.renderer.info.tris };
      });
      t.log('row-booths', JSON.stringify(rowBooths));
      t.equal(rowBooths.count, 3, 'Rules of the Row places all 3 judge booths');
      for (const b of rowBooths.booths) {
        for (const err of b.figs) t.expect(err !== null && Math.abs(err) <= 0.05, `Row stop s=${b.s} judge figure on sidewalk (${err})`);
      }
      // Frame Stop 1 booth from street side
      const b0 = rowBooths.booths[0];
      const stopCam = await t.page.evaluate((s) => {
        const tr = window.TR_APP.App.track, c = tr.at(s), p = tr.point(s, -2.5);
        return [p.x - c.tx * 9, p.y + 2.4, p.z - c.tz * 9];
      }, b0.s);
      await t.game('act', 'camAt', stopCam, [b0.x, b0.y + 1.1, b0.z]);
      await t.waitFrames(4);
      await saveShot(t, 'w2-b14-row-booth');
      await t.game('act', 'camAt', null);
    },
  },
  {
    name: 'W3-S3-04 bench_grade_support: Bridge Street 866-906 m and Sunset Ridge start benches side profiles',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await t.waitIdle(12000);
      await t.game('act', 'menu', 'set', { k: 'sound', v: 'false' });

      // 1. Bridge Street seats 866-906 m
      await t.game('newGame', { mode: 'quick', track: 'bridge-street', team: 'engine-six', classId: 'soak', seed: 42, paused: true });
      await t.waitIdle(12000);
      await t.game('step', 10);
      await t.waitFrames(4);

      const bridgeBenches = await t.page.evaluate(() => {
        const { App } = window.TR_APP, THREE = window.THREE, tr = App.track, sup = App.world.userData.supportAt;
        const sw = [];
        App.world.updateMatrixWorld(true);
        App.world.traverse((o) => { if (o.isMesh && o.name.startsWith('sidewalk#')) sw.push(o); });
        const ray = new THREE.Raycaster(), down = new THREE.Vector3(0, -1, 0);
        const hit = (x, z) => { ray.set(new THREE.Vector3(x, 1000, z), down); const h = ray.intersectObjects(sw, false); return h.length ? h[0].point.y : null; };
        const out = [];
        for (const p of (tr.json.props || []).filter((x) => x.type === 'bench')) {
          const sp = tr.locate(p.x, p.z, p.s), sf = tr.surface(p.x, p.z, sp.s), sc = p.sc || 1;
          let px = p.x, pz = p.z;
          if (tr.isStreetRail(sf.limType, sf.verge) && sf.ad < sf.lim + 1.05 * sc) {
            const q = tr.point(sf.s, (Math.sign(sf.d) || 1) * (sf.lim + 1.05 * sc));
            px = q.x; pz = q.z;
          }
          const py = sup(px, pz, sp.s), deck = hit(px, pz);
          out.push({ s: +sp.s.toFixed(1), x: px, y: py, z: pz, yaw: p.yaw, seatAboveDeck: deck != null ? +((py + 0.505 * sc) - deck).toFixed(3) : null });
        }
        return out;
      });
      t.log('bridge-benches', JSON.stringify(bridgeBenches));
      t.equal(bridgeBenches.length, 5, 'Bridge Street has 5 target benches (866-906 m)');
      for (const b of bridgeBenches) {
        t.expect(b.seatAboveDeck >= 0.45 && b.seatAboveDeck <= 0.52, `Bridge bench s=${b.s} seatAboveDeck=${b.seatAboveDeck} in [0.45, 0.52]`);
      }
      // Side profile of Bridge Street bench at s ~ 876 m (clear of rail, grounded on sidewalk)
      const bb = bridgeBenches[1];
      const bcy = Math.cos(bb.yaw), bsy = Math.sin(bb.yaw);
      await t.game('act', 'camAt', [bb.x - 4.8 * bsy - 3.6 * bcy, bb.y + 1.25, bb.z - 4.8 * bcy + 3.6 * bsy], [bb.x, bb.y + 0.45, bb.z]);
      await t.waitFrames(4);
      await saveShot(t, 'w2-b14-bridge-bench-side');
      await t.game('act', 'camAt', null);

      // 2. Sunset Ridge start bench side profile
      await t.game('newGame', { mode: 'quick', track: 'sunset-ridge', team: 'engine-six', classId: 'soak', seed: 42, paused: true });
      await t.waitIdle(12000);
      await t.game('step', 10);
      await t.waitFrames(4);

      const sb = await t.page.evaluate(() => {
        const { App } = window.TR_APP, tr = App.track, sup = App.world.userData.supportAt;
        const p = (tr.json.props || []).find((x) => x.type === 'bench');
        const sp = tr.locate(p.x, p.z, p.s), py = sup(p.x, p.z, sp.s);
        return { s: +sp.s.toFixed(1), x: p.x, y: py, z: p.z, yaw: p.yaw };
      });
      const scy = Math.cos(sb.yaw), ssy = Math.sin(sb.yaw);
      await t.game('act', 'camAt', [sb.x + 4.8 * scy + 4.2 * ssy, sb.y + 1.2, sb.z - 4.8 * ssy + 4.2 * scy], [sb.x, sb.y + 0.45, sb.z]);
      await t.waitFrames(4);
      await saveShot(t, 'w2-b14-sunset-bench-side');
      await t.game('act', 'camAt', null);
    },
  },
  {
    name: 'W3-S3-02 row_bay_orientation: upright Row bathhouse arches, lower glass, and course-switch return parity',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await t.waitIdle(12000);
      await t.game('act', 'menu', 'set', { k: 'sound', v: 'false' });

      const inspectRow = () => t.page.evaluate(() => {
        const { App } = window.TR_APP;
        const checkLm = (id) => {
          const g = App.world.getObjectByName('landmark:' + id);
          if (!g) return null;
          const wall = g.getObjectByName('wall');
          const glass = g.getObjectByName('glass');
          const pos = wall.geometry.getAttribute('position');
          const nor = wall.geometry.getAttribute('normal');
          const uv = wall.geometry.getAttribute('uv');
          let posE = 0, negE = 0, sumS = 0;
          for (let i = 0; i + 2 < pos.count; i += 3) {
            if (Math.abs(nor.getY(i)) > 0.1) continue;
            const pts = [[pos.getY(i), uv.getY(i)], [pos.getY(i + 1), uv.getY(i + 1)], [pos.getY(i + 2), uv.getY(i + 2)]];
            for (const [a, b] of [[pts[0], pts[1]], [pts[1], pts[2]], [pts[2], pts[0]]]) {
              const dy = b[0] - a[0];
              if (Math.abs(dy) < 1.0) continue;
              const sl = (b[1] - a[1]) / dy;
              if (sl > 0) posE++; else negE++;
              sumS += sl;
            }
          }
          const map = wall.material?.uniforms?.map?.value || wall.material?.map || null;
          return {
            posE, negE,
            meanSlope: posE + negE ? +(sumS / (posE + negE)).toFixed(4) : 0,
            hasMap: !!map,
            flipY: map ? map.flipY : null,
            glassTris: glass ? ((glass.geometry.index ? glass.geometry.index.count : glass.geometry.attributes.position.count) / 3) : 0,
          };
        };
        // Also check non-modelled shop facade UVs (Low) or kit (Medium) and hero crew print atlas flipY
        let shopNeg = 0, shopPos = 0;
        App.world.traverse((o) => {
          if (!o.isMesh || !o.name.startsWith('facade:store')) return;
          const p = o.geometry.getAttribute('position'), u = o.geometry.getAttribute('uv');
          for (let i = 0; i + 2 < p.count; i += 3) {
            for (const [a, b] of [[i, i + 1], [i + 1, i + 2], [i + 2, i]]) {
              const dy = p.getY(b) - p.getY(a);
              if (Math.abs(dy) >= 0.8) { if ((u.getY(b) - u.getY(a)) / dy > 0) shopPos++; else shopNeg++; }
            }
          }
        });
        const hero = App.views[App.race.player];
        const crewMap = hero?.mat?.uniforms?.map?.value || null;
        return {
          tier: App.builtTier || App.tier,
          maurice: checkLm('maurice'),
          quapaw: checkLm('quapaw'),
          fordyce: checkLm('fordyce'),
          arlington: checkLm('arlington'),
          shopPos, shopNeg,
          crewFlipY: crewMap ? crewMap.flipY : null,
          draws: App.renderer.info.draws,
          tris: App.renderer.info.tris,
        };
      });

      await t.game('newGame', { mode: 'quick', track: 'bathhouse-row', team: 'engine-six', classId: 'soak', seed: 42, paused: true });
      await t.waitIdle(12000);
      await t.game('step', 10);
      await t.waitFrames(4);

      const first = await inspectRow();
      t.log('row-initial', JSON.stringify(first));
      for (const id of ['maurice', 'quapaw', 'fordyce']) {
        t.expect(first[id] && first[id].negE === 0 && first[id].posE > 0, `${id} wall edges 100% upright (${JSON.stringify(first[id])})`);
        t.expect(first[id].meanSlope > 0.24 && first[id].meanSlope < 0.26, `${id} slope ~ +0.25/m (${first[id].meanSlope})`);
        t.equal(first[id].flipY, true, `${id} keeps flipY=true texture upload`);
      }
      t.expect(first.fordyce.glassTris > 0, `Fordyce retains modelled ground glass panes (${first.fordyce.glassTris} tris)`);
      t.equal(first.arlington.hasMap, false, 'Arlington keeps modelled windows without painted wall override');
      t.equal(first.shopNeg, 0, `non-modelled shop walls stay upright (pos=${first.shopPos}, neg=${first.shopNeg})`);
      t.equal(first.crewFlipY, false, 'crew packed print atlas keeps intended flipY=false orientation');

      // Capture close-up street views of Maurice, Quapaw, and Fordyce
      for (const id of ['maurice', 'quapaw', 'fordyce']) {
        const lm = await t.game('act', 'landmark', id);
        const fx = Math.sin(lm.yaw), fz = Math.cos(lm.yaw), rx = Math.cos(lm.yaw), rz = -Math.sin(lm.yaw);
        await t.game('act', 'camAt', [lm.x + fx * 26 + rx * 10, lm.y + 4.5, lm.z + fz * 26 + rz * 10], [lm.x, lm.y + 7.5, lm.z]);
        await t.waitFrames(4);
        await saveShot(t, `w2-b14-lm-${id}`);
      }
      await t.game('act', 'camAt', null);
      await saveShot(t, 'w2-b14-row-chase');

      // Switch to Park Avenue and return to Bathhouse Row to confirm orientation & cache stability
      await t.game('newGame', { mode: 'quick', track: 'park-avenue', team: 'engine-six', classId: 'soak', seed: 42, paused: true });
      await t.waitIdle(12000);
      await t.game('newGame', { mode: 'quick', track: 'bathhouse-row', team: 'engine-six', classId: 'soak', seed: 42, paused: true });
      await t.waitIdle(12000);
      await t.game('step', 10);
      await t.waitFrames(4);

      const ret = await inspectRow();
      t.log('row-return', JSON.stringify(ret));
      for (const id of ['maurice', 'quapaw', 'fordyce']) {
        t.expect(ret[id] && ret[id].negE === 0 && ret[id].posE === first[id].posE && ret[id].flipY === true,
          `${id} remains upright after course switch and return`);
      }
      t.equal(ret.arlington.hasMap, false, 'Arlington remains modelled after return');
      t.equal(ret.shopNeg, 0, 'non-modelled shops remain upright after return');
      t.equal(ret.crewFlipY, false, 'crew packed print atlas retains intended flipY=false orientation after return');
    },
  },
];
