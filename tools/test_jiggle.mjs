import assert from 'node:assert/strict';
import { MuscleJiggle } from '../src/HumanPhysics/MuscleJiggle.js';

const names = ['upperarm01', 'lowerarm01', 'wrist', 'upperleg01', 'lowerleg01', 'foot'];
const bi = {}, wp = [];
for (const side of ['L', 'R']) for (const name of names) {
  bi[`${name}.${side}`] = wp.length;
  wp.push({ y: 1 });
}
const rig = { bi, wp };
const setY = (side, y) => { for (const name of names) wp[bi[`${name}.${side}`]].y = y; };
const jiggle = new MuscleJiggle();
assert.deepEqual(jiggle.step('L', rig, 1 / 60, 1), [0, 0, 0, 0], 'first sample starts at rest');
for (let i = 0; i < 20; i++) assert.deepEqual(jiggle.step('L', rig, 1 / 60, 1), [0, 0, 0, 0], 'stationary limbs stay still');
let last = [0, 0, 0, 0];
for (let i = 0; i < 12; i++) {
  setY('L', 1 + (i + 1) * .01);
  last = jiggle.step('L', rig, 1 / 60, 1);
  assert(last.every(v => Number.isFinite(v) && Math.abs(v) <= .007 + 1e-9), 'offsets remain finite and bounded');
}
assert(last.some(v => Math.abs(v) > 1e-8), 'vertical acceleration excites the spring');
assert.deepEqual(jiggle.step('R', rig, 1 / 60, 1), [0, 0, 0, 0], 'sides are independent');
assert.deepEqual(jiggle.step('L', rig, 0, 1), last, 'zero dt holds the current offset');
setY('L', 3);
assert.deepEqual(jiggle.step('L', rig, 1 / 60, 1), [0, 0, 0, 0], 'teleports reset the spring');
console.log('muscle jiggle: all assertions passed');
