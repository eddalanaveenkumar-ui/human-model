import assert from 'node:assert/strict';
import { textToVisemes, normalizePhoneme, VISEME_LIBRARY } from '../src/human/Visemes.js';
import { FacialAnimation, deformTonguePoint, constrainTonguePoint, toothSurfaceTriangles, toothCollisionSurface, closedComponentSignedDistance } from '../src/human/FacialAnimation.js';
import { BufferAttribute, BufferGeometry, Vector3 } from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { Topology } from '../src/human/topology.js';
import { createFacialUniforms, updateFacialUniforms } from '../src/human/FacialShader.js';
import { Q4, V3, rotX, rotY } from '../src/core/math.js';
import { Rig } from '../src/human/Rig.js';
import { buildRigidOralMesh, applyRigidOffset, LOWER_ARCH_CLEARANCE, canDriveFacialBone, canCorrectFacialBone } from '../src/human/FacialAnatomy.js';

// Text and explicit phoneme input share the same timeline representation.
const words = textToVisemes('Good morning.');
assert(words.length > 5);
assert(words.every(v => v.duration > 0 && v.end > v.start));
const explicit = textToVisemes('/a/ /i/ /p/');
assert.deepEqual(explicit.map(v => v.phoneme), ['a', 'i', 'p']);
assert.equal(normalizePhoneme('HH'), 'h');
assert.equal(normalizePhoneme('θ'), 'th');
for (const p of ['a', 'ae', 'i', 'e', 'o', 'u', 'w', 'sh', 'p', 'b', 'm', 'f', 'v', 't', 'd', 'n', 'l', 'th', 's', 'z', 'r', 'k', 'g', 'ng']) assert(VISEME_LIBRARY[p], `missing viseme ${p}`);

// A following rounded vowel anticipates into a preceding plosive.
const co = new FacialAnimation(null, null, { seed: 7 });
co.setText([{ phoneme: 'p', start: 0, duration: .10 }, { phoneme: 'u', start: .10, duration: .20 }]);
const anticipated = co._targetAt(.07, co.target);
assert(anticipated.round > .2, 'rounded vowel should coarticulate into /p/');

// The jaw is spring-damped, bounded, and settles after speech stops.
const speech = new FacialAnimation(null, null, { seed: 4 });
speech.setText('/a/ /ae/ /i/ /u/');
let peak = 0;
for (let i = 0; i < 100; i++) { speech.update(1 / 60, true); peak = Math.max(peak, speech.state.jaw); }
assert(peak > .25 && peak <= 1.15, `jaw excursion outside anatomical bounds: ${peak}`);
speech.stop();
for (let i = 0; i < 180; i++) speech.update(1 / 60, false);
assert(speech.state.jaw < .03, 'jaw should settle back to rest');

// Seeded asymmetry stays within the requested 5–15% range when enabled.
const a = new FacialAnimation(null, null, { seed: 11, params: { asymmetry: .10 } });
const b = new FacialAnimation(null, null, { seed: 12, params: { asymmetry: .10 } });
a.update(1 / 60, false); b.update(1 / 60, false);
assert(Math.abs(a.state.asymL - a.state.asymR) > .001);
for (const e of [a, b]) for (const k of ['asymL', 'asymR']) assert(Math.abs(e.state[k] - 1) <= .1001);

// Extreme tongue targets remain finite and inside the oral clearance envelope.
const tongueState = { ...speech.state, jaw: 1, press: 1, labiodental: 1, tongueTip: 1, tongueDorsum: 1, tongueProtrude: 1, tongueGroove: 1 };
for (const z of [.65, .8, 1.0, 1.2, 1.4]) for (const y of [6.2, 6.5, 6.7, 7.2]) {
  const p = [0, y, z]; deformTonguePoint(p, tongueState, { tongueMobility: 1.5, collisionClearance: .0012 });
  assert(p.every(Number.isFinite));
  assert(p[1] <= 6.73, 'tongue crossed the palate envelope');
  assert(p[1] >= 6.28, 'tongue crossed the floor-of-mouth envelope');
}
const sealed = constrainTonguePoint([0, 6.55, 2], { jaw: 0, round: 0, press: 1, labiodental: 0 }, { collisionClearance: .0012 });
assert(sealed[2] <= 1.4001, 'sealed lips did not constrain tongue protrusion');

