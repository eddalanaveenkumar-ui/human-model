// Anatomical emotion library and temporal blending.
// This module is deliberately independent of Three.js and the DOM so the same
// definitions can be tested offline and reused by the live facial rig.
import { clamp, lerp, ss, damp } from '../core/math-lite.js';

// Channels are normalized anatomical activations, not bone rotations. L/R
// channels are kept separate where an expression is intentionally asymmetric.
export const EMOTION_FIELDS = Object.freeze([
  'browInnerUpL', 'browInnerUpR', 'browOuterUpL', 'browOuterUpR', 'browDownL', 'browDownR', 'browKnit',
  'upperLidOpen', 'upperLidClose', 'lowerLidUp', 'eyeSquint', 'gazeYaw', 'gazePitch', 'blinkRate', 'stare',
  'noseWrinkle', 'nostrilFlare',
  'cheekUpL', 'cheekUpR', 'cheekCompression', 'cheekPuff', 'cheekStretch', 'nasolabial',
  'cornerUpL', 'cornerUpR', 'cornerDownL', 'cornerDownR', 'cornerSideL', 'cornerSideR',
  'upperLipRaise', 'upperLipStretch', 'upperLipForward', 'upperLipBackward',
  'lowerLipDrop', 'lowerLipRoll', 'lowerLipTuck', 'lowerLipForward', 'lowerLipBackward', 'lipBite',
  'lipPress', 'lipRound', 'lipProtrude', 'lipSpread',
  'jawOpen', 'jawClench', 'jawRetract', 'masseter', 'temporalis', 'platysma', 'throatTension', 'tongueTension',
  'chinCompression', 'cornerRetract',
  'headPitch', 'headYaw', 'headRoll', 'headLean', 'neckTension', 'shoulderBounce',
  'breathRate', 'breathDepth', 'blush', 'pallor', 'tremor',
  'speechRate', 'speechEnergy', 'speechJaw', 'speechLip', 'speechTension',
]);

const MULTIPLIERS = new Set(['breathRate', 'breathDepth', 'speechRate', 'speechEnergy', 'speechJaw', 'speechLip', 'speechTension']);
const PAIRED = new Set(['browInnerUp', 'browOuterUp', 'browDown', 'cheekUp', 'cornerUp', 'cornerDown', 'cornerSide']);
const blank = () => {
  const o = Object.fromEntries(EMOTION_FIELDS.map(k => [k, 0]));
  for (const k of MULTIPLIERS) o[k] = 1;
  o.blink = 0; o.asymL = 1; o.asymR = 1;
  // Runtime-only channels are deliberately not blended from presets. They are
  // deterministic secondary motion layered on top of the anatomical target.
  Object.assign(o, { saccadeX: 0, saccadeY: 0, headTremor: 0, nod: 0, neckPitch: 0, neckYaw: 0, breath: 0, breathPhase: 0, phase: 'hold' });
  return o;
};
const both = (name, value) => ({ [name + 'L']: value, [name + 'R']: value });
const def = (channels, options = {}) => ({ channels, ...options });
const hash = (seed, n) => { const x = Math.sin(seed * 127.1 + n * 311.7) * 43758.5453; return x - Math.floor(x); };
const curve = x => Math.pow(clamp(x), 1.25); // micro-expressions remain readable at low intensity
const finite = (value, fallback = 0) => Number.isFinite(+value) ? +value : fallback;
const optionalFinite = value => value === undefined || !Number.isFinite(+value) ? undefined : +value;

/**
 * Each entry describes muscle groups, not a generic face pose. `vad` is an
 * optional anchor in valence/arousal/dominance space. Timing is in seconds;
 * asym is the maximum natural left/right variation for that expression.
 */
