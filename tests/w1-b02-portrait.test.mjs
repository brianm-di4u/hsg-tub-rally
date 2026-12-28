// The setup hooks position a race and its clock. Menu, touch and keyboard actions use Playwright.
import fs from 'node:fs';
import { Track } from '../src/js/sim/track.js';
import { rowCourse } from '../src/js/sim/rules-real.js';

const sizes = [[320,568],[360,640],[375,667],[390,844],[412,915],[430,932]];
const size = async (t,width,height) => {
  await t.page.setViewportSize({width,height});
  await t.waitFrames(3);
};
const tap = async (t,selector) => {
  await t.page.locator(selector).first().tap();
  await t.waitFrames(2);
};
const act = (t,name) => tap(t,'#screens [data-act="'+name+'"]');
const prefs = async (t,k,v) => t.game('act','menu','set',{k,v:String(v)});
const fresh = async t => {
  await t.waitIdle(8000);
  await t.page.evaluate(()=>localStorage.clear());
  await t.reload(); await t.waitIdle(8000);
};
async function menu(t,expected) {
  t.equal((await t.state()).screen,expected,expected+' is open');
  const issues=await t.page.evaluate(()=>{
    const bad=[], root=document.querySelector('#screens');
    for(const e of root.querySelectorAll('.panel,.sheet,.team-grid,.menu,.card-row,.rtable')) {
      if(e.clientWidth && e.scrollWidth>e.clientWidth+1)bad.push(e.className+' overflow '+(e.scrollWidth-e.clientWidth));
    }
    for(const e of root.querySelectorAll('button')) {
      if(!e.getClientRects().length) continue;
      e.scrollIntoView({block:'center',inline:'nearest'});
      const r=e.getBoundingClientRect(), label=e.innerText.slice(0,32);
      if(r.width<43.99 || r.height<43.99 || r.left<31.5 || r.right>innerWidth-31.5 || r.top<-.5 || r.bottom>innerHeight+.5)
        bad.push(label+' target '+JSON.stringify(r.toJSON()));
      if(e.matches('.tcard'))for(const part of e.children){
        const c=part.getBoundingClientRect();
        if(c.right>r.right+.5 || c.bottom>r.bottom+.5)bad.push(label+' label outside card');
      }
      // A clipped target or floating footer can leave its centre reachable while hiding a corner.
      for(const x of [r.left+r.width/2])for(const y of [r.top+3,r.bottom-3,r.top+r.height/2])
        if(!e.contains(document.elementFromPoint(x,y)))bad.push(label+' covered at '+y);
    }
    return bad;
  });
  t.equal(issues,[],expected+' scroll and target geometry');
  if (expected==='results' || expected==='records') {
    // Simulate the optional portal action only for a footer stress test.
    const ok=await t.page.evaluate(label=>{
      const row=document.querySelector('.panel>.menu.row');
      const extra=document.createElement('button');
      extra.className='mbtn';extra.textContent=label;row.append(extra);
      try {
        return [...row.querySelectorAll('button')].every(b=>{
          const r=b.getBoundingClientRect();
          return r.left>=31.5&&r.right<=innerWidth-31.5&&r.bottom<=innerHeight&&r.height>=44&&r.width>=44
            &&b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
        });
      } finally {extra.remove();}
    },expected==='results'?'Share Score':'High Scores');
    t.expect(ok,expected+' footer with one extra action');
  }
}
async function hud(t,stage,guard=32) {
  const issues=await t.page.evaluate(({stage,guard})=>{
    const targets='#touch-steer,#t-hop,#t-push,#t-brake,#t-item,#t-pause,.hud-tip button,.hud-skip';
    const tiles='.hud-tl,.hud-bl,.hud-map,.hud-item,.hud-tr,.hud-count,.hud-tip:not([hidden]),.hud-task.show,.hud-call.show,.hud-fact.show,.hud-start.show,.hud-lm.show,.hud-warn:not([hidden])';
    const bad=[], all=[], id=e=>e.id||e.className;
    for(const e of document.querySelectorAll(targets+','+tiles)) {
      const r=e.getBoundingClientRect();
      if(!r.width||!r.height||getComputedStyle(e).visibility==='hidden')continue;
      const key=id(e);
      if(r.left<-.5 || r.top<-.5 || r.right>innerWidth+.5 || r.bottom>innerHeight+.5)bad.push(key+' clipped');
      if(e.matches(targets)) {
        if(r.width<43.99 || r.height<43.99 || r.left<guard-.5 || r.right>innerWidth-guard+.5)
          bad.push(key+' size/guard '+JSON.stringify(r.toJSON()));
        for (const x of [r.left+6,r.right-6,r.x+r.width/2]) for (const y of [r.top+6,r.bottom-6,r.y+r.height/2])
          if(!e.contains(document.elementFromPoint(x,y)))bad.push(key+' covered at '+x+','+y);
      }
      if(innerWidth<innerHeight && e.matches('.hud-tip,.hud-task,.hud-count,.hud-call,.hud-skip,.hud-tl,.hud-tr,.hud-item,.hud-bl,.hud-fact,.hud-start,.hud-lm') && r.bottom>innerHeight*.28+1)
        bad.push(key+' in road corridor '+r.bottom);
      for(const [o,b] of all) if(!o.contains(e)&&!e.contains(o)&&r.x<b.right-.5&&r.right>b.x+.5&&r.y<b.bottom-.5&&r.bottom>b.y+.5)
        bad.push(id(o)+' overlaps '+key);
      all.push([e,r]);
    }
    if(all.filter(([e])=>e.matches('#touch-steer,#t-hop,#t-push,#t-brake,#t-item,#t-pause')).length!==(stage==='judge'?5:6))bad.push('missing control');
    const expected=stage==='tip'?'.hud-tip button':stage==='judge'?'.hud-task.show':'.hud-tr';
    if(!all.some(([e])=>e.matches(expected)))bad.push('missing '+expected);
    for(const e of document.querySelectorAll('.hud-item,.hud-pips,.hud-tip,.hud-tl')) {
      if(e.clientWidth && (e.scrollWidth>e.clientWidth+1 || e.scrollHeight>e.clientHeight+1))bad.push(e.className+' contents overflow '+[e.clientWidth,e.scrollWidth,e.clientHeight,e.scrollHeight,innerWidth]);
    }
    const pause=document.querySelector('#t-pause').getBoundingClientRect(),hop=document.querySelector('#t-hop').getBoundingClientRect();
    if(pause.bottom>hop.top||Math.abs(pause.left-hop.left)>1)bad.push('Pause must stay above Hop');
    return bad;
  },{stage,guard});
  t.equal(issues,[],stage+' target and HUD geometry');
}

