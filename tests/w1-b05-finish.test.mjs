// Inspect first layout, the settled frame and every row after scrolling.
// Fixtures exercise only presentation and local play. They cannot earn a public score.
const sizes = [[320,568],[863,256],[360,640],[375,667],[390,844],[412,915],[430,932],[587,275],[740,360],[844,390]];
async function observe(t, label, expected, act, rows, capture=false) {
  const shot=await t.page.evaluate(()=>{
    const e=document.activeElement, panel=document.querySelector('.panel.results');
    const rect=e=>{const b=e.getBoundingClientRect();return [b.left,b.top,b.right,b.bottom].map(Math.round)};
    const summary=panel.querySelector('.finish'), sheet=panel.querySelector('.sheet');
    const problems=[];
    const visible=(el,pad=0)=>{
      if (!el) return false;
      const b=el.getBoundingClientRect();
      if (b.width<1 || b.height<1 || b.left<pad || b.top<pad || b.right>innerWidth-pad || b.bottom>innerHeight-pad) return false;
      for(let n=el.parentElement;n;n=n.parentElement){
        if(getComputedStyle(n).overflow==='visible')continue;
        const a=n.getBoundingClientRect();
        if(b.left<a.left+pad-.5||b.top<a.top+pad-.5||b.right>a.right-pad+.5||b.bottom>a.bottom-pad+.5)return false;
      }
      return true;
    };
    const b=e.getBoundingClientRect();
    const ring=getComputedStyle(e);
    if (!visible(e,4)||b.width<44||b.height<44||parseFloat(ring.outlineWidth)<3) problems.push('focus');
    for(const x of [b.x+6,b.x+b.width/2,b.right-6])
      for(const y of [b.y+6,b.y+b.height/2,b.bottom-6])
        if(!e.contains(document.elementFromPoint(x,y)))problems.push('covered');
    if(!visible(summary)||sheet.contains(summary))problems.push('personal');
    for(const x of [panel,sheet,...panel.querySelectorAll('table,td,th,button,.finish')])
      if(x.scrollWidth>x.clientWidth+1) problems.push('overflow '+x.tagName+' '+x.textContent.slice(0,18));
    for (const cell of panel.querySelectorAll('th,tbody td:nth-child(3)')) {
      if (!cell.textContent || !cell.lastChild) continue;
      const range=document.createRange();
      range.selectNodeContents(cell.lastChild);
      if (range.getClientRects().length>1) problems.push('wrapped '+cell.textContent);
    }
    const projected=[];
    if (document.body.dataset.podium && !document.querySelector('[data-score]')) {
      const a=TR_APP.App, cam=a.renderer.camera, p=panel.getBoundingClientRect();
      cam.updateMatrixWorld();
      for(const m of a.renderer.scene.children.find(g=>g.name==='podium').children){
        if (!m.isMesh || !m.userData.caster) continue;
        const point=m.position.clone().setFromMatrixPosition(m.matrix); point.y+=1.4; point.project(cam);
        const x=(.5+.5*point.x*(a.mirror?-1:1))*innerWidth, y=(.5-.5*point.y)*innerHeight;
        projected.push([Math.round(x),Math.round(y)]);
        if (!(x>0&&x<innerWidth&&y>0&&y<innerHeight&&(x>p.right||y<p.top))) problems.push('podium '+x+','+y);
      }
      if (projected.length!==3) problems.push('podium count');
    }
    return {projected,size:[innerWidth,innerHeight],summary:summary?.innerText||'',header:panel.querySelector('thead').innerText,
      rows:panel.querySelectorAll('tbody tr').length,act:e.dataset.act,focus:rect(e),panel:rect(panel),
      card:summary&&rect(summary),sheet:rect(sheet),scroll:sheet.scrollTop,problems};
  });
  t.log(label, JSON.stringify(shot));
  t.expect(!shot.problems.length && expected.test(shot.summary) && shot.act===act && shot.rows===rows,label+' '+JSON.stringify(shot));
  if(capture)await t.shot(label,{wait:false});
  return shot;
}
async function field(t,label) {
  const trace=await t.page.evaluate(()=>{
    const q=s=>document.querySelector(s), sheet=q('.results .sheet'), marks=[];
    const area=sheet.getBoundingClientRect();
    for(const row of document.querySelectorAll('.results tbody tr')){
      const b=row.getBoundingClientRect();
      for(const dy of [3,b.height-3]){
        sheet.scrollTop+=row.getBoundingClientRect().top-area.top+dy-area.height/2;
        const x=row.getBoundingClientRect();
        const hit=document.elementFromPoint(x.left+8,x.top+dy);
        marks.push([Math.round(sheet.scrollTop),row.contains(hit)]);
      }
    }
    return marks;
  });
  t.log(label+' field',JSON.stringify(trace));
  t.expect(trace.length>0&&trace.every(x=>x[1]),label+' every row readable');
}

