// One base mesh, one skeleton. Body, eyes, hair and clothes are all evaluated from the
// same morphed vertices and share the same bones, so joints line up for every parameter set.
import * as THREE from 'three';
import { loadPack, loadTexture, loadBitmap } from '../core/assets.js';
import { clamp, lerp, ss, rng, V3, Q4 } from '../core/math.js';
import { Topology } from './topology.js';
import { targetWeights, ancestry, skinRGB } from './phenotype.js';
import { makeMaterials } from './materials.js';
import { buildRelief, reliefDepth, faceRelief } from './Anatomy.js';
import { buildRigidOralMesh, applyRigidOffset, rigidBodyBone } from './FacialAnatomy.js';
import { growHair } from './Groom.js';
import { slice } from '../core/ShaderBank.js';

export const HAIR_CHAINS = 10, HAIR_LINKS = 5;
const lum = c => c[0] * .3 + c[1] * .55 + c[2] * .15;
const lin = v => (v /= 255) <= .04045 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4);
const topoCache = new Map(), BALL = new THREE.Sphere(new THREE.Vector3(0, .9, 0), 2); // nothing here is ever culled, so three.js does not have to measure every new mesh

// what each garment is made of: [top, bottom]; 0 cotton, 1 denim, 2 leather, 3 twill / canvas, 4 wool, 5 stretch
const PRINT = new Set(['camisole', 'halter']), FABRIC = { denim: 1, cargo: 3, cotton: 0, wool: 4, stretch: 5 }, SHOE = { shoes06: 3, shoes02: 3, shoes01: 2, shoes04: 2, shoes03: 2, boots_m: 2, boots_f: 2, flats: 2 };
function fabricOf(p, s) { const n = p.name; if (p.slot === 'shoes') return [SHOE[n] ?? 3, SHOE[n] ?? 3]; if (n === 'wool_pants') return [0, FABRIC[s.fabric] ?? 1]; if (n === 'skirt') return [0, 0]; if (n === 'sweater') return [4, 4]; if (/sportsuit/.test(n)) return [5, 5]; if (/elegant/.test(n)) return [3, 3]; if (n === 'male_casualsuit01') return [1, 1]; if (n === 'male_casualsuit05') return [3, 1]; if (/worksuit/.test(n)) return [1, 1]; return [0, 1]; }

/** one photo layer at half size, shared by every pedestrian who uses it */
const flatCache = new Map();
function flatSkin(n) { if (!flatCache.has(n)) flatCache.set(n, (async () => { const B = await loadBitmap(n), c = document.createElement('canvas'); c.width = c.height = 1024; const x = c.getContext('2d', { willReadFrequently: true }); x.translate(0, 1024); x.scale(1, -1); x.drawImage(B, 0, 0, 1024, 1024); const d = x.getImageData(1024 * .24 | 0, 1024 * .42 | 0, 164, 102).data, tone = [0, 0, 0]; for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) tone[k] += lin(d[i + k]) / (164 * 102); const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4; return { tex, tone }; })()); return flatCache.get(n); }

/** everything that changes the body itself, as text. Two people with the same key have the same skin, bone for bone */
const LOOKS = new Set(['melanin', 'warmth', 'redness', 'freckles', 'spots', 'pores', 'oil', 'sss', 'veins', 'tan', 'makeup', 'lipColor', 'bodyHair', 'hairColor', 'gray', 'eye', 'topColor', 'bottomColor', 'shoeColor', 'fabric', 'belt', 'beltColor']), WORN = new Set(['hair', 'beard', 'brow', 'lashes', 'outfit', 'shoes', 'skirt', 'necklace', 'earrings', 'watch', 'bandana', 'bandanaColor', 'bag', 'glasses']);
export const shapeKey = s => JSON.stringify(s, (k, v) => LOOKS.has(k) || WORN.has(k) ? undefined : v), figureKey = s => JSON.stringify(s, (k, v) => LOOKS.has(k) ? undefined : v);

export class HumanModel {
  static async create() { const h = new HumanModel(); await h._init(); return h; }
  async _init() {
    const core = this.core = await loadPack('core'); core.ao ??= Float32Array.from((await loadPack('ao')).ao, v => v / 255); this.catalog = core.meta.catalog;
    this.V0 = core.verts; this.NV = this.V0.length / 3; this.V = this.V0.slice();
    // delta-coded target indices
    this.tIndex = new Map(core.meta.targets.map((n, i) => [n, i])); this.tOff = core.meta.tOff; const I = this.tI = new Uint16Array(core.tIdx.length);
    for (let t = 0; t < core.meta.targets.length; t++) { let a = 0; for (let k = this.tOff[t]; k < this.tOff[t + 1]; k++) { a += core.tIdx[k]; I[k] = a; } }
    this.group = new THREE.Group(); this.group.name = 'Human';
    this.mats = makeMaterials(); this.mats.skinU.uMask.value = await loadTexture('skinmask', false); this.mask = await this._maskData();
    this._skeleton(); this._masks();
    this.skinCanvas = document.createElement('canvas'); this.skinCanvas.width = this.skinCanvas.height = 2048; this.skinTex = new THREE.CanvasTexture(this.skinCanvas); this.skinTex.colorSpace = THREE.SRGBColorSpace; this.skinTex.anisotropy = 8; this.mats.skin.map = this.skinTex;
    this.parts = new Map(); this.version = 0;
    const T = new Topology(core.quads, core.quadsUV, core.uv, true); this.body = this._part('body', T, null, this.mats.skin); this.body.geo.setAttribute('aSex', new THREE.BufferAttribute(new Float32Array(this.body.geo.attributes.position.count), 1)); this._relief();
    const eyes = await this._wear('eyes', this.mats.eye, false), teeth = await this._rigidTeeth(this.mats.gum), tongue = await this._wear('tongue', this.mats.tongue, false);
    this.mats.gum.map = await loadTexture('teeth_d'); const tm = tongue.mesh.material; tm.map = await loadTexture('tongue_d'); void teeth; const cm = new THREE.SkinnedMesh(eyes.geo, this.mats.cornea); cm.boundingSphere = BALL; cm.bind(this.skeleton, new THREE.Matrix4()); cm.frustumCulled = false; cm.renderOrder = 3; this.group.add(cm); this.mats.cornea.map = await loadTexture('eye_brown'); eyes.mesh.castShadow = false;
  }
  async _maskData() { const b = await loadBitmap('skinmask'), c = new OffscreenCanvas(b.width, b.height), x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(b, 0, 0); const d = x.getImageData(0, 0, b.width, b.height).data, N = b.width; return (u, v, ch) => d[(clamp(v * N | 0, 0, N - 1) * N + clamp(u * N | 0, 0, N - 1)) * 4 + ch] / 255; } // bitmap is flipped, so v is up

