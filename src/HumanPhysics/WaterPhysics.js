// Water: buoyancy, viscous + quadratic drag, wetness and surface ripples.
import { V3, clamp, damp } from '../core/math.js';
export class WaterPhysics {
  constructor() { this.pools = []; this.wet = 0; this.t = 0; this.splashes = []; this.later = []; }
  addPool(p) { p.ripples = []; this.pools.push(p); }
  at(p, m = 0) { return this.pools.find(w => p.x > w.min.x - m && p.x < w.max.x + m && p.z > w.min.z - m && p.z < w.max.z + m && p.y < w.level + .4 && p.y > w.min.y - .5); }
  depth(p) { const w = this.at(p); return w ? w.level - p.y : -1; }
  ripple(p, s) { const w = this.at(p, .3); if (!w) return; const l = w.ripples; if (l.length && this.t - l[l.length - 1].t < .09) return; l.push({ x: p.x, z: p.z, t: this.t, s }); if (l.length > 12) l.shift(); }
  /** body hits the surface: droplets and rings grow with impact speed */
  entry(p, v) { const k = clamp((v - .8) / 5); if (k <= 0) return; this.splashes.push({ x: p.x, y: this.at(p, .3)?.level ?? p.y, z: p.z, k }); for (let i = 0; i < 2 + k * 4; i++) this.later.push({ t: this.t + i * .1, x: p.x, z: p.z, s: .6 + k * 1.3 }); }
  /** buoyant + drag impulses on free bodies */
  bodies(list, dt) { for (const e of list) { const t = e.body.translation(), w = this.at(t); if (!w || e.body.isFixed()) continue; e.r ??= radius(e); const sub = clamp((w.level - t.y + e.r) / (2 * e.r)); if (sub <= 0) continue; const m = e.body.mass(), vol = e.vol ??= m / (e.density || 420), v = e.body.linvel(), a = e.body.angvel(); e.body.applyImpulse({ x: -v.x * m * 1.1 * sub * dt, y: (1000 * vol * 9.81 * sub - v.y * m * 2.4 * sub) * dt, z: -v.z * m * 1.1 * sub * dt }, true); e.body.setAngvel({ x: a.x * (1 - 1.5 * dt * sub), y: a.y * (1 - 1.5 * dt * sub), z: a.z * (1 - 1.5 * dt * sub) }, true); if (sub < .95 && Math.abs(v.y) > .25) this.ripple(t, clamp(Math.abs(v.y) * .4)); } }
  ragdoll(rd, dt) { let any = false; for (const n in rd.seg) { const s = rd.seg[n], t = s.b.translation(), w = this.at(t); if (!w) continue; const sub = clamp((w.level - t.y + .09) / .18); if (!sub) continue; any = true; const m = s.b.mass(), v = s.b.linvel(), k = n === 'chest' ? 1.42 : n === 'head' ? 1.25 : n === 'spine' || n === 'pelvis' ? 1.16 : /thigh|shin/.test(n) ? 1.08 : 1.02; s.b.applyImpulse({ x: -v.x * m * 2 * sub * dt, y: (m * 9.81 * k * sub - v.y * m * 3 * sub) * dt, z: -v.z * m * 2 * sub * dt }, true); const a = s.b.angvel(), d = 1 - Math.min(.5, 4 * dt * sub); s.b.setAngvel({ x: a.x * d, y: a.y * d, z: a.z * d }, true); } return any; }
  update(dt, depth, h) { this.t += dt; while (this.later.length && this.later[0].t <= this.t) { const q = this.later.shift(); this.ripple(V3(q.x, -.3, q.z), q.s); } this.wet = depth > .15 ? damp(this.wet, clamp(depth / h * 1.3), 5, dt) : Math.max(0, this.wet - dt * .035); for (const w of this.pools) w.ripples = w.ripples.filter(r => this.t - r.t < 3.2); }
}
const radius = e => { let r = .15; for (const c of e.colliders) { const h = c.halfExtents?.(); r = Math.max(r === .15 ? 0 : r, h ? h.y : c.radius?.() || .15); } return r || .15; }; void V3;
