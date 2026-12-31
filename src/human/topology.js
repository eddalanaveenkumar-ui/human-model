// Mesh topology + one level of Catmull-Clark subdivision. Because every part of the
// character is evaluated from the SAME base vertices, there are no seams to misalign.
export class Topology {
  /** @param quads vertex indices (tri = last index repeated) @param quadsUV uv indices @param uv uv coords */
  constructor(quads, quadsUV, uv, subdiv) {
    const remap = new Map(), used = []; const nF = quads.length / 4;
    const q = new Uint32Array(quads.length); for (let i = 0; i < quads.length; i++) { let r = remap.get(quads[i]); if (r === undefined) { r = used.length; remap.set(quads[i], r); used.push(quads[i]); } q[i] = r; }
    this.used = Uint32Array.from(used); this.nV = used.length; this.nF = nF; this.subdiv = subdiv; this.q = q;
    const verts = new Map(), rp = [], ru = []; // render vertices (position index + uv)
    const vert = (p, key, u, v) => { let r = verts.get(key); if (r === undefined) { r = rp.length; verts.set(key, r); rp.push(p); ru.push(u, v); } return r; };
    const tris = [], faceOf = []; const U = i => uv[i * 2], W = i => uv[i * 2 + 1];
    if (!subdiv) {
      this.nP = this.nV;
      for (let f = 0; f < nF; f++) { const k = []; for (let c = 0; c < 4; c++) { const p = q[f * 4 + c], t = quadsUV[f * 4 + c]; k.push(vert(p, p * 70000 + t, U(t), W(t))); }
        tris.push(k[0], k[1], k[2]); faceOf.push(f); if (k[3] !== k[2]) { tris.push(k[0], k[2], k[3]); faceOf.push(f); } }
    } else {
      const E = new Map(), e0 = [], e1 = [], ef0 = [], ef1 = [];
      const edge = (a, b, f) => { const k = a < b ? a * 70000 + b : b * 70000 + a; let e = E.get(k); if (e === undefined) { e = e0.length; E.set(k, e); e0.push(a); e1.push(b); ef0.push(f); ef1.push(-1); } else if (ef1[e] < 0 && ef0[e] !== f) ef1[e] = f; return e; };
      const fe = new Int32Array(nF * 4).fill(-1);
      for (let f = 0; f < nF; f++) { const n = q[f * 4 + 3] === q[f * 4 + 2] ? 3 : 4; for (let c = 0; c < n; c++) fe[f * 4 + c] = edge(q[f * 4 + c], q[f * 4 + (c + 1) % n], f); }
      this.nE = e0.length; Object.assign(this, { e0: Uint32Array.from(e0), e1: Uint32Array.from(e1), ef0: Int32Array.from(ef0), ef1: Int32Array.from(ef1) });
      this.nP = this.nV + this.nE + nF; this.bound = new Uint8Array(this.nV);
      for (let e = 0; e < this.nE; e++) if (ef1[e] < 0) this.bound[e0[e]] = this.bound[e1[e]] = 1;
      for (let f = 0; f < nF; f++) {
        const n = q[f * 4 + 3] === q[f * 4 + 2] ? 3 : 4, T = [...quadsUV.subarray(f * 4, f * 4 + n)];
        const cu = T.reduce((s, t) => s + U(t), 0) / n, cv = T.reduce((s, t) => s + W(t), 0) / n; const fc = vert(this.nV + this.nE + f, 'f' + f, cu, cv);
        const cor = [], mid = [];
        for (let c = 0; c < n; c++) { const p = q[f * 4 + c], t = T[c], t2 = T[(c + 1) % n], a = Math.min(t, t2), b = Math.max(t, t2);
          cor.push(vert(p, p * 70000 + t, U(t), W(t))); mid.push(vert(this.nV + fe[f * 4 + c], 'e' + fe[f * 4 + c] + '_' + (a * 70000 + b), (U(t) + U(t2)) / 2, (W(t) + W(t2)) / 2)); }
        for (let c = 0; c < n; c++) { const m0 = mid[(c + n - 1) % n]; tris.push(cor[c], mid[c], fc, cor[c], fc, m0); faceOf.push(f, f); }
      }
    }
    this.rp = Uint32Array.from(rp); this.uv = Float32Array.from(ru); this.tris = Uint32Array.from(tris); this.faceOf = Uint32Array.from(faceOf); this.nR = rp.length;
    this._acc = new Float32Array(this.nV * 6); this._n = new Uint16Array(this.nV); this._bn = new Uint16Array(this.nV);
  }
  /** src: xyz per base vertex -> xyz per (subdivided) position */
  evaluate(src, out, compact = false) {
    const { used, nV, nF, q } = this; for (let i = 0; i < nV; i++) { const s = (compact ? i : used[i]) * 3; out[i * 3] = src[s]; out[i * 3 + 1] = src[s + 1]; out[i * 3 + 2] = src[s + 2]; }
    if (!this.subdiv) return out;
    const { nE, e0, e1, ef0, ef1, bound, _acc: A, _n: N, _bn: B } = this, oE = nV * 3, oF = (nV + nE) * 3; A.fill(0); N.fill(0); B.fill(0);
    for (let f = 0; f < nF; f++) { const n = q[f * 4 + 3] === q[f * 4 + 2] ? 3 : 4; let x = 0, y = 0, z = 0; for (let c = 0; c < n; c++) { const p = q[f * 4 + c] * 3; x += out[p]; y += out[p + 1]; z += out[p + 2]; }
      x /= n; y /= n; z /= n; const o = oF + f * 3; out[o] = x; out[o + 1] = y; out[o + 2] = z; for (let c = 0; c < n; c++) { const p = q[f * 4 + c], a = p * 6; A[a] += x; A[a + 1] += y; A[a + 2] += z; N[p]++; } }
    for (let e = 0; e < nE; e++) { const a = e0[e], b = e1[e], a3 = a * 3, b3 = b * 3, o = oE + e * 3, mx = (out[a3] + out[b3]) / 2, my = (out[a3 + 1] + out[b3 + 1]) / 2, mz = (out[a3 + 2] + out[b3 + 2]) / 2;
      if (ef1[e] < 0) { out[o] = mx; out[o + 1] = my; out[o + 2] = mz; } else { const f = oF + ef0[e] * 3, g = oF + ef1[e] * 3; out[o] = mx / 2 + (out[f] + out[g]) / 4; out[o + 1] = my / 2 + (out[f + 1] + out[g + 1]) / 4; out[o + 2] = mz / 2 + (out[f + 2] + out[g + 2]) / 4; }
      for (const p of [a, b]) if (!bound[p] || ef1[e] < 0) { A[p * 6 + 3] += mx; A[p * 6 + 4] += my; A[p * 6 + 5] += mz; B[p]++; } }
    for (let i = 0; i < nV; i++) { const n = N[i], a = i * 6, o = i * 3, k = B[i]; if (!n || !k) continue;
      for (let c = 0; c < 3; c++) out[o + c] = bound[i] ? out[o + c] * .5 + A[a + 3 + c] / k * .5 : (A[a + c] / n + 2 * A[a + 3 + c] / k + (n - 3) * out[o + c]) / n; }
    return out;
  }
  /** linear interpolation of any per-vertex attribute */
  spread(src, size, compact = false) {
    const { used, nV, nF, q, nE } = this, out = new Float32Array(this.nP * size);
    for (let i = 0; i < nV; i++) for (let c = 0; c < size; c++) out[i * size + c] = src[(compact ? i : used[i]) * size + c];
    if (this.subdiv) { for (let e = 0; e < nE; e++) for (let c = 0; c < size; c++) out[(nV + e) * size + c] = (out[this.e0[e] * size + c] + out[this.e1[e] * size + c]) / 2;
      for (let f = 0; f < nF; f++) for (let c = 0; c < size; c++) out[(nV + nE + f) * size + c] = (out[q[f * 4] * size + c] + out[q[f * 4 + 1] * size + c] + out[q[f * 4 + 2] * size + c] + out[q[f * 4 + 3] * size + c]) / 4; }
    return out;
  }
  /** subdivided bone weights, keeping the strongest four */
  spreadSkin(bi, bw) {
    const { used, nV, nF, q, nE, nP } = this, I = new Uint16Array(nP * 4), W = new Float32Array(nP * 4); const m = new Map();
    const mix = (o, list) => { m.clear(); for (const v of list) { const s = used[v] * 4; for (let k = 0; k < 4; k++) if (bw[s + k]) m.set(bi[s + k], (m.get(bi[s + k]) || 0) + bw[s + k]); }
      const a = [...m].sort((x, y) => y[1] - x[1]).slice(0, 4), t = a.reduce((x, y) => x + y[1], 0) || 1; a.forEach(([b, w], k) => { I[o * 4 + k] = b; W[o * 4 + k] = w / t; }); };
    for (let i = 0; i < nV; i++) mix(i, [i]);
    if (this.subdiv) { for (let e = 0; e < nE; e++) mix(nV + e, [this.e0[e], this.e1[e]]); for (let f = 0; f < nF; f++) mix(nV + nE + f, [q[f * 4], q[f * 4 + 1], q[f * 4 + 2], q[f * 4 + 3]]); }
    return { I, W };
  }
  /** smooth normals per position (shared across uv seams, so skin has no visible seams) */
  normals(P, out) {
    out.fill(0); const { tris, rp } = this;
    for (let t = 0; t < tris.length; t += 3) { const a = rp[tris[t]] * 3, b = rp[tris[t + 1]] * 3, c = rp[tris[t + 2]] * 3, ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
      const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx; out[a] += x; out[a + 1] += y; out[a + 2] += z; out[b] += x; out[b + 1] += y; out[b + 2] += z; out[c] += x; out[c + 1] += y; out[c + 2] += z; }
    for (let i = 0; i < out.length; i += 3) { const l = Math.hypot(out[i], out[i + 1], out[i + 2]) || 1; out[i] /= l; out[i + 1] /= l; out[i + 2] /= l; } return out;
  }
  gather(src, size, out) { const { rp } = this; for (let i = 0; i < rp.length; i++) { const s = rp[i] * size, o = i * size; for (let c = 0; c < size; c++) out[o + c] = src[s + c]; } return out; }
}