export const tests=[
  {name:'portrait: menus scroll, controls work, footer stays reachable at 320 px',viewports:['mobile'],async run(t) {
    await fresh(t); await size(t,320,568); await t.game('backGuard',{android:true});
    await menu(t,'title');
    await act(t,'settings'); await menu(t,'settings');
    const mir='[data-k=lefty][data-v=true]';
    await tap(t,mir);
    t.expect((await t.state()).settings.lefty,'mirrored touch selected');
    t.expect(await t.page.locator(mir).evaluate(e=>e.getAttribute('aria-pressed')==='true'&&e.getBoundingClientRect().top>0),'selected choice remains in view');
    await act(t,'controls'); await t.page.waitForSelector('.controls'); await menu(t,'controls');
    await act(t,'settings'); await act(t,'back');
    await act(t,'records'); await menu(t,'records'); await act(t,'back');
    await act(t,'daily'); await menu(t,'daily'); await act(t,'back');
    await act(t,'quick'); await menu(t,'teams'); await t.shot('teams');
    await tap(t,'.tcard[data-act=team]'); await act(t,'teamOk'); await menu(t,'classes');
    await tap(t,'[data-id=soak]'); await menu(t,'courses');
    await act(t,'raceSetup'); await menu(t,'courses');
    for(const [k,v] of [['raceItems',false],['raceLaps',5],['raceRivals',3]]) {
      await tap(t,'[data-k='+k+'][data-v="'+v+'"]'); t.equal((await t.state()).settings[k],v,k+' set');
    }
    await act(t,'course'); await t.page.waitForSelector('#t-pause'); await tap(t,'#t-pause'); await menu(t,'pause');
    await act(t,'quit'); await menu(t,'pause'); await act(t,'quit'); await menu(t,'title');
    await t.game('newGame',{paused:true,autoplay:true,laps:1,seed:3});
    await t.game('act','skipCountdown');
    await t.stepUntil(s=>s.race.phase==='done',{max:60*300,chunk:600,label:'finish'});
    await t.page.waitForSelector('.panel.results'); await menu(t,'results'); await t.shot('results'); await act(t,'quit');
    await t.game('backGuard',{android:false});
  }},
  {name:'portrait: Android and standard edges, mirrored HUD, rotation, tip skip and item use',viewports:['mobile'],async run(t){
    await fresh(t);
    for(const [i,[w,h]] of sizes.entries()) for(const lefty of [false,true]) {
      const android=lefty||!(i%2), guard=android?32:0;
      await t.game('backGuard',{android});
      await size(t,w,h); await t.page.evaluate(() => {
        document.body.style.setProperty('--safe-top','34px');
        document.body.style.setProperty('--safe-bottom','34px');
      }); await prefs(t,'lefty',lefty); await prefs(t,'hudScale',[1,1.15,.85][i%3]); await prefs(t,'seenIntro',false);
      await t.game('newGame',{mode:'quick',paused:true,seed:7});
      await t.game('step',20); await t.waitFrames(3); await hud(t,'tip',guard); if(!i) await t.shot('tip-'+lefty);
      await tap(t,'.hud-tip button'); t.expect(!(await t.state()).tips.on,'tap dismisses tips');
      await t.game('act','skipCountdown'); await t.game('step',66);
      await t.game('setState',{kart:{held:'jet3',tickets:10}}); await t.waitFrames(3);
      await hud(t,'racing',guard);
      if(!i||i===3)await t.shot('drive-'+i+'-'+lefty);
      const raceHash=await t.game('act','hash');
      await t.page.dispatchEvent('#t-brake','pointerdown',{pointerId:9,pointerType:'touch',bubbles:true});
      t.expect(await t.page.locator('#t-brake.on').count()===1,'brake held before rotation');
      await size(t,h,w); await size(t,w,h);
      t.equal(await t.game('act','hash'),raceHash,'rotation preserves the race');
      t.expect(await t.page.locator('#t-brake.on').count()===1,'valid held control survives rotation');
      await t.page.dispatchEvent('#t-brake','pointercancel',{pointerId:9,pointerType:'touch',bubbles:true});
      t.expect(!(await t.page.locator('.tb.on').count()),'real pointercancel releases held control');
      await hud(t,'rotated',guard);
      await t.game('setState',{kart:{held:'duck'}});
      await tap(t,'#t-item');const state=await t.game('step',1);
      t.expect(!state.race.karts[state.race.player].held,'Item consumed');
      await t.game('scene','title');
    }
    await t.game('backGuard',{android:false});
  }},
  {name:'portrait: six real Push taps clear Jumping Jacks with Auto-push',viewports:['mobile'],async run(t) {
    await fresh(t);await size(t,320,568); await t.game('backGuard',{android:true});
    const track=new Track(JSON.parse(fs.readFileSync(new URL('../data/tracks/bathhouse-row.json',import.meta.url),'utf8')));
    for(const lefty of [false,true]) {
      await prefs(t,'lefty',lefty);await prefs(t,'autoPush',true);
      await t.game('newGame',{mode:'row',paused:true,team:'engine-six',heatTeams:['engine-six','lather-linen'],label:'Semifinal'});
      await t.game('act','skipCountdown');
      await t.page.evaluate(()=>{const r=TR_APP.App.race; r.karts[r.player].stopDone={0:true,1:true};});
      await t.game('act','teleport',rowCourse(track).stops[2],0);
      await t.game('step',12); await t.waitFrames(4);
      t.expect(/JUMPING JACKS/.test(await t.page.locator('.hud-task .t-name').textContent()),'judge requests Jumping Jacks');
      await hud(t,'judge'); await t.shot('judge-'+lefty);
      for(let i=1;i<=6;i++){
        await tap(t,'#t-push');const st=await t.game('step',1),me=st.race.karts[st.race.player];
        t.equal(me.state,i===6?'run':'judge','tap '+i);
      }
      await t.game('scene','title');
    }
    await t.game('backGuard',{android:false});
  }},
  {name:'portrait: keyboard pages through Records and retains Done on a narrow viewport',viewports:['desktop'],async run(t){
    await fresh(t);await size(t,320,568);await t.game('act','menu','records');await t.waitFrames(3);
    await t.page.keyboard.press('PageDown');await t.waitFrames(4);
    t.expect(await t.page.locator('.records .sheet').evaluate(e=>e.scrollTop>0),'Records page scrolls');
    await t.page.keyboard.press('Escape');await t.waitFrames(3);
    t.equal((await t.state()).screen,'title','keyboard Back');
    await t.game('scene','settings');await t.waitFrames(2);
    await t.page.keyboard.press('ArrowUp');await t.waitFrames(3);
    t.expect(await t.page.evaluate(()=>document.activeElement.matches('[data-act=back]')&&document.activeElement.getBoundingClientRect().bottom<=innerHeight),'Done visible');
    await t.page.keyboard.press('Enter');await t.waitFrames(2);
    t.equal((await t.state()).screen,'title','keyboard Done');
  }},
  {name:'Two contacts, moving knob, independent course mirror and live rotation',viewports:['mobile'],async run(t){
    await fresh(t); await t.game('backGuard',{android:true});
    await prefs(t,'seenIntro',true);
    await t.game('newGame',{mode:'quick',paused:true,seed:42});
    await t.game('act','skipCountdown'); await t.game('step',70);
    const client = await t.page.context().newCDPSession(t.page);
    const send = (type, touchPoints) => client.send('Input.dispatchTouchEvent',{type,touchPoints});
    const point = async (sel,id) => {
      const b = await t.page.locator(sel).boundingBox();
      return {x:b.x+b.width/2,y:b.y+b.height/2,id};
    };
    const inspect = () => t.page.evaluate(() => {
      const a=TR_APP.App,r=a.race,k=r.karts[r.player];
      return {tick:r.tick,gal:k.water.gal,steer:k.lastInput?.steer,brake:k.lastInput?.brake,held:k.held,
        knob:document.querySelector('#touch-steer').style.getPropertyValue('--steer'),buttons:document.querySelectorAll('.tb.on').length};
    });
    for(const lefty of [false,true])for(const mirror of [false,true]) {
      await t.page.evaluate(([hand,m])=>{document.body.classList.toggle('lefty',hand); const a=TR_APP.App; a.mirror=m; a.hud.setMirror(m);},[lefty,mirror]);
      for(const [w,h] of sizes) {
        await size(t,w,h); await hud(t,'racing');
        const off=await t.page.evaluate(()=>{
          const p=document.querySelector('#touch-steer'),b=p.getBoundingClientRect(),k=p.firstChild;
          const out=[];
          for(const x of [-1,1]){
            p.style.setProperty('--steer',x);const r=k.getBoundingClientRect();
            if(r.left<b.left-.1||r.right>b.right+.1||r.top<b.top||r.bottom>b.bottom)out.push([x,r.toJSON(),b.toJSON()]);
          }
          p.style.setProperty('--steer',0);
          return out;
        });
        t.equal(off,[],w+' knob envelope');
      }
      for(const [i,[w,h]] of [[844,390],[740,360],[863,256]].entries()){
        await size(t,320,568);await t.game('setState',{kart:{held:'jet3'}});
        const p=await point('#touch-steer',1),q=await point(['#t-brake','#t-item','#t-hop'][i],2);
        await send('touchStart',[p,q]); await send('touchMove',[{...p,x:p.x+(lefty?-57:57)},q]);await t.waitFrames(2);
        await t.game('step',1);
        const before=await inspect();
        t.expect(Math.abs(before.steer)>.95 && before.buttons===1,'both contacts work '+JSON.stringify(before));
        if(!i)t.expect(before.brake,'brake independent of steer');
        if(i===1)t.equal(await t.page.evaluate(()=>{const r=TR_APP.App.race;return r.karts[r.player].heldN;}),2,'one use');
        if(i===2)await t.game('resume');
        await size(t,w,h);const kept=await inspect();await send('touchCancel',[]);await t.waitFrames(1);const after=await inspect();
        if(i===2)await t.game('pause');
        t.log('rotation',JSON.stringify({w,h,lefty,mirror,before,kept,after}));
        t.equal([kept.knob,kept.buttons],[before.knob,1],'valid contacts survive resize without turn jump');
        t.equal([after.knob,after.buttons],['0',0],'real cancel releases all contacts');
        if(i!==2)t.equal([kept.tick,kept.gal],[before.tick,before.gal],'same race');
        else t.expect(kept.tick>=before.tick,'live race survived');
        await hud(t,'rotated');if(!mirror)await t.shot('rotate-'+w+'-'+lefty);
      }
    }
    await client.detach();
  }},
  {name:'Toss uses a fresh Item action only while available',async run(t){
    await fresh(t);
    const mobile=t.viewport==='mobile';
    if(mobile)await size(t,320,568);
    for(const mode of ['timetrial','quick','row','toss']) {
      await t.game('newGame',{team:'engine-six',mode:mode==='toss'?'row':mode,heatTeams:['engine-six','lather-linen'],seed:42,noItems:true,stops:mode==='toss',paused:true});
      await t.game('act','skipCountdown');await t.waitFrames(2);
      const hidden=()=>t.page.evaluate(()=>document.querySelector('#t-item').disabled);
      t.expect(await hidden(),mode+' unavailable');
      if(mode!=='toss')continue;
      await t.page.evaluate(()=>{const r=TR_APP.App.race; r.karts[r.player].stopDone={0:true}; __game.act('teleport',r.row.stops[1].s,0);});
      await t.game('step',1);await t.waitFrames(2);
      t.expect(!(await hidden()),'Toss action available');
      t.equal(await t.page.locator('.hud-task.show').count(),1,'one task');
      t.equal(await t.page.locator('.hud-center').isVisible(),false,'no steam over task');
      await t.shot('toss');
      if(mobile)await tap(t,'#t-item');else await t.page.keyboard.press('x');
      await t.game('step',1);await t.waitFrames(2);
      t.expect(await hidden(),'fresh action resolves stop');
    }
  }},
];
