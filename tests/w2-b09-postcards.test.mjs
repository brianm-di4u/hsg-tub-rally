// W2-B09 (W2-S5-06): Course Select bespoke inline SVG postcards (8 distinct landmark silhouettes +
// real route outlines) across Quick Race & Time Trial, locked & unlocked Mirror, desktop & mobile
// (320, 430), color & strict grayscale (with and without labels), keyboard & click navigation,
// zero extra course downloads on Course Select, and card-to-course fidelity.

export const tests = [
  {
    name: 'W2-B09 W2-S5-06: 8 distinct inline SVG course postcards in Quick & Time Trial, 320/430/desktop, color & grayscale, Mirror locked/unlocked, zero extra downloads',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await t.waitIdle(12000);
      await t.game('act', 'menu', 'set', { k: 'sound', v: 'false' });
      const mobile = t.viewport === 'mobile';

      const openCourses = async (mode) => {
        await t.game('scene', 'title');
        await t.waitFrames(2);
        if (mode === 'quick') {
          await t.page.click('[data-act="quick"]');
          await t.waitFrames(2);
          await t.page.click('[data-act="teamOk"]');
          await t.waitFrames(2);
          await t.page.click('[data-act="cls"][data-id="soak"]');
        } else {
          await t.page.click('[data-act="timetrial"]');
          await t.waitFrames(2);
          await t.page.click('[data-act="teamOk"]');
        }
        await t.page.waitForSelector('.panel.courses .ccard.postcard', { timeout: 8000 });
        await t.waitFrames(3);
      };

      const checkCards = async (label, expectTrial) => {
        const info = await t.page.evaluate((trial) => {
          const cards = [...document.querySelectorAll('.panel.courses .ccard.postcard')];
          const back = document.querySelector('.panel.courses [data-back]');
          const mirrorChips = document.querySelectorAll('.panel.courses .mirror-row button');
          const rows = cards.map((c) => {
            const pic = c.querySelector('.pc-pic');
            const svg = pic && pic.querySelector('svg.pc-svg');
            const poly = svg && svg.querySelector('polygon');
            const pr = pic && pic.getBoundingClientRect();
            const sr = svg && svg.getBoundingClientRect();
            const after = pic && getComputedStyle(pic, '::after').content;
            return {
              id: c.dataset.id,
              motif: svg ? svg.dataset.motif : '',
              route: poly ? poly.getAttribute('points') : '',
              picH: pr ? Math.round(pr.height) : 0,
              picW: pr ? Math.round(pr.width) : 0,
              svgW: sr ? Math.round(sr.width) : 0,
              svgH: sr ? Math.round(sr.height) : 0,
              a: pic ? pic.style.getPropertyValue('--a').trim() : '',
              b: pic ? pic.style.getPropertyValue('--b').trim() : '',
              hasPostmark: after && after !== 'none',
              imgs: pic ? pic.querySelectorAll('img,image').length : 0,
              title: c.querySelector('b')?.textContent?.trim() || '',
              fact: c.querySelector('.fact')?.textContent?.trim() || '',
              meta: c.querySelector('em')?.textContent?.trim() || '',
              tgt: c.querySelector('.tgt')?.textContent?.trim() || '',
            };
          });
          const br = back && back.getBoundingClientRect();
          return {
            n: rows.length,
            motifs: new Set(rows.map((r) => r.motif).filter(Boolean)).size,
            routes: new Set(rows.map((r) => r.route).filter(Boolean)).size,
            backOk: !!(br && br.width >= 44 && br.height >= 44),
            mirrorCount: mirrorChips.length,
            trial,
            rows,
          };
        }, expectTrial);
        t.log(label, JSON.stringify({ n: info.n, motifs: info.motifs, routes: info.routes, backOk: info.backOk, mirrorCount: info.mirrorCount }));
        t.expect(info.n === 8, `${label}: 8 public course cards`);
        t.expect(info.motifs === 8, `${label}: 8 distinct inline SVG motifs`);
        t.expect(info.routes === 8, `${label}: 8 distinct route polygons`);
        t.expect(info.backOk, `${label}: Back button >= 44x44`);
        for (const r of info.rows) {
          t.expect(r.picH === 54 && r.svgW >= 40 && r.svgH >= 40, `${label} ${r.id}: .pc-pic 54px and visible SVG (${r.svgW}x${r.svgH})`);
          t.expect(r.a && r.b && r.hasPostmark && r.imgs === 0, `${label} ${r.id}: sky vars, postmark, zero raster img`);
          t.expect(r.title.length > 3 && r.fact.length > 10 && r.meta.length > 5, `${label} ${r.id}: title, fact, meta intact`);
          if (expectTrial) t.expect(/Gold .*Silver .*Bronze /.test(r.tgt), `${label} ${r.id}: Time Trial medal targets visible`);
        }
        return info;
      };

      // Track extra requests during Course Select navigation & scrolling (must be 0 extra course/asset downloads)
      const reqs = [];
      const onReq = (req) => reqs.push(req.url());
      t.page.on('request', onReq);

      // 1. Quick Race Course Select (Mirror locked)
      await openCourses('quick');
      reqs.length = 0;
      await checkCards('quick-locked', false);
      // Scroll through all 8 cards via DOM & keyboard
      await t.page.evaluate(() => {
        const sheet = document.querySelector('.panel.courses .sheet');
        if (sheet) { sheet.scrollTop = sheet.scrollHeight; sheet.scrollTop = 0; }
      });
      await t.waitFrames(2);
      t.expect(reqs.length === 0, `Quick Course Select preview triggered 0 extra network requests (got ${reqs.length})`);
      await t.shot('w2-b09-courses-quick');

      // Monochrome (grayscale) full view + labels-hidden thumbnail gallery for visual motif inspection
      await t.page.evaluate(() => {
        const p = document.querySelector('.panel.courses');
        if (p) p.style.filter = 'grayscale(1)';
      });
      await t.waitFrames(2);
      await t.shot('w2-b09-courses-quick-gray');

      // Scroll down to capture lower 4 cards in grayscale too
      await t.page.evaluate(() => {
        const sheet = document.querySelector('.panel.courses .sheet');
        if (sheet) sheet.scrollTop = sheet.scrollHeight;
      });
      await t.waitFrames(2);
      await t.shot('w2-b09-courses-quick-gray-bottom');

      // Labels-hidden monochrome view of all 8 thumbnails together (simulating blind motif recall)
      await t.page.evaluate(() => {
        const sheet = document.querySelector('.panel.courses .sheet');
        if (sheet) sheet.scrollTop = 0;
        document.querySelectorAll('.panel.courses .ccard.postcard > :not(.pc-pic)').forEach((el) => { el.style.display = 'none'; });
        document.querySelectorAll('.panel.courses .ccard.postcard').forEach((c) => { c.style.minHeight = '0'; c.style.padding = '8px'; });
      });
      await t.waitFrames(2);
      await t.shot('w2-b09-courses-nolabels-gray');

      // Restore styles and verify Back returns through the menu stack (courses -> classes)
      await t.page.evaluate(() => {
        const p = document.querySelector('.panel.courses');
        if (p) p.style.filter = '';
        document.querySelectorAll('.panel.courses .ccard.postcard > :not(.pc-pic)').forEach((el) => { el.style.display = ''; });
        document.querySelectorAll('.panel.courses .ccard.postcard').forEach((c) => { c.style.minHeight = ''; c.style.padding = ''; });
      });
      await t.page.click('.panel.courses [data-back]');
      await t.waitFrames(2);
      const afterBack = await t.page.evaluate(() => document.body.dataset.screen);
      t.expect(afterBack === 'classes', `Back from Quick Courses returns to classes (got ${afterBack})`);

      // 2. Time Trial Course Select with Mirror UNLOCKED + keyboard traversal
      await t.page.evaluate(() => {
        TR_APP.App.save.unlocked.mirror = true;
        try { localStorage.setItem('hsg-tub-rally-v1', JSON.stringify(TR_APP.App.save)); } catch {}
      });
      await openCourses('timetrial');
      reqs.length = 0;
      const ttInfo = await checkCards('trial-mirror-unlocked', true);
      t.expect(ttInfo.mirrorCount === 2, 'Unlocked Mirror shows Off/On chips');
      t.expect(reqs.length === 0, 'Time Trial Course Select preview triggered 0 extra network requests');
      await t.shot('w2-b09-courses-trial');

      // Keyboard navigation reaches cards and Back
      await t.page.keyboard.press('ArrowDown');
      await t.waitFrames(1);
      const focusedId = await t.page.evaluate(() => document.activeElement?.dataset?.id || document.activeElement?.dataset?.act || '');
      t.expect(!!focusedId, `Keyboard ArrowDown moves focus inside Course Select (focused=${focusedId})`);

      if (mobile) {
        // Test both 320x568 and 430x932 portrait widths
        await t.page.setViewportSize({ width: 320, height: 568 });
        await t.waitFrames(3);
        await checkCards('trial-320', true);
        await t.shot('w2-b09-courses-320');

        await t.page.setViewportSize({ width: 430, height: 932 });
        await t.waitFrames(3);
        await checkCards('trial-430', true);
        await t.shot('w2-b09-courses-430');

        // Restore default mobile viewport (390x844)
        await t.page.setViewportSize({ width: 390, height: 844 });
        await t.waitFrames(2);
      }

      t.page.off('request', onReq);

      // 3. Select a day street (Bathhouse Row), dusk avenue (Park Avenue), and mountain course (HS Mountain)
      //    and verify each actually loads its grid cleanly
      for (const id of ['bathhouse-row', 'park-avenue', 'hs-mountain']) {
        await openCourses('quick');
        await t.page.click(`.panel.courses .ccard[data-id="${id}"]`);
        await t.waitIdle(12000);
        const st = await t.game('getState');
        t.expect(st.scene === 'race' && st.track?.id === id, `Selecting ${id} card loads ${id} race grid`);
        if (!mobile) await t.shot(`w2-b09-course-grid-${id}`);
      }
    },
  },
];
