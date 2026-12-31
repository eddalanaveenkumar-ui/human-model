// Text/phoneme to articulator targets. This module deliberately has no DOM or Three.js
// dependency: the same timing data can be used by the live character, a crowd person,
// or a small offline test.

const BASE = {
  jaw: 0, round: 0, protrude: 0, spread: 0, press: 0,
  upperRaise: 0, lowerDrop: 0, lowerRoll: 0, labiodental: 0,
  corner: 0, cornerUp: 0, cheekCompression: 0, cheekPuff: 0, cheekStretch: 0,
  tongueTip: 0, tongueBlade: 0, tongueDorsum: 0, tongueRoot: 0,
  tongueProtrude: 0, tongueRetract: 0, tongueGroove: 0, tongueBunch: 0, tongueLateral: 0,
  masseter: 0, temporalis: 0, pterygoid: 0, digastric: 0,
  voiced: 0, plosive: 0, fricative: 0, nasal: 0, vowel: 0,
};
const def = (values = {}, flags = {}) => ({ ...BASE, ...values, ...flags });

/**
 * Anatomical targets are normalized (roughly 0..1, tongue elevation can be negative).
 * They are intentionally not bone rotations: FacialAnimation maps them to the existing
 * MakeHuman pose units and to the corrective vertex layer.
 */
export const VISEME_LIBRARY = {
  _: def(),
  a: def({ jaw: .88, lowerDrop: .72, tongueDorsum: -.35, tongueRoot: -.15, cheekStretch: .35, digastric: .85 }, { vowel: 1, voiced: 1 }),
  ae: def({ jaw: 1, lowerDrop: .82, tongueBlade: -.2, tongueDorsum: -.42, cheekStretch: .45, digastric: 1 }, { vowel: 1, voiced: 1 }),
  i: def({ jaw: .28, spread: .82, upperRaise: .72, corner: .62, cornerUp: .38, tongueTip: .25, tongueBlade: .72, tongueDorsum: .55, cheekStretch: .22 }, { vowel: 1, voiced: 1 }),
  e: def({ jaw: .43, spread: .48, upperRaise: .38, corner: .35, tongueBlade: .52, tongueDorsum: .35, lowerDrop: .22 }, { vowel: 1, voiced: 1 }),
  o: def({ jaw: .58, round: .82, protrude: .72, lowerDrop: .38, tongueDorsum: -.22, tongueRoot: .12, cheekCompression: .25 }, { vowel: 1, voiced: 1 }),
  u: def({ jaw: .22, round: 1, protrude: 1, press: .08, tongueDorsum: .48, tongueRoot: .25, cheekCompression: .38 }, { vowel: 1, voiced: 1 }),
  w: def({ jaw: .12, round: 1, protrude: .9, tongueDorsum: .62, tongueRoot: .3, cheekCompression: .3 }, { voiced: 1 }),
  y: def({ jaw: .16, round: .25, tongueDorsum: .68, tongueBlade: .25 }, { voiced: 1 }),
  p: def({ press: 1, round: .22, masseter: .65, temporalis: .35, cheekPuff: .7 }, { plosive: 1 }),
  b: def({ press: 1, round: .22, masseter: .55, temporalis: .3, cheekPuff: .65 }, { plosive: 1, voiced: 1 }),
  m: def({ press: .88, round: .18, masseter: .45, temporalis: .25, tongueRoot: .15 }, { nasal: 1, voiced: 1 }),
  f: def({ jaw: .08, labiodental: .9, lowerRoll: .25, protrude: .12, fricative: .65 }, { fricative: 1 }),
  v: def({ jaw: .1, labiodental: .85, lowerRoll: .22, protrude: .12, fricative: .55 }, { fricative: 1, voiced: 1 }),
  t: def({ jaw: .14, tongueTip: .95, tongueBlade: .25, press: .18, masseter: .25 }, { plosive: 1 }),
  d: def({ jaw: .18, tongueTip: .9, tongueBlade: .28, press: .16, masseter: .22 }, { plosive: 1, voiced: 1 }),
  n: def({ jaw: .12, tongueTip: 1, tongueBlade: .28, tongueDorsum: .22, press: .12 }, { nasal: 1, voiced: 1 }),
  l: def({ jaw: .2, tongueTip: .95, tongueBlade: .38, tongueDorsum: .18 }, { voiced: 1 }),
  th: def({ jaw: .18, tongueTip: .28, tongueProtrude: .72, tongueBlade: .18, fricative: .55 }, { fricative: 1 }),
  s: def({ jaw: .2, tongueTip: .35, tongueBlade: .78, tongueGroove: .95, tongueDorsum: .12, fricative: .9 }, { fricative: 1 }),
  z: def({ jaw: .22, tongueTip: .32, tongueBlade: .75, tongueGroove: .9, tongueDorsum: .12, fricative: .8 }, { fricative: 1, voiced: 1 }),
  sh: def({ jaw: .25, round: .65, protrude: .55, tongueTip: .25, tongueBlade: .5, tongueGroove: .85, tongueDorsum: .2, cheekCompression: .2, fricative: .9 }, { fricative: 1 }),
  ch: def({ jaw: .18, tongueTip: .7, tongueBlade: .55, tongueGroove: .45, press: .25 }, { plosive: 1, fricative: 1 }),
  j: def({ jaw: .2, tongueTip: .65, tongueBlade: .52, tongueGroove: .42, press: .22 }, { plosive: 1, fricative: 1, voiced: 1 }),
  r: def({ jaw: .26, tongueBunch: .9, tongueRetract: .72, tongueDorsum: .42, tongueBlade: .2, round: .18 }, { voiced: 1 }),
  k: def({ jaw: .12, tongueDorsum: .95, tongueRoot: .72, press: .2, masseter: .2 }, { plosive: 1 }),
  g: def({ jaw: .15, tongueDorsum: .9, tongueRoot: .68, press: .18, masseter: .18 }, { plosive: 1, voiced: 1 }),
  ng: def({ jaw: .12, tongueDorsum: 1, tongueRoot: .82, press: .12 }, { nasal: 1, voiced: 1 }),
  h: def({ jaw: .25, tongueDorsum: .12, fricative: .25 }, { fricative: 1 }),
};

