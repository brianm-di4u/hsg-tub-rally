// W5-S1-04 (flow-arm-commit): unit verification of inline arming policy (armSpec) across
// live non-solo restarts, deliberate exits, active Row brackets, Controls reset, and
// preserved fast-retry / completed-flow exceptions.
import test from 'node:test';
import assert from 'node:assert/strict';
import { armSpec } from '../src/js/ui/screens.js';

test('W5-S1-04: live non-solo Pause restart arms with mode-specific consequence while solo Time Trial stays immediate', () => {
  const gpSaved = armSpec('restart', { screen: 'pause', phase: 'race', mode: 'gp', hasCup: true, round: 1 });
  assert.ok(gpSaved, 'GP restart with saved leg must arm');
  assert.match(gpSaved.label, /Restart race\? Press again/);
  assert.match(gpSaved.note, /restarts race 2/i);
  assert.match(gpSaved.note, /Earlier cup legs stay saved/i);

  const gpLeg1 = armSpec('restart', { screen: 'pause', phase: 'race', mode: 'gp', hasCup: false, round: 0 });
  assert.ok(gpLeg1 && /restarts race 1/i.test(gpLeg1.note), 'GP race 1 must arm with race 1 consequence');

  const rowFinal = armSpec('restart', { screen: 'pause', phase: 'race', mode: 'row', rowLabel: 'Final', exhibition: false });
  assert.ok(rowFinal && /live Final/i.test(rowFinal.note), 'Row Final restart must name the Final');

  const rowBadge = armSpec('restart', { screen: 'pause', phase: 'race', mode: 'row', rowLabel: 'Battle of the Badge', exhibition: true });
  assert.ok(rowBadge && /exhibition heat/i.test(rowBadge.note), 'Row exhibition restart must arm');

  const quick = armSpec('restart', { screen: 'pause', phase: 'race', mode: 'quick' });
  assert.ok(quick && /live race/i.test(quick.note), 'Quick Race restart must arm');

  const daily = armSpec('restart', { screen: 'pause', phase: 'race', mode: 'quick', daily: true });
  assert.ok(daily && /Daily Race/i.test(daily.note), 'Daily Race restart must arm');

  const battle = armSpec('restart', { screen: 'pause', phase: 'race', mode: 'battle' });
  assert.ok(battle && /Water Fight/i.test(battle.note), 'Water Fight restart must arm');

  const trial = armSpec('restart', { screen: 'pause', phase: 'race', mode: 'timetrial' });
  assert.equal(trial, null, 'Solo Time Trial Pause restart must remain immediate');
});

test('W5-S1-04: deliberate quits arm with exact loss vs saved-cup continuity copy', () => {
  const gpSaved = armSpec('quit', { screen: 'pause', phase: 'race', mode: 'gp', hasCup: true, round: 1 });
  assert.ok(gpSaved && /Quit to title\? Press again/.test(gpSaved.label));
  assert.match(gpSaved.note, /Saved cup stays on Continue/i);

  const gpLeg1 = armSpec('quit', { screen: 'pause', phase: 'race', mode: 'gp', hasCup: false, round: 0 });
  assert.ok(gpLeg1 && /Race 1 is not saved yet/i.test(gpLeg1.note));

  const rowFinal = armSpec('quit', { screen: 'pause', phase: 'race', mode: 'row', rowLabel: 'Final', exhibition: false });
  assert.ok(rowFinal && /live Final/i.test(rowFinal.note) && /discards the bracket/i.test(rowFinal.note));

  const rowNextFinal = armSpec('quit', { screen: 'rowResult', rowNext: 'rowFinal' });
  assert.ok(rowNextFinal && /before the Final/i.test(rowNextFinal.note));

  const rowAwards = armSpec('quit', { screen: 'rowResult', rowNext: 'rowAwards' });
  assert.equal(rowAwards, null, 'Completed bracket rowResult exit stays immediate');

  const trialQuit = armSpec('quit', { screen: 'pause', phase: 'race', mode: 'timetrial' });
  assert.ok(trialQuit && /Time Trial run/i.test(trialQuit.note), 'Live Time Trial Pause quit still arms');

  const battleOut = armSpec('quit', { screen: 'pause', phase: 'race', mode: 'battle', out: true });
  assert.ok(battleOut && /placement points/i.test(battleOut.note));

  const battleLive = armSpec('quit', { screen: 'pause', phase: 'race', mode: 'battle', out: false });
  assert.ok(battleLive && /Water Fight/i.test(battleLive.note));
});

test('W5-S1-04: GP quitCup and Controls rebindReset arm while completed results replay and non-menu calls stay immediate', () => {
  const qcSaved = armSpec('quitCup', { screen: 'standings', hasCup: true });
  assert.ok(qcSaved && /Quit cup\? Press again/.test(qcSaved.label) && /Saved cup stays on Continue/i.test(qcSaved.note));

  const qcResults = armSpec('quitCup', { screen: 'results', hasCup: false });
  assert.ok(qcResults && /Leaves this cup/i.test(qcResults.note));

  const reset = armSpec('rebindReset', { screen: 'controls' });
  assert.ok(reset && /Reset keys\? Press again/.test(reset.label) && /default driving keys/i.test(reset.note) && /Saved progress stays/i.test(reset.note));

  assert.equal(armSpec('rebindReset', { screen: 'settings' }), null);
  assert.equal(armSpec('restart', { screen: 'results', phase: 'done', mode: 'quick' }), null, 'Completed Race again stays immediate');
  assert.equal(armSpec('quit', { screen: 'results', phase: 'done', mode: 'quick' }), null, 'Completed results Title stays immediate');
  assert.equal(armSpec('restart', { screen: null, phase: 'race', mode: 'gp' }), null, 'Closed-menu dispatch does not arm');
  assert.equal(armSpec('quit', { screen: null, phase: 'race', mode: 'gp' }), null, 'Closed-menu dispatch does not arm');
});
