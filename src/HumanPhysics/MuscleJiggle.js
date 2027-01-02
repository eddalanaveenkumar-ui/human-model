// Soft-tissue bounce: each muscle belly is a damped spring shaken by its limb's vertical acceleration.
const SEG = [['upperarm01', 'lowerarm01', .6], ['lowerarm01', 'wrist', .4], ['upperleg01', 'lowerleg01', 1], ['lowerleg01', 'foot', .9]];
const W = 2 * Math.PI * 6, ZETA = .22, LIMIT = .007; // 6 Hz, lightly damped, at most 7 mm

export class MuscleJiggle {
  constructor() { this.s = { L: SEG.map(() => ({ y: null, v: 0, x: 0, dx: 0 })), R: SEG.map(() => ({ y: null, v: 0, x: 0, dx: 0 })) }; }
  /** @returns offsets in metres for [biceps, forearm, quads, calves] on one side */
  step(side, rig, dt, softness) {
    return SEG.map(([a, b, gain], i) => {
      const s = this.s[side][i], y = (rig.wp[rig.bi[a + '.' + side]].y + rig.wp[rig.bi[b + '.' + side]].y) / 2;
      if (!(dt > 0)) return s.x;
      // first frame, teleport or long stall: start again from rest
      if (s.y === null || Math.abs(y - s.y) > .4 || dt > .1) { s.y = y; s.v = s.x = s.dx = 0; return 0; }
      const v = (y - s.y) / dt, acc = Math.max(-40, Math.min(40, (v - s.v) / dt)); s.y = y; s.v = v;
      const n = Math.ceil(dt * 240), h = dt / n;
      for (let k = 0; k < n; k++) { s.dx += (-W * W * s.x - 2 * ZETA * W * s.dx - acc * gain * softness * .5) * h; s.x += s.dx * h; }
      s.x = Math.max(-LIMIT, Math.min(LIMIT, s.x)); return s.x;
    });
  }
}