const ARPA = {
  AA: 'a', AE: 'ae', AH: 'a', AO: 'o', AW: 'a', AY: 'e', EH: 'e', ER: 'r', EY: 'e',
  IH: 'i', IY: 'i', OW: 'o', OY: 'o', UH: 'u', UW: 'u',
  P: 'p', B: 'b', T: 't', D: 'd', K: 'k', G: 'g', F: 'f', V: 'v', TH: 'th', DH: 'th',
  S: 's', Z: 'z', SH: 'sh', ZH: 'sh', CH: 'ch', JH: 'j', M: 'm', N: 'n', NG: 'ng',
  L: 'l', R: 'r', W: 'w', Y: 'y', HH: 'h', H: 'h',
};
const UNICODE = { 'ə': 'a', 'ɑ': 'a', 'æ': 'ae', 'ɛ': 'e', 'ɪ': 'i', 'i': 'i', 'ɔ': 'o', 'ʊ': 'u', 'u': 'u', 'θ': 'th', 'ð': 'th', 'ʃ': 'sh', 'ʒ': 'sh', 'ŋ': 'ng' };

export function normalizePhoneme(token) {
  if (token == null) return '_';
  let s = String(token).trim().toLowerCase().replace(/^[\/\[\(]+|[\/\])\]]+$/g, '').trim();
  if (!s) return '_';
  if (UNICODE[s]) return UNICODE[s];
  if (ARPA[s.toUpperCase()]) return ARPA[s.toUpperCase()];
  const aliases = { aa: 'a', ae: 'ae', ah: 'a', ao: 'o', aw: 'a', ay: 'e', eh: 'e', er: 'r', ey: 'e', ih: 'i', iy: 'i', ow: 'o', oy: 'o', uh: 'u', uw: 'u', dh: 'th', zh: 'sh', hh: 'h' };
  return aliases[s] || (s in VISEME_LIBRARY ? s : '_');
}

export function getViseme(token) { return VISEME_LIBRARY[normalizePhoneme(token)] || VISEME_LIBRARY._; }

const VOWEL_GROUPS = { ee: 'i', ea: 'i', ie: 'i', ai: 'e', ay: 'e', ei: 'e', ey: 'e', oa: 'o', oe: 'o', oo: 'u', ou: 'a', ow: 'o', au: 'o', aw: 'o', oi: 'o', oy: 'o', eu: 'u', ui: 'u' };
const CONSONANTS = { b: 'b', c: 'k', d: 'd', f: 'f', g: 'g', h: 'h', j: 'j', k: 'k', l: 'l', m: 'm', n: 'n', p: 'p', q: 'k', r: 'r', s: 's', t: 't', v: 'v', w: 'w', x: 'k', z: 'z' };

/** A small, deterministic English grapheme reader. It is intended for preview speech,
 * not to replace a pronunciation dictionary; callers can supply ARPAbet/phoneme tokens. */
