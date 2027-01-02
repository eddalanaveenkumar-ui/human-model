# Human Studio

Open `index.html` in Chrome, Edge, Firefox or Safari (WebGL 2). No server, install or internet needed. Keep `app.js` and `assets/` next to it.

## Latest update: fit, speed, faces, treading water

**Clothes never sink in.** Three layers of protection: (1) every garment has a solid surface below it (skin, or the live cloth of the garment underneath) and is pushed out of it each step; hanging parts follow the nearest point of the trousers and may not fold over themselves (`ClothPhysicsSolver.js`: `_solid`, `_near`, `_rest`, `_unfold`). (2) The collision shapes include real shoe size, both calves and the space between the legs (`CharacterColliderBinder.js`). (3) Cloth under another garment is drawn 16 to 24 mm behind it (`aSink`), so a stray thread stays invisible.

**Speed.** `src/core/ShaderBank.js` compiles each shader once, in the background, and keeps it. `src/core/background.js` runs fabric and face pictures on a second thread. `build()` in `main.js` redoes only what changed: a colour repaints, a garment is tailored alone, a new body rebuilds all. The next random person is loaded before you click.

**Faces.** `src/human/faceMap.js` draws pores, furrows, expression lines, lip creases and blood vessels at about 0.2 mm per pixel. Strength is set in `materials.js` ("the drawn surface of the face"): `.00031` pores, `.00085` age lines, `.00075` permanent folds. Lines grow with the Age slider.

**Treading water.** Used in the deep end whenever a person stops swimming. The head height is measured per body, so the mouth stays above the surface for everyone; heavy or long-legged people kick more slowly. Studio: Movements > Tread water. Playground: Deep water.

## Faces: what changed and what to tune

| File | What it does now |
|---|---|
| `src/human/Groom.js` (new) | grows every hairstyle from the scalp as layered cards, with loose strands, baby hairs and three detail levels |
| `src/human/Anatomy.js` | `faceRelief`: brow ridge, cheekbones, jaw, philtrum, lips, Adam's apple, separate for men and women |
| `src/human/HumanModel.js` | strand brows, soft-edged beards and stubble, hair part, face planes applied to the mesh |
| `src/human/materials.js` | skin zones, scatter, pores, moles, lip lines, tear line; iris, limbal ring, cornea; hair shading |
| `src/human/phenotype.js` | `FACE_LIMIT`: limits for random faces |
| `src/HumanPhysics/HumanController.js`, `HairPhysics.js` | gaze that knows where the head points, blinks, eye darts, idle expression; hair length measured without stray strands |
| `src/npc/Bake.js`, `Person.js` | the same hair, brows, blinks and darts for the crowd |

| To change | Edit |
|---|---|
| hair amount, lock width, loose strands, baby hairs, volume | `GROOM` at the top of `Groom.js` |
| the cut of one style | its line in `STYLES` in `Groom.js` |
| skin gloss | **Oil / sweat sheen** slider, or `mix(.60,.43,gOil)` in `materials.js` (dry, oily roughness) |
| pore strength | **Pore detail** slider, or the two `uPore` factors in `SKH` |
| red glow in shadows | **Subsurface glow** slider, or `w=vec3(.24,.105,.065)` |
| moles and spots | **Age spots** slider |
| depth of the bone planes | `face: .0046` (metres) in `reliefDepth`, `Anatomy.js` |
| how far random faces may differ | `FACE_LIMIT` (spread, limit) and the overall limit `.24` in `randomCharacter` |
| blinking | `2.5 + Math.random() * 3.5` seconds in `_faceUnits` |

The **Low sun** light in the Scene tab is the hardest test for a face.

## Anatomical speech and optional motion layers

Speech and prosody share one clock. From the browser console, `HS.speak(text, options)` accepts `rate` (playback speed), `timelineRate` (generated phoneme duration only), `audio`, `beats`, and `gestures`. Explicit viseme timestamps and durations are in seconds and are not rescaled to an audio file; live audio supplies `currentTime`. `HS.setSpeechAnalysis(...)`, `HS.setProsody(...)`, `HS.setBeatPulses(...)`, `HS.consumeSpeechCues()`, and `HS.getSpeechSnapshot()` expose the director without replacing the jaw spring.

Biomechanics is **off by default**. Opt in with `HS.configureBiomechanics({ enabled: true, rhythm: true, cervical: true, digital: true })`; individual layers can be controlled with `HS.setBiomechanicsLayer(name, enabled)`. Motion clips and hand IK take priority and remove owned independent finger corrections. The final ROM guard is a safety check, not a replacement for motion or IK. TMJ glide is separately bounded to 35° hinge opening, 1.8 mm protrusion, and 0.18 mm lateral diagnostic displacement; `HS.setFaceParameters({ tmjGlide: 0 })` disables the glide channels.