export const EMOTION_LIBRARY = Object.freeze({
  neutral: def({}, { label: 'Neutral', category: 'core', vad: [0, 0, 0], attack: .25, hold: 0, release: .35, asym: .04 }),
  joy: def({
    ...both('browInnerUp', .12), ...both('browOuterUp', .18), upperLidClose: .12, lowerLidUp: .28, eyeSquint: .25,
    cheekUpL: .72, cheekUpR: .72, cornerUpL: .85, cornerUpR: .85, cornerSideL: .25, cornerSideR: .25,
    upperLipRaise: .18, cheekCompression: .18, nasolabial: .28, jawOpen: .08, blush: .12,
    breathRate: 1.04, breathDepth: 1.08, speechRate: 1.04, speechEnergy: 1.08, speechJaw: 1.02, speechLip: 1.04,
  }, { label: 'Happiness / Joy', category: 'core', vad: [.75, .45, .65], attack: .18, hold: .8, release: .55, asym: .08 }),
  sadness: def({
    ...both('browInnerUp', .72), ...both('browDown', .25), browKnit: .18, upperLidClose: .18, lowerLidUp: .12,
    gazePitch: .28, cornerDownL: .72, cornerDownR: .72, lowerLipRoll: .28, lowerLipTuck: .18, lipPress: .12,
    chinCompression: .28, headPitch: .10, headLean: .06, breathRate: .82, breathDepth: .75,
    speechRate: .88, speechJaw: .78, speechLip: .86, speechTension: .70, tremor: .12,
  }, { label: 'Sadness', category: 'core', vad: [-.65, -.25, .35], attack: .35, hold: 1.2, release: 1.1, asym: .07 }),
  anger: def({
    ...both('browDown', .85), browKnit: .8, upperLidClose: .28, lowerLidUp: .35, nostrilFlare: .65, noseWrinkle: .25,
    cornerDownL: .35, cornerDownR: .35, lipPress: .75, upperLipRaise: .35, lowerLipTuck: .25,
    jawClench: .85, masseter: .9, temporalis: .65, platysma: .45, headPitch: -.04, headLean: .12,
    neckTension: .7, tremor: .35, blush: .28, speechRate: 1.15, speechEnergy: 1.2, speechJaw: .95,
    speechLip: 1.12, speechTension: 1.25,
  }, { label: 'Anger', category: 'core', vad: [-.55, .85, .75], attack: .12, hold: .7, release: .35, asym: .08 }),
  fear: def({
    ...both('browInnerUp', .85), ...both('browOuterUp', .8), browKnit: .45, upperLidOpen: .85, lowerLidUp: .45,
    gazeYaw: .18, gazePitch: -.08, blinkRate: 1.8, stare: .1, nostrilFlare: .35,
    cornerSideL: .65, cornerSideR: .65, lipSpread: .75, upperLipStretch: .65, lipPress: .1,
    jawOpen: .42, jawRetract: .35, platysma: .75, neckTension: .65, headPitch: -.04, headLean: -.04,
    breathRate: 1.65, breathDepth: 1.25, pallor: .55, tremor: .55,
    speechRate: 1.18, speechEnergy: 1.15, speechJaw: 1.08, speechLip: 1.1, speechTension: 1.15,
  }, { label: 'Fear', category: 'core', vad: [-.35, .9, .25], attack: .10, hold: .35, release: .30, asym: .09 }),
  disgust: def({
    ...both('browDown', .45), browKnit: .35, upperLidClose: .22, noseWrinkle: .9, nostrilFlare: .35,
    upperLipRaise: .85, upperLipStretch: .25, cornerDownL: .25, cornerDownR: .25, cheekCompression: .35,
    lowerLipForward: .25, headYaw: .08, headRoll: .05, breathRate: .9, speechTension: 1.1,
  }, { label: 'Disgust', category: 'core', vad: [-.45, .35, .55], attack: .10, hold: .45, release: .30, asym: .12 }),
  surprise: def({
    ...both('browInnerUp', .9), ...both('browOuterUp', .95), upperLidOpen: .95, jawOpen: .8,
    lipRound: .35, lipProtrude: .15, upperLipRaise: .15, lowerLipDrop: .25,
    headPitch: -.08, headLean: -.03, breathRate: 1.25, breathDepth: 1.3, stare: .65,
    speechRate: 1.1, speechJaw: 1.15, speechLip: 1.05,
  }, { label: 'Surprise', category: 'core', vad: [.15, .85, .15], attack: .08, hold: .18, release: .22, asym: .06 }),

  contempt: def({
    ...both('browDown', .25), upperLidClose: .18, cornerUpL: .75, cornerUpR: .05,
    cornerSideL: .45, cornerSideR: -.15, cheekUpL: .45, cheekUpR: .05,
    gazeYaw: .18, headYaw: .12, headRoll: .06, lipPress: .15,
    speechRate: .96, speechLip: .94, speechTension: 1.05,
  }, { label: 'Contempt', category: 'social', vad: [-.25, .15, .8], attack: .18, hold: .8, release: .45, asym: .50 }),
  embarrassment: def({
    gazeYaw: .35, gazePitch: .32, upperLidClose: .18, ...both('browInnerUp', .25), browKnit: .25,
    cornerUpL: .25, cornerUpR: .12, cornerDownL: .15, cornerDownR: .25, cheekCompression: .25,
    lipPress: .25, headPitch: .12, headYaw: -.12, headRoll: .05, blush: .75,
    breathRate: 1.15, breathDepth: .8, speechRate: .9, speechLip: .85,
  }, { label: 'Embarrassment / Shame', category: 'social', vad: [-.45, .15, .25], attack: .25, hold: .7, release: .7, asym: .10 }),
  guilt: def({
    ...both('browInnerUp', .55), ...both('browDown', .3), upperLidClose: .25, gazePitch: .35, gazeYaw: -.2,
    cornerDownL: .55, cornerDownR: .55, lipPress: .45, lowerLipTuck: .35, chinCompression: .35,
    headPitch: .18, headLean: .1, neckTension: .25, throatTension: .35,
    breathRate: .8, breathDepth: .7, speechRate: .82, speechJaw: .72, speechLip: .8,
  }, { label: 'Guilt', category: 'social', vad: [-.6, -.15, .3], attack: .4, hold: 1, release: .9, asym: .08 }),
  pride: def({
    ...both('browOuterUp', .18), upperLidClose: .05, cornerUpL: .32, cornerUpR: .32,
    cheekUpL: .18, cheekUpR: .18, headPitch: -.12, headLean: -.06, neckTension: .2,
    gazePitch: -.05, breathDepth: 1.1, speechRate: .96, speechEnergy: 1.05, speechLip: .95,
  }, { label: 'Pride / Confidence', category: 'social', vad: [.55, .25, .85], attack: .3, hold: 1, release: .6, asym: .06 }),
  envy: def({
    ...both('browDown', .35), browKnit: .25, upperLidClose: .35, lowerLidUp: .25,
    gazeYaw: .38, gazePitch: .08, cornerSideL: .3, cornerSideR: -.25,
    cornerDownL: .25, cornerDownR: .1, lipPress: .45, jawClench: .35, masseter: .45,
    headYaw: .1, headRoll: -.04, tremor: .15, speechTension: 1.1,
  }, { label: 'Envy / Jealousy', category: 'social', vad: [-.25, .45, .55], attack: .2, hold: .8, release: .5, asym: .18 }),
  love: def({
    ...both('browInnerUp', .18), ...both('browOuterUp', .12), upperLidClose: .12, lowerLidUp: .25,
    cheekUpL: .45, cheekUpR: .45, cornerUpL: .42, cornerUpR: .42, cornerSideL: .12, cornerSideR: .12,
    upperLipRaise: .08, headRoll: .08, headYaw: -.04, gazePitch: -.03, blinkRate: .65,
    blush: .3, breathRate: .75, breathDepth: .9, speechRate: .85, speechJaw: .9, speechLip: .9, speechTension: .75,
  }, { label: 'Love / Tenderness', category: 'social', vad: [.7, .1, .55], attack: .45, hold: 1.4, release: 1, asym: .07 }),

  confusion: def({
    browInnerUpL: .65, browInnerUpR: .12, browOuterUpL: .15, browOuterUpR: .55,
    browDownL: .12, browDownR: .35, browKnit: .2, upperLidClose: .15,
    gazeYaw: -.18, gazePitch: -.05, cornerSideL: .25, cornerSideR: -.2,
    lipPress: .2, jawOpen: .08, headRoll: .12, headYaw: -.08, speechRate: .95, speechLip: .9,
  }, { label: 'Confusion', category: 'cognitive', vad: [-.1, .35, .35], attack: .18, hold: .6, release: .4, asym: .35 }),
  skepticism: def({
    browInnerUpL: .12, browInnerUpR: .55, browOuterUpL: .1, browOuterUpR: .7,
    browDownL: .25, browDownR: .08, upperLidClose: .28, lowerLidUp: .18,
    gazeYaw: .12, cornerSideL: -.18, cornerSideR: .35, cornerUpR: .22,
    lipPress: .18, headYaw: .08, headRoll: -.05, speechRate: .94, speechLip: .92,
  }, { label: 'Skepticism / Doubt', category: 'cognitive', vad: [-.15, .25, .65], attack: .18, hold: .7, release: .45, asym: .40 }),
  curiosity: def({
    ...both('browInnerUp', .35), ...both('browOuterUp', .45), upperLidOpen: .25,
    gazePitch: -.04, cornerUpL: .12, cornerUpR: .12, lipRound: .12, jawOpen: .12,
    headPitch: -.06, headLean: .1, headRoll: .06, breathRate: 1.05, speechRate: 1.02,
  }, { label: 'Curiosity / Interest', category: 'cognitive', vad: [-.1, .35, .35], attack: .22, hold: .7, release: .5, asym: .08 }),
  concentration: def({
    ...both('browDown', .55), browKnit: .65, upperLidClose: .12, lowerLidUp: .18,
    gazePitch: -.02, stare: .85, blinkRate: .45, cornerDownL: .1, cornerDownR: .1,
    lipPress: .35, jawClench: .55, masseter: .65, temporalis: .45,
    headPitch: -.03, headLean: .08, neckTension: .35, tremor: .12,
    speechRate: .92, speechJaw: .85, speechLip: .9, speechTension: 1.15,
  }, { label: 'Concentration / Determination', category: 'cognitive', vad: [-.25, .55, .8], attack: .25, hold: 1, release: .55, asym: .06 }),
  boredom: def({
    upperLidClose: .65, lowerLidUp: .15, gazePitch: .18, gazeYaw: .12, blinkRate: .4,
    cornerDownL: .25, cornerDownR: .25, lipPress: .08, jawOpen: .08, masseter: .1,
    headPitch: .12, headLean: .04, breathRate: .6, breathDepth: .65,
    speechRate: .78, speechJaw: .7, speechLip: .78, speechTension: .65,
  }, { label: 'Boredom / Apathy', category: 'cognitive', vad: [-.45, -.65, .25], attack: .5, hold: 1.2, release: 1, asym: .08 }),

  anxiety: def({
    ...both('browInnerUp', .65), ...both('browDown', .35), browKnit: .45,
    upperLidOpen: .25, lowerLidUp: .25, gazeYaw: .25, gazePitch: .08, blinkRate: 2.2,
    cornerDownL: .25, cornerDownR: .25, lipPress: .35, lowerLipTuck: .45, lipBite: .25,
    jawOpen: .12, jawClench: .25, masseter: .35, platysma: .35, throatTension: .45,
    headPitch: .06, headYaw: -.08, neckTension: .45, breathRate: 1.8, breathDepth: 1.25,
    tremor: .65, pallor: .18, speechRate: 1.15, speechJaw: .9, speechLip: .95, speechTension: 1.2,
  }, { label: 'Anxiety / Worry', category: 'nuanced', vad: [-.35, .75, .3], attack: .16, hold: .45, release: .35, asym: .10 }),
  relief: def({
    ...both('browInnerUp', .2), ...both('browOuterUp', .1), upperLidClose: .35,
    cheekUpL: .25, cheekUpR: .25, cornerUpL: .35, cornerUpR: .35,
    lipRound: .15, jawOpen: .18, lowerLipDrop: .12, headPitch: .12, headLean: .08,
    breathRate: .7, breathDepth: 1.35, blush: .15, speechRate: .85, speechJaw: .85, speechLip: .9, speechTension: .7,
  }, { label: 'Relief', category: 'nuanced', vad: [.35, -.35, .45], attack: .12, hold: .55, release: .8, asym: .07 }),
  frustration: def({
    ...both('browDown', .8), browKnit: .75, nostrilFlare: .7, noseWrinkle: .25,
    upperLidClose: .25, lowerLidUp: .35, lipPress: .8, lipRound: .2, lowerLipTuck: .35,
    jawClench: .75, masseter: .85, platysma: .4, headPitch: .06, headLean: .08,
    neckTension: .6, tremor: .45, blush: .35, speechRate: 1.12, speechJaw: .9, speechLip: 1.08, speechTension: 1.3,
  }, { label: 'Frustration / Irritation', category: 'nuanced', vad: [-.6, .7, .55], attack: .10, hold: .45, release: .3, asym: .10 }),
  amusement: def({
    ...both('browOuterUp', .25), upperLidClose: .25, lowerLidUp: .4,
    cheekUpL: .65, cheekUpR: .45, cornerUpL: .8, cornerUpR: .55,
    cornerSideL: .35, cornerSideR: .15, upperLipRaise: .2, jawOpen: .22, lipRound: .12,
    headRoll: .06, headPitch: -.04, shoulderBounce: .5, blush: .18, blinkRate: 1.1,
    speechRate: 1.12, speechEnergy: 1.15, speechJaw: 1.08, speechLip: 1.08,
  }, { label: 'Amusement / Playfulness', category: 'nuanced', vad: [.65, .65, .45], attack: .14, hold: .65, release: .4, asym: .30 }),
  shock: def({
    ...both('browInnerUp', 1), ...both('browOuterUp', 1), browKnit: .35,
    upperLidOpen: 1, lowerLidUp: .1, gazePitch: -.08, blinkRate: .08, stare: .9,
    nostrilFlare: .45, cornerSideL: .35, cornerSideR: .35, lipSpread: .35,
    upperLipRaise: .25, lowerLipDrop: .65, lowerLipTuck: .45, jawOpen: 1, jawRetract: .55,
    platysma: .9, neckTension: .9, headPitch: -.12, headLean: -.08,
    breathRate: 1.8, breathDepth: 1.5, pallor: .75, tremor: .45,
    speechRate: 1.2, speechJaw: 1.2, speechLip: 1.15, speechTension: 1.2,
  }, { label: 'Shock / Horror', category: 'nuanced', vad: [-.25, 1, .15], attack: .06, hold: .16, release: .24, asym: .08 }),
  empathy: def({
    ...both('browInnerUp', .55), ...both('browDown', .15), upperLidClose: .12, lowerLidUp: .2,
    gazePitch: .08, cornerDownL: .25, cornerDownR: .25, cornerUpL: .18, cornerUpR: .18,
    cheekUpL: .25, cheekUpR: .25, lipPress: .08, headRoll: .1, headYaw: -.05, headPitch: .06,
    neckTension: .1, breathRate: .8, breathDepth: .85, speechRate: .88, speechLip: .9, speechTension: .75,
  }, { label: 'Empathy / Compassion', category: 'nuanced', vad: [.45, -.1, .45], attack: .35, hold: 1, release: .8, asym: .07 }),
  excitement: def({
    ...both('browInnerUp', .35), ...both('browOuterUp', .65), upperLidOpen: .55, lowerLidUp: .25,
    cheekUpL: .65, cheekUpR: .65, cornerUpL: .85, cornerUpR: .85, cornerSideL: .25, cornerSideR: .25,
    upperLipRaise: .25, lowerLipDrop: .25, jawOpen: .45, lipRound: .2, lipSpread: .25,
    headPitch: -.08, headLean: -.04, shoulderBounce: .7, blush: .4,
    breathRate: 1.55, breathDepth: 1.35, blinkRate: 1.25,
    speechRate: 1.22, speechEnergy: 1.3, speechJaw: 1.18, speechLip: 1.15, speechTension: 1.05,
  }, { label: 'Excitement / Euphoria', category: 'nuanced', vad: [.8, .9, .6], attack: .12, hold: .65, release: .45, asym: .08 }),
  nostalgia: def({
    ...both('browInnerUp', .45), ...both('browOuterUp', .15), upperLidClose: .18, lowerLidUp: .25,
    cheekUpL: .5, cheekUpR: .5, cornerUpL: .5, cornerUpR: .5, cornerDownL: .12, cornerDownR: .12,
    gazePitch: .22, gazeYaw: -.12, blinkRate: .65, headRoll: .06, headPitch: .08,
    breathRate: .7, breathDepth: .85, blush: .12, speechRate: .82, speechJaw: .85, speechLip: .88, speechTension: .7,
  }, { label: 'Nostalgia / Bittersweet', category: 'nuanced', vad: [.25, -.25, .35], attack: .4, hold: 1.1, release: 1.1, asym: .08 }),
  fatigue: def({
    upperLidClose: .75, lowerLidUp: .2, gazePitch: .25, blinkRate: .35,
    cornerDownL: .3, cornerDownR: .3, lipPress: .08, jawOpen: .12, masseter: .12,
    cheekCompression: .2, headPitch: .2, headLean: .1, neckTension: .15,
    breathRate: .55, breathDepth: .7, speechRate: .72, speechJaw: .65, speechLip: .75, speechTension: .6, tremor: .08,
  }, { label: 'Fatigue / Exhaustion', category: 'nuanced', vad: [-.5, -.6, .2], attack: .55, hold: 1.2, release: 1.2, asym: .07 }),
});