// Uniform packing and additive rig transforms are usable by the render path.
const uniforms = createFacialUniforms(); updateFacialUniforms(uniforms, speech.state, speech.params);
assert.equal(uniforms.uFaceJaw.value.x, speech.state.jaw);
assert.equal(uniforms.uFaceMisc.value.w, speech.params.collisionClearance * 10);
const rig = Object.create(Rig.prototype); rig.bi = { jaw: 2 }; rig.faceQ = new Map(); rig.faceT = new Map();
rig.addFaceRotation('jaw', Q4()); rig.setFaceTranslation('jaw', V3(.001, -.002, .003));
assert(rig.faceQ.has(2) && rig.faceT.has(2));
assert.deepEqual(rig.faceT.get(2).toArray(), [.001, -.002, .003]);

// Rest is a hard invariant: an authored tongue vertex must not be pushed by its
// collision proxy, even when it is close to a tooth.
const neutralPoint = [0, 6.65, 1.10], neutralCopy = neutralPoint.slice();
const neutralProxy = { point: [0, 6.64, 1.10], normal: [0, 1, 0], rest: .01, restPoint: neutralPoint };
constrainTonguePoint(neutralPoint, { jaw: 0, press: 0, labiodental: 0 }, { proxy: neutralProxy, collisionClearance: .0012 });
assert.deepEqual(neutralPoint, neutralCopy, 'neutral tongue point moved during collision solving');

// Zero mobility disables both articulated tongue state and jaw-driven flattening.
const disabledPoint = [0, 6.60, 1.10], disabledCopy = disabledPoint.slice();
deformTonguePoint(disabledPoint, { jaw: 1, tongueDorsum: 1, tongueTip: 1 }, { tongueMobility: 0, articulateOnly: true });
assert.deepEqual(disabledPoint, disabledCopy, 'zero mobility did not disable raw tongue articulation');
const scaledStatePoint = [0, 6.60, 1.10], scaledStateCopy = scaledStatePoint.slice();
deformTonguePoint(scaledStatePoint, { jaw: 1, tongueDorsum: 0, tongueTip: 0 }, { tongueMobility: 1, jawMobility: 0, stateScaled: true, articulateOnly: true });
assert.deepEqual(scaledStatePoint, scaledStateCopy, 'zero mobility did not disable jaw-driven tongue flattening');

// Partial anatomical states and the zero-asymmetry setting remain finite.
const partial = [0, 6.60, 1.10]; deformTonguePoint(partial, { tongueTip: 1 }, { tongueMobility: 1 });
assert(partial.every(Number.isFinite), 'partial tongue state produced NaN');
const noAsymmetry = new FacialAnimation(null, null, { params: { asymmetry: 0 } });
noAsymmetry.update(1 / 60, false);
assert(Number.isFinite(noAsymmetry.state.lateral), 'zero asymmetry produced NaN');

