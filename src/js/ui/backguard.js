// Android Back guard. Android's Back (a swipe in from either side edge, or the Back key) leaves the page, and on a tab's first
// page it closes the tab, so a thumb that drifts into the edge strip while steering or pressing Hop would end the race. While a
// race is live the page keeps one extra history entry: the first Back lands on it (main.js pauses the race and says how to
// leave), and the next Back leaves as usual. The entry is pushed from a press (Chrome skips entries pushed without one) and is
// never put back on its own, so the guard costs at most one extra Back. iOS has no side-edge Back, so this is Android only.

export const IS_ANDROID = /Android/i.test(navigator.userAgent || '');

// live(): a race is in progress (the guard may arm). caught(): the guard entry was just used up by a Back.
export function initBackGuard({ live, caught }) {
  const BG = { android: IS_ANDROID, armed: false, skip: 0, arms: 0, caught: 0 };
  const onEntry = () => { try { return !!(history.state && history.state.hsgGuard); } catch (e) { return false; } };
  const isLive = () => BG.android && live();
  function arm() {
    if (BG.armed || !isLive()) return;
    try { history.pushState({ hsgGuard: 1 }, ''); BG.armed = true; BG.arms++; } catch (e) { /* history locked (sandboxed frame) */ }
  }
  function disarm() {
    if (!BG.armed) return;
    BG.armed = false;
    // step off the entry, so the next Back leaves at once instead of landing on a guard that no longer guards anything
    if (onEntry()) { BG.skip++; try { history.back(); } catch (e) { BG.skip--; } }
  }
  // after the press's own handler, so the tap that starts a race can arm it; only a real press counts (a click the game sends
  // itself, such as the guard closing Settings, is no user activation and must not re-arm)
  for (const ev of ['pointerup', 'click', 'keydown']) document.addEventListener(ev, (e) => { if (e.isTrusted && BG.android && !BG.armed) setTimeout(arm, 0); }, { passive: true, capture: true });
  window.addEventListener('popstate', () => {
    const was = BG.armed;
    BG.armed = onEntry();
    if (BG.skip) { BG.skip--; return; }
    if (!was || BG.armed) return;
    BG.caught++;
    caught();
  });
  window.addEventListener('pageshow', () => { BG.armed = onEntry(); BG.skip = 0; });
  const setAndroid = (on) => { BG.android = on; document.documentElement.classList.toggle('android', on); if (!on) disarm(); };
  setAndroid(IS_ANDROID);
  return {
    arm, disarm, isLive,
    get armed() { return BG.armed; },
    // test hook (window.__game.backGuard): {android:true|false} turns the Android behaviour (guard and edge insets) on or off; {arm:true} arms now if live
    state(o) {
      if (o && typeof o.android === 'boolean') setAndroid(o.android);
      if (o && o.arm) arm();
      return { android: BG.android, armed: BG.armed, onEntry: onEntry(), live: isLive(), arms: BG.arms, caught: BG.caught };
    },
  };
}
