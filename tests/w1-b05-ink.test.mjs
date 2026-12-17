// Measure rendered type against the same pixels with the glyphs masked. A CSS
// color alone misses transparency, gradients, studs and pressed-state filters.
import fs from 'node:fs';
import { Track } from '../src/js/sim/track.js';
import { rowCourse } from '../src/js/sim/rules-real.js';

async function sample(t, name, selector, focused = false) {
  const page = t.page;
  await t.waitIdle(8000);
  await page.evaluate(() => document.fonts.ready.then(() => true));
  await t.waitFrames(2);
  const shot = await t.shot(name, {wait:false});
  const mask = await page.addStyleTag({content:'body * { -webkit-text-fill-color: transparent !important; text-shadow:none !important }'});
  let blank;
  try { blank = await page.screenshot(); } finally { await mask.evaluate(e => e.remove()); }
  const data = await page.evaluate(async ([before,after,selector,focused]) => {
    const read = async url => {
      const img = new Image();
      img.src = 'data:image/png;base64,' + url;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.width; c.height = img.height;
      const ctx = c.getContext('2d');
      ctx.drawImage(img,0,0);
      const a = ctx.getImageData(0,0,c.width,c.height).data;
      return (x,y) => {
        const i=4*(y*c.width+x);
        return [a[i],a[i+1],a[i+2]];
      };
    };
    const paint = await read(before), back = await read(after), d = devicePixelRatio;
    const lum = rgb => rgb.reduce((s,x,i)=>{
      const v=x/255;
      return s+[.2126,.7152,.0722][i]*(v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
    },0);
    const ratio = (a,b) => (Math.max(lum(a),lum(b))+.05)/(Math.min(lum(a),lum(b))+.05);
    const samples=[], errors=[];
    for (const e of document.querySelectorAll(selector)) {
      const css=getComputedStyle(e);
      if (!e.getClientRects().length || css.visibility!=='visible') continue;
      const rgb=css.color.match(/\d+/g).slice(0,3).map(Number);
      const clip=e.closest('.sheet,.team-grid,.scr-title .menu,.team-info')?.getBoundingClientRect();
      const tag=e.dataset.k || e.dataset.act || e.className || e.tagName;
      if (e.matches('[aria-pressed]') && e.matches('.sel')!==(e.getAttribute('aria-pressed')==='true')) errors.push('selection '+tag);
      for (const text of e.childNodes) {
        if (text.nodeType!==3 || !text.textContent.trim()) continue;
        const range=document.createRange();
        range.selectNodeContents(text);
        let best=null;
        for (const box of range.getClientRects()) {
          for (let y=Math.max(0,Math.ceil(box.top*d));y<Math.min(innerHeight,box.bottom)*d;y++) {
            for (let x=Math.max(0,Math.ceil(box.left*d));x<Math.min(innerWidth,box.right)*d;x++) {
              if (clip && (x/d<clip.left || y/d<clip.top || x/d>clip.right || y/d>clip.bottom)) continue;
              const bg=back(x,y), fg=paint(x,y);
              if (fg.every((v,i)=>Math.abs(v-bg[i])<12)) continue;
              const err=fg.reduce((s,v,i)=>s+Math.abs(v-rgb[i]),0);
              if (!best || err<best.err) best={x,y,bg,fg,err};
            }
          }
        }
        if (!best) continue;
        const {x,y,bg,fg,err}=best;
        const full=ratio(rgb,bg), core=ratio(fg,bg);
        // Antialiased edges of tiny labels are not the face color. Use
        // the actual face and backing and log the nearest core separately.
        samples.push([text.textContent.trim().slice(0,20),x,y,rgb,bg,fg,+full.toFixed(3),+core.toFixed(3)]);
        if (full<4.5 || (err<=3 && core<4.5)) errors.push(tag+' '+full.toFixed(3));
      }
    }
    const ring=[];
    if (focused) {
      const e=document.activeElement, b=e.getBoundingClientRect(), s=getComputedStyle(e);
      if (!e.matches('button') || parseFloat(s.outlineWidth)<3 || s.outlineStyle!=='solid') errors.push('outline '+e.tagName);
      const offset=parseFloat(s.outlineOffset)+parseFloat(s.outlineWidth)/2;
      for (const p of [.25,.5,.75]) {
        const x=b.left+b.width*p, y=b.top+b.height*p;
        for(const [u,v,i,j] of [[x,b.top-offset,x,b.top+1],[x,b.bottom+offset,x,b.bottom-1],
          [b.left-offset,y,b.left+1,y],[b.right+offset,y,b.right-1,y]]) {
          const at=(l,t)=>paint(Math.floor(l*d),Math.floor(t*d));
          const score=ratio(at(u,v),at(i,j));
          ring.push(+score.toFixed(2));
          if (!(score>=3)) errors.push('ring '+e.dataset.act+' '+[u,v]);
        }
      }
    }
    return {samples,ring,errors};
  },[fs.readFileSync(shot.file).toString('base64'),blank.toString('base64'),selector,focused]);
  t.log(name,JSON.stringify(data));
  t.expect(data.samples.length>0 && !data.errors.length,name+' '+data.errors.join(', '));
}

export const tests=[{
  name:'B05 selection and focus remain separate across chosen, locked, earned and pending controls',
  async run(t) {
    const page=t.page, mobile=t.viewport==='mobile';
    await t.waitIdle(8000);
    await page.evaluate(()=>localStorage.clear());
    await t.reload();await t.waitIdle(8000);
    if(mobile) await page.setViewportSize({width:320,height:568});
    const go=async selector=>{
      const b=page.locator(selector).first();
      if(mobile) await b.tap({timeout:5000}); else await b.press('Enter',{timeout:5000});
    };
    await sample(t,'title','.tagline,.title-note,[data-act=gp],[data-act=quick]',true);
    await go('[data-act=quick]');
    await page.locator('[data-id=engine-six]').focus();
    await sample(t,'chosen','.tcard.sel b,.tcard.sel small,.team-info h3,.teams .mbtn',true);
    t.log('selected',await page.locator('.tcard.sel').ariaSnapshot());
    await page.keyboard.press('Tab');
    await sample(t,'separate','.tcard:focus b,.tcard.sel b,.tcard.sel small',true);
    t.expect(await page.locator('.tcard.sel[aria-pressed=true]:not(:focus)').count()===1,'choice survives Tab');
    await page.locator('.tcard[aria-disabled=true]').last().focus();
    await sample(t,'locked','.tcard:focus b,.tcard:focus small,.tcard:focus .lk',true);
    t.log('locked',await page.locator('.tcard:focus').ariaSnapshot());
    await go('[data-act=teamOk]');
    await page.locator('[data-id=soak]').waitFor();
    await sample(t,'speed','.mbtn:focus,.mbtn:focus small',true);
    await go('[data-id=soak]');
    await page.locator('.courses').waitFor();
    if(await page.locator('.setup-toggle').isVisible()) await go('.setup-toggle');
    const one='[data-k=raceLaps][data-v="1"]';
    await go(one); await page.locator(one).focus();
    await sample(t,'one-lap',one+',.opt-grp>b',true);
    await t.game('scene','title');await go('[data-act=settings]');
    await go('[data-k=sound][data-v=false]');
    await page.locator('[data-k=ambience][data-v=true]').focus();
    await sample(t,'muted','.set-note,.set-row:has(:focus)>*,.chip:focus',true);
    await page.evaluate(()=>{
      const a=TR_APP.App;
      a.saveError='Changes not saved · kept in this tab';
      a.save.daily['2026-12-16']={place:5,time:72};
      a.screens.show('records',{courses:[],today:'2026-12-16',streak:1});
    });
    await page.locator('[data-save-status]').waitFor({state:'attached',timeout:4000});
    await page.locator('[data-save-status]').scrollIntoViewIfNeeded();
    await sample(t,'daily','.cal li:last-child>*,.cal li:nth-last-child(2)>*,[data-save-status],.records .mbtn',true);
    t.expect(await page.locator('.cal .done i').innerText()==='5th','earned date retains a word');
  }
},{
  name:'B05 sun, dusk and plaza input, lost gear and task text keep ink under pressure',
  async run(t) {
    const page=t.page, mobile=t.viewport==='mobile';
    await t.waitIdle(8000);
    await page.evaluate(()=>localStorage.clear());
    await t.reload(); await t.waitIdle(8000);
    const set=(k,v)=>t.game('act','menu','set',{k,v:String(v)});
    await set('sound',false); await set('seenIntro',true);
    const base={team:'engine-six',classId:'soak',seed:7,paused:true};
    for (const [i,track] of ['bathhouse-row','park-avenue','hill-wheatley'].entries()) {
      if (mobile) await page.setViewportSize(i===1?{width:390,height:844}:{width:320,height:568});
      await set('hudScale',[1,1.15,.85][i]);
      if(i===1) await page.emulateMedia({reducedMotion:'reduce'});
      if(i===2) await set('reducedMotion',false);
      await t.game('newGame',{...base,mode:i===2?'battle':'quick',track});
      await t.game('act','skipCountdown');
      await t.game('setState',{kart:{held:'jet3'}});
      await t.game('step',8);
      await page.dispatchEvent('body','pointerdown',{pointerType:'touch',pointerId:2,bubbles:true});
      await page.locator('#t-push').waitFor();
      await sample(t,'rest-'+i,'.tb,.t-pause,.t-steer em,.item-name,.tk-l');
      if(i!==2) {
        await t.game('setState',{kart:{items:{mat:false}}});
        await t.game('step',1);
        await page.locator('.pip-mat.lost').waitFor();
      }
      for(const [k,key] of ['push','item'].entries())
        await page.dispatchEvent('#t-'+key,'pointerdown',{pointerType:'touch',pointerId:k+8,bubbles:true});
      t.equal(await page.locator('.tb.on').count(),2,'two held controls');
      await sample(t,'held-'+i,'.tb.on,.pip.lost em,.hud-volume b,.item-name,.tk-l');
      for(const [k,key] of ['push','item'].entries())
        await page.dispatchEvent('#t-'+key,'pointerup',{pointerType:'touch',pointerId:k+8,bubbles:true});
      t.equal(await page.locator('.tb.on').count(),0,'released');
      await t.game('scene','title');
    }
    const track=new Track(JSON.parse(fs.readFileSync(new URL('../data/tracks/bathhouse-row.json',import.meta.url),'utf8')));
    await t.game('newGame',{...base,mode:'row',heatTeams:['engine-six','lather-linen'],label:'Semifinal'});
    await t.game('act','skipCountdown');
    await t.game('act','teleport',rowCourse(track).stops[0],0);
    await t.game('step',12);
    await page.locator('.hud-task.show').waitFor();
    await sample(t,'judge','.t-name,.t-how,.tb');
    await t.game('scene','pause');
    await sample(t,'pause','.pause .sub,.pause .mbtn',true);
  }
}];