  // ---------------------------------------------------------------- skeleton
  _skeleton() {
    const B = this.core.meta.bones; this.boneIndex = {}; this.bones = []; this.heads = []; this.tails = []; this.parent = [];
    const add = (n, p) => { const b = new THREE.Bone(); b.name = n; this.boneIndex[n] = this.bones.length; this.bones.push(b); this.parent.push(p); this.heads.push(V3()); this.tails.push(V3()); (p >= 0 ? this.bones[p] : this.group).add(b); return this.bones.length - 1; };
    for (const [n, p] of B) add(n, p);
    // soft-tissue helper bones driven by BodyPhysics
    this.soft = { belly: add('belly', this.boneIndex.spine05), 'glute.L': add('glute.L', this.boneIndex.root), 'glute.R': add('glute.R', this.boneIndex.root) };
    this.hairBones = []; for (let c = 0; c < HAIR_CHAINS; c++) for (let k = 0; k < HAIR_LINKS; k++) this.hairBones.push(add(`hair_${c}_${k}`, -1));
    this.skeleton = new THREE.Skeleton(this.bones, this.bones.map(() => new THREE.Matrix4()));
    // blend the helper bones into the original weights
    const N = this.NV, bi = this.bi = Uint16Array.from(this.core.skinIndex), bw = this.bw = Float32Array.from(this.core.skinWeight, v => v / 65535), V = this.V0;
    const blob = (idx, cx, cy, cz, rx, ry, rz, amt) => { for (let i = 0; i < N; i++) { const x = (V[i * 3] - cx) / rx, y = (V[i * 3 + 1] - cy) / ry, z = (V[i * 3 + 2] - cz) / rz, g = amt * Math.exp(-(x * x + y * y + z * z)); if (g < .03) continue;
      const o = i * 4; let m = 0; for (let k = 1; k < 4; k++) if (bw[o + k] < bw[o + m]) m = k; let s = 0; for (let k = 0; k < 4; k++) if (k !== m) s += bw[o + k]; for (let k = 0; k < 4; k++) if (k !== m) bw[o + k] *= (1 - g) / (s || 1); bi[o + m] = idx; bw[o + m] = g; } };
    this.softRest = { belly: V3(0, .165, .12), 'glute.L': V3(.075, .035, -.105), 'glute.R': V3(-.075, .035, -.105) };
    blob(this.soft.belly, 0, .165, .135, .10, .075, .07, .7); for (const s of [1, -1]) blob(this.soft[s > 0 ? 'glute.L' : 'glute.R'], s * .08, .025, -.11, .07, .07, .065, .75);
    this._facialRigidWeights();
  }
  /** Keep fixed cranial and mandibular bone vertices on their parent rigid
   * body. Helper chains remain available for soft tissue, but cannot drag a
   * fully bony vertex away from the cranium or mandible. */
  _facialRigidWeights() {
    const N = this.NV, V = this.V0, head = this.boneIndex.head, jaw = this.boneIndex.jaw;
    this.faceRigid = new Float32Array(N); this.faceRigidBone = new Int16Array(N).fill(-1);
    for (let i = 0; i < N; i++) {
      const x = V[i * 3] * 10, y = V[i * 3 + 1] * 10, z = V[i * 3 + 2] * 10, o = i * 4;
      let dominant = -1, strongest = 0;
      for (let k = 0; k < 4; k++) {
        const weight = this.bw[o + k], bone = this.bi[o + k];
        if (weight > strongest) { strongest = weight; dominant = bone; }
      }
      const bone = rigidBodyBone(x, y, z, dominant, head, jaw);
      // The shader mask follows the actual weight clamp, not the broader
      // anatomical region. Soft tissue beside a fixed landmark remains mobile.
      this.faceRigid[i] = bone < 0 ? 0 : 1;
      if (bone < 0) continue;
      this.faceRigidBone[i] = bone;
      for (let k = 0; k < 4; k++) { this.bi[o + k] = k === 0 ? bone : 0; this.bw[o + k] = k === 0 ? 1 : 0; }
    }
  }
  _masks() { // muscle flex masks: biceps, forearm, quads, calves
    const N = this.NV, V = this.V0, m = this.mus = new Float32Array(N * 4), J = n => this._joint(this.core.meta.bones[this.boneIndex[n]][2], V, V3());
    const seg = [['upperarm01.L', 'lowerarm01.L', .55, .20, V3(0, .1, 1), 0], ['lowerarm01.L', 'wrist.L', .28, .22, V3(0, 1, 0), 1], ['upperleg01.L', 'lowerleg01.L', .5, .24, V3(0, 0, 1), 2], ['lowerleg01.L', 'foot.L', .3, .17, V3(0, 0, -1), 3]].map(([a, b, t, s, d, ch]) => ({ a: J(a), b: J(b), t, s, d, ch })), p = V3(), q = V3();
    const T = new Topology(this.core.quads, this.core.quadsUV, this.core.uv, false), P = T.evaluate(V, new Float32Array(T.nP * 3)), Nn = T.normals(P, new Float32Array(T.nP * 3)), nor = new Float32Array(N * 3); T.used.forEach((u, i) => { for (let c = 0; c < 3; c++) nor[u * 3 + c] = Nn[i * 3 + c]; });
    for (let i = 0; i < N; i++) { const x = Math.abs(V[i * 3]); for (const g of seg) { const ab = q.subVectors(g.b, g.a), L = ab.length(); p.set(x, V[i * 3 + 1], V[i * 3 + 2]).sub(g.a); const t = p.dot(ab) / L / L, dist = p.addScaledVector(ab, -t).length(); if (dist > .13 || t < 0 || t > 1) continue;
      const f = (nor[i * 3] * (V[i * 3] < 0 ? -1 : 1) * g.d.x + nor[i * 3 + 1] * g.d.y + nor[i * 3 + 2] * g.d.z); m[i * 4 + g.ch] = Math.exp(-(((t - g.t) / g.s) ** 2)) * ss(-.35, .8, i < 13380 ? f : .4); } }
  }
  /** unit muscle relief on the subdivided body (shared by every character) */
  _relief() {
    const p = this.body, T = p.topo; p.geo.setAttribute('aCav', new THREE.BufferAttribute(new Float32Array(T.nR * 2), 2)); this.aoRaw = this.core.ao; if (HumanModel.relief) { this.relief = HumanModel.relief; return; }
    const arm = new Float32Array(this.NV), S = new Set(Object.entries(this.boneIndex).filter(([n]) => /upperarm|lowerarm|wrist|finger|metacarpal/.test(n)).map(x => x[1])); for (let i = 0; i < this.NV; i++) for (let k = 0; k < 4; k++) if (S.has(this.bi[i * 4 + k])) arm[i] += this.bw[i * 4 + k];
    const nor = T.normals(p.rest, new Float32Array(T.nP * 3)), J = n => this._joint(this.core.meta.bones[this.boneIndex[n]][2], this.V0, V3()); HumanModel.face = Array.from({ length: T.nP }, (_, i) => faceRelief(p.rest[i * 3] * 10, p.rest[i * 3 + 1] * 10, p.rest[i * 3 + 2] * 10)); this.relief = HumanModel.relief = buildRelief(T, p.rest, nor, J, T.spread(arm, 1));
  }
  /** push the muscle relief into the evaluated body, fading out below clothes and over the bust */
  _sculpt(p) {
    const s = this.sculptState || this.state; if (!s) return; const D = reliefDepth(s), R = this.relief, { pos, nor, rest } = p, n = p.topo.nP, cov = this.hidden ? this._covered() : null, k = this.heightM / 1.75, fem = clamp(1 - s.gender * 1.6), C = this._cav ??= new Float32Array(n * 2), ao = this.aoRaw, ref = 1 / .0068, nV = p.topo.nV, lift = this._lift ??= new Float32Array(nV);
    const FR = HumanModel.face, top = s.gender < .6; for (let i = 0; i < n; i++) { const o = i * 4, x = Math.abs(rest[i * 3]) * 10, y = rest[i * 3 + 1] * 10, z = rest[i * 3 + 2] * 10; let w = cov ? 1 - cov[i] : 1; { const e = Math.exp(-(((x - .33) / .26) ** 2 + ((y - 7.28) / .2) ** 2)) * (z > .8 ? 1 : 0); C[i * 2 + 1] = ao[i] * (1 - .8 * e); } // the bake has no eyeballs, so the sockets came out too dark
      const fr = FR[i], fv = fr ? fr[0] + fr[1] * s.gender + fr[2] * (1 - s.gender) : 0; if (fv < 0) C[i * 2 + 1] += -fv * .07;
      let mu = D.muscle, bo = D.bone; if (top && z > .2 && y > 2.7 && y < 4.9 && x < 1.9) mu *= 1 - fem * ss(2.7, 3.1, y) * ss(4.9, 4.4, y);
      const h0 = (R[o] * mu + R[o + 1] * D.core + R[o + 2] * bo + (fr ? fv * D.face : 0)) * k, h = h0 * w; if (i < nV) lift[i] = h0; for (let c = 0; c < 3; c++) pos[i * 3 + c] += nor[i * 3 + c] * h; C[i * 2] = clamp(R[o + 3] * w * Math.max(mu * (R[o] < 0 ? 1 : .4), D.core * (R[o + 1] < 0 ? 1 : .4), bo * (R[o + 2] < 0 ? 1.1 : .3)) * ref); }
    p.topo.normals(pos, nor); const a = p.geo.attributes.aCav; p.topo.gather(C, 2, a.array); a.needsUpdate = true;
  }
  _joint(list, V, out) { out.set(0, 0, 0); for (const i of list) { out.x += V[i * 3]; out.y += V[i * 3 + 1]; out.z += V[i * 3 + 2]; } return out.multiplyScalar(1 / list.length); }

