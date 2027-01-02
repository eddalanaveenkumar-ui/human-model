// A small, deterministic idle layer for the standing mocap pose.
// The captured clip supplies the relaxed upper-body reference. Its large
// weight-transfer cycle is deliberately not used as the standing idle: people
// breathe and shift their weight on different, non-repeating-feeling rhythms.
import { V3, Q4, clamp } from '../core/math.js';

const TAU = Math.PI * 2;
const X = V3(1, 0, 0), Y = V3(0, 1, 0), Z = V3(0, 0, 1);
const wave = (t, period, phase = 0) => Math.sin(t * TAU / period + phase);
const finite = (v, fallback = 0) => Number.isFinite(+v) ? +v : fallback;

/** Independent, slow channels. Periods are intentionally not harmonics of the
 * 9.93 s source clip, so wrapping that clip cannot make the idle visibly repeat. */
export function idleChannels(time = 0, seed = 1) {
  const t = finite(time), s = finite(seed, 1), p = s * 2.399963229728653;
  const breathPhase = t * TAU / 4.15 + p;
  // A little second harmonic makes inhale/exhale uneven instead of a metronome.
  const breath = clamp(Math.sin(breathPhase) + .14 * Math.sin(breathPhase * 2 + .35), -1.15, 1.15);
  const breathSlow = wave(t, 5.37, p * .71 + 1.2);
  const shift = clamp(.74 * wave(t, 6.9, p * .63) + .26 * wave(t, 11.7, p * 1.37 + .8), -1, 1);
  const shift2 = wave(t, 8.3, p * 1.91 + 2.1);
  const settle = wave(t, 17.3, p * .43);
  const micro = wave(t, 3.7, p * 2.2);
  return { breath, breathSlow, shift, shift2, settle, micro, breathsPerMinute: 60 / 4.15 };
}

const _delta = Q4();
function rotate(f, joints, axis, angle) {
  if (Math.abs(angle) < 1e-7) return;
  _delta.setFromAxisAngle(axis, angle);
  if (typeof joints === 'number') f.q[joints].premultiply(_delta);
  else for (const i of joints) f.q[i].premultiply(_delta);
}
// Major-joint quaternions are world-space. Rotating a chain keeps its
// descendants coherent; the spine/chest sets intentionally overlap.
const TORSO = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const ROOT_TORSO = [0, ...TORSO];
const CHEST = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const HEAD = [3, 4];
const DEG = Math.PI / 180;
export const IDLE_ARM_POSE = Object.freeze({ abduction: 6 * DEG, flexion: -2 * DEG, elbow: 10 * DEG, curl: .3 });
const axisAngle = (axis, angle) => Q4().setFromAxisAngle(axis, angle);

/** Write an explicit relaxed arm chain into the source-space idle reference.
 * The mocap frame is a ready stance, so its shoulder/elbow angles must not be
 * inherited. These are world-space rotations relative to the T-pose; the
 * opposite Z signs mirror the chain without reversing its anatomical axes. */
export function setNeutralArms(f, { preserveClavicles = false } = {}) {
  const chest = f.q[2];
  for (const [clav, uarm, farm, hand, k] of [[5, 7, 9, 11, 1], [6, 8, 10, 12, -1]]) {
    if (!preserveClavicles) f.q[clav].copy(chest);
    // Use the animated clavicle as the parent when it is supplied by the
    // breathing layer. The neutral angles are relative to that parent, so the
    // arms follow breathing without inheriting the mocap's ready stance.
    const s = f.q[clav].clone()
      .multiply(axisAngle(Z, k * IDLE_ARM_POSE.abduction))
      .multiply(axisAngle(X, -IDLE_ARM_POSE.flexion));
    f.q[uarm].copy(s).multiply(axisAngle(Z, -k * Math.PI / 2));
    f.q[farm].copy(s).multiply(axisAngle(X, -IDLE_ARM_POSE.elbow)).multiply(axisAngle(Z, -k * Math.PI / 2));
    // Copying the forearm source frame compensates for the small difference
    // between the hand and forearm rest axes in Retargeter.A. After retargeting
    // this gives aligned wrist/hand directions and palms facing the body.
    f.q[hand].copy(f.q[farm]);
  }
  f.curl.fill(IDLE_ARM_POSE.curl);
}

/** Stabilise the captured reference once. The source idle is a ready stance;
 * standing idle should have a quiet, nearly straight stance instead. */
export function stabilizeIdleFrame(f, sourceHipY) {
  for (let i = 13; i < 21; i++) f.q[i].slerp(_delta.identity(), .88);
  f.q[0].slerp(_delta.identity(), .35);
  f.hip.set(0, sourceHipY, 0);
  f.foot[0] = f.foot[1] = 1;
  f.idleWeight = 1;
  setNeutralArms(f);
  return f;
}

/** Blend the live clip towards the stable reference, then add only bounded
 * breathing, weight-shift and secondary motion. No persistent springs or
 * accumulated quaternions: every sample is reproducible from time and seed. */
export function applyIdleFrame(f, base, time, seed) {
  const c = idleChannels(time, seed);
  // Keep a trace of the recorded upper-body acting, but remove its broad hip
  // travel and large arm swings. Legs are almost entirely reference-driven;
  // FootIK remains the authority for world-space foot planting.
  for (let i = 0; i < 13; i++) f.q[i].slerp(base.q[i], .94);
  for (let i = 13; i < 21; i++) f.q[i].slerp(base.q[i], .98);
  for (let i = 0; i < 10; i++) f.curl[i] += (base.curl[i] - f.curl[i]) * .94;
  f.lr.lerp(base.lr, .94);
  f.hip.set(base.hip.x + c.shift * .012, base.hip.y + c.breath * .0018, base.hip.z + c.shift2 * .004);
  f.foot[0] = f.foot[1] = 1;

  // Pelvis and spine counter-rotate slightly. The legs are intentionally not
  // dragged around by the torso; the existing foot solver handles their reach.
  rotate(f, ROOT_TORSO, Z, -c.shift * .0045);
  rotate(f, TORSO, Z, c.shift * .0030 + c.breathSlow * .0012);
  rotate(f, TORSO, X, c.breath * .0018);
  // Chest/shoulder breathing is the main visible layer. The small secondary
  // waves keep the shoulders from moving as one mechanical unit.
  rotate(f, CHEST, X, -c.breath * .025 + c.breathSlow * .002);
  rotate(f, CHEST, Z, -c.shift * .0035 + c.settle * .0008);
  // The clavicles are procedural too. Copying the animated chest first keeps
  // the captured clavicle pose from leaking into the shoulder chain.
  f.q[5].copy(f.q[2]); f.q[6].copy(f.q[2]);
  rotate(f, 5, Z, -c.breath * .030 - c.breathSlow * .004 - c.shift * .0012);
  rotate(f, 6, Z, c.breath * .036 + c.breathSlow * .003 - c.shift * .0012);
  rotate(f, HEAD, X, c.breath * .0012);
  rotate(f, HEAD, Y, c.shift2 * .0018);
  rotate(f, HEAD, Z, -c.shift * .0018);
  // Reassert the neutral chain after the procedural torso/clavicle motion.
  // Otherwise the 6% live-mocap residue in the initial blend becomes a visible
  // ready stance, and the small arm follow-through can accumulate into it.
  f.idleWeight = 1;
  setNeutralArms(f, { preserveClavicles: true });
  // A tiny vertical settle accompanies weight transfer, never a bouncing root.
  f.hip.y += c.settle * .0007;
  return c;
}
