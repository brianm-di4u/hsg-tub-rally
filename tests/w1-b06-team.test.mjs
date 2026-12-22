import { dailyPlan,addDays } from '../src/js/daily.js';
import { TEAM_BY_ID } from '../src/js/data/teams.js';
import { TRACKS } from '../src/js/data/tracks.js';

const key='hsg-tub-rally-v1';
const profile=(lastTeam,teams=[])=>({v:1,lastTeam,unlocked:{teams},stats:{races:11,wins:4}});
const seed=async(t,raw)=>{
  await t.page.evaluate(([k,v])=>{localStorage.clear();localStorage.setItem(k,JSON.stringify(v));},[key,raw]);
  await t.reload();await t.waitIdle(12000);
};
async function pick(t,act){
  const b=t.page.locator('[data-act="'+act+'"]').first();
  if(t.viewport==='mobile')await b.tap();else await b.press('Enter');
}
const selected=t=>t.page.evaluate(()=>{
  const a=TR_APP.App;
  return [a.flow.team,a.preview?.team,document.querySelector('.tcard.sel[data-act=team]')?.dataset.id];
});
async function checkGrid(t,expected,teams){
  await t.page.waitForFunction(()=>window.__game.getState().scene==='race' && window.__game.isIdle());
  const proof=await t.page.evaluate(()=>{
    const {race:r,save:s,raceOpts:o}=TR_APP.App;
    return [o.team,r.karts[r.player].team,s.unlocked.teams,s.stats.wins];
  });
  t.log('grid',JSON.stringify(proof));
  t.equal(proof,[expected,expected,teams,4],'assigned entrant and progress');
}
export const tests=[...[
  ['quick','retired-team'],['row',null],['battle','gator-gang'],
  ['timetrial','constructor'],['gp','gator-gang',['gator-gang']]
].map(([mode,id,teams=[]])=>({
  name:'B06 saved crew in '+mode,
  async run(t){
    await seed(t,profile(id,teams));
    await pick(t,mode);await t.waitFrames(3);
    const expected=teams[0]||'engine-six';
    const shown=await selected(t);
    t.log('preview',JSON.stringify(shown));
    t.equal(shown,[expected,expected,expected],'same valid default on card, preview and flow');
    if(shown.some(x=>x!==expected))return;
    if(mode==='quick')await t.shot('recovered');
    await pick(t,'teamOk');
    if(['quick','gp','row','battle'].includes(mode)) await pick(t,'cls');
    if(mode!=='battle')await pick(t,mode==='row'?'rowStart':mode==='gp'?'cup':'course');
    await checkGrid(t,expected,teams);
  }
})),{
  name:'B06 fresh profile replaces a locked choice before a bracket',
  async run(t){
    await seed(t,profile('gator-gang',['gator-gang']));
    await pick(t,'row');
    await t.page.evaluate(([k,v])=>localStorage.setItem(k,JSON.stringify(v)),[key,profile('engine-six')]);
    await pick(t,'teamOk');
    await t.page.waitForFunction(()=>TR_APP.App.preview?.team==='engine-six' || !!TR_APP.App.row);
    t.equal(await selected(t),Array(3).fill('engine-six'),'reconfirm replacement before forming heats');
    t.expect(!await t.page.evaluate(()=>!!TR_APP.App.row),'no stale bracket');
  }
},{
  name:'B06 fixed Daily uses a locked crew without granting it',
  async run(t){
    await seed(t,profile('gator-gang'));
    const tracks=TRACKS.filter(c=>!c.arena).map(c=>c.id);
    const plan=Array.from({length:31},(_,i)=>dailyPlan(addDays('2026-12-01',i),tracks)).find(p=>!TEAM_BY_ID[p.team].unlocked);
    await t.page.clock.setFixedTime(new Date(await t.page.evaluate(d=>new Date(d+'T12:00:00').getTime(),plan.date)));
    await pick(t,'daily');await pick(t,'dailyGo');
    await checkGrid(t,plan.team,[]);
    t.equal(await t.page.evaluate(()=>TR_APP.App.save.lastTeam),'engine-six','preference independent');
  }
}];
