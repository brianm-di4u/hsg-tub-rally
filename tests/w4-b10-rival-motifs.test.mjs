// W4-B10 (W3-S1-06 / crew_near_rival_motif): Live desktop (Medium) & mobile (Low) Playwright
// verification of near/transition/far rival coat motifs (Tub Ninjas diagonal X, Out-of-Towners
// tie-dye spiral, Engine Six brightest player) on Sunset Ridge and Bathhouse Row (daylight),
// approach + pass + rear-view, full-color and two-tone thresholded back-patch analysis,
// captain 1.12x scaling, zero hip-print corruption, premultiplied decal mipmapping, LITE mip bias,
// and exact draw/triangle/byte budgets.
import fs from 'node:fs';
import path from 'node:path';

const SHOT_ROOT = process.env.W4_B10_SHOT_DIR || '';
const ORDER = ['steam-rangers', 'trail-shredders', 'lather-linen', 'velvet-mob', 'bubble-patrol', 'tub-ninjas', 'out-of-towners', 'engine-six'];

function savePng(t, name, b64) {
  if (!SHOT_ROOT) return;
  const dir = path.join(SHOT_ROOT, t.viewport);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${name}.png`), Buffer.from(b64, 'base64'));
}

async function savePageShot(t, name) {
  await t.shot(name, { wait: false });
  if (!SHOT_ROOT) return;
  const dir = path.join(SHOT_ROOT, t.viewport);
  fs.mkdirSync(dir, { recursive: true });
  await t.page.screenshot({ path: path.join(dir, `${name}.png`) });
}

export const tests = [
  {
    name: 'W3-S1-06 (crew_near_rival_motif): Sunset Ridge & daylight near/transition/far Low & Medium rival motifs, two-tone back patches, pass/rear-view & budgets',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await t.waitIdle(12000);
      const isMob = t.viewport === 'mobile';
      const maxDraws = isMob ? 120 : 200;
      const maxTris = isMob ? 120000 : 450000;

      for (const [tag, trackId] of [['sunset', 'sunset-ridge'], ['day', 'bathhouse-row']]) {
        await t.game('newGame', {
          mode: 'quick', track: trackId, team: 'engine-six', classId: 'soak', seed: 42,
          paused: true, rivals: ORDER.slice(0, -1), order: ORDER,
        });
        await t.waitIdle(12000);
        await t.game('act', 'clock', 1400);
        await t.game('act', 'skipCountdown');
        await t.game('act', 'input', { steer: 0, push: 1, brake: false, hop: false });
        await t.game('step', 80);
        await t.waitFrames(3);

        // 1) Live pack chase capture & budget verification
        await savePageShot(t, `${tag}-pack-chase`);
        const liveInfo = await t.page.evaluate(() => {
          const a = window.TR_APP.App, r = a.race;
          const njI = r.karts.findIndex((k) => k.team === 'tub-ninjas');
          const ooI = r.karts.findIndex((k) => k.team === 'out-of-towners');
          const vNj = a.views[njI], vOo = a.views[ooI];
          const tex = vNj.mat.uniforms.map?.value;
          const checkGeo = (geo) => {
            const pos = geo.attributes.position.array, nrm = geo.attributes.normal.array;
            const uv = geo.attributes.uv.array, part = geo.attributes.aPart.array, arm = geo.attributes.aArm.array;
            const idx = geo.index ? geo.index.array : null;
            const [ex, ey] = window.TR_CREW.empty;
            const empty = (i) => uv[i * 2] < ex && uv[i * 2 + 1] < ey;
            let paintedHipTris = 0, mixedTris = 0, capTopMinV = 1, capBotMaxV = 0, capUpperMaxV = 0, capUpperCount = 0;
            const nTri = idx ? idx.length / 3 : pos.length / 9;
            for (let ti = 0; ti < nTri; ti++) {
              const vs = idx ? [idx[ti * 3], idx[ti * 3 + 1], idx[ti * 3 + 2]] : [ti * 3, ti * 3 + 1, ti * 3 + 2];
              const p0 = Math.round(part[vs[0]]);
              if (p0 !== 7 && p0 !== 11 && p0 !== 14 && p0 !== 17 && p0 !== 20) continue;
              if (vs.some((i) => arm[i * 4 + 3] > 0.5)) continue;
              const sc = p0 === 7 ? 1.12 : 1;
              const xs = vs.map((i) => pos[i * 3] / sc);
              const ys = vs.map((i) => pos[i * 3 + 1] / sc);
              const zs = vs.map((i) => pos[i * 3 + 2] / sc);
              const nzs = vs.map((i) => nrm[i * 3 + 2]);
              if (Math.min(...ys) < -0.005 || Math.max(...ys) > 0.625) continue;
              if (Math.max(...xs.map(Math.abs)) > 0.205) continue;
              const onZ = (nzs.every((c) => c > 0.8) && zs.every((z) => z > 0.105 && z < 0.125)) || (nzs.every((c) => c < -0.8) && zs.every((z) => z < -0.105 && z > -0.125));
              if (!onZ) continue;
              const mapped = vs.map((i) => !empty(i));
              if (mapped.some(Boolean) && !mapped.every(Boolean)) mixedTris++;
              if (Math.max(...ys) <= 0.085) { if (mapped.some(Boolean)) paintedHipTris++; continue; }
              if (p0 === 7 && nzs[0] < -0.8) {
                for (const i of vs) {
                  const y = pos[i * 3 + 1], vv = uv[i * 2 + 1];
                  if (vv < capTopMinV) capTopMinV = vv;
                  if (vv > capBotMaxV) capBotMaxV = vv;
                  if (y > 0.62 && y < 0.685) { capUpperCount++; if (vv > capUpperMaxV) capUpperMaxV = vv; }
                }
              }
            }
            return {
              paintedHipTris,
              mixedTris,
              capSpanPx: +((capBotMaxV - capTopMinV) * 1024).toFixed(2),
              capUpperCount,
              capUpperSpanPx: capUpperCount ? +((capUpperMaxV - capTopMinV) * 1024).toFixed(2) : null,
            };
          };
          return {
            tier: a.tier,
            draws: a.renderer.info.draws,
            tris: a.renderer.info.tris,
            size: { ...a.renderer.size },
            sceneSize: { ...a.renderer.sceneSize },
            premul: !!tex?.premultiplyAlpha,
            hasPremulShader: /albedo\s*=\s*albedo\s*\*\s*\(1\.0\s*-\s*dc\.a\)\s*\+\s*dc\.rgb;/.test(vNj.mat.fragmentShader),
            hasLiteBias: /texture2D\(map,\s*vUv,\s*-0\.5\)/.test(vNj.mat.fragmentShader),
            liteActive: 'LITE' in (vNj.mat.defines || {}),
            njNearGeo: checkGeo(vNj.near),
            njFarGeo: checkGeo(vNj.farGeo),
            ooNearGeo: checkGeo(vOo.near),
            ooFarGeo: checkGeo(vOo.farGeo),
          };
        });
        t.log(`${tag}-live`, JSON.stringify(liveInfo));
        t.equal(liveInfo.premul, true, `${tag}: crew atlas uses premultiplyAlpha`);
        t.equal(liveInfo.hasPremulShader, true, `${tag}: brickmat uses premultiplied decal composite`);
        t.equal(liveInfo.hasLiteBias, true, `${tag}: brickmat includes -0.5 LITE mip bias`);
        t.equal(liveInfo.liteActive, isMob, `${tag}: LITE active only on mobile Low`);
        t.expect(liveInfo.draws <= maxDraws, `${tag}: pack draws ${liveInfo.draws} <= ${maxDraws}`);
        t.expect(liveInfo.tris <= maxTris, `${tag}: pack tris ${liveInfo.tris} <= ${maxTris}`);
        for (const [k, g] of [['njNear', liveInfo.njNearGeo], ['njFar', liveInfo.njFarGeo], ['ooNear', liveInfo.ooNearGeo], ['ooFar', liveInfo.ooFarGeo]]) {
          t.equal(g.paintedHipTris, 0, `${tag} ${k}: 0 painted hip triangles`);
          t.equal(g.mixedTris, 0, `${tag} ${k}: 0 mixed UV triangles`);
          if (k.endsWith('Far') || isMob) {
            t.expect(g.capSpanPx >= 200, `${tag} ${k}: captain full back UV span >= 200 px (${g.capSpanPx})`);
            if (g.capUpperCount > 0) t.expect(g.capUpperSpanPx > 3.0, `${tag} ${k}: captain 1.12x upper back un-clamped (${g.capUpperSpanPx} px)`);
          }
        }

        // 2) Deterministic straight-road staging: approach (near), transition (pre & post FAR_AT),
        // far, and pass + rear-view look-back, plus projected full-color & two-tone back-patch analysis
        const staged = await t.page.evaluate(({ tagName, isMobile }) => {
          const THREE = window.THREE, a = window.TR_APP.App, r = a.race, tr = a.track, cam = a.renderer.camera, gl = a.renderer.gl;
          const savedPos = cam.position.clone(), savedQ = cam.quaternion.clone(), savedFov = cam.fov;
          const s0 = tagName === 'sunset' ? 40 : 60;
          const place = (tid, ds, lat) => {
            const i = r.karts.findIndex((k) => k.team === tid);
            const k = r.karts[i], s = tr.wrapS(s0 + ds), p = tr.point(s, lat), c = tr.at(s);
            const yaw = Math.atan2(c.tx, c.tz);
            Object.assign(k, { x: p.x, y: p.y, z: p.z, s, d: lat, yaw, vf: 12, vl: 0, yawRate: 0, steer: 0, drift: 0, air: false, state: 'run', runPhase: 0.4 });
            a.views[i].update(k, { x: p.x, y: p.y, z: p.z, groundY: p.y, yaw, gn: c.n }, 0, 1400, true, tr);
            return { i, k, v: a.views[i] };
          };
          const me = place('engine-six', 0, 0);
          const nj = place('tub-ninjas', 6.0, -2.0);
          const oo = place('out-of-towners', 6.0, 2.0);
          place('bubble-patrol', 18.0, -2.2);
          place('velvet-mob', 18.0, 2.2);
          place('lather-linen', 28.0, -1.8);
          place('trail-shredders', 28.0, 1.8);
          place('steam-rangers', 36.0, 0);

          const scratch = document.createElement('canvas');
          scratch.width = gl.domElement.width;
          scratch.height = gl.domElement.height;
          const sctx = scratch.getContext('2d', { willReadFrequently: true });

          // Project attendant 0/1 back torso quad (local part 11/14: x in [-0.18,0.18], y in [0.10,0.60], z = -0.12)
          const projectRect = (entry, partIdx) => {
            const M = new THREE.Matrix4().multiplyMatrices(entry.v.mesh.matrix, entry.v.mat.uniforms.uParts.value[partIdx]);
            const pts = [[-0.17, 0.11, -0.12], [0.17, 0.11, -0.12], [-0.17, 0.59, -0.12], [0.17, 0.59, -0.12]];
            let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
            for (const [lx, ly, lz] of pts) {
              const p = new THREE.Vector3(lx, ly, lz).applyMatrix4(M).project(cam);
              const sx = (p.x * 0.5 + 0.5) * scratch.width;
              const sy = (0.5 - p.y * 0.5) * scratch.height;
              if (sx < x0) x0 = sx; if (sx > x1) x1 = sx;
              if (sy < y0) y0 = sy; if (sy > y1) y1 = sy;
            }
            const ix0 = Math.max(0, Math.floor(x0)), iy0 = Math.max(0, Math.floor(y0));
            const ix1 = Math.min(scratch.width, Math.ceil(x1)), iy1 = Math.min(scratch.height, Math.ceil(y1));
            return { x: ix0, y: iy0, w: Math.max(1, ix1 - ix0), h: Math.max(1, iy1 - iy0) };
          };

          // Analyze a back-patch in full color and mean-thresholded two-tone luminance
          const analyzePatch = (rect) => {
            const img = sctx.getImageData(rect.x, rect.y, rect.w, rect.h);
            const d = img.data, w = rect.w, h = rect.h;
            const lum = new Float32Array(w * h), redEx = new Float32Array(w * h);
            let sumL = 0, minL = 255, maxL = 0, maxR = 0, maxSat = 0;
            for (let i = 0; i < w * h; i++) {
              const R = d[i * 4], G = d[i * 4 + 1], B = d[i * 4 + 2];
              const l = 0.2126 * R + 0.7152 * G + 0.0722 * B;
              lum[i] = l;
              redEx[i] = R - Math.max(G, B);
              sumL += l;
              if (l < minL) minL = l;
              if (l > maxL) maxL = l;
              if (redEx[i] > maxR) maxR = redEx[i];
              const sat = Math.max(R, G, B) - Math.min(R, G, B);
              if (sat > maxSat) maxSat = sat;
            }
            const meanL = sumL / (w * h);
            const thr = meanL;
            const rowHi = new Float32Array(h), colHi = new Float32Array(w);
            let hiCnt = 0, diagR = 0, diagN = 0, sideR = 0, sideN = 0;
            for (let y = 0; y < h; y++) {
              const ty = h > 1 ? y / (h - 1) : 0.5;
              for (let x = 0; x < w; x++) {
                const tx = w > 1 ? x / (w - 1) : 0.5;
                const i = y * w + x;
                const hi = lum[i] >= thr ? 1 : 0;
                hiCnt += hi; rowHi[y] += hi / w; colHi[x] += hi / h;
                if (ty >= 0.15 && ty <= 0.85) {
                  const dDiag = Math.min(Math.abs(tx - ty), Math.abs((1 - tx) - ty));
                  if (dDiag < 0.17) { diagR += redEx[i]; diagN++; }
                  else if (dDiag > 0.28) { sideR += redEx[i]; sideN++; }
                }
              }
            }
            let mixedRows = 0, mixedCols = 0;
            for (let y = 0; y < h; y++) if (rowHi[y] >= 0.12 && rowHi[y] <= 0.88) mixedRows++;
            for (let x = 0; x < w; x++) if (colHi[x] >= 0.12 && colHi[x] <= 0.88) mixedCols++;
            let rowColorVar = 0;
            for (let y = 0; y < h; y++) {
              let mR = 0, mG = 0, mB = 0;
              for (let x = 0; x < w; x++) { const o = (y * w + x) * 4; mR += d[o]; mG += d[o + 1]; mB += d[o + 2]; }
              mR /= w; mG /= w; mB /= w;
              let vSum = 0;
              for (let x = 0; x < w; x++) { const o = (y * w + x) * 4; vSum += Math.abs(d[o] - mR) + Math.abs(d[o + 1] - mG) + Math.abs(d[o + 2] - mB); }
              rowColorVar += vSum / w;
            }
            rowColorVar /= h;
            return {
              w, h,
              meanL: +meanL.toFixed(1),
              minL: +minL.toFixed(1),
              maxL: +maxL.toFixed(1),
              lumaSpan: +(maxL - minL).toFixed(1),
              maxRedEx: +maxR.toFixed(1),
              maxSat: +maxSat.toFixed(1),
              diagRedEx: +(diagN ? diagR / diagN : 0).toFixed(1),
              flankRedEx: +(sideN ? sideR / sideN : 0).toFixed(1),
              diagAdvantage: +((diagN ? diagR / diagN : 0) - (sideN ? sideR / sideN : 0)).toFixed(1),
              mixedRowFrac: +(mixedRows / h).toFixed(3),
              mixedColFrac: +(mixedCols / w).toFixed(3),
              rowColorVar: +rowColorVar.toFixed(1),
              hiFrac: +(hiCnt / (w * h)).toFixed(3),
              thr: +thr.toFixed(1),
              rgba: Array.from(d),
            };
          };

          const renderCam = (camBack, camY, lookAhead, lookY, fov) => {
            const cp = tr.point(tr.wrapS(s0 - camBack), 0);
            const lp = tr.point(tr.wrapS(s0 + lookAhead), 0);
            cam.fov = fov;
            cam.position.set(cp.x, cp.y + camY, cp.z);
            cam.lookAt(lp.x, lp.y + lookY, lp.z);
            cam.updateProjectionMatrix();
            cam.updateMatrixWorld(true);
            for (let i = 0; i < r.karts.length; i++) {
              const k = r.karts[i], cc = tr.at(k.s);
              a.views[i].update(k, { x: k.x, y: k.y, z: k.z, groundY: k.y, yaw: k.yaw, gn: cc.n }, 0, 1400, true, tr);
            }
            a.footBlobs?.set(a.views);
            a.renderer.render(1400);
            sctx.drawImage(gl.domElement, 0, 0);
            return {
              png: gl.domElement.toDataURL('image/png').split(',')[1],
              draws: a.renderer.info.draws,
              tris: a.renderer.info.tris,
              njNear: nj.v.mesh.geometry === nj.v.near,
              ooNear: oo.v.mesh.geometry === oo.v.near,
              njDist: +Math.hypot(cam.position.x - nj.k.x, cam.position.z - nj.k.z).toFixed(2),
              ooDist: +Math.hypot(cam.position.x - oo.k.x, cam.position.z - oo.k.z).toFixed(2),
            };
          };

          const baseFov = a.renderer.baseFov;
          // Near chase view: player at 5 m, rivals at 11.2 m (near LOD 2 on Low, LOD 1 on Med)
          const nearShot = renderCam(5.0, 2.7, 6.0, 0.95, baseFov);
          const njPatchNear = analyzePatch(projectRect(nj, 11));
          const ooPatchNear = analyzePatch(projectRect(oo, 14));
          const mePatchNear = analyzePatch(projectRect(me, 11));
          const meCapPatch = analyzePatch(projectRect(me, 7));

          // Close rear inspection keeping BOTH rivals fully inside narrow 390x844 portrait and 1280x800 desktop frames
          const closeShot = renderCam(isMobile ? 2.6 : 0.5, isMobile ? 2.1 : 1.85, 6.0, 0.95, isMobile ? 76 : 46);
          const njPatchClose = analyzePatch(projectRect(nj, 11));
          const ooPatchClose = analyzePatch(projectRect(oo, 14));

          // Build a side-by-side Full-Color + Two-Tone visual comparison sheet of back patches
          const sheet = document.createElement('canvas');
          const cellW = 140, cellH = 160, pad = 12;
          sheet.width = pad * 4 + cellW * 3;
          sheet.height = pad * 3 + cellH * 2 + 28;
          const ctx = sheet.getContext('2d');
          ctx.fillStyle = '#181c22';
          ctx.fillRect(0, 0, sheet.width, sheet.height);
          ctx.fillStyle = '#ffffff';
          ctx.font = 'bold 13px sans-serif';
          const drawPatchCell = (patch, colIdx, label) => {
            const x = pad + colIdx * (cellW + pad);
            ctx.fillStyle = '#ffffff';
            ctx.fillText(label, x, 18);
            const tmp = document.createElement('canvas');
            tmp.width = patch.w; tmp.height = patch.h;
            const tc = tmp.getContext('2d');
            const id = tc.createImageData(patch.w, patch.h);
            id.data.set(patch.rgba);
            tc.putImageData(id, 0, 0);
            ctx.imageSmoothingEnabled = false;
            ctx.drawImage(tmp, x, 28, cellW, cellH);
            // Two-tone thresholded panel below
            const id2 = tc.createImageData(patch.w, patch.h);
            for (let i = 0; i < patch.w * patch.h; i++) {
              const R = patch.rgba[i * 4], G = patch.rgba[i * 4 + 1], B = patch.rgba[i * 4 + 2];
              const l = 0.2126 * R + 0.7152 * G + 0.0722 * B;
              const v = l >= patch.thr ? 245 : 22;
              id2.data[i * 4] = v; id2.data[i * 4 + 1] = v; id2.data[i * 4 + 2] = v; id2.data[i * 4 + 3] = 255;
            }
            tc.putImageData(id2, 0, 0);
            ctx.drawImage(tmp, x, 28 + cellH + pad, cellW, cellH);
          };
          drawPatchCell(njPatchClose, 0, `Tub Ninjas (${njPatchClose.w}x${njPatchClose.h})`);
          drawPatchCell(ooPatchClose, 1, `Out-of-Towners (${ooPatchClose.w}x${ooPatchClose.h})`);
          drawPatchCell(mePatchNear, 2, `Engine Six (${mePatchNear.w}x${mePatchNear.h})`);
          const twoToneSheet = sheet.toDataURL('image/png').split(',')[1];

          // Transition views across Low 22 m / Med 24 m boundary
          const transNearShot = renderCam(13.5, 3.0, 6.0, 0.95, baseFov);
          const njPatchTransNear = analyzePatch(projectRect(nj, 11));
          const ooPatchTransNear = analyzePatch(projectRect(oo, 14));

          const transFarShot = renderCam(19.0, 3.3, 6.0, 0.95, baseFov);
          const njPatchTransFar = analyzePatch(projectRect(nj, 11));
          const ooPatchTransFar = analyzePatch(projectRect(oo, 14));

          // Far view (~32 m from rivals)
          const farShot = renderCam(26.0, 3.8, 6.0, 0.95, baseFov);

          // Pass / Overtake + look-back rear view: move player 7 m AHEAD of both rivals and look backward!
          place('engine-six', 13.0, 0);
          const rearShot = renderCam(-18.0, 2.5, 6.0, 0.95, baseFov);

          // Restore camera
          cam.position.copy(savedPos); cam.quaternion.copy(savedQ); cam.fov = savedFov;
          cam.updateProjectionMatrix(); cam.updateMatrixWorld(true);

          const strip = ({ rgba, ...rest }) => rest;
          return {
            nearShot, closeShot, transNearShot, transFarShot, farShot, rearShot, twoToneSheet,
            patches: {
              njNear: strip(njPatchNear), ooNear: strip(ooPatchNear), meNear: strip(mePatchNear), meCap: strip(meCapPatch),
              njClose: strip(njPatchClose), ooClose: strip(ooPatchClose),
              njTransNear: strip(njPatchTransNear), njTransFar: strip(njPatchTransFar),
              ooTransNear: strip(ooPatchTransNear), ooTransFar: strip(ooPatchTransFar),
            },
          };
        }, { tagName: tag, isMobile: isMob });

        savePng(t, `${tag}-near`, staged.nearShot.png);
        savePng(t, `${tag}-close-pair`, staged.closeShot.png);
        savePng(t, `${tag}-two-tone-patches`, staged.twoToneSheet);
        savePng(t, `${tag}-trans-near`, staged.transNearShot.png);
        savePng(t, `${tag}-trans-far`, staged.transFarShot.png);
        savePng(t, `${tag}-far`, staged.farShot.png);
        savePng(t, `${tag}-pass-rear`, staged.rearShot.png);

        t.log(`${tag}-staged`, JSON.stringify({
          near: { draws: staged.nearShot.draws, tris: staged.nearShot.tris, njNear: staged.nearShot.njNear, njDist: staged.nearShot.njDist },
          transNear: { draws: staged.transNearShot.draws, tris: staged.transNearShot.tris, njNear: staged.transNearShot.njNear, njDist: staged.transNearShot.njDist },
          transFar: { draws: staged.transFarShot.draws, tris: staged.transFarShot.tris, njNear: staged.transFarShot.njNear, njDist: staged.transFarShot.njDist },
          far: { draws: staged.farShot.draws, tris: staged.farShot.tris, njNear: staged.farShot.njNear, njDist: staged.farShot.njDist },
          patches: staged.patches,
        }));

        // Verify LOD transitions occur cleanly across Low 22 m / Med 24 m boundary
        t.equal(staged.nearShot.njNear, true, `${tag}: near rivals use near LOD`);
        t.equal(staged.transNearShot.njNear, true, `${tag}: pre-transition rivals (${staged.transNearShot.njDist} m) still use near LOD`);
        t.equal(staged.transFarShot.njNear, false, `${tag}: post-transition rivals (${staged.transFarShot.njDist} m) switch to far LOD`);
        t.equal(staged.farShot.njNear, false, `${tag}: far rivals (${staged.farShot.njDist} m) stay on far LOD`);

        // Verify draw and triangle budgets hold at every distance
        for (const [k, s] of [['near', staged.nearShot], ['transNear', staged.transNearShot], ['transFar', staged.transFarShot], ['far', staged.farShot], ['rear', staged.rearShot]]) {
          t.expect(s.draws <= maxDraws, `${tag} ${k}: draws ${s.draws} <= ${maxDraws}`);
          t.expect(s.tris <= maxTris, `${tag} ${k}: tris ${s.tris} <= ${maxTris}`);
        }

        const P = staged.patches;
        // Verify Tub Ninjas near & transition backs carry genuine diagonal X red straps & two-tone mixed rows (not a flat horizontal stripe!)
        t.expect(P.njNear.diagAdvantage >= 40, `${tag}: Tub Ninjas chase diagonal X red excess over flanks (${P.njNear.diagAdvantage} >= 40)`);
        t.expect(P.njTransNear.diagAdvantage >= 40, `${tag}: Tub Ninjas pre-transition diagonal X red excess (${P.njTransNear.diagAdvantage} >= 40)`);
        t.expect(P.njTransFar.diagAdvantage >= 35, `${tag}: Tub Ninjas post-transition diagonal X red excess (${P.njTransFar.diagAdvantage} >= 35)`);
        t.expect(P.njClose.mixedRowFrac >= 0.65 && P.njClose.mixedColFrac >= 0.65, `${tag}: Tub Ninjas two-tone back has 2D diagonal variation (rows=${P.njClose.mixedRowFrac}, cols=${P.njClose.mixedColFrac})`);
        t.expect(P.njClose.rowColorVar >= 40 && P.njClose.maxRedEx >= 100, `${tag}: Tub Ninjas close back red strap chroma & variation (var=${P.njClose.rowColorVar}, red=${P.njClose.maxRedEx})`);
        t.expect(P.njClose.lumaSpan >= 28, `${tag}: Tub Ninjas two-tone back luminance contrast (${P.njClose.lumaSpan} >= 28)`);
        t.expect(P.njNear.maxRedEx >= 80, `${tag}: Tub Ninjas at chase distance retains bright premultiplied red straps (${P.njNear.maxRedEx} >= 80)`);

        // Verify Out-of-Towners near back carries genuine multi-color & two-tone spiral structure (not flat horizontal bands!)
        t.expect(P.ooClose.mixedRowFrac >= 0.5, `${tag}: Out-of-Towners two-tone spiral varies horizontally across rows (${P.ooClose.mixedRowFrac} >= 0.5)`);
        t.expect(P.ooClose.mixedColFrac >= 0.5, `${tag}: Out-of-Towners two-tone spiral varies vertically across cols (${P.ooClose.mixedColFrac} >= 0.5)`);
        t.expect(P.ooClose.rowColorVar >= 35, `${tag}: Out-of-Towners horizontal color variation inside rows (${P.ooClose.rowColorVar} >= 35)`);
        t.expect(P.ooNear.lumaSpan >= 30, `${tag}: Out-of-Towners chase-distance luminance span (${P.ooNear.lumaSpan} >= 30)`);

        // Verify visual separation between Tub Ninjas (dark coat) and Out-of-Towners (bright spiral) AND Engine Six remains brightest!
        t.expect(P.ooClose.meanL - P.njClose.meanL >= 40, `${tag}: Out-of-Towners (${P.ooClose.meanL}) separates clearly in luma from Tub Ninjas (${P.njClose.meanL})`);
        t.expect(Math.max(P.meNear.maxL, P.meCap.maxL) >= Math.max(P.njNear.maxL, P.ooNear.maxL) - 5, `${tag}: Engine Six player peak (${Math.max(P.meNear.maxL, P.meCap.maxL)}) remains brightest alongside rivals (nj=${P.njNear.maxL}, oo=${P.ooNear.maxL})`);

        // Verify distant transition continuity (no sudden dark-out or dramatic luminance jump across LOD 2 -> LOD 3!)
        t.expect(Math.abs(P.njTransNear.meanL - P.njTransFar.meanL) <= 20, `${tag}: Tub Ninjas mean luma stays stable across LOD switch (${P.njTransNear.meanL} -> ${P.njTransFar.meanL})`);
        t.expect(Math.abs(P.ooTransNear.meanL - P.ooTransFar.meanL) <= 20, `${tag}: Out-of-Towners mean luma stays stable across LOD switch (${P.ooTransNear.meanL} -> ${P.ooTransFar.meanL})`);
      }

      // 3) High tier sanity check on desktop (<= 220 draws / 1.6M tris)
      if (!isMob) {
        await t.page.evaluate(() => {
          localStorage.setItem('hsg-tub-rally-v1', JSON.stringify({ v: 1, settings: { quality: 'high' } }));
        });
        await t.reload();
        await t.waitIdle(12000);
        await t.game('newGame', {
          mode: 'quick', track: 'sunset-ridge', team: 'engine-six', classId: 'soak', seed: 42,
          paused: true, rivals: ORDER.slice(0, -1), order: ORDER,
        });
        await t.waitIdle(12000);
        await t.game('act', 'clock', 1400);
        await t.game('act', 'skipCountdown');
        await t.game('step', 40);
        await t.waitFrames(3);
        const hi = await t.page.evaluate(() => {
          const a = window.TR_APP.App;
          return { tier: a.tier, draws: a.renderer.info.draws, tris: a.renderer.info.tris, premul: !!a.views[0]?.mat?.uniforms?.map?.value?.premultiplyAlpha };
        });
        t.log('high-sunset', JSON.stringify(hi));
        t.equal(hi.tier, 'high', 'High tier active on desktop');
        t.equal(hi.premul, true, 'High tier crew atlas enables premultiplyAlpha');
        t.expect(hi.draws <= 220, `High sunset draws ${hi.draws} <= 220`);
        t.expect(hi.tris <= 1600000, `High sunset tris ${hi.tris} <= 1,600,000`);
        await savePageShot(t, 'sunset-high-pack');
        await t.page.evaluate(() => localStorage.clear());
      }
    },
  },
];
