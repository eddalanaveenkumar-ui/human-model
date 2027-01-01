// Compound temporomandibular joint state. The existing facial jaw spring remains
// the primary hinge; this controller owns bounded glide and mastication channels.
import { clamp, damp } from '../core/math-lite.js';
import { DEG } from './Biomechanics.js';

// Keep the established rig calibration: normalized protrusion 1 -> 1.8 mm
// anterior, and normalized lateral +/-0.3 -> +/-0.18 mm. Physical diagnostics
// and the rig therefore use exactly the same scale; no second jaw offset is
// introduced by the controller.
export const TMJ_GLIDE_SCALE = Object.freeze({ protrusionMm: 1.8, lateralMmPerUnit: .6, verticalMmPerUnit: .2 });
export const TMJ_LIMITS = Object.freeze({
  hinge: Object.freeze([0, 1.15]), // normalized opening; primary hinge is owned by FacialAnimation
  hingeDegrees: Object.freeze([0, 35]),
  hingeRadians: Object.freeze([0, 35 * DEG]),
  protrusion: Object.freeze([0, 1]),
  protrusionMm: Object.freeze([0, TMJ_GLIDE_SCALE.protrusionMm]),
  lateral: Object.freeze([-.3, .3]),
  lateralMm: Object.freeze([-.18, .18]),
  mastication: Object.freeze([0, 1.4]),
  suprahyoid: Object.freeze([0, 1.4]),
});

const finite = (v, fallback = 0) => Number.isFinite(+v) ? +v : fallback;
const bounded = (v, limits, fallback = 0) => clamp(finite(v, fallback), limits[0], limits[1]);

export class TMJController {
  constructor(options = {}) {
    this.params = { inertia: .72, glide: 1, tension: .72, ...options.params };
    // FacialAnimation already has a critically damped jaw spring. It opts out
    // of a second spring; standalone users get the spring by default.
    this.spring = options.spring !== false;
    this.smoothGlide = options.smoothGlide ?? this.spring;
    this.reset();
  }
  reset() {
    this.state = {
      hinge: 0, hingeVelocity: 0, protrusion: 0, lateral: 0, mastication: 0, suprahyoid: 0,
      hingeDegrees: 0, hingeRadians: 0, protrusionMm: 0, lateralMm: 0,
    };
    this.target = { ...this.state };
    return this.state;
  }
  setParameters(patch = {}) {
    Object.assign(this.params, patch);
    this.params.inertia = clamp(finite(this.params.inertia, .72), 0, 1);
    this.params.glide = clamp(finite(this.params.glide, 1), 0, 2);
    this.params.tension = clamp(finite(this.params.tension, .72), 0, 1.5);
    return this.params;
  }
  _physical() {
    const s = this.state;
    s.hingeDegrees = s.hinge / 1.15 * 35;
    s.hingeRadians = s.hingeDegrees * DEG;
    s.protrusionMm = s.protrusion * TMJ_GLIDE_SCALE.protrusionMm;
    s.lateralMm = s.lateral * TMJ_GLIDE_SCALE.lateralMmPerUnit;
    return s;
  }
  update(dt, target = {}) {
    dt = clamp(finite(dt), 0, .1);
    const s = this.state, t = this.target, inertia = clamp(finite(this.params.inertia, .72)), glide = clamp(finite(this.params.glide, 1), 0, 2);
    if (target.hinge !== undefined || target.jaw !== undefined) t.hinge = bounded(target.hinge ?? target.jaw, TMJ_LIMITS.hinge, s.hinge);
    if (target.protrusion !== undefined) t.protrusion = bounded(target.protrusion, TMJ_LIMITS.protrusion, s.protrusion);
    if (target.lateral !== undefined) t.lateral = bounded(target.lateral, TMJ_LIMITS.lateral, s.lateral);
    if (target.mastication !== undefined || target.masseter !== undefined) t.mastication = bounded(target.mastication ?? target.masseter, TMJ_LIMITS.mastication, s.mastication);
    if (target.suprahyoid !== undefined || target.digastric !== undefined) t.suprahyoid = bounded(target.suprahyoid ?? target.digastric, TMJ_LIMITS.suprahyoid, s.suprahyoid);

    if (this.spring) {
      const omega = 18 - inertia * 8, zeta = .94 - inertia * .34, steps = Math.max(1, Math.ceil(dt / .008)), h = dt / steps;
      for (let n = 0; n < steps; n++) {
        const a = (t.hinge - s.hinge) * omega * omega - 2 * zeta * omega * s.hingeVelocity;
        s.hingeVelocity = clamp(s.hingeVelocity + a * h, -12, 12); s.hinge += s.hingeVelocity * h;
        if (s.hinge < 0) { s.hinge = 0; s.hingeVelocity = Math.max(0, s.hingeVelocity) * .18; }
        if (s.hinge > 1.15) { s.hinge = 1.15; s.hingeVelocity = Math.min(0, s.hingeVelocity) * .18; }
      }
    } else { s.hinge = t.hinge; s.hingeVelocity = 0; }

    const rate = (20 - inertia * 7) * glide;
    const follow = (key, targetValue, speed, glideChannel = false) => {
      if (glideChannel && glide <= 0) { s[key] = 0; return; }
      if (this.spring || this.smoothGlide) s[key] = damp(s[key], targetValue, speed, dt);
      else s[key] = targetValue;
    };
    follow('protrusion', t.protrusion, rate, true);
    follow('lateral', t.lateral, rate, true);
    follow('mastication', t.mastication, 12);
    follow('suprahyoid', t.suprahyoid, 10);
    s.protrusion = bounded(s.protrusion, TMJ_LIMITS.protrusion, 0);
    s.lateral = bounded(s.lateral, TMJ_LIMITS.lateral, 0);
    s.mastication = bounded(s.mastication, TMJ_LIMITS.mastication, 0);
    s.suprahyoid = bounded(s.suprahyoid, TMJ_LIMITS.suprahyoid, 0);
    return this._physical();
  }
  /** Apply only additional TMJ motion. `includeHinge` is opt-in for a standalone
   * rig; FacialAnimation leaves it false because JawDrop owns the primary hinge. */
  apply(rig, state = this.state, options = {}) {
    if (!rig?.applyTmj) return state;
    const protrusion = bounded(state.protrusion, TMJ_LIMITS.protrusion), lateral = bounded(state.lateral, TMJ_LIMITS.lateral);
    const protrusionMm = Number.isFinite(state.protrusionMm) ? bounded(state.protrusionMm, TMJ_LIMITS.protrusionMm) : protrusion * TMJ_GLIDE_SCALE.protrusionMm;
    const lateralMm = Number.isFinite(state.lateralMm) ? bounded(state.lateralMm, TMJ_LIMITS.lateralMm) : lateral * TMJ_GLIDE_SCALE.lateralMmPerUnit;
    rig.applyTmj({
      hinge: options.includeHinge ? bounded(state.hinge, TMJ_LIMITS.hinge) : 0,
      protrusion, lateral, protrusionMm, lateralMm,
      mastication: bounded(state.mastication, TMJ_LIMITS.mastication),
      suprahyoid: bounded(state.suprahyoid, TMJ_LIMITS.suprahyoid),
    });
    return state;
  }
  snapshot() { return { ...this._physical(), limits: TMJ_LIMITS }; }
}
