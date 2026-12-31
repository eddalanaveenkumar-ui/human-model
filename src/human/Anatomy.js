// Anatomical relief: muscle bellies, the grooves between them and bony landmarks, sculpted into the subdivided body mesh.
// Everything is described on the neutral base body (decimetres) and along the limb bones, so one description fits every
// height, sex and build. Three channels are mixed per person: muscle, core (abdominal wall) and bone (clavicle, scapula, knee).
import { V3, clamp, ss } from '../core/math.js';

const G = (d, w) => Math.exp(-(d / w) * (d / w));
/** distance from a point to a polyline, with the position along it (0..1) */
function line(x, y, pts) { let best = 9, at = 0; const n = pts.length - 1; for (let i = 0; i < n; i++) { const [ax, ay] = pts[i], [bx, by] = pts[i + 1], dx = bx - ax, dy = by - ay, t = clamp(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)), d = Math.hypot(x - ax - dx * t, y - ay - dy * t); if (d < best) { best = d; at = (i + t) / n; } } return [best, at]; }
const ends = (t, a = .12) => ss(0, a, t) * ss(1, 1 - a, t);
/** groove (negative) or ridge along a polyline that fades out at both ends */
const stroke = (x, y, pts, w, a) => { const [d, t] = line(x, y, pts); return d > w * 3 ? 0 : G(d, w) * ends(t, a); };
const dA = (a, b) => { let d = a - b; while (d > 180) d -= 360; while (d < -180) d += 360; return d; };

const PEC = [[.05, 3.42], [.45, 3.30], [.95, 3.38], [1.38, 3.72], [1.66, 4.15]], SEMI = [[.74, 3.05], [.80, 2.4], [.74, 1.6], [.58, .8], [.34, .0]], ILI = [[1.42, 1.02], [1.02, .52], [.42, -.12]], DPEC = [[1.02, 5.12], [1.40, 4.82], [1.74, 4.36]];
const CLAV = [[.20, 5.18], [.62, 5.30], [1.05, 5.36], [1.48, 5.50]], RIB = [[.10, 3.05], [.48, 2.72], [.92, 2.36], [1.28, 2.12]];
const SCAP_M = [[.62, 4.85], [.60, 4.2], [.72, 3.55]], SCAP_S = [[.62, 4.72], [1.05, 5.02], [1.50, 5.32]], SCAP_L = [[.74, 3.55], [1.15, 4.05], [1.50, 4.55]], LAT = [[1.42, 3.5], [1.12, 2.6], [.72, 1.8], [.40, 1.25]], TRAP = [[.10, 2.7], [.36, 3.5], [.66, 4.4]];

