import * as THREE from 'three';
import { clamp, lerp, ss, damp, rng } from './math-lite.js';
export { clamp, lerp, ss, damp, rng };
export const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export const Q4 = () => new THREE.Quaternion();
export const DEG = Math.PI / 180;
export const X = V3(1, 0, 0), Y = V3(0, 1, 0), Z = V3(0, 0, 1);
export const rotX = a => Q4().setFromAxisAngle(X, a), rotY = a => Q4().setFromAxisAngle(Y, a), rotZ = a => Q4().setFromAxisAngle(Z, a);
export const angDiff = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
/** critically-damped-ish spring used by every secondary motion system */
export class Spring3 {
  constructor(freq = 3, damping = .35) { this.f = freq; this.z = damping; this.x = V3(); this.v = V3(); }
  step(target, dt) {
    const w = 2 * Math.PI * this.f, n = Math.max(1, Math.ceil(dt / .006)), h = dt / n;
    for (let i = 0; i < n; i++) for (const c of ['x', 'y', 'z']) { this.v[c] += (w * w * (target[c] - this.x[c]) - 2 * this.z * w * this.v[c]) * h; this.x[c] += this.v[c] * h; }
    return this.x;
  }
  reset(p) { this.x.copy(p); this.v.set(0, 0, 0); }
}
