// Phenotype: one parameter set -> weights for the anatomical shape targets.
// Sex differences come from measured adult male/female base shapes, not from ad-hoc offsets.
import { clamp, lerp, ss, rng } from '../core/math.js';

export const DEFAULTS = {
  seed: 1, gender: 0, age: 27, african: .15, asian: .15, caucasian: .7, heightCm: 168, muscle: .55, weight: .48, proportions: .75, bust: .5, bustFirm: .7, asym: .35,
  // body regions
  shoulders: 0, chestDepth: 0, vtaper: 0, pecs: 0, waist: 0, belly: 0, abs: .2, definition: .6, hips: 0, glutes: 0, torsoLen: 0, neckW: 0, upperArm: 0, forearm: 0, armFat: 0, handSize: 0, thigh: 0, calf: 0, legFat: 0, legLen: 0, footSize: 0,
  // face
  headShape: 0, faceWidth: 0, faceFat: 0, jaw: 0, chin: 0, chinProj: 0, cleft: 0, cheekbones: 0, cheeks: 0, forehead: 0, noseW: 0, noseL: 0, noseProj: 0, bridge: 0, noseTip: 0, nostrils: 0, eyeSize: 0, eyeSpace: 0, eyeTilt: 0, eyeFold: 0, eyeBags: 0, browH: 0, browA: 0, browRidge: 0, mouthW: 0, upperLip: 0, lowerLip: 0, cupid: 0, earSize: 0, earWing: 0,
  // skin
  melanin: .22, warmth: .5, redness: .45, freckles: .1, spots: .4, pores: .6, oil: .4, sss: .7, veins: .3, tan: 0, makeup: .35, lipColor: '#b2474a', bodyHair: .1,
  // hair & eyes
  hair: 'long01', hairColor: '#3a2417', gray: 0, beard: 'None', brow: 'brow05', lashes: 'lashes1', eye: 'eye_brown',
  // clothing
  outfit: 'tshirt+wool_pants', shoes: 'shoes06', topColor: '#d8d2c6', bottomColor: '#39445a', shoeColor: '#ffffff', fabric: 'denim', belt: true, beltColor: '#3a2416', skirt: false, necklace: true, earrings: true, watch: false, bandana: false, bandanaColor: '#8f2a2a', bag: false, glasses: false,
};
export const HAIR = { None: 'Bald', buzz: 'Buzz cut', short01: 'Short textured', short02: 'Short messy', short04: 'Short side-swept', short03: 'Short sleek', afro01: 'Afro curls', bob01: 'Layered bob', bob02: 'Rounded bob', bob_blunt: 'Blunt bob', bob_curled: 'Curled bob', bob_inverted: 'Inverted bob', long01: 'Long straight', ponytail01: 'Ponytail', braid01: 'Braid' };
export const BEARDS = ['None', 'Stubble', 'Moustache', 'Goatee', 'Short beard', 'Full beard'];
export const OUTFITS = {
  basewear: 'Basewear', 'tshirt+wool_pants': 'Fitted tee + trousers', 'sweater+wool_pants': 'Knit sweater + trousers', 'polo+wool_pants': 'Polo + trousers', 'camisole+wool_pants': 'Camisole + trousers', 'halter+wool_pants': 'Halter + trousers',
  'tee_f+skirt': 'Tee + flowing skirt (cloth sim)', 'camisole+skirt': 'Camisole + flowing skirt (cloth sim)', female_casualsuit01: 'Tee + jeans (W)', female_casualsuit02: 'Tee + denim shorts', female_sportsuit01: 'Sportswear', female_elegantsuit01: 'Blouse + pencil skirt',
  male_casualsuit01: 'Denim shirt + jeans', male_casualsuit03: 'Striped shirt + jeans', male_casualsuit04: 'Tee + jeans (M)', male_casualsuit05: 'Field jacket + jeans', male_casualsuit06: 'White tee + jeans', male_casualsuit02: 'Long sleeve + jeans', male_elegantsuit01: 'Suit & tie', male_worksuit01: 'Dungarees' };