export const EMOTION_ALIASES = Object.freeze({
  happiness: 'joy', happy: 'joy', sad: 'sadness', grief: 'sadness', shame: 'embarrassment',
  confidence: 'pride', jealousy: 'envy', tenderness: 'love', doubt: 'skepticism', interest: 'curiosity',
  determination: 'concentration', apathy: 'boredom', worry: 'anxiety', irritation: 'frustration',
  playfulness: 'amusement', horror: 'shock', compassion: 'empathy', euphoria: 'excitement',
  bittersweet: 'nostalgia', exhaustion: 'fatigue',
});
const emotionKey = value => String(value || 'neutral').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
export function normalizeEmotion(name) {
  const key = emotionKey(name);
  for (const [id, definition] of Object.entries(EMOTION_LIBRARY)) {
    if (emotionKey(id) === key || emotionKey(definition.label) === key) return id;
  }
  for (const [alias, id] of Object.entries(EMOTION_ALIASES)) if (emotionKey(alias) === key) return id;
  return 'neutral';
}
export const emotionNames = () => Object.keys(EMOTION_LIBRARY);

const LIMITS = {
  gazeYaw: .55, gazePitch: .38, headPitch: .24, headYaw: .28, headRoll: .18, headLean: .16,
  neckTension: 1, shoulderBounce: 1, blinkRate: 3, stare: 1, tremor: 1,
  breathRate: 2.2, breathDepth: 2, speechRate: 1.5, speechEnergy: 1.5,
  speechJaw: 1.35, speechLip: 1.3, speechTension: 1.5,
};
function pairClamp(o, a, b, max = 1) {
  const x = Math.max(0, o[a] || 0), y = Math.max(0, o[b] || 0), sum = x + y;
  if (sum > max) { const k = max / sum; o[a] *= k; o[b] *= k; }
}

