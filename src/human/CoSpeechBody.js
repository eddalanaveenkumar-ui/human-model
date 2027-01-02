// Co-speech body motion is a small additive layer, separate from the opt-in
// anatomical biomechanics controller. The director supplies normalized speech
// and gesture channels; this module turns them into bounded major-joint motion.
import { clamp, damp, ss } from '../core/math-lite.js';
import { Q4, rotX, rotY, rotZ } from '../core/math.js';
import { MID } from './Rig.js';

const finite = (v, fallback = 0) => Number.isFinite(+v) ? +v : fallback;
const BODY_KEYS = ['activity', 'energy', 'stress', 'liftL', 'liftR', 'twist', 'nod', 'sway', 'pulse'];
const GESTURE_PERIOD = 2.8;
const blankBody = () => Object.fromEntries(BODY_KEYS.map(k => [k, 0]));

/** Sample normalized body channels without owning a clock or a skeleton.
 * Explicit active/upcoming gestures take precedence over the gentle automatic
 * gesture generated from speech energy. Automatic gestures use complete phrases
 * with a rest/retraction interval, rather than switching arms on a sign flip. */
export function sampleCoSpeechBody(raw = null, time = 0, options = {}) {
  if (!raw) return blankBody();
  const p = raw.prosody || raw, activity = clamp(finite(p.activity ?? raw.activity)), energy = clamp(finite(p.energy ?? raw.energy)), stress = clamp(finite(p.stress ?? raw.stress));
  const at = Number.isFinite(raw.time) ? raw.time : time, gestureTime = Number.isFinite(options.gestureTime) ? options.gestureTime : at;
  const pulse = clamp(finite(raw.beatPulse ?? raw.pulse)), seed = finite(options.seed, 1);
  let explicitL = 0, explicitR = 0, direction = 0;
  const cues = [...(Array.isArray(raw.active) ? raw.active : []), ...(Array.isArray(raw.upcoming) ? raw.upcoming : [])];
  const lead = Math.max(.03, finite(options.lookahead, .08));
  for (const g of cues) {
    const start = finite(g.at ?? g.time ?? g.start), duration = Math.max(.001, finite(g.duration, .35));
    // The same curve serves upcoming and active cues. When a cue is sampled
    // before its start, this supplies the same preparation interval as the
    // director's upcoming-cue path.
    const envelope = ss(start - lead, start, at) * (1 - ss(start + duration * .55, start + duration, at));
    if (envelope <= 0) continue;
    const side = g.side === 'left' || g.side === 'L' ? 'L' : g.side === 'right' || g.side === 'R' ? 'R' : null;
    const dir = finite(g.direction ?? g.turn ?? (side === 'L' ? -1 : side === 'R' ? 1 : 0));
    const amount = clamp(finite(g.lift ?? g.elevation ?? g.amount, .65), 0, 1) * envelope;
    if (side === 'L' || !side && dir < 0) explicitL += amount;
    else if (side === 'R' || !side && dir >= 0) explicitR += amount;
    direction += dir * envelope;
  }

  // A gesture phrase has a preparation, a stroke, and a retraction. The phase
  // wraps at zero amplitude, so looping speech cannot snap the arms back.
  const cycle = gestureTime / GESTURE_PERIOD + seed * .137, phraseIndex = Math.floor(cycle), phase = cycle - phraseIndex;
  const phrase = ss(0, .26, phase) * (1 - ss(.60, 1, phase));
  // Alternate the dominant hand from phrase to phrase. Both weights meet at a
  // low value during the rest/retraction interval, so the handoff is continuous
  // without making both arms perform the same broad stroke.
  const sideWave = (phraseIndex % 2 === 0 ? 1 : -1) * Math.sin(Math.PI * phase);
  const sideL = ss(-.10, .85, sideWave), sideR = ss(-.10, .85, -sideWave);
  const speechActive = raw.playing === true || activity > 0;
  // Phoneme activity is deliberately binary in the speech director. Using it
  // directly here makes both arms pump at every word boundary. A playing
  // speech sample has a continuous envelope; the per-channel damping in the
  // controller smooths energy/stress without quantizing the gesture itself.
  const speechDrive = speechActive ? (raw.playing === true ? 1 : Math.max(activity, .38)) : 0;
  const emphasis = .46 + .20 * energy + .08 * stress;
  const automatic = speechDrive * emphasis * phrase;
  const bodyWave = speechDrive * phrase;
  const twist = clamp(direction * .70 + bodyWave * .12 * Math.sin(gestureTime * 1.35 + seed), -1, 1);
  const nod = clamp(bodyWave * (stress * .25 + energy * .15) * Math.sin(gestureTime * 3.1 + seed) + pulse * .22, -1, 1);
  const sway = clamp(twist * .22 + bodyWave * .08 * Math.sin(gestureTime * 1.1 + seed), -1, 1);
  // A semantic gesture remains visible in a short gap between phonemes. Its
  // activity drives the same bounded layer even when prosody is momentarily zero.
  const gestureActivity = clamp(Math.max(explicitL + explicitR, Math.abs(direction)), 0, 1);
  return {
    activity: clamp(Math.max(gestureActivity, automatic, speechActive ? .18 * phrase : activity)), energy, stress, pulse,
    liftL: clamp(explicitL + automatic * (.04 + .96 * sideL), 0, 1.2),
    liftR: clamp(explicitR + automatic * (.04 + .96 * sideR), 0, 1.2),
    twist, nod, sway,
  };
}

