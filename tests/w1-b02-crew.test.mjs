// Checks run from the game harness and directly with node --test outside WebGL.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Track } from '../src/js/sim/track.js';
import { makeRace, stepRace } from '../src/js/sim/race.js';
import { makeBattle } from '../src/js/sim/battle.js';
import { fumble } from '../src/js/sim/kart.js';
import { DEFAULT_SAVE } from '../src/js/save.js';

const gear = ['towel','mat','soap','loofah'];
const opts = { track:'bathhouse-row', seed:42, classId:'soak', team:'engine-six', laps:1, paused:true };
function checkCatch() {
  const crew = readFileSync(new URL('../assets/crew.js', import.meta.url),'utf8');
  const pack = JSON.parse(crew.split('window.TR_CREW = ')[1].trim().slice(0,-1));
  for (const L of Object.values(pack.lods)) for (const [team, nodes] of Object.entries(L.teams)) {
    const props = nodes.map(([id])=>L.places[id]).filter(p=>p[2]==='i');
    assert.deepEqual(props.map(p=>p[1]).sort(), ['att0','att1','att2','att3'], team+' complete accessories');
  }
  for (const [mode,gal] of [['race',20],['battle',0.2],['battle',1],['rescue',20]]) for (const [i,item] of gear.entries()) {
    const battle=mode==='battle', id=battle?'hill-wheatley':opts.track;
    const track=new Track(JSON.parse(readFileSync(new URL('../data/tracks/'+id+'.json',import.meta.url))));
    track.zones=[]; // isolate return from independent roadside and fountain refills
    const r=battle?makeBattle(track,{...opts,count:2,human:opts.team}):makeRace(track,{...opts,count:1,player:opts.team});
    r.phase='race'; r.time=2;
    const k=r.karts[r.player], tick=()=>stepRace(r,track,r.karts.map(()=>({push:1,steer:0})));
    assert.equal(fumble(k,{int:()=>i},4),true);
    assert.equal(k.dropped,item);
    for(let n=0;n<83;n++) tick();
    assert.equal(k.items[item],false); assert.equal(k.state,'circle');
    if(mode==='rescue'){k.state='rescue';k.stateT=.001;}
    k.water.gal=gal; tick();
    const out=battle&&gal<=.2;
    assert.equal(!!k.out,out);
    assert.equal(k.items[item],!out);
    assert.equal(k.events.filter(e=>e.type==='regrip').length,out||mode==='rescue'?0:1);
    assert.ok(k.water.gal<=gal);
    if(!out&&mode!=='rescue') {
      assert.ok(k.hitImmune>0);
      assert.equal(fumble(k,null,4),false);
      tick(); assert.ok(!k.events.some(e=>e.type==='regrip'));
    }
  }
}
if (process.env.NODE_TEST_CONTEXT) checkCatch();

