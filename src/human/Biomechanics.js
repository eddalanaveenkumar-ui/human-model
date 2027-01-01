// Bounded anatomical controls for the main character. This module has no renderer,
// skeleton, or audio dependency. Public ROM references are degrees; pose channels
// are radians, normalized finger curls are 0..1.15, and time is seconds.
import { clamp, damp } from '../core/math-lite.js';
import { CRANIAL_FACIAL_BONES, isRigidFacialBone } from './FacialAnatomy.js';

export const DEG = Math.PI / 180;
const range = (a, b) => Object.freeze([a, b]);
const radians = (a, b) => range(a * DEG, b * DEG);
const finite = (v, fallback = 0) => Number.isFinite(+v) ? +v : fallback;

/** Reference joint ranges in degrees. These are not animation presets. */
export const ROM_LIMITS = Object.freeze({
  cervical: {
    C0_C1: { flexion: range(-10, 20), extension: range(0, 20), lateralTilt: range(-10, 10), conjunctRotation: range(-7, 7) },
    C1_C2: { axialRotation: range(-50, 50), shareOfNeckTurn: .60 },
    chain: { flexion: range(-45, 45), extension: range(0, 45), lateralBend: range(-45, 45), rotation: range(-90, 90) },
  },
  shoulderGirdle: { settingPhase: 30, scapulohumeralRatio: 2, clavicleElevation: 15, posteriorRotation: range(30, 50) },
  shoulder: { flexion: range(0, 180), extension: range(0, 50), abduction: range(0, 170), adduction: range(0, 30), internalRotation: range(0, 70), externalRotation: range(0, 90) },
  elbow: { flexion: range(0, 145), hyperextension: range(0, 0) },
  forearm: { pronation: range(0, 85), supination: range(0, 90) },
  wrist: { flexion: range(0, 75), extension: range(0, 70), radialDeviation: range(0, 20), ulnarDeviation: range(0, 35) },
  thumb: { cmcPalmarAbduction: range(0, 45), cmcRadialAbduction: range(0, 60), mcp: range(-10, 55), ip: range(-15, 80) },
  fingers: { mcp: range(-5, 90), pip: range(0, 100), dip: range(0, 80) },
  spinePelvis: { lumbarPitch: range(-45, 45), thoracicPitch: range(-45, 45), lateralBend: range(-35, 35), axialTwist: range(-70, 70), pelvisCounterBalance: range(-20, 20) },
});

// Safety ranges cover the repository's procedural poses (including swimming and
// getting up), while still rejecting impossible values. They are radians.
const P = {};
for (const [key, value] of Object.entries({
  pP: [-90, 90], pY: [-90, 90], pR: [-45, 45], spP: [-45, 45], spY: [-70, 70], spR: [-35, 35],
  chP: [-45, 45], chY: [-70, 70], chR: [-35, 35], nkP: [-45, 45], nkY: [-90, 90], nkR: [-45, 45],
  hdP: [-35, 35], hdY: [-90, 90], hdR: [-35, 35], clavUp: [0, 15], clavFwd: [-50, 50],
  shF: [-50, 180], shA: [-30, 170], shR: [-90, 70], shT: [-90, 90], elF: [0, 145], pron: [-90, 85],
  wrF: [-75, 70], wrA: [-35, 20], hipF: [-120, 120], hipA: [-45, 45], hipR: [-45, 45], knF: [0, 145],
  anF: [-45, 45], anR: [-30, 30], toF: [-20, 45],
})) P[key] = radians(...value);
for (const side of ['L', 'R']) for (const key of ['clavUp', 'clavFwd', 'shF', 'shA', 'shR', 'shT', 'elF', 'pron', 'wrF', 'wrA', 'hipF', 'hipA', 'hipR', 'knF', 'anF', 'anR', 'toF']) P[key + side] = P[key];
P.curlL = P.curlR = range(0, 1.15); P.thumbL = P.thumbR = range(0, 1.15);
export const POSE_ROM = Object.freeze(P);
export const JOINT_LIMITS = POSE_ROM;

/** Final scalar guard. In-range values are returned bit-for-bit. */
export function softStop(value, min, max) {
  const lo = Math.min(min, max), hi = Math.max(min, max);
  if (!Number.isFinite(value)) return lo;
  return value < lo ? lo : value > hi ? hi : value;
}
export const softLimit = softStop;

