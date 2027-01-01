// Anatomical control layer over the 163-bone skeleton: ~20 major joints with sensible axes
// (flexion / abduction / rotation), twist distribution, and analytic two-bone IK.
import * as THREE from 'three';
import { V3, Q4, clamp, rotX, rotY, rotZ, X, Y, Z, DEG } from '../core/math.js';
import { canCorrectFacialBone, canDriveFacialBone } from './FacialAnatomy.js';
import { distributeCervical, shoulderRhythmChannels } from './Biomechanics.js';
import { TMJ_GLIDE_SCALE, TMJ_LIMITS } from './TMJ.js';

export const MAJOR = ['pelvis', 'spine', 'chest', 'neck', 'head', 'clavL', 'clavR', 'uarmL', 'uarmR', 'farmL', 'farmR', 'handL', 'handR', 'thighL', 'thighR', 'shinL', 'shinR', 'footL', 'footR', 'toeL', 'toeR'];
const MID = Object.fromEntries(MAJOR.map((n, i) => [n, i])); export { MID };
const side = ['clavUp', 'clavFwd', 'shF', 'shA', 'shR', 'shT', 'elF', 'pron', 'wrF', 'wrA', 'curl', 'thumb', 'hipF', 'hipA', 'hipR', 'knF', 'anF', 'anR', 'toF'];
export const POSE_KEYS = ['px', 'py', 'pz', 'pP', 'pY', 'pR', 'spP', 'spY', 'spR', 'chP', 'chY', 'chR', 'nkP', 'nkY', 'nkR', 'hdP', 'hdY', 'hdR', ...side.map(k => k + 'L'), ...side.map(k => k + 'R')];
/** a neutral, relaxed standing pose (radians) */
export function neutralPose() { const p = {}; for (const k of POSE_KEYS) p[k] = 0; for (const s of ['L', 'R']) { p['shA' + s] = 9 * DEG; p['shF' + s] = -2 * DEG; p['shR' + s] = -8 * DEG; p['elF' + s] = 14 * DEG; p['pron' + s] = 10 * DEG; p['curl' + s] = .3; p['thumb' + s] = .3; p['hipA' + s] = 2.5 * DEG; p['hipR' + s] = 6 * DEG; p['hipF' + s] = 1 * DEG; p['knF' + s] = 2 * DEG; } p.chP = -2 * DEG; p.spP = 1 * DEG; p.nkP = 6 * DEG; p.hdP = -4 * DEG; return p; }
export const lerpPose = (a, b, t, out = a) => { for (const k of POSE_KEYS) out[k] = a[k] + (b[k] - a[k]) * t; return out; };
export const copyPose = (a, b) => Object.assign(a, b);

const _q = Q4(), _q2 = Q4(), _v = V3(), _v2 = V3(), _m = new THREE.Matrix4();
const _postureQ = Q4(), _postureE = new THREE.Euler(), _savedNeck = Q4(), _savedHead = Q4(), _postureRelative = Q4();
const basis = (dir, hinge) => { const y = dir.clone().negate().normalize(), x = hinge.clone().negate(); x.addScaledVector(y, -x.dot(y)).normalize(); const z = V3().crossVectors(x, y); return Q4().setFromRotationMatrix(_m.makeBasis(x, y, z)); };