export const FABRICS = { denim: 'Denim', cargo: 'Cargo twill', cotton: 'Cotton jersey', wool: 'Wool', stretch: 'Technical stretch' };
/** calibrated skin tones: melanin, undertone and redness that belong together */
export const TONES = { Fair: { melanin: .06, warmth: .42, redness: .55 }, 'Warm olive': { melanin: .30, warmth: .68, redness: .36 }, Tan: { melanin: .44, warmth: .60, redness: .36 }, Brown: { melanin: .60, warmth: .58, redness: .30 }, 'Deep brown': { melanin: .78, warmth: .54, redness: .24 }, 'Rich dark': { melanin: .95, warmth: .48, redness: .18 } };
export const SHOES = { None: 'Barefoot', shoes06: 'Trainers', shoes02: 'Trail shoes', shoes01: 'Leather brogues', shoes04: 'Black oxfords', shoes03: 'Loafers', boots_m: 'Ankle boots (M)', boots_f: 'Ankle boots (W)', flats: 'Ballet flats' };
export const EYES = { eye_brown: 'Brown', eye_brownlight: 'Amber', eye_blue: 'Blue', eye_lightblue: 'Light blue', eye_green: 'Green', eye_grey: 'Grey', eye_bluegreen: 'Teal' };

export const SLIDERS = {
  'Identity': [['gender', 'Female ↔ Male', 0, 1], ['age', 'Age (adult)', 18, 90, 1], ['heightCm', 'Height (cm)', 145, 205, 1], ['african', 'African ancestry', 0, 1], ['asian', 'Asian ancestry', 0, 1], ['caucasian', 'European ancestry', 0, 1]],
  'Body composition': [['muscle', 'Muscle', 0, 1], ['weight', 'Body weight', 0, 1], ['definition', 'Muscle definition', 0, 1], ['proportions', 'Proportions', 0, 1], ['bust', 'Bust size (female)', 0, 1], ['bustFirm', 'Bust firmness', 0, 1], ['asym', 'Natural asymmetry', 0, 1]],
  'Torso': [['shoulders', 'Shoulder width'], ['chestDepth', 'Chest depth'], ['vtaper', 'V-taper'], ['pecs', 'Chest muscle'], ['waist', 'Waist'], ['belly', 'Belly'], ['abs', 'Core definition'], ['hips', 'Hip width'], ['glutes', 'Glutes'], ['torsoLen', 'Torso length'], ['neckW', 'Neck width']],
  'Arms & legs': [['upperArm', 'Biceps / triceps'], ['forearm', 'Forearms'], ['armFat', 'Arm softness'], ['handSize', 'Hand size'], ['thigh', 'Thigh muscle'], ['calf', 'Calf muscle'], ['legFat', 'Leg softness'], ['legLen', 'Leg length'], ['footSize', 'Foot size']],
  'Face shape': [['headShape', 'Round ↔ angular'], ['faceWidth', 'Face width'], ['faceFat', 'Face fullness'], ['jaw', 'Jaw width'], ['chin', 'Chin height'], ['chinProj', 'Chin projection'], ['cleft', 'Chin cleft'], ['cheekbones', 'Cheekbones'], ['cheeks', 'Cheek volume'], ['forehead', 'Forehead height'], ['browRidge', 'Brow ridge'], ['earSize', 'Ear size'], ['earWing', 'Ear flare']],
  'Nose, eyes & mouth': [['noseW', 'Nose width'], ['noseL', 'Nose length'], ['noseProj', 'Nose projection'], ['bridge', 'Nose bridge'], ['noseTip', 'Nose tip'], ['nostrils', 'Nostril flare'], ['eyeSize', 'Eye size'], ['eyeSpace', 'Eye spacing'], ['eyeTilt', 'Eye tilt'], ['eyeFold', 'Eyelid fold'], ['eyeBags', 'Eye bags'], ['browH', 'Brow height'], ['browA', 'Brow angle'], ['mouthW', 'Mouth width'], ['upperLip', 'Upper lip'], ['lowerLip', 'Lower lip'], ['cupid', "Cupid's bow"]],
  'Skin': [['melanin', 'Melanin', 0, 1], ['warmth', 'Undertone', 0, 1], ['redness', 'Redness', 0, 1], ['tan', 'Sun tan', 0, 1], ['freckles', 'Freckles', 0, 1], ['spots', 'Age spots', 0, 1], ['pores', 'Pore detail', 0, 1], ['oil', 'Oil / sweat sheen', 0, 1], ['sss', 'Subsurface glow', 0, 1.5], ['veins', 'Veins', 0, 1], ['bodyHair', 'Body hair', 0, 1], ['makeup', 'Makeup', 0, 1]],
};
export const FACE_KEYS = [...SLIDERS['Face shape'], ...SLIDERS['Nose, eyes & mouth']].map(s => s[0]);