/** Integrate a physical velocity through a bounded soft stop. This is opt-in
 * and is never used to reshape an ordinary keyed pose. */
export function softStopStep(value, velocity, min, max, dt, margin = (max - min) * .08) {
  const lo = Math.min(min, max), hi = Math.max(min, max), span = hi - lo;
  let x = softStop(finite(value, lo), lo, hi), v = finite(velocity);
  dt = clamp(finite(dt), 0, .1);
  const m = clamp(finite(margin, span * .08), 0, span * .45);
  if (x < lo + m || x > hi - m) v *= Math.exp(-10 * dt);
  let next = x + v * dt;
  if (next < lo || next > hi) { next = softStop(next, lo, hi); v *= .20; }
  return { value: next, velocity: v };
}

/** Clamp only known pose channels which are outside ROM. Missing channels and
 * ordinary in-range values are untouched; non-finite values become zero. */
export function constrainPose(p, options = {}) {
  if (!p || options.limits === false) return p;
  for (const [key, [min, max]] of Object.entries(POSE_ROM)) {
    if (!Object.hasOwn(p, key)) continue;
    if (!Number.isFinite(p[key])) p[key] = 0;
    else p[key] = softStop(p[key], min, max);
  }
  return p;
}
export const limitPose = constrainPose;

/** 2:1 scapulohumeral rhythm after a 30 degree setting phase. Inputs and
 * outputs are radians. The clavicle is the available scapulothoracic proxy in
 * this asset; no extra scapula bones are invented. */
export function scapulohumeral(elevation, options = {}) {
  const setting = finite(options.setting, 30 * DEG), ratio = Math.max(1, finite(options.ratio, 2)), e = Math.max(0, finite(elevation));
  if (e <= setting) return { glenohumeral: e, scapula: 0, clavicleElevation: 0, claviclePosterior: 0 };
  const scapula = (e - setting) / (ratio + 1), glenohumeral = e - scapula;
  const high = clamp((e - 90 * DEG) / (60 * DEG));
  return { glenohumeral, scapula, clavicleElevation: clamp(scapula * .65, 0, 15 * DEG), claviclePosterior: clamp(scapula * .9 * high, 0, 50 * DEG) };
}

/** Return adjusted shoulder channels without mutating the source pose. */
export function shoulderRhythmChannels(p, side) {
  const flexion = finite(p['shF' + side]), abduction = finite(p['shA' + side]);
  const elevation = Math.max(0, flexion, abduction), r = scapulohumeral(elevation);
  const scale = elevation > 1e-8 ? r.glenohumeral / elevation : 1;
  return { ...r, flexion: flexion > 0 ? flexion * scale : flexion, abduction: abduction > 0 ? abduction * scale : abduction, elevation };
}

/** Distribute a neck request over the asset's existing neck/head FK chain.
 * Weights sum to one for each axis; head-local rotation remains separate. The
 * returned joint values are diagnostics for callers with a fuller cervical rig. */
export function distributeCervical(p = {}) {
  const n = { pitch: finite(p.nkP), yaw: finite(p.nkY), roll: finite(p.nkR) };
  const h = { pitch: finite(p.hdP), yaw: finite(p.hdY), roll: finite(p.hdR) };
  const neck01 = { pitch: n.pitch * .20, yaw: n.yaw * .15, roll: n.roll * .20 };
  const neck02 = { pitch: n.pitch * .30, yaw: n.yaw * .25, roll: n.roll * .30 };
  const neck03 = { pitch: n.pitch * .50, yaw: n.yaw * .60, roll: n.roll * .50 };
  const add = (a, b) => ({ pitch: a.pitch + b.pitch, yaw: a.yaw + b.yaw, roll: a.roll + b.roll });
  const lower = add(neck01, neck02), upper = { ...neck03 };
  return {
    joints: { neck01, neck02, neck03, head: { ...h } }, lower, lowerA: { ...neck01 }, upper,
    head: { ...h }, headLocal: { ...h }, neck: n,
    // Diagnostic only. Rig does not translate the skull as part of this layer.
    offset: { x: Math.sin(n.yaw) * .004 + Math.sin(n.roll) * .002, y: -Math.abs(n.pitch) * .0015, z: (1 - Math.cos(n.yaw)) * .003 },
  };
}

