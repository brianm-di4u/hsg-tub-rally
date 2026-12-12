# Spa City Tub Rally: report

An original bathtub kart racer on the real streets and mountain roads of Hot Springs, Arkansas, inspired by the
World Championship Running of the Tubs. Built M0–M5 per `DEV-PLAN.md` in an N64 style, then restyled as a glossy
brick-toy world (see the brick campaign section below).

## What was built
- **Eight courses from real data** (OpenStreetMap streets and buildings, USGS 3DEP elevation), routed, compressed
  to ~1 km laps (45–60 s), checked and balanced:

| Course | Cup | Real → raced | Notes |
|---|---|---|---|
| Bathhouse Row | Bathhouse | 1,610 m → 1,010 m | Central Ave past the eight bathhouses **at true scale** in the HABS order; Grand Promenade (game course); 10 landmark models + Medical Arts + Army-Navy |
| Park Avenue Nights | Bathhouse | 1,937 → 1,000 m | dusk, neon bands, swing theme; the Vapors block pinned at true scale (Vapors position approximate); the Arlington |
| Whittington Valley | Bathhouse | 2,554 → 1,000 m | both one-way halves of Whittington Ave around the park; a private lot on the old ballpark site raced as a labelled game-course link |
| Bridge Street Bash | Bathhouse | 1,865 → 1,020 m | Bridge St (54 m OSM, pinned) and Malvern; stops ~130 m short of the 2016 finish plaza so no real building straddles the road |
| Hot Springs Mountain Drive | Ouachita | 4,465 → 1,050 m | all 7 switchbacks of the lower climb, the Pagoda, the Tower (models) |
| Goat Rock & Gulpha Gorge | Ouachita | 6,982 → 1,050 m | Goat Rock overlook (model), the Gulpha Gorge Trail ford; about half the real loop is footpaths raced as dirt (game course) |
| West Mountain Summit | Ouachita | 3,936 → 1,000 m | Prospect entrance, Row-view overlooks, Lake Hamilton overlook; return on trails (game course); the 1924 shelter placed approximately |
| Sunset Ridge | Ouachita | 1,778 → 1,000 m | **changed from plan**: the Sugarloaf/Music Mountain roads only form 10–17 km loops, so this is the Hot Springs Mountain summit circuit at sunset (Tower, Pagoda) |

- **Arena**: Hill Wheatley Plaza (Water Fight) around the plaza's thermal jug fountain, real buildings around it.
- **Modes**: Grand Prix (two cups, standings, Golden/Silver/Bronze Faucet, unlocks), Quick Race, Time Trial with
  saved pose ghosts, **Rules of the Row** (division bracket heats down Central with judge stops: Ring Around the
  Tub, Bath Toss, Jumping Jacks, Push-ups, Yodeling; disqualification under 10 gal or a missing item; Battle of the
  Badge exhibition; awards ceremony), **Water Fight**.
- **The real rules as mechanics**: captain + four attendants (towel, mat, soap, loofah), water as ballast and
  health with the 10-gallon line, fumble → circle the tub, grip slip, rubber duck and flag on every tub, hats and
  suspenders, bath-ticket bribes for a Head Start at judge stands (blue feather flags), crowd blasters and refill
  buckets.
- **12 fictional teams** in three divisions with distinct handling; 9 original bath-themed items (no leader-
  targeting item); AI with racing lines, slides, item use, water discipline.
- **Presentation**: 240-line renderer (Authentic/Crisp/Native), gamma-space custom shaders, Codex-painted 64 px
  textures (5-bit dither) and painted ridge panoramas, 20 Blender landmark models, procedural tubs/crews with
  rigid-part animation (one draw per tub), particles, original pixel font HUD, menus, synthesized sound and four
  original sequenced themes (rag, swing, bluegrass, march).