// ---------------------------------------------------------------- hands
// Every finger flexes in its own plane (MCP, PIP, DIP), loses its spread as it closes, and the thumb wraps over the first two fingers.
const FLEX = [[1.43, 1.72, 1.02], [1.48, 1.75, 1.04], [1.52, 1.76, 1.04], [1.55, 1.72, 1.02]];
/** rest-space description of one hand; `palm` points out of the palm */
export function handModel(m, bi, S) {
  const H = n => m.heads[bi[n + S]], w = H('wrist'), along = V3().subVectors(H('finger3-1'), w).normalize(), across = V3().subVectors(H('finger5-1'), H('finger2-1')); across.addScaledVector(along, -across.dot(along)).normalize();
  const palm = V3().crossVectors(along, across).normalize(); if (S === '.L') palm.negate();
  const seg = f => [1, 2, 3].map(k => V3().subVectors(k < 3 ? H(`finger${f}-${k + 1}`) : m.tails[bi[`finger${f}-3${S}`]], H(`finger${f}-${k}`)));
  const fr = (dir, hinge) => { const y = dir.clone().normalize(), x = hinge.clone(); x.addScaledVector(y, -x.dot(y)).normalize(); return Q4().setFromRotationMatrix(_m.makeBasis(x, y, V3().crossVectors(x, y))); };
  const fingers = [2, 3, 4, 5].map((f, i) => { const sg = seg(f), len = sg.map(v => v.length()), rest = sg.map(v => v.clone().normalize()); const open = rest[0].clone().addScaledVector(palm, -rest[0].dot(palm)).normalize(), closed = along.clone().addScaledVector(across, [.03, 0, -.04, -.09][i]).normalize(); return { len, open, closed, rest, inv: rest.map(r => fr(r, V3().crossVectors(open, palm)).invert()), flex: FLEX[i], base: H(`finger${f}-1`), fr }; });
  // thumb: aim the last two bones at the outside of the closed index / middle fingers
  const at = (fg, k, t) => { const p = fg.base.clone(), d = V3(); let a = 0; for (let j = 0; j <= k; j++) { a += fg.flex[j]; d.copy(fg.closed).multiplyScalar(Math.cos(a)).addScaledVector(palm, Math.sin(a)); p.addScaledVector(d, fg.len[j] * (j === k ? t : 1)); } return p; };
  const sc = fingers[1].len[0] / .042, q1 = at(fingers[0], 1, .25).addScaledVector(palm, .019 * sc), q2 = at(fingers[1], 1, .45).addScaledVector(palm, .022 * sc);
  const sg = seg(1), p0 = H('finger1-1').clone(), d1 = along.clone().multiplyScalar(.66).addScaledVector(across, -.18).addScaledVector(palm, .62).normalize(), D = [Q4().setFromUnitVectors(sg[0].clone().normalize(), d1)];
  const p = p0.addScaledVector(d1, sg[0].length()), aim = (k, target) => { const from = sg[k].clone().normalize().applyQuaternion(D[k - 1]), to = V3().subVectors(target, p).normalize(); const ang = Math.acos(clamp(from.dot(to), -1, 1)), lim = k === 1 ? 1.15 : 1.35; const r = Q4().slerp(Q4().setFromUnitVectors(from, to), Math.min(1, lim / Math.max(ang, 1e-4))); D[k] = r.multiply(D[k - 1]); p.addScaledVector(sg[k].clone().normalize().applyQuaternion(D[k]), sg[k].length()); };
  aim(1, q1); aim(2, q2);
  return { palm, along, across, fingers, thumb: D };
}
const _fd = Q4(), _fv = V3(), _fh = V3();
/** rest-space rotation (relative to the hand) of segment k of finger f (1 = thumb) for a curl value 0..1.15 */
function fingerDelta(h, f, k, curl) {
  // A scalar keeps the original mocap/IK behaviour. An array supplies the
  // anatomical MCP/PIP/DIP (or thumb CMC/MCP/IP) cascade independently.
  const values = Array.isArray(curl) ? curl.map(v => clamp(v / 1.15)) : [clamp(curl / 1.15), clamp(curl / 1.15), clamp(curl / 1.15)];
  if (f === 1) { const u = values[Math.min(k, values.length - 1)] ?? values[0] ?? 0; return _fd.identity().slerp(h.thumb[k], u * u * .35 + u * .65); }
  const g = h.fingers[f - 2], u = values[0] ?? 0, dir = _fv.copy(g.open).lerp(g.closed, clamp(u * 1.5)).normalize(); _fh.crossVectors(dir, h.palm);
  let a = 0; for (let j = 0; j <= k; j++) a += g.flex[j] * (values[j] ?? u) * (j ? 1 : 1 - .06 * (1 - u));
  dir.multiplyScalar(Math.cos(a)).addScaledVector(h.palm, Math.sin(a)); return _fd.copy(g.fr(dir, _fh)).multiply(g.inv[k]);
}

