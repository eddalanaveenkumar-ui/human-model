// Hair: Verlet strand guides (spring bones) skinned to the hair mesh. Reacts to head motion, gravity, wind, water and the shoulders.
import * as THREE from 'three';
import { V3, Q4, clamp, ss } from '../core/math.js';
import { HAIR_CHAINS, HAIR_LINKS } from '../human/HumanModel.js';
const N = HAIR_LINKS + 1;
export class HairPhysics {
  constructor(model, rig) { this.m = model; this.rig = rig; this.chains = []; this.enabled = true; this.stiff = 1; }
  setup() {
    this.chains = []; const { m, rig } = this, part = [...m.parts.values()].find(p => p.slot === 'hair'); if (!part) return; const long = m.catalog[part.name]?.long || 0; if (!long) return; const P = part.pos, n = part.topo.nP, hb = rig.bi.head, e = m.heads[hb], c = this.c = V3(0, e.y + .055, e.z + .045), tail = long === 2, C = tail ? 1 : 8; this.kind = long;
    const loose = part.free, ys = []; const sel = [], pivotY = tail ? c.y + .02 : c.y - .035; let lo = 9; const isTail = i => { const z = P[i * 3 + 2] - c.z, y = P[i * 3 + 1] - c.y, x = P[i * 3]; return Math.hypot(x, y, z) > .122 && z < -.02 && y < .05 || y < -.15 && z < .02; };
    for (let i = 0; i < n; i++) { const y = P[i * 3 + 1]; if (tail && loose?.[i]) continue; if (tail ? isTail(i) : y < pivotY) { sel.push(i); if (!loose?.[i]) ys.push(y); } } ys.sort((a, b) => a - b); lo = ys[ys.length * .02 | 0] ?? 9; // a few stray hairs must not decide how long the hair is
    if (sel.length < 20 || pivotY - lo < .03) return; const L = pivotY - lo, bins = Array.from({ length: C }, () => Array.from({ length: N }, () => ({ p: V3(), n: 0 })));
    const ang = i => (Math.atan2(P[i * 3], P[i * 3 + 2] - c.z) / 6.2832 + 1) % 1 * C, tOf = i => clamp((pivotY - P[i * 3 + 1]) / L);
    for (const i of sel) { if (loose?.[i]) continue; const a = tail ? 0 : Math.floor(ang(i)), k = clamp(Math.round(tOf(i) * (N - 1)), 0, N - 1), b = bins[a][k]; b.p.x += P[i * 3]; b.p.y += P[i * 3 + 1]; b.p.z += P[i * 3 + 2]; b.n++; }
    const map = []; for (let a = 0; a < C; a++) { const nodes = bins[a].map((b, k) => b.n > 2 ? b.p.multiplyScalar(1 / b.n) : null); const have = nodes.filter(Boolean).length; if (have < 2) { map.push(-1); continue; } let last = nodes.find(Boolean); for (let k = 0; k < N; k++) { if (!nodes[k]) nodes[k] = last.clone(); else last = nodes[k]; } for (let k = 0; k < N; k++) nodes[k].y = pivotY - L * k / (N - 1);
      const id = this.chains.length; map.push(id); this.chains.push({ rest: nodes, x: nodes.map(q => q.clone()), o: nodes.map(q => q.clone()), len: nodes.map((q, k) => k ? q.distanceTo(nodes[k - 1]) : 0), a }); if (this.chains.length >= HAIR_CHAINS) break; }
    if (!this.chains.length) return; const near = a => { a = ((a % C) + C) % C; for (let d = 0; d < C; d++) { for (const s of [1, -1]) { const k = map[((a + d * s) % C + C) % C]; if (k >= 0) return k; } } return 0; };
    const I = Uint16Array.from(part.skI), W = Float32Array.from(part.skW), base = rig.bi.hair_0_0, B = (ch, k) => k < 0 ? hb : base + ch * HAIR_LINKS + Math.min(k, HAIR_LINKS - 1);
    for (const i of sel) { const s = tOf(i) * HAIR_LINKS, k = Math.floor(s), f = s - k, pr = f < .5 ? [[k - 1, .5 - f], [k, .5 + f]] : [[k, 1.5 - f], [k + 1, f - .5]]; const u = tail ? .5 : ang(i), a0 = Math.floor(u - .5), g = tail ? 0 : u - .5 - a0, chs = tail ? [[0, 1]] : [[near(a0), 1 - g], [near(a0 + 1), g]]; const m4 = new Map(); for (const [ch, cw] of chs) for (const [kk, kw] of pr) { const b = B(ch, kk); m4.set(b, (m4.get(b) || 0) + cw * kw); } const l = [...m4]; for (let j = 0; j < 4; j++) { I[i * 4 + j] = l[j]?.[0] ?? 0; W[i * 4 + j] = l[j]?.[1] ?? 0; } }
    const g = part.geo; part.topo.gather(I, 4, g.attributes.skinIndex.array); part.topo.gather(W, 4, g.attributes.skinWeight.array); g.attributes.skinIndex.needsUpdate = g.attributes.skinWeight.needsUpdate = true;
    this.chains.forEach((ch, c2) => { for (let k = 0; k < HAIR_LINKS; k++) { const b = base + c2 * HAIR_LINKS + k, r = ch.rest[k]; m.heads[b].copy(r); m.skeleton.boneInverses[b].makeTranslation(-r.x, -r.y, -r.z); } }); this.reset();
  }
  _world(r, out) { const h = this.rig.bi.head; return out.copy(r).sub(this.m.heads[h]).applyQuaternion(this.rig.wq[h]).add(this.rig.wp[h]); }
  reset() { for (const c of this.chains) c.rest.forEach((r, k) => { this._world(r, c.x[k]); c.o[k].copy(c.x[k]); }); }
  update(dt, wind, water) {
    if (!this.chains.length) return; const { rig } = this, bi = rig.bi, hq = rig.wq[bi.head], wp = rig.wp, H = this._world(this.c, V3()), nk = V3().copy(wp[bi.neck01]), sL = wp[bi['upperarm01.L']], sR = wp[bi['upperarm01.R']], mid = V3().copy(sL).add(sR).multiplyScalar(.5).lerp(wp[bi.spine01], .3), tail = this.kind === 2; const caps = [[nk, H, .052], [V3().copy(sL).lerp(mid, .1), V3().copy(sR).lerp(mid, .1), .068], [wp[bi.spine01], nk, .092]];
    const n = Math.max(1, Math.round(dt / .008)), h = dt / n, damp = Math.exp(-(water > .2 ? 9 : 3.2) * h), t = V3(), d = V3(), g = water > .2 ? 1.2 : -9.81;
    for (const c of this.chains) { if (c.x[0].distanceTo(this._world(c.rest[0], t)) > .6) { this.reset(); break; } }
    for (let s = 0; s < n; s++) for (const c of this.chains) { const x = c.x, o = c.o; for (let k = 1; k < N; k++) { d.subVectors(x[k], o[k]).multiplyScalar(damp).clampLength(0, .05); o[k].copy(x[k]); x[k].add(d); const f = k / (N - 1); x[k].x += wind.x * h * h * (.8 + f); x[k].y += (g + wind.y) * h * h; x[k].z += wind.z * h * h * (.8 + f); const st = (tail ? .020 : .055) * this.stiff * (1 - f * .72) * (this.kind === 1 ? 2.2 : 1); this._world(c.rest[k], t); x[k].lerp(t, st); }
      this._world(c.rest[0], x[0]); for (let it = 0; it < 4; it++) for (let k = 1; k < N; k++) { d.subVectors(x[k], x[k - 1]); const l = d.length() || 1e-5, e = (l - c.len[k]) / l; if (k === 1) x[k].addScaledVector(d, -e); else { x[k].addScaledVector(d, -e * .6); x[k - 1].addScaledVector(d, e * .4); } }
      for (let k = 1; k < N; k++) { d.subVectors(x[k], H); let l = d.length(); const rr = Math.min(.108, c.rest[k].distanceTo(this.c) - .002); if (l < rr) x[k].addScaledVector(d, (rr - l) / (l || 1)); for (const [a, b, r] of caps) { t.subVectors(b, a); const q = clamp(d.subVectors(x[k], a).dot(t) / t.lengthSq()); d.copy(a).addScaledVector(t, q); d.subVectors(x[k], d); l = d.length(); if (l < r) x[k].addScaledVector(d, (r - l) / (l || 1)); } } }
    const base = bi.hair_0_0, q = Q4(); this.chains.forEach((c, j) => { for (let k = 0; k < HAIR_LINKS; k++) { const id = base + j * HAIR_LINKS + k, b = this.m.bones[id]; t.subVectors(c.rest[k + 1], c.rest[k]).normalize().applyQuaternion(hq); d.subVectors(c.x[k + 1], c.x[k]).normalize(); b.position.copy(c.x[k]); b.quaternion.copy(q.setFromUnitVectors(t, d)).multiply(hq); // Hair helper bones are unparented: their rig state is world-space too.
      // Keep the CPU skin and the Three skeleton on the same simulated pose.
      rig.wq[id].copy(b.quaternion); rig.wp[id].copy(b.position); if (!this.direct) b.updateMatrixWorld(true); } });
  }
}
void THREE; void ss;