const DEFAULT_DIGITS = [0.24, 0.18, 0.25, 0.32, 0.39];
function digitBases(options) {
  if (options.bases) return options.bases;
  if (Array.isArray(options.base?.[0])) return options.base;
  if (Array.isArray(options.base) && options.base.length === 10 && typeof options.base[0] === 'number') return [options.base.slice(0, 5), options.base.slice(5, 10)];
  return [options.base || DEFAULT_DIGITS, options.base || DEFAULT_DIGITS];
}

/** Ten independent digit cascades, five per hand. Each entry is
 * [MCP/CMC, PIP/MCP, DIP/IP] in normalized 0..1.15 units. */
export function digitalJointCascade(options = {}) {
  const flexion = clamp(finite(options.wristFlexion), 0, 1), extension = clamp(finite(options.wristExtension), 0, 1);
  const relaxation = clamp(finite(options.relaxation, 1)), uniform = clamp(finite(options.uniform), 0, 1.15), asym = clamp(finite(options.asymmetry), 0, 1), bases = digitBases(options), out = [];
  for (let side = 0; side < 2; side++) {
    const base = bases[side] || bases[0] || DEFAULT_DIGITS;
    for (let j = 0; j < 5; j++) {
      const b = clamp(finite(base[j], DEFAULT_DIGITS[j]), 0, 1.15), natural = clamp(b * relaxation + uniform * (1 - relaxation), 0, 1.15);
      const glide = extension * (.20 + j * .025) - flexion * (.16 - j * .018), sideOffset = (side ? 1 : -1) * asym * (j - 2) * .035;
      if (j === 0) out.push([clamp(natural + sideOffset + glide * .35, 0, 1.15), clamp(natural * .92 + sideOffset + glide * .45, 0, 1.15), clamp(natural * .80 + sideOffset + glide * .55, 0, 1.15)]);
      else out.push([clamp(natural + sideOffset + glide * .35, 0, 1.15), clamp(natural * .88 + sideOffset + glide * .45, 0, 1.15), clamp(natural * .72 + sideOffset + glide * .55, 0, 1.15)]);
    }
  }
  return out;
}

/** Flat ten-digit form for mocap/IK callers. `joints: true` returns the ten
 * independent cascades; `flatJoints: true` returns all thirty joint values. */
export function digitalCascade(options = {}) {
  const joints = digitalJointCascade(options);
  if (options.joints) return joints;
  if (options.flatJoints) return joints.flat();
  return joints.map(v => v[0]);
}
export const tenodesis = digitalCascade;

/** Continuous Laban Effort mapping from emotion state and speech energy. */
export function labanFromEmotion(emotion = {}, speechEnergy = 0, vad = null) {
  const name = String(typeof emotion === 'string' ? emotion : emotion.primary || emotion.name || '').toLowerCase();
  const e = typeof emotion === 'object' && emotion ? emotion : {};
  const energy = clamp(finite(speechEnergy)), arousal = clamp(finite(e.shoulderBounce) * .35 + (finite(e.breathRate, 1) - 1) * .25 + energy * .35 + (vad ? (finite(vad.arousal) + 1) * .18 : 0));
  const tension = clamp(finite(e.neckTension) * .5 + finite(e.tremor) * .35 + (finite(e.speechTension, 1) - 1) * .4);
  const sudden = /anger|shock|disgust|frustration|surprise/.test(name), sustained = /sadness|nostalgia|fatigue|boredom|relief/.test(name), light = /joy|amusement|excitement|love/.test(name), direct = /anger|pride|concentration|confidence|frustration/.test(name), bound = /anger|anxiety|fear|frustration|shame|embarrassment|fatigue/.test(name);
  return {
    weight: clamp(.50 + arousal * .22 + (sudden ? .16 : 0) + (sustained ? .12 : 0) - (light ? .18 : 0)),
    time: clamp(.50 + (sudden ? .28 : 0) - (sustained ? .24 : 0) + energy * .12 + tension * .08),
    space: clamp(.50 + (direct ? .25 : 0) - (light ? .18 : 0) + (vad ? finite(vad.dominance) * .12 : 0)),
    flow: clamp(.50 + (bound ? .28 : 0) - (light ? .24 : 0) + tension * .10), arousal, tension,
  };
}

/** Vestibulo-ocular reflex helper. `pitch/yaw/roll` are head angular rates in
 * radians/second (or explicitly supplied counter-motion angles). */