/** [spread, limit] of the features that look wrong first */
export const FACE_LIMIT = { eyeSpace: [.16, .35], eyeSize: [.18, .40], eyeTilt: [.20, .45], noseL: [.20, .45], noseProj: [.20, .45], forehead: [.16, .35], chin: [.18, .40], chinProj: [.18, .40], mouthW: [.20, .45], earWing: [.18, .40], browA: [.18, .40], faceWidth: [.18, .40], headShape: [.20, .50], noseTip: [.18, .40] };

const tri = v => ({ min: clamp(1 - v * 2), average: 1 - Math.abs(v * 2 - 1), max: clamp(v * 2 - 1) });
export const ancestry = s => { const t = s.african + s.asian + s.caucasian || 1; return { african: s.african / t, asian: s.asian / t, caucasian: (s.caucasian || (s.african + s.asian ? 0 : 1)) / t }; };

/** @returns Map<targetName, weight> */
export function targetWeights(s, heightParam = 0) {
  const W = new Map(), add = (n, w) => { if (Math.abs(w) > 1e-4) W.set(n, (W.get(n) || 0) + w); };
  const g = { female: 1 - s.gender, male: s.gender }, old = clamp((s.age - 25) / 65), a = { young: 1 - old, old }, r = ancestry(s), m = tri(s.muscle), w = tri(s.weight);
  for (const G in g) for (const A in a) { const k = g[G] * a[A]; if (k <= 0) continue;
    for (const R in r) add(`race/${R}-${G}-${A}`, k * r[R]);
    for (const M in m) for (const H in w) add(`body/${G}-${A}-${M}muscle-${H}weight`, k * m[M] * w[H]);
    add(`height/${G}-${A}-${heightParam < 0 ? 'min' : 'max'}`, k * Math.abs(heightParam));
    add(`prop/${G}-${A}-${s.proportions > .5 ? 'ideal' : 'uncommon'}`, k * Math.abs(s.proportions * 2 - 1)); }
  // bust targets exist only for the female base and fade out completely towards the male phenotype
  const cup = tri(s.bust), firm = tri(s.bustFirm); const fem = ss(.5, .1, s.gender);
  for (const A in a) for (const H in w) for (const c in cup) for (const f in firm) if (c !== 'average' || f !== 'average') add(`bust/${A}-${H}weight-${c}cup-${f}firmness`, fem * a[A] * w[H] * cup[c] * firm[f]);
  const pm = (v, up, dn, k = 1) => v >= 0 ? up && add(up, v * k) : dn && add(dn, -v * k);
  const inc = (v, n, k = 1) => pm(v, n + '-incr', n + '-decr', k);
  const R = rng(s.seed * 7919 + 13), as = () => (R() - .5) * 2 * s.asym * .3;                       // small left/right differences
  const lr = (v, dir, up, dn, k = 1) => { const d = as(); pm(v + d, `${dir}/l-${up}`, `${dir}/l-${dn}`, k); pm(v - d, `${dir}/r-${up}`, `${dir}/r-${dn}`, k); };
  const lri = (v, dir, n, k = 1) => lr(v, dir, n + '-incr', n + '-decr', k);
  inc(s.shoulders, 'torso/torso-scale-horiz', .8); inc(s.chestDepth, 'torso/torso-scale-depth', .7); inc(s.vtaper, 'torso/torso-vshape', .8); inc(s.pecs, 'torso/torso-muscle-pectoral', .8); inc(s.vtaper * .6, 'torso/torso-muscle-dorsi');
  inc(s.waist, 'measure/measure-waist-circ', .7); inc(s.belly, 'stomach/stomach-pregnant', .55); inc(s.abs, 'stomach/stomach-tone', .9); inc(s.hips, 'hip/hip-scale-horiz', .8); inc(s.glutes, 'buttocks/buttocks-volume', .8); inc(s.torsoLen, 'torso/torso-scale-vert', .6); inc(s.neckW, 'neck/neck-scale-horiz', .7); inc(s.neckW, 'neck/neck-scale-depth', .5);
  const A = 'armslegs'; lri(s.upperArm, A, 'upperarm-muscle', .8); lri(s.upperArm * .5, A, 'upperarm-shoulder-muscle'); lri(s.forearm, A, 'lowerarm-muscle', .8); lri(s.armFat, A, 'upperarm-fat', .7); lri(s.armFat, A, 'lowerarm-fat', .5); lri(s.handSize, A, 'hand-scale', .45);
  lri(s.thigh, A, 'upperleg-muscle', .8); lri(s.calf, A, 'lowerleg-muscle', .8); lri(s.legFat, A, 'upperleg-fat', .7); lri(s.legFat, A, 'lowerleg-fat', .5); lri(s.footSize, A, 'foot-scale', .4); inc(s.legLen, A + '/upperlegs-height', .5); inc(s.legLen, A + '/lowerlegs-height', .5);
  pm(s.headShape, 'head/head-rectangular', 'head/head-round', .5); pm(s.headShape * .5, 'head/head-square', 'head/head-oval', .5); inc(s.faceWidth, 'head/head-scale-horiz', .5); inc(s.faceFat, 'head/head-fat', .7); inc(s.jaw, 'chin/chin-width', .7); inc(s.jaw, 'chin/chin-bones', .5); inc(s.chin, 'chin/chin-height', .6); inc(s.chinProj, 'chin/chin-prominent', .6); inc(s.cleft, 'chin/chin-cleft', .8);
  lri(s.cheekbones, 'cheek', 'cheek-bones', .8); lri(s.cheeks, 'cheek', 'cheek-volume', .7); inc(s.forehead, 'forehead/forehead-scale-vert', .6); inc(s.browRidge, 'forehead/forehead-nubian', -.5); pm(s.browRidge, 'eyebrows/eyebrows-trans-forward', 'eyebrows/eyebrows-trans-backward', .7);
  lri(s.earSize, 'ears', 'ear-scale', .6); lri(s.earWing, 'ears', 'ear-wing', .7);
  inc(s.noseW, 'nose/nose-scale-horiz', .7); inc(s.noseW * .6, 'nose/nose-width2', .8); inc(s.noseL, 'nose/nose-scale-vert', .6); inc(s.noseProj, 'nose/nose-scale-depth', .7); inc(s.bridge, 'nose/nose-hump', .7); pm(s.noseTip, 'nose/nose-point-up', 'nose/nose-point-down', .6); inc(s.nostrils, 'nose/nose-flaring', .8); inc(s.nostrils, 'nose/nose-nostrils-width', .5);
  lri(s.eyeSize, 'eyes', 'eye-scale', .55); lr(s.eyeSpace, 'eyes', 'eye-trans-out', 'eye-trans-in', .5); lr(s.eyeTilt, 'eyes', 'eye-corner2-up', 'eye-corner2-down', .6); lr(s.eyeFold, 'eyes', 'eye-eyefold-convex', 'eye-eyefold-concave', .6); lri(s.eyeBags, 'eyes', 'eye-bag', .7);
  pm(s.browH, 'eyebrows/eyebrows-trans-up', 'eyebrows/eyebrows-trans-down', .6); pm(s.browA, 'eyebrows/eyebrows-angle-up', 'eyebrows/eyebrows-angle-down', .7);
  add('mouth/mouth-angles-up', .38); add('eyebrows/eyebrows-angle-up', .34 + .34 * (1 - s.gender)); // the photo-scanned base frowns at rest
  inc(s.mouthW, 'mouth/mouth-scale-horiz', .6); inc(s.upperLip, 'mouth/mouth-upperlip-height', .6); inc(s.upperLip, 'mouth/mouth-upperlip-volume', .6); inc(s.lowerLip, 'mouth/mouth-lowerlip-height', .6); inc(s.lowerLip, 'mouth/mouth-lowerlip-volume', .6); inc(s.cupid, 'mouth/mouth-cupidsbow', .7);
  return W;
}

