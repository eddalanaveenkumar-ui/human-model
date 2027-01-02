// One pedestrian: the same rig, motion clips, foot planting and hair physics as the player, scaled down with distance.
import * as THREE from 'three';
import { V3, Q4, clamp, damp, ss, rotY, rotX, angDiff, rng } from '../core/math.js';
import { Rig, MID } from '../human/Rig.js';
import { Frame, Retargeter, UPPER } from '../human/Motion.js';
import { FootIK } from '../HumanPhysics/FootIK.js';
import { BodyPhysics } from '../HumanPhysics/BodyPhysics.js';
import { HairPhysics } from '../HumanPhysics/HairPhysics.js';
import { SkinDeformation } from '../HumanPhysics/SkinDeformation.js';
import { updateFacialUniforms } from '../human/FacialShader.js';
import { CoSpeechBody, applyCoSpeechBody } from '../human/CoSpeechBody.js';

const HZ = [0, 1 / 30, 1 / 12], A = new Frame(), B = new Frame(), TRUNK = ['spine', 'chest', 'clavL', 'clavR', 'uarmL', 'uarmR', 'farmL', 'farmR', 'handL', 'handR'], _q = Q4(), _v = V3(), _w = V3(), O = V3();
export class Person {
  constructor(b, lib, col, seed) {
    Object.assign(this, { b, lib, col, group: b.group, h: b.heightM }); const R = this.R = rng(seed * 131 + 5), s = b.s; this.rig = new Rig(b.model); this.rig.fastHands = true; this.ret = new Retargeter(this.rig, lib.src); this.ret.splay = b.splay; this.feet = new FootIK(this.rig, col); this.soft = new BodyPhysics(this.rig); this.soft.configure(s); this.skin = new SkinDeformation({ mats: b.mats });
    if (b.hair) { this.hair = new HairPhysics(b.model, this.rig); this.hair.direct = true; Object.assign(this.hair, b.hair); }
    const old = ss(45, 80, s.age), heavy = clamp((s.weight - .55) / .4); this.pace = clamp((1.22 + (R() - .5) * .5) * (this.h / 1.72) * (1 - old * .35) * (1 - heavy * .15), .7, 1.75); this.slouch = (R() - .42) * .14 + old * .16; this.headFwd = (R() - .4) * .12; this.swing = .65 + R() * .5; this.sway = (1 - s.gender) * (.5 + R() * .8); this.jogger = R() < .08 && old < .2;
    this.pos = V3(); this.yaw = 0; this.v = 0; this.phase = R(); this.t = R() * 40; this.acc = 0; this.lod = -1; this.target = null; this.wait = 0; this.think = R() * .2; this.steer = 0; this.base = V3(); this.gy = 0; this.hit = 9; this.blinkT = R() * 4; this.look = 0; this.lean = 0; this.push = V3(); this.F = new Frame(); this.p = {}; this.speechBody = new CoSpeechBody({ seed }); this.idleSeed = Number.isFinite(+seed) ? +seed : 1; this.idleOffset = (this.idleSeed * 1.618033988749895) % lib.get('Breathing Idle').duration;
  }
  place(p, yaw) { this.pos.copy(p); this.gy = p.y; this.yaw = yaw; this.feet.reset(); this.acc = 9; }
  /** shoved, punched or brushed by something */
  react(dir, k = 1) { if (this.hit < .5) return; this.hit = 0; this.hitDir = Math.atan2(-dir.x, -dir.z); this.push.addScaledVector(dir, k); this.wait = Math.max(this.wait, 1.2); }
  flee(from) { this.scare = 6 + this.R() * 3; this.target = null; this.wait = 0; this.away = Math.atan2(this.pos.x - from.x, this.pos.z - from.z); }

