// Motion capture layer: samples the converted Mixamo clips and fits them to the current body.
// A clip stores, for every major joint, how far it has turned away from the T-pose. The retargeter knows how the
// T-pose looks on this particular skeleton, so the same clip works for every height, sex and build.
import * as THREE from 'three';
import { loadPack } from '../core/assets.js';
import { V3, Q4, clamp, rotY, rotZ, DEG } from '../core/math.js';
import { MID } from './Rig.js';
import { applyIdleFrame, stabilizeIdleFrame } from './IdleMotion.js';

const J = 21, SWAP = [0, 1, 2, 3, 4, 6, 5, 8, 7, 10, 9, 12, 11, 14, 13, 16, 15, 18, 17, 20, 19];
/** joints that belong to the upper body (used for aiming, reloading or punching while walking) */
export const UPPER = [0, .55, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0];

/** one sampled frame: joint turns, hip centre (metres, source scale), finger bends, contacts */
export class Frame {
  constructor() { this.q = Array.from({ length: J }, () => Q4()); this.hip = V3(); this.curl = new Float32Array(10); this.foot = [1, 1]; this.grip = [0, 0, 0, 0]; this.lr = V3(); this.idleWeight = 0; }
  copy(f) { f.q.forEach((q, i) => this.q[i].copy(q)); this.hip.copy(f.hip); this.curl.set(f.curl); for (let i = 0; i < 2; i++) this.foot[i] = f.foot[i]; for (let i = 0; i < 4; i++) this.grip[i] = f.grip[i]; this.lr.copy(f.lr); this.idleWeight = f.idleWeight || 0; return this; }
  /** mix towards another frame; `mask` limits the mix to some joints */
  mix(f, w, mask = null) { if (w <= 0) return this; for (let i = 0; i < J; i++) { const k = mask ? mask[i] * w : w; if (k > 0) this.q[i].slerp(f.q[i], k); } for (let i = 0; i < 10; i++) this.curl[i] += (f.curl[i] - this.curl[i]) * w; this.lr.lerp(f.lr, w);
    if (!mask) this.idleWeight += ((f.idleWeight || 0) - this.idleWeight) * w;
    else {
      // Only an arm blend can change the standing-idle splay weight. Taking
      // the lower of the two weights prevents a walk or weapon upper-body
      // layer from being mistaken for a fully relaxed standing idle.
      const armMix = clamp(Math.max(mask[7] || 0, mask[8] || 0, mask[9] || 0, mask[10] || 0, mask[11] || 0, mask[12] || 0) * w, 0, 1), target = Math.min(this.idleWeight, f.idleWeight || 0);
      this.idleWeight += (target - this.idleWeight) * armMix;
    }
    if (!mask) { this.hip.lerp(f.hip, w); if (w > .5) { for (let i = 0; i < 2; i++) this.foot[i] = f.foot[i]; for (let i = 0; i < 4; i++) this.grip[i] = f.grip[i]; } } return this; }
  mirror() { const t = this.q.map(q => q.clone()); for (let i = 0; i < J; i++) { const s = t[SWAP[i]]; this.q[i].set(s.x, -s.y, -s.z, s.w); } this.hip.x *= -1; for (let i = 0; i < 5; i++) { const a = this.curl[i]; this.curl[i] = this.curl[i + 5]; this.curl[i + 5] = a; } this.foot.reverse(); [this.grip[0], this.grip[1], this.grip[2], this.grip[3]] = [this.grip[1], this.grip[0], this.grip[3], this.grip[2]]; return this; }
}

/** the captured idle is a wide, bent-knee ready stance. Bring the feet under the hips, straighten the legs, let the shoulders drop and open the chest a little. */
function relax(f) { for (const i of [13, 14, 15, 16, 17, 18, 19, 20]) f.q[i].slerp(_id, .58); for (const [i, k] of [[7, 1], [8, -1], [9, 1], [10, -1], [11, 1], [12, -1]]) f.q[i].premultiply(_a.setFromAxisAngle(_z, -k * .16)); f.q[5].premultiply(_a.setFromAxisAngle(_z, -.05)); f.q[6].premultiply(_a.setFromAxisAngle(_z, .05)); f.q[2].premultiply(_a.setFromAxisAngle(_x, -.045)); f.hip.y += .02; }
const _id = Q4(), _z = V3(0, 0, 1), _x = V3(1, 0, 0);

