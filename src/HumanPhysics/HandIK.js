// Hands reach real world points: door handles, crates, climbing holds, steering wheel, held objects.
import { V3, Q4, damp, clamp } from '../core/math.js';
import { MID } from '../human/Rig.js';
export class HandIK {
  constructor(rig) { this.rig = rig; const hand = () => ({ w: 0, wv: 0, t: V3(), tv: V3(), on: false }); this.h = { L: hand(), R: hand() }; }
  /** @param palm optional direction the palm should face, @param fingers optional finger direction */
  reach(s, target, { palm = null, fingers = null, speed = 10, curl = null } = {}) { const h = this.h[s]; if (h.w < .02) { h.t.copy(target); h.tv.set(0, 0, 0); } h.goal = V3().copy(target); h.on = true; h.rel = null; h.palm = palm; h.fingers = fingers; h.speed = speed; h.curl = curl; }
  release(s) { if (s) this.h[s].on = false; else this.h.L.on = this.h.R.on = false; }
  solve(dt) { const { rig } = this; let any = false; for (const s of ['L', 'R']) { const h = this.h[s];
      // critically damped: the hand eases out of rest and eases back in, like a limb with mass
      const wk = h.on ? Math.min(24, (h.speed || 10) * 1.1) : 5.5, x = h.w - (h.on ? 1 : 0), c = h.wv + wk * x, e = Math.exp(-wk * dt); h.w = (h.on ? 1 : 0) + (x + c * dt) * e; h.wv = (h.wv - wk * c * dt) * e; if (h.w < .004 && !h.on) { h.w = h.wv = 0; continue; } any = true;
      // a released hand travels with the body instead of staying pinned to the old world point
      if (!h.on) { h.rel ??= h.t.clone().sub(rig.pelvisPos); h.t.copy(rig.pelvisPos).add(h.rel); } else { const k = Math.min(30, (h.speed || 10) * 1.5), f = Math.exp(-k * dt); _x.subVectors(h.t, h.goal); _c.copy(_x).multiplyScalar(k).add(h.tv); h.t.copy(h.goal).add(_x.addScaledVector(_c, dt).multiplyScalar(f)); h.tv.addScaledVector(_c, -k * dt).multiplyScalar(f); }
      const o = s === 'L' ? 1 : -1, chest = rig.q[2]; let wrist = h.t.clone(); const HI = MID['hand' + s]; let hq = null;
      if (h.fingers) { const f = h.fingers.clone().normalize(), p = (h.palm || V3(0, -1, 0)).clone(); p.addScaledVector(f, -p.dot(f)).normalize(); hq = handFrame(rig, s, f, p); wrist.addScaledVector(f, -rig.m.heads[rig.bi['wrist.' + s]].distanceTo(rig.m.heads[rig.bi['finger3-1.' + s]]) * .95).addScaledVector(p, -.02); }
      const pole = V3(o * .55, -.75, -.55).applyQuaternion(chest); // elbows out, down and back
      const w = clamp(h.w); rig.ik('arm', s, wrist, pole, w); if (hq) rig.q[HI].slerp(hq, w); else rig.q[HI].slerp(rig.q[MID['farm' + s]], w * .8); if (h.curl != null && rig.curl) rig.curl[s] = [rig.curl[s][0] * (1 - w) + h.curl * w, rig.curl[s][1] * (1 - w) + h.curl * .8 * w]; }
    if (any) rig.compute(); }
}
const _x = V3(), _c = V3();
/** world rotation for the hand bone so that fingers point along f and the palm faces p */
function handFrame(rig, s, f, p) { const H = n => rig.m.heads[rig.bi[n + '.' + s]], along = V3().subVectors(H('finger3-1'), H('wrist')).normalize(), across = V3().subVectors(H('finger5-1'), H('finger2-1')).normalize(); const nrm = V3().crossVectors(along, across).normalize(); if (s === 'L') nrm.negate(); // out of the palm in the rest pose
  const m = (a, b) => { const c = V3().crossVectors(a, b); return Q4().setFromRotationMatrix(M.makeBasis(a, b, c)); }; const a = along, b = nrm.addScaledVector(a, -nrm.dot(a)).normalize(); return m(f, p).multiply(m(a, b).invert()); }
import { Matrix4 } from 'three'; const M = new Matrix4();
