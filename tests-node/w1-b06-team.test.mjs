import test from 'node:test';
import assert from 'node:assert/strict';
import {createSaveWriter} from '../src/js/save.js';

for (const [label,id,teams,expected] of [
  ['retired','retired-team', ['retired-team'],'engine-six'],
  ['null',null, [],'engine-six'],
  ['array',['lather-linen'], [],'engine-six'],
  ['inherited key','constructor', ['constructor'],'engine-six'],
  ['locked','gator-gang', [],'engine-six'],
  ['starter','lather-linen', [],'lather-linen'],
  ['old unlock','gator-gang',['gator-gang'],'gator-gang'],
]) test('project crew after unlock migration: '+label,()=>{
  let raw=JSON.stringify({v:1,lastTeam:id,unlocked:{teams},stats:{races:14,wins:7}});
  const writer=createSaveWriter({read:()=>raw,write:r=>{raw=r;}});
  const value=writer.load();
  assert.equal(value.lastTeam,expected);
  assert.equal(writer.problem(),null);
  assert.ok(value.unlocked.cups.includes('ouachita'));
  writer.commit(value,{settings:{music:false},lastTeam:id});
  const saved=JSON.parse(raw);
  assert.equal(saved.lastTeam,expected);
  assert.deepEqual(saved.unlocked.teams,teams);
  assert.equal(saved.stats.wins,7);
  assert.equal(writer.load().lastTeam,expected);
});
