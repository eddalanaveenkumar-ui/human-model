# Anatomical emotions

`src/human/Emotions.js` contains a DOM-independent emotion library and temporal blending system. `FacialAnimation` layers it over the existing viseme timeline; it does not replace `speak()`, `stopSpeaking()`, the text/phoneme reader, or the oral collision solver.

## Emotion library

There are 27 presets. Names are case-insensitive and ignore spaces, slashes, underscores, and hyphens. Common aliases such as `happy`, `shame`, `jealousy`, `doubt`, `worry`, and `exhaustion` are accepted.

| Group | Presets | Main anatomical mapping |
| --- | --- | --- |
| Core | neutral, joy, sadness, anger, fear, disgust, surprise | Brow raise/knit, lid opening/closure, gaze, nose wrinkle, cheek raise, mouth-corner pull, lip press/round/stretch, jaw opening/clench, neck tension |
| Social | contempt, embarrassment, guilt, pride, envy, love | Asymmetric corner/cheek actions, averted or sustained gaze, brow and lip tension, head/neck posture, optional blush |
| Cognitive | confusion, skepticism, curiosity, concentration, boredom | Phased brow asymmetry, squint/stare, gaze direction, jaw/masseter tension, head lean and speech-rate modifiers |
| Nuanced | anxiety, relief, frustration, amusement, shock, empathy, excitement, nostalgia, fatigue | Combined upper/lower-face actions, tremor, breathing rate/depth, pallor/flushing, shoulder movement, and phased onset/release |

Each preset has normalized muscle/morph channels, an optional valence–arousal–dominance (VAD) anchor, attack/hold/release timings, and a natural asymmetry amount. Intensity is continuous from `0.0` to `1.0`; the response curve is nonlinear (`intensity^1.25`). Compound weights are normalized, opposing muscle pairs are conflict-clamped, and left/right asymmetry is clamped again after it is applied.

## Programmatic API

The controller methods are available on `HS.H`. Direct `HS` exports are `setEmotion`, `setEmotions`, `setVAD`, `getEmotionSnapshot`, and `emotionNames`; the remaining hooks are available through `HS.H` or `HS.facial`:

```js
const H = HS.H;

// One persistent emotion, or a weighted compound.
H.setEmotion('joy', 0.85);
H.setEmotions('joy', 'sadness', 0.35, 0.9); // primary, secondary, blend, intensity

// Optional VAD interpolation instead of a preset.
H.setVAD(0.2, 0.7, 0.4, { intensity: 0.8 });

// Independent region controls. Values are 0..1.
H.setEmotionOverrides({ upperFace: 0.9, lowerFace: 0.75, skin: 0.5 });

// Secondary motion and optional skin response.
H.setMicroExpressions(true);
H.setFaceParameters({ emotionSkinFlushing: 1, emotionAsymmetry: 0.08 });

// Speech can contain emotion markup without changing the talking API.
H.speak('Hello <emotion name="surprise" intensity="0.8">there</emotion>');

// Dynamic sentiment/audio-energy hooks. Energy and pitch are normalized 0..1.
H.enableAudioEmotion(true);
H.setAudioMetrics(0.72, 0.61);
H.getEmotionSnapshot();
```

The lower-level API is also available as `H.speech` / `HS.facial`: `setEmotion`, `setEmotions`, `setVAD`, `setEmotionOverrides`, `triggerEmotion`, `queueEmotionCue`, `setMicroExpressions`, `setSentimentCue`, `setAudioMetrics`, `enableAudioEmotion`, and `getEmotionSnapshot`.

### Text and SSML-like emotion cues

Both forms are accepted:

```text
Hello <emotion name="joy" intensity="0.8">world</emotion>!
Hello <emote emotion="sadness" duration="1.2">world</emote>!
```

Emotion tags are removed before viseme generation. `at` or `time` specifies seconds; otherwise the cue is positioned by its visible-character index. Other markup tags are removed from the speech text, but only emotion/emote tags create emotion cues. Explicit viseme arrays can also carry `emotion` or `emote` fields.

## Speech blending and clamping

- Brow, eyelid, gaze, nose, and skin emotion signals remain active during speech (subject only to explicit region overrides).
- Emotional lower-face offsets are layered over the filtered viseme state. On non-critical sounds they can modulate articulation without changing the timeline.
- During `/p,b,m/`, `/f,v/`, `/s,z/`, and rounded `/u,o/`, the authored viseme is authoritative. Emotional jaw/lip/cheek/tongue offsets and their lower-face shader terms are suppressed with a continuous transition guard. This prevents emotion from cancelling bilabial closure, labiodental contact, sibilant tongue shape, or rounded-vowel articulation.
- Speech-rate modifiers never rescale an audio element's clock. Without audio, the preview clock uses the bounded emotional rate; with audio, visemes and emotion cues stay synchronized to the audio.
- Jaw motion remains spring-damped and bounded. Existing tongue tooth proxies, inverse-skinning correction, closed tooth caps, and oral clearance checks remain in the collision path. Shader corrective displacement is bounded; no per-frame BVH rebuild was added.

## UI

Use **Scene → Expression** for emotion selection, intensity, compound blending, micro-expressions, and optional skin flushing. The existing talking controls and programmatic speech API are unchanged.

The emotion controller is attached to the studio character. Baked NPCs retain their existing procedural blink/talk rig path; their full and lite materials share the facial uniform set, while lite LODs intentionally omit the full facial vertex correction.

## Validation on Windows 10 / Node 22 / `cmd`

From the repository root (replace the example path with the actual checkout path):

```bat
cd /d C:\path\to\human-model
npm ci
npm run test:facial
npm run test:emotions
npm run build
npm run dev
```

`test:facial` checks the original viseme timing, jaw spring, tongue collision constraints, uniform packing, and tooth-cap behavior. `test:emotions` checks all 27 presets idle and during speech, all nine protected phonemes, compound/VAD blending, SSML/audio cues, deterministic saccades/blinking/breathing, and rejection of unknown pose-unit names using the real compressed asset metadata.

For manual visual verification, open the app, choose each emotion under **Scene → Expression** while idle, then run a speech preview and try `/p/ /b/ /m/ /f/ /v/ /s/ /z/ /u/ /o/`. Confirm visible brow/eye emotion during speech and unchanged critical lip/tongue shapes.
