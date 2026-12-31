// One runnable demonstration for each of the physics systems. A demo is a zone plus a small timed script.
import { V3 } from '../core/math.js';
const go = (h, x, z, t, face) => { h.auto = { v: V3(x, 0, z), t, face }; };
export const DEMOS = [
  ['Motion-capture moves', [
    ['Boxing', 'Jab, cross, kick and hook on the bag', 'bag', (h, x) => [[.5, () => h.motion.play('jab')], [2, () => h.motion.play('kick')], [3.7, () => h.motion.play('hook')], [5.6, () => h.motion.play('block')]]],
    ['Dodge and get hit', 'Dodge, then react to a push', 'plaza', (h, x) => [[.1, () => x.weapon('fight')], [.5, () => h.motion.play('dodge')], [2.6, () => h.push(V3(0, 0, -75), 1)], [4.6, () => x.weapon('none')]]],
    ['Pistol', 'Aim, fire at the cans, reload', 'range', (h, x) => [[.5, () => h.combat.attack()], [1, () => h.combat.attack()], [1.5, () => h.combat.attack()], [1.7, () => { h.combat.trigger = false; }], [2.2, () => h.combat.reload()]]],
    ['Rifle', 'Burst fire, crouch, take cover', 'range', (h, x) => [[0, () => x.weapon('rifle')], [.6, () => h.combat.attack(true)], [1.5, () => h.combat.attack(false)], [2, () => { h.motion.crouch = true; }], [3.4, () => { h.motion.crouch = false; }], [3.9, () => h.motion.play('cover')]]],
    ['Dive and climb out', 'Runs, dives, swims to the edge, climbs out', 'dive', (h, x) => [[.1, () => go(h, 0, -5.4, 1.5)], [.9, () => x.jump()], [3.2, () => go(h, -1.3, 0, 9)], [8.4, () => h.interact.action(h)], [9.4, () => h.interact.action(h)], [10.6, () => h.interact.action(h)]]],
    ['Sprint up a wall', 'Runs at the teal block and goes over the edge', 'vault', (h, x) => [[.1, () => go(h, 0, -5.4, 1.5)], [.95, () => x.jump()]]],
    ['Ladder', 'Rung by rung, then over the top', 'ladder', (h, x) => [[.3, () => h.interact.action(h)], [.7, () => x.keys(0, 1, 5)]]],
    ['Knocked out', 'Falls, stays down, gets up', 'plaza', h => [[.3, () => h.knockOut(1.2)]]]]],
  ['Body physics', [
    ['Ragdoll physics', 'Big shove, the body falls naturally', 'plaza', h => [[.3, () => h.fall(V3(60, 15, -170))]]],
    ['Joint physics', 'Dropped limp: elbows, knees, neck keep to human limits', 'plaza', h => [[.1, () => { h.limp = true; h.move.teleport(V3(0, 2.3, 0), .5); h.ragdoll.fresh = true; h.move.grounded = false; }], [.2, () => h.fall(V3(30, 0, 40))], [3.2, () => { h.limp = false; }]]],
    ['Balance physics', 'Small push is absorbed, medium push needs a step', 'plaza', h => [[.4, () => h.push(V3(17, 0, 6), 1)], [2, () => h.push(V3(-62, 0, -20), 1)], [4.2, () => h.push(V3(20, 0, 84), 1)]]],
    ['Impact reaction', 'A 5 kg ball hits the body', 'plaza', (h, x) => [[.4, () => x.fire(5, 9)], [2.6, () => x.fire(5, 13)]]],
    ['Fall recovery', 'Falls, rolls to rest and stands up again', 'plaza', h => [[.3, () => h.fall(V3(-20, 10, 210))]]],
    ['Muscle-like control', 'Same shove: braced first, then relaxed', 'plaza', h => [[.2, () => { h.muscleTone = .9; h.fall(V3(150, 10, 40)); }], [5.6, () => { h.muscleTone = .08; }], [6.6, () => h.fall(V3(150, 10, 40))], [9.5, () => { h.muscleTone = .35; }]]],
    ['Soft-body simulation', 'Tissue springs react to hops', 'plaza', h => [.3, 1.5, 2.7].map(t => [t, () => h.jump.request(h.move)])],
    ['Collision detection', 'Walks into a wall and slides along it', 'door', h => [[.2, () => go(h, 1.0, 1.2, 3.2)]]],
    ['Procedural body movement', 'Posture adapts while turning and looking', 'plaza', h => [[.2, () => go(h, 1.2, 1, 1.5)], [1.8, () => go(h, -1.3, .6, 1.5)], [3.4, () => go(h, 0, -1.4, 1.5)]]],
    ['Inertia simulation', 'Sprint, then stop dead', 'walk', h => [[.2, () => go(h, 0, 5.6, 1.5)], [3, () => go(h, 0, -5.6, 1.4)]]]]],
  ['Movement physics', [
    ['Inverse kinematics', 'Hands and feet find real climbing holds', 'climb', (h, x) => [[.3, () => h.interact.action(h)], [.8, () => x.keys(0, 1, 5.2)]]],
    ['Foot planting', 'Stance foot stays locked to the ground', 'walk', h => [[.2, () => go(h, 0, 1.05, 6)]]],
    ['Ground adaptation', 'Uneven terrain', 'terrain', h => [[.2, () => go(h, 0, 1.3, 7.2)]]],
    ['Slope physics', 'Leans into an 18° ramp and slows down', 'slope', h => [[.2, () => go(h, 0, 1.45, 7)]]],
    ['Weight shifting', 'Idle weight transfer from leg to leg', 'plaza', h => [[.1, () => { h.shG = 1; h.shT = h.time + 2; }], [2.1, () => { h.shG = -1; h.shT = h.time + 2.4; }], [4.6, () => { h.shG = 1; h.shT = h.time + 3; }]]],
    ['Procedural walking', 'Generated gait', 'walk', h => [[.2, () => go(h, 0, 1.45, 6)]]],
    ['Procedural running', 'Generated run with flight phase', 'walk', h => [[.2, () => go(h, 0, 4.2, 2.6)], [3, () => go(h, 0, -4.2, 2.6)]]],
    ['Jump physics', 'Crouch, flight and landing', 'walk', h => [[.2, () => go(h, 0, 3.4, 1.6)], [.9, () => h.jump.request(h.move)], [2.8, () => h.jump.request(h.move)]]],
    ['Climbing physics', 'Climb the wall and mantle over the top', 'climb', (h, x) => [[.3, () => h.interact.action(h)], [.8, () => x.keys(0, 1, 5.2)]]],
    ['Treading water', 'Stays upright in the deep end, mouth above the surface', 'deep', () => []],
    ['Swimming physics', 'Down the steps, then front crawl', 'pool', h => [[.2, () => go(h, 0, -1.3, 14)]]]]],
  ['External body physics', [
    ['Hair physics', 'Head turns and wind', 'plaza', (h, x) => [[.1, () => { x.face('hair'); h.windBase = .5; }], [1, () => go(h, 1.2, .2, .7)], [2.2, () => go(h, -1.2, .2, .7)], [5, () => { h.windBase = 0; }]]],
    ['Cloth physics', 'Skirt / loose hem simulated in 3D', 'plaza', (h, x) => [[0, () => x.skirt()], [.6, () => go(h, 1.5, 1.1, 1.3)], [2.1, () => go(h, -1.5, -.8, 1.3)], [3.6, () => { h.windBase = .55; }], [7, () => { h.windBase = 0; }]]],
    ['Skin deformation', 'Skin follows deep elbow and knee bends', 'plaza', (h, x) => [[.1, () => x.pose('Curl')], [2, () => x.pose('Squat')], [4, () => x.pose('Relaxed')]]],
    ['Muscle deformation', 'Biceps, quads and calves swell under load', 'plaza', (h, x) => [[.1, () => x.pose('Double biceps')], [3.2, () => x.pose('Relaxed')]]],
    ['Breast & soft-tissue dynamics', 'Subtle damped springs scaled by build', 'walk', h => [[.2, () => go(h, 0, 3.4, 2.4)], [2.8, () => h.jump.request(h.move)]]],
    ['Accessory physics', 'Necklace, earrings and shoulder bag', 'plaza', (h, x) => [[0, () => x.accessorise()], [.8, () => go(h, 1.4, .4, 1.1)], [2, () => go(h, -1.4, .4, 1.1)], [3.3, () => h.jump.request(h.move)]]],
    ['Secondary motion', 'Everything that trails the body', 'walk', h => [[.2, () => go(h, 0, 4, 1.2)], [1.5, () => go(h, 3, 1, 1)], [2.6, () => h.jump.request(h.move)]]],
    ['Wind interaction', 'Hair and clothes in a strong gust', 'plaza', h => [[.1, () => { h.windBase = .9; }], [6, () => { h.windBase = 0; }]]]]],
  ['Environment', [
    ['Push & pull physics', 'Leans on a 45 kg crate, then drags it back', 'crate', (h) => [[.3, () => go(h, 0, 1.2, 2.4)], [3, () => h.interact.action(h)], [3.4, () => go(h, 0, -.8, 2.2)], [6, () => h.interact.action(h)]]],
    ['Object grabbing', 'Pick up a ball and throw it', 'grab', h => [[.4, () => h.interact.action(h)], [1.6, () => go(h, .9, -.9, .8)], [2.8, () => h.interact.action(h)]]],
    ['Door interaction', 'Hand finds the handle, hinge does the rest', 'door', h => [[.3, () => go(h, 0, 1.15, 3.4)]]],
    ['Vehicle interaction', 'Opens the door, gets in, drives, gets out', 'car', (h, x) => [[.3, () => h.interact.action(h)], [5.2, () => x.keys(-.3, 1, 2.0)], [7.3, () => x.keys(0, -1, 1.3)], [9.4, () => h.interact.action(h)]]],
    ['Water buoyancy', 'Unconscious body floats', 'pool', h => [[.1, () => { h.autoRecover = false; h.move.teleport(V3(-11, 1.2, -13), 0); h.ragdoll.fresh = true; }], [.15, () => h.fall(V3(0, -20, 30))], [7, () => { h.autoRecover = true; }]]],
    ['Water resistance', 'Wading slows every step', 'pool', h => [[.2, () => go(h, 0, -1.45, 4)], [5, () => go(h, 0, 1.45, 4)]]],
    ['Surface friction', 'Runs onto ice and cannot stop', 'ice', h => [[.2, () => go(h, 0, -4.2, .9)]]],
    ['Destructible interaction', 'Runs through a glass pane', 'glass', h => [[.2, () => go(h, 0, 4.4, 1.6)]]]]]];
export class DemoRunner { constructor(ctx) { this.ctx = ctx; this.q = []; this.t = 0; } start(d) { const h = this.ctx.h; h.limp = false; h.autoRecover = true; h.windBase = this.ctx.wind(); h.muscleTone = .35; h.posePreset = null; if (h.motion) h.motion.on = !/^Procedural (walk|run)/.test(d[0]); this.ctx.goto(d[2]); this.q = d[3](h, this.ctx).sort((a, b) => a[0] - b[0]); this.t = 0; this.name = d[0]; } stop() { this.q = []; this.name = null; this.ctx.h.auto = null; if (this.ctx.h.motion) this.ctx.h.motion.on = true; } update(dt) { if (!this.name) return; this.t += dt; while (this.q.length && this.q[0][0] <= this.t) this.q.shift()[1](); if (!this.q.length) this.name = null; } }
