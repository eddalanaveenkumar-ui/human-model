import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  EMOTION_LIBRARY, EMOTION_FIELDS, EmotionSystem, blendEmotions, emotionNames,
  normalizeEmotion, parseEmotionMarkup,
} from '../src/human/Emotions.js';
import { FacialAnimation, speechProtection } from '../src/human/FacialAnimation.js';
import { createFacialUniforms, updateFacialUniforms } from '../src/human/FacialShader.js';
import { Rig } from '../src/human/Rig.js';

// Read the same compressed metadata as the browser. This keeps the test honest:
// Rig.setFace() intentionally ignores unknown units, so tests must reject them.
async function readPoseMetadata() {
  const source = readFileSync(new URL('../assets/core.js', import.meta.url), 'utf8');
  const payload = [...source.matchAll(/"([A-Za-z0-9+/=]+)"/g)].map(m => m[1]).sort((a, b) => b.length - a.length)[0];
  const bytes = Buffer.from(payload, 'base64');
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const buffer = await new Response(stream).arrayBuffer();
  const headerLength = new DataView(buffer).getUint32(0, true);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, headerLength)));
  return header.meta.pose;
}
const pose = await readPoseMetadata();
const validPoseUnits = new Set(Object.keys(pose));

function makeRig() {
  const indices = new Map(); let next = 0;
  const rig = Object.create(Rig.prototype);
  rig.bi = new Proxy({}, { get: (_, name) => {
    if (typeof name !== 'string') return undefined;
    if (!indices.has(name)) indices.set(name, next++);
    return indices.get(name);
  } });
  rig.m = { core: { meta: { pose } } }; rig.faceQ = new Map(); rig.faceT = new Map();
  const setFace = Rig.prototype.setFace;
  rig.setFace = function (units) {
    for (const [name, value] of Object.entries(units)) {
      assert(validPoseUnits.has(name), `emotion emitted unknown pose unit ${name}`);
      assert(Number.isFinite(value), `non-finite pose unit ${name}: ${value}`);
    }
    return setFace.call(this, units);
  };
  return rig;
}
function assertFinite(value, label) {
  for (const [key, item] of Object.entries(value || {})) {
    if (typeof item === 'number') assert(Number.isFinite(item), `${label}.${key} is not finite`);
  }
}
function idleEmotion(name, seed = 4) {
  const rig = makeRig(), animation = new FacialAnimation(null, rig, { seed });
  animation.setEmotion(name, 1);
  for (let i = 0; i < 180; i++) { animation.update(1 / 60, false); assertFinite(animation.state, `${name}.speech`); assertFinite(animation.emotionState, `${name}.emotion`); }
  const units = animation.apply(rig); assertFinite(units, `${name}.units`);
  return { animation, units };
}
function speechAt(phone, emotion = null, seed = 4) {
  const rig = makeRig(), animation = new FacialAnimation(null, rig, { seed });
  animation.setText([{ phoneme: phone, start: 0, duration: .4 }]);
  if (emotion) animation.setEmotion(emotion, 1);
  // A fixed audio clock makes neutral and emotional samples exactly comparable;
  // emotional speechRate must not change the sample position between the two.
  animation.audio = { currentTime: .2 };
  for (let i = 0; i < 180; i++) { animation.update(1 / 60, true); assertFinite(animation.state, `${emotion || 'neutral'}.${phone}.speech`); assertFinite(animation.emotionState, `${emotion || 'neutral'}.${phone}.emotion`); }
  const units = animation.apply(rig); assertFinite(units, `${emotion || 'neutral'}.${phone}.units`);
  return { animation, units };
}

const names = emotionNames();
assert.equal(names.length, 27, 'the complete requested emotion library should be present');
for (const [name, definition] of Object.entries(EMOTION_LIBRARY)) {
  assert(definition.label && definition.vad && definition.attack >= 0 && definition.release >= 0, `${name} needs label, VAD and timing`);
  for (const channel of Object.keys(definition.channels)) assert(EMOTION_FIELDS.includes(channel), `${name}.${channel} is not a declared anatomical channel`);
}
assert.equal(normalizeEmotion('Happiness / Joy'), 'joy');
assert.equal(normalizeEmotion('embarrassment/shame'), 'embarrassment');
assert.equal(normalizeEmotion('determination'), 'concentration');

// Every preset is exercised idle and during speech, through the real rig mapper.
const idle = new Map();
for (const name of names) {
  idle.set(name, idleEmotion(name));
  speechAt('a', name);
}
assert(idle.get('joy').animation.emotionState.cornerUpL > .1, 'joy should move the mouth corners');
assert(idle.get('surprise').animation.emotionState.jawOpen > .1, 'surprise should open the jaw');
assert(idle.get('confusion').animation.emotionState.browInnerUpL > idle.get('confusion').animation.emotionState.browInnerUpR, 'confusion should be asymmetric');

