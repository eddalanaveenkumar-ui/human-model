// Decides which movement clip plays when: locomotion blending, crouching, strafing with a weapon, one-shot moves with
// root motion, warped moves that must end at an exact place (car seat, ledge, ladder) and in-place previews.
import { V3, Q4, clamp, damp, ss, rotY, angDiff, DEG } from '../core/math.js';
import { MID } from '../human/Rig.js';
import { Frame, Retargeter, UPPER } from '../human/Motion.js';

/** one-shot moves. root: the clip moves the character, turn: heading change at the end */
export const MOVES = {
  jab: { clip: 'Jab Cross', rate: 1.35, end: .72, strike: 1 }, hook: { clip: 'Hook', rate: 1.6, end: .72, strike: 1 }, uppercut: { clip: 'Surprise Uppercut', rate: 1.45, end: .62, strike: 1, root: 1 }, kick: { clip: 'Mma Kick', rate: 1.15, strike: 1 }, combo: { clip: 'Punching Bag', rate: 1.1, strike: 1 },
  block: { clip: 'Center Block', rate: 1.15 }, blockR: { clip: 'Right Block', rate: 1.15 }, dodge: { clip: 'Dodging', rate: 1.5, root: 1 }, hit: { clip: 'Hit Reaction', from: .35, rate: 1.5, end: .8, fade: .1 },
  reload: { clip: 'Reload', rate: 1.5, upper: 1 }, cover: { clip: 'Taking Cover', rate: 1.25, root: 1, turn: Math.PI, end: .62, hold: 1 },
  turn: { clip: 'Walking Turn 180', rate: 1.45, root: 1, turn: -Math.PI, fade: .12, keep: 1 }, stop: { clip: 'Run To Stop', rate: 1.15, root: 1, fade: .14 },
  roll: { clip: 'Falling To Roll', from: .62, rate: 1.15, root: 1, fade: .1 }, land: { clip: 'Hard Landing', from: .55, rate: 1.35, root: 1, fade: .1 } };
/** groups shown in the Movements tab: [title, [[label, clip, loops], ...]] */
/** height of the water that is shown in the studio while somebody treads water */
export const POOL = 1.52;
export const LIBRARY = [
  ['Standing & walking', [['Breathing idle', 'Breathing Idle', 1], ['Walk', 'Walking', 1], ['Run', 'Running', 1], ['Walk backwards', 'Walking Backwards', 1], ['Strafe left', 'Left Strafe', 1], ['Strafe right', 'Right Strafe', 1], ['Turn 180°', 'Walking Turn 180'], ['Run to stop', 'Run To Stop']]],
  ['Crouching', [['Crouch idle', 'Crouching Idle', 1], ['Crouch walk', 'Crouched Walking', 1], ['Crouch forward-left', 'Walk Crouching Forward Left', 1], ['Crouch right', 'Walk Crouching Right', 1]]],
  ['Jumping & falling', [['Jump', 'Jumping'], ['Fall (tucked)', 'Falling Idle', 1], ['Free fall', 'Falling', 1], ['Land and roll', 'Falling To Roll'], ['Hard landing', 'Hard Landing']]],
  ['Swimming', [['Swim', 'Swimming', 1], ['Tread water', 'Treading Water', 1], ['Swim to edge', 'Swimming To Edge'], ['Run and dive', 'Run To Dive']]],
  ['Climbing', [['Climb up wall', 'Climbing Up Wall', 1], ['Climb down wall', 'Climbing Down Wall', 1], ['Climb over the top', 'Climbing To Top'], ['Climb ladder', 'Climbing Ladder', 1], ['Get on ladder', 'Start Climbing Ladder'], ['Sprint up a wall', 'Sprint To Wall Climb']]],
  ['Car', [['Get in', 'Entering Car'], ['Drive', 'Driving', 1], ['Get out', 'Exiting Car']]],
  ['Combat', [['Fight stance', 'Fighting Idle', 1], ['Jab and cross', 'Jab Cross'], ['Hook', 'Hook'], ['Uppercut', 'Surprise Uppercut'], ['Kick', 'Mma Kick'], ['Punching bag', 'Punching Bag', 1], ['Block centre', 'Center Block'], ['Block right', 'Right Block'], ['Dodge', 'Dodging'], ['Hit reaction', 'Hit Reaction'], ['Knocked out', 'Dying'], ['Get up', 'Getting Up']]],
  ['Shooting', [['Pistol ready', 'Pistol Idle', 1], ['Pistol aim', 'Pistol Aim'], ['Pistol walk', 'Pistol Walk', 1], ['Pistol run', 'Pistol Run', 1], ['Fire rifle', 'Firing Rifle', 1], ['Reload', 'Reload', 1], ['Reload lying down', 'Prone Reloading', 1], ['Take cover', 'Taking Cover']]]];