## Acceptance criteria (PRD §12)
| AC | Status | Evidence |
|---|---|---|
| AC1 boot, zero errors/requests, http + file:// | met | final + final-fileurl suites |
| AC2 240-line Authentic, Crisp, Native | met | m0 boot; settings |
| AC3 countdown → laps → results, checkpoints | met | m0/m2 race tests |
| AC4 deterministic (Node = browser hash) | met | m1 determinism (items on) |
| AC5 push, brake, steer, hop, Warm/Hot slides | met | m0 slide, m1 lap |
| AC6 water spill/refill, gauge | met | m2 water tests, balance tool |
| AC7 fumble and circle | met | m2 circle |
| AC8 Clean Finish | met | m2 results |
| AC9 walls, drops + referee tow, off-road | met (drops rare on current courses) | check/balance (0 walls, 0 falls for AI) |
| AC10 AI on every course | met | check.mjs: 8 AI × 3 laps on all courses |
| AC11 nine items, odds by place | met | m2 items, balance hit rates |
| AC12 tickets and judge stands | met | m2 judge test |
| AC13 eight real-data courses with distortion notes and landmarks | met (Sunset Ridge changed; see table) | tracks/*.notes.md, m3 course + landmark tours |
| AC14 the Row in order | met | m1 row order (node) |
| AC15 12 teams, 3 divisions, unlocks | met | m2 menus; balance division shares |
| AC16 GP, TT ghost, Water Fight, Rules of the Row | met | m1 ghost, m2 GP menus, m3 battle + row |
| AC17 screens, keyboard/gamepad navigable | met | m2 menus keyboard-only, gamepad test |
| AC18 synth music and SFX, toggles | met (not listened to by a human) | m4 audio |
| AC19 touch, no overflow, targets ≥ 44 px | met | m2 touch, checkLayout |
| AC20 reduced motion, contrast ≥ 4.5:1 | met | m4 contrast report |
| AC21 budgets | met | m5 (see below) |
| AC22 saves, storage blocked | met | m1 ghost after reload, m2 storage blocked |
| AC23 sourced facts | met | check-facts: 24/24 |
| AC24 originality checklist | met | PRD §14 reviewed each milestone |

**Visual review (M4).** Two blind critics scored the screenshots against `reviews/RUBRIC.md`: Claude 41.5/80,
Codex 46/80. No gate (≥ 7, authenticity ≥ 6) was met on that pass; readability and mobile were lowest (4.5). Their
shared top issues are fixed (DEV-PLAN D19–D26): camera clipping into scenery, the sea-like horizon, portrait framing,
dusk light on the ground, untextured walls, judge stops, and terrain from neighbouring switchbacks covering the road
on phones. The fixes were checked on reshot sheets but not re-scored.

## Tests and numbers
- `npm test -- --milestone final --gpu`: **66/66 pass**; `--file-url`: **65/65 pass** (after the review fixes).
- `node tools/track/check.mjs --all`: all 10 courses pass (incl. gray box and arena).
- `node tools/balance.mjs --track all` (Soak, 96 races): laps 53.5–56.8 s mean per course; water at the finish
  0.44–0.60 of capacity; division wins Traditional 28%, Modified 38%, Stock 33%; ~9–13 item hits per race.
- Performance (real GPU, Bathhouse Row, 8 tubs): **1.4 ms** CPU per frame at 60 fps; **1.9 ms** at 4× CPU
  throttle; 86 draws / 31k triangles desktop (Medium), 78 draws / 29k phone (Low).
- Size: index.html 269 KB, three.js 545 KB, whole game 2.18 MB, first race 1.42 MB.

## Brick-toy visual campaign (October 30–31, 2026)
The N64 look was replaced with a glossy brick-toy world, through ten loops of build, gate check, blind review and
refinement. Each loop was reviewed by two critics, Claude and Codex GPT-6.1. They worked blind to the build notes
and to each other, and scored against `reviews/RUBRIC.md` with blind A/B pairs against the previous loop. A
prosecutor and an advocate then argued over the scores, and a judge ruled on the disputes from the captures
themselves.

![Loop 0 against loop 10, same shots](reviews/campaign/before-after.jpg)

**Result: 48.0 → 67.5 / 100.** The campaign stopped by its own rule: three loops in a row (8, 9 and 10) without a new
best of at least +1.0.

- **Gates met:** characters 7, UI 7, typography 7, mobile 7 and authenticity 7 (its gate is 6); perf 52/52; the IP
  check.
- **Gates not met:** materials, scenery, lighting, animation and readability, each at 6.5.
- **Not measured:** the fidelity gate (`tools/fidelity.mjs`) was never built.
- **Full record:** per-loop scores in `reviews/HISTORY.md`; every review in `reviews/loop-*/`.

| Loop | 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Total | 48.0 | 58.0 | 61.0 | 63.0 | 63.5 | 65.5 | 66.5 | 67.5 | 67.5 | 67.5 | 67.5 |

**What changed:**
- **Rendering:**
  - Per-pixel plastic shading (`src/js/gfx/brickmat.js`), with stud, tile and brick patterns and moulded edges
    drawn in the shader.
  - Sun shadows on Medium and High.
  - Screen-space ambient occlusion on High (`ssao.js`).
  - Native resolution with MSAA. The 240-line look is now an optional Retro setting.
- **Crews and tubs:**
  - Built in Blender (an original block figure; no minifigure shapes and no LEGO marks).
  - Packed with LOD levels per tier into `assets/crew.js` and `assets/crew-prints.js`.
  - Assembled by `crew3d.js`, taking the colours in `teams.js`.
  - Printed faces and uniforms, studded helmets, clear tub water that sloshes, and a fixed gold marker on the
    player's tub.
- **World:**
  - Studded baseplate lawns, tile roads, brick-course walls and roof tiles.
  - Storefronts built from parts.
  - Brick trees in five kinds, kept apart from each other.
  - Brick crowds.
  - A JUDGE booth at each judge stop.
  - A horizon of forested hills in four rings.
  - Clear water in the creek ford.
- **Feel and UI:**
  - Steam and spray effects, a slide-charge arc and an impact camera kick.
  - The HUD and menus restyled as studded plates and brick buttons.
  - Call-outs docked away from the road.
  - Phone layouts reworked.

**Numbers (loop 10):**
- **Tests:** 65/65 on both suites.
- **Track checks:** pass.
- **Captures:** repeat exactly (0.013/255 at most).
- **Bathhouse Row triangles and draws:**

  | Tier | Triangles | Draws |
  |---|---|---|
  | Low | 112k | 105 |
  | Medium | 391k | 160 |

  Each is within budget (`tools/perf-budgets.json`).
- **Frame times:**
  - Desktop p95: 1.0–1.3 ms.
  - Phone CPU at 4× throttle: 1.1 ms task time.
  - Estimated mid-range phone: 17.4 ms.
  - Software-GL floor: 52 fps.
- **Size:** index.html 432 KB, three.js 545 KB, whole game 2.76 MB, first race 1.99 MB.

**Where the remaining points are**, from the loop-10 judge's ranked gaps (`reviews/loop-10/gaps.json`):
- **The horizon:** the far hills are the same flat card silhouette on every course, not the Ouachita ridgelines.
  This is the biggest single gap, holding back scenery and authenticity.
- **Dusk:** lamps and windows are unlit.
- **Ambient occlusion:** it reads at only about 5% at landmark distance.
- **Effects:** they are opaque spheres rather than translucent brick parts.
- **Slosh:** it is not legible from the chase camera.
- **Ford and trails:** the creek ford reads as blue tile, and the trails as plaza tile.
- **Landmark windows:** they are flat, painted panels.
- **Rocks and banks:** Goat Rock and the creek banks are textured ramps rather than plates.
- **Phone countdown:** it still covers the grid in landscape.
- **Fumble flash:** it bleaches the crew's team colours.
- **Slides:** a slide can run onto the pavement with no reaction.

**Process notes:**
- **Perf noise.** Perf runs on this shared PC picked up load from other sessions, so loops 9 and 10 needed repeat
  runs; `reviews/PERF.md` records each one. Measured back to back, the loop-8 and loop-10 builds perform the same.
- **Determinism.** Review captures now freeze CSS transitions along with the render clock, so call-outs no longer
  break capture determinism.

## Fix: Android Back gesture could leave the game (2026-12-10)

**Cause.** Android's gesture navigation reads a touch that starts in the outer ~24 dp of either side edge and moves inward
as Back (a CSS px is a dp in Android Chrome). Hop and Push sat 10 px from the right edge at every phone size, Pause 12 px,
and the steering pad started at the left edge (the right edge when Mirrored), so a thumb that drifted while pressing Hop, or
a steering drag that began at the edge, left the page; when the game was the tab's first page, Back closed the tab. iPhone
Chrome has no side-edge Back, so only Android was affected.

**What changed.**
- `html.android` (set at boot from the user agent, `ui/backguard.js` `IS_ANDROID`) with `--edge-guard: 32px`. On Android
  only: the touch buttons sit `max(10px, safe area, 32px)` from their edge (Hop and Push 10 → 32 px; Item and Brake keep
  their place inside them, 54 px further in), Pause 12 → 32 px, and the steering pad starts 32 px in (0 → 32 px; it keeps
  the rest of its half). Mirrored moves the same way on the other side. The menus' side padding is at least 32 px, which
  moves the title's two button columns in from 16 to 32 px on an upright phone (28 → 32 px on its side). iOS and desktop
  pixels are unchanged.
- Back guard (`ui/backguard.js`, Android only). From the countdown until the player's tub is over the line, the first press
  (pointerup, click or keydown) pushes one `{hsgGuard: 1}` history entry. A Back that uses it up lets go of every touch
  control, then: from Settings, How to play or Controls opened in the pause menu it goes back to the pause menu; otherwise it
  pauses the race (or keeps it paused: the pause menu's own Back is Resume, which would restart a race the player may be
  trying to leave) and the pause menu says "Go back again to leave the race." The entry is not pushed again until the next
  press, so a second Back leaves. Quit to title and the finish line step off the entry (`history.back()`, not counted as a
  catch), so the title, the finish ceremony and the results are never guarded. No screen in this game closes on a press, so
  the "dialog closed by the swipe's first touch" case of other games does not arise here.
- Only a real press arms the guard (`isTrusted`), so the guard's own click on a screen's Back does not re-arm it.
- Test hook `__game.backGuard({android, arm})` (MECHANICS).
- Short landscape, all platforms (found on the way): at 863×256 (the site's landscape player) Pause overlapped the top of Hop,
  so a thumb reaching for Hop could press Pause, and the minimap (74 px, from 108 px down) covered Hop too; at 844×300 the
  minimap covered the top of Hop. Below 340 px of height the button rows are 44 px tall (was 52; still a full touch target,
  6 px gap, 8 px from the bottom) and the minimap is 60 px; below 290 px the minimap moves from under Pause to the bottom
  edge beside the buttons. Mirrored, the lap box, water gauge and pips covered all four buttons at both sizes; below 340 px
  the HUD now changes sides with the buttons (lap, gauge and pips on the right; place, minimap and Pause on the left), as the
  standard layout in mirror. Taller screens are unchanged.
- Not changed here: at 915×412 (and 844×300) Pause sat over the top of the minimap; fixed in the next section. During the
  first-run tips the tip box (bottom centre, tappable) reaches into the steering pad's half; it shows only until the tips
  are done or skipped (Mirrored moved off the Steer pill in the next section).
- Canvas context loss: the race draws with WebGL, and its existing `webglcontextlost`/`webglcontextrestored` handling
  (three.js rebuilds its resources; the renderer refits its targets; a notice shows while lost) is unchanged. The 2D HUD
  canvases are small (the largest, the 150 px minimap, keeps one 150×150 offscreen copy of the course line, rebuilt per
  course); Chrome normally keeps 2D canvases that small off the GPU, so they are not expected to be lost with it, and
  nothing was added for them.

**Tests.** `tests/android-edge.test.mjs` (mobile viewport, coarse pointer): edge distances on the title, Settings, team, class and course
screens, the pause menu and in a race at
412×915, 915×412 and 863×256, standard and Mirrored, with Pause checked against the touch buttons and the HUD beside it;
at 863×256, 844×300 and 915×412, standard and Mirrored, on and off Android, no two tap targets overlap and no HUD block covers a
touch button; the same sizes off Android keep the old places with nothing cut off; a caught Back pauses the race with the note, Back from
Settings returns to the pause menu, the next Back leaves to the previous page; no guard on the title, disarmed by Quit and at
the finish.

## Fix: short-landscape layout, Pause over the minimap (2026-12-11)

**Problem.** On a phone on its side with the touch controls on (291 to 500 px of height: 915×412, 932×430, 896×414,
844×390, 740×360, 844×340, 844×300), Pause sits under the place tile at the right edge and the minimap was under it there
too, so Pause covered the top 34 px of the minimap (Pause 98–142, minimap from 108), in the standard and Mirrored layouts, on
and off Android. Cosmetic (the minimap is not a tap target), but it looked broken. 863×256 was already fixed (below 290 px the
minimap sits on the bottom edge beside the buttons).

**Change** (`src/styles/main.css`, last two blocks). With `body.touch-on`, from 291 to 500 px of height, the minimap moves
beside Pause, towards the middle: its right edge sits Pause's 76 px plus an 8 px gutter in from Pause's edge
(`max(12px, safe area) + 84px`; on Android `max(12px, safe area, 32px) + 84px`). Same size and height as before (74 px,
60 px below 340 px; top 108 px, under the place tile). Mirrored below 340 px, where Pause is on the left, it moves the same way
from the left edge. Nothing else moves.

| size (CSS px) | minimap before (x, y, size) | after | Pause (unchanged) |
|---|---|---|---|
| 915×412 | 831, 108, 74 | 745, 108, 74 | 827–903 × 98–142 |
| 915×412 Android | 831, 108, 74 | 725, 108, 74 | 807–883 × 98–142 |
| 844×300 | 774, 108, 60 | 688, 108, 60 | 756–832 × 98–142 |
| 844×300 Android | 774, 108, 60 | 668, 108, 60 | 736–812 × 98–142 |
| 844×300 Mirrored | 10, 108, 60 | 96, 108, 60 | 12–88 × 98–142 |
| 844×300 Mirrored Android | 10, 108, 60 | 116, 108, 60 | 32–108 × 98–142 |
| 740×360 | 656, 108, 74 | 570, 108, 74 | 652–728 × 98–142 |

915×412 Mirrored keeps Pause and the minimap on the right (the HUD swaps sides only below 340 px), so it moves as the
standard layout. In a running race the minimap is clear of the place tile (10–98), the item tile, the landmark name and the
countdown, and of the touch buttons (top 290 at 915×412, 198 at 844×300).

**Unchanged elsewhere.** The boxes of Pause, the touch buttons, the steering pad, the minimap, the lap, place, item and gauge
tiles, the centre column and the WebGL canvas were measured before (origin/main) and after at 412×915, 390×844, 1024×768,
863×256 (standard and Mirrored, on and off Android, mobile viewport), 1280×800, 1440×900, 915×412 and 863×256 (desktop
viewport, no touch controls), and with the first-run tip showing: identical. Only the minimap at the 291–500 px landscape
sizes with touch on changed.

**Tests.** `tests/android-edge.test.mjs` android-05 now runs the race (past the countdown, so the place tile shows) at
863×256, 844×300, 844×340, 740×360, 844×390, 896×414, 915×412 and 932×430, standard and Mirrored, on and off Android, and
also checks that Pause covers no HUD block and that no two HUD blocks overlap.

**First-run tip box, Mirrored.** In landscape on a touch screen the tip (`assets/teach.js`) is centred at 58 % of the width,
at most min(400 px, 38 % of the width) wide: beside the buttons and off the Steer pill, though its left part reaches about
8–12 % of the width into the steering pad (357–704 px against a pad ending at 457 px at 915×412). Mirrored it stayed at 58 %,
over the Steer pill on the right. Now `body.lefty .hud-tip { left: 43%; }` (same `(pointer: coarse) and
(min-aspect-ratio: 4/5)` condition as the 58 % rule, so portrait and desktop are unchanged) puts it at the matching place on
the left. 43 %, not 42 %: at 740×360 on Android the Mirrored buttons end at 172 px and a tip 23 % in (170 px) would touch Hop
and Push; 43 % clears them from 717 px wide.

| Mirrored, tip x (y unchanged) | before | after | Steer pill (Android) |
|---|---|---|---|
| 915×412 | 357–704 | 220–567 | 616–756 (600–740) |
| 844×300 | 329–650 | 203–523 | 563–703 (547–687) |
| 863×256 | 337–664 | 207–535 | 577–717 (561–701) |

Every other measured box (standard layout, portrait, desktop, and all boxes but the tip) is identical to the first commit.
android-05 now also starts a first race with the tips at 863×256, 844×300 and 915×412, standard and Mirrored, on and off
Android, and checks the tip is inside the screen and clear of the Steer pill and the four buttons.

Still open, as before (standard and, now matching it, Mirrored): the tip's inner edge reaches 8–12 % of the width into the
steering pad; at 863×256 it overlaps the minimap's inner edge (17 px standard, 9 px Mirrored; the minimap is not a tap
target); and at 740×360 on Android the standard tip's right edge is 1.8 px over Item (from before this change; a tip at most
36 % wide, or a little further from the buttons, would clear it). A tip that keeps fully out of the steering pad needs its
Skip button under the text or more lines, as the gap beside the buttons is 200–310 px wide.

## Known gaps
- Nobody has played it with real hands or listened to the audio yet; feel and mix are tuned from tests and sims.
- The visual gaps left after the brick campaign are listed in its section above.
- Scald class: ~39% of AI tubs finish under 10 gal (by design for the hard class; noted).
- Course compression is strong on the mountains (ks 0.085–0.185, kv 0.08–0.16): switchbacks become runs of
  hairpins and climbs are gentle. Tool ideas from the course builders: per-section kv, a `link` option for labelled
  game-course connectors, minimum straight length in loop closure, pin-order validation.
- Positions estimated (labelled in notes): the Vapors, the 1924 West Mountain shelter, the Pagoda.
- Battle (Water Fight) balance is checked by sim only; the arena is small (125 m ring).
- On www.hsargames.com as an Under Construction early preview, pinned to the `v2.0.1` tag (brick visuals; the
  Arlington and the Administration Building kept off the Bathhouse Row course); not yet in the main Library.

## Harness requests
- `t.shot` could accept a hide-HUD option for review frames.
- A per-test GPU flag (some 3D tests only make sense on the real GPU).

## Mobile landscape player, 2026-12-11

The first-run cue fits between the steering pill and action buttons at narrow widths, including Android gesture padding and mirrored controls. On frames at most 290 px tall and 820 px wide the minimap moves next to Pause. The Android edge tests include post-rail frame sizes.