export function wordToPhonemes(word) {
  const w = String(word).toLowerCase().replace(/[^a-z]/g, '');
  const out = []; let i = 0, heardVowel = false;
  while (i < w.length) {
    const three = w.slice(i, i + 3), two = w.slice(i, i + 2), c = w[i];
    if (three === 'igh') { out.push('a', 'r'); i += 3; heardVowel = true; continue; }
    if (two === 'th' || two === 'sh' || two === 'ch' || two === 'ng' || two === 'ph' || two === 'qu') {
      out.push(two === 'ph' ? 'f' : two === 'qu' ? 'k' : two); i += 2; if (two === 'qu') out.push('w'); continue;
    }
    if (VOWEL_GROUPS[two]) { out.push(VOWEL_GROUPS[two]); i += 2; heardVowel = true; continue; }
    if ('aeiouy'.includes(c)) {
      // Final e is normally silent; y at the end of a short word is a vowel.
      if (c === 'e' && i === w.length - 1 && heardVowel && w.length > 2) { i++; continue; }
      out.push(c === 'y' && i > 0 ? 'i' : c); heardVowel = true; i++; continue;
    }
    if (c === 'x') { out.push('k', 's'); i++; continue; }
    if (CONSONANTS[c]) { out.push(CONSONANTS[c]); i++; continue; }
    i++;
  }
  return out.length ? out : ['a'];
}

const isPhonemeToken = token => {
  const p = normalizePhoneme(token);
  return p !== '_' || String(token).trim() === '_' || String(token).trim() === '/_/';
};

function segment(phoneme, start, duration, options = {}) {
  const p = normalizePhoneme(phoneme), d = getViseme(p);
  return {
    phoneme: p, start, end: start + duration, duration,
    stress: options.stress ?? .5, energy: options.energy ?? .55,
    voiced: !!d.voiced, plosive: !!d.plosive, fricative: !!d.fricative,
    nasal: !!d.nasal, vowel: !!d.vowel,
  };
}

function tokensToTimeline(tokens, options) {
  const out = []; let t = 0, wordIndex = 0;
  const rate = Math.max(.25, options.rate || 1), energy = options.energy ?? .55;
  for (const item of tokens) {
    if (typeof item === 'string' && /[^a-zA-Z\/_\[\]()]/ .test(item)) {
      const pause = /[.!?]$/.test(item) ? .18 : .055;
      t += pause / rate; wordIndex++; continue;
    }
    const phonemes = typeof item === 'string' && !isPhonemeToken(item) ? wordToPhonemes(item) : [item];
    const stressed = options.stress ?? (wordIndex === 0 ? .72 : .48);
    for (let j = 0; j < phonemes.length; j++) {
      const p = normalizePhoneme(phonemes[j]), d = getViseme(p);
      const base = d.vowel ? .155 : d.plosive ? .082 : d.nasal ? .105 : .088;
      const duration = Math.max(.035, base / rate * (options.durationScale || 1) * (1 + (stressed - .5) * .16));
      out.push(segment(p, t, duration, { stress: stressed, energy }));
      t += duration + (d.plosive ? .018 : .012) / rate;
    }
    t += .045 / rate; wordIndex++;
  }
  return out;
}

/** Convert ordinary text, slash-delimited phonemes, or ARPAbet tokens to timed visemes. */
export function textToVisemes(text, options = {}) {
  if (text == null || text === '') return [];
  if (typeof text !== 'string') return normalizeTimeline(text, options);
  const source = text.trim(); if (!source) return [];
  const tokens = source.match(/[A-Za-z]+(?:['’][A-Za-z]+)?|\/[^\/]+\/|\[[^\]]+\]|[^A-Za-z\s]+/g) || [];
  const phonemeOnly = tokens.length > 0 && tokens.every(t => isPhonemeToken(t) || /[^A-Za-z]/.test(t));
  return tokensToTimeline(phonemeOnly ? tokens : tokens.map(t => /^[A-Za-z]+(?:['’][A-Za-z]+)?$/.test(t) ? t : t), options);
}

/** Normalize explicit viseme objects ({ phoneme, start, duration }, or { viseme: 'a' }). */
export function normalizeTimeline(input, options = {}) {
  if (typeof input === 'string') return textToVisemes(input, options);
  if (!Array.isArray(input)) return [];
  const out = []; let cursor = 0;
  for (const raw of input) {
    if (!raw) continue;
    const item = typeof raw === 'string' ? { phoneme: raw } : raw;
    const p = normalizePhoneme(item.phoneme ?? item.viseme ?? item.phone ?? '_');
    const start = Math.max(0, Number(item.start ?? item.time ?? cursor) || 0);
    const d = getViseme(p), fallback = d.vowel ? .155 : d.plosive ? .082 : .09;
    const duration = Math.max(.025, Number(item.duration ?? ((Number(item.end) || start + fallback) - start)) || fallback);
    out.push(segment(p, start, duration, { stress: item.stress, energy: item.energy ?? options.energy }));
    cursor = start + duration;
  }
  return out.sort((a, b) => a.start - b.start);
}

export const DEFAULT_SPEECH_TEXT = 'Good morning. I am ready to talk.';