export class VORController {
  constructor(options = {}) { this.gain = clamp(finite(options.gain, .85), 0, 1); this.reset(); }
  reset() { this.pitch = this.yaw = this.roll = 0; return this; }
  update(dt, info = {}) {
    dt = clamp(finite(dt), 0, .1);
    const deliberate = clamp(finite(info.deliberate)), gain = this.gain * (1 - deliberate * .65), rate = Math.max(.1, finite(info.rate, 18));
    this.pitch = damp(this.pitch, clamp(-finite(info.pitch ?? info.pitchRate) * gain, -.35, .35), rate, dt);
    this.yaw = damp(this.yaw, clamp(-finite(info.yaw ?? info.yawRate) * gain, -.35, .35), rate, dt);
    this.roll = damp(this.roll, clamp(-finite(info.roll ?? info.rollRate) * gain, -.35, .35), rate, dt);
    return { pitch: this.pitch, yaw: this.yaw, roll: this.roll, gain };
  }
}

/** Main-character pose controller. It never calls FK, IK, skinning, or the
 * renderer. Motion clips and hand IK set `priority`, which bypasses all layers. */
export class BiomechanicsController {
  constructor(options = {}) {
    this.enabled = options.enabled !== false;
    this.rhythm = options.rhythm === true;
    this.cervicalDistribution = options.cervicalDistribution === true;
    this.digitalEnabled = options.digital === true;
    this.strictBoneLock = options.strictBoneLock !== false;
    this.softStops = options.softStops === true;
    this.vor = new VORController({ gain: options.vorGain ?? .85 });
    this.vorEnabled = options.vor === true;
    this.priority = false; this.rig = null; this.seed = options.seed ?? 1;
    this.debug = { jointLimits: false, tmj: false, fusedBones: false, collisionSpheres: false };
    this._digitalOwned = false; this.reset();
  }
  attach(rig) { this.rig = rig; this._syncRig(rig); return this; }
  reset() {
    this.scapulohumeral = null; this.cervical = null; this.digital = null; this.laban = null; this.vorState = null; this.vor.reset();
    if (this.rig) { this._syncRig(this.rig); this._clearDigital(); }
    return this;
  }
  _syncRig(rig = this.rig) {
    if (!rig) return;
    const active = this.enabled && !this.priority;
    // `anatomyPriority` belongs to the optional anatomical layer. It must not
    // disable the legacy scalar finger cascade merely because the main
    // controller is disabled or motion has priority.
    rig.anatomyPriority = this.enabled && !active;
    rig.scapulohumeral = active && this.rhythm;
    rig.cervicalDistribution = active && this.cervicalDistribution;
    if (!active && this._digitalOwned) this._clearDigital();
  }
  _clearDigital() {
    if (this._digitalOwned && this.rig) this.rig.clearDigitalCurls?.();
    this._digitalOwned = false; this.digital = null;
  }
  setPriority(priority) {
    this.priority = !!priority; this._syncRig();
    if (this.priority) this._clearDigital();
    return this.priority;
  }
  setEnabled(enabled) {
    this.enabled = !!enabled;
    if (!this.enabled) { this._syncRig(); this._clearDigital(); }
    else this._syncRig();
    return this.enabled;
  }
  setStrictBoneLock(enabled) { this.strictBoneLock = !!enabled; return this.strictBoneLock; }
  setLayer(name, enabled) {
    const key = name === 'shoulderRhythm' ? 'rhythm' : name === 'cervical' ? 'cervicalDistribution' : name === 'digital' ? 'digitalEnabled' : name;
    if (key === 'vor') this.vorEnabled = !!enabled;
    else if (key === 'softStops') this.softStops = !!enabled;
    else if (key in this) this[key] = !!enabled;
    this._syncRig(); if (key === 'digitalEnabled' && !this.digitalEnabled) this._clearDigital();
    return key === 'vor' ? this.vorEnabled : this[key];
  }
  setDebug(patch = {}) { for (const k of Object.keys(this.debug)) if (k in patch) this.debug[k] = !!patch[k]; return { ...this.debug }; }
  setVorEnabled(enabled) { this.vorEnabled = !!enabled; if (!enabled) this.vor.reset(); return this.vorEnabled; }

  /** Final safety guard for an already assembled pose. This is deliberately
   * separate from layer application so motion and IK can retain priority while
   * an enabled controller still rejects impossible scalar channels. */
  guardPose(p, options = {}) {
    if (!this.enabled || !p || options.limits === false) return p;
    return constrainPose(p);
  }