// An open tooth is capped for collision only. The test uses a small open cube
// beside a larger gum component, matching the asset's connected-component layout.
{
  const quads = [], quadsUV = [], uv = [];
  const quad = (a, b, c, d) => { quads.push(a, b, c, d); for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]]) { quadsUV.push(uv.length / 2); uv.push(u, v); } };
  for (let y = 0; y < 7; y++) for (let x = 0; x < 3; x++) { const a = y * 4 + x; quad(a, a + 1, a + 5, a + 4); }
  const tooth = [32, 33, 34, 35, 36, 37, 38, 39];
  // Five cube faces; the bottom is deliberately open.
  quad(...[tooth[4], tooth[5], tooth[6], tooth[7]]); quad(...[tooth[0], tooth[1], tooth[5], tooth[4]]);
  quad(...[tooth[1], tooth[2], tooth[6], tooth[5]]); quad(...[tooth[2], tooth[3], tooth[7], tooth[6]]); quad(...[tooth[3], tooth[0], tooth[4], tooth[7]]);
  const T = new Topology(quads, quadsUV, uv, false), surface = toothSurfaceTriangles(T), closed = toothCollisionSurface(T);
  // Every quad corner has its own UV, so render indices deliberately exceed nP.
  // Both public collision helpers must nevertheless use the compact position domain.
  assert(surface.length > 0 && [...surface].every(i => i < T.nP), 'tooth surface mixed UV render indices with compact positions');
  assert([...closed.tris].every(i => i < closed.vertexCount), 'tooth collision index is outside its compact vertex array');
  assert.equal(closed.caps.length, 1); assert.equal(closed.unclosedLoops, 0); assert.equal(closed.vertexCount, T.nP + 1);
  const edges = new Map();
  for (let t = 0; t < closed.tris.length; t += 3) for (const [a, b] of [[closed.tris[t], closed.tris[t + 1]], [closed.tris[t + 1], closed.tris[t + 2]], [closed.tris[t + 2], closed.tris[t]]]) {
    const key = a < b ? a + ',' + b : b + ',' + a, e = edges.get(key) || { count: 0, direction: 0 }; e.count++; e.direction += a < b ? 1 : -1; edges.set(key, e);
  }
  assert([...edges.values()].every(e => e.count === 2 && e.direction === 0), 'tooth collision cap is not watertight and consistently wound');
}

// Closed-component signed clearance must not borrow a normal from a different
// disconnected tooth. Two cubes also exercise indirect-BVH triangle ownership.
{
  const cube = [
    [-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1],
    [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1],
  ];
  const faces = [
    [4, 5, 6], [4, 6, 7], [1, 0, 3], [1, 3, 2],
    [0, 4, 7], [0, 7, 3], [5, 1, 2], [5, 2, 6],
    [0, 1, 5], [0, 5, 4], [3, 7, 6], [3, 6, 2],
  ];
  const positions = new Float32Array(16 * 3), tris = [], components = [];
  for (let i = 0; i < 8; i++) for (let k = 0; k < 3; k++) { positions[i * 3 + k] = cube[i][k]; positions[(i + 8) * 3 + k] = cube[i][k] + (k === 0 ? 5 : 0); }
  // Alternate the two components in the index array. Public BVH hit IDs refer to
  // these original triangle positions, so component metadata must do the same.
  for (let i = 0; i < faces.length; i++) {
    tris.push(...faces[i], ...faces[i].map(v => v + 8)); components.push(0, 8);
  }
  const bounds = new Map();
  for (const [root, offset] of [[0, 0], [8, 8]]) {
    const b = { root, minX: Infinity, minY: Infinity, minZ: Infinity, maxX: -Infinity, maxY: -Infinity, maxZ: -Infinity };
    for (let i = offset; i < offset + 8; i++) for (let k = 0; k < 3; k++) { const v = positions[i * 3 + k], min = k === 0 ? 'minX' : k === 1 ? 'minY' : 'minZ', max = k === 0 ? 'maxX' : k === 1 ? 'maxY' : 'maxZ'; b[min] = Math.min(b[min], v); b[max] = Math.max(b[max], v); }
    bounds.set(root, b);
  }
  const geometry = new BufferGeometry(); geometry.setAttribute('position', new BufferAttribute(positions, 3)); geometry.setIndex(new BufferAttribute(Uint32Array.from(tris), 1));
  const bvh = new MeshBVH(geometry, { indirect: true }), componentsArray = Uint32Array.from(components);
  const query = (x, y, z) => closedComponentSignedDistance(bvh, new Vector3(x, y, z), componentsArray, bounds);
  const insideFirst = query(0, 0, 0), outside = query(0, 0, 2), insideSecond = query(5, 0, 0), between = query(2.5, 0, 0);
  const nearSecond = query(3.9, 0, 0), edgeFirst = query(-2, -2, -.75);
  assert(insideFirst.inside && Math.abs(insideFirst.signed + 1) < 1e-6, 'inside first tooth was not negatively signed');
  assert(!outside.inside && Math.abs(outside.signed - 1) < 1e-6, 'outside tooth was not positively signed');
  assert(insideSecond.inside && Math.abs(insideSecond.signed + 1) < 1e-6, 'second disconnected tooth was not recognized');
  assert(!between.inside && Math.abs(between.signed - 1.5) < 1e-6, 'between-tooth point borrowed a tooth normal');
  assert(!nearSecond.inside && Math.abs(nearSecond.signed - .1) < 1e-6, 'near-second-tooth clearance was incorrect');
  assert.equal(componentsArray[nearSecond.triangleIndex], 8, 'closest-point ID changed second-tooth ownership');
  assert.equal(componentsArray[edgeFirst.triangleIndex], 0, 'closest-point ID changed first-tooth ownership at an edge');
  assert.equal(insideFirst.triangleIndex >= 0 && componentsArray[insideFirst.triangleIndex], 0, 'indirect closest-point ID changed first-tooth ownership');
  assert.equal(insideSecond.triangleIndex >= 0 && componentsArray[insideSecond.triangleIndex], 8, 'indirect closest-point ID changed second-tooth ownership');
}

