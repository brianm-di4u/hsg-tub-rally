// Divisions, speed classes and the twelve fictional teams. Divisions follow the real event's rules
// (Traditional = cast iron, Modified = fiberglass/plastic, Stock = tub provided; 2026 official rules, see
// research/town-content.md). Every team, captain and emblem is fictional, inspired by archetypes of real entries.

// one US gallon of water
export const GAL_KG = 3.785;

// Base handling per division. Mass in kg (tub + captain); capacity in gallons. Multipliers are relative to Stock.
export const REF_MASS = 85 + 80 + 38 * GAL_KG;
export const DIVISIONS = {
  traditional: { id: 'traditional', name: 'Traditional', tub: 'Cast-iron tub', tubKg: 150, capGal: 42,
    push: 0.99, top: 1.0, turn: 0.9, grip: 1.03, slosh: 0.86, rim: 1.08, blurb: 'Heavy build. High top speed, resists shoves when loaded, slow launch.' },
  modified: { id: 'modified', name: 'Modified', tub: 'Fiberglass tub', tubKg: 40, capGal: 34,
    push: 0.99, top: 0.974, turn: 1.12, grip: 0.98, slosh: 1.22, rim: 0.9, blurb: 'Light fiberglass. Jumps off the line and turns sharp, but sloshes.' },
  stock: { id: 'stock', name: 'Stock', tub: 'Provided tub', tubKg: 85, capGal: 38,
    push: 0.96, top: 0.99, turn: 1, grip: 1, slosh: 1, rim: 1, blurb: 'The tub the organizers hand you. Balanced in every way.' },
};
// Effective full-load (or given-gallon) push and turn mass factors shared by kart physics and Team Select cards.
export function loadedFactors(st, gal = st.capGal) {
  const mass = st.tubKg + gal * GAL_KG;
  return { mass, push: Math.pow(REF_MASS / mass, 0.55), turn: Math.pow(REF_MASS / mass, 0.22) };
}

// Speed classes (game difficulty; named for bath temperatures). vTop in m/s for a Stock tub.
// The classes differ in how the rivals race, not only in how fast the player's tub can go (S3-01):
//   ai      the rivals' pace against the baked line speed (was 0.92 / 0.97 / 1.0; Soak is unchanged)
//   spill   how readily the water slops over the rim (1 = Soak); wall: how much a wall hit costs (1 = Soak)
//   hunt    how much the rivals aim their items at the player: wider range and a surer throw (0 = as today)
//   unlock  what opens the class; Splash and Soak are open from the start, Boil is new
export const CLASSES = {
  splash: { id: 'splash', name: 'Splash', vTop: 17.5, ai: 0.88, rubber: 0.06, noise: 0.9, aggro: 0.35, hunt: 0, spill: 0.9, wall: 0.7, how: 'Forgiving: walls and spills cost less.' },
  soak: { id: 'soak', name: 'Soak', vTop: 19.5, ai: 0.97, rubber: 0.04, noise: 0.55, aggro: 0.6, hunt: 0, spill: 1, wall: 1, how: 'Fair rivals and a fair tub: the one to start with.' },
  scald: { id: 'scald', name: 'Scald', vTop: 21.5, ai: 1.04, rubber: 0.02, noise: 0.3, aggro: 0.85, hunt: 0.5, spill: 1, wall: 1, how: 'Quicker rivals that aim some items at you.', unlock: 'Win a cup on Soak' },
  boil: { id: 'boil', name: 'Boil', vTop: 23, ai: 1.08, rubber: 0, noise: 0.2, aggro: 1, hunt: 1, spill: 1.15, wall: 1.1, how: 'The fastest rivals, who never ease off and save their items for a sure hit.', unlock: 'Win a cup on Scald' },
};