export class Rig {
  constructor(model) {
    this.m = model; const bi = model.boneIndex, n = model.bones.length; this.n = n; this.bi = bi;
    this.wq = Array.from({ length: n }, () => Q4()); this.wp = Array.from({ length: n }, () => V3());
    this.q = MAJOR.map(() => Q4()); this.pelvisPos = V3(0, 1, 0); this.N = {}; this.face = {}; this.faceQ = new Map(); this.faceT = new Map(); this.posture = {}; this.softOff = { belly: V3(), 'glute.L': V3(), 'glute.R': V3(), 'breast.L': V3(), 'breast.R': V3() };
    this.corr = { 'glute.L': V3(), 'glute.R': V3() }; this.dir = {}; this.len = {};
    // Anatomical redistribution is opt-in. Existing mocap, IK and procedural
    // poses keep their original FK unless the main controller enables a layer.
    this.scapulohumeral = false; this.cervicalDistribution = false; this._digital = null;
    this.rebind();
  }
  h(n) { return this.m.heads[this.bi[n]]; }
  /** recompute lengths and neutral frames after a shape change */
  rebind() {
    const h = n => this.h(n), d = (a, b) => V3().subVectors(h(b), h(a)); this.P0 = h('spine05').clone();
    for (const [s, S] of [['L', '.L'], ['R', '.R']]) {
      const ua = d('upperarm01' + S, 'lowerarm01' + S), fa = d('lowerarm01' + S, 'wrist' + S), th = d('upperleg01' + S, 'lowerleg01' + S), sh = d('lowerleg01' + S, 'foot' + S); const hinge = V3().crossVectors(ua, fa).normalize();
      this.len['ua' + s] = ua.length(); this.len['fa' + s] = fa.length(); this.len['th' + s] = th.length(); this.len['sh' + s] = sh.length();
      this.dir['ua' + s] = ua.normalize(); this.dir['fa' + s] = fa.normalize(); this.dir['th' + s] = th.normalize(); this.dir['sh' + s] = sh.normalize();
      this.N['ua' + s] = basis(ua, hinge).invert(); this.N['fa' + s] = basis(fa, hinge).invert(); this.N['th' + s] = Q4().setFromUnitVectors(th, V3(0, -1, 0)); this.N['sh' + s] = Q4().setFromUnitVectors(sh, V3(0, -1, 0));
      this.N['hand' + s] = this.N['fa' + s].clone(); this.dir['hand' + s] = d('wrist' + S, 'finger3-1' + S).normalize();
      // ankle height and foot geometry for planting
      const a = h('foot' + S), t = h('toe1-1' + S), t3 = h('toe3-1' + S); this.ankleH = a.y; this['toeOff' + s] = V3((t.x + t3.x) / 2 - a.x, (t.y + t3.y) / 2 - a.y, (t.z + t3.z) / 2 - a.z);
      this['hipOff' + s] = h('upperleg01' + S).clone().sub(this.P0);
    }
    this.legLen = this.len.thL + this.len.shL; this.standY = this.legLen + this.ankleH - this.hipOffL.y; this.armLen = this.len.uaL + this.len.faL; this.fingers = {};
    for (const S of ['.L', '.R']) this.fingers[S] = handModel(this.m, this.bi, S);
  }
  /** pose angles + root transform -> world rotation of every major segment */
  setFromPose(p, rootPos, rootQ) {
    const q = this.q, set = (i, parent, ...r) => { q[i].copy(parent); for (const x of r) q[i].multiply(x); }; const R = (P, Yw, Rl) => _q.setFromEuler(_e.set(P, Yw, Rl, 'YXZ')).clone();
    q[0].copy(rootQ).multiply(R(p.pP, p.pY, p.pR)); this.pelvisPos.set(p.px, this.standY + p.py, p.pz).applyQuaternion(rootQ).add(rootPos);
    set(1, q[0], R(p.spP, p.spY, p.spR)); set(2, q[1], R(p.chP, p.chY, p.chR));
    // Distribute the neck request over the existing neck/head FK chain. The
    // calculation is from the unmodified pose, so repeated frames cannot accumulate.
    const cervical = this.cervicalDistribution === true ? distributeCervical(p) : null;
    if (cervical) {
      // Redistribute the neck request at the first FK node while preserving the
      // originally requested head world orientation. This is opt-in and does
      // not accumulate corrections on subsequent compute() calls.
      q[3].copy(q[2]).multiply(R(cervical.lower.pitch, cervical.lower.yaw, cervical.lower.roll));
      q[4].copy(q[2]).multiply(R(p.nkP, p.nkY, p.nkR)).multiply(R(p.hdP, p.hdY, p.hdR));
    } else { set(3, q[2], R(p.nkP, p.nkY, p.nkR)); set(4, q[3], R(p.hdP, p.hdY, p.hdR)); }
    for (const s of ['L', 'R']) { const k = s === 'L' ? 1 : -1, o = s === 'L' ? 0 : 1;
      const rhythm = this.scapulohumeral === true ? shoulderRhythmChannels(p, s) : null, clavUp = (p['clavUp' + s] || 0) + (rhythm?.clavicleElevation || 0), clavFwd = (p['clavFwd' + s] || 0) + (rhythm?.claviclePosterior || 0);
      set(5 + o, q[2], rotZ(k * clavUp), rotY(-k * clavFwd));
      const shF = rhythm?.flexion ?? p['shF' + s], shA = rhythm?.abduction ?? p['shA' + s];
      // With the layer off this is exactly the legacy q[2] parent. With the
      // layer on, the clavicle/scapular proxy participates in the shoulder FK.
      const S = Q4().copy(rhythm ? q[5 + o] : q[2]).multiply(rotY(k * p['shR' + s])).multiply(rotZ(k * shA)).multiply(rotX(-shF)).multiply(rotY(-k * p['shT' + s])); q[7 + o].copy(S).multiply(this.N['ua' + s]);
      S.multiply(rotX(-p['elF' + s])); q[9 + o].copy(S).multiply(this.N['fa' + s]);
      S.multiply(rotY(-k * p['pron' + s])).multiply(rotX(-p['wrF' + s])).multiply(rotZ(k * p['wrA' + s])); q[11 + o].copy(S).multiply(this.N['hand' + s]);
      const H = Q4().copy(q[0]).multiply(rotY(k * p['hipR' + s])).multiply(rotZ(k * p['hipA' + s])).multiply(rotX(-p['hipF' + s])); q[13 + o].copy(H).multiply(this.N['th' + s]);
      H.multiply(rotX(p['knF' + s])); q[15 + o].copy(H).multiply(this.N['sh' + s]);
      H.multiply(rotX(-p['anF' + s])).multiply(rotZ(k * p['anR' + s])); q[17 + o].copy(H); q[19 + o].copy(H).multiply(rotX(-p['toF' + s])); }
    this.curl = { L: [p.curlL, p.thumbL], R: [p.curlR, p.thumbR], ...(this._digital && !this.anatomyPriority ? { f: this._digital } : {}) };
  }
  jointWorld(n, out = V3()) { return out.copy(this.wp[this.bi[n]]); }
  /** full forward kinematics into this.wq / this.wp */
  compute() {
    const { bi, q, wq, wp, m } = this, H = m.heads, P = m.parent; const map = this._map ??= this._makeMap();
    // Body retargeting writes major-joint quaternions immediately before FK.
    // Layer emotional posture onto those fresh rotations only for this evaluation,
    // then restore them so repeated updates cannot accumulate and clips stay intact.
    const posture = this.posture || {};
    const hasPosture = !!(posture.headPitch || posture.headYaw || posture.headRoll || posture.neckPitch || posture.neckYaw || posture.neckRoll);
    const savedNeck = hasPosture ? _savedNeck.copy(q[3]) : null, savedHead = hasPosture ? _savedHead.copy(q[4]) : null;
    if (hasPosture) {
      _postureE.set(posture.neckPitch || 0, posture.neckYaw || 0, posture.neckRoll || 0, 'YXZ');
      _postureQ.setFromEuler(_postureE);
      _postureRelative.copy(savedNeck).invert().multiply(savedHead);
      q[3].copy(savedNeck).multiply(_postureQ);
      _postureE.set(posture.headPitch || 0, posture.headYaw || 0, posture.headRoll || 0, 'YXZ');
      q[4].copy(q[3]).multiply(_postureRelative).multiply(_postureQ.setFromEuler(_postureE));
    }
    try {
      for (let i = 0; i < this.n; i++) { const p = P[i]; if (p < 0) { if (m.bones[i].name !== 'root') continue; wq[i].copy(q[0]); wp[i].copy(H[i]).sub(this.P0).applyQuaternion(q[0]).add(this.pelvisPos); continue; }
        const f = map[i]; if (f) f(wq[i], wq[p]); else wq[i].copy(wq[p]);
        // This is the final guard as well as the mapper guard: a stale face
        // quaternion can never turn a body or cranial bone into a facial control.
        const fq = this.faceQ.get(i); if (fq && canCorrectFacialBone(m.bones[i].name)) wq[i].multiply(fq);
        wp[i].copy(H[i]).sub(H[p]).applyQuaternion(wq[p]).add(wp[p]);
        const ft = this.faceT.get(i); if (ft && canCorrectFacialBone(m.bones[i].name)) wp[i].add(_v.copy(ft).applyQuaternion(wq[p])); }
    } finally {
      if (savedNeck) { q[3].copy(savedNeck); q[4].copy(savedHead); }
    }
    for (const n in this.softOff) wp[bi[n]].add(this.softOff[n]); for (const n in this.corr) wp[bi[n]].add(_v.copy(this.corr[n]).applyQuaternion(q[0]));
  }
  _makeMap() {
    const { bi, q } = this, M = [], on = (n, f) => { M[bi[n]] = f; }; const sl = (a, b, t) => o => o.slerpQuaternions(q[a], q[b], t);
    on('spine05', sl(0, 1, .35)); on('spine04', sl(0, 1, .75)); on('spine03', sl(0, 1, 1)); on('spine02', sl(1, 2, .5)); on('spine01', sl(1, 2, 1)); on('neck01', sl(2, 3, .45)); on('neck02', sl(2, 3, .85)); on('neck03', sl(3, 4, .4)); on('head', sl(3, 4, 1));
    // keep half of the twist on the first half of each limb so skin never candy-wraps
    const split = (o, pq, full, d, t) => { _v.copy(d).applyQuaternion(pq); _v2.copy(d).applyQuaternion(full); _q2.setFromUnitVectors(_v, _v2).multiply(pq); o.slerpQuaternions(_q2, full, t); };
    for (const [s, S, o] of [['L', '.L', 0], ['R', '.R', 1]]) {
      on('clavicle' + S, sl(5 + o, 5 + o, 1)); on('shoulder01' + S, (x, p) => { split(x, p, q[7 + o], this.dir['ua' + s], .25); x.slerpQuaternions(p, x.clone(), .3); }); on('upperarm01' + S, (x, p) => split(x, q[5 + o], q[7 + o], this.dir['ua' + s], .5)); on('upperarm02' + S, sl(7 + o, 7 + o, 1));
      on('lowerarm01' + S, sl(9 + o, 9 + o, 1)); on('lowerarm02' + S, x => { _q2.copy(q[11 + o]); twist(x, q[9 + o], _q2, this.dir['fa' + s], .55); }); on('wrist' + S, sl(11 + o, 11 + o, 1));
      on('upperleg01' + S, (x, p) => split(x, q[0], q[13 + o], this.dir['th' + s], .5)); on('upperleg02' + S, sl(13 + o, 13 + o, 1)); on('lowerleg01' + S, sl(15 + o, 15 + o, 1)); on('lowerleg02' + S, sl(15 + o, 15 + o, 1)); on('foot' + S, sl(17 + o, 17 + o, 1)); for (let t = 1; t <= 5; t++) on(`toe${t}-1` + S, sl(19 + o, 19 + o, 1));
      for (let f = 1; f <= 5; f++) for (let k = 1; k <= 3; k++) on(`finger${f}-${k}${S}`, x => { if (this.fastHands) { x.copy(this.wq[bi['wrist' + S]]).multiply((this._fd ??= {})[S + f + k] ??= fingerDelta(this.fingers[S], f, k - 1, f === 1 ? .3 : .38).clone()); return; } const c = this.curl?.[s] || [.3, .3], each = this.curl?.f, value = each ? each[(s === 'L' ? 0 : 5) + f - 1] : c[f === 1 ? 1 : 0], delta = each ? (Array.isArray(value) ? value : value * 1.15) : value; x.copy(this.wq[bi['wrist' + S]]).multiply(fingerDelta(this.fingers[S], f, k - 1, delta)); });
    } return M;
  }
  /** write the result into the three.js skeleton */
  commit() {
    const { wq, wp, m } = this; for (let i = 0; i < this.n; i++) { const b = m.bones[i], p = m.parent[i]; if (p < 0) { if (b.name === 'root') { b.quaternion.copy(wq[i]); b.position.copy(wp[i]); } continue; }
      b.quaternion.copy(wq[p]).invert(); b.position.subVectors(wp[i], wp[p]).applyQuaternion(b.quaternion); b.quaternion.multiply(wq[i]); }
    m.group.updateMatrixWorld(true);
  }
  /** Set ten digit cascades (five per hand). Each entry may be a legacy scalar
   * or [MCP/CMC, PIP/MCP, DIP/IP] normalized flexion values. */
  setDigitalCurls(values) {
    if (!Array.isArray(values)) { this.clearDigitalCurls(); return null; }
    // Accept ten cascades, ten scalars, or a flat thirty-value joint array.
    const source = values.length === 30 && typeof values[0] === 'number' ? Array.from({ length: 10 }, (_, i) => values.slice(i * 3, i * 3 + 3)) : values.slice(0, 10);
    this._digital = source.map(v => Array.isArray(v) ? [0, 1, 2].map(j => clamp(Number.isFinite(+v[j]) ? +v[j] : 0, 0, 1.15)) : [clamp(Number.isFinite(+v) ? +v : 0, 0, 1.15), clamp(Number.isFinite(+v) ? +v : 0, 0, 1.15), clamp(Number.isFinite(+v) ? +v : 0, 0, 1.15)]);
    while (this._digital.length < 10) this._digital.push([0, 0, 0]);
    return this._digital;
  }
  clearDigitalCurls() { this._digital = null; if (this.curl) delete this.curl.f; return this; }

