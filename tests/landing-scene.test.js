import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PANEL_SPOT, approach, fits, introAt, panelAt, photoTransform, sceneAt } from '../frontend/src/features/landing/landingScene.js';

const metrics = { view: 900, storyTop: 0, storyHeight: 2250, stageHeight: 900, afterTop: 2250, afterHeight: 4000, stampTop: 3000, stampHeight: 800 };

test('the opening runs while its stage is held, and not beyond', () => {
  assert.equal(sceneAt(0, metrics).p, 0);
  assert.equal(sceneAt(675, metrics).p, 0.5);
  assert.equal(sceneAt(1350, metrics).p, 1);
  assert.equal(sceneAt(9000, metrics).p, 1);
  assert.equal(sceneAt(0, metrics).dim, 0);
  assert.equal(sceneAt(2250, metrics).dim, 0.8);
});

test('an opening without room to scroll stays at its start', () => {
  assert.equal(sceneAt(300, { ...metrics, storyHeight: 900 }).p, 0);
});

test('there is a text at every position, and the keyboard spot lies inside its own', () => {
  for (let p = 0; p <= 1.0001; p += 0.01) assert.ok(['a', 'b', 'c'].includes(panelAt(p)), p);
  for (const [panel, spot] of Object.entries(PANEL_SPOT)) assert.equal(panelAt(spot), panel);
});

test('smoothing arrives and then rests', () => {
  let value = 0, steps = 0;
  while (value !== 1 && steps < 1000) { value = approach(value, 1, 16, 1); steps++; }
  assert.equal(value, 1);
  assert.ok(steps * 16 < 3000, `${steps * 16} ms`);
});

test('the photo draws back from 1.14 to 1 over the opening and stays there', () => {
  const scale = state => Number(photoTransform(state).match(/scale\(([\d.]+)\)/)[1]);
  assert.equal(scale({ p: 0, q: 0 }), 1.14);
  assert.equal(scale({ p: 0.5, q: 0 }), 1.07);
  assert.equal(scale({ p: 1, q: 0 }), 1);
  assert.equal(scale({ p: 1, q: 1 }), 1);
  assert.ok(scale({ p: 0, q: 0, intro: 0 }) > 1.14, 'the opening moves the same way');
  assert.equal(introAt(0), 0);
  assert.equal(introAt(2700), 1);
});

test('the scene is used only where every text has room below the header', () => {
  const room = { view: 568, header: 60, texts: [{ height: 420, below: 45 }, { height: 440, below: 45 }] };
  assert.equal(fits(room), true);
  assert.equal(fits({ ...room, texts: [...room.texts, { height: 460, below: 45 }] }), false);
  assert.equal(fits({ ...room, view: 390 }), false);
});