  // ---------------------------------------------------------------- parts
  _part(name, topo, bind, material, extra = {}) {
    const g = new THREE.BufferGeometry(), nR = topo.nR, P = { name, topo, bind, geo: g, pos: new Float32Array(topo.nP * 3), nor: new Float32Array(topo.nP * 3), base: null, ...extra };
    const { bi, bw } = this, attr = (n, a, s) => { const b = new THREE.BufferAttribute(a, s); g.setAttribute(n, b); return b; };
    let I = bi, W = bw, rest = this.V0, mus = this.mus;
    if (bind) { const n = bind.refs.length / 3, one = bind.n = n; I = new Uint16Array(n * 4); W = new Float32Array(n * 4); rest = this._bindEval(bind, this.V0, new Float32Array(n * 3)); mus = new Float32Array(n * 4); const m = new Map();
      for (let i = 0; i < one; i++) {
        m.clear(); for (let k = 0; k < 3; k++) { const w = Math.max(0, bind.w[i * 3 + k]), v = bind.refs[i * 3 + k] * 4; if (!w) continue; for (let j = 0; j < 4; j++) if (bw[v + j]) m.set(bi[v + j], (m.get(bi[v + j]) || 0) + bw[v + j] * w); for (let j = 0; j < 4; j++) mus[i * 4 + j] += this.mus[v + j] * w; }
        if (bind.rigidBone) { const bone = bind.rigidBone[i]; I[i * 4] = bone; W[i * 4] = 1; for (let k = 1; k < 4; k++) W[i * 4 + k] = 0; }
        else { const a = [...m].sort((x, y) => y[1] - x[1]).slice(0, 4), t = a.reduce((x, y) => x + y[1], 0) || 1; if (!a.length) a.push([0, 1]); a.forEach(([b, w], k) => { I[i * 4 + k] = b; W[i * 4 + k] = w / t; }); }
      }
      P.base = new Float32Array(n * 3);
    }
    P.rigidOffset = bind?.rigidOffset || extra.rigidOffset || null;
    // `base` is filled by morph() before it is used. Only the neutral rest
    // cage exists here; morph() applies the offset to its freshly evaluated
    // buffer so repeated shape changes cannot accumulate it.
    if (P.rigidOffset) applyRigidOffset(P, rest);
    P.restBase = rest; const sk = topo.spreadSkin(I, W); P.skI = sk.I; P.skW = sk.W; const restP = topo.evaluate(rest, new Float32Array(topo.nP * 3)); P.rest = restP;
    attr('position', new Float32Array(nR * 3), 3); attr('normal', new Float32Array(nR * 3), 3); attr('uv', topo.uv, 2);
    attr('skinIndex', topo.gather(sk.I, 4, new Uint16Array(nR * 4)), 4); attr('skinWeight', topo.gather(sk.W, 4, new Float32Array(nR * 4)), 4);
    const rs = topo.gather(restP, 3, new Float32Array(nR * 3)); for (let i = 0; i < rs.length; i++) rs[i] *= 10; attr('aRest', rs, 3); attr('aMus', topo.gather(topo.spread(mus, 4), 4, new Float32Array(nR * 4)), 4);
    if (name === 'body' && this.faceRigid) attr('aFaceRigid', topo.gather(topo.spread(this.faceRigid, 1), 1, new Float32Array(nR)), 1);
    if (extra.zoneFor) { const z = this._zones(topo, restP); attr('aZone', topo.gather(z, 1, new Float32Array(nR)), 1); P.zone = z; }
    g.setIndex(new THREE.BufferAttribute(topo.tris, 1));
    const mesh = P.mesh = new THREE.SkinnedMesh(g, material); mesh.name = name; mesh.boundingSphere = BALL; mesh.bind(this.skeleton, new THREE.Matrix4()); mesh.frustumCulled = false; mesh.castShadow = mesh.receiveShadow = true; this.group.add(mesh); this.parts.set(name, P); return P;
  }
  _bindEval(b, V, out) { const s = ['x', 'y', 'z'].map((a, c) => { const q = b.meta.scale[a]; return q ? Math.abs(V[q[0] * 3 + c] - V[q[1] * 3 + c]) / q[2] * .1 : .1; }), { refs, w, off } = b;
    for (let i = 0; i < refs.length; i += 3) { const a = refs[i] * 3, d = refs[i + 1] * 3, e = refs[i + 2] * 3; for (let c = 0; c < 3; c++) out[i + c] = V[a + c] * w[i] + V[d + c] * w[i + 1] + V[e + c] * w[i + 2] + off[i + c] * s[c]; } return out; }
  _zones(topo, P) { // connected components -> top (1) or bottom (0) garment
    const n = topo.nP, par = new Int32Array(n).map((_, i) => i), find = a => { while (par[a] !== a) a = par[a] = par[par[a]]; return a; }, { tris, rp } = topo; for (let t = 0; t < tris.length; t += 3) { const a = find(rp[tris[t]]), b = find(rp[tris[t + 1]]), c = find(rp[tris[t + 2]]); par[b] = a; par[find(c)] = a; }
    const mx = new Map(), mn = new Map(); for (let i = 0; i < n; i++) { const r = find(i), y = P[i * 3 + 1]; mx.set(r, Math.max(mx.get(r) ?? -9, y)); mn.set(r, Math.min(mn.get(r) ?? 9, y)); } const z = new Float32Array(n); for (let i = 0; i < n; i++) { const r = find(i); z[i] = (mx.get(r) + mn.get(r)) / 2 > .15 ? 1 : 0; } return z; }
  async _wear(key, material, subdiv, extra = {}) {
    const p = await loadPack('w_' + key); let topo = topoCache.get(key); if (!topo) topoCache.set(key, topo = new Topology(p.quads, p.quadsUV, p.uv, subdiv));
    return this._part(key, topo, { refs: p.refs, w: p.w, off: p.off, meta: p.meta }, material, { meta: p.meta, ...extra });
  }
  async _rigidTeeth(material) {
    const p = await loadPack('w_teeth'), { topo, bind } = buildRigidOralMesh(p, this.core, this.boneIndex);
    return this._part('teeth', topo, bind, material, { meta: p.meta });
  }
  remove(name) { const p = this.parts.get(name); if (!p) return; this.group.remove(p.mesh); if (p.softMesh) { this.group.remove(p.softMesh); p.softMesh.geometry.dispose(); } p.geo.dispose(); if (p.ownMat) p.mesh.material.dispose(); this.parts.delete(name); }

