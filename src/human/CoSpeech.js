// Speech timing, prosody and anticipatory cue director. It has no renderer or
// audio-node dependency: a live AudioElement or preanalyzed data can share the
// same timeline and clock contract. All timestamps and durations are seconds.
import { clamp, ss } from '../core/math-lite.js';
import { normalizeTimeline, textToVisemes, normalizePhoneme } from './Visemes.js';

const finite = (v, fallback = 0) => Number.isFinite(+v) ? +v : fallback;
const positive = (v, fallback = 0) => Number.isFinite(+v) && +v > 0 ? +v : fallback;
const array = v => Array.isArray(v) ? v : [];

function normalizeBeats(input) {
  return array(input).map((b, i) => {
    const item = typeof b === 'number' ? { time: b } : { ...(b || {}) };
    return { ...item, time: Math.max(0, finite(item.time ?? item.at ?? item.start, i * .5)), strength: clamp(finite(item.strength ?? item.accent ?? item.energy, 1)), index: item.index ?? i };
  }).sort((a, b) => a.time - b.time);
}
function normalizeGestures(input) {
  return array(input).map((g, i) => {
    const item = typeof g === 'string' ? { name: g } : { ...(g || {}) };
    return { ...item, at: Math.max(0, finite(item.at ?? item.time ?? item.start, 0)), duration: Math.max(0, finite(item.duration, .35)), index: item.index ?? i };
  }).sort((a, b) => a.at - b.at);
}

/** Normalize common timestamp/phoneme/beat representations without changing
 * explicit timestamps. Generated text is marked as untimed so audio scaling can
 * happen exactly once in SpeechDirector._install. */
export function normalizeSpeechAnalysis(input = {}) {
  if (typeof input === 'string' || Array.isArray(input)) {
    const timeline = typeof input === 'string' ? textToVisemes(input) : normalizeTimeline(input);
    return { timeline, mode: Array.isArray(input) ? 'preanalyzed' : 'text', timed: Array.isArray(input), audio: null, duration: Math.max(0, ...timeline.map(v => v.end), 0), beats: [], gestures: [], rate: 1, loop: false };
  }
  const source = input || {};
  let timeline = source.timeline || source.visemes || source.phonemes;
  if (!timeline && Array.isArray(source.timestamps)) timeline = source.timestamps;
  const generated = !timeline && !!source.text;
  // `rate` is the playback rate. Generated phonemes start at their natural
  // duration; the director advances its clock by rate exactly once.
  if (generated) timeline = textToVisemes(source.text, { rate: source.timelineRate || 1 });
  timeline = normalizeTimeline(timeline || [], { rate: source.rate || 1 });
  const timed = !!(source.timestamps || source.visemes || source.phonemes || source.timeline);
  const audio = source.audio || null;
  const end = Math.max(0, ...timeline.map(v => v.end), 0);
  return {
    ...source, timeline, timed, audio, generated,
    duration: positive(source.duration, positive(audio?.duration, end)) || end,
    beats: normalizeBeats(source.beats || source.beatPulses),
    gestures: normalizeGestures(source.gestures || source.semanticGestures),
    mode: source.mode || (audio ? 'live' : timed ? 'preanalyzed' : 'text'),
    rate: clamp(finite(source.rate, 1), .25, 3), loop: !!source.loop,
  };
}

/** Pure prosody sampler used by both live and preanalyzed speech. */
export function sampleProsody(timeline = [], time = 0, lookahead = .08) {
  const current = timeline.find(v => time >= v.start && time <= v.end) || null;
  const upcoming = timeline.filter(v => v.start > time && v.start <= time + Math.max(0, lookahead));
  const next = upcoming[0] || timeline.find(v => v.start > time) || null;
  const energy = current ? finite(current.energy, .55) : upcoming[0] ? finite(upcoming[0].energy, .55) * .35 : 0;
  const stress = current ? finite(current.stress, .5) : next ? finite(next.stress, .5) : 0;
  const distance = next ? Math.max(0, next.start - time) : Infinity;
  const anticipation = next ? (1 - ss(0, Math.max(.025, lookahead), distance)) * clamp(stress) : 0;
  return { energy: clamp(energy), stress: clamp(stress), activity: current ? 1 : upcoming.length ? .35 : 0, anticipation, nextPhoneme: next?.phoneme || '_', currentPhoneme: current?.phoneme || '_', upcoming: upcoming.map(v => ({ phoneme: v.phoneme, at: v.start, stress: finite(v.stress, .5), energy: finite(v.energy, .55) })) };
}

