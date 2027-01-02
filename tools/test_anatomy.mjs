import assert from 'node:assert/strict';
import {
  BiomechanicsController, POSE_ROM, ROM_LIMITS, constrainPose,
  distributeCervical, digitalJointCascade, labanFromEmotion, scapulohumeral, softStopStep, VORController,
} from '../src/human/Biomechanics.js';
import { SpeechDirector } from '../src/human/CoSpeech.js';
import { CoSpeechBody, sampleCoSpeechBody, applyCoSpeechBody } from '../src/human/CoSpeechBody.js';
import { Q4 } from '../src/core/math.js';
import { TMJController, TMJ_LIMITS } from '../src/human/TMJ.js';
import { FacialAnimation } from '../src/human/FacialAnimation.js';
import { Rig, MID } from '../src/human/Rig.js';

const close = (a, b, eps = 1e-8) => assert(Math.abs(a - b) <= eps, `${a} != ${b}`);
const finite = value => assert(Number.isFinite(value), `not finite: ${value}`);

// Public ROM references are degrees, while pose channels are radians. The guard
// changes only values which actually violate a known channel's limits.
assert(ROM_LIMITS.shoulder.flexion[1] === 180);
assert(POSE_ROM.shFL[1] > 3 && POSE_ROM.shFL[1] < 3.2);
const pose = { shFL: POSE_ROM.shFL[1] + 1, curlL: -2, nkP: Number.NaN, untouched: 4 };
const original = { ...pose };
const guarded = constrainPose(pose);
assert.equal(guarded, pose);
assert.equal(pose.shFL, POSE_ROM.shFL[1]);
assert.equal(pose.curlL, 0);
assert.equal(pose.nkP, 0);
assert.equal(pose.untouched, original.untouched);
const inRange = POSE_ROM.shFL[0] + .1;
assert.equal(constrainPose({ shFL: inRange }).shFL, inRange);
const step = softStopStep(1, 100, 0, 1, 1 / 60);
assert(step.value <= 1 && step.velocity < 100);

// Anatomical layers are pure, bounded helpers. Cervical weights sum to the
// original request and digital output has ten independent three-joint cascades.
const neck = { nkP: .4, nkY: -.3, nkR: .2, hdP: -.1, hdY: .2, hdR: 0 };
const cervical = distributeCervical(neck);
close(cervical.lower.pitch + cervical.upper.pitch, neck.nkP);
close(cervical.lower.yaw + cervical.upper.yaw, neck.nkY);
close(cervical.lower.roll + cervical.upper.roll, neck.nkR);
const rhythm = scapulohumeral(120 * Math.PI / 180);
assert(rhythm.glenohumeral < 120 * Math.PI / 180 && rhythm.scapula > 0);
const digits = digitalJointCascade({ wristFlexion: .4, asymmetry: .2 });
assert.equal(digits.length, 10);
assert(digits.every(d => d.length === 3 && d.every(v => v >= 0 && v <= 1.15 && Number.isFinite(v))));
const effort = labanFromEmotion({ primary: 'anger', shoulderBounce: .4 }, .7, { arousal: .5, dominance: .2 });
for (const k of ['weight', 'time', 'space', 'flow']) assert(effort[k] >= 0 && effort[k] <= 1);
const vor = new VORController(); const eye = vor.update(1 / 60, { yawRate: 2, pitchRate: -.4 });
for (const k of ['pitch', 'yaw', 'roll']) finite(eye[k]);