  /** Facial pose units: soft-tissue helper chains and the authored jaw-bearing
   * units are allowed. The cranium and all body joints remain outside the facial
   * control whitelist; the mandible stays a single rigid TMJ bone. */
  setFace(units) {
    this.faceQ.clear(); this.faceT.clear(); const P = this.m.core.meta.pose;
    for (const u in units) {
      const w = clamp(units[u], -.6, 1.3); if (Math.abs(w) < .004) continue; const o = P[u]; if (!o) continue;
      for (const b in o) {
        const i = this.bi[b]; if (i === undefined || !canDriveFacialBone(b, u, w)) continue;
        const a = o[b]; let q = this.faceQ.get(i); if (!q) this.faceQ.set(i, q = Q4());
        _q.set(a[0], a[1], a[2], a[3]); _q2.identity(); if (w < 0) _q.invert();
        _q2.slerp(_q, Math.abs(w)); q.multiply(_q2);
      }
    }
  }
  /** Add a local corrective rotation to a soft-tissue/helper, eye, or TMJ bone.
   * Body, neck, and cranial bones are deliberately rejected here. */
  addFaceRotation(name, q) {
    if (!canCorrectFacialBone(name)) return;
    const i = this.bi[name]; if (i === undefined) return;
    let f = this.faceQ.get(i); if (!f) this.faceQ.set(i, f = Q4()); f.multiply(q);
  }
  /** TMJ translation is expressed in the parent (head) rest frame and propagates
   * to every lower-arch child as one rigid body. */
  setFaceTranslation(name, v) {
    if (!canCorrectFacialBone(name)) return;
    const i = this.bi[name]; if (i === undefined) return;
    let t = this.faceT.get(i); if (!t) this.faceT.set(i, t = V3()); t.copy(v);
  }
  /** Small, bounded compound TMJ motion layered on the authored hinge. `hinge`
   * is an optional additional normalized opening; the normal speech path leaves
   * it at zero because JawDrop already owns the primary hinge. All glide values
   * are bounded before they reach the rigid mandible/lower-arch child chain. */
  applyTmj({ protrusion = 0, lateral = 0, hinge = 0, protrusionMm = null, lateralMm = null, mastication = 0, suprahyoid = 0 } = {}) {
    const p = clamp(Number.isFinite(protrusion) ? protrusion : 0, 0, 1), l = clamp(Number.isFinite(lateral) ? lateral : 0, -.3, .3);
    const h = clamp(Number.isFinite(hinge) ? hinge : 0, 0, 1.15);
    // Physical millimetres are accepted explicitly so external TMJ controllers
    // cannot accidentally mix metres and normalized shader channels. With no
    // physical override this is the original normalized rig calibration.
    const pMm = Number.isFinite(protrusionMm) ? clamp(protrusionMm, ...TMJ_LIMITS.protrusionMm) : p * TMJ_GLIDE_SCALE.protrusionMm;
    const lMm = Number.isFinite(lateralMm) ? clamp(lateralMm, ...TMJ_LIMITS.lateralMm) : l * TMJ_GLIDE_SCALE.lateralMmPerUnit;
    const pn = pMm / TMJ_GLIDE_SCALE.protrusionMm, ln = lMm / TMJ_GLIDE_SCALE.lateralMmPerUnit;
    if (h > 0) this.addFaceRotation('jaw', rotX(h * .12));
    this.addFaceRotation('jaw', rotY(ln * .018));
    this.setFaceTranslation('jaw', V3(lMm / 1000, -pn * .0002, pMm / 1000));
    // Muscle activation is a shader/state channel, not an extra mandible
    // translation; keeping it here avoids double-counting mastication.
    void mastication; void suprahyoid;
  }
  /** Store emotional posture offsets for the next setFromPose() FK evaluation. */
  setPosture(p = {}) {
    const out = this.posture ??= {};
    const limits = { headPitch: .35, headYaw: .60, headRoll: .25, neckPitch: .20, neckYaw: .35, neckRoll: .15 };
    for (const k of Object.keys(limits)) out[k] = Number.isFinite(p[k]) ? clamp(p[k], -limits[k], limits[k]) : 0;
  }