// `say` is the captain's line, heard when a rival's item hits you and on the results (S4-04).
// Captain names are invented. `perk` nudges one stat a little (never more than 4%). The four teams that are won, not given
// (S3-09), also carry a signature in `perk` that changes how they race, named in `sig`:
//   wall       how much speed a wall hit costs (1 = a normal tub)
//   startBoost how long the timed start boost lasts (1 = a normal start)
//   charge     how fast a power slide charges to Warm and Hot (1 = normal)
//   bump       how much water a bump from another tub spills (1 = normal)
// Colours: tub, trim, crew shirt, crew hat, captain outfit, skin tone, flag.
export const TEAMS = [
  { id: 'engine-six', name: 'Engine Six Soakers', div: 'traditional', archetype: 'Firefighters', captain: 'Capt. Rosa Hydrant', say: 'Hose them down, team!',
    colors: { tub: '#C8322A', trim: '#F2C230', shirt: '#2A2D34', hat: '#C8322A', cap: '#F2C230', skin: '#C68C5D', flag: '#F2C230' },
    emblem: 'hydrant', hat: 'helmet', perk: { slosh: 0.96 }, unlocked: true },
  { id: 'lather-linen', name: 'Lather & Linen', div: 'traditional', archetype: 'Spa attendants', captain: 'Madame Vapeur', say: 'Do try to relax, darling.',
    colors: { tub: '#F4EFE4', trim: '#C9A24A', shirt: '#F4EFE4', hat: '#F4EFE4', cap: '#8FC9D6', skin: '#E2B48C', flag: '#8FC9D6' },
    emblem: 'towel', hat: 'turban', perk: { rim: 1.03 }, unlocked: true },
  { id: 'velvet-mob', name: 'The Velvet Mob', div: 'traditional', archetype: '1930s costume team', captain: '"Lucky" Lou Lavender', say: 'Nothing personal, pal.',
    colors: { tub: '#4B2E5E', trim: '#D9C27A', shirt: '#2B2B33', hat: '#3A3A44', cap: '#6E4A86', skin: '#D9A77E', flag: '#D9C27A' },
    emblem: 'card', hat: 'fedora', perk: { top: 1.02 }, unlocked: true },
  { id: 'gator-gang', name: 'Gator Gang', div: 'traditional', archetype: 'Alligator costumes', captain: 'Big Al Bayou', say: 'Snap snap!',
    colors: { tub: '#3E7B3A', trim: '#E5D27A', shirt: '#4E8E45', hat: '#3E7B3A', cap: '#5FA052', skin: '#8D5A3B', flag: '#E5D27A' },
    emblem: 'gator', hat: 'snout', perk: { grip: 1.03, wall: 0.6 }, sig: 'Thick hide: wall hits cost 40% less speed.', unlocked: false },
  { id: 'bubble-patrol', name: 'Bubble Patrol', div: 'modified', archetype: 'Police officers', captain: 'Sgt. Penny Suds', say: 'Pull over, citizen!',
    colors: { tub: '#2B4D9B', trim: '#E8ECF2', shirt: '#2B4D9B', hat: '#1D2C55', cap: '#E8ECF2', skin: '#7A4E36', flag: '#E8ECF2' },
    emblem: 'star', hat: 'peaked', perk: { push: 1.03 }, unlocked: true },
  { id: 'trail-shredders', name: 'Trail Shredders', div: 'modified', archetype: 'Mountain bikers', captain: 'Dusty Switchback', say: 'Send it!',
    colors: { tub: '#F07F22', trim: '#2C3A2E', shirt: '#F07F22', hat: '#F07F22', cap: '#2C3A2E', skin: '#E0AA80', flag: '#7DBB3C' },
    emblem: 'wheel', hat: 'bike-helmet', perk: { grip: 1.03 }, unlocked: true },
  { id: 'out-of-towners', name: 'The Out-of-Towners', div: 'modified', archetype: 'Tie-dye visitors from Texas', captain: 'Starla Lonestar', say: "Y'all come back now!",
    colors: { tub: '#2FB3A6', trim: '#9B4DCA', shirt: '#E84E8A', hat: '#47C7B6', cap: '#F5D547', skin: '#B57C55', flag: '#F5D547' },
    emblem: 'antenna', hat: 'antenna', perk: { turn: 1.03 }, unlocked: true },
  { id: 'silks-stirrups', name: 'Silks & Stirrups', div: 'modified', archetype: 'Jockey silks', captain: 'Jo "Photo Finish" Furlong', say: 'And down the stretch!',
    colors: { tub: '#E8E8E8', trim: '#D6226E', shirt: '#D6226E', hat: '#2FA84F', cap: '#2FA84F', skin: '#E9BE98', flag: '#2FA84F' },
    emblem: 'horseshoe', hat: 'jockey', perk: { top: 1.02, startBoost: 1.5 }, sig: 'Out of the gate: the start boost lasts 50% longer.', unlocked: false },
  { id: 'steam-rangers', name: 'Steam Rangers', div: 'stock', archetype: 'Flat-hat rangers', captain: 'Ranger Hazel Fern', say: 'Stay on the trail, friend.',
    colors: { tub: '#6B7F4A', trim: '#C7A86A', shirt: '#8C979C', hat: '#C9A66B', cap: '#4E6136', skin: '#A86F4C', flag: '#C7A86A' },
    emblem: 'pine', hat: 'flat-brim', perk: { slosh: 0.96 }, unlocked: true },
  { id: 'suds-posse', name: 'Suds Posse', div: 'stock', archetype: "Sheriff's posse", captain: 'Deputy Dale Lather', say: 'Yeehaw, partner!',
    colors: { tub: '#8A5A2E', trim: '#E8C547', shirt: '#E6DCC8', hat: '#5A3B22', cap: '#E8C547', skin: '#D6A27A', flag: '#E8C547' },
    emblem: 'badge', hat: 'cowboy', perk: { push: 1.03 }, unlocked: true },
  { id: 'flamingo-flock', name: 'Flamingo Flock', div: 'stock', archetype: 'Flamingos', captain: 'Flo Mingo', say: 'Pink and proud!',
    colors: { tub: '#F28DB2', trim: '#FFFFFF', shirt: '#F7B6CE', hat: '#F28DB2', cap: '#F7B6CE', skin: '#C9875F', flag: '#FFFFFF' },
    emblem: 'flamingo', hat: 'beak', perk: { turn: 1.03, charge: 1.2 }, sig: 'Quick charge: power slides charge to Warm and Hot 20% faster.', unlocked: false },
  { id: 'tub-ninjas', name: 'Tub Ninjas', div: 'stock', archetype: 'Ninjas', captain: 'Shadow Scrub', say: 'You never saw us.',
    colors: { tub: '#23232B', trim: '#D33A3A', shirt: '#2E2E38', hat: '#D33A3A', cap: '#2E2E38', skin: '#E0B48E', flag: '#D33A3A' },
    emblem: 'moon', hat: 'headband', perk: { rim: 1.03, bump: 0 }, sig: 'Silent bumps: bumping another tub spills no water.', unlocked: false },
];

