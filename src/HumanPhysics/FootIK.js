// Foot planting, ground adaptation and slope handling. Stance feet are locked in the world, swing feet clear obstacles.
import * as THREE from 'three';
import { V3, Q4, clamp, damp, ss } from '../core/math.js';
import { MID } from '../human/Rig.js';
const UP = V3(0, 1, 0);
export class FootIK {
  constructor(rig, col) { this.rig = rig; this.col = col; this.f = { L: this._foot(), R: this._foot() }; this.drop = 0; this.enabled = true; this.slip = 0; }
  _foot() { return { lock: null, w: 0, n: V3(0, 1, 0), h: 0, y: 0, stance: false, ankle: V3(), yaw: Q4() }; }
  reset() { for (const s of ['L', 'R']) { this.f[s].lock = null; this.f[s].w = 0; this.f[s].h = 0; } this.drop = 0; }
  /** @param stance {L,R} 0..1 how strongly each foot should be on the ground, @param baseY ground height at the root */
  solve(stance, baseY, dt, { mu = 1, up = UP } = {}) {
    const { rig, col } = this, S = ['L', 'R']; if (!this.enabled) return; void up;
    for (const s of S) { const f = this.f[s], a = f.ankle.copy(rig.wp[rig.bi['foot.' + s]]), st = stance[s]; const planted = st > .5, ball = _c.copy(rig.wp[rig.bi['toe3-1.' + s]]), bx = ball.x - a.x, bz = ball.z - a.z; // the ball of the foot stays put while the heel lifts and the ankle rolls over it
      if (planted && !f.lock) f.lock = ball.clone(); if (!planted && f.lock) { f.rel = f.lock.clone(); f.lock = null; f.w = Math.min(f.w, .999); }
      if (f.lock) { const lx = f.lock.x - bx, lz = f.lock.z - bz, e = Math.hypot(lx - a.x, lz - a.z); if (e > .24 * (mu < .3 ? .15 : 1)) { const k = 1 - Math.exp(-14 * dt); f.lock.x += (ball.x - f.lock.x) * k; f.lock.z += (ball.z - f.lock.z) * k; this.slip = Math.max(this.slip, e); } f.w = damp(f.w, mu < .2 ? .25 : 1, 26, dt); f.tx = a.x + (f.lock.x - ball.x) * f.w; f.tz = a.z + (f.lock.z - ball.z) * f.w; }
      else { f.w = damp(f.w, 0, 14, dt); const r = f.rel || a; f.tx = a.x + (r.x - a.x) * f.w * .0; f.tz = a.z + (r.z - a.z) * 0; }
      // probe heel and ball of the foot, use the higher support and the slope between them
      const q = rig.q[MID['foot' + s]], fw = V3(0, 0, 1).applyQuaternion(q); fw.y = 0; fw.normalize(); const p = V3(f.tx, baseY, f.tz), g0 = col.ground(_a.copy(p).addScaledVector(fw, -.03), .75, 1.2), g1 = col.ground(_b.copy(p).addScaledVector(fw, .13), .75, 1.2);
      let h = baseY, n = UP; if (g0 || g1) { const y0 = g0 ? g0.point.y : -9, y1 = g1 ? g1.point.y : -9; h = Math.max(y0, y1 - .10); n = (y0 > y1 - .03 && g0 ? g0 : g1 || g0).normal; f.surface = (g0 || g1).surface; } if (Math.abs(h - baseY) > .6) h = baseY; if (n.y < .55) n = UP;
      f.h = damp(f.h, h - baseY, planted ? 30 : 18, dt); f.n.lerp(n, 1 - Math.exp(-16 * dt)).normalize(); f.st = st; }
    // pelvis follows the lower foot so both legs can reach
    const lo = Math.min(this.f.L.h * ss(0, .5, stance.L) + (stance.L < .5 ? Math.max(0, this.f.L.h) : 0), this.f.R.h * ss(0, .5, stance.R) + (stance.R < .5 ? Math.max(0, this.f.R.h) : 0)); this.drop = damp(this.drop, clamp(lo, -.4, .3), 14, dt);
    if (Math.abs(this.drop) > 1e-4) { rig.pelvisPos.y += this.drop; rig.compute(); }
    for (const s of S) { const f = this.f[s], F = MID['foot' + s], fq = rig.q[F]; const lift = Math.max(0, f.ankle.y - baseY - rig.ankleH), k = 1 - ss(.02, .22, lift); // align foot with terrain
      const tilt = Q4().setFromUnitVectors(UP, f.n); const tq = Q4().slerp(tilt, k); const t = V3(f.tx, f.ankle.y + f.h, f.tz); t.addScaledVector(f.n.clone().sub(UP), rig.ankleH * k);
      const pole = V3(0, 0, 1).applyQuaternion(rig.q[MID['thigh' + s]].clone().multiply(rig.N['th' + s].clone().invert())); pole.y *= .2; rig.ik('leg', s, t, pole.normalize()); fq.premultiply(tq); rig.q[MID['toe' + s]].premultiply(tq); }
  }
}
const _a = V3(), _b = V3(), _c = V3(); void THREE;
