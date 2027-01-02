// Owns every physics module and blends them into one pose: input -> movement -> gait -> balance -> IK -> ragdoll -> soft tissue, hair, cloth.
import * as THREE from 'three';
import { V3, Q4, clamp, lerp, damp, ss, DEG, rotY, angDiff } from '../core/math.js';
import { Rig, neutralPose, lerpPose, POSE_KEYS, MID, MAJOR } from '../human/Rig.js';
import { MovementPhysics } from './MovementPhysics.js';
import { sampleWalk, WALK } from './ProceduralWalking.js';
import { sampleRun, RUN } from './ProceduralRunning.js';
import { FootIK } from './FootIK.js';
import { HandIK } from './HandIK.js';
import { BalanceController } from './BalanceController.js';
import { JumpSystem } from './JumpSystem.js';
import { MuscleController } from './MuscleController.js';
import { SkinDeformation } from './SkinDeformation.js';
import { BodyPhysics } from './BodyPhysics.js';
import { RagdollSystem } from './RagdollSystem.js';
import { HairPhysics } from './HairPhysics.js';
import { ClothPhysics, CpuSkin } from './ClothPhysics.js';
import { AccessoryPhysics } from './AccessoryPhysics.js';
import { WaterPhysics } from './WaterPhysics.js';
import { InteractionPhysics } from './InteractionPhysics.js';
import { MotionController } from './MotionController.js';
import { CombatSystem } from './CombatSystem.js';
import { FacialAnimation, DEFAULT_SPEECH_TEXT } from '../human/FacialAnimation.js';
import { BiomechanicsController } from '../human/Biomechanics.js';
import { CoSpeechBody, applyCoSpeechBody } from '../human/CoSpeechBody.js';

const D = o => { const p = neutralPose(); for (const k in o) p[k] = /curl|thumb|^p[xyz]$/.test(k) ? o[k] : o[k] * DEG; return p; }, LR = o => { const r = {}; for (const k in o) { r[k + 'L'] = o[k]; r[k + 'R'] = o[k]; } return r; };
const GETUP = {
  prone: [[.0, D({ pP: 86, ...LR({ shF: 40, shA: 45, elF: 125, hipF: 0, knF: 6, anF: -35 }), hdP: -20 })], [.55, D({ pP: 80, chP: -14, ...LR({ shF: 62, shA: 32, elF: 95, wrF: -40, hipF: 8, knF: 20, anF: -30 }), hdP: -25 })], [1.15, D({ pP: 58, spP: 4, ...LR({ shF: 88, shA: 12, elF: 14, wrF: -60, hipF: 72, knF: 96, anF: -35 }), hdP: -25 })], [1.75, D({ pP: 24, spP: 6, chP: 6, shFL: 40, elFL: 50, shFR: 25, elFR: 30, hipFL: 104, knFL: 98, anFL: 12, hipFR: 8, knFR: 96, anFR: -30, toFR: 40 })], [2.35, D({ pP: 26, spP: 6, ...LR({ hipF: 62, knF: 70, anF: 18, shF: 20, elF: 35 }) })], [2.95, neutralPose()]],
  supine: [[.0, D({ pP: -84, ...LR({ shF: -5, shA: 35, elF: 30, hipF: 12, knF: 20 }) })], [.55, D({ pP: -66, chP: 14, spP: 10, nkP: 20, ...LR({ shF: -22, shA: 38, elF: 62, hipF: 48, knF: 82, anF: 0 }) })], [1.15, D({ pP: -14, chP: 24, spP: 20, ...LR({ shF: -34, shA: 24, elF: 18, wrF: -50, hipF: 86, knF: 100, anF: 8 }) })], [1.8, D({ pP: 42, chP: 10, spP: 14, hdP: -25, ...LR({ shF: 78, shA: 14, elF: 18, hipF: 118, knF: 132, anF: 30, hipA: 9 }) })], [2.4, D({ pP: 30, spP: 6, ...LR({ hipF: 66, knF: 74, anF: 20, shF: 20, elF: 35 }) })], [3.0, neutralPose()]] };

export class HumanController {
  constructor(model, col, scene) {
    this.model = model; this.col = col; this.rig = new Rig(model); this.speech = new FacialAnimation(model, this.rig, { seed: model.state?.seed ?? 1 }); this.coSpeech = new CoSpeechBody({ seed: model.state?.seed ?? 1 }); this.biomechanics = new BiomechanicsController({ enabled: false }).attach(this.rig); this.faceControls = this.speech.params; this.move = new MovementPhysics(col); this.feet = new FootIK(this.rig, col); this.hands = new HandIK(this.rig); this.balance = new BalanceController(this.rig); this.jump = new JumpSystem(); this.muscles = new MuscleController(); this.skinDef = new SkinDeformation(model); this.body = new BodyPhysics(this.rig); this.ragdoll = new RagdollSystem(col, this.rig); this.skin = new CpuSkin(model, this.rig); this.speech.skin = this.skin; this.hair = new HairPhysics(model, this.rig); this.cloth = new ClothPhysics(model, this.rig, this.skin); this.acc = new AccessoryPhysics(model, this.rig, this.skin); this.water = new WaterPhysics(); this.interact = new InteractionPhysics(col, scene);
    this.input = { x: 0, z: 0, run: false, jump: false }; this.wish = V3(); this.state = 'ground'; this.phase = 0; this.speed = 0; this.time = 0; this.pose = neutralPose(); this.P = neutralPose(); this.posePreset = null; this.stance = { L: 1, R: 1 }; this.wind = V3(); this.windBase = 0; this.windDir = .6; this.face = { smile: 0, serious: 0, raise: 0, blink: true, gaze: true, talk: false, speechRate: 1 }; this.blend = null; this.mass = 70; this.muscleTone = .35; this.camYaw = 0; this.look = null; this.acc2 = 0; this.shift = 0; this.root = null; this.flinch = 0; this.autoRecover = true;
  }
  /** switch from generated movement to the converted motion-capture clips */
  attachMotion(lib) { this.motion = new MotionController(this, lib); this.combat = new CombatSystem(this, this.interact.scene); }
  /** Text/phoneme preview without changing the existing face interface. An AudioElement
   * can be supplied as options.audio; its currentTime then drives the viseme clock. */
  speak(text = DEFAULT_SPEECH_TEXT, options = {}) {
    this.face.talk = text || true; this.face.speechRate = options.rate ?? this.face.speechRate ?? 1;
    this.coSpeech?.reset();
    this.speech.setText(text || DEFAULT_SPEECH_TEXT, { ...options, rate: this.face.speechRate, manual: true, autoDemo: false });
    return this.speech;
  }
  stopSpeaking() { this.face.talk = false; this.speech.stop(); }
  setFaceParameters(patch) { this.speech.setParameters(patch); this.faceControls = this.speech.params; return this.faceControls; }
  /** Opt in to anatomical layers without changing the default animation path.
   * `enabled` controls the whole controller; each layer can be enabled separately.
   * Motion and hand IK always take priority over these layers. */
  configureBiomechanics(options = {}) {
    const c = this.biomechanics;
    if (options.enabled !== undefined) c.setEnabled(options.enabled);
    const layers = { rhythm: 'shoulderRhythm', scapulohumeral: 'shoulderRhythm', cervical: 'cervical', cervicalDistribution: 'cervical', digital: 'digital', fingerCascades: 'digital', vor: 'vor', softStops: 'softStops' };
    for (const [key, layer] of Object.entries(layers)) if (options[key] !== undefined) c.setLayer(layer, options[key]);
    if (options.strictBoneLock !== undefined) c.setStrictBoneLock(options.strictBoneLock);
    c.attach(this.rig); return c;
  }
  setBiomechanicsEnabled(enabled) { this.biomechanics.setEnabled(enabled); return this.biomechanics.enabled; }
  setBiomechanicsLayer(name, enabled) { this.biomechanics.setLayer(name, enabled); return this.biomechanics; }
  getBiomechanicsReport() { return this.biomechanics.getReport(this.rig); }
  setSpeechAnalysis(input, options = {}) { this.face.talk = true; this.coSpeech?.reset(); return this.speech.setSpeechAnalysis(input, options); }
  setProsody(patch = null) { return this.speech.setProsody(patch); }
  setBeatPulses(beats = []) { return this.speech.setBeatPulses(beats); }
  consumeSpeechCues() { return this.speech.consumeSpeechCues(); }
  getSpeechSnapshot() { return { ...this.speech.snapshot(), director: this.speech.director?.snapshot(), body: this.coSpeech?.snapshot() }; }
  // Emotion hooks deliberately sit beside, not inside, the talking API.
  setEmotion(name, intensity = 1, options = {}) { this.speech.setEmotion(name, intensity, options); return this.speech.emotionState; }
  setEmotions(primary, secondary, blend = .5, intensity = 1, options = {}) { this.speech.setEmotions(primary, secondary, blend, intensity, options); return this.speech.emotionState; }
  setVAD(valence, arousal, dominance, options = {}) { this.speech.setVAD(valence, arousal, dominance, options); return this.speech.emotionState; }
  setEmotionOverrides(patch) { return this.speech.setEmotionOverrides(patch); }
  setMicroExpressions(enabled) { return this.speech.setMicroExpressions(enabled); }
  setAudioMetrics(energy, pitch) { return this.speech.setAudioMetrics(energy, pitch); }
  enableAudioEmotion(enabled) { return this.speech.enableAudioEmotion(enabled); }
  getEmotionSnapshot() { return this.speech.emotions.snapshot(); }
  /** call after every shape / outfit change */
  rebuild(s) { this.s = s; this.motion?.setIdleSeed?.(s.seed); this.speech?.setSeed(s.seed); this.coSpeech?.setSeed(s.seed).reset(); this.headUp = undefined; this.rig.rebind(); this.motion?.rebind(); this._qn = null; this.mass = this.model.volume() * (1.005 + (s.muscle - s.weight) * .03); this.fem = 1 - s.gender; if (this.ragdoll.active) { this.ragdoll.stop(); this.setState('ground'); } this.ragdoll.build(this.mass); this.move.resize(this.model.heightM, this.mass); this.body.configure(s); this.body.reset(); this.feet.reset(); this._pose(1 / 60); this.rig.commit(); this.skin.update(); this.hair.setup(); this.cloth.setup(); this.acc.setup(s); this._reset = true; this._secondary(1 / 60); }
  setState(s) { if (s === this.state) return; const from = this.state; this.state = s; if (s === 'ground' && from !== 'air') { this.feet.reset(); } if (from === 'climb' || from === 'swim' || from === 'enter' || from === 'drive') this._startBlend(.35); if (s === 'swim' || s === 'climb' || s === 'enter') { this.interact.release(); this._startBlend(.35); this.feet.reset(); } }
  _startBlend(t) { this.blend = { t: 0, T: t, q: this.rig.q.map(q => q.clone()), p: this.rig.pelvisPos.clone(), o: this.move.pos.clone() }; }
  rootAt(p, yaw) { this.root = { p, q: rotY(yaw) }; }
  teleport(p, yaw = 0) { this.motion?.reset(); if (this.ragdoll.active) this.ragdoll.stop(); if (this.interact.vehicle) { this.interact.vehicle.open = false; this.interact.vehicle = null; } this.interact.release(); this.hands.release(); for (const s of ['L', 'R']) this.hands.h[s].w = 0; this.state = 'ground'; this.blend = null; this.seq = null; this.auto = null; this.interact.prompt = ''; this.move.teleport(p, yaw); this.feet.reset(); this.ragdoll.fresh = true; this.phase = 0; this.speed = 0; this.jump.t = -1; this.jump.land = 0; this.balance.lean.reset(V3()); this.balance.hit.reset(V3()); this.balance.stagger = 0; this.balance.push.set(0, 0, 0); this._reset = true; }