// Upper-face channels are unchanged by speech; only lower-face articulation is guarded.
const upperChannels = ['browInnerUpL', 'browInnerUpR', 'browOuterUpL', 'browOuterUpR', 'upperLidOpen', 'upperLidClose', 'gazeYaw', 'gazePitch'];
for (const name of names) {
  const speaking = speechAt('a', name).animation.emotionState, resting = idle.get(name).animation.emotionState;
  for (const channel of upperChannels) assert(Math.abs((speaking[channel] || 0) - (resting[channel] || 0)) < 1e-8, `${name}.${channel} lost its upper-face signal during speech`);
}

// Critical phones retain the authored articulation and its lower-face uniforms.
const protectedPhones = ['p', 'b', 'm', 'f', 'v', 's', 'z', 'u', 'o'];
const articulationFields = ['jaw', 'round', 'protrude', 'spread', 'press', 'upperRaise', 'lowerDrop', 'lowerRoll', 'labiodental', 'cornerL', 'cornerR', 'cornerUpL', 'cornerUpR', 'cheekCompression', 'cheekPuff', 'cheekStretch', 'nasolabial', 'masseter', 'temporalis', 'digastric', 'tongueTip', 'tongueBlade', 'tongueDorsum', 'tongueRoot', 'tongueProtrude', 'tongueRetract', 'tongueGroove', 'tongueBunch'];
for (const phone of protectedPhones) {
  assert.equal(speechProtection(phone, 1).guard, 1, `${phone} should be protected`);
  const neutral = speechAt(phone), emotional = speechAt(phone, 'anger');
  for (const field of articulationFields) assert(Math.abs((neutral.animation.state[field] || 0) - (emotional.animation.state[field] || 0)) < 1e-8, `${phone}.${field} was changed by emotion`);
  const a = createFacialUniforms(), b = createFacialUniforms();
  updateFacialUniforms(a, neutral.animation.state, neutral.animation.params, neutral.animation.emotions.state);
  updateFacialUniforms(b, emotional.animation.state, emotional.animation.params, emotional.animation.emotions.state);
  for (const uniform of ['uFaceJaw', 'uFaceLipsA', 'uFaceLipsB', 'uFaceCorners', 'uFaceMuscles', 'uFaceCheeks', 'uFaceTongue', 'uFaceTongueB', 'uFaceEmotion']) assert.deepEqual(b[uniform].value.toArray(), a[uniform].value.toArray(), `${phone}.${uniform} leaked emotional lower-face motion`);
  assert.equal(b.uFaceEmotionD.value.z, a.uFaceEmotionD.value.z, `${phone} cheek shader leaked`);
  assert.equal(b.uFaceEmotionD.value.w, a.uFaceEmotionD.value.w, `${phone} lip shader leaked`);
}
assert.equal(speechProtection('t', 1).guard, 0, 'non-lip plosives should retain normal emotional blending');

// A non-critical vowel still permits emotional articulation, while the upper face
// remains active. This guards against an over-broad speech mute.
const vowelNeutral = speechAt('a'), vowelJoy = speechAt('a', 'joy');
assert(Math.abs(vowelJoy.animation.state.cornerUpL - vowelNeutral.animation.state.cornerUpL) > .01, 'joy should modulate a non-critical vowel');
assert(vowelJoy.animation.emotionState.browInnerUpL > .1, 'joy brow signal should remain during speech');

// Weighted compounds normalize, retain a trace of both emotions, and clamp after
// asymmetry as well as before it.
const compound = blendEmotions([{ name: 'joy', weight: 2, intensity: 1 }, { name: 'sadness', weight: 1, intensity: 1 }], { seed: 19, asymmetry: .65 });
const normalized = blendEmotions([{ name: 'joy', weight: 2 / 3, intensity: 1 }, { name: 'sadness', weight: 1 / 3, intensity: 1 }], { seed: 19, asymmetry: .65 });
assert(Math.abs(compound.cornerUpL - normalized.cornerUpL) < 1e-8, 'compound weights were not normalized');
assert(compound.cornerUpL > 0 && compound.cornerDownL > 0, 'compound should retain both emotional traces');
assert(compound.cornerUpL + compound.cornerDownL <= 1.1501, 'opposing mouth corners were not clamped');
const low = blendEmotions([{ name: 'joy', weight: 1, intensity: .5 }]);
const full = blendEmotions([{ name: 'joy', weight: 1, intensity: 1 }]);
assert(low.cornerUpL > 0 && low.cornerUpL < full.cornerUpL, 'intensity response is not continuous');
assert(Math.abs(low.cornerUpL - full.cornerUpL * .5) > .001, 'intensity response should be nonlinear');

// VAD interpolation produces a normalized compound and can be cleared.
const vad = new EmotionSystem({ seed: 8 });
const weights = vad.setVAD(.8, .8, .6);
assert(weights.length > 0 && Math.abs(weights.reduce((n, w) => n + w.weight, 0) - 1) < 1e-8, 'VAD weights are not normalized');
vad.update(1 / 60, { speaking: false }); assertFinite(vad.state, 'VAD');
vad.clearVAD(); assert.equal(vad.mode, 'preset');