export class MotionLibrary {
  static async load() { const l = new MotionLibrary(), p = await loadPack('motions'); l.p = p; l.src = p.meta.source; l.clips = new Map(); l._idleBases = new Map(); for (const c of p.meta.clips) l.clips.set(c.name, l._prepare(c)); return l; }
  get(n) { const c = this.clips.get(n); if (!c) throw new Error('No movement called ' + n); return c; }
  _prepare(c) { const { h, k } = this.p, n = c.frames, o = c.start, m = [0, 0]; for (let i = 0; i < n; i++) { const u = i / (n - 1); m[0] += (h[(o + i) * 3] - c.net[0] * u) / n; m[1] += (h[(o + i) * 3 + 2] - c.net[2] * u) / n; }
    c.mean = m; c.first = V3(h[o * 3], h[o * 3 + 1], h[o * 3 + 2]); c.last = c.first.clone().add(V3(...c.net)); c.speed = Math.hypot(c.net[0], c.net[2]) / c.duration; c.stride = Math.hypot(c.net[0], c.net[2]);
    c.strike = 0; for (let i = 1; i < n; i++) if (k[(o + i) * 2] && !k[(o + i - 1) * 2]) { c.strike = i / (n - 1); break; } return c; }
  /** @param drift remove the travel of a looping clip so the character stays over its root
   *  @param idle apply the shared standing-idle layer to Breathing Idle
   *  @param seed choose a repeatable phase for that layer */
  sample(name, t, out, { loop = true, drift = true, idle = true, seed = 1 } = {}) {
    const c = typeof name === 'string' ? this.get(name) : name, { q, h, r, c: cu, k, g } = this.p, D = c.duration, idleTime = t;
    t = loop ? ((t % D) + D) % D : clamp(t, 0, D);
    const x = t * 30, i = Math.min(c.frames - 2, x | 0), f = x - i, a = c.start + i, b = a + 1;
    for (let j = 0; j < J; j++) { const A = (a * J + j) * 4, B = (b * J + j) * 4; _a.set(q[A], q[A + 1], q[A + 2], q[A + 3]).normalize(); _b.set(q[B], q[B + 1], q[B + 2], q[B + 3]).normalize(); out.q[j].slerpQuaternions(_a, _b, f); }
    const L = (s, z) => s[a * 3 + z] + (s[b * 3 + z] - s[a * 3 + z]) * f; out.hip.set(L(h, 0), L(h, 1), L(h, 2)); out.lr.set(L(r, 0), L(r, 1), L(r, 2)); if (drift) { const u = t / D; out.hip.x -= c.net[0] * u + c.mean[0]; out.hip.z -= c.net[2] * u + c.mean[1]; }
    for (let j = 0; j < 10; j++) out.curl[j] = (cu[a * 10 + j] + (cu[b * 10 + j] - cu[a * 10 + j]) * f) / 255; const n = f < .5 ? a : b; for (let j = 0; j < 2; j++) out.foot[j] = k[n * 2 + j]; for (let j = 0; j < 4; j++) out.grip[j] = g[n * 4 + j];
    // Frames are reusable scratch objects. Never let a previous idle sample
    // suppress splay on a newly sampled walk, action, or weapon clip.
    out.idleWeight = 0;
    if (c.name === 'Breathing Idle') {
      if (!idle) relax(out);
      else {
        let base = this._idleBases?.get(c);
        if (!base) {
          base = new Frame(); this.sample(c, 0, base, { idle: false }); stabilizeIdleFrame(base, this.src.hipY);
          (this._idleBases ??= new Map()).set(c, base);
        }
        applyIdleFrame(out, base, idleTime, seed);
      }
    }
    return out;
  }
}