const PISTOL = /^Pistol/, RIFLE = /Rifle|Reload|Cover|Crouching (Forward|Right)/, LOOPS = new Set(LIBRARY.flatMap(g => g[1]).filter(x => x[2]).map(x => x[1]));

export class MotionController {
  constructor(h, lib) {
    this.h = h; this.lib = lib; this.ret = new Retargeter(h.rig, lib.src); this.on = true; this.weapon = 'none'; this.crouch = false; this.cr = 0; this.act = null; this.path = null; this.preview = null; this.aim = 0; this.phase = 0; this.rot = 0; this.slot = null; this.prev = null; this.fade = 1; this.speedK = 1; this.R = V3(); this.Q = Q4();
    this.setIdleSeed(h.model.state?.seed ?? h.s?.seed ?? 1);
    this.F = new Frame(); this.A = new Frame(); this.B = new Frame(); this.C = new Frame(); this.U = new Frame(); const j = lib.get('Jumping'), k = lib.p.k, o = j.start; let a = 0; while (k[(o + a) * 2] || k[(o + a) * 2 + 1]) a++; let b = a; while (!k[(o + b) * 2] && !k[(o + b) * 2 + 1]) b++; this.jumpT = [a / 30, b / 30];
    // a gun points straight ahead in these reference frames, which tells us how it sits in the hand
    this.gunQ = {}; for (const [w, c, t] of [['pistol', 'Pistol Aim', .5], ['rifle', 'Firing Rifle', 0]]) { lib.sample(c, t, this.A); this.gunQ[w] = this.A.q[MID.handR].clone().invert(); }
  }
  setIdleSeed(seed = 1) { this.idleSeed = Number.isFinite(+seed) ? +seed : 1; const duration = this.lib?.clips?.get('Breathing Idle')?.duration || 9.9333; this.idleOffset = (this.idleSeed * 1.618033988749895) % duration; }
  rebind() { this.ret.rebind(); this.ret.splay = this._splay(); }
  /** arm clearance from the widest part of the trunk below the shoulders */
  _splay() { const { model: m, rig } = this.h, arm = m._armV ??= (() => { const a = new Uint8Array(m.NV), S = new Set(Object.entries(m.boneIndex).filter(([n]) => /arm|wrist|finger|metacarpal/.test(n)).map(x => x[1])); for (let i = 0; i < m.NV; i++) { let w = 0; for (let k = 0; k < 4; k++) if (S.has(m.bi[i * 4 + k])) w += m.bw[i * 4 + k]; a[i] = w > .45 ? 1 : 0; } return a; })(); const y0 = rig.h('upperleg01.L').y - .12, y1 = rig.h('spine03').y; let w = 0; for (let i = 0; i < 13380; i++) if (!arm[i] && m.V[i * 3 + 1] > y0 && m.V[i * 3 + 1] < y1) w = Math.max(w, Math.abs(m.V[i * 3])); const sh = Math.abs(rig.h('upperarm01.L').x); this.hipHalf = w; return clamp((w + .038 - sh) / (rig.armLen * .85), .03, .40); }
  get armed() { return this.weapon === 'pistol' || this.weapon === 'rifle'; }
  /** face the camera direction and sidestep instead of turning */
  get strafe() { return this.weapon !== 'none'; }
  setWeapon(w) { if (w === this.weapon) return; this.weapon = w; this.slot = null; if (this.act && !this.act.def.root) this.act = null; this.h._startBlend(.3); }
  reset() { this.act = null; this.path = null; this.slot = null; this.prev = null; this.land = null; }