  /** photo layers of the skin for this person: [file, share] */
  _layers(s) { const A = ancestry(s), sex = s.gender < .5 ? 'female' : 'male', y = 1 - ss(34, 50, s.age), o = ss(52, 72, s.age), ages = { young: y, middleage: Math.max(0, 1 - y - o), old: o }, L = []; for (const a in ages) for (const r in A) { const w = ages[a] * A[r]; if (w > .06) L.push([`skin_${a}_${r}_${sex}`, w]); } const key = L.map(l => l[0] + l[1].toFixed(2)).join(); return { key, mix: L.sort((a, b) => b[1] - a[1]).slice(0, 4) }; }
  _wanted(s) { const w = [[s.brow, 'brows'], [s.lashes, 'lashes']]; for (const o of s.outfit.split('+')) if (o !== 'basewear') w.push([o, 'cloth']); if (s.shoes !== 'None') w.push([s.shoes, 'shoes']); return w; }
  /** read every file this person needs; files that are already in memory cost nothing */
  load(s) {
    return Promise.all([...this._wanted(s).map(async ([k, kind]) => { if (k === 'skirt') return [k, kind]; const p = await loadPack('w_' + k), { map, nmap } = p.meta, [a, b] = await Promise.all([map && loadTexture(map), nmap && loadTexture(nmap, false)]); return [k, kind, a, b, map ? await this._mapMean(k, map) : null]; }), ...(this.flat ? [] : this._layers(s).mix.map(m => loadBitmap(m[0]).then(() => 0))), loadTexture(s.eye).then(() => 0)]);
  }
  /** make sure the right hair / clothes / face cards are loaded for this state. ready is called when everything is in memory, right before the old clothes are taken off */
  async equip(s, ready) {
    const token = this._tok = (this._tok || 0) + 1, wanted = this._wanted(s), want = new Map(wanted.map(([k]) => [k, 1])), need = (await this.load(s)).filter(n => n && !this.parts.has(n[0])); if (token !== this._tok) return false; ready?.();
    for (const [k, p] of [...this.parts]) if (p.slot && p.slot !== 'hair' && !want.has(k)) this.remove(k);
    for (const [k, kind, map, nmap, mean] of need) {
      if (k === 'skirt') { this._skirt(); continue; }
      if (kind === 'brows' || kind === 'lashes') { const m = this.mats.card(); m.map = map; const p = await this._wear(k, m, false, { slot: kind, ownMat: true }); p.mesh.castShadow = false; p.mesh.renderOrder = 4; if (kind === 'brows') { const im = await loadBitmap((await loadPack('w_' + k)).meta.map), c = new OffscreenCanvas(256, 256), x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(im, 0, 0, 256, 256); const d = x.getImageData(0, 0, 256, 256).data; p.alpha = (u, v) => d[((clamp(v * 256 | 0, 0, 255)) * 256 + clamp(u * 256 | 0, 0, 255)) * 4 + 3] / 255; m.opacity = .42; } }
      else { const m = this.mats.cloth({ key: kind + (nmap ? 'n' : '') }); m.map = map; m.normalMap = nmap || null; const p = await this._wear(k, m, true, { slot: kind, ownMat: true, zoneFor: 1 }); p.mean = mean; }
    }
    const order = wanted.map(w => w[0]).join(); this.equipped = order; this._hideCovered(); return true;
  }
  _skirt() { // built from the base mesh' own skirt helper so it follows every body shape; simulated by ClothPhysics
    const V0 = this.V0, q = this.core.skirt.filter((_, i, a) => { const f = i & ~3; let y = -9; for (let c = 0; c < 4; c++) y = Math.max(y, V0[a[f + c] * 3 + 1]); return y > -.33; }); let topo = topoCache.get('skirt'); if (!topo) { const uv = new Float32Array(this.NV * 2); for (let i = 0; i < this.NV; i++) { const x = this.V0[i * 3], z = this.V0[i * 3 + 2]; uv[i * 2] = Math.atan2(x, z) / 6.283 * 6; uv[i * 2 + 1] = this.V0[i * 3 + 1] * 6; } topoCache.set('skirt', topo = new Topology(q, q, uv, true)); }
    const m = this.mats.cloth({ key: 'skirt' }); const p = this._part('skirt', topo, null, m, { slot: 'cloth', ownMat: true, zoneFor: 1, meta: { dele: [] } }); p.mean = [.5, .5]; p.geo.attributes.aZone.array.fill(0); m.userData.fabric = true; }
  async _mapMean(k, map) { if (!this._means) this._means = {}; if (this._means[k]) return this._means[k]; // mean luminance of the top / bottom parts, for even re-colouring
    const p = await loadPack('w_' + k), b = await loadBitmap(map), c = new OffscreenCanvas(128, 128), x = c.getContext('2d'); x.drawImage(b, 0, 0, 128, 128); const d = x.getImageData(0, 0, 128, 128).data; const rest = this._bindEval({ ...p, meta: p.meta }, this.V0, new Float32Array(p.refs.length)); const a = [0, 0], n = [0, 0];
    for (let i = 0; i < p.quads.length; i++) { const t = p.quadsUV[i], u = clamp(p.uv[t * 2] * 128 | 0, 0, 127), v = clamp(p.uv[t * 2 + 1] * 128 | 0, 0, 127), o = (v * 128 + u) * 4, z = rest[p.quads[i] * 3 + 1] > .16 ? 0 : 1; a[z] += lin(d[o]) * .3 + lin(d[o + 1]) * .55 + lin(d[o + 2]) * .15; n[z]++; } return this._means[k] = [a[0] / (n[0] || 1) || .5, a[1] / (n[1] || 1) || .5]; }
  /** skin well inside a garment is not drawn at all, only a rim of a few centimetres near the hems is kept */
  _deep() { this._under(); let u = this.under; const q = this.core.quads; for (let it = 0; it < 3; it++) { const n = u.slice(); for (let f = 0; f < q.length; f += 4) if (!(u[q[f]] && u[q[f + 1]] && u[q[f + 2]] && u[q[f + 3]])) for (let c = 0; c < 4; c++) n[q[f + c]] = 0; u = n; } return u; }
  /** low-resolution shirts leave gaps in the reference map: for tops with sleeves the trunk, armpit and first third of the upper arm are never visible */
  _sleeved(hid) { for (const p of this.parts.values()) { if (p.slot !== 'cloth' || !/^(polo|tshirt|sweater|tee_f|male_|female_casualsuit01|female_elegant)/.test(p.name)) continue; let lo = 9; for (let i = 0; i < p.topo.nP; i++) if (p.zone?.[i] > .5) lo = Math.min(lo, p.rest[i * 3 + 1]); if (lo > .4) continue; lo = lo * 10 + .5; const V = this.V0, tm = /polo|sweater|male_/.test(p.name) ? .44 : .36; for (let i = 0; i < 13380; i++) { const x = Math.abs(V[i * 3]) * 10, y = V[i * 3 + 1] * 10, t = ((x - 1.68) * 1.45 + (y - 5.25) * -1.76) / 5.2; if (y > lo && y < 4.62 && t < tm && x < 2.7 && (x > 1.3 || y < 4.35)) hid[i] = 1; } } }
  _hideCovered() { const deep = this._deep(), hid = this.hidden = new Uint8Array(this.NV); for (const p of this.parts.values()) if (p.slot && p.meta?.dele) for (const [a, b] of p.meta.dele) for (let i = a; i <= b; i++) hid[i] = 1;
    if (this.parts.has('wool_pants')) { const V = this.V0, A = this._isArm ??= (() => { const a = new Set(Object.entries(this.boneIndex).filter(([n]) => /arm|wrist|finger|metacarpal/.test(n)).map(x => x[1])); return i => { let w = 0; for (let k = 0; k < 4; k++) if (a.has(this.bi[i * 4 + k])) w += this.bw[i * 4 + k]; return w > .2; }; })(); for (let i = 0; i < 13380; i++) { const y = V[i * 3 + 1]; if (y > -.70 && y < .152 && !A(i)) hid[i] = 1; } }
    this._sleeved(hid); if (this.extraHide) for (let i = 0; i < this.extraHide.length; i++) if (this.extraHide[i]) hid[i] = 1;
    { const w = this.parts.get('wool_pants'), over = ['polo', 'sweater', 'tee_f'].map(k => this.parts.get(k)).find(Boolean); if (w) { const T = w.topo; let top = 9; if (over) { let lo = 9; for (let i = 0; i < over.topo.nP; i++) lo = Math.min(lo, over.rest[i * 3 + 1]); top = lo + .060; } const o = []; for (let t = 0; t < T.tris.length; t += 3) { let y = 9; for (let c = 0; c < 3; c++) y = Math.min(y, w.rest[T.rp[T.tris[t + c]] * 3 + 1]); if (y < top) o.push(T.tris[t], T.tris[t + 1], T.tris[t + 2]); } w.geo.setIndex(new THREE.BufferAttribute(Uint32Array.from(o), 1)); } } // the waistband is not drawn below a shirt that hangs over it
    if (this.parts.has('skirt')) for (const k of ['tee_f', 'camisole']) { const p = this.parts.get(k); if (!p) continue; let top = -9; for (const v of this.parts.get('skirt').topo.used) top = Math.max(top, this.V0[v * 3 + 1]); const T = p.topo, o = []; for (let t = 0; t < T.tris.length; t += 3) { let y = -9; for (let c = 0; c < 3; c++) y = Math.max(y, p.rest[T.rp[T.tris[t + c]] * 3 + 1]); if (y > top - .02) o.push(T.tris[t], T.tris[t + 1], T.tris[t + 2]); } p.geo.setIndex(new THREE.BufferAttribute(Uint32Array.from(o), 1)); } // tucked in
    const shortLegs = this.parts.has('skirt') || this.parts.has('female_casualsuit02') || this.parts.has('female_elegantsuit01') || ![...this.parts.values()].some(p => p.slot === 'cloth'); // socks stay inside trousers
    for (const p of this.parts.values()) if (p.slot === 'shoes') { const T = p.topo, o = []; for (let t = 0; t < T.tris.length; t += 3) { let y = 9; for (let k = 0; k < 3; k++) y = Math.min(y, p.rest[T.rp[T.tris[t + k]] * 3 + 1]); if (shortLegs || y < -.708) o.push(T.tris[t], T.tris[t + 1], T.tris[t + 2]); } p.geo.setIndex(new THREE.BufferAttribute(Uint32Array.from(o), 1)); }
    const q = this.core.quads, T = this.body.topo, src = T.tris, out = []; const cov = new Uint8Array(q.length / 4); for (let f = 0; f < cov.length; f++) { cov[f] = 1; for (let c = 0; c < 4; c++) if (!hid[q[f * 4 + c]] && !deep[q[f * 4 + c]]) cov[f] = 0; }
    for (let t = 0; t < T.faceOf.length; t++) if (!cov[T.faceOf[t]]) out.push(src[t * 3], src[t * 3 + 1], src[t * 3 + 2]); this.body.geo.setIndex(new THREE.BufferAttribute(Uint32Array.from(out), 1)); }