export const TEAM_BY_ID = Object.fromEntries(TEAMS.map((t) => [t.id, t]));

// The four attendant roles from the real rules (rule 5), in pushing order around the tub.
export const ATTENDANTS = [
  { id: 'towel', name: 'Bath Towel Attendant', item: 'Bath towel' },
  { id: 'mat', name: 'Bath Mat Attendant', item: 'Bath mat' },
  { id: 'soap', name: 'Soap Attendant', item: 'Bar of soap' },
  { id: 'loofah', name: 'Loofah Mitt Attendant', item: 'Loofah mitt' },
];

// Combined stats for a team in a class. `mods` lets tests and the balance tool tweak values.
export function kartStats(teamId, classId, mods = {}) {
  const t = TEAM_BY_ID[teamId] || TEAMS[0], d = DIVISIONS[t.div], c = CLASSES[classId] || CLASSES.soak;
  const p = (k) => (d[k] ?? 1) * (t.perk[k] ?? 1) * (mods[k] ?? 1);
  return {
    team: t.id, div: d.id, tubKg: d.tubKg + 80, capGal: d.capGal,
    vTop: c.vTop * p('top'), push: p('push'), turn: p('turn'), grip: p('grip'), slosh: p('slosh'), rim: p('rim'), spill: c.spill ?? 1, wall: (c.wall ?? 1) * (t.perk.wall ?? 1),
    startBoost: t.perk.startBoost ?? 1, charge: t.perk.charge ?? 1, bump: t.perk.bump ?? 1,
  };
}

// Full-tub Team Select bars derived from kartStats + loadedFactors (class-invariant, unclipped 14..95).
export function teamCardBars(teamId, classId = 'soak') {
  const cid = CLASSES[classId] ? classId : 'soak', cls = CLASSES[cid], st = kartStats(teamId, cid), lf = loadedFactors(st);
  const pct = (v) => Math.round(Math.max(0.08, Math.min(1, v)) * 100);
  const relTop = st.vTop / cls.vTop, loadedPush = st.push * lf.push, loadedTurn = st.turn * lf.turn;
  return {
    classId: cid, relTop, loadedPush, loadedTurn,
    top: pct((relTop - 0.955) / 0.085), push: pct((loadedPush - 0.82) / 0.38),
    handling: pct((loadedTurn - 0.75) / 0.52), water: pct((st.capGal / 44) * (1.02 - (st.slosh - 0.8))),
  };
}