import { writeFileSync, mkdirSync } from 'node:fs';
async function profile(t, sound=false, quality=t.viewport==='mobile'?'low':'medium', lefty=false) {
  await t.waitIdle(12000);
  const save=DEFAULT_SAVE();
  Object.assign(save.settings,{sound,quality,reducedMotion:!sound,lefty,autoPush:false,seenIntro:true});
  await t.page.evaluate(s=>localStorage.setItem('hsg-tub-rally-v1',JSON.stringify(s)),save);
  if(t.viewport==='mobile') await t.page.setViewportSize({width:lefty?390:320,height:lefty?844:568});
  await t.reload(); await t.waitIdle(12000);
  if(sound) {
    await t.page.keyboard.press('Shift');
    await t.page.waitForFunction(()=>__game.getState().audio.ctx==='running');
  }
  t.equal((await t.state()).render.tier,quality,'locked quality');
}
async function start(t, extra={}, fallback=false) {
  await t.page.evaluate(async ({o, fallback})=>{
    const crew=TR_CREW.teams[o.team];
    if(fallback) delete TR_CREW.teams[o.team];
    try {await __game.newGame(o);} finally {TR_CREW.teams[o.team]=crew;}
    const a=TR_APP.App, r=a.race, v=a.views[r.player];
    a.track.zones=[];
    __game.act('input',{steer:0,push:0});
    __game.act('skipCountdown');
    __game.step(70);
    window.startGeo=[v.near,v.farGeo].map(g=>g.attributes.position.array.slice());
  }, {o:{...opts,...extra},fallback});
  await t.waitFrames(2);
  t.equal(await t.page.evaluate(()=>!!TR_APP.App.views[TR_APP.App.race.player].near.index),!fallback,'crew path');
}
async function loss(t,slot) {
  const res=await t.page.evaluate(i=>{
    const a=TR_APP.App, r=a.race, rng=r.rng.items, old=rng.int;
    if(i!==null) rng.int=()=>i;
    a.hud.landmark('Bathhouse Row');
    try {return __game.act('hit',4);} finally {rng.int=old;}
  },slot);
  t.expect(res,'unprotected hit');
}
async function frame(t,label,shot=false) {
  await t.waitFrames(2);
  const s=await t.page.evaluate(()=>{
    const a=TR_APP.App,r=a.race,k=r.karts[r.player],v=a.views[r.player],h=a.hud.el, parts=v.mat.uniforms.uParts.value;
    const cargo=[v.near,v.mesh.userData.depthGeo].map((g,i)=>{
      const p=g.attributes.position.array, original=startGeo[i], nodes=g.userData.cargo||[];
      const mask=nodes.filter(({start,count})=>p.subarray(start,start+count).every(n=>n===0));
      let changes=0;
      for(let j=0;j<p.length;j++) if(p[j]!==original[j]&&!mask.some(n=>j>=n.start&&j<n.start+n.count)) changes++;
      return [nodes.length,mask.map(n=>n.slot),changes];
    });
    const b=h.call.getBoundingClientRect(), p=document.querySelector('#t-pause').getBoundingClientRect();
    return {tick:r.tick,crew:k.team,state:k.state,time:k.stateT,angle:v.circleA,mats:parts.length,depth:v.farGeo===v.mesh.userData.depthGeo,
      items:Object.keys(k.items).filter(n=>!k.items[n]),pips:Object.keys(k.items).filter(n=>h.pips.querySelector('.pip-'+n).classList.contains('lost')),
      cargo,gal:k.water.gal,immune:k.hitImmune,out:!!k.out,events:k.events.map(e=>e.type),effects:h.effects?.textContent,
      cue:h.call.textContent,rect:[b.left,b.top,b.width,b.height],pause:[p.width,p.height],road:b.bottom/innerHeight,
      visible:b.width>0&&getComputedStyle(h.call).opacity==='1',sr:h.sr.textContent,flash:v.mat.uniforms.uFlash.value.toArray(),
      cues:a.audioState().cues.filter(n=>['hit','regrip'].includes(n)),draws:a.renderer.info.draws,hand:parts[14].elements.slice(12,15)};
  });
  t.log(label,JSON.stringify(s));
  if(shot)await t.shot(label);
  return s;
}
function check(t,s,index) {
  const item=index==null?[]:[gear[index]], slots=index==null?[]:[index];
  t.equal(s.items,item,'possession');
  t.equal(s.pips,item,'pips');
  t.equal(s.cargo,[[4,slots,0],[4,slots,0]],'entire accessory absent from near and shadow, all other vertices identical');
  t.expect(s.mats<=24&&s.depth,'shared far and depth geometry within cap');
  t.equal(s.flash,[0,0,0],'no full coat wash');
  if(index==null)t.expect(!/retriev|auto circle/i.test(s.cue+' '+s.sr),'no lingering instruction');
  else {
    t.expect(s.visible&&/auto circle/i.test(s.cue)&&s.cue.toLowerCase().includes(gear[index]),'one visible automatic retrieval instruction');
    if(t.viewport==='mobile')t.expect(s.road<=.282&&s.pause.every(n=>n>=44),'road and Pause clear');
  }
}
// Render the real colour and caster meshes in isolation with the same matrices, including trim.
async function closeup(t,label) {
  const raw=await t.page.evaluate(()=>{
    const a=TR_APP.App,v=a.views[a.race.player],gl=a.renderer.gl;
    const scene=new THREE.Scene(), cam=new THREE.PerspectiveCamera(32,1.5,.1,50);
    const m=new THREE.Mesh(v.near,v.mat);m.frustumCulled=false;scene.add(m);
    m.matrixAutoUpdate=false;m.matrix.copy(v.mesh.matrix);
    const q=m.matrix.elements, x=q[12], y=q[13]+.8, z=q[14], outputs={};
    const size=gl.getSize(new THREE.Vector2());
    try {
      gl.setSize(480,320,false);
      for(const [name,d] of [['side',1],['rear',-1],['depth',1]]) {
        if(name==='depth') {m.geometry=v.mesh.userData.depthGeo;m.material=v.mesh.userData.depthMat;}
        cam.position.set(x+q[0]*d*5.5+q[8]*d*2,y+(name==='depth'?5:1.6),z+q[2]*d*5.5+q[10]*d*2);
        cam.lookAt(x,y,z);gl.render(scene,cam);
        outputs[name]=gl.domElement.toDataURL().split(',')[1];
      }
    } finally {gl.setSize(size.x,size.y,false);}
    return outputs;
  });
  const dir='screenshots/'+t.milestone+'/'+t.viewport;
  mkdirSync(dir,{recursive:true});
  for(const [n,b64] of Object.entries(raw))writeFileSync(dir+'/'+label+'-'+n+'.png', Buffer.from(b64,'base64'));
}
async function interruption(t) {
  const pose=()=>t.page.evaluate(()=>{const a=TR_APP.App,r=a.race,v=a.views[r.player];return [r.tick,v.circleA,v.mat.uniforms.uParts.value[14].toArray(),a.hud.lmT];});
  await t.page.evaluate(()=>{__game.scene('pause');TR_APP.App.testPaused=false;});
  await t.waitFrames(2); const old=await pose();
  if(t.viewport==='mobile'){
    const {width,height}=t.page.viewportSize();
    await t.page.setViewportSize({width:height,height:width});await t.waitFrames(2);
    await t.page.setViewportSize({width,height});await t.waitFrames(2);
  }
  await t.page.waitForFunction(()=>__game.getState().screenMs>=2050);
  t.equal(await pose(),old,'long pause and rotation freeze pose and caption age');
  await t.shot('interruption');
  await t.page.evaluate(()=>document.querySelector('[data-act=resume]').click());
  await t.waitFrames(2);
  t.equal(await pose(),old,'countdown holds pose and caption');
  await t.page.evaluate(async()=>{
    const a=TR_APP.App;
    while(a.resumeT>0)await new Promise(requestAnimationFrame);
    a.testPaused=true;
  });
  t.equal((await pose()).slice(0,2),old.slice(0,2),'no extra circle step at release');
  t.log('held through release',JSON.stringify(old));
}

