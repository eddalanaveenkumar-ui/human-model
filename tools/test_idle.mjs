import assert from 'node:assert/strict';
import { Frame, MotionLibrary, UPPER } from '../src/human/Motion.js';
import { idleChannels, stabilizeIdleFrame } from '../src/human/IdleMotion.js';
import { Q4, V3 } from '../src/core/math.js';

const close = (a, b, eps = 1e-7) => assert(Math.abs(a - b) <= eps, `${a} != ${b}`);
const snapshot = f => ({
  q: f.q.map(q => [q.x, q.y, q.z, q.w]),
  hip: f.hip.toArray(), curl: [...f.curl], foot: [...f.foot], lr: f.lr.toArray(), idleWeight: f.idleWeight,
});

// A tiny synthetic clip exercises the production sampler without needing the
// packed asset or a WebGL context. The large hip cycle is intentional: the idle
// layer must remove it rather than merely hide it with a smaller amplitude.
function syntheticLibrary() {
  const lib = new MotionLibrary(), n = 299, J = 21;
  const q = new Float32Array(n * J * 4), h = new Float32Array(n * 3), r = new Float32Array(n * 3);
  const c = new Float32Array(n * 10), k = new Float32Array(n * 2), g = new Float32Array(n * 4);
  const rotation = Q4(), axis = V3(0, 1, 0);
  for (let i = 0; i < n; i++) {
    const u = i / (n - 1);
    rotation.setFromAxisAngle(axis, Math.sin(u * Math.PI * 2) * .35);
    for (let j = 0; j < J; j++) q.set([rotation.x, rotation.y, rotation.z, rotation.w], (i * J + j) * 4);
    h[i * 3] = Math.sin(u * Math.PI * 2) * .08;
    h[i * 3 + 1] = .975 + Math.sin(u * Math.PI * 4) * .012;
    h[i * 3 + 2] = Math.cos(u * Math.PI * 2) * .018;
    r[i * 3] = .1; r[i * 3 + 1] = .2; r[i * 3 + 2] = .3;
    c.fill(128, i * 10, i * 10 + 10); k[i * 2] = k[i * 2 + 1] = 1;
  }
  lib.p = { q, h, r, c, k, g }; lib.src = { hipY: .975 };
  const clip = { name: 'Breathing Idle', frames: n, start: 0, duration: (n - 1) / 30, net: [0, 0, 0], mean: [0, 0] };
  lib.clips = new Map([[clip.name, clip]]); lib._idleBases = new Map();
  return { lib, clip };
}

const { lib, clip } = syntheticLibrary();
const sample = (t, seed = 1, options = {}) => lib.sample(clip, t, new Frame(), { seed, ...options });

// Channel values remain bounded and seeds change phase, not the amplitude.
for (const seed of [1, 2, 17]) {
  for (let t = 0; t < 40; t += .1) {
    const c = idleChannels(t, seed);
    assert(Math.abs(c.breath) <= 1.15 && Math.abs(c.shift) <= 1);
    for (const key of ['breathSlow', 'shift2', 'settle', 'micro']) assert(Math.abs(c[key]) <= 1);
    assert(c.breathsPerMinute > 14 && c.breathsPerMinute < 16);
  }
}
assert.notDeepEqual(idleChannels(1, 1), idleChannels(1, 2));

// Stabilisation is a one-time reference operation, not a per-frame spring.
const reference = new Frame();
reference.hip.set(2, 3, 4); reference.foot[0] = reference.foot[1] = 0;
stabilizeIdleFrame(reference, .975);
assert.deepEqual(reference.hip.toArray(), [0, .975, 0]);
assert.deepEqual(reference.foot, [1, 1]);
assert.equal(reference.idleWeight, 1);
assert(reference.curl.every(v => Math.abs(v - .3) < 1e-6), 'idle fingers should use the relaxed curl');
assert(reference.q[11].equals(reference.q[9]) && reference.q[12].equals(reference.q[10]), 'idle hands should inherit the forearm source frame');

// Sampling is deterministic, finite, normalized, and bounded over many cycles.
const first = sample(.37, 7), again = sample(.37, 7);
assert.deepEqual(snapshot(first), snapshot(again));
assert.notDeepEqual(snapshot(first), snapshot(sample(.37, 8)));
let maxX = 0, maxZ = 0, maxY = 0;
for (let t = 0; t < 40; t += .1) {
  const f = sample(t, 7);
  assert.deepEqual(f.foot, [1, 1]);
  for (const q of f.q) {
    for (const v of [q.x, q.y, q.z, q.w]) assert(Number.isFinite(v));
    close(q.length(), 1, 2e-5);
  }
  maxX = Math.max(maxX, Math.abs(f.hip.x)); maxZ = Math.max(maxZ, Math.abs(f.hip.z));
  maxY = Math.max(maxY, Math.abs(f.hip.y - .975));
}
assert(maxX <= .013 && maxZ <= .005 && maxY <= .003, { maxX, maxZ, maxY });

// Wrapping the 9.93 s capture does not wrap the procedural idle with it.
const wrappedA = sample(.2, 4), wrappedB = sample(.2 + clip.duration, 4);
assert.notDeepEqual(snapshot(wrappedA), snapshot(wrappedB));

// The opt-out used to build the relaxed reference retains the legacy relax()
// behavior; non-idle clips are completely unaffected by the new options.
const relaxed = sample(0, 1, { idle: false });
assert.notDeepEqual(snapshot(relaxed), snapshot(sample(0, 1)));
const walk = { ...clip, name: 'Walking' };
const walkA = lib.sample(walk, 1.2, new Frame()), walkB = lib.sample(walk, 1.2, new Frame(), { idle: false, seed: 99 });
assert.deepEqual(snapshot(walkA), snapshot(walkB));
assert.equal(first.idleWeight, 1, 'the stabilized standing idle carries its idle weight');
assert.equal(walkA.idleWeight, 0, 'non-idle clips never inherit idle splay suppression');

// Scratch-frame reuse and both kinds of blend preserve the correct priority.
const reused = new Frame();
lib.sample(clip, 0, reused); assert.equal(reused.idleWeight, 1);
lib.sample(walk, 1.2, reused); assert.equal(reused.idleWeight, 0, 'sampling a walk clears a previous idle flag');
const idleBlend = new Frame().copy(first).mix(walkA, .25);
close(idleBlend.idleWeight, .75);
const upperAction = new Frame().copy(first).mix(walkA, .5, UPPER);
assert(Math.abs(upperAction.idleWeight - .5) <= 1e-7, 'an upper-body action must restore splay as it blends in');
const walkingUpper = new Frame().copy(walkA).mix(first, .5, UPPER);
assert(Math.abs(walkingUpper.idleWeight) <= 1e-7, 'an upper-body idle layer must not mark a walking frame as idle');
const idleUpper = new Frame().copy(first).mix(sample(1.1, 7), .5, UPPER);
assert(Math.abs(idleUpper.idleWeight - 1) <= 1e-7, 'two standing-idle frames remain standing idle');

// Direct layer use is also stateless: sampling the same time after another
// sample cannot accumulate rotations or drift in the cached reference.
const base = lib._idleBases.get(clip);
const directA = new Frame(); lib.sample(clip, 2.1, directA, { seed: 3 });
const directB = new Frame(); lib.sample(clip, 8.7, directB, { seed: 3 });
const directC = new Frame(); lib.sample(clip, 2.1, directC, { seed: 3 });
assert.deepEqual(snapshot(directA), snapshot(directC));
assert(base && directA.q.every((q, i) => q.length() > 0 && base.q[i].length() > 0));

console.log('idle motion: all assertions passed');