  /** analytic two-bone IK. limb 'arm'|'leg'. target = wrist / ankle position in world space. pole = direction the joint should point to */
  ik(limb, s, target, pole, weight = 1) {
    if (weight <= .001) return; const o = s === 'L' ? 0 : 1, arm = limb === 'arm', S = '.' + s, A = arm ? 7 + o : 13 + o, B = arm ? 9 + o : 15 + o, ka = arm ? 'ua' : 'th', kb = arm ? 'fa' : 'sh';
    const root = this.wp[this.bi[(arm ? 'upperarm01' : 'upperleg01') + S]], a = this.len[ka + s], b = this.len[kb + s]; const D = _d.subVectors(target, root); let l = D.length(); const mx = (a + b) * .9995; if (l > mx) { D.multiplyScalar(mx / l); l = mx; } const mn = Math.abs(a - b) + .03; if (l < mn) { D.setLength(mn); l = mn; } D.normalize();
    const ca = clamp((a * a + l * l - b * b) / (2 * a * l), -1, 1), sa = Math.sqrt(1 - ca * ca); const P = _p.copy(pole).addScaledVector(D, -pole.dot(D)); if (P.lengthSq() < 1e-6) P.set(0, 0, arm ? -1 : 1); P.normalize();
    const du = V3().copy(D).multiplyScalar(ca).addScaledVector(P, sa), mid = V3().copy(root).addScaledVector(du, a), dl = V3().copy(root).addScaledVector(D, l).sub(mid).normalize(); // hinge axis: same convention as the neutral frames (x = -hinge)
    const hinge = V3().crossVectors(du, dl); if (hinge.lengthSq() < 1e-8) hinge.crossVectors(P, D); if (!arm) hinge.negate(); hinge.normalize(); // knees fold the other way
    const qa = basis(du, hinge).multiply(this.N[ka + s]), qb = basis(dl, hinge).multiply(this.N[kb + s]); this.q[A].slerp(qa, weight); this.q[B].slerp(qb, weight);
  }
  /** centre of mass of the current pose (Winter segment mass fractions) */
  com(out = V3()) { out.set(0, 0, 0); const J = this.wp, b = this.bi; let t = 0; const add = (a, c, f, m) => { _v.copy(J[b[a]]).lerp(J[b[c]], f); out.addScaledVector(_v, m); t += m; }; add('spine05', 'spine03', .3, .20); add('spine03', 'neck01', .5, .30); add('head', 'head', 0, .08); for (const S of ['.L', '.R']) { add('upperarm01' + S, 'lowerarm01' + S, .44, .028); add('lowerarm01' + S, 'wrist' + S, .5, .022); add('upperleg01' + S, 'lowerleg01' + S, .43, .1); add('lowerleg01' + S, 'foot' + S, .43, .0465); add('foot' + S, 'toe1-1' + S, .5, .0145); } return out.multiplyScalar(1 / t); }
}
const _e = new THREE.Euler(), _d = V3(), _p = V3();
/** rotate `from` by a fraction of the twist (about axis d) that separates it from `to` */
function twist(out, from, to, d, t) { const r = _tq.copy(from).invert().multiply(to), pr = d.x * r.x + d.y * r.y + d.z * r.z; let a = 2 * Math.atan2(pr, r.w); if (a > Math.PI) a -= 2 * Math.PI; if (a < -Math.PI) a += 2 * Math.PI; out.copy(from).multiply(_q.setFromAxisAngle(d, a * t)); }
const _tq = Q4(); void X; void Y; void Z;
