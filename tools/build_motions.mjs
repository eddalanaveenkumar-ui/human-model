// Converts a folder of Mixamo FBX clips (X Bot / Y Bot skeleton) into assets/motions.js.
//   node tools/build_motions.mjs <folder with the .fbx files> assets
// Every joint is stored as its world rotation away from the T-pose, so it can be put on any body shape at run time.
import fs from 'fs'; import path from 'path'; import zlib from 'zlib';
globalThis.window = globalThis; globalThis.self = globalThis; globalThis.document = { createElementNS: () => ({ addEventListener() { }, removeEventListener() { }, style: {} }) };
const T = await import('three'); const { FBXLoader } = await import('three/examples/jsm/loaders/FBXLoader.js');
const [dir, out] = process.argv.slice(2); const warn = console.warn; console.warn = () => { };

// same order as MAJOR in src/human/Rig.js
const BONES = ['Hips', 'Spine1', 'Spine2', 'Neck', 'Head', 'LeftShoulder', 'RightShoulder', 'LeftArm', 'RightArm', 'LeftForeArm', 'RightForeArm', 'LeftHand', 'RightHand', 'LeftUpLeg', 'RightUpLeg', 'LeftLeg', 'RightLeg', 'LeftFoot', 'RightFoot', 'LeftToeBase', 'RightToeBase'];
const FINGERS = ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky'], FPS = 30;
const load = f => { const b = fs.readFileSync(path.join(dir, f)); return new FBXLoader().parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.length), ''); };
const bonesOf = o => { const m = {}; o.traverse(x => { if (x.isBone) m[x.name.replace(/^mixamorig:?/, '')] ??= x; }); return m; };
const wp = b => b.getWorldPosition(new T.Vector3()), wq = b => b.getWorldQuaternion(new T.Quaternion());

const files = fs.readdirSync(dir).filter(f => /\.fbx$/i.test(f)).sort(); const restFile = files.find(f => /^(x|y) bot/i.test(f)); if (!restFile) throw new Error('A T-pose "X Bot.fbx" or "Y Bot.fbx" is needed next to the clips.');
const ro = load(restFile); ro.updateMatrixWorld(true); const RB = bonesOf(ro), rest = {}, restP = {}; for (const n in RB) { rest[n] = wq(RB[n]).invert(); restP[n] = wp(RB[n]); }
const hipC = restP.LeftUpLeg.clone().add(restP.RightUpLeg).multiplyScalar(.5), hipLocal = hipC.clone().sub(restP.Hips);
const seg = (a, b) => restP[b].clone().sub(restP[a]).multiplyScalar(.01).toArray();
const source = { hipY: hipC.y / 100, ankleY: restP.LeftFoot.y / 100, hipX: restP.LeftUpLeg.x / 100, thigh: seg('LeftUpLeg', 'LeftLeg'), shin: seg('LeftLeg', 'LeftFoot'), uarm: seg('LeftArm', 'LeftForeArm'), farm: seg('LeftForeArm', 'LeftHand'), shoulderX: restP.LeftArm.x / 100 };