// SSML-like emotion tags are removed from speech and timed by visible characters.
const parsed = parseEmotionMarkup('Hello <emotion name="joy" intensity="0.8">world</emotion>!');
assert.equal(parsed.text, 'Hello world!');
assert.equal(parsed.cues.length, 1); assert.equal(parsed.cues[0].charIndex, 6);
const markup = new FacialAnimation(null, null, { seed: 3 });
markup.setText('Hello <emotion name="joy" intensity="0.8">world</emotion>!');
assert.equal(markup.emotions.cues.length, 1); assert(markup.emotions.cues[0].at > 0);
const audioCue = new FacialAnimation(null, null, { seed: 3 });
audioCue.setText('A <emotion name="surprise">B</emotion>', { audio: { duration: 2, currentTime: 0 } });
assert(audioCue.emotions.cues[0].at > 0 && audioCue.emotions.cues[0].at <= 2, 'audio emotion cue is outside the audio timeline');

// Seeded secondary motion is repeatable, and audio-energy/sentiment hooks work.
const a = new EmotionSystem({ seed: 42 }), b = new EmotionSystem({ seed: 42 });
a.setEmotion('anxiety', .8); b.setEmotion('anxiety', .8);
for (let i = 0; i < 120; i++) { a.update(1 / 60, { speaking: false }); b.update(1 / 60, { speaking: false }); }
for (const channel of ['saccadeX', 'saccadeY', 'breath', 'blink', 'headTremor']) assert.equal(a.state[channel], b.state[channel], `secondary motion is not deterministic: ${channel}`);
a.enableAudioEmotion(true); a.setAudioMetrics(.8, .7); assert.equal(a.mode, 'vad');
a.setSentimentCue({ valence: -.4, arousal: .2, dominance: .5 }); assert.equal(a.mode, 'vad');

// Feature toggles survive unrelated facial-parameter updates.
const toggles = new EmotionSystem({ seed: 5, params: { microExpressions: false, audioEmotion: false } });
toggles.setMicroExpressions(true); toggles.enableAudioEmotion(true); toggles.setParameters(toggles.params);
assert.equal(toggles.microExpressions, true); assert.equal(toggles.audioEmotion, true);
toggles.setMicroExpressions(false); toggles.enableAudioEmotion(false); toggles.setParameters(toggles.params);
assert.equal(toggles.microExpressions, false); assert.equal(toggles.audioEmotion, false);

// Malformed optional markup values must not contaminate the animation state.
const malformed = new FacialAnimation(null, null, { seed: 7 });
malformed.setText('A <emotion name="joy" intensity="bad" duration="bad" attack="bad" release="bad">B</emotion>');
for (let i = 0; i < 120; i++) { malformed.update(1 / 60, true); assertFinite(malformed.state, 'malformed speech'); assertFinite(malformed.emotionState, 'malformed emotion'); }
assert.equal(malformed.emotions.cues[0].intensity, 1);
const badDuration = new EmotionSystem({ seed: 9 }); badDuration.setEmotion('joy', 1, { duration: 'bad' }); badDuration.update(1 / 60, { speaking: false }); assertFinite(badDuration.state, 'bad duration');

// A clean reset clears speech, expression and transient timing, but preserves
// caller parameters such as region overrides and automatic micro-expressions.
const clean = new FacialAnimation(null, null, { seed: 11, params: { microExpressions: true } });
clean.setParameters({ emotionAsymmetry: .2 }); clean.setEmotionOverrides({ lowerFace: .4 });
clean.setEmotion('joy', 1); clean.setText('/a/'); clean.triggerEmotion('disgust'); clean.queueEmotionCue({ emotion: 'fear', at: .1 });
for (let i = 0; i < 60; i++) clean.update(1 / 60, true);
clean.reset();
assert.equal(clean.time, 0); assert.equal(clean.timeline.length, 0); assert.equal(clean.duration, 0); assert.equal(clean.playing, false);
assert.equal(clean.jawSpring.x, 0); assert.equal(clean.state.jaw, 0); assert.equal(clean.state.cornerUpL, 0);
assert.equal(clean.emotions.time, 0); assert.equal(clean.emotions.primary, 'neutral'); assert.equal(clean.emotions.trigger, null);
assert.equal(clean.emotions.cues.length, 0); assert.equal(clean.emotions.breathPhase, 0); assert.equal(clean.emotions.state.jawOpen, 0);
assert.equal(clean.emotions.overrides.lowerFace, .4); assert.equal(clean.emotions.microExpressions, true);
assert.equal(clean.params.emotionAsymmetry, .2);

console.log('Emotion tests passed:', { presets: names.length, idle: names.length, speech: names.length, protectedPhones: protectedPhones.length, cleanReset: 'ok' });
