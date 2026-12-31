// Joint definitions and anatomical limits (radians). Every body frame is the anatomical frame, so x = -flexion, y = rotation, z = abduction.
import { RAPIER } from './CollisionSystem.js';
export const LIMITS = { spine: [[-.35, .55], [-.35, .35], [-.35, .35]], chest: [[-.3, .5], [-.4, .4], [-.3, .3]], head: [[-.7, .75], [-.8, .8], [-.5, .5]], uarmL: [[-1.5, .9], [-.9, .9], [-.35, 1.45]], farmL: [[-2.3, -.05], [-.06, .06], [-.06, .06]], handL: [[-.9, .9], [-.3, .3], [-.35, .35]], thighL: [[-1.5, .35], [-.45, .45], [-.25, .65]], shinL: [[.03, 2.2], [-.05, .05], [-.05, .05]], footL: [[-.35, .65], [-.2, .2], [-.25, .25]] };
for (const k of ['uarm', 'farm', 'hand', 'thigh', 'shin', 'foot']) { const l = LIMITS[k + 'L']; LIMITS[k + 'R'] = [l[0], [-l[1][1], -l[1][0]], [-l[2][1], -l[2][0]]]; }
export class JointPhysics {
  constructor(col) { this.col = col; this.joints = {}; }
  connect(name, parent, child, a1, a2) { const j = this.col.world.createImpulseJoint(RAPIER.JointData.spherical(a1, a2), parent, child, true); j.setContactsEnabled(false); LIMITS[name].forEach(([lo, hi], i) => j.rawSet.jointSetLimits(j.handle, 3 + i, lo, hi)); this.joints[name] = j; return j; }
  /** servo towards an angle; strength 0 = limp, 1 = braced */
  motor(name, x, y, z, stiffness, damping) { const j = this.joints[name], L = LIMITS[name]; [x, y, z].forEach((v, i) => { j.rawSet.jointConfigureMotorPosition(j.handle, 3 + i, Math.min(L[i][1], Math.max(L[i][0], v)), stiffness, damping); }); }
  dispose() { for (const k in this.joints) this.col.world.removeImpulseJoint(this.joints[k], false); this.joints = {}; }
}