  // ------------------------------------------------------------ external forces
  push(J, height = 1, seg = 'chest') { this.flinch = 1; if (this.state === 'ragdoll') { this.ragdoll.hit(seg, J); return 'ragdoll'; } if (this.motion?.path || this.motion?.preview) return 'ignored'; if (this.state !== 'ground' && this.state !== 'air') return 'ignored'; const r = this.state === 'air' ? (J.length() / this.mass > .7 ? 'fall' : 'lean') : this.balance.impulse(J, this.mass, height); if (r === 'fall') this.fall(J, seg); else if (r === 'step' && this.motion?.weapon === 'fight') { this.motion.act = null; this.motion.play('hit'); } return r; }
  fall(J = null, seg = 'chest') { if (this.state === 'ragdoll' || this.state === 'drive' || this.state === 'enter') return; this.motion?.reset(); if (this.motion) this.motion.preview = null; this.interact.release(); this.hands.release(); this.balance.last = 'Falling'; const v = this.move.vel.clone(); if (this.move.grounded) v.y = 0; this.ragdoll.start(v, J, seg); this.state = 'ragdoll'; this.blend = null; }
  _impacts() { let best = null; for (const k of this.col.impacts) { const s = k.a?.segment ? k.a : k.b?.segment ? k.b : null, e = (s === k.a ? k.b : k.a)?.entry; if (!s || !e || e === this.interact.held || k.J < 6) continue; if (!best || k.J > best.J) best = { J: k.J, seg: s.segment, e }; } if (!best) return; if (this.state === 'ragdoll') return; if (this.time - (best.e.lastHit ?? -9) < .4) return; best.e.lastHit = this.time; const S = this.ragdoll.seg[best.seg], o = best.e.body.translation(), d = V3(S.p.x - o.x, 0, S.p.z - o.z).normalize(); const m = best.e.body.mass(), v = best.e.preV ? best.e.preV.length() : 3; const J = d.multiplyScalar(Math.min(m * v * 1.35, 420)); this.push(J, (S.p.y - this.move.pos.y) / this.model.heightM, best.seg); this.lastImpact = { J: J.length(), seg: best.seg }; }