The ordinary co-speech body layer in `src/human/CoSpeechBody.js` is independent of that optional anatomical controller. Talking adds bounded torso/head motion and phrase-based alternating arm gestures with smoothed prosody, continuous hand handoffs, and hierarchical FK so the forearm and hand stay attached. Automatic phrases begin at rest and resume from rest after pauses; explicit director gestures remain visible during prosody gaps, and the layer relaxes when speech stops. It is applied after base FK/retarget and before hand IK; walking, combat, climbing/action clips, and authored poses suppress arm offsets so those controls retain priority. `HS.getSpeechSnapshot().body` exposes the smoothed channels for diagnostics. Crowd LOD0 and LOD1 use the same layer; far LOD2 resets it.

Crowd LOD0 and LOD1 retain tongue/teeth meshes and share a per-person facial uniform set; far LOD2 omits those small oral details and clears stale facial controls.

Run the regression suites with `npm run test:facial`, `npm run test:anatomy`, and `npm run test:emotions`, then `npm run build`.

## Clothing engine

Open the **Clothing** tab. It works on the woman, the man, or both side by side.

```
src/clothing/
  ClothingRegistry.js        catalogue, slots, layers; Wardrobe dresses one character
  ProceduralPBRFactory.js    12 fabrics, 6 prints, colourways, decals, wetness, shared texture cache
  ClothPhysicsSolver.js      Verlet cloth: stretch, shear and bend threads, wind, contact, floor
  CharacterColliderBinder.js capsules measured on the wearer
  GarmentGeometryBuilder.js  cutting, seams, collars, lapels, pockets, buttons, cords, solid rims, flat patterns
  BodyAtlas.js               one map of the body for every man and woman, so one pattern fits all
  Garment.js                 the interface below, and the three detail levels
  DebugOverlay.js            wireframe, pin map, capsules, wind arrow, counters
  noise.js, tiles.js         seeded 3D simplex, curl wind, tileable fields
  fabrics.js                 the 12 thread patterns, pure numbers (run on the second thread)
  garments/calibration.js    three engine test pieces (not part of the 100-garment catalogue)
  garments/index.js          the list of garment files; batches are added here
```

Every garment is `{ id, name, slot, looks, colorways, build(B, person) }`. `registry.register(def)` checks it. A worn garment has
`update(dt, env)`, `setLOD(0 | 1 | 2)`, `setColorway(i | name | {...})`, `setFabric(name)`, `setDecal(image, options)`, `reset()`, `stats()` and `dispose()`.
Slots: bottom, top, full, mid, outer, gear, feet, head, accessory. A higher layer is cut over the clothes below it.

| Detail level | Use | Cloth |
|---|---|---|
| 0 | player | full mesh, 5 iterations at 60 Hz |
| 1 | near characters | pattern mesh, 1 iteration at 30 Hz |
| 2 | far characters | simplified mesh skinned to the skeleton, wind ripple in the shader |

Solver settings are in `SOLVER` at the top of `ClothPhysicsSolver.js`; stiffness, weight and drag per fabric are in `FABRICS`.
From the browser console: `HS.wearAll('test_coat', 3)`, `HS.takeOff('outer')`, `HS.factory.setWetness(1)`.

Known limits: the playground crowd still wears its own built-in clothes, not registry garments. Necklace, bandana and bag are
hidden while a registry top is worn, and the bag also under a coat. Cloth does not collide with itself, so a lining can show through at a
folded hem. In violent moves the threads in the hip fold can stretch.

## Controls (playground)
| Keys | What they do |
|---|---|
| `WASD`, `Shift`, `Space`, `C` | move, run, jump, crouch |
| `1` `2` `3` `4` | hands free, fists, pistol, rifle |
| `J` or click | punch / fire (hold `J` for rifle bursts) |
| `K` `L` `U` `B` `V` | with fists: kick, hook, uppercut, block, dodge |
| `L` `T` | with a gun: reload, take cover |
| `E` | use: car, climbing wall, ladder, pool edge, crate, door, ball |
| `X` `Q` `R` `F` | knocked out, push, ragdoll, fire ball |

Run and press `Space` at the pool to dive in, or at the teal block to sprint up it. In the studio, `N` makes a new random character. On phones there is a stick and buttons.

## Movements
The **Movements** tab plays all 50 clips. **Male + female** shows the same person as a woman and as a man doing the same move. **Feature colours** paints what is fuller on her pink and what is fuller on him blue, with both scaled to the same height.