  /** Apply the final ROM guard and opt-in layers to a procedural pose. The
   * input object is mutated only when a limit is actually violated. */
  applyPose(p, rig = this.rig, dt = 1 / 60, options = {}) {
    this.rig = rig || this.rig;
    const priority = !!(options.motion || options.ik || options.handIK);
    this.setPriority(priority);
    if (!this.enabled || priority || !p) return p;
    dt = clamp(finite(dt, 1 / 60), 0, .1);
    // Optional velocity soft stops require an explicit velocity map. Ordinary
    // poses never enter this path and are not damped near a limit.
    if (this.softStops && options.velocity) for (const [key, v] of Object.entries(options.velocity)) {
      const limits = POSE_ROM[key]; if (!limits || !Object.hasOwn(p, key)) continue;
      p[key] = softStopStep(p[key], v, ...limits, dt).value;
    }
    if (options.limits !== false) constrainPose(p);
    this.cervical = this.cervicalDistribution ? distributeCervical(p) : null;
    this.scapulohumeral = this.rhythm ? { L: shoulderRhythmChannels(p, 'L'), R: shoulderRhythmChannels(p, 'R') } : null;
    if (rig && this.digitalEnabled && options.digital !== false) {
      const relaxation = clamp(1 - Math.max(finite(p.curlL), finite(p.curlR)) / 1.15);
      const flexion = clamp((finite(p.wrFL) + finite(p.wrFR)) / (2 * 75 * DEG)), extension = clamp(-(finite(p.wrFL) + finite(p.wrFR)) / (2 * 70 * DEG));
      const baseL = [finite(p.thumbL), finite(p.curlL), finite(p.curlL) * 1.04, finite(p.curlL) * 1.08, finite(p.curlL) * 1.12];
      const baseR = [finite(p.thumbR), finite(p.curlR), finite(p.curlR) * 1.04, finite(p.curlR) * 1.08, finite(p.curlR) * 1.12];
      this.digital = digitalJointCascade({ wristFlexion: flexion, wristExtension: extension, relaxation, asymmetry: .08, bases: [baseL, baseR], uniform: 0 });
      rig.setDigitalCurls?.(this.digital); this._digitalOwned = true;
    } else this._clearDigital();
    if (options.emotion) this.laban = labanFromEmotion(options.emotion, options.speechEnergy || 0, options.vad || null);
    if (this.vorEnabled && options.vorInfo) this.vorState = this.vor.update(dt, options.vorInfo);
    return p;
  }

  /** Remove independent corrections from fixed cranial bones. The head's
   * cervical FK transform and the single mandible/TMJ body are retained. */
  enforceRigidBones(rig = this.rig) {
    if (!rig?.m || !rig.faceQ) return this.getReport(rig);
    for (const [name, i] of Object.entries(rig.bi)) {
      if (!isRigidFacialBone(name) || name === 'head') continue;
      rig.faceQ.delete(i); if (rig.faceT) rig.faceT.delete(i);
    }
    return this.getReport(rig);
  }

  getReport(rig = this.rig) {
    const report = { strict: this.strictBoneLock !== false, clinicalBones: [...CRANIAL_FACIAL_BONES], mandible: 'jaw', assetMode: 'head/jaw + soft-tissue helpers', layers: { rhythm: this.rhythm, cervical: this.cervicalDistribution, digital: this.digitalEnabled, vor: this.vorEnabled, softStops: this.softStops }, priority: this.priority, violations: [] };
    if (!rig?.m) { report.ok = true; return report; }
    for (const [name, i] of Object.entries(rig.bi)) {
      if (!isRigidFacialBone(name) || name === 'head') continue;
      if (rig.faceQ?.has(i) || rig.faceT?.has(i)) report.violations.push({ bone: name, reason: 'independent facial correction' });
    }
    const teeth = rig.m.parts?.get('teeth'), T = teeth?.topo;
    if (T?.rigidBone && teeth.skI && teeth.skW) {
      for (let i = 0; i < T.nV; i++) {
        const expected = T.rigidBone[i], actual = teeth.skI[i * 4], weight = teeth.skW[i * 4] ?? 0;
        if (expected === undefined || actual === expected && weight >= .999) continue;
        report.violations.push({ bone: expected === rig.bi.jaw ? 'mandible/lower arch' : 'maxilla/upper arch', vertex: i, actual, expected, weight });
      }
    }
    report.ok = report.violations.length === 0; return report;
  }
}