  // ---------------------------------------------------------------- shape
  /** body vertices for a parameter set, solved for the requested height */
  _shape(s, V) {
    const { V0, tI, tOff, core } = this, K = 1e-4; const apply = (n, w) => { const t = this.tIndex.get(n); if (t === undefined || !w) return; for (let k = tOff[t], e = tOff[t + 1], a = w * K; k < e; k++) { const o = tI[k] * 3; V[o] += core.tDx[k] * a; V[o + 1] += core.tDy[k] * a; V[o + 2] += core.tDz[k] * a; } };
    const H = () => { let lo = 9, hi = -9; for (let i = 0; i < 13380; i++) { const y = V[i * 3 + 1]; if (y < lo) lo = y; if (y > hi) hi = y; } return hi - lo; };
    const W0 = targetWeights(s, 0); V.set(V0); for (const [n, w] of W0) apply(n, w); const h0 = H(), want = s.heightCm / 100;
    // height targets change the whole build, so solve for the requested height, then finish with a tiny uniform scale
    const up = want > h0; let k = 0; { const T = targetWeights(s, up ? 1 : -1), save = V.slice(); for (const [n, w] of T) if (n.startsWith('height/')) apply(n, w); const h1 = H(); k = clamp((want - h0) / (h1 - h0), 0, 1); for (let i = 0; i < V.length; i++) V[i] = save[i] + (V[i] - save[i]) * k; }
    const sc = clamp(want / H(), .9, 1.1); for (let i = 0; i < V.length; i++) V[i] *= sc; return { scale: sc, height: H() };
  }
  /** colour map of the sex-specific shape: both people are scaled to the same height, then every vertex gets the
   *  difference along the skin normal. Negative = fuller on the woman, positive = fuller on the man. */
  sexField(woman, man) {
    const F = new Float32Array(this.V0.length), M = new Float32Array(this.V0.length); this._shape({ ...woman, asym: 0, heightCm: 172 }, F); this._shape({ ...man, asym: 0, heightCm: 172 }, M); this._modest(F);
    const lvl = V => { let lo = 9; for (let i = 0; i < 13380; i++) lo = Math.min(lo, V[i * 3 + 1]); return lo; }, lf = lvl(F), lm = lvl(M), q = this.core.quads, N = new Float32Array(F.length), A = V3(), B = V3(), C = V3(); for (let f = 0; f < q.length; f += 4) { const g = (a, b, o) => o.set(F[a * 3] - F[b * 3] + M[a * 3] - M[b * 3], F[a * 3 + 1] - F[b * 3 + 1] + M[a * 3 + 1] - M[b * 3 + 1], F[a * 3 + 2] - F[b * 3 + 2] + M[a * 3 + 2] - M[b * 3 + 2]); C.crossVectors(g(q[f + 2], q[f], A), g(q[f + 3], q[f + 1], B)); for (let c = 0; c < 4; c++) { N[q[f + c] * 3] += C.x; N[q[f + c] * 3 + 1] += C.y; N[q[f + c] * 3 + 2] += C.z; } }
    // compare thickness around each bone, so a different posture does not count as a different shape
    const nb = this.core.meta.bones.length, mean = new Float32Array(nb * 4), D = new Float32Array(F.length); for (let i = 0; i < 13380; i++) { D[i * 3] = M[i * 3] - F[i * 3]; D[i * 3 + 1] = M[i * 3 + 1] - lm - F[i * 3 + 1] + lf; D[i * 3 + 2] = M[i * 3 + 2] - F[i * 3 + 2]; for (let k = 0; k < 4; k++) { const b = this.bi[i * 4 + k], w = this.bw[i * 4 + k]; if (b < nb) { for (let c = 0; c < 3; c++) mean[b * 4 + c] += D[i * 3 + c] * w; mean[b * 4 + 3] += w; } } } for (let b = 0; b < nb; b++) for (let c = 0; c < 3; c++) mean[b * 4 + c] /= mean[b * 4 + 3] || 1;
    const mid = this._midBones ??= this.bones.map(b => /^(root|spine|pelvis|clavicle|shoulder|breast|neck|head|jaw)/.test(b.name)); for (let i = 0; i < 13380; i++) { let t = 0; const a = [0, 0, 0]; for (let k = 0; k < 4; k++) { const b = this.bi[i * 4 + k], w = this.bw[i * 4 + k]; if (b >= nb) continue; t += w; for (let c = 0; c < 3; c++) if (c || !mid[b]) a[c] += mean[b * 4 + c] * w; } if (t) for (let c = 0; c < 3; c++) D[i * 3 + c] -= a[c] / t; }
    const hd = this.V0, d = new Float32Array(this.NV); for (let i = 0; i < 13380; i++) { const o = i * 3, l = Math.hypot(N[o], N[o + 1], N[o + 2]) || 1, v = (D[o] * N[o] + D[o + 1] * N[o + 1] * .35 + D[o + 2] * N[o + 2]) / l, y = hd[o + 1], ax = Math.abs(hd[o]); const chest = y > .30 && y < .52 && ax < .20 && hd[o + 2] > .04; const ref = chest ? .012 : y > .60 ? .0062 : ax > .42 ? .0040 : y < -.70 ? .006 : ax > .22 || y < -.12 ? .0055 : .0085; d[i] = chest ? clamp(v / ref, -.95, 1.2) : v / ref * (v < 0 && y < .15 ? 1.4 : 1); } // hips and thighs: smaller differences, stronger contrast
    for (let it = 0; it < 22; it++) { const a = new Float32Array(this.NV), n = new Uint8Array(this.NV); for (let f = 0; f < q.length; f += 4) { const m = (d[q[f]] + d[q[f + 1]] + d[q[f + 2]] + d[q[f + 3]]) / 4; for (let c = 0; c < 4; c++) { a[q[f + c]] += m; n[q[f + c]]++; } } for (let i = 0; i < 13380; i++) if (n[i] && (it < 5 || hd[i * 3 + 1] < .60 && Math.abs(hd[i * 3]) < .40)) d[i] = a[i] / n[i]; }
    for (const t of [8451, 1779]) for (let i = 0; i < 13380; i++) { const r = Math.hypot(hd[i * 3] - hd[t * 3], (hd[i * 3 + 1] - hd[t * 3 + 1] - .012) * .9, (hd[i * 3 + 2] - hd[t * 3 + 2]) * .6); if (r < .11 && woman.bust > .2) { const g = ss(.105, .035, r); d[i] += (-.85 - d[i]) * g; } } // the whole breast counts, not just its front point
    for (let i = 0; i < d.length; i++) d[i] = clamp(d[i], -1.6, 1.6); const T = this.body.topo, g = this.body.geo.attributes.aSex; T.gather(T.spread(d, 1), 1, g.array); g.needsUpdate = true; return d;
  }
  morph(s) {
    const { V } = this, r = this._shape(s, V); this.state = s; this.scale = r.scale; this.heightM = r.height;
    if (s.gender < .6) this._modest();
    for (const p of this.parts.values()) if (p.bind) { this._bindEval(p.bind, V, p.base); applyRigidOffset(p, p.base); }
    // soles (or bare feet) sit exactly on y = 0
    let lo = 9; for (let i = 0; i < 13380; i++) lo = Math.min(lo, V[i * 3 + 1]); for (const p of this.parts.values()) if (p.slot === 'shoes') for (let i = 1; i < p.base.length; i += 3) lo = Math.min(lo, p.base[i]);
    for (let i = 1; i < V.length; i += 3) V[i] -= lo; for (const p of this.parts.values()) if (p.bind) for (let i = 1; i < p.base.length; i += 3) p.base[i] -= lo; this.sole = lo;
    const B = this.core.meta.bones; for (let i = 0; i < B.length; i++) { this._joint(B[i][2], V, this.heads[i]); this._joint(B[i][3], V, this.tails[i]); }
    for (const n in this.soft) { const i = this.soft[n], r = this.softRest[n]; const near = this._near(r); this.heads[i].set(V[near * 3], V[near * 3 + 1], V[near * 3 + 2]).lerp(this.heads[this.parent[i]], .35); this.tails[i].copy(this.heads[i]); }
    for (let i = 0; i < this.bones.length; i++) { const p = this.parent[i]; this.bones[i].position.copy(this.heads[i]); if (p >= 0) this.bones[i].position.sub(this.heads[p]); this.bones[i].quaternion.identity(); this.skeleton.boneInverses[i].makeTranslation(-this.heads[i].x, -this.heads[i].y, -this.heads[i].z); }
    this._under(); this._refresh(this.body); this._drape(); for (const p of this.parts.values()) if (!p.strands && p !== this.body) this._refresh(p); this.version++; this.state = s;
  }
  /** clothing-smooth chest surface under the always-on top */
  _modest(V = this.V) { const { V0 } = this, q = this.core.quads; if (!this._mod) { const L = [], adj = new Map(); for (const t of [8451, 1779]) for (let i = 0; i < 13380; i++) { const d = Math.hypot(V0[i * 3] - V0[t * 3], V0[i * 3 + 1] - V0[t * 3 + 1], V0[i * 3 + 2] - V0[t * 3 + 2]); if (d < .034) { L.push([i, clamp(1.7 - d / .020)]); adj.set(i, new Set()); } }
      for (let f = 0; f < q.length; f += 4) for (let c = 0; c < 4; c++) { const a = q[f + c], b = q[f + (c + 1) % 4]; if (a !== b) { adj.get(a)?.add(b); adj.get(b)?.add(a); } } this._mod = L.map(([i, w]) => [i, w, [...adj.get(i)]]); }
    for (let it = 0; it < 160; it++) for (const [i, w, a] of this._mod) for (let c = 0; c < 3; c++) { let m = 0; for (const j of a) m += V[j * 3 + c]; V[i * 3 + c] += (m / a.length - V[i * 3 + c]) * w * .95; } }
  /** litres of the real body mesh, used for a physically consistent mass */
  volume() { const q = this.core.quads, V = this.V; let v = 0; const t = (a, b, c) => { a *= 3; b *= 3; c *= 3; v += V[a] * (V[b + 1] * V[c + 2] - V[b + 2] * V[c + 1]) - V[a + 1] * (V[b] * V[c + 2] - V[b + 2] * V[c]) + V[a + 2] * (V[b] * V[c + 1] - V[b + 1] * V[c]); }; for (let f = 0; f < q.length; f += 4) { t(q[f], q[f + 1], q[f + 2]); if (q[f + 3] !== q[f + 2]) t(q[f], q[f + 2], q[f + 3]); } return Math.abs(v) / 6 * 1000; }
  _near(r) { this._nc ??= new Map(); const k = r.x + ',' + r.y; if (this._nc.has(k)) return this._nc.get(k); let b = 0, bd = 9; for (let i = 0; i < 13380; i++) { const d = (this.V0[i * 3] - r.x) ** 2 + (this.V0[i * 3 + 1] - r.y) ** 2 + (this.V0[i * 3 + 2] - r.z) ** 2; if (d < bd) { bd = d; b = i; } } this._nc.set(k, b); return b; }
  _refresh(p) { const { topo, geo } = p; topo.evaluate(p.bind ? p.base : this.V, p.pos); topo.normals(p.pos, p.nor); if (p.name === 'body') this._sculpt(p);
    if (p.name === 'body' && this.hidden) { const hid = this.hidden, u = topo.used, cov = this._covered(); for (let i = 0; i < topo.nP; i++) { const c = cov[i]; if (c > 0) for (let k = 0; k < 3; k++) p.pos[i * 3 + k] -= p.nor[i * 3 + k] * .004 * c; } void hid; void u; if ([...this.parts.keys()].some(k => /casualsuit|sportsuit|tshirt|tee_f|sweater|polo/.test(k))) for (let i = 0; i < topo.nP; i++) { const x = Math.abs(p.rest[i * 3]), y = p.rest[i * 3 + 1]; if (y < .47 || y > .62 || x > .17) continue; const d = .0045 * ss(.045, .07, x) * ss(.47, .50, y); for (let k = 0; k < 3; k++) p.pos[i * 3 + k] -= p.nor[i * 3 + k] * d; } }
    if (p.name === 'wool_pants') { const over = ['sweater', 'polo', 'halter', 'tee_f'].some(k => this.parts.has(k)); if (over) for (let i = 0; i < topo.nP; i++) { const d = .013 * ss(.0, .07, p.rest[i * 3 + 1]); for (let k = 0; k < 3; k++) p.pos[i * 3 + k] -= p.nor[i * 3 + k] * d; } }
    topo.gather(p.pos, 3, geo.attributes.position.array); topo.gather(p.nor, 3, geo.attributes.normal.array); geo.attributes.position.needsUpdate = geo.attributes.normal.needsUpdate = true; }
  /** every skin vertex a garment is tailored to counts as covered, so the relief can never poke through */
  _under() { const u = this.under = new Float32Array(this.NV); for (const p of this.parts.values()) if ((p.slot === 'cloth' || p.slot === 'shoes') && p.bind) { const { refs, w } = p.bind; for (let i = 0; i < refs.length; i++) if (refs[i] < 13380 && w[i] > .02) u[refs[i]] = 1; } const q = this.core.quads; for (const grow of [1, 1, 0, 0]) { const o = u.slice(); for (let f = 0; f < q.length; f += 4) { let any = 0, all = 1; for (let c = 0; c < 4; c++) { if (o[q[f + c]]) any = 1; else all = 0; } if (grow ? any : !all) for (let c = 0; c < 4; c++) if (q[f + c] < 13380) u[q[f + c]] = grow; } } } // close pinholes, e.g. in the armpit
  /** fitted clothes ride over the muscles: bulges push the fabric out, it spans the grooves between them */
  _drape() { const { nor, topo } = this.body, H = this._lift, L = this._liftV ??= new Float32Array(this.NV * 3); if (!H) return; L.fill(0); topo.used.forEach((v, i) => { const h = H[i] > 0 ? H[i] * .92 : H[i] * .12; for (let c = 0; c < 3; c++) L[v * 3 + c] = nor[i * 3 + c] * h; });
    for (const p of this.parts.values()) if ((p.slot === 'cloth' || p.slot === 'brows' || p.slot === 'lashes') && p.bind) { const { refs, w } = p.bind; for (let i = 0; i < refs.length; i += 3) for (let c = 0; c < 3; c++) p.base[i + c] += L[refs[i] * 3 + c] * w[i] + L[refs[i + 1] * 3 + c] * w[i + 1] + L[refs[i + 2] * 3 + c] * w[i + 2]; } }
  _covered() { const h = new Float32Array(this.NV); for (let i = 0; i < this.NV; i++) h[i] = Math.max(this.hidden[i], this.under?.[i] || 0); return this.body.topo.spread(h, 1); }

