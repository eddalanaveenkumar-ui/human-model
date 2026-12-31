// Collision detection: Rapier world for dynamics + three-mesh-bvh for fast static surface queries (feet, hands, climbing).
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { MeshBVH } from 'three-mesh-bvh';
import { V3 } from '../core/math.js';
export const G = { STATIC: 1, LIGHT: 2, SEG: 4, CAPS: 8, HEAVY: 16, DEBRIS: 32 };
export const groups = (member, filter) => (member << 16 | filter) >>> 0;
export const SURFACES = { default: { mu: .95, drag: 0, name: 'Concrete' }, wood: { mu: .8, drag: 0, name: 'Wood' }, ice: { mu: .07, drag: 0, name: 'Ice' }, mud: { mu: .55, drag: .55, name: 'Mud' }, grass: { mu: .8, drag: .12, name: 'Grass' }, tile: { mu: .6, drag: 0, name: 'Wet tile' } };
export { RAPIER };
export class CollisionSystem {
  static async create() { await RAPIER.init(); return new CollisionSystem(); }
  constructor() { this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 }); this.world.timestep = 1 / 60; this.world.numSolverIterations = 8; this.queue = new RAPIER.EventQueue(true); this.bodies = []; this.statics = []; this.meta = new Map(); this.impacts = []; this.ray = new THREE.Ray(); }
  /** static visual mesh -> Rapier trimesh + entry in the BVH query mesh */
  addStatic(mesh, surface = 'default') { mesh.updateMatrixWorld(true); const g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone(); g.applyMatrix4(mesh.matrixWorld); const p = g.attributes.position.array, idx = new Uint32Array(p.length / 3).map((_, i) => i);
    const c = this.world.createCollider(RAPIER.ColliderDesc.trimesh(new Float32Array(p), idx).setFriction(SURFACES[surface].mu).setCollisionGroups(groups(G.STATIC, 0xffff))); this.meta.set(c.handle, { surface, mesh }); this.statics.push({ p: new Float32Array(p), surface }); return c; }
  buildBVH() { let n = 0; for (const s of this.statics) n += s.p.length; const pos = new Float32Array(n), tri = []; let o = 0; for (const s of this.statics) { pos.set(s.p, o); for (let i = 0; i < s.p.length / 9; i++) tri.push(s.surface); o += s.p.length; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); const id = new Uint32Array(n / 9); for (let i = 0; i < id.length; i++) id[i] = i; g.setIndex([...Array(n / 3).keys()]); this.surf = tri; this.bvh = new MeshBVH(g, { indirect: true }); this.geo = g; }
  /** closest static hit along a ray */
  cast(origin, dir, far = 10) { this.ray.origin.copy(origin); this.ray.direction.copy(dir); const h = this.bvh.raycastFirst(this.ray, THREE.DoubleSide, 0, far); if (!h) return null; const n = h.face.normal; if (n.dot(dir) > 0) n.negate(); return { point: h.point, normal: n.clone(), distance: h.distance, surface: this.surf[h.faceIndex] }; }
  /** ground under a point, including movable heavy bodies (crates, car) */
  ground(p, up = .6, down = 2) { const o = _o.copy(p); o.y += up; let best = this.cast(o, _d, up + down); const r = this.world.castRayAndGetNormal(new RAPIER.Ray(o, _d), up + down, true, undefined, groups(0xffff, G.HEAVY)); if (r && (!best || r.timeOfImpact < best.distance)) best = { point: V3(o.x, o.y - r.timeOfImpact, o.z), normal: V3(r.normal.x, r.normal.y, r.normal.z), distance: r.timeOfImpact, surface: 'wood', body: r.collider.parent() }; return best; }
  addBody(mesh, desc, colliders, { heavy = false, density = 200, name = 'object', grab = false, breakable = 0 } = {}) {
    const p = mesh.position, q = mesh.quaternion, b = this.world.createRigidBody(desc.setTranslation(p.x, p.y, p.z).setRotation(q)); const g = heavy ? G.HEAVY : G.LIGHT;
    const cs = colliders.map(c => this.world.createCollider(c.setDensity(density).setCollisionGroups(groups(g, 0xffff & ~(heavy ? G.CAPS | G.SEG : G.CAPS))).setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS).setContactForceEventThreshold(8), b));
    const e = { mesh, body: b, colliders: cs, heavy, name, grab, breakable, home: { p: p.clone(), q: q.clone() } }; this.bodies.push(e); for (const c of cs) this.meta.set(c.handle, { entry: e }); return e; }
  remove(e) { for (const c of e.colliders) this.meta.delete(c.handle); this.world.removeRigidBody(e.body); this.bodies.splice(this.bodies.indexOf(e), 1); e.mesh.removeFromParent(); e.removed = true; }
  step(dt) { this.world.timestep = dt; this.impacts.length = 0; this.world.step(this.queue);
    this.queue.drainContactForceEvents(ev => { const a = this.meta.get(ev.collider1()), b = this.meta.get(ev.collider2()); if (!a && !b) return; const f = ev.maxForceDirection(); this.impacts.push({ a, b, J: ev.totalForceMagnitude() * dt, dir: V3(f.x, f.y, f.z) }); }); }
  sync() { for (const e of this.bodies) { const t = e.body.translation(), r = e.body.rotation(); e.mesh.position.set(t.x, t.y, t.z); e.mesh.quaternion.set(r.x, r.y, r.z, r.w); if (t.y < -12) { e.body.setTranslation(e.home.p, true); e.body.setLinvel({ x: 0, y: 0, z: 0 }, true); } } }
}
const _o = V3(), _d = V3(0, -1, 0);