export const mergeSpeechSample = (raw = {}, override = {}) => {
  const result = { ...raw, ...override, prosody: { ...(raw.prosody || {}), ...(override.prosody || {}) }, head: { ...(raw.head || {}), ...(override.head || {}) } };
  for (const k of ['energy', 'stress', 'activity', 'anticipation']) if (override[k] !== undefined) result.prosody[k] = override[k];
  for (const k of ['nod', 'shake', 'tilt', 'turn']) if (override[k] !== undefined) result.head[k] = override[k];
  return result;
};

export class SpeechDirector {
  constructor(options = {}) {
    this.seed = options.seed ?? 1; this.lookahead = clamp(finite(options.lookahead, .08), 0, .5); this.clock = options.clock || null;
    this.time = 0; this.duration = 0; this.timeline = []; this.beats = []; this.gestures = []; this.audio = null;
    this.mode = 'text'; this.playing = false; this.loop = false; this.rate = 1; this.prosodyOverride = {}; this._fired = new Set();
    this._lastSample = null; this._lastSampleTime = -1;
  }
  reset() {
    this.time = 0; this.duration = 0; this.timeline = []; this.beats = []; this.gestures = []; this.audio = null;
    this.playing = false; this.mode = 'text'; this.rate = 1; this.loop = false; this.prosodyOverride = {}; this._fired.clear(); this._lastSample = null; this._lastSampleTime = -1; return this;
  }
  setText(text, options = {}) {
    const isString = typeof text === 'string', rate = clamp(finite(options.rate, 1), .25, 3);
    const timelineRate = clamp(finite(options.timelineRate, 1), .25, 3);
    const timeline = options.timeline || (isString ? textToVisemes(text, { rate: timelineRate }) : normalizeTimeline(text, { rate: timelineRate }));
    const parsed = normalizeSpeechAnalysis({ ...options, text: undefined, timeline, rate, mode: options.mode || (options.audio ? 'live' : isString ? 'text' : 'preanalyzed') });
    parsed.timed = options.timed ?? (!isString || !!options.timeline);
    return this._install(parsed, options);
  }
  setAnalysis(input = {}) {
    if (typeof input === 'string' || Array.isArray(input)) return this.setText(input);
    return this._install(normalizeSpeechAnalysis(input), typeof input === 'object' && input ? input : {});
  }
  _install(parsed, options = {}) {
    this.timeline = parsed.timeline || []; this.beats = parsed.beats || []; this.gestures = parsed.gestures || [];
    this.audio = parsed.audio || options.audio || null; this.mode = parsed.mode || 'preanalyzed'; this.rate = parsed.rate || 1; this.loop = !!parsed.loop;
    const audioDuration = this.audio?.duration > 0 ? this.audio.duration : 0, timed = options.timed ?? parsed.timed;
    // Explicit timestamps already use the audio time domain. Generated text is
    // scaled once, never again on each frame.
    if (audioDuration && !timed && this.timeline.length) {
      const oldDuration = Math.max(.001, ...this.timeline.map(v => v.end)), scale = audioDuration / oldDuration;
      for (const v of this.timeline) { v.start *= scale; v.end *= scale; v.duration *= scale; }
    }
    this.duration = audioDuration || parsed.duration || Math.max(0, ...this.timeline.map(v => v.end), 0);
    this.time = Number.isFinite(this.audio?.currentTime) ? clamp(this.audio.currentTime, 0, this.duration) : 0;
    this.playing = this.duration > 0 || this.timeline.length > 0; this._fired.clear(); this._lastSample = null; this._lastSampleTime = -1;
    return this;
  }
  attachAudio(audio) { this.audio = audio || null; if (audio) this.mode = 'live'; return this; }
  setLookahead(seconds) { this.lookahead = clamp(finite(seconds, .08), 0, .5); return this.lookahead; }
  setRate(rate) { this.rate = clamp(finite(rate, 1), .25, 3); return this.rate; }
  setLoop(loop) { this.loop = !!loop; return this.loop; }
  stop() { this.playing = false; return this; }
  play() { if (this.duration > 0 || this.timeline.length) this.playing = true; return this.playing; }
  setProsody(patch = null) {
    if (patch == null) this.prosodyOverride = {};
    else this.prosodyOverride = { ...this.prosodyOverride, ...patch, prosody: { ...(this.prosodyOverride.prosody || {}), ...(patch.prosody || {}) }, head: { ...(this.prosodyOverride.head || {}), ...(patch.head || {}) } };
    this._lastSample = null; return this;
  }
  setBeats(beats = []) { this.beats = normalizeBeats(beats); this._lastSample = null; return this.beats; }
  setGestures(gestures = []) { this.gestures = normalizeGestures(gestures); this._fired.clear(); this._lastSample = null; return this.gestures; }
  update(dt, info = {}) {
    dt = clamp(finite(dt), 0, .1);
    if (this.audio && Number.isFinite(this.audio.currentTime)) this.time = this.audio.currentTime;
    else if (this.clock) this.time = this.clock();
    else if (this.playing) this.time += dt * this.rate * clamp(info.rate || 1, .65, 1.5);
    if (this.playing && this.duration > 0 && this.time >= this.duration) {
      if (this.loop) this.time %= this.duration; else { this.time = this.duration; this.playing = false; }
    }
    const sample = this.sample(this.time, info); if (info.consume) this.consumeCues(this.time); return sample;
  }
  sample(time = this.time, info = {}) {
    const lookahead = info.lookahead ?? this.lookahead, base = sampleProsody(this.timeline, time, lookahead);
    const raw = mergeSpeechSample({ prosody: base, head: {} }, this.prosodyOverride), prosody = raw.prosody;
    let beat = null, nextBeat = null, pulse = 0;
    for (const b of this.beats) {
      const d = time - b.time;
      if (d >= 0 && d < .18) { const p = Math.exp(-d / .065) * b.strength; if (p > pulse) { pulse = p; beat = b; } }
      if (b.time > time && (!nextBeat || b.time < nextBeat.time) && b.time <= time + lookahead) nextBeat = b;
    }
    if (this.prosodyOverride.beatPulse !== undefined) pulse = clamp(finite(this.prosodyOverride.beatPulse));
    const due = this.gestures.filter(g => !this._fired.has(g.index) && time >= g.at), upcoming = this.gestures.filter(g => !this._fired.has(g.index) && g.at > time && g.at <= time + lookahead);
    // A gesture has a short visible lifetime even after its event has been
    // consumed. Without this interval it would either repeat forever or vanish
    // on the same frame in which it was emitted.
    const active = this.gestures.filter(g => time >= g.at && time <= g.at + Math.max(.001, g.duration));
    let turn = 0, tilt = 0, nod = prosody.anticipation * prosody.stress * .018;
    for (const g of [...active, ...upcoming]) {
      const direction = finite(g.direction ?? g.turn ?? 0);
      const envelope = g.at > time ? 1 - ss(0, Math.max(.03, lookahead), g.at - time)
        : 1 - ss(g.duration * .55, Math.max(.001, g.duration), time - g.at);
      turn += direction * envelope * .12; tilt += finite(g.tilt, 0) * envelope * .05;
      if (g.nod) nod += envelope * finite(g.nod, .02);
    }
    const head = { ...raw.head, nod: nod + finite(raw.head.nod), shake: finite(raw.head.shake) + turn * .35, tilt: finite(raw.head.tilt) + tilt, turn: finite(raw.head.turn) + turn };
    const result = { time, mode: this.mode, playing: this.playing, duration: this.duration, prosody, beat, nextBeat, beatPulse: pulse, due, active, upcoming, head, lookahead };
    this._lastSample = result; this._lastSampleTime = time; return result;
  }
  consumeCues(time = this.time) {
    const consumed = this.sample(time).due;
    for (const g of consumed) this._fired.add(g.index);
    return consumed;
  }
  queueGesture(gesture = {}) {
    const nextIndex = this.gestures.reduce((n, g) => Math.max(n, Number.isFinite(g.index) ? g.index + 1 : n), 0);
    const item = { ...gesture, at: Math.max(0, finite(gesture.at ?? gesture.time ?? this.time, this.time)), duration: Math.max(0, finite(gesture.duration, .35)), index: gesture.index ?? nextIndex };
    this.gestures.push(item); this.gestures.sort((a, b) => a.at - b.at); this._lastSample = null; return item;
  }
  snapshot() { const s = this.sample(); return { time: this.time, duration: this.duration, mode: this.mode, playing: this.playing, phoneme: s.prosody.currentPhoneme, nextPhoneme: s.prosody.nextPhoneme, prosody: { ...s.prosody }, beatPulse: s.beatPulse, beats: this.beats.length, gestures: this.gestures.length }; }
}

export { normalizePhoneme };
