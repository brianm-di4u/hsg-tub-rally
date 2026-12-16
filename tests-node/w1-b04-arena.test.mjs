import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Track } from '../src/js/sim/track.js';
import { makeBattle, finishBattle } from '../src/js/sim/battle.js';
import { makeRace, stepRace, DT } from '../src/js/sim/race.js';
import { stepKart } from '../src/js/sim/kart.js';
import { incoming, useItem } from '../src/js/sim/items.js';

const track = id => new Track(JSON.parse(readFileSync(new URL('../data/tracks/'+id+'.json', import.meta.url))));
const plaza = track('hill-wheatley');
function ready() {
  const r = makeBattle(plaza, { human:'engine-six', classId:'soak', seed:7 });
  assert.ok(r.karts.every(k => k.water.gal === k.water.cap*.9));
  r.drivers.fill(null);
  r.phase = 'race'; r.time = 1;
  return r;
}
function place(k, s, d) {
  const c = plaza.at(s);
  Object.assign(k, plaza.point(s,d), { s, d, yaw:Math.atan2(c.tx,c.tz), vf:0, vl:0 });
}
function tick(r, inp={}) {
  stepRace(r,plaza,r.karts.map(k=>k.human?{push:0,steer:0,...inp}:{push:0,steer:0}));
  const expected = r.karts.filter(k=>!k.out).sort((a,b)=>b.water.gal-a.water.gal).map(k=>k.id).concat([...r.battle.out].reverse());
  assert.deepEqual(r.karts.map(k=>k.id), [0,1,2,3,4,5,6,7]);
  assert.deepEqual([...r.karts].sort((a,b)=>a.place-b.place).map(k=>k.id), expected);
  if (r.phase==='done') {
    assert.deepEqual(r.results.map(x=>x.kart),expected);
    assert.deepEqual(r.results.map(x=>x.points),[8,7,6,5,4,3,2,1]);
  } else assert.equal(r.results,null);
}
test('water placements through all exits, tied expiry, sole survivor and unearned results',()=>{
  const pending=ready();
  finishBattle(pending);
  assert.ok(!pending.results,'no placement before an ending');
  for (const ending of ['expiry','sole']) for (let place=1;place<=8;place++) {
    const r=ready(), me=r.karts[r.player];
    const order=[0,1,2,3,4,5,6];
    order.splice(8-place,0,r.player);
    for(const k of r.karts) k.water.gal = k===me?23:21;
    for(const id of order.slice(0,ending==='sole'?7:Math.min(6,9-place))) {
      r.karts[id].water.gal=.2;
      tick(r);
    }
    if(ending==='expiry'){
      if(place===2) { r.karts[6].water.gal=25; me.water.gal=22; }
      r.time=150-DT; tick(r);
    }
    const h=r.results.find(x=>x.human);
    assert.deepEqual([me.place,h.place,h.points],[place,place,9-place]);
    assert.equal(me.finished,false);
    const final=JSON.stringify(r.results);
    tick(r); assert.equal(JSON.stringify(r.results),final);
    console.log(ending,place,h.points,r.results.map(x=>x.kart).join(),r.time);
  }
});

test('drain before input, contact, spray, pickup and target selection, preserving the next eligible tub',()=>{
  const r=ready(), me=r.karts[r.player], peer=r.karts[0], b=r.items.bubbles[0];
  assert.equal(r.items.tickets.length+r.items.judges.length,0);
  const circuit=makeRace(track('bathhouse-row'),{seed:7});
  assert.equal(circuit.items.tickets.length,9); assert.equal(circuit.items.judges.length,1);
  place(me,b.s,b.d); me.water.gal=.2;
  Object.assign(me,{held:'hose', heldN:1,vf:7,hoseT:1,boostT:1,sprayT:1,bubbleT:1,shield:2});
  r.items.live.push({id:200,type:'duck',s:me.s-10,d:0,x:me.x,z:me.z,y:me.y,t:0,v:12,target:me.id,owner:2,ttl:5});
  const pos=[me.x,me.z,me.yaw];
  tick(r,{brake:true,item:true,steer:1});
  assert.deepEqual([me.place,me.out,me.water.gal,b.on],[8,true,.2,true]);
  assert.deepEqual(me.events.map(x=>x.type),['drained']);
  assert.equal(me.boostT+me.bubbleT+me.sprayT+me.hoseT+me.shield+me.vf+me.heldN,0);
  assert.equal(me.held,null);
  assert.ok(!r.items.live.some(o=>o.target===me.id));assert.deepEqual(incoming(r,me),[]);
  place(peer,b.s,b.d);
  const peerGal=peer.water.gal;
  tick(r,{brake:true,hop:true,steer:-1,item:true});
  assert.ok(peer.held);assert.equal(b.on,false);
  assert.equal(peer.water.gal,peerGal);assert.ok(Math.hypot(peer.x-me.x,peer.z-me.z)<.01);
  assert.deepEqual([me.x,me.z,me.yaw],pos);
  peer.held='duck'; useItem(r,plaza,peer);
  assert.ok(!r.items.live.some(o=>o.target===me.id));
  peer.water.gal=0;tick(r);assert.deepEqual([peer.place,me.place],[7,8]);
  console.log('positions',pos, 'water',me.water.gal,peerGal,'exit order',r.battle.out);
});
test('a last drop lost mid-tick cannot spray back, collect more or escape by crowd water',()=>{
  const r=ready(), attacker=r.karts[0], me=r.karts[r.player], next=r.karts[3];
  place(attacker,22,0);place(me,27,0);place(next,37,0);
  me.water.gal=.25;
  me.sprayT=attacker.sprayT=1;
  const original=next.water.gal;
  tick(r);
  assert.ok(me.out);
  assert.equal(next.water.gal,original);
  assert.equal(me.water.refilled,0);
  place(next,31,11);next.water.gal=.2;
  tick(r);
  assert.ok(next.out);
});
test('moving jug passages in either direction pay once, separately from the passive crowd',()=>{
  for(const direction of [1,-1]){
    const r=ready(), k=r.karts[direction===1?r.player:1]; k.water.gal=14;
    let cues=0;
    const sample=(s,d)=>{
      place(k,s,d); stepKart(k,{steer:0,push:0},plaza,DT);
      cues+=k.events.filter(e=>e.type==='jug').length;
    };
    for(let i=0;i<60;i++)sample(20,-11);
    const camp=k.water.refilled; assert.equal(camp,0);
    for(let i=0;i<180;i++)sample(20+direction*.1*(i%3),i%2?-8.8:-9.2);
    assert.equal(k.water.refilled,0);
    for(let i=0;i<60;i++)sample(20,11);
    const crowd=k.water.refilled;assert.ok(Math.abs(crowd-.08)<1e-6);
    for(let i=0;i<100;i++)sample(20+direction*i*.12,-11);
    const pass=k.water.refilled-crowd; assert.ok(pass>0&&pass<=3.5);assert.equal(cues,1);
    for(let i=0;i<120;i++)sample(20+direction*(12-i*.1),-11);
    assert.equal(cues,1);
    sample(20,-5);
    for(let i=0;i<100;i++)sample(20+direction*i*.12,-11);
    assert.equal(cues,2);assert.ok(Math.abs(k.water.refilled-crowd-2*pass)<1e-5);
    console.log({direction,camp,crowd,pass,cues});
  }
});
