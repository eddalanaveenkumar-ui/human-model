// Skin and muscle deformation: muscle bellies shorten and swell with joint flexion, plus breathing.
export class SkinDeformation {
  constructor(model) { this.m = model; this.breath = 0; this.rate = .25; }
  update(dt, muscles, state) { const F = this.m.mats.flex, k = .35 + state.muscle * .9, soft = 1 - state.weight * .35, amp = [.0085, .0032, .0060, .0052]; for (const [s, u] of [['L', F.uFlexL.value], ['R', F.uFlexR.value]]) { const a = muscles.act[s]; u.set(a.biceps * amp[0] * k * soft, a.forearm * amp[1] * k * soft, a.quads * amp[2] * k * soft, a.calves * amp[3] * k * soft); }
    const target = .24 + muscles.effort * .55; this.rate += (target - this.rate) * (1 - Math.exp(-dt * .7)); this.breath += dt * this.rate; this.b = .5 - .5 * Math.cos(this.breath * 6.2832); this.bAmp = .6 + muscles.effort * 1.2; }
  /** folds in clothes and the shape of the seat follow the joint angles */
  joints(p, rig) { const B = this.m.mats.bend, S = Math.min(1, rig.legLen / .86); for (const [s, u, x] of [['L', B.uBendL.value, 1], ['R', B.uBendR.value, -1]]) { u.set(p['elF' + s], p['knF' + s], p['hipF' + s], Math.abs(p['shF' + s])); const f = clampS((p['hipF' + s] - .55) / 1.35); rig.corr['glute.' + s].set(-x * .004 * f, .012 * f * S, .021 * f * S); } }
  apply(p) { const b = this.b * this.bAmp; p.chP -= b * .016; p.spP += b * .006; p.clavUpL += b * .022; p.clavUpR += b * .022; p.hdP += b * .008; p.py += b * .0012; }
}
const clampS = v => { v = v < 0 ? 0 : v > 1 ? 1 : v; return v * v * (3 - 2 * v); };