// Controller priority is explicit: motion/IK bypasses layers and clears owned
// digital corrections, while the final scalar guard remains available.
const rig = {
  setDigitalCurls(v) { this.digital = v; }, clearDigitalCurls() { this.digital = null; },
};
const controller = new BiomechanicsController({ enabled: true, rhythm: true, cervicalDistribution: true, digital: true }).attach(rig);
const p = { shFL: 1, shAR: .2, nkP: .2, hdP: -.1, curlL: .4, curlR: .4, thumbL: .3, thumbR: .3, wrFL: 0, wrFR: 0 };
controller.applyPose(p, rig, 1 / 60);
assert.equal(rig.scapulohumeral, true); assert.equal(rig.cervicalDistribution, true); assert(rig.digital?.length === 10);
controller.applyPose(p, rig, 1 / 60, { motion: true });
assert.equal(rig.scapulohumeral, false); assert.equal(rig.cervicalDistribution, false); assert.equal(rig.anatomyPriority, true); assert.equal(rig.digital, null);
const priorityPose = { shFL: 99 }; controller.guardPose(priorityPose); assert.equal(priorityPose.shFL, POSE_ROM.shFL[1]);
controller.setEnabled(false); assert.equal(rig.scapulohumeral, false);
assert.equal(controller.setLayer('vor', true), true); assert.equal(controller.vorEnabled, true);
assert.equal(controller.setLayer('vor', false), false); assert.equal(controller.vorEnabled, false);

// Digital setters accept cascades/scalars/flat arrays and preserve the legacy
// scalar path when no independent cascade is installed.
const digitalRig = Object.create(Rig.prototype);
digitalRig.setDigitalCurls([.2, .3]);
assert.equal(digitalRig._digital.length, 10); assert(digitalRig._digital.every(d => d.length === 3));
digitalRig.setDigitalCurls(Array.from({ length: 30 }, (_, i) => i / 30));
assert.equal(digitalRig._digital.length, 10); assert.equal(digitalRig._digital[9].length, 3);
digitalRig.clearDigitalCurls(); assert.equal(digitalRig._digital, null);

// Speech playback rate is applied once. Explicit audio timestamps stay in the
// audio time domain; generated text is scaled to audio exactly once.
const director = new SpeechDirector();
director.setText('hello', { rate: 2 }); director.update(.1); close(director.time, .2);
director.stop(); const stopped = director.time; director.update(.1); close(director.time, stopped);
director.setAnalysis({ timeline: [{ phoneme: 'a', start: .5, duration: .25 }], audio: { duration: 2, currentTime: .5 } });
assert.equal(director.timeline[0].start, .5); assert.equal(director.timeline[0].end, .75); assert.equal(director.duration, 2);
director.setAnalysis({ text: 'a', audio: { duration: 2, currentTime: 0 } });
close(director.timeline.at(-1).end, 2);

// Prosody overrides are consumed, beats produce a pulse, and gestures have a
// finite active lifetime after their one-shot event has been consumed.
director.setProsody({ shake: .04, prosody: { stress: .9 } });
const prosody = director.sample(.5); assert.equal(prosody.prosody.stress, .9); assert(prosody.head.shake !== 0);
director.setProsody(null); director.setBeats([.1]); assert(director.sample(.1).beatPulse > 0);
director.setAnalysis({ timeline: [], gestures: [{ at: 0, duration: .2, direction: 1 }] });
director.update(.016, { consume: true }); assert.equal(director.sample(.1).active.length, 1); assert.equal(director.sample(.3).active.length, 0);

// TMJ normalized channels and physical diagnostics use one calibration. Full
// normalized opening is exactly 35 degrees, never an unbounded degree value.
const tmj = new TMJController({ spring: false });
tmj.update(1, { hinge: 99, protrusion: 99, lateral: 99 });
assert.equal(tmj.state.hinge, 1.15); assert.equal(tmj.state.hingeDegrees, 35); assert.equal(tmj.state.protrusionMm, 1.8); assert.equal(tmj.state.lateralMm, .18);
let applied; tmj.apply({ applyTmj: v => { applied = v; } }, { protrusion: .5, lateral: .1 });
close(applied.protrusionMm, .9); close(applied.lateralMm, .06);
tmj.setParameters({ glide: 0 }); tmj.update(1 / 60, { protrusion: 1, lateral: .3, mastication: 1 });
assert.equal(tmj.state.protrusion, 0); assert.equal(tmj.state.lateral, 0); assert(tmj.state.mastication > 0);
assert(TMJ_LIMITS.hingeDegrees[1] === 35);

