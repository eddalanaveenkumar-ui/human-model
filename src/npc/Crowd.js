// The population: builds people one at a time in the background, gives everyone a level of detail and keeps the frame rate.
import * as THREE from 'three';
import { V3, clamp, damp, rng, ss } from '../core/math.js';
import { HumanModel } from '../human/HumanModel.js';
import { randomCharacter, TONES } from '../human/phenotype.js';
import { Rig } from '../human/Rig.js';
import { HairPhysics } from '../HumanPhysics/HairPhysics.js';
import { MotionController } from '../HumanPhysics/MotionController.js';
import { RAPIER, G, groups } from '../HumanPhysics/CollisionSystem.js';
import { bake } from './Bake.js';
import { Person } from './Person.js';

/** every number that shapes the crowd; HS.crowd.cfg changes them live */
export const CROWD = {
  height: { male: [168, 196], female: [154, 180] }, lod: [7, 20], maxNear: 3, range: 60,
  builds: { Slim: { w: 1.1, muscle: [.36, .50], weight: [.26, .38], definition: [.3, .6] }, Athletic: { w: 1.4, muscle: [.60, .74], weight: [.40, .48], definition: [.6, .9] }, Muscular: { w: .6, muscle: [.82, .96], weight: [.46, .56], definition: [.7, 1] }, Heavy: { w: .9, muscle: [.42, .58], weight: [.72, .92], definition: [0, .25] } },
};
/** a random pedestrian: the randomiser decides ancestry, face, hair and clothes; height, build and skin tone come from the tables above */
export function pedestrian(seed) {
  const R = rng(seed * 7 + 1), u = (a, b) => a + (b - a) * R(), n = () => (R() + R() + R()) / 3, s = randomCharacter(seed, { age: 18 + Math.pow(R(), 2.3) * 58 }), F = s.gender < .5, H = CROWD.height[F ? 'female' : 'male']; s.heightCm = Math.round(H[0] + (H[1] - H[0]) * n());
  const B = Object.entries(CROWD.builds); let r = R() * B.reduce((a, b) => a + b[1].w, 0), k = 0; while ((r -= B[k][1].w) > 0) k++; const b = B[k][1]; s.build = B[k][0]; s.muscle = u(...b.muscle) - (F ? .06 : 0); s.weight = u(...b.weight); s.definition = u(...b.definition); const ath = s.build === 'Muscular' ? .35 : s.build === 'Athletic' ? .18 : 0; s.vtaper = F ? 0 : ath; s.belly = s.build === 'Heavy' ? u(.05, .3) : 0; s.waist = s.build === 'Heavy' ? .15 : -.05 - ath * .3; s.faceFat = s.build === 'Heavy' ? .3 : s.build === 'Slim' ? -.2 : 0;
  // nearest calibrated tone, with a little variation, so undertone and depth always belong together
  const t = Object.values(TONES).sort((a, c) => Math.abs(a.melanin - s.melanin) - Math.abs(c.melanin - s.melanin))[0]; s.melanin = clamp(t.melanin + u(-.05, .05)); s.warmth = clamp(t.warmth + u(-.07, .07)); s.redness = t.redness; s.tan *= .4; s.bag = s.watch = s.necklace = false; if (s.beard === 'Full beard') s.beard = 'Short beard'; if (/skirt/.test(s.outfit)) s.outfit = 'female_casualsuit01'; return s;
}

export class Crowd {
  constructor(scene, col, lib) {
    Object.assign(this, { scene, col, lib, cfg: CROWD }); this.pool = []; this.all = []; this.target = 0; this.wind = V3(); this.quality = 1; this.counts = [0, 0, 0]; this.on = false; this.seed = 1000; this.player = null; this.eye = V3(); this.fr = new THREE.Frustum(); this.group = new THREE.Group(); scene.add(this.group); this.ms = 0;
    const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d'), g = x.createRadialGradient(32, 32, 2, 32, 32, 31); g.addColorStop(0, 'rgba(0,0,0,.62)'); g.addColorStop(.5, 'rgba(0,0,0,.30)'); g.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = g; x.fillRect(0, 0, 64, 64); this.blob = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, .8).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 }), 64); this.blob.frustumCulled = false; this.blob.count = 0; this.blob.renderOrder = 1; this.group.add(this.blob);
  }
  /** wanted number of people; they appear one after the other */
  setCount(n) { this.target = Math.round(n); this._sync(); if (this.on) this._fill(); }
  setOn(v) { this.on = v; this.group.visible = v; if (v) this._fill(); }
  _sync() { this.all = this.pool.slice(0, this.target); this.pool.forEach((p, i) => { p.group.visible = i < this.target; if (i >= this.target && p.partner) { p.partner.partner = null; p.partner = null; } }); }
  async _fill() {
    if (this.busy) return; this.busy = true; try { if (!this.F) { this.F = await HumanModel.create(); this.F.flat = true; this.fRig = new Rig(this.F); this.fHair = new HairPhysics(this.F, this.fRig); }
      while (this.on && this.pool.length < this.target) { const seed = this.seed++; await this._make(seed); await new Promise(r => setTimeout(r, 30)); } } catch (e) { console.error('crowd', e); this.error = e; } this.busy = false; }
  async _make(seed) {
    const s = pedestrian(seed), F = this.F, idle = () => new Promise(r => setTimeout(r, 4)); await F.equip(s); await idle(); F.morph(s); await idle(); await F.paint(s); this.fRig.rebind(); this.fHair.setup(); const splay = MotionController.prototype._splay.call({ h: { model: F, rig: this.fRig } }); await idle(); const b = await bake(F, this.fHair, s, splay), p = new Person(b, this.lib, this.col, seed); await this.prepare?.(b.group); this.group.add(b.group); const R = p.R;
    const prev = this.pool[this.pool.length - 1]; if (prev && !prev.partner && this.pool.length % 5 === 4 && prev.R() < .8) { const a = R() * 6.28, q = V3(prev.pos.x + Math.sin(a) * .95, prev.pos.y, prev.pos.z + Math.cos(a) * .95); if (this.free(q)) { p.place(q, a + Math.PI); p.partner = prev; prev.partner = p; } } if (!p.partner) p.place(this.spot(R, true), R() * 6.28); this.pool.push(p); this._sync(); this.onAdd?.(this.pool.length); }