  // ------------------------------------------------------------ one-shot moves
  play(name, opt = {}) { const def = MOVES[name], h = this.h; if (h.state !== 'ground' || this.path || this.preview) return false; if (this.act && !this.act.soft) { this.queue = { name, opt, until: h.time + .7 }; return false; } const c = this.lib.get(def.clip); this.act = { name, def, c, t: def.from || 0, end: c.duration * (def.end || 1), yaw: h.move.yaw, soft: !!opt.soft, w: 0, hit: new Set(), done: opt.done }; if (def.root) h.feet.reset(); return true; }
  /** playground step for moves that carry the character along; returns true when it moved the body */
  stepRoot(dt) { const a = this.act, m = this.h.move; if (!a?.def.root || a.t >= a.end) return false; const c = a.c, k = this.ret.k, t1 = Math.min(a.end, a.t + dt * a.def.rate), p0 = this.lib.sample(c, a.t, this.C, { loop: false, drift: false }).hip.clone(), p1 = this.lib.sample(c, t1, this.C, { loop: false, drift: false }).hip; const d = p1.clone().sub(p0).setY(0).multiplyScalar(k / dt).applyQuaternion(rotY(a.yaw)); m.vel.x = d.x; m.vel.z = d.z; m.step(dt, d, { turn: false }); return true; }
  _finish(a) { const h = this.h; this.act = null; h._startBlend(.26); if (a.def.turn) h.move.yaw = a.yaw + a.def.turn; if (a.def.root && !a.def.keep) { h.move.vel.x *= .3; h.move.vel.z *= .3; } if (a.name === 'turn') { h.move.vel.set(Math.sin(h.move.yaw), 0, Math.cos(h.move.yaw)).multiplyScalar(1.1); } a.done?.(); const q = this.queue; this.queue = null; if (q && h.time < q.until && !this.act) this.play(q.name, q.opt); }

  // ------------------------------------------------------------ moves that must arrive somewhere
  /** play a clip from the current pelvis position so that it ends with the hip centre at `to` */
  go(clip, { yaw, to = null, from = 0, until = 1, rate = 1, xz = [0, 1], y = [0, 1], fade = .25, events = [], done, state = 'act' }) { const h = this.h, c = this.lib.get(clip), s = { loop: false, drift: false }, a = this.lib.sample(c, c.duration * from, this.C, s).hip.clone(), b = this.lib.sample(c, c.duration * until, this.C, s).hip.clone(), Rq = rotY(yaw), k = this.ret.k; const q = h.rig.q[0], start = V3().copy(h.rig.pelvisPos).add(V3().copy(this.ret.hipMid).applyQuaternion(q)); const nat = b.clone().sub(a).multiplyScalar(k).applyQuaternion(Rq); h._startBlend(fade); this.act = null; this.path = { c, a, t: c.duration * from, end: c.duration * until, rate, Rq, start, nat, err: to ? to.clone().sub(start).sub(nat) : V3(), xz, y, events: [...events], done, t0: c.duration * from }; h.state = state; h.feet.reset(); h.hands.release(); }
  hipTo(p) { return V3(p.x, p.y + this.ret.hipY(this.lib.src.hipY), p.z); }
  stepPath(dt) { const P = this.path; if (!P) return; P.t = Math.min(P.end, P.t + dt * P.rate); const u = (P.t - P.t0) / (P.end - P.t0); while (P.events.length && u >= P.events[0][0]) P.events.shift()[1](); const p = this._pathHip(P, u); this.h.move.pos.set(p.x, Math.max(-3, p.y - this.ret.hipY(this.lib.src.hipY)), p.z); this.h.move.vel.set(0, 0, 0); this.h.move.place(); if (P.t >= P.end) { this.path = null; P.done?.(p); } }
  _pathHip(P, u) { this.lib.sample(P.c, P.t, this.C, { loop: false, drift: false }); const o = this.C.hip.clone().sub(P.a).multiplyScalar(this.ret.k).applyQuaternion(P.Rq).add(P.start), x = ss(P.xz[0], P.xz[1], u), y = ss(P.y[0], P.y[1], u); o.x += P.err.x * x; o.z += P.err.z * x; o.y += P.err.y * y; return o; }

  // ------------------------------------------------------------ previews (Movements tab)
  show(clip) { this.preview = clip ? { c: this.lib.get(clip), t: 0, loop: LOOPS.has(clip), wrap: 0 } : null; this.act = null; this.h._startBlend(.35); this.h.feet.reset(); }