  // ------------------------------------------------------------ fixed step
  step(dt) {
    this.time += dt; const m = this.move, i = this.input; for (const e of this.col.bodies) if (!e.heavy) (e.preV ??= V3()).copy(e.body.linvel());
    if (this.auto) { this.auto.t -= dt; if (this.auto.t <= 0) this.auto = null; } const W = this.wish.set(0, 0, 0); if (this.auto) W.copy(this.auto.v); else { const c = Math.cos(this.camYaw), s = Math.sin(this.camYaw), l = Math.min(1, Math.hypot(i.x, i.z)); if (l > .05) { const n = Math.hypot(i.x, i.z); W.set((s * i.z - c * i.x) / n, 0, (c * i.z + s * i.x) / n).multiplyScalar(l); const sp = i.run ? 5.6 : i.walk ? 1.35 : 1.45; W.multiplyScalar(sp * (this.model.heightM / 1.75)); } }
    this.depth = Math.max(0, this.water.depth(m.pos)); const H = this.model.heightM; this.faceYaw = this.auto?.face ?? null;
    if (this.down > 0 && this.state === 'act' && !this.motion.path) { this.down -= dt; if (this.down <= 0) { this.gk = 'prone'; this._startBlend(.7); this.gt = 0; this.gp = this.rig.pelvisPos.clone(); this.glock = null; const hd = V3().subVectors(this.rig.wp[this.rig.bi.head], this.rig.pelvisPos); m.yaw = Math.atan2(hd.x, hd.z); this.state = 'getup'; this.balance.last = 'Getting up'; } }
    switch (this.state) {
      case 'ground': case 'air': {
        const M = this.motion?.on ? this.motion : null; if (M) { this.combat.step(dt); if (M.preview) { W.set(0, 0, 0); i.jump = false; } if (M.strafe && !this.auto && (W.lengthSq() > .02 || this.combat.aiming || M.act)) { this.faceYaw = this.camYaw; if (Math.abs(angDiff(Math.atan2(W.x, W.z), this.camYaw)) > 1.9) W.clampLength(0, 1.5); } if (M.crouch) W.clampLength(0, 1.35 * H / 1.75);
          if (M.stepRoot(dt)) { this.interact.step(this, dt); this.jump.update(dt, m); this.state = m.grounded ? 'ground' : 'air'; if (this.depth > H * .74) this.setState('swim'); break; } if (M.act) W.multiplyScalar(M.act.def.upper ? .7 : .08); const v = Math.hypot(m.vel.x, m.vel.z), w = W.length(); if (this.state === 'ground' && !M.act && !M.strafe && !M.crouch && !this.interact.held && this.balance.stagger <= 0 && m.surface !== 'ice' && m.slope < 8) { if (w > .5 && v > .8 && v < 2.4 && Math.abs(angDiff(Math.atan2(W.x, W.z), m.yaw)) > 2.7) M.play('turn'); else if (w < .05 && v > 3.9 && !this.auto) M.play('stop'); }
          if (i.jump && !this._j && this.interact.leap(this)) { this._j = true; break; } }
        if (this.balance.stagger > 0) W.multiplyScalar(.3).add(this.balance.push); this.balance.push.multiplyScalar(Math.exp(-2.6 * dt)); if (this.interact.pull) W.clampLength(0, .75); if (this.pushLean > .3) W.clampLength(0, 1.0); W.multiplyScalar(1 - .62 * clamp(this.depth / (H * .7)));
        if (i.jump && !this._j && this.depth < .6) this.jump.request(m); this._j = i.jump; if (this.jump.land > .3 && this.jump.landV > 5) W.multiplyScalar(.35); this.interact.step(this, dt); m.step(dt, W, { faceYaw: this.faceYaw, turn: !this.interact.pull && this.balance.stagger <= 0 }); const hitV = m.justLanded ? -m.impactV : 0; this.jump.update(dt, m); if (this.jump.landV > (M ? 11.5 : 9.2) && this.jump.land > .9) { this.jump.landV = 0; this.fall(V3(Math.sin(m.yaw), 0, Math.cos(m.yaw)).multiplyScalar(this.mass * .9)); break; } this.state = m.grounded ? 'ground' : 'air'; if (M && hitV > 0 && m.grounded) { const f = Math.hypot(m.vel.x, m.vel.z); if (hitV > 5.6 && f > 1.6) M.play('roll'); else if (hitV > 6.6) M.play('land'); else if (hitV > 1.6) M.land = { t: M.jumpT[1], w: clamp(hitV / 3.6, .3, 1) }; } if (this.depth > H * .74) this.setState('swim'); break; }
      case 'act': this.motion.stepPath(dt); this.combat.step(dt); this.interact.step(this, dt); break;
      case 'swim': { const w = this.water.at(m.pos), g = this.col.ground(m.pos, .3, 3), v = m.vel; if (!w) { this.setState('ground'); break; } const sp = Math.min(1.35 * (i.run ? 1.4 : 1), W.length()), f = V3(W.x, 0, W.z).setLength(sp || 0); { const c = 1.0 + .95 * Math.hypot(v.x, v.z); v.x = damp(v.x, f.x || 0, c, dt); v.z = damp(v.z, f.z || 0, c, dt); } /* drag grows with speed, so a dive glides out */ this.swimK = damp(this.swimK || 0, clamp(Math.hypot(v.x, v.z) / .8), 3, dt); 
        // upright, the mouth stays a hand's breadth above the surface: the height of the head in the treading pose is learnt for this very body. The crawl lies lower
        const tread = 1 - ss(.10, .7, this.swimK); if (tread > .9 && this.rig.wp[this.rig.bi.head]) { const r = this.rig.wp[this.rig.bi.head].y - m.pos.y; this.headUp = damp(this.headUp ?? H * .875 - .08, clamp(r, H * .6, H * .98), 1.1, dt); } const floatY = w.level + lerp(-H * .875, .085 - (this.headUp ?? H * .875 - .08), tread) + Math.sin(this.time * 2.1) * lerp(.025, .012, tread);
        if (tread > .6 && (this.scull = (this.scull || 0) - dt) < 0) { this.scull = .55 + Math.random() * .35; const b = this.rig.wp[this.rig.bi[Math.random() < .5 ? 'wrist.L' : 'wrist.R']]; this.water.ripple(V3(b.x, w.level, b.z), .16); } // sculling hands
        v.y += ((floatY - m.pos.y) * 9 - v.y * 4.2) * dt; const D3 = { x: v.x * dt, y: v.y * dt, z: v.z * dt }; m.ctrl.computeColliderMovement(m.collider, D3, 0, (0xffff << 16 | 17) >>> 0); const mv = m.ctrl.computedMovement(); m.pos.x += mv.x; m.pos.y += mv.y; m.pos.z += mv.z; if (sp > .1) { const e = angDiff(Math.atan2(W.x, W.z), m.yaw); m.yaw += clamp(e * 4, -3, 3) * dt; } m.place(); if (g && w.level - g.point.y < H * .68) { m.vel.y = 0; m.pos.y = Math.max(m.pos.y, g.point.y); this.setState('ground'); } if (Math.hypot(v.x, v.z) > .3) this.water.ripple(V3(m.pos.x, w.level, m.pos.z), .5); this.interact.step(this, dt); break; }
      case 'climb': this.interact.prompt = ''; this.interact.climb(this, dt); if (this.state !== 'climb') break; if (i.jump && !this._j) { this.hands.release(); m.teleport(V3(this.rig.pelvisPos.x, Math.max(0, this.rig.pelvisPos.y - this.rig.standY), this.rig.pelvisPos.z + .12), m.yaw); m.grounded = false; m.launched = .2; m.vel.set(0, .6, 1.2); this.setState('air'); } this._j = i.jump; break;
      case 'enter': case 'drive': this._sequence(dt); this.interact.step(this, dt); break;
      case 'ragdoll': { const w = this.water.ragdoll(this.ragdoll, dt); const f = this.ragdoll.time < .5 ? .75 : this.ragdoll.time < 1.1 ? .45 : .2; if (this.ragdoll.time < 1.0) for (const s of ['L', 'R']) { this.P['shF' + s] = damp(this.P['shF' + s], 55 * DEG, 8, dt); this.P['elF' + s] = damp(this.P['elF' + s], 45 * DEG, 8, dt); this.P['shA' + s] = damp(this.P['shA' + s], 30 * DEG, 8, dt); } else lerpPose(this.P, RELAX, 1 - Math.exp(-4 * dt)); this.muscles.drive(this.ragdoll.joints, this.P, this.muscleTone * f * 2 * (this.limp ? .02 : 1)); this.ragdoll.update(dt); this.interact.step(this, dt); if (this.autoRecover && !w && this.ragdoll.still > .55 && this.ragdoll.time > 1.2) this.recover(); if (w && this.autoRecover && this.ragdoll.time > 1.6) { this.ragdoll.read(); this.rig.compute(); this._startBlend(.8); const b = this.blend, p = this.rig.pelvisPos; m.pos.set(p.x, p.y - H * .53, p.z); m.vel.set(0, 0, 0); this.ragdoll.stop(); this.state = 'swim'; this.blend = b; } break; }
      case 'getup': { this.gt += dt; const K = GETUP[this.gk], end = K[K.length - 1][0]; if (this.gt >= end) { const f = this._feetMid(); m.teleport(V3(f.x, f.y, f.z), m.yaw); this._startBlend(.25); this.state = 'ground'; this.feet.reset(); this.balance.last = 'Recovered'; } break; }
    }
    { const p = this.state === 'ragdoll' ? this.rig.pelvisPos : m.pos, dp = this.water.depth(p), q = this._lp ??= p.clone(), sp = q.distanceTo(p) / dt; if (dp > .12 && (this._dp ?? 9) <= .12 && sp < 30) this.water.entry(V3(p.x, -.3, p.z), this.state === 'act' ? 6 : Math.max(Math.abs(p.y - q.y) / dt * 1.4, sp * .45)); this._dp = dp; q.copy(p); }
    if (this.state !== 'ragdoll') this.ragdoll.follow(dt); this.water.bodies(this.col.bodies, dt); this.col.step(dt); if (this.state !== 'enter' && this.state !== 'drive' && this.state !== 'act' && this.state !== 'climb') this._impacts(); if (this.ragdoll.active) this.ragdoll.read();
    this.throwT = Math.max(0, (this.throwT || 0) - dt); this.flinch = Math.max(0, this.flinch - dt * 1.4);
  }
  recover() { if (!this.ragdoll.active) return; this.ragdoll.read(); this.rig.compute(); const up = V3(0, 0, 1).applyQuaternion(this.rig.q[2]), hd = V3().subVectors(this.rig.wp[this.rig.bi.head], this.rig.pelvisPos); hd.y = 0; this.gk = up.y < 0 ? 'prone' : 'supine'; if (this.gk === 'supine') hd.negate(); if (hd.lengthSq() < .01) hd.copy(V3(0, 0, 1).applyQuaternion(this.rig.q[0])).setY(0); this.move.yaw = Math.atan2(hd.x, hd.z); if (this.motion?.on && this.gk === 'supine') { this.ragdoll.stop(); this._riseUp(); return; } this._startBlend(.6); this.gt = 0; this.gp = this.rig.pelvisPos.clone(); this.glock = null; this.ragdoll.stop(); this.state = 'getup'; this.balance.last = 'Getting up'; }
  /** lying on the back -> the captured get-up, turned so that head and feet match the way the body came to rest */
  _riseUp() { const M = this.motion, c = M.lib.get('Getting Up'), from = .30, f = M.lib.sample(c, c.duration * from, M.C, { loop: false, drift: false }), up = V3(0, 1, 0).applyQuaternion(f.q[1]), hd = V3().subVectors(this.rig.wp[this.rig.bi.head], this.rig.pelvisPos); const yaw = Math.atan2(hd.x, hd.z) - Math.atan2(up.x, up.z); const g = this.col.ground(this.rig.pelvisPos, .6, 2)?.point.y ?? 0; this.balance.last = 'Getting up'; const a = f.hip.clone(), b = M.lib.sample(c, c.duration * .86, M.C, { loop: false, drift: false }).hip.clone(), P = this.rig.pelvisPos, d = b.clone().sub(a).multiplyScalar(M.ret.k).applyQuaternion(rotY(yaw)); M.go('Getting Up', { yaw, from, until: .86, rate: 2.1, fade: .55, to: V3(P.x + d.x, g + M.ret.hipY(b.y), P.z + d.z), y: [0, .25], done: p => { const F = this._feetMid(); this.move.teleport(V3(F.x, g, F.z), yaw + c.turn * .55 + .0); this._startBlend(.4); this.state = 'ground'; this.feet.reset(); this.balance.last = 'Recovered'; } }); }
  /** knocked out: play the fall, stay down, then get up again */
  knockOut(stay = 2.2) { const M = this.motion; if (!M || this.state !== 'ground' || M.path) return; this.interact.release(); const yaw = this.move.yaw; M.go('Dying', { yaw, rate: 1.1, until: .82, done: () => { this.down = stay; } }); }
  _feetMid() { const a = this._sole('L'), b = this._sole('R'); return V3((a.x + b.x) / 2, Math.min(a.y, b.y), (a.z + b.z) / 2); }
  _sole(s) { const r = this.rig; return V3(0, -r.ankleH, .03).applyQuaternion(r.q[MID['foot' + s]]).add(r.wp[r.bi['foot.' + s]]); }
  _sequence(dt) { const m = this.move, I = this.interact, c = I.vehicle || I.w.car, q = this.seq; if (this.state === 'drive') { this.root = null; m.pos.copy(I.doorPoint(c)); m.vel.copy(c.body.linvel()); m.place(); return; } q.t += dt; const yawC = Math.atan2(V3(0, 0, 1).applyQuaternion(c.mesh.quaternion).x, V3(0, 0, 1).applyQuaternion(c.mesh.quaternion).z);
    if (q.k === 'approach') { const d = (this.motion?.on ? I.boardPoint(this, c, yawC) : I.doorPoint(c)).sub(m.pos).setY(0), l = d.length(); if (l > .12 && q.t < 5) { m.step(dt, d.normalize().multiplyScalar(Math.min(1.4, l * 3 + .3)), {}); } else { m.step(dt, V3(), { faceYaw: yawC - Math.PI / 2 }); if (Math.abs(angDiff(yawC - Math.PI / 2, m.yaw)) < .12) { if (this.motion?.on) { I.board(this, c, yawC); return; } q.k = 'open'; q.t = 0; } } }
    else if (q.k === 'open') { m.step(dt, V3(), { faceYaw: yawC - Math.PI / 2 }); this.hands.reach('L', V3(.90, .22, -.32).applyQuaternion(c.mesh.quaternion).add(c.mesh.position), { speed: 12, curl: .7 }); if (q.t > .35) c.open = true; if (q.t > .85) { this.hands.release(); q.k = 'in'; q.t = 0; q.from = m.pos.clone(); q.yaw = m.yaw; this._startBlend(.3); } }
    else if (q.k === 'in') { if (q.t > .95) c.open = false; if (q.t > 1.25) { this.state = 'drive'; this.seq = null; } } else if (q.k === 'out') { if (Math.abs(c.speed || 0) > 1.2) { q.t = 0; return; } c.open = true; if (q.t > 1.45) { c.open = false; I.vehicle = null; m.teleport(I.doorPoint(c).setY(.02), yawC + Math.PI / 2); this.seq = null; this.hands.release(); this.setState('ground'); } } }