/** relief of one point. p = neutral rest position (dm), n = its normal, B = limb frames. returns [muscle, core, bone, cavity] in unit depth */
function relief(p, n, B, out) {
  let m = 0, c = 0, b = 0, cav = 0; const x = Math.abs(p.x), y = p.y, z = p.z, sx = p.x < 0 ? -1 : 1, nz = n.z, nx = n.x * sx; const groove = (v, k = 1) => { cav += v * k; return -v; };
  const L = B.limb(x, y, z, p.i);
  if (L.k === 'torso' || L.k === 'neck') {
    const F = ss(-.15, .35, nz), K = ss(.10, -.40, nz), S = ss(.35, .8, nx) * ss(1.0, 1.25, x);
    if (F > 0) { // ---- front
      const pecG = stroke(x, y, PEC, .15, .10); m += F * (groove(pecG * 1.0, .9) + .95 * G(x - .92, .62) * G(y - 4.05, .52) + .30 * G(x - .55, .5) * G(y - 4.62, .34)); // chest: lower border, belly, clavicular part
      const st = G(x, .085) * ss(3.25, 3.6, y) * ss(5.1, 4.7, y); m += F * groove(st * .85, .8); m += F * groove(stroke(x, y, DPEC, .11, .2) * .8, .7);
      const la = G(x, .07) * ss(-.1, .5, y) * ss(3.25, 3.0, y) * (y < 1.75 ? .45 : 1); c += F * groove(la * .85, .8); const sl = stroke(x, y, SEMI, .13, .10); c += F * groove(sl * .95, .75);
      const inX = ss(.80, .55, x); for (const [q, k] of [[2.92, .55], [2.42, 1], [1.90, .85], [1.36, .35]]) c += F * groove(G(y - q - .10 * x, .075) * inX * k * .85, .7); // tendinous intersections
      for (const [q, k] of [[2.68, .8], [2.16, .9], [1.63, .7]]) c += F * .62 * k * G(x - .36, .24) * G(y - q - .05 * x, .19); c += F * .30 * G(x - .33, .30) * G(y - .75, .55);
      c += F * groove(stroke(x, y, ILI, .14, .12) * 1.05, .7); b += F * groove(stroke(x, y, RIB, .12, .15) * .42, .35);
      b += F * (.62 * stroke(x, y, CLAV, .085, .08) + groove(stroke(x, y - .21, CLAV, .13, .15) * .75, .8) + groove(stroke(x, y + .20, CLAV, .11, .2) * .30, .3) + groove(G(x, .13) * G(y - 5.22, .15) * .9, .9)); // clavicle and the hollows around it
      const scm = stroke(x, y, [[.14, 5.28], [.36, 5.95], [.62, 6.55]], .10, .12); b += F * .55 * scm; }
    if (S > 0) { for (let i = 0; i < 4; i++) { const q = 3.42 - i * .34, d = y - q - (z - .55) * .42; m += S * (groove(G(d, .075) * G(z - .62, .42) * .55, .6) + .34 * G(d - .16, .10) * G(z - .66, .36)); } c += S * groove(G(z - .2 - (y - 1.6) * .25, .16) * ss(.7, 1.1, y) * ss(2.4, 2.0, y) * .35, .3); } // serratus, obliques
    if (K > 0) { // ---- back
      const sp = G(x, .10) * ss(.35, .9, y) * ss(5.5, 4.9, y); m += K * groove(sp * (1.05 - .35 * ss(3.2, 4.4, y)), .9); m += K * .62 * G(x - .34, .20) * ss(.4, 1.0, y) * ss(3.3, 2.5, y);
      m += K * (groove(stroke(x, y, LAT, .13, .14) * .55, .5) + .52 * G(x - 1.12, .42) * G(y - 3.15, .72) + .40 * G(x - 1.02, .30) * G(y - 4.32, .34) + .46 * G(x - .42, .28) * G(y - 5.12, .42)); m += K * groove(stroke(x, y, TRAP, .10, .2) * .40, .4);
      b += K * (groove(stroke(x, y, SCAP_M, .13, .15) * .78, .7) + .42 * stroke(x, y, SCAP_S, .11, .15) + groove(stroke(x, y, SCAP_L, .12, .2) * .45, .5) + .26 * G(x - .86, .2) * G(y - 3.72, .22)); b += K * groove(G(x - .40, .13) * G(y - .72, .15) * .75, .7); }
  } else if (L.k === 'uarm') { const t = L.t, a = L.a;
    const db = .52 - .30 * Math.pow(clamp(Math.abs(dA(a, 92)) / 95, 0, 1), 1.6), dd = t - db; m += .85 * G(dA(a, 92), 72) * G(t - .16, .22) + groove(G(dd, .055) * ss(120, 80, Math.abs(dA(a, 92))) * .95, .8); // deltoid cap and its insertion
    m += 1.05 * G(dA(a, -4), 40) * G(t - .66, .19) + groove(G(dA(a, 58), 13) * ss(.46, .56, t) * ss(1.0, .9, t) * .9, .7) + groove(G(dA(a, -68), 15) * ss(.25, .4, t) * ss(1.0, .9, t) * .85, .7); // biceps between two grooves
    m += .85 * G(dA(a, 128), 30) * G(t - .47, .17) + .72 * G(dA(a, -138), 32) * G(t - .52, .20) + groove(G(dA(a, 176), 24) * G(t - .80, .13) * .80, .5); // triceps heads and the flat tendon
  } else if (L.k === 'farm') { const t = L.t, a = L.a; m += .72 * G(dA(a, 70), 42) * G(t - .16, .20) + .55 * G(dA(a, -80), 48) * G(t - .24, .20) + .30 * G(dA(a, 165), 40) * G(t - .30, .22) + groove(G(dA(a, 0), 22) * G(t - .10, .16) * .65, .6) + groove(G(dA(a, 118), 13) * ss(.08, .2, t) * ss(.68, .5, t) * .5, .5); b += .45 * G(dA(a, 160), 26) * G(t - .93, .05); }
  else if (L.k === 'thigh') { const t = L.t, a = L.a, U = ss(.10, .28, t); m += U * (.62 * G(dA(a, 6), 26) * G(t - .48, .24) + .78 * G(dA(a, 66), 34) * G(t - .60, .20) + 1.05 * G(dA(a, -46), 26) * G(t - .80, .095) + .45 * G(dA(a, 158), 26) * G(t - .52, .22) + .45 * G(dA(a, -158), 26) * G(t - .55, .22));
    m += U * (groove(G(dA(a, 32), 10) * ss(.36, .5, t) * ss(.90, .80, t) * .75, .7) + groove(G(dA(a, -20), 11) * ss(.42, .56, t) * ss(.90, .80, t) * .72, .7) + groove(G(dA(a, 104), 13) * ss(.25, .42, t) * ss(.97, .85, t) * .72, .6) + groove(G(dA(a, 34 - 118 * clamp((t - .12) / .6)), 13) * ss(.10, .2, t) * ss(.80, .66, t) * .55, .5) + groove(G(dA(a, 180), 13) * ss(.50, .7, t) * .75, .6));
    b += groove(G(dA(a, 38), 17) * G(t - .965, .055) * .85, .8) + groove(G(dA(a, -38), 17) * G(t - .965, .055) * .85, .8) + .55 * G(dA(a, 0), 24) * G(t - .985, .045); }
  else if (L.k === 'shin') { const t = L.t, a = L.a; b += .42 * G(dA(a, 0), 22) * G(t - .02, .04) + groove(G(dA(a, 0), 26) * G(t - .075, .025) * .45, .5) + groove(G(dA(a, 40), 18) * G(t - .035, .05) * .5, .5) + groove(G(dA(a, -40), 18) * G(t - .035, .05) * .5, .5) + .32 * G(dA(a, -14), 9) * ss(.12, .3, t) * ss(.9, .7, t);
    m += .55 * G(dA(a, 32), 24) * G(t - .28, .17) + .95 * G(dA(a, -140), 34) * G(t - .27, .115) + .80 * G(dA(a, 146), 32) * G(t - .24, .11) + groove(G(dA(a, 180), 12) * ss(.08, .16, t) * ss(.44, .34, t) * .62, .6) + groove(G(t - (.465 - .05 * Math.abs(dA(a, -140)) / 60), .035) * ss(75, 40, Math.abs(dA(a, -140))) * .62, .6) + groove(G(t - .415, .035) * ss(70, 38, Math.abs(dA(a, 146))) * .52, .5) + groove(G(dA(a, 78), 12) * ss(.1, .24, t) * ss(.66, .5, t) * .55, .5);
    b += groove(G(dA(a, 146), 20) * ss(.66, .84, t) * ss(1.0, .95, t) * .8, .6) + groove(G(dA(a, -146), 20) * ss(.66, .84, t) * ss(1.0, .95, t) * .8, .6); }
  out[0] = m; out[1] = c; out[2] = b; out[3] = clamp(cav);
}

