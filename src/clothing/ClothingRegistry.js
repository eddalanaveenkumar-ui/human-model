// Catalogue and factory of garments, plus the wardrobe that dresses one character.
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { V3, ss } from '../core/math.js';
import { BodyAtlas } from './BodyAtlas.js';
import { GarmentGeometryBuilder } from './GarmentGeometryBuilder.js';
import { CharacterColliderBinder } from './CharacterColliderBinder.js';
import { WindField } from './noise.js';
import { Garment } from './Garment.js';
import { shapeKey } from '../human/HumanModel.js';
import { slice } from '../core/ShaderBank.js';

/** slot -> layer: higher layers are tailored over the ones below */
export const SLOTS = { bottom: 1, top: 2, full: 2, mid: 3, outer: 4, gear: 5, feet: 2, head: 6, accessory: 7 };
export class ClothingRegistry {
  constructor() { this.defs = new Map(); }
  /** @param def {id, name, slot, looks: {main: {fabric, color, ...}, ...}, build(builder, person), colorways?, replaces?: 'top' | 'bottom' | 'both', physics?, number?, batch?} */
  register(def) { for (const k of ['id', 'name', 'slot', 'looks', 'build']) if (!def[k]) throw new Error(`Garment ${def.id || '?'}: "${k}" is missing`); if (!(def.slot in SLOTS)) throw new Error(`Garment ${def.id}: unknown slot ${def.slot}`); if (!def.looks.main) throw new Error(`Garment ${def.id}: looks.main is missing`); if (this.defs.has(def.id)) throw new Error(`Garment ${def.id} is registered twice`); this.defs.set(def.id, def); return this; }
  get(id) { const d = this.defs.get(id); if (!d) throw new Error('No garment called ' + id); return d; }
  list(slot) { return [...this.defs.values()].filter(d => !slot || d.slot === slot); }
  /** tailors a garment to the body in ctx */
  create(id, ctx, opt = {}) { const def = this.get(id), t = performance.now(), B = new GarmentGeometryBuilder(ctx.atlas, ctx.body, { seed: def.seed || 1, under: ctx.under?.(SLOTS[def.slot]) }), out = def.build(B, ctx.person) || {}, g = new Garment(def, B.finish(out), ctx, opt); g.buildMs = performance.now() - t; return g; }
}

