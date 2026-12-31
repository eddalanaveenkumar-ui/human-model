// Muscle-like control: PD servos on every ragdoll joint, plus activation levels that drive visible muscle bulging.
import { clamp, damp } from '../core/math.js';
export class MuscleController {
  constructor() { this.strength = .35; this.act = { L: { biceps: 0, forearm: 0, quads: 0, calves: 0 }, R: { biceps: 0, forearm: 0, quads: 0, calves: 0 } }; this.effort = 0; }
  /** drive ragdoll joints towards a pose */
  drive(joints, p, strength) { const k = 260 * strength * strength + 6 * strength, d = 5 + 26 * strength; joints.motor('spine', p.spP, p.spY, p.spR, k * 1.6, d * 1.3); joints.motor('chest', p.chP, p.chY, p.chR, k * 1.6, d * 1.3); joints.motor('head', p.nkP + p.hdP, p.nkY + p.hdY, p.nkR + p.hdR, k * .9, d * 1.2);
    for (const [s, o] of [['L', 1], ['R', -1]]) { joints.motor('uarm' + s, -p['shF' + s], o * p['shR' + s], o * p['shA' + s], k * .7, d * .8); joints.motor('farm' + s, -p['elF' + s], 0, 0, k * .7, d * .7); joints.motor('hand' + s, -p['wrF' + s], 0, 0, k * .4, d * .6); joints.motor('thigh' + s, -p['hipF' + s], o * p['hipR' + s], o * p['hipA' + s], k, d); joints.motor('shin' + s, p['knF' + s], 0, 0, k, d); joints.motor('foot' + s, -p['anF' + s], 0, 0, k * .5, d * .7); } }
  update(dt, p, { speed = 0, load = 0, airborne = false, stance = { L: 1, R: 1 } } = {}) { this.effort = damp(this.effort, clamp(speed / 6 + load), 4, dt); for (const s of ['L', 'R']) { const a = this.act[s], q = (k, v) => { a[k] = damp(a[k], clamp(v, 0, 1.3), 10, dt); }; q('biceps', clamp(p['elF' + s] / 1.9) * .85 + load * .5); q('forearm', p['curl' + s] * .35 + load * .6); const st = airborne ? 0 : stance[s]; q('quads', clamp(p['knF' + s] / 1.4) * (.35 + .5 * st) + this.effort * .35 * st + (airborne ? 0 : .08)); q('calves', clamp(-p['anF' + s] / .45) * .9 + this.effort * .3 * st); } }
}
