const setup={mode:'battle',track:'hill-wheatley',team:'engine-six',classId:'soak',seed:7,paused:true};
async function start(t,reduced) {
  await t.page.emulateMedia({reducedMotion:reduced?'reduce':'no-preference'});
  await t.page.waitForFunction(v=>TR_APP.App.reducedMotion===v,reduced);
  await t.game('act','menu','set',{k:'sound',v:'false'});
  await t.game('newGame',setup);
  const field=await t.page.evaluate(()=>{
    const a=TR_APP.App,r=a.race;
    r.drivers.fill(null);
    r.phase='race';r.time=9;
    __game.act('input',{push:0,steer:0});
    __game.step(1);
    return [a.reducedMotion,a.save.settings.sound,r.items.bubbles.length,r.items.tickets.length,r.items.judges.length];
  });
  t.log('start',JSON.stringify(field));
  t.expect(field[0]===reduced&&!field[1]&&field[2]>0&&field[3]===0&&field[4]===0,'motion, mute, bubbles only');
}
const exit = (t,id)=>t.page.evaluate(id=>{
  const r=TR_APP.App.race,k=r.karts[id];
  Object.assign(k,{sprayT:1,hoseT:1,shield:2,boostT:1});
  k.water.gal=.2;
  __game.step();
  return [id,k.out,k.place,r.karts.map(k=>[k.id,k.place,+k.water.gal.toFixed(2)]),r.phase];
},id);
async function watch(t,name,place) {
  await t.waitFrames(3);
  const v=await t.page.evaluate(()=>{
    const a=TR_APP.App,r=a.race,k=r.karts[r.player],q=s=>document.querySelector(s);
    return {watch:a.camPose?.k?.id,me:k.id,out:k.out,place:k.place,results:r.results,
      line:q('.hud-call').innerText,water:q('.hud-water').getAttribute('aria-label'),
      visible:['#touch','.hud-pips','.hud-item','.hud-item .tickets'].filter(s=>q(s)?.getClientRects().length),
      ceremony:TR_FINALE.state().ceremony};
  });
  t.log(name,JSON.stringify(v));
  t.expect(v.out&&v.place===place&&v.water==='OUT'&&v.watch!==v.me&&/Watching.*Pause/.test(v.line),'watching live opponent');
  t.expect(!v.results&&!v.visible.length&&!v.ceremony,'no early result, driving controls, pips or ticket');
  await t.shot(name);
}
async function result(t,name,place,cause) {
  await t.page.waitForFunction(()=>__game.getState().screen==='results');
  await t.waitFrames(3);
  const v=await t.page.evaluate(()=>{
    const a=TR_APP.App,r=a.race,f=TR_FINALE.state();
    return {ranks:r.results.map(x=>[x.kart,x.place,x.points,x.out]),live:r.karts.map(k=>k.place),
      summary:document.querySelector('.results .sub').innerText,header:document.querySelector('.results thead').innerText,
      outRows:[...document.querySelectorAll('.results tbody tr')].filter(n=>n.innerText.includes('OUT')).length,
      banner:document.querySelector('.results canvas').dataset.pixel,ceremony:f.ceremony,podium:f.podium,
      clean:!!document.querySelector('.clean,.clean-note,.clean-legend'),dead:f.dead};
  });
  t.log(name,JSON.stringify(v));
  t.expect(v.ranks.every(([id,p,points],i)=>p===i+1&&p===v.live[id]&&points===9-p),'same 8 placements');
  t.expect(v.summary.includes('#'+place+' · '+(9-place)+' placement')&&v.summary.includes(cause),'actual win condition and placement points');
  t.expect(!v.clean&&!/Pts/.test(v.header)&&v.outRows===v.ranks.filter(x=>x[3]).length,'Water Fight rows');
  t.expect(!v.dead&&!v.podium,'no drained tubs on podium');
  if(place>1)t.expect(!v.ceremony&&v.banner==='RESULTS'&&v.summary.includes('OUT'),'no eliminated celebration');
  await t.shot(name);
}
export const tests=[{
  name:'B04 Water Fight early exit, spectator, timeout and sole survivor',
  async run(t){
    await t.waitIdle(12000);
    const mobile=t.viewport==='mobile';
    if(mobile)await t.page.setViewportSize({width:320,height:568});
    await start(t,false);
    await t.waitFrames(3);await t.shot('active');
    const trace=[];
    trace.push(await exit(t,7));trace.push(await exit(t,0));
    t.log('early',JSON.stringify(trace));
    await watch(t,'first-out',8);
    if(mobile)await t.page.locator('#t-pause').tap();else await t.page.keyboard.press('Escape');
    const dialog=t.page.locator('.panel.pause');
    await dialog.waitFor();
    t.expect(/Keep watching/.test(await dialog.innerText())&&!/10 gallons/.test(await dialog.innerText()),'leave or watch');
    await t.shot('watch-menu');
    if(mobile)await dialog.locator('[data-act=quit]').tap();else await dialog.locator('[data-act=quit]').press('Enter');
    await t.waitFrames(2);
    t.equal(await dialog.locator('[data-act=quit]').getAttribute('data-armed'),'1','live Water Fight quit arms on first press');
    if(mobile)await dialog.locator('[data-act=quit]').tap();else await dialog.locator('[data-act=quit]').press('Enter');
    await t.page.waitForFunction(()=>__game.getState().screen==='title');
    t.expect(!(await t.state()).race?.results,'no settlement after leaving');
    for(const [place,ending,reduced] of [[8,'time',false],[3,'time',true],[3,'sole',false],[2,'sole',true],[1,'sole',true]]){
      await start(t,reduced);
      const ids=Array.from({length:7},(_,i)=>i);
      ids.splice(8-place,0,7);
      const cut=ending==='time'?6:7, ticks=[];
      for(let i=0;i<cut;i++){
        ticks.push(await exit(t,ids[i]));
        if(ids[i]===7&&i<cut-1)await watch(t,'out-'+place+'-'+ending,place);
      }
      t.log('order',JSON.stringify(ticks));
      if(ending==='time') await t.page.evaluate(()=>{
        const r=TR_APP.App.race;
        r.time=150-1/60;
        for(const k of r.karts)if(!k.out)k.water.gal=17;
        __game.step();
      });
      await result(t,'end-'+place+'-'+ending,place,ending==='time'?'Water tied':'Last tub standing');
    }
  }
}];