/** facial planes on the neutral head (decimetres): [everyone, man, woman], + pushes the skin out, - in */
const BROW = [[.10, 7.40], [.32, 7.47], [.56, 7.42]], JAW = [[.70, 6.80], [.63, 6.56], [.46, 6.34], [.16, 6.22]], NASO = [[.20, 6.93], [.29, 6.80], [.35, 6.66]], ALA = [[.145, 6.98], [.195, 6.91], [.165, 6.85]], ZYG = [[.42, 7.06], [.60, 7.12], [.76, 7.22]];
export function faceRelief(x, y, z) {
  if (y < 5.6 || z < .1) return null; x = Math.abs(x); const f = ss(.55, 1.0, z), lid = 1 - Math.exp(-(((x - .33) / .19) ** 2 + ((y - 7.29) / .085) ** 2)), hollow = G(x - .53, .16) * G(y - 6.84, .13), jaw = stroke(x, y, JAW, .085, .10) * ss(.25, .5, z), under = stroke(x, y + .15, JAW, .10, .12) * ss(.2, .4, z);
  const c = f * lid * (.40 * stroke(x, y, ZYG, .095, .2) - .36 * hollow - .40 * G(x - .72, .12) * G(y - 7.62, .20) - .55 * G(x - .150, .045) * G(y - 7.33, .055) + .30 * G(x, .05) * ss(7.42, 7.30, y) * ss(6.98, 7.08, y) - .14 * G(x - .125, .045) * G(y - 7.12, .12) - .16 * stroke(x, y, ALA, .035, .2) - .22 * stroke(x, y, NASO, .060, .2) + .34 * G(x - .048, .022) * G(y - 6.79, .05) - .34 * G(x, .022) * G(y - 6.79, .05) - .42 * G(y - 6.46, .045) * G(x, .19) + .25 * G(x, .13) * G(y - 6.33, .09) - .30 * G(x - .30, .05) * G(y - 6.65, .05)) + .24 * jaw - .34 * under;
  const m = f * lid * (.55 * stroke(x, y, BROW, .085, .15) - .16 * G(x, .07) * G(y - 7.40, .05) - .30 * hollow + .35 * G(x - .10, .08) * G(y - 6.32, .08) + .20 * stroke(x, y, ZYG, .10, .2)) + .22 * jaw - .30 * under + .95 * G(x, .085) * G(y - 5.86, .12) * ss(.5, .8, z);
  const w = f * lid * (.20 * stroke(x, y, ZYG, .10, .2) - .12 * stroke(x, y, BROW, .08, .15) + .26 * G(x, .16) * (G(y - 6.735, .030) + G(y - 6.575, .035)) - .18 * G(x, .025) * G(y - 6.76, .02)) - .22 * jaw;
  return [c, m, w];
}
/** unit relief for all positions of a (subdivided) topology. @param J name -> neutral joint position (metres) */
export function buildRelief(topo, rest, nor, J, arm) {
  const n = topo.nP, R = new Float32Array(n * 4), seg = {}, mk = (k, a, b, front, lat) => { const A = J(a).multiplyScalar(10), D = J(b).multiplyScalar(10).sub(A), len = D.length(); D.normalize(); const f = front.clone().addScaledVector(D, -front.dot(D)).normalize(), l = V3().crossVectors(D, f); if (l.dot(lat) < 0) l.negate(); seg[k] = { A, D, len, f, l }; };
  mk('uarm', 'upperarm01.L', 'lowerarm01.L', V3(0, .1, 1), V3(1, 1, 0)); mk('farm', 'lowerarm01.L', 'wrist.L', V3(-.4, .8, .6), V3(1, .6, 0)); mk('thigh', 'upperleg01.L', 'lowerleg01.L', V3(0, 0, 1), V3(1, 0, 0)); mk('shin', 'lowerleg01.L', 'foot.L', V3(0, 0, 1), V3(1, 0, 0));
  const q = V3(), r = { k: 'none', t: 0, a: 0 }, on = k => { const s = seg[k], o = q.clone().sub(s.A), t = o.dot(s.D); o.addScaledVector(s.D, -t); r.k = k; r.t = t / s.len; r.a = Math.atan2(o.dot(s.l), o.dot(s.f)) * 57.2958; return r; };
  const B = { limb(x, y, z, i) { q.set(x, y, z); if (arm[i] > .5) { const f = on('farm').t; if (f > .0) { if (f > 1.02) r.k = 'none'; return r; } return on('uarm'); } if (y > 5.75) { r.k = y < 6.6 && z < 1.05 ? 'neck' : 'none'; return r; } if (y > -.62) { r.k = 'torso'; return r; } const s = on('shin'); if (s.t > 0) { if (s.t > 1) r.k = 'none'; return r; } return on('thigh'); } };
  const p = { x: 0, y: 0, z: 0, i: 0 }, N = { x: 0, y: 0, z: 0 }, o = [0, 0, 0, 0];
  for (let i = 0; i < n; i++) { p.x = rest[i * 3] * 10; p.y = rest[i * 3 + 1] * 10; p.z = rest[i * 3 + 2] * 10; p.i = i; N.x = nor[i * 3]; N.y = nor[i * 3 + 1]; N.z = nor[i * 3 + 2]; relief(p, N, B, o); let k = 1; if (B.limb(Math.abs(p.x), p.y, p.z, i).k === 'thigh') k = ss(-.55, -1.3, p.y); else if (r.k === 'uarm') k = ss(-.05, .08, r.t); else if (r.k === 'torso') k = ss(-.62, -.1, p.y) * ss(.35, .05, arm[i]); for (let c = 0; c < 4; c++) R[i * 4 + c] = o[c] * k; }
  // one smoothing pass over the mesh keeps the relief free of single-vertex noise
  const S = new Float32Array(R.length), cnt = new Uint16Array(n), { tris, rp } = topo; for (let t = 0; t < tris.length; t += 3) for (let a = 0; a < 3; a++) { const i = rp[tris[t + a]], j = rp[tris[t + (a + 1) % 3]]; for (let c = 0; c < 4; c++) { S[i * 4 + c] += R[j * 4 + c]; S[j * 4 + c] += R[i * 4 + c]; } cnt[i]++; cnt[j]++; } for (let i = 0; i < n; i++) if (cnt[i]) for (let c = 0; c < 4; c++) R[i * 4 + c] = R[i * 4 + c] * .6 + S[i * 4 + c] / cnt[i] * .4; return R;
}

/** depth in metres of each channel for a character */
export function reliefDepth(s) {
  const lean = clamp(1.12 - Math.max(0, s.weight - .42) * 2.3, .05, 1), old = 1 - ss(48, 82, s.age) * .5, sex = .70 + .30 * s.gender, mus = clamp((s.muscle - .34) / .62), D = s.definition ?? .6, g = .45 + D * .95;
  return { muscle: .0078 * mus * lean * sex * old * g, core: .0070 * clamp(mus * .8 + s.abs * .55) * lean * lean * (.80 + .20 * s.gender) * old * g, face: .0046 * clamp(1.25 - Math.max(0, s.weight - .4) * 1.5 - Math.max(0, s.faceFat) * .4, .35, 1.1), bone: .0052 * clamp(1.15 - s.weight * .9) * (.85 + .15 * s.gender) * (.7 + D * .5) };
}
