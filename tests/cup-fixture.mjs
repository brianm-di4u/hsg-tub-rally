import { TEAMS } from '../src/js/data/teams.js';
import { CUP_BY_ID } from '../src/js/data/cups.js';
import { POINTS } from '../src/js/sim/race.js';

// Legacy checkpoint produced by repeating one valid eight-place finish.
export function cupFixture(round = 3, place = 1, classId = 'soak', cup = 'bathhouse') {
  const team = 'engine-six', rivals = TEAMS.filter(t => t.id !== team).slice(0, 7).map(t => t.id);
  const order = [...rivals];
  order.splice(place - 1, 0, team);
  const table = Object.fromEntries(order.map((id, i) => [id, {
    team: id, human: id === team, points: POINTS[i] * (round + 1), clean: 0, bribes: 0,
  }]));
  return { v: 1, cup, name: CUP_BY_ID[cup].name, tracks: [...CUP_BY_ID[cup].tracks], round, table, rivals, team, classId, seed: 5 };
}
