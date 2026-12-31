// The fine surface of a face, seen from the front in rest space: x = -1.1 .. 1.1 dm, y = 6.0 .. 8.2 dm (about 0.2 mm per pixel).
// r = pores and the net of tiny furrows between them, g = lines that come with age and expression, b = blood and tone
// variation, a = lines that every adult face has. 128 = flat, darker = deeper. Pure numbers: runs in the background worker.
import { clamp, ss, rng } from '../core/math-lite.js';
import { tileNoise, tileCells } from '../clothing/tiles.js';

export const FACE_BOX = { x: 1.1, y: 6, size: 2.2 };
export function faceMap(N) {
  const O = new Uint8Array(N * N * 4), G = new Float32Array(N * N), A = new Float32Array(N * N), R = rng(77), px = N / FACE_BOX.size;
  /** a furrow through the points with a soft cross-section; ends fade out */
  const line = (T, P, w, d, wob = .006) => { const ph = R() * 9, n = 90; const Q = []; for (let i = 0; i <= n; i++) { const t = i / n * (P.length - 1), k = Math.min(P.length - 2, Math.floor(t)), f = t - k, p0 = P[Math.max(0, k - 1)], p1 = P[k], p2 = P[k + 1], p3 = P[Math.min(P.length - 1, k + 2)], c = a => .5 * (2 * p1[a] + (p2[a] - p0[a]) * f + (2 * p0[a] - 5 * p1[a] + 4 * p2[a] - p3[a]) * f * f + (3 * p1[a] - p0[a] - 3 * p2[a] + p3[a]) * f * f * f); Q.push([c(0) + Math.sin(i * .31 + ph) * wob * .4, c(1) + Math.sin(i * .23 + ph * 2) * wob, d * Math.min(1, Math.sin(Math.PI * i / n) * 1.6) * (.75 + .25 * Math.sin(i * .5 + ph))]); }
    for (const [x, y, k] of Q) { const cx = (x + FACE_BOX.x) * px, cy = (y - FACE_BOX.y) * px, r = Math.ceil(w * px * 2.6), s2 = 1 / (2 * (w * px) ** 2); for (let j = Math.max(0, cy - r | 0); j <= Math.min(N - 1, cy + r); j++) for (let i = Math.max(0, cx - r | 0); i <= Math.min(N - 1, cx + r); i++) { const v = k * Math.exp(-((i - cx) ** 2 + (j - cy) ** 2) * s2), o = j * N + i; if (v > T[o]) T[o] = v; } } };
  const both = (T, P, w, d, wob) => { for (const s of [1, -1]) line(T, P.map(([x, y]) => [s * x + (R() - .5) * .012, y + (R() - .5) * .010]), w * (.85 + R() * .3), d * (.8 + R() * .35), wob); };
  // expression and age: forehead, frown, crow's feet, bags, cheeks, neck
  for (let k = 0; k < 6; k++) { const y = 7.63 + k * .050 + (R() - .5) * .012, w = .30 + R() * .24, x = (R() - .5) * .16; line(G, [[x - w, y - .022], [x - w * .45, y + .010], [x, y - .008], [x + w * .45, y + .012], [x + w, y - .020]], .0062, .55 + .45 * R(), .007); }
  both(G, [[.065, 7.37], [.075, 7.46], [.062, 7.57]], .0075, .9); line(G, [[-.09, 7.345], [0, 7.33], [.09, 7.35]], .006, .55);
  for (const [a, l] of [[.42, .15], [.18, .20], [-.05, .21], [-.30, .19], [-.55, .15]]) both(G, [[.535, 7.285 + a * .10], [.535 + l * .5, 7.285 + a * .10 + a * l * .5 + .004], [.535 + l, 7.285 + a * .10 + a * l]], .0052, .85);
  for (const [y, d, w] of [[.0, .8, .0052], [.030, .65, .0060], [.066, .9, .0095]]) both(G, [[.19, 7.215 - y], [.27, 7.185 - y], [.36, 7.180 - y], [.45, 7.200 - y], [.51, 7.235 - y]], w, d);
  for (let i = 0; i < 26; i++) { const x = .34 + R() * .34, y = 6.55 + R() * .55, a = -1.15 + (R() - .5) * .5, l = .05 + R() * .10; both(G, [[x, y], [x + Math.cos(a) * l * .5, y + Math.sin(a) * l * .5], [x + Math.cos(a) * l, y + Math.sin(a) * l]], .0040, .10 + R() * .18); }
  for (let i = 0; i < 9; i++) { const x = -.24 + i * .06 + (R() - .5) * .02; line(G, [[x, 6.745 + (R() - .5) * .01], [x * 1.05, 6.79], [x * 1.08, 6.83]], .0040, .34); }
  // always there: lid crease, nose-to-mouth fold, corner of the mouth, chin fold, wing of the nose, philtrum
  both(A, [[.185, 7.345], [.25, 7.392], [.33, 7.405], [.42, 7.388], [.505, 7.335]], .0070, .9, .002); both(A, [[.190, 6.985], [.235, 6.90], [.285, 6.79], [.325, 6.68]], .0170, .55, .004); both(A, [[.270, 6.655], [.292, 6.625], [.300, 6.585]], .0110, .60, .003); line(A, [[-.15, 6.475], [-.07, 6.498], [0, 6.503], [.07, 6.498], [.15, 6.475]], .0180, .5, .004); both(A, [[.150, 6.985], [.182, 6.950], [.186, 6.905], [.165, 6.865]], .0085, .55, .002);
  // lips: fine vertical furrows, a little fan-shaped
  for (let i = 0; i < 46; i++) { const t = (i + R() * .8) / 46 * 2 - 1, x = t * .265, up = R() < .5, y0 = 6.655, l = (.035 + .040 * R()) * (1 - .55 * t * t); line(A, [[x, y0], [x + t * .010, y0 + (up ? l : -l) * .5], [x + t * .022, y0 + (up ? l : -l)]], .0036 + R() * .0016, .30 + R() * .35, .002); }
  const C = tileCells(5, 190), F = tileCells(8, 96), n1 = tileNoise(3, 9), n2 = tileNoise(4, 23), n3 = tileNoise(6, 61), n4 = tileNoise(9, 160), c = [0, 0, 0], f = [0, 0, 0];
  for (let j = 0, o = 0; j < N; j++) for (let i = 0; i < N; i++, o++) { const u = i / N, v = j / N, q = (n2(u, v) - .5) * .006; C(u + q, v - q, c); F(u - q, v + q, f);
    const net = 1 - ss(.02, .24, c[1] - c[0]), pit = 1 - ss(.10, .16 + .24 * c[2], c[0]), net2 = 1 - ss(.02, .16, f[1] - f[0]), big = f[2] > .45 ? 1 - ss(.06, .10 + .16 * (f[2] - .45), f[0]) : 0, h = net * .30 + pit * .42 * (.35 + .65 * c[2]) + net2 * .16 + big * .75, ves = 1 - ss(0, .035, Math.abs(n3(u + n2(v, u) * .05, v) - .5)); const k = o * 4; O[k] = clamp(.5 + .10 - h * .55, 0, 1) * 255; O[k + 1] = clamp(.5 - G[o] * .5, 0, 1) * 255; O[k + 2] = clamp(.5 + (n1(u, v) - .5) * .5 + (n2(u, v) - .5) * .34 + (n4(u, v) - .5) * .22 + ves * .16 * n1(v, u), 0, 1) * 255; O[k + 3] = clamp(.5 - A[o] * .5, 0, 1) * 255; }
  return O;
}
