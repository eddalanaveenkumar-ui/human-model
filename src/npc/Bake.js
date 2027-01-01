// Turns one evaluated HumanModel into a light-weight person with three levels of detail that share one skeleton.
//   LOD 0  the full subdivided anatomy and the full skin / fabric shaders
//   LOD 1  the un-subdivided cage (a quarter of the triangles) and simplified shaders
//   LOD 2  the cage with clustered vertices (about 3 000 triangles in total), no small parts
import * as THREE from 'three';
import { loadPack } from '../core/assets.js';
import { Topology } from '../human/topology.js';
import { makeMaterials } from '../human/materials.js';
import { V3 } from '../core/math.js';

const topoLow = new Map(), statics = new Map(), clusters = new Map(), order = { brows: 4, lashes: 4 };
const once = (m, k, f) => { let v = m.get(k); if (v === undefined) m.set(k, v = f()); return v; };
const attr = (a, n) => new THREE.BufferAttribute(a, n);

/** vertex clustering on the neutral shape; works for every body because all of them share the same vertex order */
function cluster(T, rest, skI, cell) {
  const n = T.nR, par = Int32Array.from({ length: n }, (_, i) => i), find = a => { while (par[a] !== a) a = par[a] = par[par[a]]; return a; }; for (let t = 0; t < T.tris.length; t += 3) { const a = find(T.tris[t]); par[find(T.tris[t + 1])] = a; par[find(T.tris[t + 2])] = a; }
  // every cell keeps one position. Seam positions are preferred, and all texture charts use the same one, so no cracks open
  const chart = Int32Array.from({ length: n }, (_, r) => find(r)), first = new Int32Array(T.nP).fill(-1), seam = new Uint8Array(T.nP); for (let r = 0; r < n; r++) { const p = T.rp[r]; if (first[p] < 0) first[p] = chart[r]; else if (first[p] !== chart[r]) seam[p] = 1; }
  const C = new Map(), key = new Array(n); for (let r = 0; r < n; r++) { const q = T.rp[r], p = q * 3, y = rest[p + 1], s = y > .62 && rest[p + 2] > .085 ? cell * .28 : y > .60 ? cell * .6 : cell, arm = Math.abs(rest[p]) > .24 && y > .1 ? 1 : 0, k = `${Math.floor(rest[p] / s + .5)}_${Math.floor(y / s)}_${Math.floor(rest[p + 2] / s + .5)}_${arm}`; key[r] = k; let c = C.get(k); if (!c) C.set(k, c = { x: 0, y: 0, z: 0, n: 0, v: [] }); c.x += rest[p]; c.y += y; c.z += rest[p + 2]; c.n++; c.v.push(r); }
  const out = new Uint32Array(n); for (const c of C.values()) { const X = c.x / c.n, Y = c.y / c.n, Z = c.z / c.n, D = (r, x, y, z) => { const p = T.rp[r] * 3; return Math.hypot(rest[p] - x, rest[p + 1] - y, rest[p + 2] - z); }; let b = c.v[0], bd = 9; for (const r of c.v) { const d = D(r, X, Y, Z) - (seam[T.rp[r]] ? 1 : 0); if (d < bd) { bd = d; b = r; } } const o = T.rp[b] * 3, x = rest[o], y = rest[o + 1], z = rest[o + 2], per = new Map(); for (const r of c.v) { const d = D(r, x, y, z), q = per.get(chart[r]); if (!q || d < q[1]) per.set(chart[r], [r, d]); } for (const r of c.v) out[r] = per.get(chart[r])[0]; } void skI; return out;
}