  // ------------------------------------------------------------ where to go
  _think(crowd) {
    const { col, pos } = this; if (this.partner) return; if (this.scare > 0 && !this.target) { const a = this.away + (this.R() - .5) * .9; this.target = V3(pos.x + Math.sin(a) * 14, 0, pos.z + Math.cos(a) * 14); }
    if (!this.target) this.target = crowd.spot(this.R); const dx = this.target.x - pos.x, dz = this.target.z - pos.z, d = Math.hypot(dx, dz); if (d < 1) { this.target = null; if (this.R() < .45 && !this.jogger && !(this.scare > 0)) this.wait = 2 + this.R() * 7; return; }
    // look ahead with three feelers and take the clearest one; pool edges and steps count as walls
    const want = Math.atan2(dx, dz); let best = -9, pick = want; for (const o of [0, .45, -.45, .95, -.95, 1.6, -1.6]) { const a = want + o, f = _v.set(Math.sin(a), 0, Math.cos(a)), free = crowd.clear(pos, f, 2.4), s = free - Math.abs(o) * .55 - Math.abs(angDiff(a, this.yaw)) * .18; if (s > best) { best = s; pick = a; } if (o === 0 && free >= 2.39) break; }
    this.free = best; this.heading = pick; this.stuck = best < .5 ? (this.stuck || 0) + 1 : 0; if (this.stuck > 6) { this.target = null; this.stuck = 0; }
    // keep a personal distance to other people
    let sx = 0, sz = 0; for (const o of crowd.all) { if (o === this) continue; const x = pos.x - o.pos.x, z = pos.z - o.pos.z, l = Math.hypot(x, z); if (l < 1.7 && l > .01) { const w = (1.7 - l) / l; sx += x * w; sz += z * w; } } if (sx || sz) { const f = _v.set(Math.sin(pick) + sx * .9, 0, Math.cos(pick) + sz * .9); this.heading = Math.atan2(f.x, f.z); }
  }
  move(dt, crowd) {
    this.t += dt; this.scare = Math.max(0, (this.scare || 0) - dt); this.hit += dt; if ((this.think -= dt) <= 0) { this.think = .16 + this.R() * .08; this._think(crowd); } this.wait = Math.max(0, this.wait - dt);
    let want = this.wait > 0 || this.partner || !this.target ? 0 : this.scare > 0 ? 3.4 : this.jogger ? 2.7 : this.pace; if (this.hit < .7) want = 0; const turn = this.heading === undefined ? 0 : angDiff(this.heading, this.yaw); if (want) want *= clamp(1.15 - Math.abs(turn) * .5, .25, 1) * clamp((this.free ?? 2) * .8, .3, 1);
    const a = want > this.v ? 1.7 : 2.6, dv = clamp(want - this.v, -a * dt, a * dt); this.v += dv; this.lean = damp(this.lean, dv / dt * .035, 6, dt); let r = 0; if (this.partner) { const p = this.partner.pos; r = clamp(angDiff(Math.atan2(p.x - this.pos.x, p.z - this.pos.z), this.yaw) * 3, -1.5, 1.5); } else if (this.v > .1 || Math.abs(turn) > .5 && want) r = clamp(turn * 3.2, -2.4, 2.4); this.turn = damp(this.turn || 0, r, 7, dt); this.yaw += this.turn * dt;
    const f = _v.set(Math.sin(this.yaw), 0, Math.cos(this.yaw)); const ox = this.pos.x, oz = this.pos.z; this.pos.addScaledVector(f, this.v * dt).addScaledVector(this.push, dt); this.push.multiplyScalar(Math.exp(-4 * dt)); // the player and moving things push people aside
    const pl = crowd.player; if (pl) { const x = this.pos.x - pl.pos.x, z = this.pos.z - pl.pos.z, l = Math.hypot(x, z); if (l < .52 && Math.abs(this.pos.y - pl.pos.y) < 1.2) { const k = (.52 - l) / (l || 1); this.pos.x += x * k; this.pos.z += z * k; if (pl.speed > 3) this.react(_w.set(x, 0, z).normalize(), 1.4); } }
    if (this.lod < 2 || (this.gt = (this.gt || 0) - dt) <= 0) { this.gt = .15; const g = this.col.ground(_w.copy(this.pos), .5, 1); if (g && g.point.y > this.gy - .4 && g.point.y < this.gy + .38) { this.gy = g.point.y; (this.safe ??= V3()).set(this.pos.x, g.point.y, this.pos.z); } else { if (this.safe) { this.pos.x = this.safe.x; this.pos.z = this.safe.z; } else { this.pos.x = ox; this.pos.z = oz; } this.v = 0; this.push.set(0, 0, 0); this.target = null; } } this.pos.y = damp(this.pos.y, this.gy, 12, dt);
  }