/** Blend weighted definitions and resolve opposing anatomical activations. */
export function blendEmotions(weights, options = {}) {
  const out = blank(), list = (weights || []).filter(w => w && EMOTION_LIBRARY[normalizeEmotion(w.name)] && +w.weight > 0);
  const total = list.reduce((n, w) => n + +w.weight, 0) || 1, normalize = options.normalize !== false;
  let asym = 0, weightSum = 0;
  for (const w of list) {
    const id = normalizeEmotion(w.name), d = EMOTION_LIBRARY[id], weight = (+w.weight) / (normalize ? total : 1), intensity = curve(w.intensity ?? 1);
    if (!Number.isFinite(weight) || weight <= 0) continue;
    weightSum += weight; asym += (d.asym ?? .08) * weight * intensity;
    for (const k of EMOTION_FIELDS) {
      // Multipliers have a neutral value of one. A missing channel must not
      // accidentally mute speech when a preset only describes upper-face muscles.
      const value = MULTIPLIERS.has(k) ? (d.channels[k] ?? 1) : (d.channels[k] || 0);
      if (MULTIPLIERS.has(k)) out[k] += (value - 1) * weight * intensity;
      else out[k] += value * weight * intensity;
    }
  }
  // Opposing muscle groups share the available range instead of adding into a
  // distorted mesh. Some compounds intentionally retain a small trace of both.
  pairClamp(out, 'upperLidOpen', 'upperLidClose', 1.15);
  pairClamp(out, 'lipRound', 'lipSpread', 1.15);
  pairClamp(out, 'upperLipForward', 'upperLipBackward', 1.1);
  pairClamp(out, 'lowerLipForward', 'lowerLipBackward', 1.1);
  pairClamp(out, 'jawOpen', 'jawClench', 1.05);
  for (const side of ['L', 'R']) {
    pairClamp(out, 'browInnerUp' + side, 'browDown' + side, 1.1);
    pairClamp(out, 'browOuterUp' + side, 'browDown' + side, 1.1);
  }
  for (const side of ['L', 'R']) {
    pairClamp(out, 'cornerUp' + side, 'cornerDown' + side, 1.15);
    out['cornerSide' + side] = clamp(out['cornerSide' + side], -1, 1);
  }
  const baseAsym = clamp(options.asymmetry ?? .08, 0, .65);
  asym = clamp(Math.max(baseAsym, asym), 0, .65);
  out.asymL = 1 + (hash(options.seed ?? 1, 21) - .5) * 2 * asym;
  out.asymR = 1 + (hash(options.seed ?? 1, 22) - .5) * 2 * asym;
  for (const k of EMOTION_FIELDS) {
    if (!PAIRED.has(k.slice(0, -1)) || !/[LR]$/.test(k)) continue;
    out[k] *= k.endsWith('L') ? out.asymL : out.asymR;
  }
  // Asymmetry is applied after the first conflict pass; clamp once more so a
  // large left/right variation cannot reintroduce an opposing-muscle overload.
  for (const side of ['L', 'R']) {
    pairClamp(out, 'cornerUp' + side, 'cornerDown' + side, 1.15);
    pairClamp(out, 'browInnerUp' + side, 'browDown' + side, 1.1);
    pairClamp(out, 'browOuterUp' + side, 'browDown' + side, 1.1);
  }
  for (const k of EMOTION_FIELDS) {
    const limit = LIMITS[k] ?? 1;
    if (MULTIPLIERS.has(k)) out[k] = clamp(out[k], k === 'breathRate' || k === 'speechRate' ? .55 : .5, limit);
    else if (['gazeYaw', 'gazePitch', 'headPitch', 'headYaw', 'headRoll', 'headLean', 'cornerSideL', 'cornerSideR'].includes(k)) out[k] = clamp(out[k], -limit, limit);
    else out[k] = clamp(out[k], 0, limit);
  }
  // Sustained high tension has a tiny, deterministic organic tremor.
  const tremor = ss(.25, .85, out.tremor), q = Math.sin((options.time || 0) * 43 + (options.seed || 1));
  if (tremor > 0) {
    out.browDownL = clamp(out.browDownL + q * tremor * .012, 0, 1);
    out.browDownR = clamp(out.browDownR - q * tremor * .012, 0, 1);
    out.cornerDownL = clamp(out.cornerDownL + q * tremor * .010, 0, 1);
    out.cornerDownR = clamp(out.cornerDownR - q * tremor * .010, 0, 1);
  }
  out.weightSum = weightSum;
  return out;
}