  // ------------------------------------------------------------ pose synthesis (once per rendered frame)
  _pose(dt) {
    const { rig, move: m } = this, p = this.pose, N = this._n ??= neutralPose(), fem = this.fem ?? 0; let rootP = m.pos, rootQ = rotY(m.yaw); this.stance.L = this.stance.R = 1; let fit = true, planted = true; rig.curl = null;
    if (this.state === 'ragdoll') { this.biomechanics.setPriority(true); rig.compute(); rig.curl = { L: [.35, .3], R: [.35, .3] }; rig.compute(); return; }
    { const u = this._useMotion(); if (u !== this._um && this._um !== undefined && !this.blend) this._startBlend(.3); this._um = u; this.biomechanics.setPriority(!!u); if (u) return this._poseMotion(dt); if (this.combat) this.combat.pose(null); }
    Object.assign(p, N);
    if (this.state === 'ground' || this.state === 'air' || this.state === 'enter' && (this.seq?.k === 'approach' || this.seq?.k === 'open')) {
      const v = Math.hypot(m.vel.x, m.vel.z), dir = Math.cos(angDiff(Math.atan2(m.vel.x, m.vel.z), m.yaw)), slip = m.surface === 'ice'; this.speed = damp(this.speed, slip && this.wish.lengthSq() < .05 ? 0 : v, 12, dt); const sp = this.speed, hK = this.model.heightM / 1.75, g = ss(.08, .55, sp), r = ss(2.0, 3.1, sp); const stride = lerp(WALK.strideLen(sp / hK), RUN.strideLen(sp / hK), r) * hK * (1 - m.slope / 90 * .4); this.phase = (this.phase + (dir < -.2 ? -1 : 1) * sp / stride * dt * (slip ? .7 : 1) + 1) % 1;
      this._idle(p, 1 - g, dt); if (g > .01) { const w = sampleWalk({ ...N }, this.phase, sp / hK, fem); if (r > .01) { const q = sampleRun({ ...N }, this.phase, sp); lerpPose(w, q, r); w.flight = q.flight * r; } lerpPose(p, w, g); p.flight = (w.flight || 0) * g; const st = lerp(WALK.stance, RUN.stance, r); for (const [s, o] of [['L', 0], ['R', .5]]) { const t = (this.phase + o) % 1; this.stance[s] = t < st - .04 || t > .985 ? 1 : 0; if (g < .35) this.stance[s] = Math.max(this.stance[s], 1 - g * 2.5); } }
      if (this.posePreset && g < .5) lerpPose(p, this._merge(this.posePreset), (1 - g * 2) * (this.poseW = damp(this.poseW || 0, 1, 5, dt))); else this.poseW = damp(this.poseW || 0, 0, 6, dt);
      const sl = m.normal, fx = Math.sin(m.yaw), fz = Math.cos(m.yaw), up = -(sl.x * fx + sl.z * fz); if (g > .1) { p.pP += clamp(up * .55, -.16, .3) * g; for (const s of ['L', 'R']) p['knF' + s] += Math.max(0, up) * .2 * g; } if (m.sliding || slip && sp + v > .6) { this.balance.arms = damp(this.balance.arms, .7, 6, dt); }
      if (this.pushLean > .01) { const k = this.pushLean; p.pP += k * .30; p.spP += k * .08; p.hdP -= k * .25; for (const s of ['L', 'R']) p['knF' + s] += k * .12; } if (this.interact.pull) { p.pP += .16; p.chP += .06; p.hdP -= .16; for (const s of ['L', 'R']) { p['knF' + s] += .35; p['hipF' + s] += .22; p['anF' + s] += .12; } } if (this.bend > .01) { const b = clamp(this.bend); p.pP += b * .75; p.spP += b * .25; for (const s of ['L', 'R']) { p['hipF' + s] += b * .95; p['knF' + s] += b * .95; p['anF' + s] += b * .3; } } if (this.throwT > 0) { const k = this.throwT > .25 ? 1 : -1.2; p.chY -= .4 * k; p.spY -= .15 * k; }
      this.body.inertia(p, m); this.balance.apply(p, m.yaw); this.jump.apply(p, m); if (this.state === 'air') { this.stance.L = this.stance.R = 0; planted = false; fit = false; }
      const d = this.depth / this.model.heightM; if (d > .3) for (const s of ['L', 'R']) { p['shA' + s] += ss(.3, .6, d) * 45 * DEG; p['elF' + s] += ss(.3, .6, d) * 30 * DEG; }
    } else if (this.state === 'swim') { fit = planted = false; this.stance.L = this.stance.R = 0; const k = this.swimK || 0, t = this.time; const T = neutralPose(); for (const [s, o] of [['L', 0], ['R', .5]]) { const a = (t * .8 + o) * 6.2832; T['hipF' + s] = (30 + 22 * Math.sin(a)) * DEG; T['knF' + s] = (55 + 30 * Math.sin(a - 1.2)) * DEG; T['hipA' + s] = 14 * DEG; T['anF' + s] = -20 * DEG; const b = t * 3.4; T['shF' + s] = (38 + 10 * Math.sin(b)) * DEG; T['shA' + s] = (52 + 24 * Math.cos(b)) * DEG; T['elF' + s] = 45 * DEG; T['curl' + s] = .1; } T.pP = 8 * DEG; T.hdP = -10 * DEG;
      const F = neutralPose(), ph = this.swimPh = ((this.swimPh || 0) + dt * (.55 + .35 * Math.hypot(m.vel.x, m.vel.z))) % 1; for (const [s, o] of [['L', 0], ['R', .5]]) { const u = (ph + o) % 1, rec = u > .6, w = rec ? (u - .6) / .4 : u / .6; F['shF' + s] = (rec ? lerp(-25, 172, ss(0, 1, w)) : lerp(172, -25, w)) * DEG; F['shA' + s] = (rec ? 18 + 42 * Math.sin(w * Math.PI) : 10 + 12 * Math.sin(w * Math.PI)) * DEG; F['elF' + s] = (rec ? 20 + 75 * Math.sin(w * Math.PI) : 10 + 60 * Math.sin(w * Math.PI)) * DEG; F['curl' + s] = .08; F['thumb' + s] = .1; const kc = Math.sin((ph * 3 + o) * 6.2832); F['hipF' + s] = (2 + 16 * kc) * DEG; F['knF' + s] = (14 - 12 * kc) * DEG; F['anF' + s] = -38 * DEG; } F.pP = 80 * DEG; const roll = Math.sin(ph * 6.2832); F.pY = 0; F.spY = roll * 10 * DEG; F.chY = roll * 14 * DEG; F.nkP = -22 * DEG; F.hdP = -26 * DEG; F.py = this.model.heightM * .335; lerpPose(p, lerpPose(T, F, ss(.15, .85, k)), 1); }
    else if (this.state === 'climb') { fit = planted = false; this.stance.L = this.stance.R = 0; const c = this.interact.cl, M = c.mantle || 0; rootQ = this.root?.q || rootQ; const at = this.root?.p || m.pos; rootP = V3(at.x, at.y - rig.standY, at.z); m.pos.copy(rootP); m.place(); Object.assign(p, D({ pP: 6, chP: 2, hdP: -20, ...LR({ hipA: 22, hipF: 45, knF: 70, curl: .8 }) })); p.pY = clamp(c.vx * .3, -.2, .2); if (c.top > 0) { const k = Math.sin(clamp(M) * Math.PI); p.pP = 42 * DEG * k; for (const s of ['L', 'R']) { p['hipF' + s] = (30 + (s === 'L' ? 70 : 20) * k) * DEG * (1 - ss(.75, 1, M)); p['knF' + s] = (30 + 80 * k) * DEG * (1 - ss(.75, 1, M)); p['hipA' + s] = 6 * DEG; } } }
    else if (this.state === 'drive' || this.state === 'enter') { fit = planted = false; this.stance.L = this.stance.R = 0; const I = this.interact, c = I.vehicle || I.w.car, seat = I.seat(c), Q = c.mesh.quaternion; I.sitPose(p); const u = this.state === 'drive' ? 1 : this.seq.k === 'in' ? ss(0, 1.1, this.seq.t) : 1 - ss(.35, 1.4, this.seq.t); if (u < 1) { const st = neutralPose(), door = I.doorPoint(c), yq = rotY(this.seq.k === 'in' ? this.seq.yaw : Math.atan2(V3(1, 0, 0).applyQuaternion(Q).x, V3(1, 0, 0).applyQuaternion(Q).z)); for (const s of ['L', 'R']) { const lift = Math.sin(clamp(u * 1.25 - (s === 'R' ? .0 : .25)) * Math.PI); st['hipF' + s] += lift * 1.1; st['knF' + s] += lift * 1.3; } lerpPose(st, p, ss(.25, .95, u)); Object.assign(p, st); const a = door.clone().setY(door.y + rig.standY), arc = V3().lerpVectors(a, seat, ss(.1, 1, u)); arc.y += Math.sin(u * Math.PI) * .06; rootQ = Q4().slerpQuaternions(yq, Q, ss(.0, .85, u)); rootP = arc.sub(V3(0, rig.standY, 0).applyQuaternion(rootQ)); } else { rootQ = Q.clone(); rootP = seat.clone().sub(V3(0, rig.standY, 0).applyQuaternion(Q)); } if (u > .85) for (const s of ['L', 'R']) this.hands.reach(s, I.wheelGrip(s), { speed: 14, curl: .9 }); else if (this.state === 'enter') this.hands.release(); p.chY += -(c.steer || 0) * .1; p.hdY -= -(c.steer || 0) * .5; }
    else if (this.state === 'getup') { planted = false; const K = GETUP[this.gk]; let i = 0; while (i < K.length - 2 && this.gt > K[i + 1][0]) i++; const [t0, a] = K[i], [t1, b] = K[i + 1]; lerpPose(Object.assign(p, a), b, ss(t0, t1, this.gt)); rootP = V3(this.gp.x, (this.col.ground(this.gp, .5, 2)?.point.y ?? 0), this.gp.z); }
    this.skinDef.update(dt, this.muscles, this.s || { muscle: .5, weight: .5 }); this.skinDef.apply(p); this._gaze(p, dt);
    this._faceUnits(dt, p);
    this.biomechanics.applyPose(p, rig, dt, { motion: !!this._um, ik: this._handIKPriority(), emotion: this.speech?.emotions?.state, speechEnergy: this.speech?.state.energy || 0 });
    this.biomechanics.guardPose(p); rig.setFromPose(p, rootP, rootQ);
    applyCoSpeechBody(rig, this.coSpeech?.state, { motion: !!this._um, ik: this._handIKPriority(), armPriority: this._coSpeechArmPriority() });
    rig.compute();
    if (fit) { const gy = rootP.y, low = this._lowest(); const err = low - gy; rig.pelvisPos.y -= err - (p.flight || 0) * this.model.heightM * .55 * 1; if (this.state === 'getup') { rig.compute(); if (this.gt > K_LOCK[this.gk]) { const f = this._feetMid(); this.glock ??= f.clone(); rig.pelvisPos.x += this.glock.x - f.x; rig.pelvisPos.z += this.glock.z - f.z; } } rig.compute(); }
    if (this.blend) { const b = this.blend; b.t += dt; const w = 1 - ss(0, b.T, b.t); if (w <= 0) this.blend = null; else { rig.q.forEach((q, i) => q.slerp(b.q[i], w)); rig.pelvisPos.lerp(_bp.copy(b.p).add(m.pos).sub(b.o), w); rig.compute(); } }
    if (planted && !this.blend) this.feet.solve(this.stance, m.pos.y, dt, { mu: m.surface === 'ice' ? .07 : 1 }); else if (this.state !== 'ground') this.feet.reset(); if (planted) rig.compute();
    if (this.state === 'climb' && !(this.interact.cl.top > .15)) { const l = this.interact.cl.limb; for (const s of ['L', 'R']) { const z = this.interact.w.climb.z; this.hands.reach(s, l['H' + s].p.clone().add(V3(0, .0, .035)), { palm: V3(0, -.45, -1), fingers: V3(0, 1, -.35), speed: 26, curl: .75 }); const F = l['F' + s].p, a = V3(F.x, F.y + rig.ankleH, z + .17 + Math.max(0, F.z - z)); rig.ik('leg', s, a, V3(s === 'L' ? -.6 : .6, .25, -1).normalize(), 1); const fq = rotY(Math.PI + (s === 'L' ? .25 : -.25)); rig.q[MID['foot' + s]].copy(fq); rig.q[MID['toe' + s]].copy(fq); } rig.compute(); }
    this._prepareHandIK(); this.hands.solve(dt); copyP(this.P, p); this.skinDef.joints(p, rig); this.muscles.update(dt, p, { speed: this.speed, load: (this.pushLean || 0) * .8 + (this.interact.pull ? .8 : 0) + (this.state === 'climb' ? .7 : 0) + (this.interact.held ? .15 : 0), airborne: this.state === 'air', stance: this.stance }); this.balance.update(dt, this.speed, [this._sole('L'), this._sole('R')]);
  }
  _useMotion() { const M = this.motion, I = this.interact; if (!M?.on) return false; if (M.preview || this.state === 'act') return true; if (this.state === 'enter') return this.seq?.k === 'approach'; if (this.state === 'ground' || this.state === 'air') return !(this.posePreset && this.speed < .4) && !I.pull && !((this.pushLean || 0) > .2) && !((this.bend || 0) > .04); return this.state === 'swim' || this.state === 'climb' || this.state === 'drive'; }
  _handIKPriority() { const h = this.hands?.h; return this.state === 'climb' || !!(h && ['L', 'R'].some(s => h[s].on || h[s].w > .001)); }
  /** Co-speech may accent a breathing idle, but never fight an authored arm pose.
   * Torso/head accents remain independent of hand IK, which solves afterwards. */
  _coSpeechArmPriority(M = this.motion) {
    const motion = M?.on ? M : null, preview = motion?.preview?.c?.name;
    return this._handIKPriority() || this.state !== 'ground' || this.speed > .5 ||
      !!this.posePreset || !!(this.interact?.held || this.interact?.pull || (this.balance?.arms || 0) > .05) ||
      !!(motion && (motion.act || motion.path || motion.crouch || motion.strafe ||
        (preview && preview !== 'Breathing Idle') || (motion.armed && this.combat?.aiming)));
  }
  _prepareHandIK() {
    if (!this._handIKPriority()) return false;
    // Clear independent digit corrections before HandIK's own compute(). The
    // next procedural frame can opt back in; mocap and IK never inherit them.
    this.biomechanics.setPriority(true); this.rig.clearDigitalCurls?.(); if (this.rig.curl) delete this.rig.curl.f;
    return true;
  }
  /** pose from the motion clips, with balance, inertia, breathing and gaze layered on top */
  _poseMotion(dt) {
    const { rig, move: m, motion: M } = this, p = this.pose, v = Math.hypot(m.vel.x, m.vel.z), ground = this.state === 'ground' || this.state === 'enter'; Object.assign(p, this._n ??= neutralPose()); this.speed = damp(this.speed, v, 12, dt); const o = M.frame(dt), f = o.f; if (!this._qn) { rig.setFromPose(this._n, O3, _iq.identity()); this._qn = rig.q.map(q => q.clone().invert()); }
    if (o.add > 0) { if (this.state === 'ground') { this.body.inertia(p, m); if (M.act?.def.root) { p.pP = p.pR = 0; } const sl = m.normal, up = -(sl.x * Math.sin(m.yaw) + sl.z * Math.cos(m.yaw)), g = M.g || 0; p.pP += clamp(up * .45, -.14, .26) * g; this._style(p, g); } this.balance.apply(p, m.yaw); if (this.throwT > 0) { const k = this.throwT > .25 ? 1 : -1.2; p.chY -= .4 * k; p.spY -= .15 * k; } const d = this.depth / this.model.heightM; if (d > .3 && this.state === 'ground') for (const s of ['L', 'R']) { p['shA' + s] += ss(.3, .6, d) * 45 * DEG; p['elF' + s] += ss(.3, .6, d) * 20 * DEG; } }
    this.skinDef.update(dt, this.muscles, this.s || { muscle: .5, weight: .5 }); this.skinDef.apply(p); this.busy = !!(M.act || M.path || M.armed && this.combat.aiming || M.preview && !/Idle|Driving/.test(M.preview.c.name)); this._gaze(p, dt); this._faceUnits(dt, p);
    this.biomechanics.applyPose(p, rig, dt, { motion: true, ik: this._handIKPriority(), emotion: this.speech?.emotions?.state, speechEnergy: this.speech?.state.energy || 0 });
    this.biomechanics.guardPose(p); rig.setFromPose(p, O3, _iq.identity()); const A = this._qa ??= rig.q.map(() => Q4()); rig.q.forEach((q, i) => A[i].copy(q).multiply(this._qn[i])); const inv = _iq.copy(o.q).invert(); M.ret.apply(f, o.p, o.q); rig.q.forEach((q, i) => q.premultiply(_dq.copy(o.q).multiply(A[i]).multiply(inv))); rig.pelvisPos.add(V3(p.px, p.py, p.pz).applyQuaternion(o.q));
    applyCoSpeechBody(rig, this.coSpeech?.state, { motion: true, ik: this._handIKPriority(), armPriority: this._coSpeechArmPriority(M) });
    if (this.balance.arms > .1) for (let i = 0; i < 10; i++) f.curl[i] *= 1 - this.balance.arms * .35; rig.compute();
    const S = f.foot; this.stance.L = o.plant ? S[0] : 0; this.stance.R = o.plant ? S[1] : 0; if (o.floor !== 'none') { const body = M.preview || M.act || this.state === 'act', low = this._lowest(body), gy = o.floor === 'raise' && this.state === 'act' ? (this.col.ground(rig.pelvisPos, .5, 2)?.point.y ?? 0) : o.p.y, e = low - gy; let y = e < 0 ? -e : 0; if (o.floor === 'snap' && e > 0 && (S[0] || S[1])) y = -Math.min(e, .06); this.lift = damp(this.lift || 0, y, e < 0 ? 40 : 14, dt); rig.pelvisPos.y += e < 0 ? Math.max(y, this.lift) : this.lift; rig.compute(); }
    if (this.blend) { const b = this.blend; b.t += dt; const w = 1 - ss(0, b.T, b.t); if (w <= 0) this.blend = null; else { rig.q.forEach((q, i) => q.slerp(b.q[i], w)); rig.pelvisPos.lerp(_bp.copy(b.p).add(m.pos).sub(b.o), w); rig.compute(); } }
    if (o.plant && ground && !this.blend) { this.feet.solve(this.stance, m.pos.y, dt, { mu: m.surface === 'ice' ? .07 : 1 }); rig.compute(); } else this.feet.reset();
    if (this.state === 'climb') this._grips(f, dt); const car = this.interact.vehicle; if (car && (this.state === 'drive' || o.clip === 'Entering Car' || o.clip === 'Exiting Car')) this._inCar(car, this.state === 'drive' ? 1 : o.clip === 'Entering Car' ? ss(.66, .88, o.u) : 1 - ss(.10, .30, o.u));
    const gun = o.gun === true ? M.weapon : o.gun || null; this.combat.pose(this.interact.held ? null : gun, f, !!gun && !M.preview, dt);
    this._prepareHandIK(); this.hands.solve(dt); this._angles(p); copyP(this.P, p); this.skinDef.joints(p, rig); this.muscles.update(dt, p, { speed: this.speed, load: (this.state === 'climb' ? .7 : 0) + (this.interact.held ? .15 : 0) + (M.act?.def.strike ? .4 : 0), airborne: this.state === 'air', stance: this.stance }); this.balance.update(dt, this.speed, [this._sole('L'), this._sole('R')]);
  }
  /** the same walk reads differently on different bodies: more pelvic sway for women, wider arms and shoulder roll for men */
  _style(p, g) { const M = this.motion, w = g * (1 - ss(2.2, 4, this.speed)), F = this.fem ?? 0, a = (M.phase + .08) * 6.2832, l = Math.sin(a); p.pR -= l * 2.6 * F * w * DEG; p.hipAL -= l * 2.6 * F * w * DEG; p.hipAR += l * 2.6 * F * w * DEG; p.spR += l * 2.0 * F * w * DEG; p.px += Math.sin((M.phase - .06) * 6.2832) * .010 * F * w; const m = 1 - F; p.chR += l * 1.6 * m * w * DEG; const relaxedStandingIdle = (M.F?.idleWeight || 0) >= .999 && !M.crouch && M.weapon === 'none' && !M.act && !M.path;
  // The gait style offset is intentionally body-dependent while moving. At a
  // fully relaxed standing idle the mocap-neutral chain already owns the arm
  // clearance; do not add the style offset on top of it.
  if (!relaxedStandingIdle) for (const s of ['L', 'R']) p['shA' + s] += (2.5 * m - 2 * F) * DEG * (M.weapon === 'none' ? 1 : 0); }
  /** hands and feet hold on to real holds or rungs while the clip says they are not moving */
  _grips(f, dt) { const { rig } = this, I = this.interact, c = I.cl, W = c.W, S = c.lock; ['HL', 'HR', 'FL', 'FR'].forEach((k, i) => { const s = k[1], hand = k[0] === 'H', b = rig.wp[rig.bi[(hand ? 'wrist.' : 'foot.') + s]], l = S[k] ??= { w: 0, p: V3(), on: false }, tip = hand ? _w.copy(rig.wp[rig.bi['finger3-1.' + s]]) : _w.copy(rig.wp[rig.bi['toe3-1.' + s]]); if (l.on && (!f.grip[i] || Math.hypot(l.p.x - tip.x, l.p.y - tip.y) > .40)) l.on = false; if (!l.on && f.grip[i]) { const h = I.holdNear(c, tip, hand); if (h) { l.p.copy(h); l.on = true; } } l.w = damp(l.w, l.on ? 1 : 0, 13, dt); const off = _bp.copy(b).sub(tip), t = V3().copy(tip).lerp(l.p, l.w); t.z = Math.max(t.z, W.z + (hand ? .035 : .05)); if (hand) { off.multiplyScalar(.55); off.z = Math.max(off.z, .03); off.y = Math.min(off.y, -.03); } else { off.y = Math.max(off.y, .02); off.z = Math.max(off.z, .06); } t.add(off); const J = rig.wp[rig.bi[(hand ? 'lowerarm01.' : 'lowerleg01.') + s]], R = rig.wp[rig.bi[(hand ? 'upperarm01.' : 'upperleg01.') + s]], pole = V3().subVectors(J, R).addScaledVector(V3().subVectors(b, R), -.5); if (pole.lengthSq() < 1e-3) pole.set(s === 'L' ? -.5 : .5, 0, hand ? .5 : -.3); rig.ik(hand ? 'arm' : 'leg', s, t, pole.normalize(), 1); if (hand) for (let q = 0; q < 5; q++) f.curl[(s === 'L' ? 0 : 5) + q] = .25 + .4 * l.w; }); rig.compute(); }
  /** feet on the pedals, hands on the wheel */
  _inCar(c, w) { if (w <= .01) { this.hands.release(); return; } const { rig } = this; for (const [s, x] of [['L', .52], ['R', .30]]) { const t = V3(x, -.135, .70).applyQuaternion(c.mesh.quaternion).add(c.mesh.position), a = rig.wp[rig.bi['foot.' + s]]; rig.ik('leg', s, V3().copy(a).lerp(t, w), V3(s === 'L' ? .15 : -.05, 1, .3).applyQuaternion(c.mesh.quaternion).normalize(), 1); const q = Q4().copy(c.mesh.quaternion).multiply(_dq.setFromAxisAngle(V3(1, 0, 0), -.55)); rig.q[MID['foot' + s]].slerp(q, w); rig.q[MID['toe' + s]].slerp(q, w); } rig.compute(); if (w > .9) for (const s of ['L', 'R']) this.hands.reach(s, this.interact.wheelGrip(s), { speed: 12, curl: .9 }); else this.hands.release(); }
  /** joint angles of the current pose, for muscle bulge and the hand-over to the ragdoll */
  _angles(p) { const { rig } = this, d = (k, n) => V3().copy(rig.dir[k]).applyQuaternion(rig.q[MID[n]]); for (const s of ['L', 'R']) { p['elF' + s] = d('ua' + s, 'uarm' + s).angleTo(d('fa' + s, 'farm' + s)); p['knF' + s] = d('th' + s, 'thigh' + s).angleTo(d('sh' + s, 'shin' + s)); const u = V3(0, 1, 0).applyQuaternion(rig.q[0]), z = V3(0, 0, 1).applyQuaternion(rig.q[0]), t = d('th' + s, 'thigh' + s); p['hipF' + s] = Math.atan2(t.dot(z), -t.dot(u)); p['curl' + s] = this.motion.F.curl[s === 'L' ? 2 : 7]; } }
  _merge(q) { return Object.assign(this._mp ??= neutralPose(), neutralPose(), q); }
  _idle(p, w, dt) { if (w <= .01) return; const t = this.time; if (t > (this.shT || 0)) { this.shT = t + 3.5 + Math.random() * 4.5; this.shG = (Math.random() < .5 ? -1 : 1) * (.45 + Math.random() * .55); if (this.interact.pull || this.posePreset) this.shG = 0; } this.shift = damp(this.shift, this.shG || 0, 1.5, dt); const s = this.shift * w, a = Math.abs(s); p.px += s * .042; p.pR += -s * 4.2 * DEG; p.spR += s * 2.8 * DEG; p.chR += s * 1.6 * DEG; p.pY += s * 3 * DEG; const free = s > 0 ? 'R' : 'L'; p['knF' + free] += a * 13 * DEG; p['hipF' + free] += a * 7 * DEG; p['hipR' + free] += a * 9 * DEG; p.pP += (Math.sin(t * .83) * .4 + Math.sin(t * 1.31)) * .35 * DEG * w; p.pR += Math.sin(t * .61) * .4 * DEG * w; for (const k of ['L', 'R']) p['shF' + k] += Math.sin(t * .7 + (k === 'L' ? 0 : 1.4)) * 1.3 * DEG * w; }
  _lowest(body = this.state === 'getup') { const r = this.rig; let lo = 9; const t = V3(); for (const s of ['L', 'R']) { const q = r.q[MID['foot' + s]], a = r.wp[r.bi['foot.' + s]], T = r['toeOff' + s], tq = r.q[MID['toe' + s]]; for (const v of [[0, -r.ankleH, -.045], [T.x - .02, -r.ankleH, T.z]]) lo = Math.min(lo, t.set(...v).applyQuaternion(q).add(a).y); t.set(0, -r.ankleH - T.y, .065).applyQuaternion(tq).add(r.wp[r.bi['toe3-1.' + s]]); lo = Math.min(lo, t.y); if (body) { lo = Math.min(lo, r.wp[r.bi['lowerleg01.' + s]].y - .055, r.wp[r.bi['wrist.' + s]].y - .03, r.wp[r.bi['lowerarm01.' + s]].y - .045); } } if (body) lo = Math.min(lo, r.pelvisPos.y - .115, r.wp[r.bi.spine01].y - .12, r.wp[r.bi.head].y - .09); return lo; }