  // ------------------------------------------------------------ pose
  /** @returns true when the skeleton was updated */
  animate(dt, crowd) {
    this.acc += dt; if (this.acc < HZ[this.lod]) { this.group.matrix.makeTranslation(this.pos.x - this.base.x, this.pos.y - this.base.y, this.pos.z - this.base.z); return false; } dt = Math.min(.1, this.acc); this.acc = 0;
    const { rig, lib, ret, F } = this, k = ret.k, near = this.lod === 0, W = lib.get('Walking'), run = ss(1.9, 3, this.v), g = ss(.05, .55, this.v), stride = Math.max(.35, W.stride * k * clamp(this.v / (W.speed * k), .6, 1.15)); this.phase = (this.phase + this.v / (stride + (lib.get('Running').stride * k * .8 - stride) * run) * dt) % 1;
    // Partner conversations use the same bounded body sampler as the player.
    // Keep the lightweight jaw waveform, but give it a visible torso/arm layer.
    const talking = this.lod < 2 && !!this.partner && Math.sin(this.t * .7 + this.phase) > 0;
    const talkAmount = talking ? Math.max(0, Math.sin(this.t * 11) * Math.sin(this.t * 3.1)) * .35 : 0;
    this.speechBody.update(dt, talking ? {
      time: this.t,
      prosody: { activity: .65 + .35 * talkAmount, energy: .30 + .70 * talkAmount, stress: .40 + .20 * talkAmount },
      beatPulse: Math.max(0, Math.sin(this.t * 8.5)) * talkAmount,
    } : null, talking);
    lib.sample('Breathing Idle', this.t + this.idleOffset, F, { seed: this.idleSeed }); if (g > .01) { lib.sample(W, (this.phase + W.strike) * W.duration, A); if (run > 0) { const r = lib.get('Running'); A.mix(lib.sample(r, (this.phase + r.strike) * r.duration, B), run); } if (this.swing < 1) A.mix(F, (1 - this.swing) * (1 - run), UPPER); const foot = [...A.foot]; F.mix(A, g); if (g > .3) { F.foot[0] = foot[0]; F.foot[1] = foot[1]; } }
    if (this.hit < 1.15) { const c = lib.get('Hit Reaction'); F.mix(lib.sample(c, c.duration * .3 + this.hit * 1.35, B, { loop: false }), ss(0, .09, this.hit) * ss(1.15, .8, this.hit)); }
    const Rq = rotY(this.yaw); ret.apply(F, this.pos, Rq); const X = _w.set(1, 0, 0).applyQuaternion(Rq).clone(), Zf = V3(0, 0, 1).applyQuaternion(Rq); // posture, lean into acceleration and turns
    const bank = clamp(-this.turn * this.v * .035, -.14, .14), P = _q.setFromAxisAngle(X, this.slouch * .6 + clamp(this.lean, -.08, .1)).clone().premultiply(Q4().setFromAxisAngle(Zf, bank)); for (const n of TRUNK) rig.q[MID[n]].premultiply(P); rig.q[MID.neck].premultiply(_q.setFromAxisAngle(X, this.slouch * .5 + this.headFwd)); rig.q[MID.head].premultiply(_q.setFromAxisAngle(X, this.headFwd * .3));
    if (this.sway > .1 && g > .1) { const a = Math.sin((this.phase + .08) * 6.2832) * .045 * this.sway * g; rig.q[0].premultiply(_q.setFromAxisAngle(Zf, a)); }
    if (this.lod < 2) { let ty = 0, tp = 0; const e = this.partner ? this.partner.head : crowd.player?.eye; if (e) { const d = _v.copy(e).sub(this.head || this.pos), l = Math.hypot(d.x, d.z); if (l < (this.partner ? 3 : 4.5)) { const y = angDiff(Math.atan2(d.x, d.z), this.yaw); if (Math.abs(y) < 1.35) { ty = clamp(y * .7, -.85, .85); tp = clamp(-Math.atan2(d.y, l) * .5, -.3, .3); } } } this.look = damp(this.look, ty, 4, dt); this.lookP = damp(this.lookP || 0, tp, 4, dt); rig.q[MID.neck].premultiply(rotY(this.look * .4)); rig.q[MID.head].premultiply(rotY(this.look)); if (Math.abs(this.lookP) > .01) rig.q[MID.head].multiply(rotX(this.lookP)); }
    if (this.lod < 2) {
      const b = (this.t - this.blinkT) / .2; if (b > 1) this.blinkT = this.t + 2.5 + this.R() * 3.5;
      const c = b > 0 && b < 1 ? (b < .4 ? ss(0, .4, b) : 1 - ss(.4, 1, b)) : 0, talk = talkAmount;
      // Full and lite baked materials share this per-person uniform set. LOD 2
      // drops the oral meshes and does not evaluate this lightweight facial state.
      const fs = this.faceState ??= { asymL: 1, asymR: 1 };
      fs.jaw = talk; fs.wide = ss(.35, 1.05, talk); fs.protrusion = fs.lateral = 0; fs.blink = c; fs.energy = talk * .25; fs.activity = talk > 0 ? 1 : 0;
      if (this.b.mats.facialU) updateFacialUniforms(this.b.mats.facialU, fs, { collisionClearance: .0012 });
      // Oral meshes exist at both near and middle LODs, so refresh their rigid
      // jaw/eyelid controls at both levels. Eye darting remains a near-only detail.
      rig.setFace({ LeftUpperLidClosed: c, RightUpperLidClosed: c, JawDrop: talk });
      if (near) {
        if (this.t > (this.dartT || 0)) { this.dartT = this.t + .6 + this.R() * 2; this.dy = (this.R() - .5) * .16; this.dp = (this.R() - .5) * .07; }
        this.ey = damp(this.ey || 0, this.dy, 30, dt); this.ep = damp(this.ep || 0, this.dp, 30, dt);
        for (const s of ['.L', '.R']) rig.faceQ.set(rig.bi['eye' + s], rotY(this.ey).multiply(rotX(-this.ep)));
      }
    } else {
      // Do not leave a previous near-LOD jaw/eye correction on a far skeleton.
      rig.setFace({});
    }
    if (this.lod < 2) applyCoSpeechBody(rig, this.speechBody.state, { motion: g > .05, armPriority: g > .05 });
    else this.speechBody.reset();
    rig.compute(); let lo = 9; for (const s of ['L', 'R']) { const y = _v.set(0, -rig.ankleH, .03).applyQuaternion(rig.q[MID['foot' + s]]).add(rig.wp[rig.bi['foot.' + s]]).y; lo = Math.min(lo, y); } const e = lo - this.pos.y; if (e < 0 || run < .5) { rig.pelvisPos.y -= Math.min(e, .05); rig.compute(); }
    if (near) { const sp = this.stance ??= { L: 1, R: 1 }; sp.L = F.foot[0]; sp.R = F.foot[1]; if (this.hit < 1.15) sp.L = sp.R = 1; this.feet.solve(sp, this.pos.y, dt); this._angles(); this.skin.joints(this.p, rig); rig.compute(); this.soft.update(dt); if (this.hair) { if (!this.hairOn) { this.hair.reset(); this.hairOn = true; } this.hair.update(dt, crowd.wind, 0); } }
    else { this.hairOn = false; if (this.b.hair) this._rigidHair(); }
    this.head ??= V3(); this.head.copy(rig.wp[rig.bi.head]); this._upload(); this.base.copy(this.pos); this.group.matrix.identity(); return true;
  }
  _angles() { const { rig, p } = this, d = (k, n) => V3().copy(rig.dir[k]).applyQuaternion(rig.q[MID[n]]); for (const s of ['L', 'R']) { p['elF' + s] = d('ua' + s, 'uarm' + s).angleTo(d('fa' + s, 'farm' + s)); p['knF' + s] = d('th' + s, 'thigh' + s).angleTo(d('sh' + s, 'shin' + s)); const t = d('th' + s, 'thigh' + s).applyQuaternion(_q.copy(rig.q[0]).invert()); p['hipF' + s] = Math.atan2(t.z, -t.y); p['shF' + s] = 0; } }
  _rigidHair() { const { rig } = this, h = rig.bi.head, b0 = rig.bi.hair_0_0, n = this.b.hair.chains.length * 5, H = this.b.model.heads; for (let i = 0; i < n; i++) { rig.wq[b0 + i].copy(rig.wq[h]); rig.wp[b0 + i].copy(H[b0 + i]).sub(H[h]).applyQuaternion(rig.wq[h]).add(rig.wp[h]); } }
  _upload() { const { rig } = this, { heads } = this.b.model, M = this.b.skeleton.boneMatrices; for (let b = 0; b < rig.n; b++) { const { x, y, z, w } = rig.wq[b], p = rig.wp[b], h = heads[b], o = b * 16; const a = 1 - 2 * (y * y + z * z), c = 2 * (x * y - z * w), d = 2 * (x * z + y * w), e = 2 * (x * y + z * w), f = 1 - 2 * (x * x + z * z), g = 2 * (y * z - x * w), i = 2 * (x * z - y * w), j = 2 * (y * z + x * w), k = 1 - 2 * (x * x + y * y); M[o] = a; M[o + 1] = e; M[o + 2] = i; M[o + 4] = c; M[o + 5] = f; M[o + 6] = j; M[o + 8] = d; M[o + 9] = g; M[o + 10] = k; M[o + 12] = p.x - (a * h.x + c * h.y + d * h.z); M[o + 13] = p.y - (e * h.x + f * h.y + g * h.z); M[o + 14] = p.z - (i * h.x + j * h.y + k * h.z); M[o + 15] = 1; } this.b.skeleton.boneTexture.needsUpdate = true; }
  setLod(l) { if (l === this.lod) return; this.lod = l; this.acc = 9; if (l === 2) this.speechBody.reset(); this.b.lods.forEach((L, i) => { for (const m of L) m.visible = i === l; }); this.feet.reset(); }
}
void THREE; void O;
