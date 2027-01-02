// Co-speech body motion is a small additive layer, separate from the opt-in
// anatomical biomechanics controller. The director supplies normalized speech
// and gesture channels; this module turns them into bounded major-joint motion.
import { clamp, damp, ss } from '../core/math-lite.js';
import { rotX, rotY, rotZ } from '../core/math.js';
import { MID } from './Rig.js';

const finite = (v, fallback = 0) => Number.isFinite(+v) ? +v : fallback;
const BODY_KEYS = ['activity', 'energy', 'stress', 'liftL', 'liftR', 'twist', 'nod', 'sway', 'pulse'];
const blankBody = () => Object.fromEntries(BODY_KEYS.map(k => [k, 0]));

/** Sample normalized body channels without owning a clock or a skeleton.
 * Explicit active/upcoming gestures take precedence over the gentle automatic
 * gesture generated from speech energy. All angles are applied later in radians. */
export function sampleCoSpeechBody(raw = null, time = 0, options = {}) {
  if (!raw) return blankBody();
  const p = raw.prosody || raw, activity = clamp(finite(p.activity ?? raw.activity)), energy = clamp(finite(p.energy ?? raw.energy)), stress = clamp(finite(p.stress ?? raw.stress));
  const at = Number.isFinite(raw.time) ? raw.time : time, pulse = clamp(finite(raw.beatPulse ?? raw.pulse)), seed = finite(options.seed, 1);
  let explicitL = 0, explicitR = 0, direction = 0;
  const cues = [...(Array.isArray(raw.active) ? raw.active : []), ...(Array.isArray(raw.upcoming) ? raw.upcoming : [])];
  for (const g of cues) {
    const start = finite(g.at ?? g.time ?? g.start), duration = Math.max(.001, finite(g.duration, .35));
    const envelope = start > at ? 1 - ss(0, Math.max(.03, finite(options.lookahead, .08)), start - at)
      : 1 - ss(duration * .55, duration, at - start);
    if (envelope <= 0) continue;
    const side = g.side === 'left' || g.side === 'L' ? 'L' : g.side === 'right' || g.side === 'R' ? 'R' : null;
    const dir = finite(g.direction ?? g.turn ?? (side === 'L' ? -1 : side === 'R' ? 1 : 0));
    const amount = clamp(finite(g.lift ?? g.elevation ?? g.amount, .65), 0, 1) * envelope;
    if (side === 'L' || !side && dir < 0) explicitL += amount;
    else if (side === 'R' || !side && dir >= 0) explicitR += amount;
    direction += dir * envelope;
  }
  // A slow alternating lift keeps ordinary text speaking alive without turning
  // every phoneme into a large arm movement. Explicit gestures add to this base.
  const autoSide = Math.sin(at * 2.35 + seed * 1.7) >= 0 ? 1 : -1;
  const wave = Math.max(0, Math.sin(at * 6.1 + seed * .9));
  const automatic = activity * (.50 + .50 * energy + .18 * stress) * (.55 + .45 * wave);
  const twist = clamp(direction * .75 + activity * .18 * Math.sin(at * 2.1 + seed), -1, 1);
  const nod = clamp((stress * .45 + energy * .25) * Math.sin(at * 5.4 + seed) + pulse * .35, -1, 1);
  const sway = clamp(twist * .28 + activity * .12 * Math.sin(at * 1.7 + seed), -1, 1);
  // A semantic gesture remains visible in a short gap between phonemes. Its
  // activity drives the same bounded layer even when prosody is momentarily zero.
  const gestureActivity = clamp(Math.max(explicitL + explicitR, Math.abs(direction)), 0, 1);
  return {
    activity: clamp(Math.max(activity, gestureActivity)), energy, stress, pulse,
    liftL: clamp(explicitL + automatic * (autoSide < 0 ? 1 : .16), 0, 1.2),
    liftR: clamp(explicitR + automatic * (autoSide > 0 ? 1 : .16), 0, 1.2),
    twist, nod, sway,
  };
}

/** Temporal smoothing is shared by the full controller and lightweight NPCs. */
export class CoSpeechBody {
  constructor(options = {}) { this.seed = finite(options.seed, 1); this.time = 0; this.state = blankBody(); }
  reset() { this.time = 0; this.state = blankBody(); return this; }
  setSeed(seed) { this.seed = finite(seed, 1); return this; }
  update(dt, raw = null, active = true) {
    dt = clamp(finite(dt), 0, .1);
    const time = raw && Number.isFinite(raw.time) ? raw.time : this.time + dt;
    this.time = time;
    const target = active && raw ? sampleCoSpeechBody(raw, time, { seed: this.seed }) : blankBody();
    const rates = { activity: 10, energy: 8, stress: 8, liftL: 7, liftR: 7, twist: 8, nod: 10, sway: 7, pulse: 18 };
    for (const k of BODY_KEYS) this.state[k] = damp(this.state[k], target[k], rates[k], dt);
    return this.state;
  }
  snapshot() { return { ...this.state }; }
}

/** Apply the layer to freshly evaluated major-joint quaternions. No leg or
 * pelvis channel is touched. Hand IK, action/locomotion/combat clips and authored
 * poses suppress arms; a breathing-idle mocap clip remains the base and receives
 * only a reduced additive upper-body offset. */
export function applyCoSpeechBody(rig, body, options = {}) {
  if (!rig?.q || !body) return false;
  const activity = clamp(finite(body.activity)), motion = !!options.motion, ik = !!options.ik;
  if (activity < .001) return false;
  const torso = activity * (motion ? .72 : 1), arms = activity * (ik || options.armPriority ? 0 : motion ? .90 : 1);
  const twist = clamp(finite(body.twist), -1, 1) * torso, nod = clamp(finite(body.nod), -1, 1) * torso, sway = clamp(finite(body.sway), -1, 1) * torso;
  const pre = (i, q) => { if (rig.q[i]) rig.q[i].premultiply(q); };
  pre(MID.spine, rotY(twist * .025));
  pre(MID.chest, rotY(twist * .090).multiply(rotX(nod * .022)).multiply(rotZ(sway * .022)));
  pre(MID.neck, rotY(twist * .030).multiply(rotX(nod * .022)));
  pre(MID.head, rotX(nod * .045).multiply(rotY(twist * .025)).multiply(rotZ(sway * .025)));
  for (const s of ['L', 'R']) {
    const lift = clamp(finite(body['lift' + s]), 0, 1.2) * arms;
    if (lift < .001) continue;
    const k = s === 'L' ? 1 : -1;
    pre(MID['clav' + s], rotZ(k * lift * .18));
    pre(MID['uarm' + s], rotZ(k * lift * .85).multiply(rotX(-lift * .38)));
    if (rig.q[MID['farm' + s]]) rig.q[MID['farm' + s]].multiply(rotX(-lift * .48));
  }
  return true;
}