// FacialAnimation installs ordinary text into the director and exposes bounded
// TMJ/prosody diagnostics without replacing the primary jaw spring.
const facial = new FacialAnimation(null, null, { seed: 3 });
facial.setText('/a/ /u/', { beats: [.1], gestures: [{ at: .1, duration: .2, direction: 1 }] });
assert(facial.director.timeline.length > 0); assert(facial.director.beats.length === 1);
for (let i = 0; i < 12; i++) facial.update(1 / 60, true);
finite(facial.state.jaw); finite(facial.snapshot().tmj.hingeDegrees); assert(facial.snapshot().tmj.hingeDegrees <= 35);
facial.setProsody({ shake: .04 }); facial.update(1 / 60, true); assert(Math.abs(facial.state.headShake) > 0);
facial.reset(); assert.equal(facial.director.timeline.length, 0); assert.equal(facial.tmj.state.hinge, 0);

// Explicit audio-time visemes are not fitted to the audio duration. Live audio
// supplies currentTime; without audio, a requested director rate drives the one
// facial clock exactly once.
const audioFacial = new FacialAnimation(null, null, { seed: 4 });
audioFacial.setText([{ phoneme: 'a', start: .5, duration: .25 }], { audio: { duration: 2, currentTime: .5 } });
assert.equal(audioFacial.timeline[0].start, .5); assert.equal(audioFacial.timeline[0].end, .75); assert.equal(audioFacial.duration, 2); assert.equal(audioFacial.time, .5);
const ratedFacial = new FacialAnimation(null, null, { seed: 5 });
ratedFacial.setSpeechAnalysis({ timeline: [{ phoneme: 'a', start: 0, duration: .4 }], rate: 2 });
ratedFacial.update(.1, true); close(ratedFacial.time, .2);
const generatedRate = new FacialAnimation(null, null, { seed: 6 });
generatedRate.setText('hello', { rate: 2 });
assert.equal(generatedRate.director.rate, 2);
generatedRate.update(.1, true); close(generatedRate.time, .2);