export const tests=[{
  name:'B05 late Quick finish and one local restart survive rotation, keyboard, pad and touch',
  async run(t) {
    const page=t.page, mobile=t.viewport==='mobile';
    await t.waitIdle(10000);
    if(mobile){
      await page.setViewportSize({width:320,height:568});
      await t.game('backGuard',{android:true});
      await page.evaluate(()=>{document.body.style.setProperty('--safe-top','22px');document.body.style.setProperty('--safe-bottom','20px')});
    }
    const prefs=(k,v)=>t.game('act','menu','set',{k,v:String(v)});
    await prefs('sound',false);await prefs('seenIntro',true);
    for(const [i,rank] of [5,8,1].entries()) {
      const mode=['key','touch','pad'][i];
      await prefs('hudScale',[1,1.15,.85][i]); await prefs('lefty',!!(i%2));
      await t.game('newGame',{track:'bathhouse-row',team:'engine-six',classId:'soak',mode:'quick',laps:1,seed:32+i,paused:true});
      await t.game('act','clock',0);
      await page.evaluate(rank=>{
        const a=TR_APP.App,r=a.race,k=r.karts[r.player],p=a.track.point(.1,0);
        r.phase='race'; r.time=59.999-1/60;
        for(const peer of r.karts.filter(o=>o!==k).slice(0,rank-1)){
          peer.finished=true;peer.finishT=48+peer.id;r.finishOrder.push(peer.id);
        }
        Object.assign(k,{x:p.x,y:p.y,z:p.z,s:a.track.length-.02,lap:1,lapMax:1,cpNext:a.track.cps.length});
        if(rank===8)k.items.mat=false;
        __game.step(780);
      },rank);
      await page.waitForFunction(()=>__game.getState().screen==='results',null,{timeout:8000});
      const state=await t.state(),me=state.race.results.find(r=>r.human);
      t.equal(me.place,rank,'actual rank');
      const expected=new RegExp('#'+rank+'\\b.*0:59\\.999.*custom.*'+(rank===8?'mat':'clean'),'is');
      const check=(id,capture)=>observe(t,id,expected,'restart',8,capture);
      await t.waitFrames(1);
      const first=await check('entry-'+rank,true);
      t.expect(!/pts/i.test(first.header)&&!state.best,'custom time only');
      for(let m=50;m<=1500;m+=50){await t.game('act','clock',m);await t.waitFrames(1)}
      const last=await check('settled-'+rank,true);
      t.equal(last.focus,first.focus,'no moving target');
      const read=await page.evaluate(()=>{
        const sheet=document.querySelector('.results .sheet'), a=TR_APP.App;
        const y=sheet.scrollTop;
        if(sheet.clientHeight===sheet.scrollHeight)return true;
        a.screens.nav({down:true});
        return sheet.scrollTop>y && document.activeElement.dataset.act==='restart';
      });
      t.expect(read,'pad reads standings without leaving restart');
      await field(t,'quick');
      // Layout-only stand-in for the later same-origin host. No messages,
      // eligibility claims or listeners in these deliberately unranked races.
      if(i===0){
        const room=await page.evaluate(()=>{
          const nav=document.querySelector('.results .menu.row');
          const b=document.createElement('button');
          b.type='button'; b.dataset.score='share'; b.className='mbtn';
          b.innerHTML='Share Score<small class="cls-how">1399.999 s</small>';
          nav.append(b);
          const bounds=[...nav.children].map(e=>{
            const r=e.getBoundingClientRect();
            return [r.left,r.right,r.width,r.height,r.bottom,e.scrollWidth-e.clientWidth];
          });
          return bounds;
        });
        t.log('optional space',JSON.stringify(room));
        t.expect(room.length===3&&room.every(([l,r,w,h,b,overflow],j)=>w>=44&&h>=44&&overflow<=1&&(!j||room[j-1][1]+7<l)),'additional comparison control fits in a single row');
        await check('optional-slot',true);
        await page.locator('[data-score]').first().evaluate(e=>e.remove());
      }
      await page.keyboard.press('Tab');
      t.equal(await page.evaluate(()=>document.activeElement.dataset.act),'quit','Tab to Title');
      await page.keyboard.press('Shift+Tab');
      if(!mobile && i===0){await page.setViewportSize({width:1366,height:768});await t.waitFrames(3);await check('desktop-wide',true)}
      if(mobile){
        for(const [width,height] of i===0?sizes.slice(1):[sizes[1]]){
          await page.setViewportSize({width,height});await t.waitFrames(3);
          await check('rotate-'+width+'-'+rank,width===863||width===587);
        }
        await page.setViewportSize({width:320,height:568});await t.waitFrames(3);
      }
      await page.evaluate(()=>{
        const a=TR_APP.App, menu=window.b05Menu ??= a.screens.app.onMenu;
        window.b05Actions=[];
        a.screens.app.onMenu=function(...args){window.b05Actions.push(args[0]);return menu.apply(this,args)};
      });
      if(mode==='pad')await page.evaluate(()=>TR_APP.App.screens.nav({ok:true}));
      else if(mode==='touch'&&mobile)await page.locator('[data-act=restart]').tap();
      else await page.keyboard.press('Enter');
      await page.waitForFunction(()=>__game.getState().race?.phase==='countdown',null,{timeout:6000});
      t.equal(await page.evaluate(()=>window.b05Actions),['restart'],'one local activation');
      await t.game('scene','title');
    }
  }
},{
  name:'B05 individual units, missed rules, dated best, tie on tickets and final cup',
  async run(t){
    const page=t.page,mobile=t.viewport==='mobile';
    await t.waitIdle(8000);
    if(mobile){
      await t.game('backGuard',{android:true});
      await page.setViewportSize({width:320,height:568});
      await page.evaluate(()=>{document.body.style.setProperty('--safe-top','22px');document.body.style.setProperty('--safe-bottom','20px')});
    }
    const cases=[
      ['standard',/#5.*1:00\.000.*record/is,'restart',8],
      ['estimated',/estimated.*no (record|win)/is,'restart',8],
      ['daily',/#5.*1:00\.000.*2026-12-16.*place/is,'restart',8],
      ['trial',/1:00\.000.*silver/is,'restart',1],
      ['dq',/dq.*missing/is,'rowAwards',2],
      ['row',/#1.*1:00\.000.*final/is,'rowFinal',2],
      ['badge',/#1.*1:00\.000.*badge/is,'rowIntroBack',3],
      ['out',/out.*#5.*4 placement points/is,'restart',8],
      ['leg',/#5.*5 points/is,'standingsGo',8],
      ['tie',/#2.*18 points.*ticket/is,'nextRace',8],
      ['final',/#2.*18 points.*ticket/is,'trophy',8],
    ];
    for(const [mode,re,act,count] of cases){
      await page.evaluate(([mode,act,count])=>{
        const a=TR_APP.App,rows=['engine-six','lather-linen','velvet-mob','bubble-patrol','trail-shredders','out-of-towners','steam-rangers','suds-posse']
          .slice(0,count).map((team,i)=>({team,place:i+1,gal:20,items:4,human:i===(count<5?0:4),
            time:59.9999,clean:true,points:5,eligible:true,bribes:0}));
        const me=rows.find(r=>r.human);
        a.saveError=mode==='tie'?'Changes not saved · kept in this tab':null;
        if(mode==='final'||mode==='tie'){
          rows.forEach((r,i)=>Object.assign(r,{human:i===1,points:i<2?18:18-i,bribes:i?3:5,clean:1}));
          a.screens.show('standings',{rows,round:mode==='tie'?2:4,rounds:4,cupName:'Bathhouse Cup',final:mode==='final',unsaved:mode==='tie'});
        }else if(count===2||mode==='badge'){
          if(mode==='dq')Object.assign(me,{dq:'missing an attendant item',lost:['mat'],items:3,eligible:false});
          a.screens.show('rowResult',{results:rows,title:mode==='badge'?'BATTLE OF THE BADGE':'SEMIFINAL',msg:'Heat result',next:{act,label:mode==='badge'?'Back to the bracket':'Race the final'}});
        }else{
          const data={results:rows,laps:3,trackName:'Bathhouse Row',mode:'quick'};
          if(mode==='standard')data.newRecord=true;
          if(mode==='estimated')Object.assign(me,{eligible:false,estimated:true,clean:false});
          if(mode==='daily')data.daily={date:'2026-12-16',time:60,place:5,local:{place:3,time:70},streak:2};
          if(mode==='trial')Object.assign(data,{mode:'timetrial',trial:{medal:2,times:{gold:59},lap:20,parLap:19}});
          if(mode==='leg')Object.assign(data,{mode:'gp',gp:true});
          if(mode==='out'){
            data.mode='battle';
            rows.forEach(r=>Object.assign(r,{out:r.place>=5,clean:false,rawGal:25-r.place,points:9-r.place}));
          }
          a.screens.show('results',data);
        }
      },[mode,act,count]);
      const first=await observe(t,mode,re,act,count,true);
      if(mode==='tie'||mode==='final'){
        const text=await page.locator('.standings').innerText();
        t.expect(!/−0|0 points behind|by more than 0 points/.test(text)&&/5 tickets.*3 tickets/s.test(text),'ticket order, not a negative gap');
      }
      t.equal(/pts/i.test(first.header),['leg','tie','final'].includes(mode),'cup-only Pts');
      await field(t,mode);
      if(mobile) {
        await page.setViewportSize({width:863,height:256});await t.waitFrames(3);
        await observe(t,'short-'+mode,re,act,count,['dq','final','out'].includes(mode));
        await field(t,'short '+mode);
        await page.setViewportSize({width:320,height:568});await t.waitFrames(3);
      }
    }
  }
}];