const REGION_RULES = [
  ['upperFace', k => /brow|Lid|gaze|nose|nostril|eyeSquint|stare/.test(k)],
  ['lowerFace', k => /lip|corner|cheek|chin|jaw|masseter|temporalis|tongue|platysma|throat/.test(k)],
  ['brows', k => /brow/.test(k)], ['eyes', k => /Lid|gaze|eyeSquint|stare/.test(k)],
  ['nose', k => /nose|nostril/.test(k)], ['mouth', k => /lip|corner|cheek|chin/.test(k)],
  ['jaw', k => /jaw|masseter|temporalis|tongue/.test(k)], ['gaze', k => /gaze|stare/.test(k)],
  ['posture', k => /head|neck|shoulder|platysma|throat/.test(k)],
  ['breathing', k => /breath/.test(k)], ['skin', k => /blush|pallor/.test(k)],
];
// Region tests are invariant; precompute them instead of running hundreds of
// regular expressions for every character on every animation frame.
const REGION_CHANNELS = REGION_RULES.map(([region, test]) => [region, EMOTION_FIELDS.filter(test)]);

/** Extract optional SSML-like emotion cues without feeding tags to the viseme reader.
 * Both <emotion name="joy"> and <emote emotion="sadness"> are accepted. Other
 * SSML tags are removed from the speech text; their contents remain speech.
 * `charIndex` is measured in visible characters, not in markup bytes. */