  // ------------------------------------------------------------ locomotion
  _clip(o, out) { const c = this.lib.get(o.clip); this.lib.sample(c, (this.phase + c.strike + (o.mirror ? .5 : 0)) * c.duration, out); if (o.mirror) out.mirror(); return out; }
  /** choose the clip for a direction of travel (radians, 0 = forwards, + = left) */
  _pick(th, run) { const a = Math.abs(th), L = th > 0; if (this.crouch) { if (a < .5) return { k: 'cf', clip: 'Crouched Walking', rot: th }; if (a < 1.15) return { k: 'cfl' + L, clip: 'Walk Crouching Forward Left', mirror: !L, rot: th - (L ? 1 : -1) * .785 }; if (a < 2.2) return { k: 'cs' + L, clip: 'Walk Crouching Right', mirror: L, rot: th - (L ? 1 : -1) * 1.57 }; return { k: 'cb', clip: 'Walking Backwards', rot: angDiff(th, Math.PI) }; }
    if (run && a > .85 && a < 2.3) return { k: 'rs' + L, clip: L ? 'Left Strafe' : 'Right Strafe', rot: 0 }; if (a > 1.95) return { k: 'b', clip: 'Walking Backwards', rot: angDiff(th, Math.PI) }; return { k: 'f', clip: 'Walking', run: 'Running', rot: th }; }
  loco(dt, out) {
    const { h, lib } = this, m = h.move, k = this.ret.k, sp = h.speed, fx = Math.sin(m.yaw), fz = Math.cos(m.yaw), vf = m.vel.x * fx + m.vel.z * fz, vs = m.vel.x * fz - m.vel.z * fx, th = sp > .15 ? Math.atan2(vs, vf) : this.th || 0; this.th = th; const ice = m.surface === 'ice' && h.wish.lengthSq() < .05;
    this.cr = damp(this.cr, this.crouch ? 1 : 0, 9, dt); const r = this.crouch ? 0 : ss(1.9, 3.3, sp / k), pick = this._pick(th, r > .5); if (!this.slot || pick.k !== this.slot.k) { this.prev = this.slot; this.fade = this.prev ? 0 : 1; this.slot = pick; } else this.slot.rot = pick.rot; this.fade = Math.min(1, this.fade + dt / .22);
    const c = lib.get(this.slot.clip), wv = c.speed * k, amp = clamp(sp / wv, .55, 1.15), g = ss(.06, .5, sp) * (1 - r) * clamp(.25 + amp * .85) + r; let stride = Math.max(.3, c.stride * k * amp); if (this.slot.run) stride += (lib.get('Running').stride * k * clamp(sp / 5 + .1, .7, 1.09) - stride) * r; this.phase = (this.phase + sp / stride * dt * (ice ? .3 : 1)) % 1; this.g = g;
    // idle
    const idle = this.crouch ? (this.weapon === 'none' ? 'Crouching Idle' : null) : { none: 'Breathing Idle', fight: 'Fighting Idle', pistol: 'Pistol Idle', rifle: 'Firing Rifle' }[this.weapon]; if (idle) lib.sample(idle, idle === 'Firing Rifle' ? 0 : h.time + (idle === 'Breathing Idle' ? this.idleOffset : 0), out, { seed: this.idleSeed }); else lib.sample('Walk Crouching Right', 0, out); if (idle === 'Firing Rifle' || !idle) { out.foot[0] = out.foot[1] = 1; }
    if (g > .01) { const S = this.slot; this._clip(S, this.A); if (S.run && r > 0) this.A.mix(this._clip({ clip: 'Running' }, this.B), r); this._twist(this.A, S.rot); if (this.fade < 1 && this.prev) { this._clip(this.prev, this.B); this._twist(this.B, this.prev.rot); this.A.mix(this.B, 1 - ss(0, 1, this.fade)); } if (this.crouch && S.k === 'cb') { this.A.hip.y -= .16; } const foot = [...this.A.foot]; out.mix(this.A, g); if (g > .3) { out.foot[0] = foot[0]; out.foot[1] = foot[1]; } }
    this._arms(out, dt, r); return out;
  }
  /** walk diagonally: legs and pelvis turn towards the direction of travel, chest keeps facing ahead */
  _twist(f, a) { a = clamp(a, -1.15, 1.15); if (Math.abs(a) < .02) return; const L = rotY(a), M = rotY(a * .45); for (const i of [0, 13, 14, 15, 16, 17, 18, 19, 20]) f.q[i].premultiply(L); f.q[1].premultiply(M); const c = Math.cos(a), s = Math.sin(a), x = f.hip.x; f.hip.x = x * c + f.hip.z * s; f.hip.z = f.hip.z * c - x * s; }
  /** power comes from the ground: exaggerate the wind-up and follow-through between hips and shoulders of a punch or kick */
  _torque(f, w) { const y = i => { const z = V3(0, 0, 1).applyQuaternion(f.q[i]); return Math.atan2(z.x, z.z); }, d = clamp(angDiff(y(2), y(0)), -1, 1) * .28 * w, R = rotY(d), H = rotY(d * .45); f.q[1].premultiply(H); for (let i = 2; i <= 12; i++) if (i !== 3 && i !== 4) f.q[i].premultiply(R); f.q[0].premultiply(rotY(-d * .25)); }
  /** what the arms do while the legs walk */
  _arms(out, dt, r) { const h = this.h, W = this.weapon, U = this.U; if (W === 'none') return; if (W === 'fight') { if (this.g > .05) out.mix(this.lib.sample('Fighting Idle', h.time, U), .92 * ss(0, .5, this.g) * (1 - r * .5), UPPER); return; } const want = h.combat?.aiming ? 1 : 0; this.aim = damp(this.aim, want, 11, dt); if (W === 'pistol') { this.lib.sample('Pistol Idle', h.time, U); if (this.aim > .01) U.mix(this.lib.sample('Pistol Aim', .5, this.B), this.aim); } else { this.lib.sample('Taking Cover', 0, U, { loop: false }); if (this.aim > .01) U.mix(this.lib.sample('Firing Rifle', h.combat?.trigger ? h.time : 0, this.B), this.aim); } out.mix(U, 1, UPPER); }