// ------------------------------------------------------------------ skin tone (one tone for the whole body)
const STOPS = [[221, 178, 152], [212, 163, 131], [196, 144, 109], [174, 121, 86], [136, 90, 63], [98, 63, 45], [66, 43, 34]];
export function skinRGB(s) {
  const t = clamp(s.melanin + s.tan * .16) * (STOPS.length - 1), i = Math.min(STOPS.length - 2, t | 0), f = t - i, w = s.warmth - .5 + s.tan * .2, c = STOPS[i].map((v, k) => lerp(v, STOPS[i + 1][k], f));
  return [clamp(c[0] + w * 12, 0, 255), clamp(c[1] + w * 3, 0, 255), clamp(c[2] - w * 22, 0, 255)];
}

// ------------------------------------------------------------------ random generation
const TOPS = ['#d8d2c6', '#20242b', '#7a1f2b', '#2f4a3a', '#29476e', '#c9803b', '#8d9aa5', '#e9e6df', '#5b4a6b', '#b9563f', '#3e6d73', '#d9b44a', '#a7b59e'], BOTTOMS = ['#39445a', '#22252b', '#6d5d49', '#4c5340', '#8a8274', '#2e2a28', '#59636e'];
export function randomCharacter(seed = Math.random() * 1e9 | 0, only = {}) {
  const R = rng(seed), u = (a, b) => a + (b - a) * R(), n = (m = 0, sd = 1) => m + sd * Math.sqrt(-2 * Math.log(1 - R() * .9999)) * Math.cos(6.28318 * R()), nc = (m, sd, a, b) => clamp(n(m, sd), a, b), pick = a => a[Math.min(a.length - 1, R() * a.length | 0)];
  const wpick = o => { const e = Object.entries(o), t = e.reduce((x, y) => x + y[1], 0); let r = R() * t; for (const [k, w] of e) { r -= w; if (r <= 0) return k; } return e[0][0]; };
  const s = { ...DEFAULTS, seed: seed % 1e6 };
  const sex = only.sex || (R() < .5 ? 'female' : 'male'), F = sex === 'female', M = !F;
  s.gender = F ? nc(.03, .04, 0, .12) : nc(.96, .05, .86, 1);
  s.age = Math.round(only.age ?? clamp(18 + Math.pow(R(), 1.6) * 62, 18, 80));
  const main = only.ancestry || pick(['african', 'asian', 'caucasian', 'caucasian', 'african', 'asian', 'south', 'latin']), jit = () => u(0, .12);
  const mix = { african: [1, 0, 0], asian: [0, 1, 0], caucasian: [0, 0, 1], south: [.18, .27, .55], latin: [.18, .3, .52] }[main];
  [s.african, s.asian, s.caucasian] = mix.map(v => +clamp(v * u(.82, 1) + jit() * (v < 1 ? 1 : 0)).toFixed(3));
  // skin tone follows ancestry, so face / body / hair colour always agree
  const [m0, m1] = { african: [.66, .95], asian: [.1, .36], caucasian: [.02, .26], south: [.38, .68], latin: [.24, .5] }[main]; s.melanin = +u(m0, m1).toFixed(3); s.tan = R() < .35 ? u(0, .5) : 0; s.warmth = nc(main === 'asian' ? .62 : .5, .12, .2, .85); s.redness = nc(.45 - s.melanin * .2, .12, .1, .8);
  // height, build: sex specific distributions; weight and muscle are correlated, not independent noise
  const eld = ss(50, 85, s.age); s.heightCm = Math.round(nc(F ? 164.5 : 178, F ? 5.8 : 6.4, F ? 150 : 162, F ? 182 : 198) - eld * 3 - (main === 'asian' ? 3 : 0));
  const fit = R(); s.muscle = nc((F ? .47 : .56) + (fit - .5) * .36 - eld * .14, .07, .2, F ? .8 : .95); s.weight = nc(.52 + eld * .06 + (fit < .25 ? .14 : 0) - (fit > .75 ? .06 : 0), 1 * .1, .3, .9); s.proportions = nc(.72, .15, .35, 1);
  s.bust = F ? nc(.42 + (s.weight - .45) * .4, .13, .12, .82) : 0; s.bustFirm = F ? nc(.72 - eld * .4 - (s.age - 25) * .003, .1, .15, .95) : .5; s.asym = u(.2, .6); s.definition = nc(.45 + (fit - .5) * .7, .12, .1, 1);
  const b = (k, sd, m = 0, lim = .7) => { s[k] = +nc(m, sd, -lim, lim).toFixed(3); };
  const ath = clamp((s.muscle - .5) * 1.4, -.3, .6), soft = clamp((s.weight - .5) * 1.2, -.3, .5);
  b('shoulders', .2, M ? .12 : -.04); b('chestDepth', .15); b('vtaper', .2, M ? ath * .6 : 0); b('pecs', .2, M ? ath * .5 : -.05); b('waist', .16, soft * .3 - ath * .2 - (F ? .08 : 0)); b('belly', .1, soft * .35 + eld * .08, .5); b('abs', .2, ath * .8 - soft * .5); b('hips', .18, F ? .14 : -.05); b('glutes', .2, F ? .14 : 0); b('torsoLen', .15); b('neckW', .15, M ? .1 : -.08);
  b('upperArm', .18, ath * .5); b('forearm', .18, ath * .4); b('armFat', .13, soft * .4); b('handSize', .15); b('thigh', .18, ath * .4); b('calf', .18, ath * .3); b('legFat', .15, soft * .4 + (F ? .05 : 0)); b('legLen', .18, .05); b('footSize', .15);
  // single features vary freely inside anatomical limits, but the face as a whole may only stray so far from the average
  for (const k of FACE_KEYS) b(k, FACE_LIMIT[k]?.[0] ?? .24, 0, FACE_LIMIT[k]?.[1] ?? .60); { const e = Math.sqrt(FACE_KEYS.reduce((a, k) => a + s[k] * s[k], 0) / FACE_KEYS.length); if (e > .24) for (const k of FACE_KEYS) s[k] *= .24 / e; }
  s.jaw = clamp(s.jaw + (M ? .16 : -.14), -.75, .8); s.browRidge = clamp(s.browRidge * .6 + (M ? .25 : -.25), -.7, .7); s.browH = clamp(s.browH * .7 + (M ? -.14 : .14), -.7, .7); s.upperLip = clamp(s.upperLip * .7 + (F ? .16 : -.1), -.7, .7); s.lowerLip = clamp(s.lowerLip * .7 + (F ? .16 : -.08), -.7, .7); s.eyeSize = clamp(s.eyeSize * .7 + (F ? .1 : -.05), -.6, .6); s.faceFat = clamp(s.faceFat * .5 + soft * .5, -.6, .7); s.eyeBags = clamp(s.eyeBags * .5 + eld * .4, -.6, .8); s.cleft = Math.max(0, s.cleft) * (M ? 1 : .4); s.asym = Math.min(s.asym, .45);
  s.freckles = main === 'caucasian' ? Math.pow(R(), 2.2) * (F ? .8 : .5) : R() * .15; s.spots = u(.2, .7); s.pores = nc(M ? .65 : .5, .12, .3, .9); s.oil = nc(.4, .12, .15, .7); s.veins = clamp((s.muscle - .4) * (M ? 1 : .6)); s.bodyHair = M ? nc(main === 'asian' ? .2 : .45, .2, 0, .9) : 0;
  // hair & eyes
  const dark = ['#0d0a09', '#15100d', '#1d1410', '#2a1a12'], eu = { '#15100d': 2, '#2f1d12': 4, '#4a2e1c': 4, '#6b4629': 3, '#9a7347': 2.2, '#c6a068': 1.6, '#7d341a': .9 };
  s.hairColor = main === 'caucasian' ? wpick(eu) : main === 'latin' ? wpick({ '#15100d': 3, '#2a1a12': 3, '#4a2e1c': 1 }) : pick(dark);
  s.gray = s.age < 36 ? 0 : +clamp(ss(38, 74, s.age) + n(0, .1)).toFixed(2);
  if (F) s.hair = main === 'african' ? wpick({ afro01: 4, braid01: 3, ponytail01: 2, long01: 1.5, bob01: 1, buzz: .4 }) : wpick({ long01: 4, ponytail01: 3, braid01: 1.5, bob01: 1.5, bob_blunt: 1.4, bob_curled: 1.4, bob_inverted: 1.4 });
  else s.hair = R() < ss(30, 80, s.age) * .5 ? wpick({ None: 1, buzz: 1.4 }) : main === 'african' ? wpick({ afro01: 2, buzz: 3, short01: 1 }) : wpick({ short01: 3, short02: 3, short04: 3, buzz: 1 });
  s.beard = M ? (main === 'asian' ? wpick({ None: 6, Stubble: 2, Goatee: .6, Moustache: .4 }) : wpick({ None: 3, Stubble: 4, 'Short beard': 2.6, Goatee: .8, 'Full beard': s.age > 24 ? 1.2 : .2, Moustache: .6 })) : 'None';
  s.brow = pick(F ? ['brow05', 'brow02', 'brow08', 'brow11', 'brow10'] : ['brow12', 'brow01', 'brow04', 'brow09']); s.lashes = F ? pick(['lashes1', 'lashes2']) : 'lashes1';
  s.eye = main === 'caucasian' ? wpick({ eye_brown: 3, eye_brownlight: 1.5, eye_blue: 2.4, eye_lightblue: 1, eye_green: 1.2, eye_grey: .8, eye_bluegreen: .4 }) : main === 'latin' ? wpick({ eye_brown: 5, eye_brownlight: 2, eye_green: .5 }) : wpick({ eye_brown: 9, eye_brownlight: 1 });
  s.makeup = F ? nc(.4, .22, 0, .9) : 0; s.lipColor = pick(['#b2474a', '#9e3b45', '#c05a55', '#8a2f3c', '#b86a5e']);
  // clothes cut for the same body type
  s.outfit = F ? wpick({ 'tshirt+wool_pants': 1, 'camisole+wool_pants': 1.4, 'halter+wool_pants': 1, 'tee_f+skirt': 1.6, 'camisole+skirt': 1.4, female_casualsuit01: 2, female_casualsuit02: 1.4, female_sportsuit01: 1.4, female_elegantsuit01: 1.4, 'sweater+wool_pants': 1 })
    : wpick({ 'tshirt+wool_pants': 1.6, 'sweater+wool_pants': 1.2, 'polo+wool_pants': 1.4, male_casualsuit01: 1.5, male_casualsuit03: 1.2, male_casualsuit04: 1.6, male_casualsuit05: 1.6, male_casualsuit06: 1.4, male_elegantsuit01: 1, male_worksuit01: .5 });
  s.shoes = /elegant/.test(s.outfit) ? (F ? 'flats' : 'shoes04') : pick(F ? ['shoes06', 'flats', 'boots_f', 'shoes06'] : ['shoes06', 'shoes02', 'shoes01', 'boots_m', 'shoes03']);
  s.fabric = /wool_pants/.test(s.outfit) ? wpick({ denim: 4, cargo: 2.4, cotton: 1.4, wool: 1 }) : 'denim'; s.belt = R() < .7; s.beltColor = pick(['#3a2416', '#17120f', '#5a3a22']); s.topColor = pick(TOPS); s.bottomColor = pick(BOTTOMS); s.shoeColor = pick(['#ffffff', '#ffffff', '#c8b8a4', '#7f8790']); s.necklace = R() < (F ? .55 : .3); s.earrings = F && R() < .6; s.watch = R() < .4; s.bag = R() < .25; s.bandana = !s.necklace && R() < 0; s.bandanaColor = pick(['#8f2a2a', '#274a78', '#2d2f33', '#b08a3c']);
  return { ...s, ...(only.keep || {}) };
}
const P = o => ({ ...DEFAULTS, ...o });
export const PRESETS = {
  'Coastal lead (F)': P({ seed: 4, gender: 0, age: 27, african: .15, asian: .28, caucasian: .57, melanin: .36, tan: .25, heightCm: 168, muscle: .66, weight: .44, definition: .8, proportions: .85, bust: .46, bustFirm: .8, shoulders: -.16, neckW: -.18, waist: -.24, glutes: .32, hips: .24, thigh: .14, calf: .12, upperArm: -.05, abs: .55, jaw: -.05, cheekbones: .35, upperLip: .3, lowerLip: .35, eyeTilt: .2, hair: 'ponytail01', hairColor: '#1c120d', brow: 'brow02', lashes: 'lashes2', outfit: 'camisole+wool_pants', topColor: '#e6dfd2', bottomColor: '#39445a', makeup: .45, watch: true }),
  'Coastal lead (M)': P({ seed: 9, gender: 1, age: 33, african: .05, asian: .05, caucasian: .9, melanin: .3, tan: .4, heightCm: 182, muscle: .86, weight: .45, definition: .78, proportions: .85, bust: 0, shoulders: .30, vtaper: .55, pecs: .35, waist: -.12, neckW: .25, upperArm: .30, forearm: .25, thigh: .28, calf: .28, abs: .7, jaw: .3, chin: .1, browRidge: .3, hair: 'short01', hairColor: '#2b2019', beard: 'Stubble', brow: 'brow12', outfit: 'tshirt+wool_pants', fabric: 'cargo', topColor: '#2b3138', bottomColor: '#5d5a45', shoes: 'boots_m', bodyHair: .35, makeup: 0, earrings: false, necklace: false, bandana: false, veins: .6 }),
  'Lean runner': P({ seed: 12, gender: 0, age: 24, african: .85, asian: .05, caucasian: .1, melanin: .78, heightCm: 172, muscle: .6, weight: .26, bust: .22, hair: 'braid01', hairColor: '#120c0a', outfit: 'female_sportsuit01', topColor: '#d9b44a', bottomColor: '#22252b', makeup: .1 }),
  'Bodybuilder': P({ seed: 15, gender: 1, age: 30, african: .5, asian: .1, caucasian: .4, melanin: .55, heightCm: 182, muscle: 1, weight: .6, bust: 0, pecs: .5, vtaper: .6, upperArm: .6, thigh: .5, calf: .4, neckW: .4, hair: 'buzz', hairColor: '#120c0a', beard: 'Stubble', brow: 'brow09', outfit: 'basewear', shoes: 'shoes06', veins: .9, oil: .6, makeup: 0, earrings: false, necklace: false }),
  'Plus-size (F)': P({ seed: 19, gender: .02, age: 36, caucasian: .8, melanin: .12, heightCm: 165, muscle: .45, weight: .88, bust: .7, hips: .3, hair: 'bob01', hairColor: '#5a2d1b', outfit: 'sweater+wool_pants', topColor: '#3e6d73' }),
  'Heavy-set (M)': P({ seed: 23, gender: .97, age: 48, asian: .2, caucasian: .8, melanin: .26, heightCm: 177, muscle: .5, weight: .92, bust: 0, belly: .3, faceFat: .4, hair: 'short04', hairColor: '#2f1d12', gray: .35, beard: 'Full beard', brow: 'brow09', outfit: 'polo+wool_pants', topColor: '#29476e', shoes: 'shoes03', makeup: 0, earrings: false, bodyHair: .7 }),
  'Business': P({ seed: 27, gender: .98, age: 42, african: 0, asian: .95, caucasian: .05, melanin: .2, heightCm: 174, muscle: .52, weight: .44, bust: 0, hair: 'short01', hairColor: '#0d0a09', gray: .15, brow: 'brow04', outfit: 'male_elegantsuit01', shoes: 'shoes04', makeup: 0, earrings: false, watch: true }),
  'Senior (F)': P({ seed: 31, gender: .02, age: 74, caucasian: .9, melanin: .1, heightCm: 160, muscle: .38, weight: .52, bust: .45, bustFirm: .3, hair: 'bob02', hairColor: '#8a7a6a', gray: .9, outfit: 'female_elegantsuit01', shoes: 'flats', brow: 'brow10', makeup: .25 }),
  'Senior (M)': P({ seed: 35, gender: .98, age: 76, african: .1, asian: .3, caucasian: .6, melanin: .5, heightCm: 171, muscle: .4, weight: .42, bust: 0, hair: 'None', hairColor: '#2a1a12', gray: .85, beard: 'Moustache', brow: 'brow01', outfit: 'male_casualsuit03', shoes: 'shoes01', makeup: 0, earrings: false }),
};

