// W3-B05 (W5-S1-06 / flow-cup-tie): Grand Prix standings ticket totals, tie-break leaders,
// conditional-tie vs guaranteed-pass advice, 10-pt/leg swing cap, and reachable podium/place goals.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { cupCard, cupStanding } from '../src/js/ui/screens.js';
import { POINTS } from '../src/js/sim/race.js';

const IDS = ['velvet-mob', 'engine-six', 'lather-linen', 'trail-shredders', 'bubble-patrol', 'steam-rangers', 'out-of-towners', 'suds-posse'];
const strip = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const sortRows = (rows) => rows.slice().sort((a, b) => b.points - a.points || (b.bribes || 0) - (a.bribes || 0));

function mkRows(specs) {
  return specs.map(([team, points, bribes, human = false, clean = 1]) => ({ team, points, bribes, human, clean }));
}

describe('W3-B05 (W5-S1-06 / flow-cup-tie): Grand Prix standings tie-break and reachable targets', () => {
  it('names tie-break leader and ticket counts for equal points (rival ahead, human ahead, equal tickets, 3-way tie)', () => {
    // Rival leads on tickets (5 vs 3), 1 leg left
    const rivalLeads = sortRows(mkRows([
      ['velvet-mob', 24, 5],
      ['engine-six', 24, 3, true],
      ['lather-linen', 18, 2],
      ['trail-shredders', 14, 1],
    ]));
    assert.equal(rivalLeads[0].team, 'velvet-mob');
    const card1 = strip(cupCard(rivalLeads, false, 3));
    const adv1 = strip(cupStanding(rivalLeads, 3, 4));
    assert.match(card1, /You #2 · 24 points.*tickets decide the tie/i);
    assert.match(adv1, /Tied on points\. The Velvet Mob lead on tickets \(5 vs 3\)\./);
    assert.match(adv1, /Finish ahead or win the ticket tie\./);
    assert.doesNotMatch(adv1, /0 points behind|by more than 0 points|−0/);

    // Human leads on tickets (6 vs 2), 1 leg left
    const humanLeads = sortRows(mkRows([
      ['velvet-mob', 24, 2],
      ['engine-six', 24, 6, true],
      ['lather-linen', 18, 1],
    ]));
    assert.equal(humanLeads[0].team, 'engine-six');
    const card2 = strip(cupCard(humanLeads, false, 3));
    const adv2 = strip(cupStanding(humanLeads, 3, 4));
    assert.match(card2, /You #1 · 24 points.*tickets decide the tie/i);
    assert.match(adv2, /Tied on points\. You lead on tickets \(6 vs 2\)\./);
    assert.match(adv2, /Keep collecting tickets or finish ahead to hold first\./);

    // Equal points and equal tickets (3 each)
    const evenTkt = mkRows([
      ['velvet-mob', 24, 3],
      ['engine-six', 24, 3, true],
      ['lather-linen', 18, 1],
    ]);
    assert.match(strip(cupCard(evenTkt, false, 3)), /points and tickets tied/i);
    assert.match(strip(cupStanding(evenTkt, 3, 4)), /The Velvet Mob lead \(3 tickets each, table order\)/);

    // 3-way tie for 1st with human 3rd on tickets -> warns about intervening crew
    const threeWay = sortRows(mkRows([
      ['velvet-mob', 24, 5],
      ['lather-linen', 24, 4],
      ['engine-six', 24, 2, true],
      ['trail-shredders', 12, 0],
    ]));
    const adv3 = strip(cupStanding(threeWay, 3, 4));
    assert.match(adv3, /The Velvet Mob lead on tickets \(5 vs 2\)/);
    assert.match(adv3, /pass crews ahead/i);
  });

  it('distinguishes conditional tie on tickets from guaranteed outright pass and respects intervening crews', () => {
    // 1 leg left, gap = 4, human holds ticket edge (5 vs 2)
    const rowsEdge = mkRows([
      ['velvet-mob', 24, 2],
      ['engine-six', 20, 5, true],
      ['lather-linen', 16, 1],
    ]);
    const advEdge = strip(cupStanding(rowsEdge, 3, 4));
    assert.match(advEdge, /Outscore The Velvet Mob by 4 points to tie \(you lead tickets 5 vs 2\) or by 5 points to pass outright/);
    assert.doesNotMatch(advEdge, /pass crews ahead/);

    // 1 leg left, gap = 4, human is 3rd behind an intervening crew (me = 2) and leader leads tickets (5 vs 2)
    const rowsInter = mkRows([
      ['velvet-mob', 24, 5],
      ['lather-linen', 22, 3],
      ['engine-six', 20, 2, true],
      ['trail-shredders', 14, 1],
    ]);
    const advInter = strip(cupStanding(rowsInter, 3, 4));
    assert.match(advInter, /Outscore The Velvet Mob by 4 points to tie \(The Velvet Mob lead tickets 5 vs 2\) or by 5 points to pass outright and pass crews ahead/);
  });

  it('bounds catch-up advice at the exact 10-point per-leg swing boundary (deficit 10 vs deficit 11)', () => {
    const maxPerLeg = POINTS[0] + 1 - POINTS[POINTS.length - 1];
    assert.equal(maxPerLeg, 10, 'full-field max swing per leg is 10 points (11 - 1)');

    // Deficit of 10 with 1 leg left: only a conditional tie is in reach, ticket edge determines who leads tie
    const d10HumanEdge = mkRows([
      ['velvet-mob', 30, 2],
      ['engine-six', 20, 6, true],
      ['lather-linen', 18, 1],
    ]);
    const adv10a = strip(cupStanding(d10HumanEdge, 3, 4));
    assert.match(adv10a, /Only a tie on points is in reach \(max 10 points swing\); you lead tickets 6 vs 2, so tickets decide\./);
    assert.doesNotMatch(adv10a, /pass outright|First is out of reach/);

    const d10RivalEdge = mkRows([
      ['velvet-mob', 30, 6],
      ['lather-linen', 24, 3],
      ['engine-six', 20, 2, true],
    ]);
    const adv10b = strip(cupStanding(d10RivalEdge, 3, 4));
    assert.match(adv10b, /Only a tie on points is in reach \(max 10 points swing\); The Velvet Mob lead tickets 6 vs 2, so tickets decide and pass crews ahead\./);

    // Deficit of 11 with 1 leg left: first is impossible -> reachable podium/place goals
    const d11Second = mkRows([
      ['velvet-mob', 31, 4],
      ['engine-six', 20, 5, true],
      ['lather-linen', 18, 1],
    ]);
    const adv11a = strip(cupStanding(d11Second, 3, 4));
    assert.match(adv11a, /First is out of reach \(max 10 points swing\)\. Hold 2nd for a Faucet trophy\./);
    assert.doesNotMatch(adv11a, /Outscore|Only a tie/);

    // Deficit of 11, human 4th, 3rd place is 6 pts ahead (reachable podium!)
    const d11FourthPodium = mkRows([
      ['velvet-mob', 31, 4],
      ['lather-linen', 27, 2],
      ['trail-shredders', 26, 2],
      ['engine-six', 20, 5, true],
    ]);
    const adv11b = strip(cupStanding(d11FourthPodium, 3, 4));
    assert.match(adv11b, /Third place has 26\. First is out of reach \(max 10 points swing\)\. Aim for top three \(6 points back\)\./);

    // Deficit of 15, human 5th, 3rd is 12 pts ahead (out of reach!), 4th is 5 pts ahead (reachable place aim!)
    const d15Fifth = mkRows([
      ['velvet-mob', 31, 4],
      ['lather-linen', 29, 2],
      ['trail-shredders', 28, 2],
      ['bubble-patrol', 21, 1],
      ['engine-six', 16, 3, true],
    ]);
    const adv15 = strip(cupStanding(d15Fifth, 3, 4));
    assert.match(adv15, /First is out of reach \(max 10 points swing\)\. Top three out of reach; aim for 4th \(5 points back\)\./);

    // Even 4th out of reach -> hold 5th
    const d24Fifth = mkRows([
      ['velvet-mob', 33, 4],
      ['lather-linen', 30, 2],
      ['trail-shredders', 26, 2],
      ['bubble-patrol', 21, 1],
      ['engine-six', 9, 3, true],
    ]);
    const adv24 = strip(cupStanding(d24Fifth, 3, 4));
    assert.match(adv24, /Top three out of reach; hold 5th\./);
  });

  it('reports final tie-break decisions on completed/resumed final standings without "to go"', () => {
    const finalTieTop = sortRows(mkRows([
      ['velvet-mob', 32, 7],
      ['engine-six', 32, 4, true],
      ['lather-linen', 25, 2],
    ]));
    const cardF = strip(cupCard(finalTieTop, true, 4));
    const advF = strip(cupStanding(finalTieTop, 4, 4));
    assert.match(cardF, /You #2 · 32 points.*Faucet trophy · tickets decide the tie/);
    assert.match(advF, /Final tie on points: The Velvet Mob win on tickets \(7 vs 4\)\./);
    assert.doesNotMatch(advF, /to go/i);

    const finalTiePodium = sortRows(mkRows([
      ['velvet-mob', 36, 4],
      ['lather-linen', 30, 3],
      ['trail-shredders', 24, 5],
      ['engine-six', 24, 2, true],
    ]));
    assert.match(strip(cupCard(finalTiePodium, true, 4)), /You #4 · 24 points.*Outside the top three · tickets decide the tie/);
    assert.match(strip(cupStanding(finalTiePodium, 4, 4)), /Final tie for 3rd: Trail Shredders ahead on tickets \(5 vs 2\)\./);

    // No tie on final -> empty cupStanding (no "to go")
    const finalClear = mkRows([
      ['engine-six', 40, 5, true],
      ['velvet-mob', 30, 4],
    ]);
    assert.equal(cupStanding(finalClear, 4, 4), '');
  });
});