To add or replace clips, download them from Mixamo for X Bot (FBX, 30 fps), keep the T-pose `X Bot.fbx` in the same folder, and run `node tools/build_motions.mjs <folder> assets`. New names also need a line in `LIBRARY` or `MOVES` in `src/HumanPhysics/MotionController.js`.

## Source layout
```
src/human/         HumanModel (mesh, bones, clothes), phenotype (sliders, randomiser), Rig (joints, IK), Motion (clips fitted to any body), materials, measure
src/HumanPhysics/  HumanController + the modules it blends, incl. MotionController (which clip plays when) and CombatSystem
src/npc/           Crowd (population, detail levels), Person (one pedestrian), Bake (LOD meshes)
src/world/         Playground (props), Demos (one script per physics system)
tools/             build_motions.mjs (FBX clips -> assets/motions.js), build_ao.mjs (contact shading -> assets/ao.js), build_assets.py (only to repack the MakeHuman sources)
```
Change code, then `npm install` once and `npm run build` (or `npm run dev` for a live server on port 5173).

## Use the generator in your own code
```js
import { HumanModel } from './src/human/HumanModel.js';
import { randomCharacter } from './src/human/phenotype.js';
const human = await HumanModel.create(); scene.add(human.group);
const s = randomCharacter(1234, { sex: 'female' });   // same seed = same person
await human.equip(s); human.morph(s); await human.paint(s);
```
`HumanController.push(impulse)`, `.fall(impulse)`, `.recover()`, `.windBase` and `.muscleTone` are the main physics entry points.

## Notes
- Characters are adults only (18 to 90). Soft-tissue motion depends on body shape, and basewear is always on.
- Licences: see `LICENSES.md`.

## Realism update: what changed
| Area | Files |
|---|---|
| Muscle, bone and abdominal relief | new `src/human/Anatomy.js`; `HumanModel.js` (`_relief`, `_sculpt`, `_drape`, covered-skin map) |
| Joint bending (dual quaternion) | new `src/human/skinning.js`; `ClothPhysics.js` (same maths on the CPU); glute corrective in `SkinDeformation.js`, `Rig.js` |
| Skin and fabric shaders | `src/human/materials.js`; new `tools/build_ao.mjs`, `assets/ao.js` |
| Defaults, skin tones, fabrics | `src/human/phenotype.js` (`PRESETS`, `TONES`, `FABRICS`) |
| Momentum, lean, foot locking | `MovementPhysics.js`, `BodyPhysics.js`, `FootIK.js`, `MotionController.js`, `human/Motion.js` (relaxed idle) |
| Water, strikes, recoil, bandana | `WaterPhysics.js`, `HumanController.js`, `InteractionPhysics.js`, `CombatSystem.js`, `AccessoryPhysics.js` |
| Pedestrians | new `src/npc/Crowd.js`, `Person.js`, `Bake.js` |
| Day, sunset, night, lamps, splashes | `src/main.js` (`TOD`), `src/world/Playground.js` |

### Numbers to tune
| What | Where |
|---|---|
| Player height, build | `PRESETS['Coastal lead (M)']` 182 cm, `['Coastal lead (F)']` 168 cm; sliders **Muscle**, **Muscle definition**, **Body weight** |
| Relief depth | `reliefDepth()` in `Anatomy.js` |
| Joint blend | `DUAL` in `skinning.js` (0 linear, 1 dual quaternion, now 0.64) |
| Skin tones | `TONES` (melanin, warmth, redness) |
| Acceleration, braking, cornering (m/s2) | `LOCOMOTION` in `MovementPhysics.js`, live as `HS.LOCOMOTION` |
| NPC heights, builds, LOD distances, maximum number in full detail | `CROWD` in `Crowd.js`, live as `HS.CROWD` |
| Recoil | `SPEC` in `CombatSystem.js` |

### How to test each state
Clips: **Movements** tab. Live physics: **Physics** tab, press **Try**.

| State | Test |
|---|---|
| Walking, running, foot planting | Procedural walking, Procedural running, Foot planting |
| Momentum and braking | Inertia simulation |
| Jumping | Jump physics |
| Wall climb, ladder, sprint up wall | Climbing physics, Ladder, Sprint up a wall |
| Swimming, diving | Swimming physics, Dive and climb out |
| Boxing, kicking | Boxing, or press `2` then `J` / `K` next to a pedestrian |
| Pistol, rifle | Pistol, Rifle (people nearby run from gunfire) |
| Car | Vehicle interaction |
| Knockdown and recovery | Ragdoll physics, Fall recovery |
| Crowd, day and night | **Scene** tab: **People** (0 to 40), **Time of day** |

The info panel shows `People 16 (3/7/6)`: near, middle and far detail. If a frame takes longer than 19 ms the detail distances shrink by themselves.
