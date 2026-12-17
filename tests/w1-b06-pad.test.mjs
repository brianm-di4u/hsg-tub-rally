export const tests=[{
  name:'B06 denied pad keeps driving and fresh Start pauses once',
  async run(t) {
    await t.waitIdle(10000);
    const page=t.page, errors=[];
    page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
    await page.evaluate(()=>Object.defineProperty(navigator,'getGamepads',{configurable:true,value:undefined}));
    const choose=async selector=>{
      const b=page.locator(selector).first();
      if(t.viewport==='mobile') await b.tap(); else await b.press('Enter');
    };
    await choose('[data-act=quick]');
    await choose('[data-act=teamOk]');
    await page.evaluate(()=>{
      window.padReads=0;
      navigator.__buttons=Array.from({length:17},()=>({pressed:false}));
      Object.defineProperty(navigator,'getGamepads',{configurable:true,value(){
        window.padReads++;
        if(!window.restorePad)throw new DOMException('Restricted frame','SecurityError');
        return [{index:0,connected:true,axes:[0,0],buttons:navigator.__buttons}];
      }});
    });
    await choose('[data-id=soak]');
    await choose('[data-act=course]');
    await page.waitForFunction(()=>window.__game.getState().scene==='race');
    await t.waitFrames(10);
    const start=await t.state();
    await t.waitFrames(12);
    const active=await t.state();
    t.log('denied ticks',start.steps,active.steps,'reads',await page.evaluate(()=>window.padReads));
    t.expect(active.steps>start.steps && !active.paused,'clock runs under denial');
    t.equal(errors.length,0,'policy denial is quiet');
    await page.evaluate(()=>{navigator.__buttons[9].pressed=true; window.restorePad=true;});
    await t.waitFrames(4);
    t.expect(!(await t.state()).screen,'reconnection while held does not Pause');
    await page.evaluate(()=>navigator.__buttons[9].pressed=false);
    await t.waitFrames(3);
    await page.evaluate(()=>navigator.__buttons[9].pressed=true);
    await t.waitFrames(6);
    t.equal((await t.state()).screen,'pause','a fresh Start pauses once and stays there');
    t.log('restored', (await t.state()).screen);
  }
},{
  name:'B06 browser policy disables gamepad inside a running child',
  viewports:['desktop'],
  async run(t) {
    await t.waitIdle(10000);
    const p=t.page;
    await p.evaluate(()=>{
      const frame=document.createElement('iframe');
      frame.id='restricted';frame.allow="gamepad 'none'";
      frame.src=location.href;frame.width=960;frame.height=640;
      document.body.appendChild(frame);
    });
    const child=p.frameLocator('#restricted');
    await child.locator('[data-act=quick]').press('Enter');
    await child.locator('[data-act=teamOk]').press('Enter');
    await child.locator('[data-id=soak]').press('Enter');
    await child.locator('[data-act=course]').first().press('Enter');
    const frame=await (await p.locator('#restricted').elementHandle()).contentFrame();
    await frame.waitForFunction(()=>window.__game.getState().scene==='race');
    const proof=await frame.evaluate(async()=>{
      const game=window.__game;
      const start=game.getState().steps;
      const denied=!document.featurePolicy.allowsFeature('gamepad');
      for(let i=0;i<12;i++)await new Promise(requestAnimationFrame);
      return {denied,start,after:game.getState().steps};
    });
    t.log('restricted child',JSON.stringify(proof));
    t.expect(proof.denied && proof.after>proof.start,'denied child runs');
  }
}];