  // ------------------------------------------------------------ the world as people see it
  /** open ground that is neither water, ramp nor furniture */
  free(p, r = .7) { const g = this.col.ground(_a.set(p.x, 0, p.z), 3.5, 1); if (!g || Math.abs(g.point.y) > .04 || /ice|mud/.test(g.surface)) return false; for (let i = 0; i < 6; i++) { const a = i * 1.047; if (this.clear(p, _b.set(Math.sin(a), 0, Math.cos(a)), r) < r) return false; } return true; }
  spot(R, first) { for (let i = 0; i < 40; i++) { const near = R() < (first ? .55 : .5), p = near ? V3((R() - .5) * 24, 0, (R() - .5) * 22) : V3((R() - .5) * 60, 0, (R() - .5) * 60); if (this.free(p) && (!first || !this.player || p.distanceTo(this.player.pos) > 2.5)) return p; } return V3(0, 0, -3); }
  /** free distance along a direction: walls, vehicles and drops */
  clear(p, f, far) { let d = far; const o = _c.set(p.x, p.y + .45, p.z), h = this.col.cast(o, f, far + .3); if (h) d = Math.min(d, h.distance - .3); const r = this.col.world.castRay(new RAPIER.Ray(o, f), far + .3, true, undefined, groups(0xffff, G.HEAVY)); if (r) d = Math.min(d, r.timeOfImpact - .45); o.y += .9; const h2 = this.col.cast(o, f, far + .3); if (h2) d = Math.min(d, h2.distance - .3); for (let q = .35; q < d; q += .65) { const g = this.col.ground(_d.set(p.x + f.x * q, p.y, p.z + f.z * q), .6, .5); if (!g || Math.abs(g.point.y - p.y) > .24) { d = Math.max(0, q - .55); break; } } return d; }
  /** gunfire empties the place */
  alarm(at, r = 16) { for (const p of this.all) if (p.pos.distanceTo(at) < r) { if (p.partner) { p.partner.partner = null; p.partner = null; } p.flee(at); } }
  /** first person within reach of a fist or boot */
  strike(at, dir, power) { for (const p of this.all) { if (Math.hypot(p.pos.x - at.x, p.pos.z - at.z) < .38 && at.y > p.pos.y + .2 && at.y < p.pos.y + p.h + .1) { p.react(_a.set(dir.x, 0, dir.z).normalize(), power); return p; } } return null; }

  update(dt, camera, player) {
    if (!this.on || !this.all.length) { this.blob.count = 0; return; } const t0 = performance.now(); this.player = player; const C = this.cfg, q = this.quality; camera.updateMatrixWorld(); this.fr.setFromProjectionMatrix(_m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)); const cp = camera.position, f0 = C.lod[0] * q, f1 = C.lod[1] * q, L = this.counts = [0, 0, 0];
    for (const p of this.all) p.d = p.pos.distanceTo(cp) * camera.fov / 42; const S = [...this.all].sort((a, b) => a.d - b.d), nearMax = Math.max(1, Math.round(C.maxNear * q)); let blob = 0;
    S.forEach((p, i) => { const hy = p.lod === 0 ? 1.1 : 1, h1 = p.lod === 1 ? 1.08 : 1; const l = p.d < f0 * hy && i < nearMax ? 0 : p.d < f1 * h1 ? 1 : 2; p.setLod(l); L[l]++; p.move(dt, this);
      const vis = p.d < C.range && this.fr.intersectsSphere(_s.set(_a.set(p.pos.x, p.pos.y + p.h * .5, p.pos.z), p.h * .75)) || p.d < 5; p.group.visible = vis; if (vis) p.animate(dt, this); else p.acc = Math.min(p.acc + dt, .1); p.group.matrixWorldNeedsUpdate = true;
      if (vis && blob < 64) { const k = p.lod === 2 ? 1 : .55; _m.makeScale(.62 * k + .1, 1, .62 * k + .1).setPosition(p.pos.x, p.pos.y + .012, p.pos.z); this.blob.setMatrixAt(blob++, _m); } });
    this.blob.count = blob; this.blob.instanceMatrix.needsUpdate = true; this.ms = damp(this.ms, performance.now() - t0, 3, dt); }
  /** called with the smoothed frame time; pulls the detail in when the device cannot keep 60 fps, and gives it back later */
  govern(ms, dt) { this.gt = (this.gt || 0) + dt; if (this.gt < .5) return; this.gt = 0; if (ms > 19) this.quality = Math.max(.35, this.quality - .08); else if (ms < 16.9) this.quality = Math.min(1, this.quality + .02); }
}
const _a = V3(), _b = V3(), _c = V3(), _d = V3(), _m = new THREE.Matrix4(), _s = new THREE.Sphere(); void ss;