export function parseEmotionMarkup(source) {
  if (typeof source !== 'string') return { text: source, cues: [] };
  const cues = [], tags = /<\s*\/?\s*[A-Za-z][^>]*>/g;
  let visible = '', cursor = 0, match;
  while ((match = tags.exec(source))) {
    visible += source.slice(cursor, match.index); cursor = match.index + match[0].length;
    const tag = match[0];
    if (/^<\s*\//.test(tag) || /^<\s*(?:emotion|emote)\b/i.test(tag) === false) continue;
    const attrs = {};
    for (const m of tag.matchAll(/([\w-]+)\s*=\s*["']([^"']*)["']/g)) attrs[m[1].toLowerCase()] = m[2];
    const name = attrs.name || attrs.emotion || attrs.emote;
    if (!name) continue;
    const explicitAt = attrs.at ?? attrs.time;
    cues.push({
      emotion: name, intensity: attrs.intensity === undefined ? 1 : finite(attrs.intensity, 1),
      at: explicitAt === undefined ? undefined : +explicitAt,
      duration: optionalFinite(attrs.duration),
      attack: optionalFinite(attrs.attack),
      release: optionalFinite(attrs.release),
      charIndex: visible.length,
    });
  }
  visible += source.slice(cursor);
  for (const cue of cues) if (cue.at === undefined || !Number.isFinite(cue.at)) delete cue.at;
  return { text: visible, cues };
}

export class EmotionSystem {
  constructor(options = {}) {
    this.seed = options.seed ?? 1; this.params = options.params || {};
    this.time = 0; this.primary = 'neutral'; this.secondary = null; this.blend = 0; this.intensity = 1;
    this.secondaryIntensity = 1; this.mode = 'preset'; this.vad = { valence: 0, arousal: 0, dominance: 0 };
    this.overrides = { upperFace: 1, lowerFace: 1, brows: 1, eyes: 1, nose: 1, mouth: 1, jaw: 1, gaze: 1, posture: 1, breathing: 1, skin: 1 };
    this.state = blank(); this.target = blank(); this.trigger = null; this.micro = null; this.cues = [];
    this.microExpressions = false; this.audioEmotion = false; this.audioMetrics = { energy: 0, pitch: 0 };
    this._nextMicro = 5 + hash(this.seed, 3) * 5; this._nextBlink = 2 + hash(this.seed, 4) * 3; this._blinkStart = -10;
    this._nextSaccade = 1 + hash(this.seed, 12) * 2; this._saccadeTarget = { x: 0, y: 0 }; this.breathPhase = 0;
    this.setParameters(this.params);
  }
  setParameters(params = {}) {
    this.params = params;
    if (params.microExpressions !== undefined) this.microExpressions = !!params.microExpressions;
    if (params.audioEmotion !== undefined) this.audioEmotion = !!params.audioEmotion;
    return this;
  }
  /** Clear transient expression and timing without discarding caller settings. */
  reset() {
    this.time = 0; this.primary = 'neutral'; this.secondary = null; this.blend = 0; this.intensity = 1; this.secondaryIntensity = 1;
    this.mode = 'preset'; this.vad = { valence: 0, arousal: 0, dominance: 0 }; this.vadEnabled = false; this.transitionDuration = undefined;
    this.trigger = null; this.micro = null; this.cues.length = 0; this.audioMetrics = { energy: 0, pitch: 0 }; this.breathPhase = 0;
    this.state = blank(); this.target = blank(); this._saccadeTarget = { x: 0, y: 0 };
    this._nextMicro = 5 + hash(this.seed, 3) * 5; this._nextBlink = 2 + hash(this.seed, 4) * 3; this._blinkStart = -10;
    this._nextSaccade = 1 + hash(this.seed, 12) * 2;
    this.setParameters(this.params);
    return this.state;
  }
  setEmotion(name, intensity = 1, options = {}) {
    if (name && typeof name === 'object') { options = name; name = options.primary ?? options.emotion ?? 'neutral'; intensity = options.intensity ?? 1; }
    const secondary = options.secondary ?? null, blend = options.blend ?? (secondary ? .5 : 0);
    return this.setEmotions(name, secondary, blend, intensity, options);
  }
  setEmotions(primary = 'neutral', secondary = null, blend = .5, intensity = 1, options = {}) {
    if (primary && typeof primary === 'object') {
      options = primary; primary = options.primary ?? options.emotion ?? 'neutral'; secondary = options.secondary ?? null;
      blend = options.blend ?? .5; intensity = options.intensity ?? 1;
    }
    this.primary = normalizeEmotion(primary); this.secondary = secondary ? normalizeEmotion(secondary) : null;
    this.blend = clamp(finite(blend)); this.intensity = clamp(finite(intensity)); this.secondaryIntensity = clamp(finite(options.secondaryIntensity, 1));
    this.mode = 'preset'; this.vadEnabled = false; this.transitionDuration = optionalFinite(options.duration);
    return this.state;
  }
  setVAD(valence = 0, arousal = 0, dominance = 0, options = {}) {
    if (valence && typeof valence === 'object') { options = valence; valence = options.valence ?? 0; arousal = options.arousal ?? 0; dominance = options.dominance ?? 0; }
    this.vad = { valence: clamp(finite(valence), -1, 1), arousal: clamp(finite(arousal), -1, 1), dominance: clamp(finite(dominance), -1, 1) };
    this.mode = 'vad'; this.vadEnabled = true; this.intensity = clamp(finite(options.intensity ?? this.intensity, this.intensity ?? 1));
    return this.vadWeights();
  }
  clearVAD() { this.mode = 'preset'; this.vadEnabled = false; return this.state; }
  setEmotionOverrides(patch = {}) {
    for (const [k, v] of Object.entries(patch)) if (k in this.overrides && Number.isFinite(+v)) this.overrides[k] = clamp(+v);
    return { ...this.overrides };
  }
  setMicroExpressions(enabled) {
    this.microExpressions = !!enabled; if (this.params) this.params.microExpressions = this.microExpressions;
    this._nextMicro = this.time + 2 + hash(this.seed, 8) * 4; return this.microExpressions;
  }
  triggerEmotion(name, intensity = 1, options = {}) {
    const id = normalizeEmotion(name), d = EMOTION_LIBRARY[id];
    const duration = Math.max(.12, finite(options.duration, d.attack + d.hold + d.release));
    const attack = clamp(finite(options.attack, d.attack), .01, duration * .45), release = clamp(finite(options.release, d.release), .01, duration * .55);
    this.trigger = { name: id, intensity: clamp(finite(intensity, 1)), start: this.time, duration, attack, release };
    return this.trigger;
  }
  queueEmotionCue(cue = {}) {
    if (!cue || !cue.emotion) return this;
    this.cues.push({ ...cue, at: Math.max(0, +cue.at || 0), fired: false }); return this;
  }
  clearEmotionCues() { this.cues.length = 0; return this; }
  setSentimentCue(cue = {}) { return this.setVAD(cue); }
  setAudioMetrics(energy = 0, pitch = 0) {
    this.audioMetrics = { energy: clamp(+energy || 0), pitch: clamp(+pitch || 0) };
    if (this.audioEmotion) {
      const e = this.audioMetrics, v = clamp((e.energy - .5) * 1.5 + (e.pitch - .5) * .35, -1, 1), a = clamp(e.energy * .9 + e.pitch * .25, 0, 1) * 2 - 1;
      this.setVAD(v, a, 0, { intensity: clamp(.25 + e.energy * .75) });
    }
    return this.audioMetrics;
  }
  enableAudioEmotion(enabled) {
    this.audioEmotion = !!enabled; if (this.params) this.params.audioEmotion = this.audioEmotion;
    return this.audioEmotion;
  }

  vadWeights() {
    const { valence: v, arousal: a, dominance: d } = this.vad, anchors = [];
    for (const [name, definition] of Object.entries(EMOTION_LIBRARY)) {
      const q = definition.vad; if (!q) continue;
      const distance = ((q[0] - v) / 1.1) ** 2 + ((q[1] - a)) ** 2 + ((q[2] - d) / 1.2) ** 2;
      anchors.push({ name, weight: Math.exp(-distance / .32) * (name === 'neutral' ? 1.35 : 1) });
    }
    anchors.sort((x, y) => y.weight - x.weight); const keep = anchors.slice(0, 5), sum = keep.reduce((n, w) => n + w.weight, 0) || 1;
    const selected = keep.filter(w => w.weight / sum > .015), selectedSum = selected.reduce((n, w) => n + w.weight, 0) || 1;
    return selected.map(w => ({ name: w.name, weight: w.weight / selectedSum, intensity: this.intensity }));
  }
  _baseWeights() {
    if (this.mode === 'vad') return this.vadWeights();
    const b = this.blend, list = [];
    if (this.primary) list.push({ name: this.primary, weight: 1 - (this.secondary ? b : 0), intensity: this.intensity });
    if (this.secondary && b > 0) list.push({ name: this.secondary, weight: b, intensity: this.secondaryIntensity * this.intensity });
    return list.length ? list : [{ name: 'neutral', weight: 1, intensity: 1 }];
  }
  _extraWeights() {
    const out = [], envelope = (item) => {
      const local = this.time - item.start; if (local < 0 || local > item.duration) return 0;
      return ss(0, Math.max(.01, item.attack), local) * (1 - ss(Math.max(item.attack, item.duration - item.release), item.duration, local));
    };
    if (this.trigger) { const w = envelope(this.trigger) * this.trigger.intensity; if (w > 0) out.push({ name: this.trigger.name, weight: w, intensity: 1 }); else if (this.time - this.trigger.start > this.trigger.duration) this.trigger = null; }
    if (this.micro) { const w = envelope(this.micro) * this.micro.intensity; if (w > 0) out.push({ name: this.micro.name, weight: w, intensity: 1 }); else if (this.time - this.micro.start > this.micro.duration) this.micro = null; }
    return out;
  }
  _updateCues(speechTime, speaking = true) {
    if (!speaking) return;
    for (const cue of this.cues) if (!cue.fired && speechTime >= cue.at) {
      cue.fired = true; this.triggerEmotion(cue.emotion, cue.intensity ?? 1, { duration: cue.duration, attack: cue.attack, release: cue.release });
    }
  }
  _updateMicro() {
    if (!this.microExpressions) return;
    if (this.time >= this._nextMicro && !this.micro) {
      const choices = ['surprise', 'joy', 'confusion', 'amusement', 'anxiety'], n = Math.floor(hash(this.seed, Math.floor(this.time * 10)) * choices.length);
      this.micro = { name: choices[n], start: this.time, duration: .18 + hash(this.seed, 9) * .20, intensity: .12 + hash(this.seed, 10) * .18, attack: .06, release: .12 };
      this._nextMicro = this.time + 5 + hash(this.seed, 11) * 8;
    }
  }
  _updateSaccades(dt) {
    const stare = clamp(this.state.stare || 0), amplitude = 1 - stare * .82;
    if (this.time >= this._nextSaccade) {
      const n = Math.floor(this.time * 10);
      this._saccadeTarget.x = (hash(this.seed, n + 20) - .5) * .52 * amplitude;
      this._saccadeTarget.y = (hash(this.seed, n + 21) - .5) * .24 * amplitude;
      this._nextSaccade = this.time + .45 + hash(this.seed, n + 22) * 1.35;
    }
    this.state.saccadeX = damp(this.state.saccadeX || 0, this._saccadeTarget.x, 20, dt);
    this.state.saccadeY = damp(this.state.saccadeY || 0, this._saccadeTarget.y, 20, dt);
    const tremor = clamp(this.state.tremor || 0), phase = this.time * 37 + this.seed;
    this.state.headTremor = Math.sin(phase) * tremor * .0025;
    this.state.nod = Math.sin(this.time * 1.7 + this.seed) * clamp(this.state.shoulderBounce || 0) * .012;
  }
  _updateBreath(dt) {
    const rate = clamp(this.state.breathRate || 1, .2, 3), depth = clamp(this.state.breathDepth || 1, .2, 2);
    this.breathPhase = (this.breathPhase + dt * rate * .25) % 1;
    this.state.breathPhase = this.breathPhase;
    this.state.breath = (.5 - .5 * Math.cos(this.breathPhase * Math.PI * 2)) * depth;
    this.state.neckPitch = Math.sin(this.breathPhase * Math.PI * 2) * clamp(this.state.neckTension || 0) * .006;
    this.state.neckYaw = Math.sin(this.time * .7 + this.seed) * clamp(this.state.headLean || 0) * .008;
  }
  _updateBlink(dt) {
    const rate = clamp(this.state.blinkRate || 1, .05, 3), stare = clamp(this.state.stare || 0);
    if (this.time > this._nextBlink) {
      this._blinkStart = this.time;
      this._nextBlink = this.time + (0.75 + hash(this.seed, Math.floor(this.time * 10)) * .5) / Math.max(.12, rate);
    }
    const duration = lerp(.20, .32, clamp(1 - rate / 2)), b = (this.time - this._blinkStart) / duration;
    this.state.blink = b >= 0 && b < 1 ? (b < .35 ? ss(0, .35, b) : 1 - ss(.35, 1, b)) * (1 - stare * .85) : 0;
  }
  update(dt, info = {}) {
    dt = clamp(Number.isFinite(dt) ? dt : 0, 0, .1); this.time += dt;
    this._updateCues(info.speechTime ?? this.time, info.speaking !== false); this._updateMicro();
    const weights = [...this._baseWeights(), ...this._extraWeights()];
    const target = blendEmotions(weights, { seed: this.seed, asymmetry: this.params.emotionAsymmetry ?? this.params.asymmetry ?? .08, time: this.time, normalize: false });
    // Region overrides are deliberately applied after conflict clamping, so a
    // caller can reduce the upper face without weakening speech-critical mouth shapes.
    for (const [region, channels] of REGION_CHANNELS) for (const k of channels) if (!MULTIPLIERS.has(k) || region === 'breathing') target[k] *= this.overrides[region] ?? 1;
    if (info.upperFace !== undefined) for (const k of REGION_CHANNELS[0][1]) target[k] *= clamp(info.upperFace);
    if (info.lowerFace !== undefined) for (const k of REGION_CHANNELS[1][1]) target[k] *= clamp(info.lowerFace);
    this.target = target;
    const dominant = EMOTION_LIBRARY[normalizeEmotion(this.primary)] || EMOTION_LIBRARY.neutral;
    const attack = Math.max(.035, this.transitionDuration ?? dominant.attack ?? .2), release = Math.max(.05, dominant.release ?? .4);
    let delta = 0, direction = 0;
    for (const k of EMOTION_FIELDS) {
      const before = this.state[k], difference = target[k] - before;
      delta += Math.abs(difference); direction += Math.sign(difference) * Math.abs(difference);
      const rising = difference > 0, rate = rising ? 1 / attack : 1 / release;
      // Brows and eyes lead the mouth during onset; cheeks follow the smile.
      const phased = /brow|Lid|gaze|nose|nostril/.test(k) ? 1.35 : /cheek|corner|lip/.test(k) ? .82 : 1;
      this.state[k] = damp(before, target[k], rate * phased, dt);
    }
    for (const k of ['asymL', 'asymR']) this.state[k] = damp(this.state[k], target[k], 8, dt);
    this._updateSaccades(dt); this._updateBreath(dt); this._updateBlink(dt);
    this.state.phase = delta > .08 ? (direction >= 0 ? 'attack' : 'release') : 'hold';
    return this.state;
  }
  snapshot() {
    return { primary: this.primary, secondary: this.secondary, blend: this.blend, intensity: this.intensity, mode: this.mode, vad: { ...this.vad }, overrides: { ...this.overrides }, microExpressions: this.microExpressions, state: { ...this.state } };
  }
}
