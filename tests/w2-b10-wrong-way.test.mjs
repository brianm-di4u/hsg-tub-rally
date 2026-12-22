// W2-B10 (W2-P-N03): Sustained wrong-way detection, compact non-color HUD cue, recovery,
// Mirror + muted + reduced-motion parity, and exclusions for controls, arena, and Row.

const hudCallState = (page) => page.evaluate(() => {
  const call = document.querySelector('.hud-call');
  const tip = document.querySelector('.hud-tip');
  const cr = call ? call.getBoundingClientRect() : null;
  const visible = !!(call && call.classList.contains('show') && call.classList.contains('wrongway') && cr && cr.width > 0 && cr.height > 0);
  const tipVisible = !!(tip && !tip.hidden && getComputedStyle(tip).display !== 'none');
  const cs = call ? getComputedStyle(call) : null;
  return {
    visible,
    text: call ? call.textContent.trim() : '',
    cls: call ? call.className : '',
    rect: cr ? { l: +cr.left.toFixed(1), r: +cr.right.toFixed(1), t: +cr.top.toFixed(1), b: +cr.bottom.toFixed(1), w: +cr.width.toFixed(1), h: +cr.height.toFixed(1) } : null,
    tipVisible,
    anim: cs ? cs.animationName : '',
    sr: document.getElementById('hud-sr')?.textContent || '',
    W: innerWidth,
    H: innerHeight,
  };
});

async function runReversalCase(t, opts = {}) {
  const { mirror = false, reducedMotion = false, tipsOn = false, tag = 'ww' } = opts;
  await t.game('setState', { settings: { sound: false, reducedMotion, seenIntro: !tipsOn, mirror } });
  await t.page.evaluate((rm) => {
    document.body.classList.toggle('reduced-motion', rm);
    if (window.TR_APP?.App) {
      window.TR_APP.App.reducedMotion = rm;
      if (window.TR_APP.App.hud) window.TR_APP.App.hud.still = rm;
    }
  }, reducedMotion);

  await t.game('newGame', {
    mode: 'timetrial',
    track: 'bathhouse-row',
    classId: 'scald',
    team: 'engine-six',
    count: 1,
    laps: 3,
    seed: 42,
    mirror,
    paused: true,
  });
  await t.waitIdle(12000);
  await t.game('act', 'skipCountdown');
  await t.waitFrames(2);

  // Entry state: no wrong-way cue
  const entrySt = await t.state();
  const entryHud = await hudCallState(t.page);
  t.equal(entrySt.race.wrongWay.active, false, `${tag}: entry not wrong-way`);
  t.equal(entryHud.visible, false, `${tag}: entry HUD wrong-way hidden`);
  if (tag === 'solo') await t.shot('w2-b10-ww-entry');

  // Push + turn fully right for 115 live ticks, then push straight through tick 600
  await t.game('act', 'input', { steer: 1, push: 1, brake: false, hop: false, back: false, item: false });
  await t.game('step', 115);
  await t.game('act', 'input', { steer: 0, push: 1, brake: false, hop: false, back: false, item: false });
  let firstActiveAt = -1, lapCount = 0;
  for (let tick = 116; tick <= 600; tick += 15) {
    const st = await t.game('step', Math.min(15, 600 - tick + 1));
    if (st.race.wrongWay.active && firstActiveAt < 0) firstActiveAt = tick;
    if (st.race.karts[0].lapTimes.length > 0) lapCount = st.race.karts[0].lapTimes.length;
  }
  await t.waitFrames(3);
  const revSt = await t.state();
  const revHud = await hudCallState(t.page);

  t.expect(firstActiveAt > 115 && firstActiveAt < 260, `${tag}: wrong-way activated promptly at tick ${firstActiveAt}`);
  t.equal(revSt.race.wrongWay.active, true, `${tag}: wrong-way active through tick 600`);
  t.expect(revSt.race.wrongWay.dot < -0.7, `${tag}: reversed heading dot ${revSt.race.wrongWay.dot}`);
  t.expect(revSt.race.wrongWay.ds < 0, `${tag}: signed local progress negative (${revSt.race.wrongWay.ds})`);
  t.equal(lapCount, 0, `${tag}: no phantom lap during sustained reversal`);
  t.equal(revSt.race.karts[0].finished, false, `${tag}: no phantom finish`);
  t.equal(revHud.visible, true, `${tag}: compact wrong-way HUD cue visible`);
  t.expect(/↺.*WRONG WAY/i.test(revHud.text), `${tag}: non-color U-turn glyph and text (${revHud.text})`);
  t.equal(revHud.tipVisible, false, `${tag}: no stacked lesson while wrong-way cue is active`);
  t.expect(revHud.rect.l >= 0 && revHud.rect.r <= revHud.W && revHud.rect.t >= 0, `${tag}: cue inside viewport (${JSON.stringify(revHud.rect)})`);
  if (t.viewport === 'mobile') {
    t.expect(revHud.rect.b <= revHud.H * 0.34, `${tag}: portrait cue stays compact above road center (bottom ${revHud.rect.b} in ${revHud.H})`);
  }
  if (tag === 'solo') await t.shot('w2-b10-ww-reversed');
  if (tag === 'mirror-rm') await t.shot('w2-b10-ww-mirror-reduced');

  // Recover forward
  let cleared = false;
  for (let i = 0; i < 40; i++) {
    const steer = await t.page.evaluate(() => {
      const a = window.TR_APP.App, k = a.race.karts[a.race.player], c = a.track.at(k.s);
      const dot = Math.sin(k.yaw) * c.tx + Math.cos(k.yaw) * c.tz;
      return dot < 0.85 ? 1 : 0;
    });
    await t.game('act', 'input', { steer, push: 1, brake: false, hop: false, back: false, item: false });
    const st = await t.game('step', 6);
    if (!st.race.wrongWay.active) { cleared = true; break; }
  }
  await t.game('act', 'input', { steer: 0, push: 1, brake: false, hop: false, back: false, item: false });
  await t.game('step', 24);
  await t.waitFrames(3);
  await t.game('act', 'input', null);

  const recSt = await t.state();
  const recHud = await hudCallState(t.page);
  t.equal(cleared, true, `${tag}: wrong-way cleared on forward recovery`);
  t.equal(recSt.race.wrongWay.active, false, `${tag}: wrong-way stays clear`);
  t.equal(recHud.visible, false, `${tag}: HUD cue cleared on forward recovery`);
  if (tag === 'solo') await t.shot('w2-b10-ww-recovered');

  return { entry: entrySt.race.wrongWay, reversed: revSt.race.wrongWay, recovered: recSt.race.wrongWay, draws: revSt.render.draws, tris: revSt.render.tris, tier: revSt.render.tier };
}