/** Temporal smoothing is shared by the full controller and lightweight NPCs.
 * Exponential damping avoids velocity jumps and, unlike a velocity-retaining
 * spring, cannot carry a gesture forward after speech and IK have stopped. */
export class CoSpeechBody {
  constructor(options = {}) {
    this.seed = finite(options.seed, 1); this.time = 0;
    // Start at the phrase's zero-amplitude rest point, even when the seed
    // offsets the phase used by the pure sampler.
    this.gestureTime = -this.seed * .137 * GESTURE_PERIOD;
    this.state = blankBody(); this.prosody = { activity: 0, energy: 0, stress: 0, pulse: 0 };
  }
  reset() { this.time = 0; this.gestureTime = -this.seed * .137 * GESTURE_PERIOD; this.state = blankBody(); this.prosody = { activity: 0, energy: 0, stress: 0, pulse: 0 }; return this; }
  setSeed(seed) { this.seed = finite(seed, 1); return this; }
  update(dt, raw = null, active = true) {
    dt = clamp(finite(dt), 0, .1);
    const time = raw && Number.isFinite(raw.time) ? raw.time : this.time + dt;
    this.time = time;
    const source = active && raw ? raw : null;
    // Do not let an idle NPC or a stopped speech clip accumulate a gesture
    // phase. Resume at the next phrase's rest point instead of mid-stroke.
    this.gestureTime = source ? this.gestureTime + dt : -this.seed * .137 * GESTURE_PERIOD;
    // Speech prosody changes at phoneme boundaries. Smooth that input before
    // constructing the gesture so a word gap is a phrase rest, not a new arm
    // stroke. Explicit cue timing remains untouched in the raw sample.
    const p = source?.prosody || source || {};
    this.prosody.activity = damp(this.prosody.activity, finite(p.activity), 12, dt);
    this.prosody.energy = damp(this.prosody.energy, finite(p.energy), 6, dt);
    this.prosody.stress = damp(this.prosody.stress, finite(p.stress), 6, dt);
    this.prosody.pulse = damp(this.prosody.pulse, finite(source?.beatPulse ?? source?.pulse), 18, dt);
    const target = source ? sampleCoSpeechBody({ ...source, prosody: { ...(source.prosody || {}), activity: this.prosody.activity, energy: this.prosody.energy, stress: this.prosody.stress }, beatPulse: this.prosody.pulse }, time, { seed: this.seed, gestureTime: this.gestureTime, lookahead: raw.lookahead }) : blankBody();
    const rates = { activity: 8, energy: 6, stress: 6, liftL: 4.5, liftR: 4.5, twist: 7, nod: 8, sway: 6, pulse: 14 };
    for (const k of BODY_KEYS) this.state[k] = damp(this.state[k], target[k], rates[k], dt);
    return this.state;
  }
  snapshot() { return { ...this.state }; }
}

