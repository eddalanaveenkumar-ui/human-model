// Seeded noise used by the whole clothing system: 3D simplex, fractal sums, divergence-free (curl) wind, and tileable 2D fields.
import { rng } from '../core/math.js';

const G3 = [1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1, 0, 1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, -1, 0, 1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1];
export class Simplex3 {
  constructor(seed = 1) { const R = rng(seed), p = Uint8Array.from({ length: 256 }, (_, i) => i); for (let i = 255; i > 0; i--) { const j = R() * (i + 1) | 0; [p[i], p[j]] = [p[j], p[i]]; } this.p = new Uint8Array(512); for (let i = 0; i < 512; i++) this.p[i] = p[i & 255]; }
  /** -1 .. 1 */
  at(x, y, z) {
    const P = this.p, s = (x + y + z) / 3, i = Math.floor(x + s), j = Math.floor(y + s), k = Math.floor(z + s), t = (i + j + k) / 6, x0 = x - i + t, y0 = y - j + t, z0 = z - k + t;
    let a, b, c, d, e, f; if (x0 >= y0) { if (y0 >= z0) { a = 1; b = 0; c = 0; d = 1; e = 1; f = 0; } else if (x0 >= z0) { a = 1; b = 0; c = 0; d = 1; e = 0; f = 1; } else { a = 0; b = 0; c = 1; d = 1; e = 0; f = 1; } } else if (y0 < z0) { a = 0; b = 0; c = 1; d = 0; e = 1; f = 1; } else if (x0 < z0) { a = 0; b = 1; c = 0; d = 0; e = 1; f = 1; } else { a = 0; b = 1; c = 0; d = 1; e = 1; f = 0; }
    const I = i & 255, J = j & 255, K = k & 255; let n = 0; const add = (X, Y, Z, h) => { let q = .6 - X * X - Y * Y - Z * Z; if (q > 0) { q *= q; const g = h % 12 * 3; n += q * q * (G3[g] * X + G3[g + 1] * Y + G3[g + 2] * Z); } };
    add(x0, y0, z0, P[I + P[J + P[K]]]); add(x0 - a + 1 / 6, y0 - b + 1 / 6, z0 - c + 1 / 6, P[I + a + P[J + b + P[K + c]]]); add(x0 - d + 1 / 3, y0 - e + 1 / 3, z0 - f + 1 / 3, P[I + d + P[J + e + P[K + f]]]); add(x0 - .5, y0 - .5, z0 - .5, P[I + 1 + P[J + 1 + P[K + 1]]]);
    return 32 * n;
  }
  fbm(x, y, z, oct = 4, gain = .5, lac = 2.03) { let a = .5, s = 0, n = 0; for (let o = 0; o < oct; o++) { s += a * this.at(x, y, z); n += a; a *= gain; x = x * lac + 17.1; y = y * lac + 3.7; z = z * lac + 9.2; } return s / n; }
}

/** wind that swirls but never converges: the curl of a simplex potential, on a small lattice that is re-evaluated once per step */
export class WindField {
  constructor(seed = 11) { this.n = [new Simplex3(seed), new Simplex3(seed + 1), new Simplex3(seed + 2)]; this.R = 5; this.size = .55; this.g = new Float32Array(this.R ** 3 * 3); this.o = [0, 0, 0]; this.t = 0; }
  /** @param base mean wind in m/s, @param gust 0..1 strength of the turbulence */
  update(cx, cy, cz, base, gust, dt) {
    this.t += dt; const { R, size: S, g, n } = this, T = this.t, e = .08, f = .75, sp = Math.hypot(base.x, base.y, base.z), pulse = 1 + gust * .55 * n[0].at(T * .33, 4.2, 1.7), amp = gust * (.25 + sp * .8); this.o[0] = cx - S * (R - 1) / 2; this.o[1] = cy - S * (R - 1) / 2; this.o[2] = cz - S * (R - 1) / 2;
    const P = (k, x, y, z) => n[k].at(x * f - base.x * T * f * .6 + k * 31, y * f + T * .35, z * f - base.z * T * f * .6); let q = 0;
    for (let k = 0; k < R; k++) for (let j = 0; j < R; j++) for (let i = 0; i < R; i++) { const x = this.o[0] + i * S, y = this.o[1] + j * S, z = this.o[2] + k * S, d = (c, a) => (P(c, x + (a === 0 ? e : 0), y + (a === 1 ? e : 0), z + (a === 2 ? e : 0)) - P(c, x - (a === 0 ? e : 0), y - (a === 1 ? e : 0), z - (a === 2 ? e : 0))) / (2 * e); g[q++] = base.x * pulse + amp * (d(2, 1) - d(1, 2)); g[q++] = base.y * pulse + amp * (d(0, 2) - d(2, 0)); g[q++] = base.z * pulse + amp * (d(1, 0) - d(0, 1)); }
  }
  /** trilinear sample into out[0..2] */
  at(x, y, z, out) { const { R, size: S, g, o } = this, m = R - 1.001, c = v => v < 0 ? 0 : v > m ? m : v, X = c((x - o[0]) / S), Y = c((y - o[1]) / S), Z = c((z - o[2]) / S), i = X | 0, j = Y | 0, k = Z | 0, a = X - i, b = Y - j, d = Z - k; for (let q = 0; q < 3; q++) { const G = (u, v, w) => g[(((k + w) * R + j + v) * R + i + u) * 3 + q], l = (p, r, t) => p + (r - p) * t; out[q] = l(l(l(G(0, 0, 0), G(1, 0, 0), a), l(G(0, 1, 0), G(1, 1, 0), a), b), l(l(G(0, 0, 1), G(1, 0, 1), a), l(G(0, 1, 1), G(1, 1, 1), a), b), d); } return out; }
}

export { tileNoise, tileCells } from './tiles.js';