// Rigid anatomy policy: the mandible has authored TMJ/expression units, while
// cranial and body joints are never facial corrective controls.
assert(canDriveFacialBone('jaw', 'JawDrop', 1));
assert(canDriveFacialBone('jaw', 'ChinDown', .5));
assert(!canDriveFacialBone('jaw', 'LeftBrowDown', 1));
assert(!canDriveFacialBone('head', 'JawDrop', 1));
assert(canCorrectFacialBone('tongue00'));
assert(canCorrectFacialBone('jaw'));
assert(!canCorrectFacialBone('head'));
assert(!canCorrectFacialBone('neck03'));

// A mixed-arch gum patch is split into single-bone triangles. The large gum
// component is excluded from tooth caps without hiding the small tooth patches.
{
  const head = 0, jaw = 1, n = 21;
  const core = { skinIndex: new Uint16Array(n * 4), skinWeight: new Uint16Array(n * 4) };
  for (let i = 0; i < n; i++) {
    core.skinIndex[i * 4] = i < 2 || i >= 9 && i < 13 || i >= 17 ? head : jaw;
    core.skinWeight[i * 4] = 65535;
  }
  const quads = [0, 1, 4, 3, 1, 2, 5, 4, 3, 4, 7, 6, 4, 5, 8, 7, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20];
  const refs = new Uint16Array(n * 3), w = new Float32Array(n * 3), off = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { refs[i * 3] = refs[i * 3 + 1] = refs[i * 3 + 2] = i; w[i * 3] = 1; }
  const pack = { refs, w, off, quads: Uint16Array.from(quads), quadsUV: Uint16Array.from({ length: quads.length }, (_, i) => i % 4), uv: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), meta: { scale: { x: [0, 1, 1], y: [0, 1, 1], z: [0, 1, 1] } } };
  const { topo, bind } = buildRigidOralMesh(pack, core, { head, jaw });
  for (let f = 0; f < topo.nF; f++) {
    let bone = -1;
    for (let k = 0; k < 4; k++) { const b = topo.rigidBone[topo.q[f * 4 + k]]; if (bone < 0) bone = b; assert.equal(b, bone, `mixed rigid arch in face ${f}`); }
  }
  for (let i = 0; i < topo.nV; i++) assert.equal(topo.oralGum[i], bind.source[topo.used[i]] < 9 ? 1 : 0);
  let lower = 0;
  for (let i = 0; i < bind.rigidBone.length; i++) {
    const expected = bind.rigidBone[i] === jaw ? -LOWER_ARCH_CLEARANCE : 0;
    assert(Math.abs(bind.rigidOffset[i * 3 + 1] - expected) < 1e-9);
    if (expected) lower++;
  }
  assert(lower > 0);
  const freshOffset = () => { const out = new Float32Array(bind.refs.length); applyRigidOffset({ rigidOffset: bind.rigidOffset }, out); return out; };
  assert.deepEqual(freshOffset(), freshOffset(), 'fresh morph buffers must receive the same single offset');
}

