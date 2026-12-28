import test from 'node:test';
import assert from 'node:assert/strict';
import { I, initInput, pollGamepads, readIntent, consumeMenu, consumePause } from '../src/js/ui/input.js';

test('stale pad pulses are discarded without dropping concurrent keyboard and touch input', () => {
  const old = Object.getOwnPropertyDescriptor(globalThis,'navigator');
  const get = (fn) => Object.defineProperty(globalThis,'navigator',{configurable:true,get:fn});
  const pad = {index:0,connected:true,axes:[1,0],buttons:[]};
  for(const i of [0,1,2,3,5,9,13])pad.buttons[i]={pressed:true};
  globalThis.window=new EventTarget();
  globalThis.document={body:{dataset:{}}};
  const key=(type,code)=>window.dispatchEvent(Object.assign(new Event(type),{code}));
  try {
    initInput();
    for (const missing of [()=>({}),()=>{throw new DOMException('Denied','SecurityError');},
      ()=>({getGamepads(){throw new DOMException('Denied','SecurityError');}}),()=>({getGamepads:()=>[null]})]) {
      const ok=()=>({getGamepads:()=>[pad]});
      delete document.body.dataset.screen;
      get(ok);
      pad.connected=true;
      assert.ok(pollGamepads());
      key('keydown','KeyX'); key('keydown','KeyA');
      I.touch.brake=true; key('keyup','KeyS');
      get(missing);
      assert.equal(pollGamepads(),false);
      const intent=readIntent(),menu=consumeMenu();
      assert.equal(intent.item,true);
      assert.equal(intent.brake,true);
      assert.equal(intent.steer,-1);
      assert.ok(!menu.left && !menu.ok && !menu.down && !menu.cancel);
      assert.ok(!intent.push && !intent.pushP && !intent.back && !intent.hop && !consumePause() && !I.padPress);
      // Concurrent keyboard menu navigation also survives pad drop on an open screen
      document.body.dataset.screen='title';
      key('keydown','ArrowLeft');
      assert.equal(pollGamepads(),false);
      assert.equal(consumeMenu('title').left,true);
      delete document.body.dataset.screen;
      I.touch.brake=false; key('keyup','KeyA'); key('keyup','KeyX');
      get(ok);
      assert.equal(pollGamepads(),false);
      const back=readIntent();
      assert.ok(!back.push && !back.steer && !back.item && !back.hop && !consumeMenu().ok && !consumePause());
      const saved=pad.buttons;
      // After neutral: driving edge (X without Start) works; Start+A+X gives Pause precedence without firing item or menu.ok; menu A works on a screen
      pad.axes=[0,0];pad.buttons=[];pollGamepads();
      pad.buttons=saved.map((b,i)=>i===9?undefined:b);pad.axes=[1,0];pollGamepads();
      assert.ok(readIntent().item && !consumeMenu().ok && !consumePause());
      pollGamepads();
      assert.ok(!readIntent().item && !consumeMenu().ok && !consumePause());
      pad.axes=[0,0];pad.buttons=[];pollGamepads();
      pad.buttons=saved;pad.axes=[1,0];pollGamepads();
      assert.ok(consumePause() && !readIntent().item && !consumeMenu().ok);
      document.body.dataset.screen='title';
      pad.axes=[0,0];pad.buttons=[];pollGamepads();
      pad.buttons=saved;pad.axes=[0,0];pollGamepads();
      assert.ok(consumeMenu('title').ok);
      delete document.body.dataset.screen;
      pad.buttons=[];pad.axes=[0,0];pollGamepads();pad.buttons=saved;pad.axes=[1,0];
    }
  } finally {
    delete globalThis.window; delete globalThis.document;
    if(old) Object.defineProperty(globalThis,'navigator',old); else delete globalThis.navigator;
  }
});