export class Retargeter {
  constructor(rig, src) { this.rig = rig; this.src = src; this.A = Array.from({ length: J }, () => Q4()); this.rebind(); }
  /** after every shape change: how does the T-pose look on this body? */
  rebind() {
    const { rig, src, A } = this; for (const s of ['L', 'R']) { const k = s === 'L' ? 1 : -1, S = '.' + s, up = rotZ(k * Math.PI / 2);
      A[MID['uarm' + s]].copy(up).multiply(rig.N['ua' + s]); A[MID['farm' + s]].copy(up).multiply(rig.N['fa' + s]);
      const H = rig.fingers[S], from = _m.makeBasis(H.along, H.palm, V3().crossVectors(H.along, H.palm)).clone(), al = V3(k, 0, 0), pa = V3(0, -1, 0), to = new THREE.Matrix4().makeBasis(al, pa, V3().crossVectors(al, pa)); A[MID['hand' + s]].setFromRotationMatrix(to.multiply(from.transpose()));
      A[MID['thigh' + s]].copy(rig.N['th' + s]); A[MID['shin' + s]].setFromUnitVectors(rig.dir['sh' + s], V3(...src.shin).multiply(V3(k, 1, 1)).normalize());
      const t = rig['toeOff' + s], y = rotY(-Math.atan2(t.x, t.z)); A[MID['foot' + s]].copy(y); A[MID['toe' + s]].copy(y); }
    this.srcLeg = V3(...src.thigh).length() + V3(...src.shin).length(); this.k = rig.legLen / this.srcLeg; this.hipMid = rig.hipOffL.clone().add(rig.hipOffR).multiplyScalar(.5); this.srcTh = V3(...src.thigh); this.srcSh = V3(...src.shin); this.stand = src.hipY - src.ankleY;
    this.armK = rig.armLen / (V3(...src.uarm).length() + V3(...src.farm).length()); this.splay = 0;
  }
  /** hip-centre height above the floor for a source height */
  hipY(y) { return this.rig.ankleH + (y - this.src.ankleY) * this.k; }
  /** write a frame into the rig. rootP / rootQ place the clip's origin in the world */
  apply(f, rootP, rootQ) {
    const { rig, A } = this, q = rig.q; for (let i = 0; i < J; i++) q[i].copy(rootQ).multiply(f.q[i]).multiply(A[i]);
    // Wide hips, thick thighs or big lats push the arms outwards. The
    // stabilized standing-idle chain already has its own clearance, so fade
    // this legacy correction with the frame's idle weight instead of adding
    // it on top of the neutral pose. Every non-idle frame keeps the old value.
    const splay = this.splay * (1 - clamp(f.idleWeight || 0, 0, 1));
    if (splay > .001) for (const [s, k] of [['L', 1], ['R', -1]]) { const i = MID['uarm' + s]; _v.copy(rig.dir['ua' + s]).applyQuaternion(q[i]); const out = _p.set(k, 0, 0).applyQuaternion(q[MID.chest]).dot(_v), need = Math.sin(splay) - out, down = clamp(-_v.y * 1.6 - .5); if (down > 0 && need > 0) { const g = Math.asin(Math.min(.6, need)) * down; _w.set(0, 0, 1).applyQuaternion(q[MID.chest]); _a.setFromAxisAngle(_w, k * g); for (const n of ['uarm', 'farm', 'hand']) q[MID[n + s]].premultiply(n === 'uarm' ? _a : _b.setFromAxisAngle(_w, k * g * .45)); } }
    _v.set(f.hip.x * this.k, this.hipY(f.hip.y), f.hip.z * this.k).applyQuaternion(rootQ).add(rootP); rig.pelvisPos.copy(_v).sub(_w.copy(this.hipMid).applyQuaternion(q[0]));
    for (const [s, k] of [['L', 1], ['R', -1]]) this._leg(f, s, k, rootQ);
    rig.curl = { L: [f.curl[2], f.curl[0]], R: [f.curl[7], f.curl[5]], f: f.curl };
  }
  /** different thigh / shin proportions: keep the ankle where the actor had it by re-solving the knee in its own plane */
  _leg(f, s, k, rootQ) {
    const { rig } = this, T = MID['thigh' + s], S = MID['shin' + s], a = rig.len['th' + s], b = rig.len['sh' + s]; const u = _v.copy(rig.dir['th' + s]).applyQuaternion(rig.q[T]), l = _w.copy(rig.dir['sh' + s]).applyQuaternion(rig.q[S]);
    const sg = _p.set(k, 1, 1), D = V3().copy(this.srcTh).multiply(sg).applyQuaternion(f.q[T]).add(V3().copy(this.srcSh).multiply(sg).applyQuaternion(f.q[S])).applyQuaternion(rootQ).multiplyScalar(this.k); let d = clamp(D.length(), Math.abs(a - b) + .02, (a + b) * .9998); D.normalize();
    const P = V3().copy(u).addScaledVector(D, -u.dot(D)); if (P.lengthSq() < 1e-5) return; P.normalize(); const ca = clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1), sa = Math.sqrt(1 - ca * ca), nu = V3().copy(D).multiplyScalar(ca).addScaledVector(P, sa), nl = V3().copy(D).multiplyScalar(d).addScaledVector(nu, -a).normalize();
    rig.q[T].premultiply(_a.setFromUnitVectors(u, nu)); rig.q[S].premultiply(_a.setFromUnitVectors(l, nl));
  }
}
const _a = Q4(), _b = Q4(), _m = new THREE.Matrix4(), _v = V3(), _w = V3(), _p = V3(); void DEG;