const Q = [], H = [], C = [], K = [], G = [], R = [], clips = []; let frame0 = 0;
for (const f of files) { if (f === restFile) continue; const o = load(f), B = bonesOf(o), a = o.animations.reduce((x, y) => y.tracks.length > (x?.tracks.length ?? -1) ? y : x, null); if (!a?.tracks.length) { console.log('skipped, no animation:', f); continue; }
  const mx = new T.AnimationMixer(o); mx.clipAction(a).play(); const n = Math.max(2, Math.round(a.duration * FPS) + 1), prev = BONES.map(() => null), foot = { L: [], R: [] }, grip = []; const hs = [], yaws = [];
  for (let i = 0; i < n; i++) { mx.setTime(Math.min(i / FPS, a.duration - 1e-5)); o.updateMatrixWorld(true); const hq = wq(B.Hips).multiply(rest.Hips);
    BONES.forEach((b, j) => { const q = wq(B[b]).multiply(rest[b]).normalize(); if (prev[j] && prev[j].dot(q) < 0) q.set(-q.x, -q.y, -q.z, -q.w); prev[j] = q.clone(); Q.push(...q.toArray().map(v => Math.round(v * 32767))); });
    const h = hipLocal.clone().applyQuaternion(hq).add(wp(B.Hips)).multiplyScalar(.01); H.push(...h.toArray()); hs.push(h); const fw = new T.Vector3(0, 0, 1).applyQuaternion(hq); yaws.push(Math.atan2(fw.x, fw.z));
    // finger bend: how far the last joint has turned towards the palm, per finger
    for (const S of ['Left', 'Right']) { const hand = wq(B[S + 'Hand']).multiply(rest[S + 'Hand']).invert(); const k = S === 'Left' ? 1 : -1; for (const g of FINGERS) { let v = 0; if (g === 'Thumb') { const q = hand.clone().multiply(wq(B[S + 'HandThumb3']).multiply(rest[S + 'HandThumb3'])); v = 2 * Math.acos(Math.min(1, Math.abs(q.w))) / 1.5; } else for (let j = 1; j <= 3; j++) { const par = j === 1 ? S + 'Hand' : S + 'Hand' + g + (j - 1), nm = S + 'Hand' + g + j; const q = wq(B[par]).multiply(rest[par]).invert().multiply(wq(B[nm]).multiply(rest[nm])); let r = 2 * Math.atan2(-k * q.z, q.w); if (r > Math.PI) r -= 2 * Math.PI; if (r < -Math.PI) r += 2 * Math.PI; v += r / 4.3; } C.push(Math.round(Math.max(0, Math.min(1, v)) * 255)); } }
    // left wrist seen from the right hand, for two-handed weapons
    const rh = wq(B.RightHand).multiply(rest.RightHand).invert(); R.push(...wp(B.LeftHand).sub(wp(B.RightHand)).multiplyScalar(.01).applyQuaternion(rh).toArray());
    grip.push([wp(B.LeftHand), wp(B.RightHand), wp(B.LeftToeBase), wp(B.RightToeBase)].map(v => v.multiplyScalar(.01)));
    for (const [s, S] of [['L', 'Left'], ['R', 'Right']]) foot[s].push([wp(B[S + 'Foot']).multiplyScalar(.01), wp(B[S + 'ToeBase']).multiplyScalar(.01)]); }
  for (let i = 0; i < n; i++) for (const s of ['L', 'R']) { const [an, to] = foot[s][i]; K.push(Math.min(an.y - source.ankleY, to.y) < .035 ? 1 : 0); }
  // hands and feet that do not move in the world are holding on to something (walls, ladders, pool edge)
  for (let i = 0; i < n; i++) for (let j = 0; j < 4; j++) { const a = grip[Math.max(0, i - 1)][j], b = grip[Math.min(n - 1, i + 1)][j]; G.push(a.distanceTo(b) * FPS / (i && i < n - 1 ? 2 : 1) < .30 ? 1 : 0); }
  const net = hs[n - 1].clone().sub(hs[0]); let turn = 0; for (let i = 1; i < n; i++) turn += Math.atan2(Math.sin(yaws[i] - yaws[i - 1]), Math.cos(yaws[i] - yaws[i - 1]));
  const lo = Math.min(...hs.map(h => h.y)), hi = Math.max(...hs.map(h => h.y)); const loopErr = Math.max(...BONES.map((b, j) => { const z = (frame0 * BONES.length + j) * 4, e = ((frame0 + n - 1) * BONES.length + j) * 4; let d = 0; for (let k = 0; k < 4; k++) d += Q[z + k] * Q[e + k]; return 2 * Math.acos(Math.min(1, Math.abs(d) / 32767 ** 2)) * 57.3; }));
  clips.push({ name: f.replace(/\.fbx$/i, ''), start: frame0, frames: n, duration: +((n - 1) / FPS).toFixed(4), net: net.toArray().map(v => +v.toFixed(4)), turn: +turn.toFixed(4) }); frame0 += n;
  console.log(f.replace('.fbx', '').padEnd(28), `${((n - 1) / FPS).toFixed(2)}s net ${net.toArray().map(v => v.toFixed(2)).join(',').padEnd(18)} yaw0 ${(yaws[0] * 57.3).toFixed(0)} turn ${(turn * 57.3).toFixed(0)} y ${lo.toFixed(2)}..${hi.toFixed(2)} loopErr ${loopErr.toFixed(0)}°`); }

const arrays = { q: ['i2', new Int16Array(Q)], h: ['f4', new Float32Array(H)], r: ['f4', new Float32Array(R)], c: ['u1', new Uint8Array(C)], k: ['u1', new Uint8Array(K)], g: ['u1', new Uint8Array(G)] }; let off = 0; const head = { meta: { fps: FPS, joints: BONES.length, source, clips }, arrays: {} }, parts = [];
for (const k in arrays) { const [t, a] = arrays[k], b = Buffer.from(a.buffer, a.byteOffset, a.byteLength); head.arrays[k] = [t, off, a.length]; parts.push(b); off += b.length; const pad = (4 - off % 4) % 4; if (pad) { parts.push(Buffer.alloc(pad)); off += pad; } }
let js = Buffer.from(JSON.stringify(head)); const len = Buffer.alloc(4); len.writeUInt32LE(js.length); const z = zlib.deflateRawSync(Buffer.concat([len, js, ...parts]), { level: 9 });
fs.writeFileSync(path.join(out, 'motions.js'), `__HS__('motions','${z.toString('base64')}')`); console.log(`${clips.length} clips, ${frame0} frames, ${(z.length * 4 / 3 / 1024).toFixed(0)} KB`); console.warn = warn;
