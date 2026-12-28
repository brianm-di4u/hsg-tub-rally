// Regression for TUB-BASE-KEYBOARD-SCROLL-20261104 updated atomically for W5-S3-10 spatial grid rows.
// Runs normal desktop (1280x800) AND explicit 1366x768 case. Normal real-key input; all observations read-only.
const stepWait = (t) => t.waitFrames(2);

async function stepTo(t, key, selector, max = 12) {
  for (let i = 0; i < max; i++) {
    if (await t.page.evaluate((s) => document.activeElement?.matches(s), selector)) return true;
    await t.page.keyboard.press(key);
    await stepWait(t);
  }
  throw Error(`Keyboard (${key}) cannot reach ${selector}`);
}

async function activate(t, key, selector, nextScreen) {
  await stepTo(t, key, selector);
  await t.page.keyboard.press('Enter');
  if (nextScreen) await t.page.waitForFunction((s) => document.body.dataset.screen === s, nextScreen, { timeout: 10000 });
  await stepWait(t);
}

async function layout(t, label) {
  const v = await t.page.evaluate(() => {
    const p = document.querySelector('#screens .panel');
    const sh = document.querySelector('#screens .panel > .sheet');
    const e = document.activeElement;
    const r = e?.getBoundingClientRect();
    const q = p?.getBoundingClientRect();
    const s = sh?.getBoundingClientRect();
    return {
      screen: document.body.dataset.screen,
      viewport: [innerWidth, innerHeight],
      document: [document.documentElement.scrollWidth, document.documentElement.scrollHeight],
      panel: q && { x: q.x, y: q.y, width: q.width, height: q.height, scrollTop: sh?.scrollTop ?? p.scrollTop, scrollHeight: sh?.scrollHeight ?? p.scrollHeight, clientHeight: sh?.clientHeight ?? p.clientHeight },
      focus: e?.outerHTML?.slice(0, 140),
      focusRect: r && { x: r.x, y: r.y, width: r.width, height: r.height },
      focusWithinViewport: !!r && r.left >= -1 && r.top >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1,
      focusWithinPanel: !q || (!!r && r.top >= q.top - 1 && r.bottom <= q.bottom + 1),
      focusWithinSheet: !sh || !sh.contains(e) || (!!r && r.top >= s.top - 1 && r.bottom <= s.bottom + 1),
    };
  });
  t.log(`${label} ${JSON.stringify(v)}`);
  t.expect(v.document[0] <= v.viewport[0] + 1, `${label} has no horizontal document overflow`);
  t.expect(v.focusWithinViewport && v.focusWithinPanel && v.focusWithinSheet, `${label} keyboard focus is visible inside viewport, panel, and scrolling body`);
  return v;
}

async function runCourseGridCase(t, tag) {
  await t.waitIdle(12000);
  // Title is 2-column grid on desktop: ArrowRight moves from Grand Prix to Quick Race.
  await activate(t, 'ArrowRight', '[data-act="quick"]', 'teams');
  // Teams defaults to Choose button: Enter opens Classes.
  await activate(t, 'ArrowDown', '[data-act="teamOk"]', 'classes');
  // Classes defaults to Soak (row 2): ArrowUp moves to Splash (row 1).
  await activate(t, 'ArrowUp', '[data-act="cls"][data-id="splash"]', 'courses');

  // Course Select opens on bathhouse-row (row 0, col 0 of 3-column grid).
  t.expect(await t.page.evaluate(() => document.activeElement?.matches('[data-act="course"][data-id="bathhouse-row"]')), `${tag}: starts on first course bathhouse-row`);

  // Move vertically down column 0: bathhouse-row -> bridge-street -> west-mountain.
  await t.page.keyboard.press('ArrowDown');
  await stepWait(t);
  t.expect(await t.page.evaluate(() => document.activeElement?.matches('[data-act="course"][data-id="bridge-street"]')), `${tag}: ArrowDown from row 0 col 0 lands directly below on bridge-street`);
  await t.page.keyboard.press('ArrowDown');
  await stepWait(t);
  t.expect(await t.page.evaluate(() => document.activeElement?.matches('[data-act="course"][data-id="west-mountain"]')), `${tag}: ArrowDown from row 1 col 0 lands directly below on west-mountain`);
  await layout(t, `${tag}-west-mountain`);
  await t.shot(`${tag}-arrow-west-mountain`);

  // ArrowRight reaches the last course card (sunset-ridge, row 2 col 1).
  await t.page.keyboard.press('ArrowRight');
  await stepWait(t);
  t.expect(await t.page.evaluate(() => document.activeElement?.matches('[data-act="course"][data-id="sunset-ridge"]')), `${tag}: ArrowRight reaches last course sunset-ridge`);
  await layout(t, `${tag}-sunset-ridge`);
  await t.shot(`${tag}-arrow-sunset-ridge`);

  // Reverse navigation via real spatial rows/columns: sunset-ridge -> hs-mountain -> park-avenue -> bathhouse-row.
  await t.page.keyboard.press('ArrowUp');
  await stepWait(t);
  t.expect(await t.page.evaluate(() => document.activeElement?.matches('[data-act="course"][data-id="hs-mountain"]')), `${tag}: ArrowUp from sunset-ridge lands directly above on hs-mountain`);
  await t.page.keyboard.press('ArrowUp');
  await stepWait(t);
  t.expect(await t.page.evaluate(() => document.activeElement?.matches('[data-act="course"][data-id="park-avenue"]')), `${tag}: ArrowUp from hs-mountain lands directly above on park-avenue`);
  await t.page.keyboard.press('ArrowLeft');
  await stepWait(t);
  t.expect(await t.page.evaluate(() => document.activeElement?.matches('[data-act="course"][data-id="bathhouse-row"]')), `${tag}: Reverse spatial navigation returns to first course bathhouse-row`);
  await layout(t, `${tag}-back-to-first-course`);
  await t.shot(`${tag}-arrow-first-course-visible`);

  // Forward again to last course (sunset-ridge), then native Tab reaches Back cleanly.
  await t.page.keyboard.press('ArrowDown');
  await stepWait(t);
  await t.page.keyboard.press('ArrowDown');
  await stepWait(t);
  await t.page.keyboard.press('ArrowRight');
  await stepWait(t);
  t.expect(await t.page.evaluate(() => document.activeElement?.matches('[data-act="course"][data-id="sunset-ridge"]')), `${tag}: Forward spatial navigation returns to last course sunset-ridge`);
  await t.page.keyboard.press('Tab');
  await stepWait(t);
  t.expect(await t.page.evaluate(() => document.activeElement?.matches('[data-act="back"]')), `${tag}: native Tab from last course reaches Back`);
  await layout(t, `${tag}-native-Tab-back`);
  await t.shot(`${tag}-tab-back-visible`);
}

export const tests = [
  {
    name: 'course-card arrow focus stays visible in both scroll directions (1280x800)',
    viewports: ['desktop'],
    async run(t) {
      await runCourseGridCase(t, 'd1-1280x800');
    },
  },
  {
    name: 'course-card arrow focus stays visible in both scroll directions (explicit 1366x768)',
    viewports: ['desktop'],
    async run(t) {
      await t.page.setViewportSize({ width: 1366, height: 768 });
      await runCourseGridCase(t, 'd2-1366x768');
    },
  },
];