export class Wardrobe {
  /** @param h HumanController, @param scene parent of the simulated meshes */
  constructor(h, scene, registry, factory) { Object.assign(this, { h, scene, registry, factory }); this.items = new Map(); this.wind = new WindField(7 + Math.random() * 50 | 0); this.lod = 0; this.air = V3(); this.gust = .5; this.ms = 0; this.visible = true; }
  get worn() { return [...this.items.values()].map(i => i.garment).filter(Boolean); }
  _swap(fn) { for (const i of this.items.values()) if (i.garment) { i.garment.dispose(); i.garment = null; } fn?.(); }
  key() { return [...this.items].map(([s, i]) => s + ':' + i.id + ':' + (i.fabric || '')).sort().join(); }
  get complete() { for (const i of this.items.values()) if (!i.garment) return false; return true; }
  fabrics() { return [...this.items.values()].flatMap(i => [i.fabric, ...Object.values(this.registry.get(i.id).looks).map(l => l.fabric)]).filter(Boolean); }
  /** remember a garment for this person; it is tailored by the next rebuild() */
  wear(id, colorway = 0, fabric = null) { const slot = this.registry.get(id).slot, old = this.items.get(slot); if (old?.garment && old.id === id && old.fabric === fabric) { old.colorway = colorway; old.garment.setColorway(colorway); return; } this.remove(slot); if (slot === 'full') { this.remove('top'); this.remove('bottom'); } else if (slot === 'top' || slot === 'bottom') this.remove('full'); this.items.set(slot, { id, colorway, fabric, garment: null }); }
  remove(slot) { const i = this.items.get(slot); i?.garment?.dispose(); this.items.delete(slot); }
  clear() { for (const s of [...this.items.keys()]) this.remove(s); this.h.model.extraHide = null; }
  /** the built-in outfit without the parts that a registry garment replaces */
  outfit(s) { let top = 0, bot = 0; for (const { id } of this.items.values()) { const r = this.registry.get(id).replaces; if (r === 'top' || r === 'both') top = 1; if (r === 'bottom' || r === 'both') bot = 1; } if (!top && !bot) return this.items.has('outer') || this.items.has('mid') ? { ...s, bag: false } : s; const P = s.outfit.split('+'), low = P.filter(p => /^(wool_pants|skirt)$/.test(p)), up = P.filter(p => !/^(wool_pants|skirt|basewear)$/.test(p)), suit = !low.length && up.length && !/^(tshirt|polo|sweater|camisole|halter|tee_f)$/.test(up[0]); const o = []; if (!top) o.push(suit ? s.gender < .5 ? 'camisole' : 'tshirt' : up[0] || 'basewear'); if (!bot && s.outfit !== 'basewear') o.push(low[0] || 'wool_pants'); return { ...s, outfit: [...new Set(o)].filter((x, i, a) => x !== 'basewear' || a.length === 1).join('+') || 'basewear', ...(top ? { necklace: false, bandana: false, bag: false } : {}) }; }
  /** tailor to the current body. Call after every change of shape, sex or outfit; a garment that would come out the same is kept */
  async rebuild(s) {
    const { h, registry, factory } = this, m = h.model, t = performance.now(), L = i => SLOTS[registry.get(i.id).slot]; if (!this.items.size) { m.extraHide = null; return; } const atlas = this.atlas = BodyAtlas.of(m), body = atlas.measure(m); this.binder = new CharacterColliderBinder(atlas, h.skin).fit(body); const layers = this._layers(m); for (const p of m.parts.values()) if (p.slot === 'shoes') this.binder.padFeet(p.pos); const hide = new Uint8Array(atlas.count); await slice();
    let sig = shapeKey(s) + m.sole.toFixed(4) + [...m.parts.values()].filter(p => p.slot === 'cloth' || p.slot === 'shoes').map(p => p.name).join(), fresh = false;
    for (const it of [...this.items.values()].sort((a, b) => L(a) - L(b))) {
      const def = registry.get(it.id), l = L(it); if (l >= 3) this.binder.padTo(layers); sig += '|' + it.id; let g = it.garment;
      if (!g || it.sig !== sig + it.fabric) { g?.dispose(); fresh = true; it.sig = sig + it.fabric; g = it.garment = registry.create(it.id, { atlas, body, factory, model: m, skin: h.skin, binder: this.binder, parent: this.scene, under: q => this._under(body, layers, q), person: { s, fem: 1 - s.gender, height: m.heightM } }, { lod: this.lod, colorway: it.colorway }); if (it.fabric) g.setFabric(it.fabric); g.object3D.visible = this.visible; }
      if (!/#open/.test(def.replaces || '#open')) g.data.covered.forEach((v, i) => { if (v) hide[i] = 1; }); layers.push({ L: l, pos: g.data.sim.pos, tri: g.data.sim.tri, pad: l === 1 ? .0065 : 0 }); /* room for belt loops, pockets and waistband */ await slice(); }
    for (const g of this.worn) g.setTucked(this.worn.some(o => SLOTS[o.def.slot] >= 3 && SLOTS[o.def.slot] <= 4 && SLOTS[o.def.slot] > SLOTS[g.def.slot] && g.def.slot !== 'bottom'), g.def.slot === 'bottom' && this.items.has('top'));
    const set = this.worn.map(g => g.id).join(); if (fresh || set !== this.bound) { this._bindLayers(); this.bound = set; await slice(); } m.extraHide = hide; m._hideCovered(); await factory.settled(); this.buildMs = performance.now() - t; }
  /** every garment gets the solid surface it lies on, and inner cloth that is well inside an outer garment is taken out of the picture */
  _bindLayers() {
    const W = this.worn.sort((a, b) => SLOTS[a.def.slot] - SLOTS[b.def.slot]), ray = new THREE.Ray(), info = W.map(g => g.solid ??= (() => { const S = g.data.sim, geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(S.pos.slice(), 3)); geo.setIndex(new THREE.BufferAttribute(S.tri.slice(), 1)); const cnt = new Map(); for (let t = 0; t < S.tri.length; t += 3) for (let k = 0; k < 3; k++) { const a = S.tri[t + k], b = S.tri[t + (k + 1) % 3], e = a < b ? a * 65536 + b : b * 65536 + a; cnt.set(e, (cnt.get(e) || 0) + 1); } const E = []; for (const [e, c] of cnt) if (c === 1) { const v = e % 65536; E.push([S.pos[v * 3], S.pos[v * 3 + 1], S.pos[v * 3 + 2]]); } const edge = new Float32Array(S.nS).fill(9); for (let i = 0; i < S.nS; i++) for (const p of E) { const d = Math.hypot(S.pos[i * 3] - p[0], S.pos[i * 3 + 1] - p[1], S.pos[i * 3 + 2] - p[2]); if (d < edge[i]) edge[i] = d; } return { g, S, b: new MeshBVH(geo, { indirect: true }), edge }; })());
    W.forEach((g, u) => { const S = info[u].S, below = info.slice(0, u).filter(q => SLOTS[q.g.def.slot] < SLOTS[g.def.slot]), live = below.map(q => ({ get x() { return q.g.solver?.x; }, get N() { return q.g.solver?.N; }, get solver() { return q.g.solver; } })), v = [], k = [], ref = [], w = [], gap = []; if (below.length) for (let i = 0; i < S.nS; i++) { if (S.kind[i]) continue; ray.origin.fromArray(S.pos, i * 3); ray.direction.fromArray(S.anchorN, i * 3).negate(); let best = null, L = 0; below.forEach((q, a) => { const h = q.b.raycastFirst(ray, THREE.DoubleSide, 0, .075); if (h && (!best || h.distance < best.distance)) { best = h; L = a; } }); if (!best) continue; const t = best.faceIndex * 3, I = below[L].S.tri, P = below[L].S.pos, at = q => new THREE.Vector3().fromArray(P, I[t + q] * 3), c = THREE.Triangle.getBarycoord(best.point, at(0), at(1), at(2), new THREE.Vector3()); if (!c) continue; v.push(i); k.push(L); ref.push(I[t], I[t + 1], I[t + 2]); w.push(c.x, c.y, c.z); gap.push(Math.min(.0055, Math.max(.0028, best.distance * .75))); }
      // hidden: some garment above covers this point, far enough from its openings
      const above = info.slice(u + 1).filter(q => SLOTS[q.g.def.slot] > SLOTS[g.def.slot] && SLOTS[q.g.def.slot] <= 4); let hidden = null, sink = null; if (above.length) { hidden = new Uint8Array(S.nS); sink = new Float32Array(S.nS); for (let i = 0; i < S.nS; i++) { ray.origin.fromArray(S.pos, i * 3); ray.direction.fromArray(S.anchorN, i * 3); for (const q of above) { const h = q.b.raycastFirst(ray, THREE.DoubleSide, 0, .11); if (!h) continue; sink[i] = Math.max(sink[i], SLOTS[q.g.def.slot] > 2 ? .024 : .016); const t = h.faceIndex * 3, I = q.S.tri, m = SLOTS[q.g.def.slot] > 2 ? .085 : .055; let ok = 1; for (let c = 0; c < 3; c++) if (q.S.kind[I[t + c]] || q.edge[I[t + c]] < m) ok = 0; if (ok) { hidden[i] = 1; break; } } } }
      if (sink) { const T = S.tri; for (let r = 0; r < 5; r++) { const p = sink.slice(); for (let t = 0; t < T.length; t += 3) { const m = Math.max(p[T[t]], p[T[t + 1]], p[T[t + 2]]) * .84; for (let c = 0; c < 3; c++) if (sink[T[t + c]] < m) sink[T[t + c]] = m; } } for (let i = 0; i < S.nS; i++) sink[i] *= ss(.015, .05, info[u].edge[i]); } /* the cloth moves, so the rim reaches a little past the neutral overlap; free edges stay where they are */
      g.layer({ contact: v.length ? { v: Uint32Array.from(v), k: Uint8Array.from(k), ref: Uint32Array.from(ref), w: Float32Array.from(w), gap: Float32Array.from(gap), on: live } : null, hidden, over: live, sink }); });
  }
  _layers(m) { const o = []; for (const p of m.parts.values()) if (p.slot === 'cloth' || p.slot === 'shoes') { const T = p.topo, I = p.geo.index.array, t = new Uint32Array(I.length); for (let i = 0; i < I.length; i++) t[i] = T.rp[I[i]]; o.push({ L: 0, pos: p.pos, tri: t }); } return o; }
  /** how far the clothes already worn stand off the skin, per skin vertex */
  _under(body, layers, L) { const B = layers.filter(l => l.L < L && l.tri.length).map(l => l.bvh ??= (() => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(l.pos, 3)); g.setIndex(new THREE.BufferAttribute(l.tri.slice(), 1)); const v = new MeshBVH(g, { indirect: true }); v.pad = l.pad || 0; return v; })()); if (!B.length) return () => 0; const c = new Map(), ray = new THREE.Ray(); const at = i => { let d = c.get(i); if (d === undefined) { d = 0; ray.direction.fromArray(body.N, i * 3); ray.origin.fromArray(body.P, i * 3).addScaledVector(ray.direction, -.004); for (const b of B) { let n = null; for (const h of b.raycast(ray, THREE.DoubleSide, 0, .11)) if (!n || h.distance < n.distance) n = h; if (n && n.face.normal.dot(ray.direction) > 0) d = Math.max(d, n.distance - .004 + .0035 + b.pad); } c.set(i, d); } return d; }, A = this.atlas.adj, n = this.atlas.count, I = this.atlas.info; let u = new Float32Array(n); for (let i = 0; i < n; i++) if (I[i].y < 6.4 && I[i].s < 2.4 && I[i].l < 2) u[i] = at(i); for (let k = 0; k < 2; k++) u = u.map((v, i) => { let q = 0; for (const j of A[i]) q += u[j]; return Math.min(v, q / (A[i].length || 1) + .003); }); const base = u.slice(); for (let k = 0; k < 34; k++) { const w = u.slice(); for (let i = 0; i < n; i++) { let q = 0; for (const j of A[i]) q += w[j]; u[i] = Math.max(base[i], q / (A[i].length || 1)); } } return i => u[i]; }
  setLOD(l) { this.lod = l; for (const g of this.worn) g.setLOD(l); }
  /** @param env {wind: Vector3 mean wind m/s, gust 0..1, floor, water} */
  update(dt, env) { const G = this.worn; if (!G.length) return; const t = performance.now(), p = this.h.rig.pelvisPos; this.h.skin.update(); if (this.lod < 2) { this.wind.update(p.x, p.y, p.z, env.wind, env.gust ?? this.gust, dt); const e = { caps: this.binder.sync(), wind: this.wind, air: this.air, floor: env.floor ?? -1e3, water: env.water || 0, wet: this.factory.wetness }; for (const g of G.sort((a, b) => SLOTS[a.def.slot] - SLOTS[b.def.slot])) g.update(dt, e); } this.ms += (performance.now() - t - this.ms) * .1; }
  setVisible(v) { this.visible = v; for (const g of this.worn) g.object3D.visible = v; }
  dispose() { this.clear(); }
}
