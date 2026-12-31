# Face Realism Implementation Plan

**Goal:** Faces, eyes, hair and skin that hold up in a close-up under hard sun, for both sexes and every random person.
**Architecture:** One shared head mesh already feeds the player, the partner and the crowd, so each fix is made once at that source. Only hair needs a new module.
**Tech stack:** Three.js 0.180, esbuild, three-mesh-bvh (already installed). No new dependency, no new asset.
**Spec:** the user's facial realism brief, 28 Dec 2026.

## Global constraints
- Works from file://. Original faces only: the reference pictures set quality, not likeness.
- Random faces stay inside clamped ranges. Zero leaks after rebuilds. Three detail levels for the crowd.

## Tasks
- [x] 1 Hair: `src/human/Groom.js` `growHair(model, state, {density}) -> part arrays`; layered cards from the scalp, loose strands, baby hairs; styles for all 14 names. Test: all styles x 2 bodies, no NaN, no card inside the skull.
- [x] 2 Brows, beard, stubble as strands: extend `HumanModel._strands`. Test: soft cheek line, no hair on lips.
- [x] 3 Face planes: extend `Anatomy.js` with a face region (common, male, female channels). Test: lids and lips do not intersect eyes and teeth.
- [x] 4 Skin shader zones, calmer scatter, pores by zone, moles, lip lines: `materials.js`. Test: six tones x two lights.
- [x] 5 Eyes: sclera, limbal ring, tear line, lid shadow: `materials.js`. Test: macro picture.
- [x] 6 Life: blink 2.5-6 s, micro-darts, breathing neck: `HumanController.js`, `Person.js`. Test: count blinks and darts over 60 s.
- [x] 7 Crowd: `Bake.js` carries hair and strands with three levels. Test: triangles per level, demos with crowd.
- [x] 8 Clamp face sliders by plausibility, 24 random faces checked by eye; README; zip; hosted page.

## Review focus
- Extreme sliders with long hair: hair must follow the skull. - Bald, buzz and beard only. - Rebuild 10 times: no leak.
- Age 80 grey hair. - Hat-less garments with collars: long hair rests on them.