  // ---------------------------------------------------------------- appearance
  async paint(s) {
    // never mix very dark with very light photo layers: pick the best matching side, tone is corrected afterwards
    const { key, mix } = this._layers(s), tone = skinRGB(s).map(lin);
    if (this.flat) { const f = await flatSkin(mix[0][0]); this._tone = f.tone; this.mats.skin.map = f.tex; }
    else if (key !== this._skinKey) { const B = await Promise.all(mix.map(m => loadBitmap(m[0]))); const x = this.skinCanvas.getContext('2d'); let acc = 0; x.globalCompositeOperation = 'source-over'; mix.forEach((m, i) => { acc += m[1]; x.globalAlpha = i ? m[1] / acc : 1; x.save(); x.translate(0, 2048); x.scale(1, -1); x.drawImage(B[i], 0, 0, 2048, 2048); x.restore(); }); x.globalAlpha = 1; this._skinKey = key; this.skinTex.needsUpdate = true;
      const S = this._probe ??= new OffscreenCanvas(64, 64), px = S.getContext('2d', { willReadFrequently: true }); px.drawImage(this.skinCanvas, 2048 * .24, 2048 * .42, 2048 * .16, 2048 * .1, 0, 0, 64, 64); const d = px.getImageData(0, 0, 64, 64).data; const t = [0, 0, 0]; for (let i = 0; i < d.length; i += 4) for (let c = 0; c < 3; c++) t[c] += lin(d[i + c]) / 4096; this._tone = t; }
    const U = this.mats.skinU, g = tone.map((v, c) => clamp(v / this._tone[c], .05, 9)); U.uGain.value.set(...g); U.uTone.value.setRGB(...tone);
    const hc = new THREE.Color(s.hairColor), gr = new THREE.Color('#a9a6a1'), bc = hc.clone().lerp(gr, clamp(s.gray * .85)), F = 1 - s.gender;
    U.uHair.value.copy(bc); U.uBeard.value.copy(bc); U.uSSS.value = s.sss * (1.08 - .5 * s.melanin); U.uMel.value = s.melanin; U.uP1.value.set(s.freckles, s.spots, s.redness * (1 - s.melanin * .55), s.pores * 1.5); U.uP2.value.set(s.oil, s.veins * (.35 + .65 * s.gender) * clamp(1.5 - s.weight * 1.4), s.gender > .5 ? s.bodyHair : 0, s.makeup); this.old = ss(45, 80, s.age);
    U.uP3.value.set(s.hair === 'None' ? .16 : s.hair === 'buzz' ? .9 : 1.7, s.gender <= .5 ? 0 : { None: .10, Stubble: .75, 'Short beard': 1.05, 'Full beard': 1.1 }[s.beard] ?? .3, U.uP3.value.z, this.old); U.uLip.value.set(s.lipColor); U.uSeed.value = s.seed % 97; U.uFemale.value = F;
    const torso = s.outfit !== 'basewear' && !/^(wool_pants|skirt)$/.test(s.outfit); U.uBase.value.set(s.gender < .6 ? 1 : 0, torso ? 0 : 1, /wool_pants/.test(s.outfit) ? 0 : 1); U.uBaseCol2.value.set(s.outfit === 'basewear' ? '#23262d' : s.bottomColor).multiplyScalar(/skirt|basewear/.test(s.outfit) ? 1 : .6); U.uBaseCol.value.set(torso ? s.topColor : '#23262d'); if (torso) U.uBaseCol.value.multiplyScalar(.75);
    this.mats.hairU.uHair.value.copy(hc); this.mats.hairU.uGray.value = s.gray; this.mats.eye.map = await loadTexture(s.eye); this.mats.eyeU.uIris.value.set(...(s.eye === 'eye_brown' ? [.50, 1.75, 1.55] : s.eye === 'eye_brownlight' ? [.62, .95, .85] : [.40, .43, .44])); this.mats.eye.needsUpdate = true;
    for (const p of this.parts.values()) { const m = p.mesh.material; if (p.slot === 'brows') m.color.copy(bc).multiplyScalar(1.3).lerp(new THREE.Color('#1a120e'), .25); if (p.slot === 'lashes') { m.color.set('#120c0a'); m.opacity = s.gender > .5 ? .62 : .72 + .28 * s.makeup; }
      if (p.slot === 'cloth' || p.slot === 'shoes') { const u = m.userData.U; u.uTop.value.set(p.slot === 'shoes' ? s.shoeColor : s.topColor); u.uBot.value.set(p.slot === 'shoes' ? s.shoeColor : s.bottomColor); const keep = /elegant|worksuit/.test(p.name); u.uTint.value.set(p.slot === 'shoes' ? (s.shoeColor === '#ffffff' ? 0 : .8) : keep ? 0 : 1, p.slot === 'shoes' ? (s.shoeColor === '#ffffff' ? 0 : .8) : /casualsuit|elegant|worksuit/.test(p.name) ? 0 : 1, p.mean?.[0] || .5, p.mean?.[1] || .5); if (p.name === 'skirt') { m.color.set('#808080'); u.uTint.value.set(1, 1, .21, .21); } m.envMapIntensity = .8; const fb = fabricOf(p, s), F = u.uFab.value; F.set(fb[0], fb[1]); const pt = PRINT.has(p.name) ? .86 : 0; u.uPlain.value.set(pt, 0); const tr = p.name === 'wool_pants', f = s.fabric || 'denim'; if (tr) u.uPlain.value.y = f === 'denim' ? .1 : .55; u.uBelt.value.set(tr && s.belt ? 1 : 0, tr && f === 'cargo' ? 1 : 0, 1.17, 1); u.uBelC.value.set(s.beltColor || '#3a2416'); } }
    const hk = JSON.stringify([shapeKey(s), this.sole.toFixed(4), this.flat, s.seed, s.gender > .5, s.beard, s.hair, s.hairColor, s.gray, s.age, s.brow]); if (hk === this._hairKey && this.parts.has('strands')) return; this._strands(s); await slice(30); await this._hair(s); this._hairKey = hk; // hair only grows again when the head or the style changed
  }
  /** hair cards grown on this skull; see Groom.js */
  async _hair(s) {
    this.remove('hair'); const o = await growHair(this, s, this.flat ? .5 : 1); if (!o) return; const g = new THREE.BufferGeometry(), f = (n, a, k) => g.setAttribute(n, new THREE.BufferAttribute(a, k)); f('position', o.pos, 3); f('normal', o.nor, 3); f('uv', o.uv, 2); f('aTan', o.tan, 3); f('aHair', o.hair, 3); f('skinIndex', o.skI, 4); f('skinWeight', o.skW, 4); f('aRest', o.rest, 3); f('aMus', new Float32Array(o.nP * 4), 4); g.setIndex(new THREE.BufferAttribute(o.tris, 1));
    const mesh = new THREE.SkinnedMesh(g, this.mats.hair); mesh.boundingSphere = BALL; mesh.bind(this.skeleton, new THREE.Matrix4()); mesh.frustumCulled = false; mesh.castShadow = mesh.receiveShadow = true; this.group.add(mesh); const tg = new THREE.BufferGeometry(); for (const k in g.attributes) tg.setAttribute(k, g.attributes[k]); tg.setIndex(new THREE.BufferAttribute(o.thin, 1)); const softMesh = new THREE.SkinnedMesh(tg, this.mats.hairThin); softMesh.boundingSphere = BALL; softMesh.bind(this.skeleton, new THREE.Matrix4()); softMesh.frustumCulled = false; softMesh.receiveShadow = true; /* single hairs are far too thin for the shadow map: they would smear dark bands over the face */ softMesh.renderOrder = 5; this.group.add(softMesh); this.parts.set('hair', { ...o, softMesh, name: s.hair, slot: 'hair', strands: true, mesh, geo: g, topo: { nP: o.nP, evaluate() {}, normals() {}, gather(src, k, out) { out.set(src); } } });
  }
  /** single brow hairs planted where the brow picture is dense: up near the nose, sweeping outwards along the arch */
  _brows(s, out, R, few) {
    const p = [...this.parts.values()].find(q => q.slot === 'brows'); if (!p) return; const T = p.topo.tris, rp = p.topo.rp, uv = p.topo.uv, img = p.alpha, col = new THREE.Color(), base = this.mats.hairU.uHair.value.clone().lerp(new THREE.Color('#1a110c'), .22), gray = new THREE.Color('#a9a6a1'), cum = [], a = V3(), b = V3(), P = V3(), N = V3(), D = V3(), S = V3(), at = (v, A) => a.fromArray(A, rp[v] * 3).clone(); let sum = 0;
    for (let t = 0; t < T.length; t += 3) { const A = at(T[t], p.pos), B = at(T[t + 1], p.pos), C = at(T[t + 2], p.pos); sum += b.crossVectors(B.sub(A), C.sub(A)).length(); cum.push(sum); }
    for (let n = 0, z = 0; n < 1500 * few && z < 20000; z++) { const r = R() * sum, t = cum.findIndex(c => c >= r) * 3; let u = R(), v = R(); if (u + v > 1) { u = 1 - u; v = 1 - v; } const w = 1 - u - v, I = [T[t], T[t + 1], T[t + 2]], mix = (A, k, c, q) => A[(q ? rp[I[0]] : I[0]) * k + c] * w + A[(q ? rp[I[1]] : I[1]) * k + c] * u + A[(q ? rp[I[2]] : I[2]) * k + c] * v; if (img(mix(uv, 2, 0), mix(uv, 2, 1)) < .18 + R() * .55) continue; n++;
      P.set(mix(p.pos, 3, 0, 1), mix(p.pos, 3, 1, 1), mix(p.pos, 3, 2, 1)); N.set(mix(p.nor, 3, 0, 1), mix(p.nor, 3, 1, 1), mix(p.nor, 3, 2, 1)).normalize(); if (N.z < 0) N.negate(); const rx = mix(p.rest, 3, 0, 1) * 10, ry = mix(p.rest, 3, 1, 1) * 10, x = Math.abs(rx), sd = Math.sign(rx), o = clamp((x - .10) / .42); D.set(sd * (.42 + 1.1 * o) + (R() - .5) * .28, .95 - 1.5 * o + (R() - .5) * .34, 0); D.addScaledVector(N, -D.dot(N)).normalize(); S.crossVectors(D, N); P.addScaledVector(N, .0003); const len = (.0034 + .0036 * R()) * (.62 + .50 * Math.sin(Math.PI * Math.min(1, .16 + o * .9))), wd = .000082 * (.6 + .7 * R()), i0 = out.p.length / 3; col.copy(R() < s.gray * .6 ? gray : base).multiplyScalar(.75 + R() * .85);
      for (let q = 0; q <= 2; q++) { const f = q / 2, h = len * (.20 * f - .10 * f * f), al = len * f, ww = wd * (1 - .8 * f); for (const e of [-1, 1]) { out.p.push(P.x + N.x * h + D.x * al + S.x * ww * e, P.y + N.y * h + D.y * al - len * .25 * o * f * f + S.y * ww * e, P.z + N.z * h + D.z * al + S.z * ww * e); out.n.push(N.x, N.y, N.z); out.c.push(col.r, col.g, col.b); const k4 = rp[I[0]] * 4; for (let k = 0; k < 4; k++) { out.si.push(p.skI[k4 + k]); out.sw.push(p.skW[k4 + k]); } out.r.push(rx, ry, 0); } if (q < 2) { const i = i0 + q * 2; out.i.push(i, i + 1, i + 2, i + 1, i + 3, i + 2); } } }
  }
  /** ribbon strands for beards, buzz cuts and moustaches, planted on the skin mesh and skinned with it */
  _strands(s) {
    this.remove('strands'); const kinds = [['brow', 'brow']], few = this.flat ? .3 : 1, soft = (u, v, ch) => { let t = 0; for (let i = 0; i < 8; i++) t += this.mask(u + Math.cos(i * .785) * .011, v + Math.sin(i * .785) * .011, ch); return t / 8; }; const M = s.gender > .5; if (M && s.beard !== 'None') kinds.push(['beard', s.beard]); if (s.hair === 'buzz') kinds.push(['scalp', 'buzz']);
    const { topo, pos, nor, rest, skI, skW } = this.body, R = rng(s.seed + 5), T = topo.tris, rp = topo.rp, uv = topo.uv; const out = { p: [], n: [], c: [], si: [], sw: [], r: [], i: [] }; const base = new THREE.Color(s.hairColor), gray = new THREE.Color('#a9a6a1'), col = new THREE.Color(), tmp = V3();
    for (const [region, style] of kinds) { if (region === 'brow') { this._brows(s, out, R, few); continue; } const ch = region === 'beard' ? 2 : 0, L = { Stubble: .0022, Moustache: .0085, Goatee: .0075, 'Short beard': .0058, 'Full beard': .019, buzz: .0036, brow: .0068 }[style], total = { brow: 1500, Stubble: 9000, Moustache: 4200, Goatee: 6500, 'Short beard': 22000, 'Full beard': 24000, buzz: 26000 }[style], wid = { Stubble: .00008, buzz: .00014, brow: .00011 }[style] || .00012;
      const cand = [], cum = []; let sum = 0; for (let t = 0; t < T.length; t += 3) { const a = T[t]; const m = this.mask(uv[a * 2], uv[a * 2 + 1], ch); if (m < .12) continue; const A = rp[a] * 3, B = rp[T[t + 1]] * 3, C = rp[T[t + 2]] * 3; const y = rest[A + 1] * 10, x = Math.abs(rest[A] * 10); let k = 1; if (style === 'Moustache') k = y > 6.62 && y < 6.9 && x < .42 ? 1 : 0; if (style === 'Goatee') k = x < .36 ? 1 : 0; if (!k) continue;
        const ax = pos[B] - pos[A], ay = pos[B + 1] - pos[A + 1], az = pos[B + 2] - pos[A + 2], bx = pos[C] - pos[A], by = pos[C + 1] - pos[A + 1], bz = pos[C + 2] - pos[A + 2]; sum += Math.hypot(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx); cand.push(t); cum.push(sum); }
      const segs = L > .008 ? 3 : 1; for (let n = 0; n < total * few && sum; n++) { const r = R() * sum; let lo = 0, hi = cum.length - 1; while (lo < hi) { const mid = lo + hi >> 1; if (cum[mid] < r) lo = mid + 1; else hi = mid; } const t = cand[lo]; let u = R(), v = R(); if (u + v > 1) { u = 1 - u; v = 1 - v; } const w = 1 - u - v, ids = [T[t], T[t + 1], T[t + 2]], U = uv[ids[0] * 2] * w + uv[ids[1] * 2] * u + uv[ids[2] * 2] * v, Vv = uv[ids[0] * 2 + 1] * w + uv[ids[1] * 2 + 1] * u + uv[ids[2] * 2 + 1] * v, m = region === 'beard' ? soft(U, Vv, ch) * this.mask(U, Vv, ch) : this.mask(U, Vv, ch); if (m < R() * .85 + .08) continue;
        const a = rp[ids[0]] * 3, b = rp[ids[1]] * 3, c = rp[ids[2]] * 3, mixv = (S, k) => S[a + k] * w + S[b + k] * u + S[c + k] * v; const P = [mixv(pos, 0), mixv(pos, 1), mixv(pos, 2)], N = tmp.set(mixv(nor, 0), mixv(nor, 1), mixv(nor, 2)).normalize(), rx = mixv(rest, 0) * 10, ry = mixv(rest, 1) * 10; const cheek = clamp((6.62 - ry) / .4, .25, 1), len = L * (.6 + R() * .7) * (region === 'beard' ? .35 + .65 * m : 1) * (style === 'Full beard' ? .35 + .85 * cheek : 1) * (region === 'beard' && ry > 6.66 ? .72 : 1);
        // growth direction: down on the face, swirling back over the scalp
        const D = region === 'beard' ? V3(Math.sign(rx) * (ry > 6.7 && Math.abs(rx) < .24 ? .5 : .10) + (R() - .5) * .5, -1.1, .25 + (R() - .5) * .3) : V3((R() - .5) * .8, -.25, -.7 + (R() - .5) * .6); D.addScaledVector(N, -D.dot(N)).normalize(); const S = V3().crossVectors(D, N); const o = out.p.length / 3; col.copy(R() < s.gray * .95 ? gray : base).multiplyScalar(.55 + R() * .8); const lift = region === 'beard' ? .55 : .5;
        for (let q = 0; q <= segs; q++) { const f = q / segs, h = len * (f * lift + (segs > 1 ? -.18 * f * f : 0)), al = len * (f * .75 + .25 * f * f), ww = wid * (1 - f * .75); for (const e of [-1, 1]) { out.p.push(P[0] + N.x * h + D.x * al + S.x * ww * e, P[1] + N.y * h + D.y * al + S.y * ww * e, P[2] + N.z * h + D.z * al + S.z * ww * e); out.n.push(N.x * .8 + S.x * e * .3, N.y * .8 + S.y * e * .3, N.z * .8 + S.z * e * .3); const sh = .6 + .4 * f; out.c.push(col.r * sh, col.g * sh, col.b * sh); const v0 = rp[ids[0]] * 4; for (let k = 0; k < 4; k++) { out.si.push(skI[v0 + k]); out.sw.push(skW[v0 + k]); } out.r.push(rx, ry, 0); } if (q < segs) { const i = o + q * 2; out.i.push(i, i + 1, i + 2, i + 1, i + 3, i + 2); } } } }
    const g = new THREE.BufferGeometry(), f = (n, a, k) => g.setAttribute(n, new THREE.Float32BufferAttribute(a, k)); f('position', out.p, 3); f('normal', out.n, 3); f('color', out.c, 3); f('skinWeight', out.sw, 4); f('aRest', out.r, 3); g.setAttribute('aMus', new THREE.BufferAttribute(new Float32Array(out.p.length / 3 * 4), 4)); g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(out.si, 4)); g.setIndex(out.i);
    const mesh = new THREE.SkinnedMesh(g, this.mats.strand); mesh.boundingSphere = BALL; mesh.bind(this.skeleton, new THREE.Matrix4()); mesh.frustumCulled = false; mesh.receiveShadow = true; mesh.castShadow = false; this.group.add(mesh); this.parts.set('strands', { name: 'strands', mesh, geo: g, topo: { evaluate() {}, normals() {}, gather() {} }, strands: true });
  }
}