// Co-speech body motion is bounded, gesture-aware, and subordinate to hand IK.
{
  const raw = { time: .2, prosody: { activity: 1, energy: .8, stress: .6 }, beatPulse: .4,
    active: [{ at: 0, duration: .5, direction: 1, lift: .8 }], upcoming: [] };
  const sampled = sampleCoSpeechBody(raw, .2, { seed: 2 });
  assert(sampled.liftR > .5 && sampled.liftL < sampled.liftR, 'explicit gesture did not select its side');
  const gap = sampleCoSpeechBody({ time: .2, prosody: { activity: 0, energy: 0, stress: 0 },
    active: [{ at: 0, duration: .5, direction: 1, lift: .8 }], upcoming: [] }, .2, { seed: 2 });
  assert(gap.activity > .5, 'explicit gesture disappeared during a prosody gap');
  for (const k of Object.keys(sampled)) finite(sampled[k]);
  const body = new CoSpeechBody({ seed: 2 });
  for (let i = 0; i < 20; i++) body.update(1 / 60, raw, true);
  assert(body.state.activity > .5 && body.state.liftR > .1, 'speech did not produce body motion');
  const active = body.state.activity; body.update(1 / 60, null, false); assert(body.state.activity < active, 'body motion did not relax after speech');

  // Automatic gestures start at rest, alternate one dominant hand per phrase,
  // and meet again at zero amplitude instead of switching sides mid-stroke.
  const phraseRaw = { time: 0, playing: true, prosody: { activity: 1, energy: .5, stress: .5 } };
  const rest = sampleCoSpeechBody(phraseRaw, 0, { seed: 0, gestureTime: 0 });
  assert(rest.liftL < .001 && rest.liftR < .001, 'automatic gesture did not start at rest');
  const left = sampleCoSpeechBody(phraseRaw, 0, { seed: 0, gestureTime: 1.4 });
  const right = sampleCoSpeechBody(phraseRaw, 0, { seed: 0, gestureTime: 4.2 });
  assert(left.liftL > .4 && left.liftR < .1, 'first phrase did not favour one hand');
  assert(right.liftR > .4 && right.liftL < .1, 'next phrase did not alternate hands');
  const paused = new CoSpeechBody({ seed: 2 });
  paused.update(1 / 60, phraseRaw, true); paused.update(1 / 60, null, false); paused.update(1 / 60, phraseRaw, true);
  assert(paused.state.liftL < .01 && paused.state.liftR < .01, 'paused speech resumed mid-stroke');

  // Upcoming and active representations of the same cue have the same envelope
  // at the hand-off, including the preparation and retraction intervals.
  const cue = { at: 1, duration: .4, direction: 1, lift: .8 };
  const beforeCue = sampleCoSpeechBody({ time: 1 - 1e-6, prosody: { activity: 0 }, active: [], upcoming: [cue] }, 1 - 1e-6, { seed: 1, lookahead: .08 });
  const atCue = sampleCoSpeechBody({ time: 1, prosody: { activity: 0 }, active: [cue], upcoming: [] }, 1, { seed: 1, lookahead: .08 });
  assert(Math.abs(beforeCue.liftR - atCue.liftR) < .001, 'cue jumped between upcoming and active sampling');

  const makeRig = () => ({ q: Array.from({ length: 21 }, () => Q4()) });
  const posed = makeRig(), before = posed.q.map(q => q.clone());
  applyCoSpeechBody(posed, { activity: 1, liftL: 1, liftR: 0, twist: .5, nod: .5, sway: .2 });
  assert(!posed.q[MID.chest].equals(before[MID.chest]), 'chest did not receive co-speech motion');
  assert(!posed.q[MID.uarmL].equals(before[MID.uarmL]), 'arm did not receive co-speech motion');
  for (const i of [0, 13, 14, 15, 16, 17, 18, 19, 20]) assert(posed.q[i].equals(before[i]), 'body layer touched a leg/root joint');
  for (const s of ['L', 'R']) {
    const chain = makeRig(), farm = MID['farm' + s], hand = MID['hand' + s];
    chain.q[farm].set(.1, .2, .3, .9).normalize(); chain.q[hand].set(-.2, .1, .4, .8).normalize();
    const relative = chain.q[farm].clone().invert().multiply(chain.q[hand]);
    applyCoSpeechBody(chain, { activity: .5, liftL: .8, liftR: .8 });
    const after = chain.q[farm].clone().invert().multiply(chain.q[hand]);
    assert(relative.angleTo(after) < 1e-6, 'hand acquired an independent wrist rotation');
  }
  const priority = makeRig(), priorityBefore = priority.q.map(q => q.clone());
  applyCoSpeechBody(priority, { activity: 1, liftL: 1, liftR: 1, twist: .5 }, { ik: true });
  assert(priority.q[MID.uarmL].equals(priorityBefore[MID.uarmL]) && priority.q[MID.farmR].equals(priorityBefore[MID.farmR]), 'hand IK lost arm priority');
  assert(!priority.q[MID.chest].equals(priorityBefore[MID.chest]), 'hand IK should not disable torso/head co-speech');
  const clip = makeRig(), clipBefore = clip.q.map(q => q.clone());
  applyCoSpeechBody(clip, { activity: 1, liftL: 1, liftR: 1, twist: .5 }, { motion: true, armPriority: true });
  assert(clip.q[MID.uarmL].equals(clipBefore[MID.uarmL]) && clip.q[MID.farmR].equals(clipBefore[MID.farmR]), 'action/locomotion priority lost arm control');
  assert(!clip.q[MID.chest].equals(clipBefore[MID.chest]), 'arm priority should not disable the bounded torso accent');
}

console.log('Anatomy/co-speech tests passed:', { rom: 'ok', priority: 'ok', speech: 'ok', prosody: 'ok', tmj: 'ok', body: 'ok' });