  // ------------------------------------------------------------ one frame for the current state
  /** long, heavy legs kick slower than short, light ones */
  _rhythm() { const { h } = this, H = h.model.heightM, w = h.s?.weight ?? .5; return Math.sqrt(1.75 / H) * (1.06 - .16 * w); }
  /** @returns {f, p, q, plant, floor} the frame, the root transform and how to treat the ground */
  frame(dt) {
    const { h, lib } = this, m = h.move, F = this.F, o = { f: F, p: this.R.copy(m.pos), q: this.Q.copy(rotY(m.yaw)), plant: false, floor: 'none', add: 1, gun: this.armed }; const src = lib.src;
    if (this.preview) { const P = this.preview, c = P.c; P.t += dt * this.speedK; if (!P.loop && P.t > c.duration + .7) { P.t = 0; h._startBlend(.45); } lib.sample(c, P.t + (c.name === 'Breathing Idle' ? this.idleOffset : 0), F, { loop: P.loop, seed: this.idleSeed }); const n = c.name; if (n === 'Treading Water') { P.t += dt * this.speedK * (this._rhythm() - 1); o.p.y += POOL + .085 - (this.h.model.heightM * .875 - .08) * .985; } if (P.loop && n !== 'Breathing Idle') { F.hip.y -= c.net[1] * ((P.t / c.duration) % 1); } if (/Ladder|Climbing (Up|Down)|Treading|Swimming To/.test(n)) F.hip.y -= P.loop ? c.first.y - src.hipY * .98 : n === 'Swimming To Edge' ? .6 : 0; if (n === 'Climbing Ladder') o.q.multiply(rotY(Math.PI)); if (n === 'Run To Dive') F.hip.y += .95 * ss(.35, .9, P.t / c.duration); o.floor = 'raise'; o.add = 0; o.gun = PISTOL.test(n) || RIFLE.test(n) ? (PISTOL.test(n) ? 'pistol' : 'rifle') : null; return o; }
    if (this.path) { const P = this.path, u = (P.t - P.t0) / (P.end - P.t0), hip = this._pathHip(P, u); F.copy(this.C); F.hip.set(0, src.hipY, 0); o.q.copy(P.Rq); o.p.copy(hip).sub(V3(0, this.ret.hipY(src.hipY), 0)); o.add = 0; o.gun = null; o.u = u; o.clip = P.c.name; this.lastPath = { p: o.p.clone(), q: o.q.clone() }; if (P.c.name === 'Dying' || P.c.name === 'Getting Up') o.floor = 'raise'; return o; }
    if (h.state === 'act') { const L = this.lastPath; F.copy(this.C); F.hip.set(0, src.hipY, 0); if (L) { o.q.copy(L.q); o.p.copy(L.p); } o.add = 0; o.gun = null; o.floor = 'raise'; return o; }
    if (h.state === 'swim') { const k = ss(.12, .8, h.swimK || 0); this.swimT = (this.swimT || 0) + dt * (.75 + .75 * Math.hypot(m.vel.x, m.vel.z)); this.treadT = (this.treadT || 0) + dt * this._rhythm(); lib.sample('Treading Water', this.treadT, F); F.hip.y -= .03; if (k > .01) { lib.sample('Swimming', this.swimT, this.A); this.A.hip.y = src.hipY + .48; this.A.hip.z += .25; F.mix(this.A, k); } o.add = .4; o.gun = null; return o; }
    if (h.state === 'climb') { const c = h.interact.cl, L = c.ladder, n = L ? 'Climbing Ladder' : c.vy < -.02 ? 'Climbing Down Wall' : 'Climbing Up Wall', C = lib.get(n); const net = Math.abs(C.net[1]) * this.ret.k; c.ph = (c.ph || 0) + (Math.abs(c.vy) + Math.abs(c.vx) * .8) * dt / net * (L && c.vy < 0 ? -1 : 1); const t = c.ph * C.duration; lib.sample(C, t, F); const u = ((c.ph % 1) + 1) % 1; F.hip.y -= C.first.y + C.net[1] * u; F.hip.x *= .6; F.hip.z *= .4; F.hip.y = F.hip.y * .8 + src.hipY; o.p.set(c.x, c.y - this.ret.hipY(src.hipY), c.z); o.q.copy(rotY(Math.PI + (L ? Math.PI : 0))); o.add = 0; o.gun = null; return o; }
    if (h.state === 'drive') { const c = h.interact.vehicle || h.interact.w.car, s = h.interact.seat(c); lib.sample('Driving', h.time, F); F.hip.set(0, src.hipY, 0); o.q.copy(c.mesh.quaternion); o.p.copy(s).add(V3().copy(this.ret.hipMid).applyQuaternion(o.q)).sub(V3(0, this.ret.hipY(src.hipY), 0).applyQuaternion(o.q)); o.add = 0; o.gun = null; return o; }
    if (h.state === 'air') { const [a, b] = this.jumpT, vy = m.vel.y, t = a + (b - a) * clamp(.5 - vy / 6.2); lib.sample('Jumping', t, F, { loop: false }); const run = ss(2.2, 4.2, Math.hypot(m.vel.x, m.vel.z)); if (run > 0) { this.lib.sample('Running', .20 + .1 * clamp(.5 - vy / 6), this.A); F.mix(this.A, run * .6); } const fall = ss(-4.2, -6.5, vy); if (fall > 0) F.mix(lib.sample('Falling Idle', h.time, this.A), fall); F.hip.set(0, src.hipY * .97, 0); F.foot[0] = F.foot[1] = 0; this._arms(F, dt, 1); return o; }
    // on the ground
    this.loco(dt, F); o.plant = true; o.floor = 'snap'; if (h.jump.t >= 0) { const [a] = this.jumpT; F.mix(lib.sample('Jumping', a * .55 + h.jump.t / .13 * a * .4, this.A, { loop: false }), ss(0, .09, h.jump.t) * (1 - ss(2, 4.5, h.speed) * .6)); }
    if (this.land) { const L = this.land; L.t += dt * 1.5; const u = (L.t - this.jumpT[1]) / (1.75 - this.jumpT[1]); if (u >= 1) this.land = null; else F.mix(lib.sample('Jumping', L.t, this.A, { loop: false }), L.w * (1 - ss(.35, 1, u)) * (1 - ss(.8, 2.5, h.speed) * .75)); }
    const a = this.act; if (a) { a.stop = Math.max(0, (a.stop || 0) - dt); a.t += dt * a.def.rate * (a.stop > 0 ? .12 : 1); const f = a.def.fade || .16, left = (a.end - a.t) / a.def.rate; a.w = ss(0, f, (a.t - (a.def.from || 0)) / a.def.rate) * (a.def.root || a.def.hold ? 1 : ss(0, .2, left)); lib.sample(a.c, a.t, this.A, { loop: false, drift: !a.def.root }); if (a.def.root) { this.A.hip.x = this.A.hip.z = 0; o.q.copy(rotY(a.yaw)); } if (a.def.strike) this._torque(this.A, a.w); F.mix(this.A, a.w, a.def.upper ? UPPER : null); o.floor = 'raise'; if (a.def.upper) o.floor = 'snap'; if (a.name === 'reload') this.aim = damp(this.aim, 1, 8, dt); if (a.t >= a.end) this._finish(a); }
    return o;
  }
}
void DEG;