/** the same person with the other sex: same ancestry, age, skin, hair colour and build, sex-typical height, hair and clothes */
export function counterpart(s) {
  const toM = s.gender < .5, R = rng(s.seed * 31 + 7), pick = a => a[R() * a.length | 0], o = { ...s, gender: toM ? 1 : 0, heightCm: clamp(Math.round(s.heightCm * (toM ? 1.078 : 1 / 1.078)), 145, 205), muscle: clamp(s.muscle + (toM ? .06 : -.04)) };
  Object.assign(o, toM ? { bust: 0, makeup: 0, earrings: false, necklace: false, beard: s.age > 20 ? pick(['Stubble', 'Short beard', 'None']) : 'None', bodyHair: .4, hair: s.african > .5 ? 'buzz' : pick(['short01', 'short02', 'short04']), brow: 'brow12', lashes: 'lashes1', outfit: pick(['male_casualsuit04', 'male_casualsuit06', 'tshirt+wool_pants']), shoes: 'shoes02' } : { bust: .48, bustFirm: .7, makeup: .35, beard: 'None', bodyHair: 0, hair: s.african > .5 ? 'braid01' : pick(['ponytail01', 'long01', 'bob01']), brow: 'brow05', lashes: 'lashes2', outfit: pick(['camisole+wool_pants', 'female_casualsuit01', 'female_sportsuit01']), shoes: 'shoes06' });
  for (const k of ['jaw', 'browRidge', 'shoulders', 'vtaper', 'pecs', 'neckW', 'hips', 'glutes']) o[k] = clamp((s[k] || 0) * .4 + ({ jaw: .16, browRidge: .22 }[k] || 0) * (toM ? 1 : -1), -.8, .8); return o;
}