// Emotional posture is a temporary FK layer over fresh major-joint rotations.
// It must inherit neck rotation into the head and must not accumulate on compute().
{
  const rig = Object.create(Rig.prototype);
  rig.m = { bones: [{ name: 'root' }, { name: 'neck03' }, { name: 'head' }], heads: [V3(), V3(0, 1, 0), V3(0, 2, 0)], parent: [-1, 0, 1] };
  rig.bi = { root: 0, neck03: 1, head: 2 }; rig.n = 3;
  rig.q = Array.from({ length: 21 }, () => Q4()); rig.wq = Array.from({ length: 3 }, () => Q4()); rig.wp = Array.from({ length: 3 }, () => V3());
  rig.P0 = V3(); rig.pelvisPos = V3(); rig.faceQ = new Map(); rig.faceT = new Map(); rig.softOff = {}; rig.corr = {}; rig.posture = {};
  rig._map = []; rig._map[1] = out => out.copy(rig.q[3]); rig._map[2] = out => out.copy(rig.q[4]);
  const baseNeck = rotY(.2), baseHead = rotX(.1); rig.q[3].copy(baseNeck); rig.q[4].copy(baseHead);
  const close = (a, b) => { for (const k of ['x', 'y', 'z', 'w']) assert(Math.abs(a[k] - b[k]) < 1e-6); };
  rig.setPosture({ neckYaw: .3, headYaw: .5 }); rig.compute();
  const expectedNeck = baseNeck.clone().multiply(rotY(.3));
  const relative = baseNeck.clone().invert().multiply(baseHead);
  const expectedHead = expectedNeck.clone().multiply(relative).multiply(rotY(.5));
  close(rig.wq[1], expectedNeck); close(rig.wq[2], expectedHead); close(rig.q[3], baseNeck); close(rig.q[4], baseHead);
  const posted = rig.wq[2].clone(); rig.compute(); close(rig.wq[2], posted); close(rig.q[3], baseNeck); close(rig.q[4], baseHead);
  rig.setPosture(); rig.compute(); close(rig.wq[1], baseNeck); close(rig.wq[2], baseHead);
}

// Jaw-only poses must invalidate oral collision even when the tongue cage is
// unchanged. A no-cap topology keeps this a small unit test of cache policy.
{
  const makeTopology = () => new Topology([0, 1, 2, 3], [0, 1, 2, 3], [0, 0, 1, 0, 1, 1, 0, 1], false);
  const part = { topo: makeTopology(), base: new Float32Array(12), pos: new Float32Array(12) };
  const teeth = { topo: makeTopology(), pos: new Float32Array(12) };
  const skin = { M: new Float32Array(12) }; let updates = 0;
  const animation = Object.create(FacialAnimation.prototype);
  Object.assign(animation, {
    model: { parts: new Map([['tongue', part], ['teeth', teeth]]), bones: [] },
    rig: { faceQ: new Map(), faceT: new Map() }, skin,
    collision: { vertices: 4, corrections: 0 }, params: { collisionClearance: .0012 },
    _updateTongue: () => { updates++; },
  });
  animation.resolveOralCollision();
  skin.M[0] = .25; // only the jaw/skinning pose changed
  animation.resolveOralCollision();
  assert.equal(updates, 1, 'jaw-only skinning change was skipped by the tongue-delta guard');
  const matrices = animation._oralSolve.matrices.slice(); animation.resolveOralCollision();
  assert.equal(updates, 1, 'unchanged oral input should reuse the cached solve');
  assert.deepEqual(animation._oralSolve.matrices, matrices);
}

console.log('Facial animation tests passed:', { words: words.length, peakJaw: +peak.toFixed(3), tongueConstraints: 'ok', rigidAnatomy: 'ok', postureFK: 'ok', oralPoseCache: 'ok' });