  // ------------------------------------------------------------ gaze & face
  _gaze(p, dt) { this.eye ??= { y: 0, p: 0, sy: 0, sp: 0, t: 0 }; const e = this.eye; let ty = 0, tp = 0; const w = V3(0, 0, 1).applyQuaternion(this.rig.wq[this.rig.bi.head]), by = angDiff(Math.atan2(w.x, w.z), this.move.yaw), bp = Math.asin(clamp(w.y, -1, 1)); let on = false; if (this.face.gaze && !this.busy && this.look && this.state !== 'getup' && !(this.state === 'swim' && this.swimK > .2)) { const h = this.rig.wp[this.rig.bi.head], d = V3().subVectors(this.look, h); d.y -= .09; const yaw = angDiff(Math.atan2(d.x, d.z), this.move.yaw), pit = Math.atan2(d.y, Math.hypot(d.x, d.z)); if (Math.abs(yaw) < 1.45 && this.speed < 3) { ty = yaw; tp = pit; on = true; } } /* where the head really points decides how far the eyes still have to turn */ const ry = on ? ty - by + (e.hy || 0) : 0, rp = on ? tp - bp + (e.hp || 0) : 0; e.hy = damp(e.hy || 0, clamp(ry * .7, -.7, .7), 4, dt); e.hp = damp(e.hp || 0, clamp(rp * .75, -.35, .35), 4, dt); p.nkY += e.hy * .4; p.hdY += e.hy * .6; p.hdP -= e.hp; if (this.time > e.t) { e.t = this.time + .5 + Math.random() * 2; e.sy = (Math.random() - .5) * .07; e.sp = (Math.random() - .5) * .04; } e.y = damp(e.y, clamp((on ? ty - by : 0) + e.sy, -.5, .5), 30, dt); e.p = damp(e.p, clamp((on ? tp - bp : 0) + e.sp, -.3, .3), 30, dt); }
  _faceUnits(dt, p = null) {
    const f = this.face, t = this.time, u = {}, speech = this.speech;
    if (speech) {
      // The checkbox starts a looping preview; explicit speak() calls own their timeline.
      if (f.talk && !speech.playing && !speech.manual) speech.ensureDemo(typeof f.talk === 'string' ? f.talk : DEFAULT_SPEECH_TEXT, { rate: f.speechRate || 1 });
      if (!f.talk && speech.autoDemo) speech.stop();
      if (!f.talk && speech.manual && !speech.playing) speech.stop();
      const active = !!f.talk || speech.playing;
      speech.update(dt, active);
      if (speech.manual && !speech.playing && f.talk) { f.talk = false; speech.manual = false; }
      // The body layer reads the same director sample as the face. It is
      // independent of the opt-in anatomical biomechanics switches.
      this.coSpeech.update(dt, speech.director?.sample(speech.time) || null, active && speech.playing);
    } else this.coSpeech.update(dt, null, false);
    const emotion = speech?.emotions?.state;
    if (p && emotion) {
      // Breathing and shoulder motion are body-pose layers, not facial morphs.
      // Keep them small enough that they never fight the gait or motion clip.
      const breath = clamp(emotion.breath || 0, 0, 2), bounce = clamp(emotion.shoulderBounce || 0);
      const phase = emotion.breathPhase || 0, wave = Math.sin(phase * Math.PI * 2);
      p.chP -= breath * .004; p.spP += breath * .002;
      p.clavUpL += breath * .006; p.clavUpR += breath * .006;
      p.shAL += wave * bounce * .008; p.shAR -= wave * bounce * .008;
    }
    if (f.blink && t > (this.nb || 1)) { this.nb = t + 2.5 + Math.random() * 3.5; this.bs = t; }
    const b = (t - (this.bs ?? -9)) / .26, bl = b < 1 ? (b < .3 ? ss(0, .3, b) : 1 - ss(.3, 1, b)) : 0;
    const idle = k => Math.sin(t * k) * Math.sin(t * k * .37 + k * 5);
    const pain = clamp(this.flinch + (this.state === 'ragdoll' ? .5 : 0)), eff = this.muscles.effort * .35;
    const lid = Math.max(bl, pain * .6, this.eye ? clamp(-this.eye.p * 1.2, -.2, .4) : 0) - (1 - bl) * .10;
    u.LeftUpperLidClosed = u.RightUpperLidClosed = lid + f.smile * .10;
    u.LeftLowerLidUp = u.RightLowerLidUp = pain * .6 + f.smile * .35;
    const sm = f.smile * (1 - pain);
    u.MouthLeftPullUp = u.MouthRightPullUp = sm * .75;
    u.MouthLeftPullSide = u.MouthRightPullSide = sm * .35 + pain * .4;
    u.LeftCheekUp = u.RightCheekUp = sm * .6 + pain * .3;
    u.LeftBrowDown = u.RightBrowDown = f.serious * .7 + pain * .8 + eff * .4;
    u.LeftInnerBrowUp = u.RightInnerBrowUp = f.raise * .7;
    u.LeftOuterBrowUp = u.RightOuterBrowUp = f.raise * .7;
    u.MouthLeftPullDown = u.MouthRightPullDown = f.serious * .35;
    // JawDrop here is only pain/effort/breathing. Speech owns its independent spring.
    u.JawDrop = pain * .35 + eff * .35;
    u.UpperLipUp = pain * .3 + sm * .15;
    { const q = 1 - pain, br = Math.sin(this.skinDef.breath * 6.2832); u.JawDrop += (.004 + .004 * br) * q;
      if (!f.serious) { u.MouthLeftPullUp += .14 * q; u.MouthRightPullUp += .14 * q; u.LeftInnerBrowUp += .16 * q; u.RightInnerBrowUp += .16 * q; }
      u.LeftInnerBrowUp += idle(.61) * .07 * q; u.RightInnerBrowUp += idle(.67) * .07 * q;
      u.LeftBrowDown += Math.max(0, idle(.29)) * .10 * q; u.RightBrowDown += Math.max(0, idle(.31)) * .10 * q;
      u.MouthLeftPullSide += idle(.43) * .06 * q; u.MouthRightPullSide += idle(.38) * .06 * q;
      u.LeftLowerLidUp += Math.max(0, idle(.53)) * .12 * q; u.RightLowerLidUp += Math.max(0, idle(.5)) * .12 * q;
    }
    if (speech) speech.apply(this.rig, u); else this.rig.setFace(u);
    if (p && speech) { p.hdP += speech.state.headNod; p.nkP += speech.state.headNod * .35; }
    const e = this.eye; if (e) for (const s of ['.L', '.R']) {
      const i = this.rig.bi['eye' + s], q = this.rig.faceQ.get(i) || Q4();
      // Compose look-at gaze with emotion/pose-unit eye rotations. Assigning a
      // new quaternion here used to erase the emotional gaze completely.
      q.multiply(Q4().setFromEuler(new THREE.Euler(-e.p, e.y, 0, 'YXZ'))); this.rig.faceQ.set(i, q);
    }
  }