export const tests=[
  {name:'Cargo pack and same-tick OUT, rescue and ordinary returns', node:true, run:checkCatch},
  {name:'Cargo seed 42 loss restores only on possession', async run(t) {
    await profile(t);
    await start(t);
    const old=await frame(t,'before',true);
    await loss(t,null);
    await t.game('step',7);
    const s=await frame(t,'seven',true);
    check(t,s,gear.indexOf(s.items[0]));
    t.expect(Math.abs(s.angle-Math.PI/6)<.001,'orbit uses simulation time');
    await t.game('step',76);
    const last=await frame(t,'last',true);check(t,last,gear.indexOf(s.items[0]));
    await t.game('step',1);
    const back=await frame(t,'return',true); check(t,back,null);
    t.expect(back.gal<=old.gal-4&&back.immune>0&&/Protected/.test(back.effects),'water spent, protection readable');
    t.equal(back.cues,[],'muted');
    t.equal(await t.game('act','hit',4),false,'repeated hit refused');
    await t.game('step',106);
    const end=await frame(t,'expired');
    t.expect(!end.immune&&!/Protected/.test(end.effects),'actual expiry');
  }},
  ...[false,true].map(fallback=>({
    name:'Cargo all articles in '+(fallback?'procedural':'packed')+' crews, day and dusk',async run(t){
      const path=fallback?'legacy':'packed';
      await profile(t,false,undefined,fallback);
      for (const dusk of [false,true]) for(const [i,item] of gear.entries()) {
        const id=path+'-'+(dusk?'dusk':'day')+'-'+item, sample=i===1&&!dusk;
        await start(t,dusk?{track:'park-avenue',team:'tub-ninjas'}:{},fallback);
        const before=await frame(t,id+'-before',sample); check(t,before,null);
        if(sample)await closeup(t,id+'-before');
        await loss(t,i); check(t,await frame(t,id+'-hit'),i);
        await t.game('step',7);check(t,await frame(t,id+'-seven',sample||dusk&&i===3),i);
        if(!dusk||i===3) await closeup(t,id+'-seven');
        await t.game('step',35);
        if(sample)await interruption(t);
        const mid=await frame(t,id+'-mid',sample); check(t,mid,i);
        t.expect(Math.abs(mid.angle-Math.PI)<.001,'half turn at half duration');
        await t.game('step',41);
        const last=await frame(t,id+'-last',sample);check(t,last,i);
        t.expect(Math.abs(last.angle-83*Math.PI/42)<.001,'one orbit');
        await t.game('act','input',{push:1,steer:0});await t.game('step',1);
        const back=await frame(t,id+'-back',sample);check(t,back,null);
        t.expect(back.immune>0&&back.gal<=before.gal-4&&back.events.filter(s=>s==='regrip').length===1,'protected possession edge');
        if(sample) {
          await closeup(t,id+'-back');
          await t.game('setState',{kart:{held:'jet3'}});
          for(const n of [2,1,0]) {
            await t.game('act','input',{push:1,steer:0,item:true});await t.game('step',1);
            await t.game('act','input',null);await t.game('step',2);
            const shot=await frame(t,id+'-jet'+n,n===0);
            t.expect(/Jet/.test(shot.effects)&&!/retrieving/i.test(shot.cue),'Jet after retrieval');
          }
        }
      }
    }
  })),
  {name:'Cargo Row Ring, failed stop, live catch and arena drain',async run(t) {
    await profile(t,true);
    for(const fallback of [false,true]) {
      await start(t,{mode:'row',heatTeams:['engine-six','lather-linen']},fallback);
      const stop=async j=>t.page.evaluate(j=>{
        const a=TR_APP.App; __game.act('teleport',a.race.row.stops[j].s,0);
        __game.step(1);
      },j);
      await stop(0);
      await t.game('step',47);
      const mid=await frame(t,'ring-mid',!fallback);
      t.expect(Math.abs(mid.angle-Math.PI)<.07&&mid.state==='judge','Ring advances on 1.6 s human task clock');
      t.equal(mid.items,[],'Ring keeps all possessions');
      await t.game('step',47);
      const last=await frame(t,'ring-last');
      t.expect(last.angle>6.1&&last.angle<=2*Math.PI,'one circuit at final Ring tick');
      await t.game('step',3);
      t.equal((await frame(t,'ring-done')).state,'run','Ring complete');
      await stop(1);
      // At most 6 s of indecision, stop on the exact failure edge.
      await t.page.evaluate(()=>{
        const r=TR_APP.App.race,k=r.karts[r.player];for(let n=0;n<365&&k.task;n++)__game.step(1);
      });
      const failed=await frame(t,'judge-failed',!fallback);
      check(t,failed,gear.indexOf(failed.items[0]));
      await t.game('step',83);await t.game('step',1);
      const back=await frame(t,'judge-back',!fallback);
      check(t,back,null);
      t.expect(back.events.includes('regrip')&&back.cues.slice(-2).join()==='hit,regrip','one loss and catch after failed task');
      await t.game('act','hit',4);
      t.equal((await frame(t,'immune')).cues,back.cues,'no replay after immunity refusal');
    }
    for(const gal of [.2,1]) {
      await start(t,{mode:'battle',track:'hill-wheatley',count:2});
      await loss(t,1); await t.game('step',83);
      await t.game('act','water',gal); await t.game('step',1);
      const back=await frame(t,'arena-'+gal,true);
      t.equal(back.out,gal<=.2,'OUT threshold');
      t.equal(back.events.includes('regrip'),gal>.2,'OUT suppresses catch');
      t.equal(back.cues.at(-1),gal>.2?'regrip':'hit','cue truth');
      t.expect(!(await t.page.locator('.hud-pips').isVisible()),'no inventory pips in arena');
    }
    await start(t,{count:1});
    await loss(t,1); await t.game('act','input',{steer:0,push:1}); await t.game('resume');
    await t.page.waitForFunction(()=>{const r=TR_APP.App.race;return r.karts[r.player].hitImmune>0;});
    await t.game('pause');
    const live=await frame(t,'live',true);
    check(t,live,null);
    t.expect(live.cues.slice(-2).join()==='hit,regrip','live catch once with sound');
    t.expect((await t.state()).audio.ctx==='running','unlocked audio');
  }},
  {name:'Cargo High caster at both camera distances',viewports:['desktop'],async run(t){
    await profile(t,true,'high');await start(t,{count:1});
    await closeup(t,'high-held');
    await loss(t,0);await t.game('step',7);
    const s=await frame(t,'high-hit',true); check(t,s,0);await closeup(t,'high-lost');
    const pass=await t.page.evaluate(()=>{
      const a=TR_APP.App,r=a.race,v=a.views[r.player],k=r.karts[r.player],cam=a.renderer.camera;
      const old=cam.position.clone(), trace=[];
      try {
        // LOD uses horizontal road distance. Straddle High's 40 m boundary in both directions.
        for(const d of [15,39.9,40.1,55,39.9,15]){
          cam.position.set(k.x+d,k.y,k.z);
          v.update(k,{x:k.x,y:k.y,z:k.z,groundY:k.y,yaw:k.yaw},0,a.motionTime);
          trace.push([d,v.mesh.geometry===v.near,v.mesh.geometry===v.mesh.userData.depthGeo,v.circleA]);
          const g=v.mesh.geometry, nodes=g.userData.cargo;
          if(nodes.length!==4||nodes.some(n=>g.attributes.position.array.subarray(n.start,n.start+n.count).every(x=>x===0)!==(n.slot===0)))
            throw Error('High accessory mismatch at '+d);
        }
      } finally {cam.position.copy(old);}
      return [!!a.shadow,trace];
    });
    t.log('High XZ distance, near, depth, angle',JSON.stringify(pass));
    t.equal(pass,[true,[[15,true,false,s.angle],[39.9,true,false,s.angle],[40.1,false,true,s.angle],
      [55,false,true,s.angle],[39.9,true,false,s.angle],[15,true,false,s.angle]]],'shared High caster and fixed orbit across distance');
    await t.game('step',77);check(t,await frame(t,'high-back',true),null);
    await closeup(t,'high-back');
  }},
];

