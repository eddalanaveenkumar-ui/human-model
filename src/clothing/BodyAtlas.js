// A map of the body that is the same for every man and woman. Each skin vertex knows where it sits on the neutral figure
// (decimetres: x right-left, y up, z front) and along the limbs, so one garment description fits all of them.
import { V3, clamp, ss } from '../core/math.js';
const SK = 13380, Q = V3();
/** centre line of the trunk seen from the side */
const ZC = [[-1, .30], [.3, .30], [1.2, .38], [2.1, .56], [3, .70], [3.9, .56], [4.8, .33], [5.4, .24], [6.2, .2]];
export const zc = y => { let i = 0; while (i < ZC.length - 2 && y > ZC[i + 1][0]) i++; const [a, p] = ZC[i], [b, q] = ZC[i + 1]; return p + (q - p) * clamp((y - a) / (b - a)); };

export class BodyAtlas {
  static of(m) { return BodyAtlas.one ??= new BodyAtlas(m); }
  constructor(m) {
    const V = m.V0, J = n => m._joint(m.core.meta.bones[m.boneIndex[n]][2], V, V3()).multiplyScalar(10), A = new Set(Object.entries(m.boneIndex).filter(([n]) => /upperarm|lowerarm|wrist|finger|metacarpal/.test(n)).map(x => x[1]));
    const seg = (a, b, f) => { const p = J(a), d = J(b).sub(p), L = d.length(); d.normalize(); const F = f.clone().addScaledVector(d, -f.dot(d)).normalize(); return { p, d, L, F, S: V3().crossVectors(d, F) }; }; const ua = seg('upperarm01.L', 'lowerarm01.L', V3(0, .1, 1)), fa = seg('lowerarm01.L', 'wrist.L', V3(-.4, .8, .6)), th = seg('upperleg01.L', 'lowerleg01.L', V3(0, 0, 1)), sh = seg('lowerleg01.L', 'foot.L', V3(0, 0, 1)); if (ua.S.x < 0) ua.S.negate(); if (fa.S.x < 0) fa.S.negate(); if (th.S.x < 0) th.S.negate(); if (sh.S.x < 0) sh.S.negate();
    this.info = []; for (let i = 0; i < SK; i++) { const x = V[i * 3] * 10, y = V[i * 3 + 1] * 10, z = V[i * 3 + 2] * 10; let arm = 0; for (let k = 0; k < 4; k++) if (A.has(m.bi[i * 4 + k])) arm += m.bw[i * 4 + k]; const o = { x, y, z, arm, s: -1, l: 0, c: 1, d: 0, r: 0 }; const on = (g, base) => { Q.set(Math.abs(x), y, z).sub(g.p); const t = Q.dot(g.d); Q.addScaledVector(g.d, -t); o.r = Q.length(); o.c = Q.dot(g.F) / (o.r || 1); o.d = Q.dot(g.S) / (o.r || 1); return base + t / g.L; };
      if (arm > .5) { o.s = on(fa, 1); if (o.s < 1) o.s = Math.min(1, on(ua, 0)); } else if (y < .5) { o.l = on(sh, 1); if (o.l < 1) o.l = clamp(on(th, 0)); } else if (y > 3.2 && Math.abs(x) > 1.0) on(ua, 0); this.info.push(o); }
    const q = m.core.quads; this.quads = q; this.count = SK; this.ao = m.core.ao; this.inv = new Map([...m.body.topo.used].map((v, i) => [v, i]));
  }
  /** a tailor's dress form: hollows and small details that cloth bridges (cleavage of the seat, crotch, navel, chest points) are smoothed over */
  _form(P, N) {
    const q = this.quads, n = SK; if (!this.adj) { const A = Array.from({ length: n }, () => new Set()); for (let f = 0; f < q.length; f += 4) for (let c = 0; c < 4; c++) { const a = q[f + c], b = q[f + (c + 1) % 4]; if (a !== b && a < n && b < n) { A[a].add(b); A[b].add(a); } } this.adj = A.map(s => [...s]); this.soft = Float32Array.from(this.info, v => { const x = Math.abs(v.x), g = (a, w) => Math.exp(-(a / w) * (a / w)); if (v.arm > .3) return 0; return Math.min(1, 1.1 * g(x, .42) * (v.z < .1 ? g(v.y - .35, .75) : 0) + .10 * g(x, .3) * g(v.y + .5, .3) + 1.3 * g(x, .22) * (v.z > .8 ? g(v.y - 1.85, .32) : 0) + (v.z > .7 ? 1.9 * g(Math.hypot(x - .79, v.y - 3.82), .36) : 0) + .5 * (v.z > .6 ? g(x, .35) * g(v.y - 3.9, .9) : 0)); }); }
    const D = P.slice(), L = []; for (let i = 0; i < n; i++) if (this.soft[i] > .03) L.push(i); for (let it = 0; it < 130; it++) for (const i of L) { const A = this.adj[i], w = this.soft[i] * .6; for (let c = 0; c < 3; c++) { let s = 0; for (const j of A) s += D[j * 3 + c]; D[i * 3 + c] += (s / A.length - D[i * 3 + c]) * w; } }
    const M = N.slice(), a = V3(), b = V3(), touch = new Uint8Array(n); for (const i of L) { touch[i] = 1; M[i * 3] = M[i * 3 + 1] = M[i * 3 + 2] = 0; } const g = (o, i, j) => o.set(D[i * 3] - D[j * 3], D[i * 3 + 1] - D[j * 3 + 1], D[i * 3 + 2] - D[j * 3 + 2]); for (let f = 0; f < q.length; f += 4) { const [i, j, k, l] = [q[f], q[f + 1], q[f + 2], q[f + 3]]; if (!touch[i] && !touch[j] && !touch[k] && !touch[l] || i >= n || j >= n || k >= n || l >= n) continue; g(a, k, i); g(b, l, j); a.cross(b); for (const v of [i, j, k, l]) if (touch[v]) { M[v * 3] += a.x; M[v * 3 + 1] += a.y; M[v * 3 + 2] += a.z; } } for (const i of L) { const l = Math.hypot(M[i * 3], M[i * 3 + 1], M[i * 3 + 2]) || 1; for (let c = 0; c < 3; c++) M[i * 3 + c] /= l; }
    const sink = new Float32Array(n); for (const i of L) sink[i] = Math.max(0, (P[i * 3] - D[i * 3]) * M[i * 3] + (P[i * 3 + 1] - D[i * 3 + 1]) * M[i * 3 + 1] + (P[i * 3 + 2] - D[i * 3 + 2]) * M[i * 3 + 2]); // widen the clearance into a plateau first, then blur it: the cloth stands off as a whole and never traces the detail it hides
    for (let k = 0; k < 7; k++) { const w = sink.slice(); for (let i = 0; i < n; i++) { let t = w[i]; for (const j of this.adj[i]) if (w[j] * .97 > t) t = w[j] * .97; sink[i] = t; } } for (let k = 0; k < 16; k++) { const w = sink.slice(); for (let i = 0; i < n; i++) { let t = 0; for (const j of this.adj[i]) t += w[j]; sink[i] = t / (this.adj[i].length || 1); } } for (let i = 0; i < n; i++) { const v = this.info[i]; if (v.z < .3 && v.arm < .5) sink[i] *= ss(1.35, .85, v.y); } return { P: D, N: M, sink };
  }
  /** the current person: skin surface (with muscles) and normals in bind space */
  measure(m) {
    const n = SK, P = new Float32Array(n * 3), N = new Float32Array(n * 3), nor = m.body.nor, L = m._lift; for (let i = 0; i < n; i++) { const k = this.inv.get(i), h = L ? (L[k] > 0 ? L[k] * .95 : L[k] * .15) : 0; for (let c = 0; c < 3; c++) { N[i * 3 + c] = nor[k * 3 + c]; P[i * 3 + c] = m.V[i * 3 + c] + N[i * 3 + c] * h; } } return { P, N, m, ...this._form(P, N) };
  }
}