/** Rotate a joint and its descendants together. Major-joint quaternions are
 * world rotations in Rig; converting the parent-local delta to world space keeps
 * the forearm and hand attached to the upper arm instead of leaving the wrist
 * behind. This is the quaternion equivalent of a hierarchical FK offset. */
const _chainParent = Q4(), _chainWorld = Q4();
function rotateChain(rig, parent, joints, local) {
  const p = rig.q[parent];
  if (!p || !joints.length) return;
  _chainParent.copy(p);
  _chainWorld.copy(_chainParent).multiply(local).multiply(_chainParent.invert());
  for (const i of joints) if (rig.q[i]) rig.q[i].premultiply(_chainWorld);
}

/** Apply the layer to freshly evaluated major-joint quaternions. No leg or
 * pelvis channel is touched. Hand IK, action/locomotion/combat clips and authored
 * poses suppress the arm chain; a breathing-idle mocap clip remains the base and
 * receives only a reduced additive upper-body offset. */
export function applyCoSpeechBody(rig, body, options = {}) {
  if (!rig?.q || !body) return false;
  const activity = clamp(finite(body.activity));
  const liftL = clamp(finite(body.liftL), 0, 1.2), liftR = clamp(finite(body.liftR), 0, 1.2);
  const twistValue = clamp(finite(body.twist), -1, 1), nodValue = clamp(finite(body.nod), -1, 1), swayValue = clamp(finite(body.sway), -1, 1);
  // Explicit gestures can occur between phonemes, so their channels must be able
  // to drive the layer even when the instantaneous prosody activity is zero.
  const drive = clamp(Math.max(activity, liftL, liftR, Math.abs(twistValue), Math.abs(nodValue), Math.abs(swayValue)));
  if (drive < .001) return false;
  const motion = !!options.motion, priority = !!(options.ik || options.armPriority), armWeight = priority ? 0 : motion ? .90 : 1;
  const torso = drive * (motion ? .72 : 1);
  const twist = twistValue * torso, nod = nodValue * torso, sway = swayValue * torso;
  const upper = [MID.chest, MID.neck, MID.head];
  const arms = armWeight > 0 ? [MID.clavL, MID.clavR, MID.uarmL, MID.uarmR, MID.farmL, MID.farmR, MID.handL, MID.handR] : [];
  // Spine and chest are parents of the arms; neck and head are a separate chain.
  rotateChain(rig, MID.pelvis, [MID.spine, ...upper, ...arms], rotY(twist * .018));
  rotateChain(rig, MID.spine, [...upper, ...arms], rotY(twist * .065).multiply(rotX(nod * .018)).multiply(rotZ(sway * .018)));
  rotateChain(rig, MID.chest, [MID.neck, MID.head], rotY(twist * .022).multiply(rotX(nod * .018)));
  rotateChain(rig, MID.neck, [MID.head], rotX(nod * .035).multiply(rotY(twist * .020)).multiply(rotZ(sway * .020)));
  if (!arms.length) return true;
  for (const s of ['L', 'R']) {
    const lift = (s === 'L' ? liftL : liftR) * armWeight;
    if (lift < .001) continue;
    const k = s === 'L' ? 1 : -1;
    rotateChain(rig, MID.chest, [MID['clav' + s], MID['uarm' + s], MID['farm' + s], MID['hand' + s]], rotZ(k * lift * .05));
    rotateChain(rig, MID['clav' + s], [MID['uarm' + s], MID['farm' + s], MID['hand' + s]], rotZ(k * lift * .24).multiply(rotX(-lift * .40)));
    rotateChain(rig, MID['uarm' + s], [MID['farm' + s], MID['hand' + s]], rotX(-lift * .36));
  }
  return true;
}
