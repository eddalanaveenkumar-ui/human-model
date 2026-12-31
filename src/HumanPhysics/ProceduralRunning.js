// Running / sprinting: shorter stance, flight phase, deeper knee drive and forward lean.
import { DEG, lerp, clamp } from '../core/math.js';
import { cyc } from './ProceduralWalking.js';
const HIP = cyc([[0, 36], [.14, 27], [.34, -10], [.42, -11], [.6, 18], [.78, 52], [.9, 47]]), KNEE = cyc([[0, 16], [.13, 40], [.3, 20], [.4, 22], [.55, 74], [.68, 100], [.84, 58], [.95, 22]]), ANK = cyc([[0, 4], [.16, 21], [.32, -14], [.41, -24], [.58, -6], [.8, 5]]), TOE = cyc([[0, 6], [.12, 0], [.28, 14], [.36, 32], [.45, 8], [.7, 0], [.9, 6]]);
export const RUN = { stance: .38, strideLen: v => lerp(1.7, 3.6, clamp((v - 2.2) / 4.6)) };
export function sampleRun(p, phase, v) {
  const a = clamp(.62 + (v - 2.4) * .11, .6, 1.12), c = Math.cos(phase * 6.2832), k2 = Math.cos(phase * 12.566);
  for (const [k, o] of [['L', 0], ['R', .5]]) { const t = phase + o; p['hipF' + k] = (HIP(t) * a + 4) * DEG; p['knF' + k] = KNEE(t) * a * DEG; p['anF' + k] = ANK(t) * a * DEG; p['toF' + k] = TOE(t) * a * DEG; const ar = Math.cos((t + .5) * 6.2832); p['shF' + k] = (ar * 40 * a - 8) * DEG; p['shA' + k] = 11 * DEG; p['shR' + k] = -18 * DEG; p['elF' + k] = (86 + ar * 14) * DEG; p['hipA' + k] = 0; p['hipR' + k] = 2 * DEG; p['pron' + k] = 30 * DEG; p['curl' + k] = .75; p['thumb' + k] = .7; }
  p.pY = -c * 8 * a * DEG; p.pR = -Math.sin((phase + .1) * 6.2832) * 3 * a * DEG; p.px = 0; p.pP = (8 + v * 1.1) * DEG; p.spP = 2 * DEG; p.chY = c * 15 * a * DEG; p.chP = 2 * DEG; p.nkY = -c * 4 * a * DEG; p.hdY = -c * 3 * a * DEG; p.nkP = -3 * DEG; p.hdP = -(6 + v * .6) * DEG; p.flight = Math.max(0, -Math.cos((phase * 2 - .19) * 6.2832)) * (.018 + v * .0085); void k2; return p;
}
