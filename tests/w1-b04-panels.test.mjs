// Real WebGL projection, layout and pointer routes must agree on the same frame.
const mobile = [[320,568],[360,640],[375,667],[390,844],[412,915],[430,932],[587,275],[667,375],[844,390],[863,256]];
const desktop = [[1280,720],[1366,768],[1920,800]];
const resize = async(t,w,h) => {
  await t.page.setViewportSize({width:w,height:h});
  await t.waitFrames(4);
};
async function geometry(t,stage=false) {
  const sample = await t.page.evaluate(stage=>{
    const root=document.getElementById('screens'), errors=[];
    let hits=0, crew=null;
    const panel=root.firstElementChild.getBoundingClientRect();
    const port=root.querySelector('.crew-stage')?.getBoundingClientRect();
    const side=parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--edge-guard'))||0;
    const check=(ok,why)=>{if(!ok)errors.push(why);};
    const tag=e=>e.dataset.id||e.dataset.k||e.dataset.act||e.className;
    if(stage) {
      const {preview,renderer}=TR_APP.App;
      if(!port || !preview?.view.mesh.visible) errors.push('no visible crew stage');
      else {
        check(port.right<=panel.left+.5||port.bottom<=panel.top+.5||port.left>=panel.right-.5,'overlap');
        const view=preview.view, attrs=view.mesh.geometry.attributes, parts=view.mat.uniforms.uParts.value;
        const v=new THREE.Vector3(), seen=new Set();
        let l=innerWidth,r=0,top=innerHeight,b=0;
        for(let i=0;i<attrs.position.count;i++){
          const id=attrs.aPart.getX(i);
          seen.add(id);
          v.fromBufferAttribute(attrs.position,i).applyMatrix4(parts[id]).applyMatrix4(view.mesh.matrixWorld).project(renderer.camera);
          const x=(v.x+1)*innerWidth/2, y=(1-v.y)*innerHeight/2;
          l=Math.min(l,x);r=Math.max(r,x);top=Math.min(top,y);b=Math.max(b,y);
        }
        crew={id:preview.team,bounds:[l,top,r,b].map(Math.round),space:[port.left,port.top,port.right,port.bottom].map(Math.round)};
        check([0,5,8,11,14,17,20].every(id=>seen.has(id)),'missing bowl, pennant, captain or attendants');
        check(l>=port.left&&r<=port.right&&top>=port.top&&b<=port.bottom&&r-l>38&&b-top>38,'crew framing');
      }
    }
    for(const e of root.querySelectorAll('.panel,.menu,.team-grid,.team-info,.sheet,.title-note,.card-row')) {
      check(e.scrollWidth<=e.clientWidth+1,tag(e)+' overflow '+(e.scrollWidth-e.clientWidth));
    }
    for(const e of root.querySelectorAll('button')) {
      if(!e.getClientRects().length)continue;
      e.focus({preventScroll:true});
      e.scrollIntoView({block:'nearest'});
      const {left:l,top:u,right:r,bottom:b,width:w,height:h}=e.getBoundingClientRect();
      const box=e.closest('.sheet,.team-grid,.scr-title .menu')?.getBoundingClientRect()||panel;
      check(w>=43.99&&h>=43.99&&l>=side&&r<=innerWidth-side&&b<=innerHeight-4&&u>=4,tag(e)+' size '+[w,h]);
      check(u>=box.top+3&&b<=box.bottom-3&&l>=box.left+3&&r<=box.right-3,tag(e)+' ring '+[u,b,box.top,box.bottom]);
      check(e.scrollWidth<=e.clientWidth+1,tag(e)+' label');
      for(const [x,y] of [[l+w/2,u+h/2],[l+6,u+6],[l+6,b-6],[r-6,u+6],[r-6,b-6]]) {
        check(e.contains(document.elementFromPoint(x,y)),tag(e)+' covered');hits++;
      }
    }
    return {viewport:[innerWidth,innerHeight],page:document.body.dataset.screen,crew,hits,n:errors.length,issues:errors.slice(0,5)};
  },stage);
  t.log('panel',JSON.stringify(sample));
  t.expect(sample.hits>0 && sample.n===0,JSON.stringify(sample));
}

