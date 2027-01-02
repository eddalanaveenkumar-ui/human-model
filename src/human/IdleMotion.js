// A small, deterministic idle layer for the standing mocap pose.
// The captured clip supplies the relaxed upper-body reference. Its large
// weight-transfer cycle is deliberately not used as the standing idle: people
// breathe and shift their weight on different, non-repeating-feeling rhythms.
import { Matrix4 } from 'three';
import { V3, Q4, clamp, DEG } from '../core/math.js';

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

/** Neutral hanging arms, in degrees from straight down: slightly out to the
 * side, upper arm a touch behind the shoulder, elbow softly bent. */
export const IDLE_ARMS = { out: 8, upperFwd: -8, forearmOut: 4, forearmFwd: 20 };

const _m = new Matrix4(), _n = new Matrix4(), _yaw = Q4();
/** World turn that takes a T-pose arm bone (along the side, palm down) to hang
 * along the given angles, with the palm facing the thigh. */
function hang(out, side, outDeg, fwdDeg) {
  const o = outDeg * DEG, w = fwdDeg * DEG;
  const along = V3(side * Math.sin(o), -Math.cos(o) * Math.cos(w), Math.cos(o) * Math.sin(w));
  const palm = V3(-side, 0, -.15);
  palm.addScaledVector(along, -palm.dot(along)).normalize();
  const from = V3(side, 0, 0), down = V3(0, -1, 0);
  _m.makeBasis(from, down, V3().crossVectors(from, down)).transpose();
  _n.makeBasis(along, palm, V3().crossVectors(along, palm)).multiply(_m);
  return out.setFromRotationMatrix(_n);
}

/** Replace the ready stance's raised arms (joints 7..12: upper arm, forearm,
 * hand, left then right) with relaxed ones that follow the chest's heading. */
function restArms(f) {
  const x = V3(1, 0, 0).applyQuaternion(f.q[2]);
  _yaw.setFromAxisAngle(Y, Math.atan2(-x.z, x.x));
  for (const [i, side] of [[0, 1], [1, -1]]) {
    hang(f.q[7 + i], side, IDLE_ARMS.out, IDLE_ARMS.upperFwd).premultiply(_yaw);
    hang(f.q[9 + i], side, IDLE_ARMS.forearmOut, IDLE_ARMS.forearmFwd).premultiply(_yaw);
    f.q[11 + i].copy(f.q[9 + i]); // straight wrist
  }
}

/** Stabilise the captured reference once. The source idle is a ready stance;
 * standing idle should have a quiet, nearly straight stance instead. */
export function stabilizeIdleFrame(f, sourceHipY) {
  for (let i = 13; i < 21; i++) f.q[i].slerp(_delta.identity(), .88);
  f.q[0].slerp(_delta.identity(), .35);
  restArms(f);
  f.hip.set(0, sourceHipY, 0);
  f.foot[0] = f.foot[1] = 1;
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
  rotate(f, 5, Z, -c.breath * .030 - c.breathSlow * .004 - c.shift * .0012);
  rotate(f, 6, Z, c.breath * .036 + c.breathSlow * .003 - c.shift * .0012);
  rotate(f, HEAD, X, c.breath * .0012);
  rotate(f, HEAD, Y, c.shift2 * .0018);
  rotate(f, HEAD, Z, -c.shift * .0018);
  // Restrained arm/forearm follow-through; action and hand IK still run after
  // this layer and retain their existing priority.
  rotate(f, 7, Z, -c.shift * .0008 - c.breath * .0006);
  rotate(f, 8, Z, c.shift * .0008 - c.breath * .0006);
  rotate(f, 9, X, c.micro * .0006);
  rotate(f, 10, X, -c.micro * .0006);
  // A tiny vertical settle accompanies weight transfer, never a bouncing root.
  f.hip.y += c.settle * .0007;
  return c;
}