export async function bake(F, hair, s, ret) {
  const group = new THREE.Group(), lods = [[], [], []], outfit = s.outfit + '|' + s.shoes, full = makeMaterials(), U = full.skinU; group.matrixAutoUpdate = false;
  // copy the look: uniforms are plain values, textures are shared
  const cp = (d, o) => { for (const k in o) { if (k === 'facialU') continue; const v = o[k].value; if (d[k]) d[k].value = v?.isTexture ? v : v?.clone ? v.clone() : v; } }; for (const k of ['uFlexL', 'uFlexR']) void k; cp(U, F.mats.skinU); for (const k in full.flex) U[k] = full.flex[k]; cp(full.hairU, F.mats.hairU); for (const k in full.flex) full.hairU[k] = full.flex[k]; full.eyeU.uIris.value.copy(F.mats.eyeU.uIris.value);
  // Each baked person gets an independent copy of the source facial uniforms.
  // makeMaterials(full, true) reuses full.flex, so full and lite LODs then share
  // this set without sharing mutable state with the studio character or other NPCs.
  const sourceFacial = F.mats.facialU || F.mats.skinU.facialU;
  if (sourceFacial) cp(full.facialU, sourceFacial);
  const lite = makeMaterials(full, true), nB = F.bones.length, skeleton = new THREE.Skeleton(F.bones.slice(), F.bones.map(() => ID)); skeleton.boneMatrices = new Float32Array(nB * 16); skeleton.computeBoneTexture(); skeleton.update = () => {}; 
  const mesh = (g, m, L, o = {}) => { const x = new THREE.SkinnedMesh(g, m); x.bindMode = 'detached'; x.bind(skeleton, ID); x.frustumCulled = false; x.matrixAutoUpdate = false; x.castShadow = !!o.cast; x.receiveShadow = L < 2; x.renderOrder = o.order || 0; x.visible = false; group.add(x); lods[L].push(x); return x; };
  for (const p of F.parts.values()) { if (p.slot === 'hair') { const at = p.geo.attributes, cut = L => { const g = new THREE.BufferGeometry(); for (const k in at) g.setAttribute(k, own[k] ??= attr(at[k].array.slice(), at[k].itemSize)); g.setIndex(L ? attr(p.tris.slice(0, p.ends[L]), 1) : attr(p.tris.slice(), 1)); return g; }, own = {}; for (let L = 0; L < 3; L++) mesh(cut(L), full.hair, L, { cast: L < 2 }); const thin = cut(0); thin.setIndex(attr(p.thin.slice(), 1)); mesh(thin, full.hairThin, 0, { order: 5 }); continue; }
    if (p.strands) { mesh(p.geo.clone(), full.strand, 0); continue; }
    const T = p.topo, name = p.name, big = T.subdiv, isBody = name === 'body', slot = p.slot || name;
    const st = once(statics, name, () => { const g = p.geo.attributes, o = {}; for (const k of ['uv', 'skinIndex', 'skinWeight', 'aRest', 'aMus', 'aZone', 'aSex', 'aFaceRigid']) if (g[k]) o[k] = attr(g[k].array.slice(), g[k].itemSize); return o; });
    const g0 = new THREE.BufferGeometry(); for (const k in st) g0.setAttribute(k, st[k]); g0.setAttribute('position', attr(p.geo.attributes.position.array.slice(), 3)); g0.setAttribute('normal', attr(p.geo.attributes.normal.array.slice(), 3)); if (isBody) g0.setAttribute('aCav', attr(p.geo.attributes.aCav.array.slice(), 2)); g0.setIndex(once(statics, 'i0' + name + outfit, () => attr(p.geo.index.array.slice(), 1)));
    let g1 = g0, Tl = T; if (big) { const src = isBody ? { quads: F.core.quads, quadsUV: F.core.quadsUV, uv: F.core.uv } : name === 'skirt' ? null : await loadPack('w_' + name); Tl = once(topoLow, name, () => src ? new Topology(src.quads, src.quadsUV, src.uv, false) : lowSkirt(T));
      const s1 = once(statics, 'l' + name, () => { const o = { uv: attr(Tl.uv, 2), skinIndex: attr(Tl.gather(p.skI, 4, new Uint16Array(Tl.nR * 4)), 4), skinWeight: attr(Tl.gather(p.skW, 4, new Float32Array(Tl.nR * 4)), 4) }; const f = new Float32Array(Tl.nR * 3); Tl.gather(p.rest, 3, f); for (let i = 0; i < f.length; i++) f[i] *= 10; o.aRest = attr(f, 3); o.aMus = attr(new Float32Array(Tl.nR * 4), 4); if (p.zone) o.aZone = attr(Tl.gather(p.zone, 1, new Float32Array(Tl.nR)), 1); if (isBody) { o.aSex = attr(new Float32Array(Tl.nR), 1); if (F.faceRigid) { const rigid = Tl.spread(F.faceRigid, 1); o.aFaceRigid = attr(Tl.gather(rigid, 1, new Float32Array(Tl.nR)), 1); } } return o; });
      g1 = new THREE.BufferGeometry(); for (const k in s1) g1.setAttribute(k, s1[k]); g1.setAttribute('position', attr(Tl.gather(p.pos, 3, new Float32Array(Tl.nR * 3)), 3)); g1.setAttribute('normal', attr(Tl.gather(p.nor, 3, new Float32Array(Tl.nR * 3)), 3)); if (isBody) g1.setAttribute('aCav', attr(Tl.gather(F._cav, 2, new Float32Array(Tl.nR * 2)), 2));
      g1.setIndex(once(statics, 'i1' + name + outfit, () => { const vis = new Uint8Array(T.nP), I = p.geo.index.array; for (let i = 0; i < I.length; i++) vis[T.rp[I[i]]] = 1; const o = []; for (let t = 0; t < Tl.tris.length; t += 3) { const [a, b, c] = [Tl.tris[t], Tl.tris[t + 1], Tl.tris[t + 2]]; const un = isBody && F.under[Tl.used[Tl.rp[a]]] && F.under[Tl.used[Tl.rp[b]]] && F.under[Tl.used[Tl.rp[c]]]; if (!un && vis[Tl.rp[a]] && vis[Tl.rp[b]] && vis[Tl.rp[c]]) o.push(a, b, c); } return attr(Uint32Array.from(o), 1); })); }
    const far = () => { const g2 = new THREE.BufferGeometry(); for (const k in g1.attributes) g2.setAttribute(k, g1.attributes[k]); g2.setIndex(once(statics, 'i2' + name + outfit, () => { const m = once(clusters, name, () => cluster(Tl, p.rest, null, isBody ? .046 : slot === 'shoes' ? .034 : name === 'eyes' ? .010 : .046)), I = g1.index.array, o = []; for (let i = 0; i < I.length; i += 3) { const a = m[I[i]], b = m[I[i + 1]], c = m[I[i + 2]]; if (a === b || b === c || a === c) continue; if (isBody && F.under[Tl.used[Tl.rp[a]]] && F.under[Tl.used[Tl.rp[b]]] && F.under[Tl.used[Tl.rp[c]]]) continue; o.push(a, b, c); } return attr(Uint32Array.from(o), 1); })); return g2; };
    if (isBody) { full.skin.map = lite.skin.map = F.mats.skin.map; mesh(g0, full.skin, 0, { cast: 1 }); mesh(g1, lite.skin, 1, { cast: 1 }); mesh(far(), lite.skin, 2); }
    else if (slot === 'cloth' || slot === 'shoes') { const src = p.mesh.material, key = slot + (src.normalMap ? 'n' : ''), a = full.cloth({ key }); cp(a.userData.U, src.userData.U); Object.assign(a.userData.U, full.flex, full.bend); a.map = src.map; a.normalMap = src.normalMap; a.color.copy(src.color); a.envMapIntensity = .8; const b = lite.cloth({ key: slot, from: a.userData.U }); b.map = src.map; b.color.copy(src.color); b.envMapIntensity = .8; mesh(g0, a, 0, { cast: 1 }); mesh(g1, b, 1, { cast: 1 }); mesh(far(), b, 2); }
    else if (name === 'eyes') { full.eye.map = F.mats.eye.map; full.cornea.map = F.mats.cornea.map; mesh(g0, full.eye, 0); mesh(g0, full.cornea, 0, { order: 3 }); mesh(g0, full.eye, 1); mesh(far(), full.eye, 2); }
    else if (name === 'teeth') {
      // Rigid oral parts remain available at the near and middle LODs. The far
      // LOD intentionally drops them with other small facial detail.
      full.gum.map = lite.gum.map = F.mats.gum.map;
      mesh(g0, full.gum, 0); mesh(g1, lite.gum, 1);
    }
    else if (name === 'tongue') {
      full.tongue.map = lite.tongue.map = F.mats.tongue.map;
      mesh(g0, full.tongue, 0); mesh(g1, lite.tongue, 1);
    }
    else { const m = full.card(); m.map = p.mesh.material.map; m.color.copy(p.mesh.material.color); mesh(g0, m, 0, { order: order[slot] }); if (slot === 'brows') { const far = full.card(); far.map = m.map; far.color.copy(m.color); m.opacity = .45; mesh(g0, far, 1, { order: 4 }); } } }
  const tris = lods.map(l => l.reduce((n, m) => n + m.geometry.index.count / 3, 0));
  return { group, lods, tris, skeleton, mats: full, model: { boneIndex: F.boneIndex, bones: F.bones, parent: F.parent, heads: F.heads.map(h => h.clone()), tails: F.tails.map(h => h.clone()), core: F.core, group, mats: full }, heightM: F.heightM, s, splay: ret, hair: hair.chains.length ? { c: hair.c.clone(), kind: hair.kind, chains: hair.chains.map(c => ({ ...c, rest: c.rest.map(r => r.clone()), x: c.rest.map(() => V3()), o: c.rest.map(() => V3()) })) } : null };
}
function lowSkirt(T) { const q = Array.from(T.q, i => T.used[i]), uv = new Float32Array((Math.max(...T.used) + 1) * 2); for (let r = 0; r < T.nR; r++) if (T.rp[r] < T.nV) { const v = T.used[T.rp[r]]; uv[v * 2] = T.uv[r * 2]; uv[v * 2 + 1] = T.uv[r * 2 + 1]; } return new Topology(Uint32Array.from(q), Uint32Array.from(q), uv, false); }
const ID = new THREE.Matrix4();