  // ------------------------------------------------------------ frame
  update(dt, freeze = false) {
    dt = Math.min(dt, .06); this.acc2 += dt; let n = 0; const H = 1 / 60; while (this.acc2 >= H && n < 4) { this.acc2 -= H; this.step(H); n++; if (this.state !== 'ragdoll') this._pose(H); } if (n === 4) this.acc2 = 0; if (!n && !this._first) return; this._first = false; const fdt = n * H; if (this.state === 'ragdoll') this._pose(fdt); this.col.sync(); this.interact.vehicleVisual(fdt); void freeze;
    this._secondary(fdt || H);
  }
  /** everything that trails the skeleton: soft tissue, skin, hair, cloth, accessories */
  _secondary(fdt) {
    const H = fdt, t = this.time, gust = .75 + .25 * Math.sin(t * .9) + .18 * Math.sin(t * 2.3 + 1); this.wind.set(Math.sin(this.windDir), .04 * Math.sin(t * 3), Math.cos(this.windDir)).multiplyScalar(this.windBase * 26 * gust); const air = _w.copy(this.wind).addScaledVector(this.move.vel, -1.1);
    if (this._reset) { this.body.reset(); } this.body.update(fdt || H); this.rig.compute(); this.rig.commit(); this.skin.update(); this.speech?.resolveOralCollision(); if (this._reset) { this.hair.reset(); this.cloth.reset(); this.acc.reset(); this._reset = false; } const wd = this.depth / this.model.heightM; this.water.update(fdt, this.state === 'swim' ? this.model.heightM * .8 : this.depth, this.model.heightM); if (this.hair.enabled) { this.hair.update(fdt || H, air, this.state === 'swim' ? .3 : 0); this.skin.update(); } this.cloth.update(fdt || H, air, { water: wd > .5 ? wd : 0 }); this.acc.update(fdt || H, air, wd > .75 ? 1 : 0);
    this.model.mats.skinU.uP3.value.z = this.water.wet; this.model.mats.hairU.uWet.value = this.water.wet; for (const p of this.model.parts.values()) { const U = p.mesh.material.userData.U; if (U) U.uWet.value = this.water.wet; }
  }
}
const _w = V3(), _bp = V3(), _iq = Q4(), _dq = Q4(), O3 = V3(), RELAX = D({ ...LR({ shA: 25, elF: 30, hipF: 12, knF: 22 }) }), K_LOCK = { prone: 1.75, supine: 1.8 }; const copyP = (a, b) => { for (const k of POSE_KEYS) a[k] = b[k]; }; void MAJOR;