export const tests = [
  {
    name: 'w2-b10 W2-P-N03: solo Scald U-turn triggers compact non-color wrong-way cue, clears on recovery, works in Mirror + reduced motion, excludes controls/arena/Row',
    viewports: ['desktop', 'mobile'],
    async run(t) {
      await t.waitIdle(12000);

      // 1) Primary solo Scald reversal + recovery (with first-run tips enabled to verify no stacked lessons)
      const solo = await runReversalCase(t, { mirror: false, reducedMotion: false, tipsOn: true, tag: 'solo' });
      const drawCap = solo.tier === 'low' ? 120 : 200;
      const triCap = solo.tier === 'low' ? 120000 : 450000;
      t.expect(solo.draws <= drawCap && solo.tris <= triCap, `${t.viewport} (${solo.tier}): within budget (${solo.draws}/${drawCap} draws, ${solo.tris}/${triCap} tris)`);

      // 2) Mirror + muted + reduced motion
      await runReversalCase(t, { mirror: true, reducedMotion: true, tipsOn: false, tag: 'mirror-rm' });

      // 3) Pack controls on Bathhouse Row: brief braking, look-back forward, power slide, rescue
      await t.game('setState', { settings: { sound: false, reducedMotion: false, seenIntro: true, mirror: false } });
      await t.game('newGame', { mode: 'quick', track: 'bathhouse-row', classId: 'scald', team: 'engine-six', count: 8, laps: 3, seed: 42, paused: true });
      await t.waitIdle(12000);
      await t.game('act', 'skipCountdown');
      // Look-back while driving forward
      await t.game('act', 'input', { steer: 0, push: 1, brake: false, hop: false, back: true, item: false });
      let st = await t.game('step', 90);
      await t.waitFrames(2);
      t.equal(st.race.wrongWay.active, false, 'pack look-back forward: no wrong-way');
      t.equal((await hudCallState(t.page)).visible, false, 'pack look-back forward: HUD clear');
      // Brief braking facing forward
      await t.game('act', 'input', { steer: 0, push: 0, brake: true, hop: false, back: false, item: false });
      st = await t.game('step', 90);
      await t.waitFrames(2);
      t.equal(st.race.wrongWay.active, false, 'brief braking: no wrong-way');
      // Power slide transient
      await t.game('act', 'input', { steer: 0, push: 1, brake: false, hop: false, back: false, item: false });
      await t.game('step', 60);
      await t.game('act', 'input', { steer: 1, push: 1, brake: false, hop: true, back: false, item: false });
      st = await t.game('step', 45);
      await t.waitFrames(2);
      t.equal(st.race.wrongWay.active, false, 'power slide: no wrong-way');
      await t.game('act', 'input', null);

      // 4) Non-circuit exclusions (CD-WF2-04): Water Fight (both orbits) and Rules of the Row (heat & Badge)
      await t.game('newGame', { mode: 'battle', track: 'hill-wheatley', classId: 'soak', team: 'engine-six', seed: 42, paused: true });
      await t.waitIdle(12000);
      await t.game('act', 'skipCountdown');
      await t.game('act', 'input', { steer: 1, push: 1, brake: false, hop: false, back: false, item: false });
      await t.game('step', 100);
      await t.game('act', 'input', { steer: 0, push: 1, brake: false, hop: false, back: false, item: false });
      st = await t.game('step', 120);
      await t.waitFrames(2);
      t.equal(st.race.wrongWay.active, false, 'Water Fight: wrong-way excluded');
      t.equal((await hudCallState(t.page)).visible, false, 'Water Fight: HUD wrong-way hidden');
      await t.game('act', 'input', null);

      for (const cfg of [
        { label: 'Semifinal', exhibition: false, stops: true, heatTeams: ['engine-six', 'lather-linen'] },
        { label: 'Battle of the Badge', exhibition: true, stops: false, heatTeams: ['engine-six', 'bubble-patrol', 'suds-posse'] },
      ]) {
        await t.game('newGame', { mode: 'row', track: 'bathhouse-row', classId: 'soak', team: 'engine-six', seed: 42, paused: true, ...cfg });
        await t.waitIdle(12000);
        await t.game('act', 'skipCountdown');
        await t.game('act', 'input', { steer: 1, push: 1, brake: false, hop: false, back: false, item: false });
        await t.game('step', 100);
        await t.game('act', 'input', { steer: 0, push: 1, brake: false, hop: false, back: false, item: false });
        st = await t.game('step', 120);
        await t.waitFrames(2);
        t.equal(st.race.wrongWay.active, false, `${cfg.label}: wrong-way excluded`);
        t.equal((await hudCallState(t.page)).visible, false, `${cfg.label}: HUD wrong-way hidden`);
        await t.game('act', 'input', null);
      }
    },
  },
];