export const tests=[{
  name:'Rendered crew and setup choices clear preview, actions, insets and keyboard focus',
  viewports:['desktop','mobile'],async run(t) {
    const touch=t.viewport==='mobile', page=t.page, sizes=touch?mobile:desktop;
    const click=async selector=>{
      const b=page.locator(selector).first();
      const opts={timeout:20000,force:selector.includes('locked')};
      if(touch)await b.tap(opts);else await b.click(opts);
      await t.waitFrames(3);
    };
    const act=name=>click('[data-act="'+name+'"]');
    const back=async()=>{await page.keyboard.press('Escape');await t.waitFrames(4);};
    const focus=async selector=>page.evaluate(s=>{
      const e=document.activeElement,r=e.getBoundingClientRect();
      return e.matches(s)&&e.contains(document.elementFromPoint(r.left+6,r.top+6))&&e.contains(document.elementFromPoint(r.right-6,r.bottom-6));
    },selector);
    await t.waitIdle(8000);
    await page.evaluate(()=>localStorage.clear()); await t.reload(); await t.waitIdle(8000);
    await resize(t,...sizes[0]);
    if(touch) {
      await t.game('backGuard',{android:true});
      await page.evaluate(()=>{document.body.style.setProperty('--safe-top','22px');document.body.style.setProperty('--safe-bottom','20px');});
    }
    t.expect(await focus('[data-act=gp]'),'GP visible and focused');
    await t.shot('title-first');
    for(const [w,h] of sizes) {
      await resize(t,w,h);
      const notice=await page.locator('.title-note').evaluate(e=>[e.getBoundingClientRect().bottom<=innerHeight-7, /Not affiliated/.test(e.textContent)]);
      t.equal(notice,[true,true],'title notice '+w);
      await geometry(t,true);
    }
    await resize(t,...sizes[0]);
    await act('credits');await geometry(t);
    await act('back');await act('settings');await geometry(t);
    await act('back');await act('quick');await t.shot('crew-first');
    for(const [w,h] of sizes) {
      await resize(t,w,h);
      await geometry(t,true);
      if([390,667,1366].includes(w))await t.shot('crew-'+w);
    }
    await resize(t,...sizes[0]);
    for(let i=0;i<2;i++) {
      await page.keyboard.press('PageDown');
      await t.waitFrames(3);
    }
    t.expect(await page.locator('.team-info').evaluate(e=>e.scrollTop+e.clientHeight>=e.scrollHeight-1),'can read the full stat note');
    await click('[data-id=suds-posse]');
    t.expect(await page.locator('[data-id=suds-posse][aria-pressed=true]').count()===1,'last open card');
    await click('.tcard[data-act=locked]:last-child');
    t.expect(await page.locator('[data-menu-note]').count()===1,'lock explained');
    await t.shot('lock');
    await act('teamOk');await geometry(t);
    await act('back');
    t.expect(await focus('[data-id=suds-posse][aria-pressed=true]'),'Back restores last unlocked selection');
    if((await t.state()).screen!=='teams')return;
    await click('[data-id=engine-six]');await act('teamOk');
    await click('[data-id=splash]');await back();
    t.expect(await focus('[data-id=splash]'),'Escape restores chosen speed');
    if((await t.state()).screen!=='classes')return;
    await click('[data-id=soak]');
    if(await page.locator('.setup-toggle').isVisible())await act('raceSetup');
    await click('[data-k=raceLaps][data-v="1"]');
    for(const [w,h] of sizes) {
      await resize(t,w,h);
      await geometry(t);
      if([587,863].includes(w)) {
        await page.locator('[data-id=sunset-ridge]').focus();
        t.expect(await page.locator('.courses [data-back]').evaluate(e=>{
          const r=e.getBoundingClientRect();
          return e.contains(document.elementFromPoint(r.left+6,r.bottom-6));
        }),'Back stays visible at the bottom of the list');
        await t.shot('postcard-'+w);
      }
    }
    await resize(t,...sizes[0]);
    await page.locator('[data-id=sunset-ridge]').focus();
    await t.shot('last-course');
    await page.evaluate(()=>TR_APP.App.screens.nav({cancel:true}));await t.waitFrames(4);
    t.expect(await focus('[data-id=soak]'),'pad Cancel restores Soak');
    await click('[data-id=soak]');
    t.expect(await page.locator('[data-k=raceLaps][data-v="1"][aria-pressed=true]').isVisible(),'one lap stays selected');
    await act('course');
    await page.waitForFunction(()=>TR_APP.App.race?.phase==='countdown',null,{timeout:6000});
    const start=await page.evaluate(()=>{
      const a=TR_APP.App,r=a.race,k=r.karts[r.player];
      return [r.trackId,k.team,r.classId,r.laps,k.water.gal,k.vf,!!a.renderer.camera.view?.enabled];
    });
    t.equal(start,['bathhouse-row','engine-six','soak',1,42,0,false],'one lap starts at rest, no menu projection');
    await t.shot('one-lap');
    if(touch)await t.game('backGuard',{android:false});
  },
}];
