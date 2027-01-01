import { V3, clamp, lerp, ss, damp, rotX, rotY } from '../core/math.js';
import { BufferAttribute, BufferGeometry, DoubleSide, Ray } from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { textToVisemes, normalizeTimeline, getViseme, normalizePhoneme, DEFAULT_SPEECH_TEXT } from './Visemes.js';
import { updateFacialUniforms } from './FacialShader.js';
import { EmotionSystem, parseEmotionMarkup } from './Emotions.js';
import { TMJController } from './TMJ.js';
import { SpeechDirector, mergeSpeechSample } from './CoSpeech.js';

export const FACIAL_DEFAULTS = Object.freeze({
  jawExcursion: 1,
  masticationTension: .72,
  lipArticulation: 1,
  cheekElasticity: .78,
  tongueMobility: 1,
  coarticulation: .68,
  asymmetry: .08,
  emotionAsymmetry: .08,
  emotionSkinFlushing: 1,
  microExpressions: false,
  audioEmotion: false,
  jawInertia: .72,
  prosodyLayer: 1,
  tmjGlide: 1,
  collisionClearance: .0012, // metres; converted to decimetres at the mesh boundary
});

const TARGET_FIELDS = [
  'jaw', 'round', 'protrude', 'spread', 'press', 'upperRaise', 'lowerDrop', 'lowerRoll', 'labiodental',
  'corner', 'cornerUp', 'cheekCompression', 'cheekPuff', 'cheekStretch',
  'tongueTip', 'tongueBlade', 'tongueDorsum', 'tongueRoot', 'tongueProtrude', 'tongueRetract',
  'tongueGroove', 'tongueBunch', 'tongueLateral', 'masseter', 'temporalis', 'pterygoid', 'digastric',
  'voiced', 'plosive', 'fricative', 'nasal', 'vowel', 'energy', 'stress', 'activity',
  'headNod', 'headShake', 'headTilt', 'browRaise', 'lipPress', 'mouthTension',
];
const STATE_FIELDS = [
  'jaw', 'jawVelocity', 'protrusion', 'lateral', 'wide',
  'round', 'protrude', 'spread', 'press', 'upperRaise', 'lowerDrop', 'lowerRoll', 'labiodental',
  'cornerL', 'cornerR', 'cornerUpL', 'cornerUpR', 'cheekCompression', 'cheekPuff', 'cheekStretch', 'nasolabial',
  'masseter', 'temporalis', 'pterygoid', 'digastric', 'suprahyoid',
  'tongueTip', 'tongueBlade', 'tongueDorsum', 'tongueRoot', 'tongueProtrude', 'tongueRetract',
  'tongueGroove', 'tongueBunch', 'tongueLateral', 'throat', 'energy', 'stress',
  'headNod', 'headShake', 'headTilt', 'browRaise', 'browAccent', 'lipPress', 'mouthTension',
  'tmjHinge', 'tmjProtrusion', 'tmjLateral', 'tmjMastication', 'tmjSuprahyoid',
  'tmjHingeDegrees', 'tmjProtrusionMm', 'tmjLateralMm',
  'blink', 'closure', 'release', 'activity', 'asymL', 'asymR',
];
const blank = () => Object.fromEntries(STATE_FIELDS.map(k => [k, 0]));
const targetBlank = () => Object.fromEntries([...TARGET_FIELDS, 'closure', 'release'].map(k => [k, 0]));
const copyInto = (out, a, scale = 1) => { for (const k of Object.keys(out)) out[k] = (a[k] || 0) * scale; return out; };
const sSyncTmj = (s, tm) => {
  // TMJ diagnostics are separate from the established speech channels. In
  // particular, do not feed the jaw spring back into itself or replace viseme
  // masseter/digastric values with a second controller's state.
  s.tmjHinge = tm.hinge; s.tmjProtrusion = tm.protrusion; s.tmjLateral = tm.lateral;
  s.tmjMastication = tm.mastication; s.tmjSuprahyoid = tm.suprahyoid;
  s.tmjHingeDegrees = tm.hingeDegrees; s.tmjProtrusionMm = tm.protrusionMm; s.tmjLateralMm = tm.lateralMm;
};
const mixInto = (out, a, b, t) => { for (const k of Object.keys(out)) out[k] = lerp(a[k] || 0, b[k] || 0, t); return out; };
// Emotional lower-face bias never reverses a critical viseme. During speech the
// emotional component is attenuated; opposing motion can only add a small trace,
// while the upper face remains fully emotional.
const layerValue = (current, emotional, critical = 0, min = -1.5, max = 1.5) => {
  const c = clamp(critical);
  // At a critical phone the authored viseme is the final authority. In
  // transition frames an opposing emotional muscle can only add a small trace;
  // it may never cancel the speech target.
  if (c >= .95) return current;
  const e = emotional * (1 - c);
  if (current !== 0 && e !== 0 && Math.sign(current) !== Math.sign(e)) {
    // Limit opposition to 35% of the authored magnitude. In particular, a
    // transition frame must not flip the sign or erase a lip/tongue target.
    const softened = current + e * .35, retained = current * .65;
    const limited = current > 0 ? clamp(softened, retained, current) : clamp(softened, current, retained);
    return clamp(limited, min, max);
  }
  return clamp(current + e, min, max);
};

/** Speech-specific protection masks. These are intentionally phoneme-specific:
 * a generic plosive flag would incorrectly suppress /t/ and /k/ lip motion. */
export function speechProtection(token, activity = 1) {
  const p = normalizePhoneme(token), a = clamp(activity), mask = a > .001 ? ss(0, .08, a) : 0;
  const bilabial = mask * (p === 'p' || p === 'b' || p === 'm' ? 1 : 0);
  const labiodental = mask * (p === 'f' || p === 'v' ? 1 : 0);
  const sibilant = mask * (p === 's' || p === 'z' ? 1 : 0);
  const rounded = mask * (p === 'u' || p === 'o' ? 1 : 0);
  return { phoneme: p, activity: a, bilabial, labiodental, sibilant, rounded, guard: Math.max(bilabial, labiodental, sibilant, rounded) };
}
const hash = (seed, n) => { const x = Math.sin(seed * 127.1 + n * 311.7) * 43758.5453; return x - Math.floor(x); };

function rawTarget(viseme, energy = .55, stress = .5, out = targetBlank()) {
  copyInto(out, viseme);
  out.energy = energy; out.stress = stress; out.activity = 1;
  return out;
}

/**
 * Soft oral clearance in decimetre rest space. The constraints are deliberately
 * conservative: contact is allowed, penetration is not. They run after articulation,
 * so a large dorsum lift or tip protrusion cannot push the tongue through a tooth.
 * `p` is mutated as [x, y, z] in decimetres.
 */
export function constrainTonguePoint(p, s, options = {}) {
  const clearance = (options.collisionClearance ?? .0012) * 10;
  // This conservative envelope contains the complete neutral tongue. In particular,
  // do not use a fixed lower-incisor plane here: the real tooth proxy below is what
  // resolves front-of-mouth contact without moving the rest mesh.
  const margin = Math.min(clearance, .008), z = p[2];
  const proxy = options.proxy;
  // A neutral vertex is already in its authored, collision-safe pose. Do not let a
  // conservative proxy or a broad envelope move it merely because clearance is on.
  if (proxy?.restPoint) {
    const r = proxy.restPoint;
    if (Math.abs(p[0] - r[0]) + Math.abs(p[1] - r[1]) + Math.abs(p[2] - r[2]) < 1e-7) return p;
  }
  if (p[1] > 6.735 - margin) p[1] = 6.735 - margin;
  if (p[1] < 6.275 + margin) p[1] = 6.275 + margin;
  const sideLimit = .270 - margin;
  if (Math.abs(p[0]) > sideLimit) p[0] = Math.sign(p[0]) * sideLimit;
  // A sealed/labiodental mouth keeps the tongue behind the lip/tooth plane. An open
  // jaw gives the tip a little more room instead of pushing it through the lips.
  let lipZ = 1.417 + clamp(s.jaw || 0) * .075;
  if ((s.press || 0) > .15) lipZ -= .12 * clamp(s.press);
  if ((s.labiodental || 0) > .2) lipZ = Math.min(lipZ, 1.25 + .04 * clamp(s.jaw || 0));
  if (z > 1.05 && p[2] > lipZ - margin) p[2] = lipZ - margin;
  // A tooth proxy stores a closest point, an outward normal and a rest-safe limit.
  // The limit never exceeds the neutral signed distance, so contact is allowed but
  // articulation cannot drive the tongue through the tooth surface.
  if (proxy) {
    const q = proxy.point, n = proxy.normal;
    const dist = (p[0] - q[0]) * n[0] + (p[1] - q[1]) * n[1] + (p[2] - q[2]) * n[2];
    const safe = proxy.safe ?? Math.min(proxy.rest ?? clearance, clearance);
    if (dist < safe) {
      const push = safe - dist;
      p[0] += n[0] * push; p[1] += n[1] * push; p[2] += n[2] * push;
    }
  }
  return p;
}

/** Articulate one tongue point in decimetres, then enforce the oral constraints. */
export function deformTonguePoint(p, s, options = {}) {
  const mobility = options.tongueMobility ?? 1, scale = options.stateScaled ? 1 : mobility, jawScale = options.jawMobility ?? (options.stateScaled ? mobility : scale), x = p[0], y = p[1], z = p[2], v = k => s[k] || 0;
  const tip = ss(1.08, 1.34, z), blade = ss(.94, 1.16, z) * (1 - ss(1.28, 1.40, z));
  const dorsum = ss(.76, 1.00, z) * (1 - ss(1.14, 1.30, z)), root = 1 - ss(.70, .92, z);
  const side = x < 0 ? -1 : 1, lateral = clamp(Math.abs(x) / .25);
  const lift = v('tongueTip') * tip * .055 + v('tongueBlade') * blade * .040 + v('tongueDorsum') * dorsum * .050 + v('tongueRoot') * root * .035;
  const flatten = Math.max(0, v('jaw')) * .025 * (.30 + .70 * (1 - tip));
  p[1] = y + lift * mobility - flatten * jawScale;
  p[2] = z + (v('tongueProtrude') * tip * .065 - v('tongueRetract') * root * .040) * mobility;
  p[0] = x + v('tongueLateral') * .025 * side * (.30 + .70 * tip) * mobility;
  // A central groove with raised lateral walls is a cup, not a uniform tongue scale.
  const groove = v('tongueGroove') * mobility * Math.max(tip, blade * .70);
  p[1] += groove * (lateral * .028 - (1 - lateral) * .018);
  p[0] -= side * groove * Math.abs(x) * .06 * tip;
  p[1] += v('tongueBunch') * .025 * dorsum * mobility;
  return options.articulateOnly ? p : constrainTonguePoint(p, s, options);
}

// Invert a row-major 3x3 skinning Jacobian. The oral solver uses this to turn a
// world-space clearance push back into a displacement of the unskinned tongue cage.
function inverse3(m, out) {
  const a = m[0], b = m[1], c = m[2], d = m[3], e = m[4], f = m[5], g = m[6], h = m[7], i = m[8];
  const A = e * i - f * h, B = c * h - b * i, C = b * f - c * e, det = a * A + d * B + g * C;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-10) return false;
  const id = 1 / det;
  out[0] = A * id; out[1] = B * id; out[2] = C * id;
  out[3] = (f * g - d * i) * id; out[4] = (a * i - c * g) * id; out[5] = (c * d - a * f) * id;
  out[6] = (d * h - e * g) * id; out[7] = (b * g - a * h) * id; out[8] = (a * e - b * d) * id;
  return true;
}

// Closest point on a triangle, used only while building the cached oral proxy.
// Keeping this allocation-free matters because the proxy is built from thousands of
// tooth triangles, but it is never evaluated in the per-frame speech loop.
function closestTriangle(p, a, b, c, out) {
  const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
  const acx = c[0] - a[0], acy = c[1] - a[1], acz = c[2] - a[2];
  const apx = p[0] - a[0], apy = p[1] - a[1], apz = p[2] - a[2];
  const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) { out[0] = a[0]; out[1] = a[1]; out[2] = a[2]; return out; }
  const bpx = p[0] - b[0], bpy = p[1] - b[1], bpz = p[2] - b[2];
  const d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) { out[0] = b[0]; out[1] = b[1]; out[2] = b[2]; return out; }
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); out[0] = a[0] + abx * v; out[1] = a[1] + aby * v; out[2] = a[2] + abz * v; return out; }
  const cpx = p[0] - c[0], cpy = p[1] - c[1], cpz = p[2] - c[2];
  const d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) { out[0] = c[0]; out[1] = c[1]; out[2] = c[2]; return out; }
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); out[0] = a[0] + acx * w; out[1] = a[1] + acy * w; out[2] = a[2] + acz * w; return out; }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const w = (d4 - d3) / ((d4 - d3) + (d5 - d6)); out[0] = b[0] + (c[0] - b[0]) * w; out[1] = b[1] + (c[1] - b[1]) * w; out[2] = b[2] + (c[2] - b[2]) * w; return out; }
  const den = 1 / (va + vb + vc), v = vb * den, w = vc * den;
  out[0] = a[0] + abx * v + acx * w; out[1] = a[1] + aby * v + acy * w; out[2] = a[2] + abz * v + acz * w;
  return out;
}

const TOOTH_RAY_DIRECTION = V3(.613, .377, .691).normalize();

/**
 * Signed distance to a set of closed tooth components. With the installed
 * three-mesh-bvh API, both closest-point and ray queries report original
 * triangle IDs (closest-point is implemented through shapecast). AABB rejection
 * handles points outside every tooth; ray parity is only needed for the few
 * points inside a component's bounds. The optional scratch objects keep the
 * per-frame speech path allocation-free.
 */
export function closedComponentSignedDistance(bvh, point, triangleComponents, bounds, options = {}) {
  const target = options.target || { point: V3() }, hit = options.hit || bvh.closestPointToPoint(point, target);
  const containing = options.containing || []; containing.length = 0;
  if (!hit) return { signed: Infinity, distance: Infinity, inside: false, containing, hit: null, triangleIndex: -1 };
  // Public closestPointToPoint delegates to shapecast, whose indirect callback
  // receives the original triangle ID. Do not pass it through resolveTriangleIndex:
  // that function translates internal BVH slots, not these public hit IDs.
  const triangleIndex = options.triangleIndex ?? hit.faceIndex;
  const candidates = options.candidates || []; if (!options.candidates) {
    candidates.length = 0;
    for (const b of bounds.values()) if (point.x >= b.minX && point.x <= b.maxX && point.y >= b.minY && point.y <= b.maxY && point.z >= b.minZ && point.z <= b.maxZ) candidates.push(b.root);
  }
  if (candidates.length && hit.distance >= 1e-6) {
    const direction = options.direction || TOOTH_RAY_DIRECTION, ray = options.ray || new Ray(point, direction);
    ray.origin.copy(point); ray.direction.copy(direction);
    const hits = bvh.raycast(ray, DoubleSide), unique = options.unique || []; unique.length = 0;
    const counts = options.counts || new Map(); counts.clear();
    for (const h of hits) {
      let duplicate = false;
      for (let i = 0; i < unique.length; i++) { const q = unique[i]; if (Math.abs(q.distance - h.distance) < 1e-7 && q.point.distanceToSquared(h.point) < 1e-14) { duplicate = true; break; } }
      if (duplicate) continue;
      unique.push(h); const root = triangleComponents[h.faceIndex]; if (bounds.has(root)) counts.set(root, (counts.get(root) || 0) + 1);
    }
    for (const root of candidates) if ((counts.get(root) || 0) % 2 === 1) containing.push(root);
  }
  const inside = containing.length > 0;
  const signed = inside ? -hit.distance : hit.distance < 1e-6 && Number.isFinite(options.normalSigned) ? options.normalSigned : hit.distance;
  return { signed, distance: hit.distance, inside, containing, hit, triangleIndex };
}

const ORAL_PROXY_CACHE = new WeakMap(); // keyed by the tongue part, never by a shared topology alone
const TOOTH_TRIS_CACHE = new WeakMap(), TOOTH_SURFACE_META = new WeakMap(), TOOTH_COLLISION_CACHE = new WeakMap();
/** The oral pack contains a large gum/internal shell plus separate tooth
 * components. Only the latter are hard collision surfaces; the tongue root is allowed
 * to sit inside the gum shell in the authored rest pose. */
export function toothSurfaceTriangles(T) {
  if (TOOTH_TRIS_CACHE.has(T)) return TOOTH_TRIS_CACHE.get(T);
  const n = T.nV, parent = Int32Array.from({ length: n }, (_, i) => i);
  const find = a => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; };
  const union = (a, b) => { a = find(a); b = find(b); if (a !== b) parent[b] = a; };
  for (let f = 0; f < T.q.length; f += 4) { const a = T.q[f], b = T.q[f + 1], c = T.q[f + 2], d = T.q[f + 3]; union(a, b); union(b, c); if (d !== c) union(c, d); }
  const counts = new Uint32Array(n); for (let i = 0; i < n; i++) counts[find(i)]++;
  // Rigid oral patches carry an explicit gum mask.  This remains necessary
  // after the upper/lower gum shell is split: a size heuristic alone could
  // mistake one of the two smaller gum patches for a tooth.
  const tooth = new Uint8Array(n); for (let i = 0; i < n; i++) if (!T.oralGum?.[i] && counts[find(i)] < n * .25) tooth[i] = 1;
  const face = new Uint8Array(T.nF); for (let f = 0; f < T.nF; f++) { let ok = 1; for (let c = 0; c < 4; c++) if (!tooth[T.q[f * 4 + c]]) { ok = 0; break; } face[f] = ok; }
  const components = new Map(), componentOf = new Uint32Array(n); for (let i = 0; i < n; i++) { const r = find(i); componentOf[i] = r; if (!components.has(r)) components.set(r, []); components.get(r).push(i); }
  const out = [], triComponents = []; for (let t = 0; t < T.tris.length; t += 3) { const f = T.faceOf[t / 3]; if (!face[f]) continue; // T.tris addresses UV-split render vertices; collision uses compact positions.
    out.push(T.rp[T.tris[t]], T.rp[T.tris[t + 1]], T.rp[T.tris[t + 2]]); triComponents.push(componentOf[T.q[f * 4]]); }
  const result = Uint32Array.from(out); TOOTH_TRIS_CACHE.set(T, result); TOOTH_SURFACE_META.set(T, { components, componentOf, face, triComponents }); return result;
}

/** Close the open gum end of each tooth for collision queries. The visible mesh is
 * not changed: a cap vertex and triangles are added only to this compact, cached
 * collision topology. Boundary edges are reversed so the cap has consistent winding. */
export function toothCollisionSurface(T) {
  if (TOOTH_COLLISION_CACHE.has(T)) return TOOTH_COLLISION_CACHE.get(T);
  toothSurfaceTriangles(T);
  const { componentOf, face } = TOOTH_SURFACE_META.get(T), tris = [], triComponents = [], edges = new Map();
  const add = (a, b, c, root, record = true) => {
    tris.push(a, b, c); triComponents.push(root);
    if (!record) return;
    for (const [u, v] of [[a, b], [b, c], [c, a]]) {
      const key = u < v ? u + ',' + v : v + ',' + u;
      let e = edges.get(key); if (!e) { e = { a: u, b: v, count: 0 }; edges.set(key, e); }
      e.count++;
    }
  };
  // Teeth use the non-subdivided topology path. Keep the compact vertex indices;
  // unlike render vertices, these remain shared across UV seams.
  for (let f = 0; f < T.nF; f++) {
    if (!face[f]) continue;
    const a = T.q[f * 4], b = T.q[f * 4 + 1], c = T.q[f * 4 + 2], d = T.q[f * 4 + 3], root = componentOf[a];
    add(a, b, c, root); if (d !== c) add(a, c, d, root);
  }
  const outgoing = new Map(); for (const e of edges.values()) if (e.count === 1) outgoing.set(e.a, e);
  const used = new Set(), caps = []; let unclosedLoops = 0;
  for (const first of edges.values()) {
    if (first.count !== 1 || used.has(first)) continue;
    const loop = []; let e = first;
    while (e && !used.has(e)) { used.add(e); loop.push(e); e = outgoing.get(e.b); }
    if (e !== first || loop.length < 3) { unclosedLoops++; continue; }
    const root = componentOf[first.a], vertex = T.nP + caps.length;
    caps.push({ component: root, vertex, loop: loop.map(edge => edge.a) });
    for (const edge of loop) add(edge.b, edge.a, vertex, root, false);
  }
  const result = { tris: Uint32Array.from(tris), triComponents: Uint32Array.from(triComponents), caps, vertexCount: T.nP + caps.length, unclosedLoops };
  TOOTH_COLLISION_CACHE.set(T, result); return result;
}

/** Build one closest-tooth-surface proxy per tongue vertex in neutral decimetres.
 * The topology is shared by all body shapes, so the expensive build is cached and
 * reused by the player and nearby crowd members. */
function buildOralProxies(model) {
  const tongue = model?.parts?.get('tongue'), teeth = model?.parts?.get('teeth');
  if (!tongue?.topo || !tongue.rest || !teeth?.topo || !teeth.rest) return null;
  const key = tongue, cached = ORAL_PROXY_CACHE.get(key);
  if (cached?.teeth === teeth) return cached.proxies;
  const TT = teeth.topo, collision = toothCollisionSurface(TT), tris = collision.tris.slice(), tooth = new Float32Array(collision.vertexCount * 3);
  // restBase is indexed by the asset's original vertex ids; evaluate() converts it
  // to the compact topology order. Cap vertices are appended afterwards.
  if (teeth.restBase) TT.evaluate(teeth.restBase, tooth); else TT.evaluate(teeth.rest, tooth, true);
  for (const cap of collision.caps) {
    const center = [0, 0, 0]; for (const id of cap.loop) for (let c = 0; c < 3; c++) center[c] += tooth[id * 3 + c] / cap.loop.length;
    for (let c = 0; c < 3; c++) tooth[cap.vertex * 3 + c] = center[c];
  }
  for (let i = 0; i < tooth.length; i++) tooth[i] *= 10; // both proxies are in decimetres
  // A closed component has a translation-independent signed volume. Reverse the
  // whole component if the asset winding is inward, making every normal outward.
  const volumes = new Map();
  for (let t = 0; t < tris.length; t += 3) {
    const root = collision.triComponents[t / 3], a = tris[t] * 3, b = tris[t + 1] * 3, c = tris[t + 2] * 3;
    const ax = tooth[a], ay = tooth[a + 1], az = tooth[a + 2], bx = tooth[b], by = tooth[b + 1], bz = tooth[b + 2], cx = tooth[c], cy = tooth[c + 1], cz = tooth[c + 2];
    const volume = (ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx)) / 6;
    volumes.set(root, (volumes.get(root) || 0) + volume);
  }
  for (let t = 0; t < tris.length; t += 3) if ((volumes.get(collision.triComponents[t / 3]) || 0) < 0) { const tmp = tris[t + 1]; tris[t + 1] = tris[t + 2]; tris[t + 2] = tmp; }
  const proxies = new Array(tongue.topo.nP), p = [0, 0, 0], q = [0, 0, 0], bestQ = [0, 0, 0], aa = [0, 0, 0], bb = [0, 0, 0], cc = [0, 0, 0];
  for (let i = 0; i < tongue.topo.nP; i++) {
    const o = i * 3; p[0] = tongue.rest[o] * 10; p[1] = tongue.rest[o + 1] * 10; p[2] = tongue.rest[o + 2] * 10;
    let best = Infinity, bestTri = -1;
    for (let t = 0; t < tris.length; t += 3) {
      const a = tris[t] * 3, b = tris[t + 1] * 3, c = tris[t + 2] * 3;
      aa[0] = tooth[a]; aa[1] = tooth[a + 1]; aa[2] = tooth[a + 2]; bb[0] = tooth[b]; bb[1] = tooth[b + 1]; bb[2] = tooth[b + 2]; cc[0] = tooth[c]; cc[1] = tooth[c + 1]; cc[2] = tooth[c + 2];
      closestTriangle(p, aa, bb, cc, q);
      const dx = p[0] - q[0], dy = p[1] - q[1], dz = p[2] - q[2], d = dx * dx + dy * dy + dz * dz;
      if (d < best) { best = d; bestTri = t; bestQ[0] = q[0]; bestQ[1] = q[1]; bestQ[2] = q[2]; }
    }
    if (bestTri < 0) { proxies[i] = null; continue; }
    const a = tris[bestTri] * 3, b = tris[bestTri + 1] * 3, c = tris[bestTri + 2] * 3;
    const abx = tooth[b] - tooth[a], aby = tooth[b + 1] - tooth[a + 1], abz = tooth[b + 2] - tooth[a + 2];
    const acx = tooth[c] - tooth[a], acy = tooth[c + 1] - tooth[a + 1], acz = tooth[c + 2] - tooth[a + 2];
    let nx = aby * acz - abz * acy, ny = abz * acx - abx * acz, nz = abx * acy - aby * acx;
    const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
    const vx = p[0] - bestQ[0], vy = p[1] - bestQ[1], vz = p[2] - bestQ[2];
    const rest = nx * vx + ny * vy + nz * vz; // signed: negative means authored contact/penetration
    proxies[i] = { point: bestQ.slice(), normal: [nx, ny, nz], rest, restPoint: p.slice(), component: collision.triComponents[bestTri / 3] };
  }
  ORAL_PROXY_CACHE.set(key, { teeth, proxies }); return proxies;
}

/** Owns speech timing, coarticulation, secondary motion and the corrective facial layer. */
export class FacialAnimation {
  constructor(model = null, rig = null, options = {}) {
    this.model = model; this.rig = rig; this.skin = options.skin || null;
    this._oralProxies = buildOralProxies(model);
    this.params = { ...FACIAL_DEFAULTS, ...(options.params || {}) };
    this.seed = options.seed ?? model?.state?.seed ?? 1;
    this.emotions = new EmotionSystem({ seed: this.seed, params: this.params });
    // The existing jaw spring owns hinge motion. TMJ glide has its own bounded
    // follow-through and is disabled cleanly when tmjGlide is zero.
    this.tmj = new TMJController({ spring: false, smoothGlide: true, params: { inertia: this.params.jawInertia, tension: this.params.masticationTension, glide: this.params.tmjGlide } });
    this.director = new SpeechDirector({ seed: this.seed, lookahead: options.lookahead ?? .08 });
    this._prosodyProvider = null; this._prosodyCache = { time: -1, value: null };
    this.emotionState = this.emotions.state;
    this.time = 0; this.duration = 0; this.timeline = []; this.playing = false; this.loop = false;
    this.manual = false; this.autoDemo = false; this.audio = null;
    this.state = blank(); this.target = targetBlank(); this.filtered = targetBlank();
    this._rest = targetBlank(); this._rest.press = .018; this._rest.masseter = .08; this._rest.temporalis = .06;
    this.jawSpring = { x: 0, v: 0 }; this._lastRound = 0; this._nextBlink = 2 + hash(this.seed, 4) * 3;
    this._blinkStart = -10; this._tongueWork = null; this._tonguePoint = [0, 0, 0];
    this.uniforms = model?.mats?.facialU || null;
    this.collision = { vertices: 0, corrections: 0 };
    this.setParameters(this.params);
  }

  setSeed(seed) { this.seed = seed ?? 1; if (this.emotions) this.emotions.seed = this.seed; if (this.director) this.director.seed = this.seed; this._nextBlink = this.time + 2 + hash(this.seed, 4) * 3; }
  setParameters(patch = {}) {
    for (const k of Object.keys(FACIAL_DEFAULTS)) {
      if (patch[k] === undefined) continue;
      if (k === 'microExpressions' || k === 'audioEmotion') this.params[k] = !!patch[k];
      else if (Number.isFinite(+patch[k])) this.params[k] = +patch[k];
    }
    this.params.jawExcursion = clamp(this.params.jawExcursion, .35, 1.5);
    this.params.masticationTension = clamp(this.params.masticationTension, 0, 1.5);
    this.params.lipArticulation = clamp(this.params.lipArticulation, 0, 1.5);
    this.params.cheekElasticity = clamp(this.params.cheekElasticity, 0, 1.5);
    this.params.tongueMobility = clamp(this.params.tongueMobility, 0, 1.5);
    this.params.coarticulation = clamp(this.params.coarticulation, 0, 1);
    this.params.asymmetry = clamp(this.params.asymmetry, 0, .15);
    this.params.emotionAsymmetry = clamp(this.params.emotionAsymmetry ?? .08, 0, .65);
    this.params.jawInertia = clamp(this.params.jawInertia, 0, 1);
    this.params.collisionClearance = clamp(this.params.collisionClearance, .0002, .004);
    this.params.emotionSkinFlushing = clamp(this.params.emotionSkinFlushing, 0, 1);
    this.params.prosodyLayer = clamp(this.params.prosodyLayer, 0, 1.5);
    this.params.tmjGlide = clamp(this.params.tmjGlide, 0, 2);
    this.tmj?.setParameters({ inertia: this.params.jawInertia, tension: this.params.masticationTension, glide: this.params.tmjGlide });
    this.emotions?.setParameters(this.params);
    return this.params;
  }

  // Emotion API is kept beside the speech API so existing callers can continue
  // to use speak()/stopSpeaking() without changing their talking pipeline.
  setEmotion(name, intensity = 1, options = {}) { this.emotions.setEmotion(name, intensity, options); return this.emotionState; }
  setEmotions(primary, secondary, blend, intensity, options) { this.emotions.setEmotions(primary, secondary, blend, intensity, options); return this.emotionState; }
  setVAD(valence, arousal, dominance, options) { this.emotions.setVAD(valence, arousal, dominance, options); return this.emotionState; }
  setEmotionOverrides(patch) { return this.emotions.setEmotionOverrides(patch); }
  triggerEmotion(name, intensity = 1, options = {}) { return this.emotions.triggerEmotion(name, intensity, options); }
  queueEmotionCue(cue) { return this.emotions.queueEmotionCue(cue); }
  setMicroExpressions(enabled) { return this.emotions.setMicroExpressions(enabled); }
  setAudioMetrics(energy, pitch) { return this.emotions.setAudioMetrics(energy, pitch); }
  enableAudioEmotion(enabled) { return this.emotions.enableAudioEmotion(enabled); }
  setSentimentCue(cue) { return this.emotions.setSentimentCue(cue); }
  getEmotionSnapshot() { return this.emotions.snapshot(); }

  setText(text, options = {}) {
    const rate = options.rate ?? 1, parsed = typeof text === 'string' ? parseEmotionMarkup(text) : { text, cues: [] };
    const input = parsed.text;
    // Explicit visemes are already timestamped. Only generated text is allowed
    // to be fitted to an audio duration; never rescale an audio-time timeline.
    const explicitTimeline = typeof input !== 'string' || !!options.timeline || options.timed === true;
    // `rate` is playback speed. Only the explicit timelineRate option changes
    // generated phoneme durations; otherwise the same rate is not applied twice.
    const generationRate = options.timelineRate ?? 1;
    this.timeline = typeof input === 'string' ? textToVisemes(input, { ...options, rate: generationRate }) : normalizeTimeline(input, { ...options, rate: generationRate });
    this.duration = this.timeline.length ? this.timeline[this.timeline.length - 1].end : 0;
    const previewDuration = this.duration;
    this.time = 0; this.playing = this.duration > 0; this.loop = !!options.loop;
    this.manual = options.manual ?? true; this.autoDemo = !!options.autoDemo;
    if (options.audio) this.attachAudio(options.audio);
    let cueScale = 1;
    if (this.audio && this.audio.duration > 0 && this.duration > 0) {
      // Generated previews fit the audio once. Explicit audio timestamps remain
      // untouched, while the audio duration still defines the playback window.
      if (!explicitTimeline) {
        cueScale = this.audio.duration / this.duration;
        for (const s of this.timeline) { s.start *= cueScale; s.end *= cueScale; s.duration *= cueScale; }
      }
      this.duration = this.audio.duration;
    }
    if (this.audio && Number.isFinite(this.audio.currentTime)) this.time = clamp(this.audio.currentTime, 0, this.duration);
    this.emotions.clearEmotionCues();
    const visibleLength = typeof input === 'string' ? input.length : 0;
    const queue = (cue, relative = false) => {
      const at = Number.isFinite(cue.at) ? cue.at : Number.isFinite(cue.charIndex) && visibleLength
        ? cue.charIndex / visibleLength * previewDuration
        : clamp((cue.index || 0) / Math.max(1, cue.sourceLength || 1)) * previewDuration;
      this.emotions.queueEmotionCue({ ...cue, at: relative ? at * cueScale : at });
    };
    for (const cue of parsed.cues) queue(cue, !Number.isFinite(cue.at));
    if (Array.isArray(input)) for (const raw of input) if (raw && (raw.emotion || raw.emote)) queue({ emotion: raw.emotion || raw.emote, intensity: raw.intensity ?? 1, at: raw.start ?? raw.time ?? 0, duration: raw.duration }, true);
    // The director shares the already scaled facial timeline. `timelineRate`
    // generated the timeline above; `rate` is now solely the playback multiplier.
    const playbackRate = rate;
    this.director.setAnalysis({ timeline: this.timeline, audio: this.audio, duration: this.duration, mode: this.audio ? 'live' : 'text', loop: this.loop, rate: playbackRate, timelineRate: 1, beats: options.beats, gestures: options.gestures });
    this._syncDirectorClock();
    this._prosodyProvider = t => this.director.sample(t);
    this._prosodyCache = { time: -1, value: null };
    return this;
  }
  speak(text, options = {}) { return this.setText(text, { ...options, manual: true }); }
  setVisemes(visemes, options = {}) { return this.setText(visemes, { ...options, manual: true }); }
  /** Attach live audio or a preanalyzed timeline without introducing a second
   * clock. The director samples at FacialAnimation's current audio/text time. */
  _syncDirectorClock() {
    if (!this.director) return;
    this.director.time = this.time; this.director.duration = this.duration; this.director.playing = this.playing; this.director.loop = this.loop; this.director.audio = this.audio;
  }
  setSpeechAnalysis(input = {}, options = {}) {
    if (typeof input === 'string' || Array.isArray(input)) return this.setText(input, { ...options, manual: true });
    this.director.setAnalysis(input);
    this.timeline = this.director.timeline; this.duration = this.director.duration; this.audio = this.director.audio;
    this.time = this.director.time; this.playing = this.director.playing; this.loop = this.director.loop; this.manual = true; this.autoDemo = false;
    this._prosodyProvider = t => this.director.sample(t); this._prosodyCache = { time: -1, value: null };
    return this;
  }
  setProsodyProvider(provider) {
    const fn = typeof provider === 'function' ? provider : null;
    this._prosodyProvider = fn ? t => mergeSpeechSample(fn(t) || {}, this.director.prosodyOverride) : null;
    this._prosodyCache = { time: -1, value: null }; return this;
  }
  setProsody(patch = null) {
    this.director.setProsody(patch); this._prosodyOverride = { ...this.director.prosodyOverride };
    this._prosodyCache = { time: -1, value: null }; return this;
  }
  setBeatPulses(beats = []) { this.director.setBeats(beats); this._prosodyCache = { time: -1, value: null }; return this.director.beats; }
  setLookahead(seconds) { this.director.setLookahead(seconds); this._prosodyCache = { time: -1, value: null }; return this.director.lookahead; }
  consumeSpeechCues() { this._syncDirectorClock(); return this.director.consumeCues(this.time); }
  ensureDemo(text = DEFAULT_SPEECH_TEXT, options = {}) {
    if (this.playing) return this;
    return this.setText(text, { ...options, manual: false, autoDemo: true, loop: options.loop ?? true });
  }
  attachAudio(audio) {
    this.audio = audio || null;
    if (this.audio && Number.isFinite(this.audio.currentTime)) this.time = clamp(this.audio.currentTime, 0, this.duration || this.audio.currentTime);
    this.director?.attachAudio(this.audio); this._syncDirectorClock(); return this;
  }
  stop() { this.playing = false; this.autoDemo = false; this.manual = false; this.director?.stop(); return this; }
  reset() {
    this.stop(); this.time = 0; this.timeline = []; this.duration = 0; this.jawSpring.x = this.jawSpring.v = 0;
    this.state = blank(); this.filtered = targetBlank(); this.target = targetBlank(); this._rest = targetBlank();
    this._rest.press = .018; this._rest.masseter = .08; this._rest.temporalis = .06;
    this._lastRound = 0; this._phoneTimeline = null; this._phoneTime = -1; this._phone = null;
    this._nextBlink = 2 + hash(this.seed, 4) * 3; this._blinkStart = -10; this._tongueNeutral = null;
    this.emotions?.reset(); this.tmj?.reset(); this.director?.reset();
    this._prosodyOverride = null; this._prosodyProvider = null; this._prosodyCache = { time: -1, value: null };
    if (this._oralSolve) Object.assign(this._oralSolve, { input: null, output: null, matrices: null, teethInput: null, corrections: 0 });
    return this;
  }

  _rawSample(time, out) {
    copyInto(out, this._rest);
    if (!this.timeline.length || time < 0 || time >= this.duration) { out.activity = 0; return out; }
    let i = 0;
    while (i < this.timeline.length - 1 && this.timeline[i + 1].start <= time) i++;
    const current = this.timeline[i], d = getViseme(current.phoneme), local = clamp((time - current.start) / Math.max(.001, current.duration));
    rawTarget(d, current.energy, current.stress, out);
    // Velocity-continuous attack/release. Plosives get a short closure and a distinct release;
    // rapid syllables automatically use shorter envelopes instead of long held morphs.
    const rapid = clamp(1 - current.duration / .16), attack = lerp(.34, .16, rapid), release = lerp(.38, .20, rapid);
    const envelope = ss(0, attack, local) * (1 - ss(1 - release, 1, local));
    for (const k of TARGET_FIELDS) if (!['energy', 'stress', 'activity', 'voiced', 'plosive', 'fricative', 'nasal', 'vowel'].includes(k)) out[k] *= envelope;
    if (d.plosive) {
      out.closure = ss(0, .24, local) * (1 - ss(.58, .90, local));
      out.release = ss(.52, .82, local) * (1 - ss(.90, 1, local));
      out.cheekPuff = Math.max(out.cheekPuff, out.closure * .65 + out.release * .25);
    }
    // Anticipate a following rounded vowel into the preceding consonant. The lookahead
    // is bounded so fast speech remains intelligible rather than becoming a morph reel.
    const next = this.timeline[i + 1];
    if (next) {
      const nd = getViseme(next.phoneme), distance = Math.max(0, next.start - time), look = .055 + .10 * this.params.coarticulation;
      const anticipate = clamp(1 - distance / look) * this.params.coarticulation;
      if (anticipate > 0) for (const k of ['round', 'protrude', 'cheekCompression', 'tongueDorsum']) out[k] = lerp(out[k], nd[k] || 0, anticipate * .48);
    }
    // A small carry-over from the previous articulation makes transitions continuous at
    // syllable boundaries, while the exponential filter below removes any remaining kink.
    if (i > 0 && local < .38) {
      const previous = getViseme(this.timeline[i - 1].phoneme), carry = (1 - ss(0, .38, local)) * .22 * this.params.coarticulation;
      for (const k of ['round', 'protrude', 'spread', 'tongueTip', 'tongueBlade', 'tongueDorsum']) out[k] = lerp(out[k], previous[k] || 0, carry);
    }
    return out;
  }

  _targetAt(time, out) { return this._rawSample(time, out); }

  _filter(target, dt) {
    const smoothing = this.params.coarticulation, rate = lerp(34, 12, smoothing);
    for (const k of Object.keys(this.filtered)) {
      let r = rate;
      // Lips lead; cheeks and the throat follow with short anatomical lags.
      if (/round|protrude|press|upperRaise|lower|labiodental|corner/.test(k)) r *= 1.15;
      if (/cheek|nasolabial/.test(k)) r *= .72;
      if (/tongue/.test(k)) r *= .88;
      if (/digastric|masseter|temporalis/.test(k)) r *= .62;
      if (target.closure > .08 && /round|protrude|press|tongue|corner/.test(k)) r = Math.max(r, 46);
      if (k === 'activity') r = 18;
      this.filtered[k] = damp(this.filtered[k] || 0, target[k] || 0, r, dt);
    }
  }

  _currentPhone() {
    // _springJaw, _derive and _applyEmotion run in the same fixed step. Cache
    // only the phone lookup; activity is still evaluated after filtering.
    if (this._phoneTimeline !== this.timeline || this._phoneTime !== this.time) {
      this._phoneTimeline = this.timeline; this._phoneTime = this.time;
      this._phone = this.timeline.find(v => this.time >= v.start && this.time <= v.end);
    }
    return this._phone;
  }
  _speechInfo() {
    return speechProtection(this._currentPhone()?.phoneme, this.filtered.activity);
  }

  _springJaw(dt) {
    const p = this.params, steps = Math.max(1, Math.ceil(dt / .008)), h = dt / steps;
    const lipVelocity = (this.filtered.round - this._lastRound) / Math.max(dt, .001); this._lastRound = this.filtered.round;
    const protection = this._speechInfo(), lead = clamp(-lipVelocity * .006, -.055, .055) * (1 - protection.guard * .5);
    const omega = lerp(18, 9, p.jawInertia), zeta = lerp(.94, .58, p.jawInertia);
    for (let n = 0; n < steps; n++) {
      const emotion = this.emotions?.state, speechJaw = lerp(1, emotion?.speechJaw || 1, protection.activity * (1 - protection.guard));
      const target = clamp(this.filtered.jaw * p.jawExcursion * speechJaw + lead, 0, 1.15);
      const a = (target - this.jawSpring.x) * omega * omega - 2 * zeta * omega * this.jawSpring.v;
      this.jawSpring.v += a * h; this.jawSpring.x += this.jawSpring.v * h;
      if (this.jawSpring.x < 0) { this.jawSpring.x = 0; this.jawSpring.v = Math.max(0, this.jawSpring.v) * .18; }
      if (this.jawSpring.x > 1.15) { this.jawSpring.x = 1.15; this.jawSpring.v = Math.min(0, this.jawSpring.v) * .18; }
    }
  }

  _derive(dt) {
    const s = this.state, f = this.filtered, p = this.params, t = this.time;
    s.jaw = clamp(this.jawSpring.x, 0, 1.15); s.jawVelocity = this.jawSpring.v;
    s.wide = ss(.35, 1.05, s.jaw);
    s.protrusion = clamp(f.round * .22 + s.wide * .72 + f.tongueProtrude * .18, 0, 1);
    s.lateral = clamp(f.tongueLateral * .25 + Math.sin(t * 2.3 + this.seed) * s.wide * p.asymmetry, -.3, .3);
    const emotion = this.emotions?.state, protection = this._speechInfo();
    const prosodyGuard = 1 - protection.guard;
    s.headShake = damp(s.headShake, f.headShake || 0, 10, dt);
    s.headTilt = damp(s.headTilt, f.headTilt || 0, 10, dt);
    s.browRaise = damp(s.browRaise, f.browRaise || 0, 12, dt);
    s.lipPress = damp(s.lipPress, (f.lipPress || 0) * prosodyGuard, 14, dt);
    s.mouthTension = damp(s.mouthTension, (f.mouthTension || 0) * prosodyGuard, 10, dt);
    const speechLip = lerp(1, emotion?.speechLip || 1, protection.activity * (1 - protection.guard));
    const lip = p.lipArticulation * speechLip, elasticity = p.cheekElasticity, mobility = p.tongueMobility, tension = p.masticationTension;
    s.round = f.round * lip; s.protrude = f.protrude * lip; s.spread = f.spread * lip; s.press = clamp(f.press * lip + s.lipPress, 0, 1.5);
    s.upperRaise = f.upperRaise * lip; s.lowerDrop = f.lowerDrop * lip; s.lowerRoll = f.lowerRoll * lip; s.labiodental = f.labiodental * lip;
    const asymL = 1 + (hash(this.seed, 1) - .5) * 2 * p.asymmetry, asymR = 1 + (hash(this.seed, 2) - .5) * 2 * p.asymmetry;
    s.asymL = asymL; s.asymR = asymR;
    s.cornerL = (f.corner + f.cornerUp * .25) * asymL * lip; s.cornerR = (f.corner + f.cornerUp * .25) * asymR * lip;
    s.cornerUpL = f.cornerUp * asymL * lip; s.cornerUpR = f.cornerUp * asymR * lip;
    s.cheekCompression = clamp((f.cheekCompression + f.round * .12) * elasticity, 0, 1.3);
    s.cheekPuff = clamp((f.cheekPuff + f.closure * .18) * elasticity, 0, 1.3);
    s.cheekStretch = clamp((f.cheekStretch + s.wide * .25) * elasticity, 0, 1.3);
    s.nasolabial = clamp((f.cheekStretch * .65 + s.wide * .35) * elasticity, 0, 1.3);
    s.masseter = clamp((f.press * .65 + f.masseter * .4 + (1 - s.jaw) * .10) * tension, 0, 1.4);
    s.temporalis = clamp((f.press * .42 + f.temporalis * .35 + (1 - s.jaw) * .08) * tension, 0, 1.4);
    s.pterygoid = clamp((s.wide * .65 + f.pterygoid * .35 + Math.abs(f.tongueLateral) * .2) * tension, 0, 1.4);
    s.digastric = clamp((s.wide * .65 + f.digastric * .55 + Math.max(0, -f.tongueDorsum) * .20) * tension, 0, 1.4);
    s.suprahyoid = s.digastric * .72; s.throat = s.digastric * .45;
    s.tongueTip = f.tongueTip * mobility; s.tongueBlade = f.tongueBlade * mobility; s.tongueDorsum = f.tongueDorsum * mobility; s.tongueRoot = f.tongueRoot * mobility;
    s.tongueProtrude = f.tongueProtrude * mobility; s.tongueRetract = f.tongueRetract * mobility; s.tongueGroove = f.tongueGroove * mobility; s.tongueBunch = f.tongueBunch * mobility; s.tongueLateral = f.tongueLateral * mobility;
    s.energy = clamp(f.energy * f.activity * (emotion?.speechEnergy || 1)); s.stress = clamp(f.stress * f.activity * (emotion?.speechTension || 1)); s.activity = clamp(f.activity);
    s.closure = f.closure; s.release = f.release;
    // Prosody is intentionally small: a stressed syllable gets a brow accent and a
    // micro-nod, not a large head animation that fights the locomotion pose.
    const accent = Math.max(0, Math.sin(t * 7.1 + this.seed)) * s.stress;
    s.browAccent = accent * .13 + s.energy * .018;
    const nodTarget = (f.headNod || 0) + Math.sin(t * 5.3 + this.seed * .7) * .0035 * s.energy + accent * .006;
    s.headNod = damp(s.headNod, nodTarget, 12, dt);
    if (t > this._nextBlink) { this._blinkStart = t; this._nextBlink = t + 2.8 + hash(this.seed, Math.floor(t * 10)) * 3.8; }
    const b = (t - this._blinkStart) / .20;
    s.blink = b >= 0 && b < 1 ? (b < .35 ? ss(0, .35, b) : 1 - ss(.35, 1, b)) : 0;
    this._applyEmotion(dt);
  }

  /** Layer emotional lower-face muscles over the filtered viseme state. The
   * current viseme supplies the protection weights; upper-face channels are
   * mapped separately in poseUnits and are never attenuated by speech. */
  _applyEmotion(dt) {
    const e = this.emotions?.state; if (!e) return;
    const s = this.state, protection = this._speechInfo(), activity = protection.activity;
    // A critical phone gets no emotional lower-face offset. During transitions
    // the guard fades continuously, so there is no visible pop at a phoneme edge.
    const lower = 1 - protection.guard, ordinary = activity * .04;
    this._emotionGuard = protection.guard;
    const layer = (current, value, protect = 0, min = -1.5, max = 1.5) =>
      layerValue(current, value * lower, Math.max(ordinary, protection.guard, protect), min, max);
    s.cornerUpL = layer(s.cornerUpL, e.cornerUpL * .48 - e.cornerDownL * .42, 0, -1.2, 1.2);
    s.cornerUpR = layer(s.cornerUpR, e.cornerUpR * .48 - e.cornerDownR * .42, 0, -1.2, 1.2);
    s.cornerL = layer(s.cornerL, e.cornerSideL * .28, 0, -1.2, 1.2);
    s.cornerR = layer(s.cornerR, e.cornerSideR * .28, 0, -1.2, 1.2);
    s.upperRaise = layer(s.upperRaise, e.upperLipRaise * .52, 0, 0, 1.3);
    // Stretch has its own authored pose unit; it is not conflated with spreading.
    s.spread = layer(s.spread, (e.lipSpread + e.upperLipBackward + e.lowerLipBackward) * .22, 0, 0, 1.3);
    s.lowerDrop = layer(s.lowerDrop, e.lowerLipDrop * .48, 0, 0, 1.3);
    s.lowerRoll = layer(s.lowerRoll, e.lowerLipRoll * .28 + e.lowerLipForward * .12, 0, 0, 1.3);
    s.labiodental = layer(s.labiodental, e.lowerLipTuck * .45 + e.lipBite * .25, 0, 0, 1.3);
    s.press = layer(s.press, e.lipPress * .35, 0, 0, 1.3);
    s.round = layer(s.round, e.lipRound * .32, 0, 0, 1.3);
    s.protrude = layer(s.protrude, (e.lipProtrude + e.upperLipForward) * .42, 0, 0, 1.3);
    const elasticity = this.params.cheekElasticity;
    s.cheekCompression = layer(s.cheekCompression, e.cheekCompression * .45 * elasticity, 0, 0, 1.3);
    s.cheekPuff = layer(s.cheekPuff, e.cheekPuff * .50 * elasticity, 0, 0, 1.3);
    s.cheekStretch = layer(s.cheekStretch, e.cheekStretch * .35 * elasticity, 0, 0, 1.3);
    s.nasolabial = layer(s.nasolabial, e.nasolabial * .40 * elasticity, 0, 0, 1.3);
    s.masseter = layer(s.masseter, (e.masseter + e.jawClench * .25) * .55, 0, 0, 1.4);
    s.temporalis = layer(s.temporalis, e.temporalis * .45, 0, 0, 1.4);
    s.digastric = layer(s.digastric, e.jawOpen * .25 + e.platysma * .15, 0, 0, 1.4);
    s.suprahyoid = s.digastric * .72; s.throat = clamp(s.throat + e.throatTension * .50 * lower, 0, 1.4);
    s.tongueBunch = layer(s.tongueBunch, e.tongueTension * .25, 0, -1.5, 1.5);
    // The spring owns speech jaw motion; emotional opening/clenching is only an
    // additive offset and is zero throughout a protected phone.
    s.jaw = clamp(s.jaw + (e.jawOpen * .30 - e.jawClench * .08 - e.jawRetract * .04) * lower, 0, 1.15);
    s.wide = ss(.35, 1.05, s.jaw);
    s.emotionSmile = clamp(((e.cornerUpL + e.cornerUpR) * .35 + (e.cheekUpL + e.cheekUpR) * .18) * lower, 0, 1);
    // The legacy concern uniform also pulls the mouth corners. Keep its brow
    // signal in the pose units, but guard this particular lower-face shader term.
    s.emotionConcern = clamp(((e.browInnerUpL + e.browInnerUpR) * .18 + (e.cornerDownL + e.cornerDownR) * .18) * lower, 0, 1);
    s.emotionCheekRaise = (e.cheekUpL + e.cheekUpR) * .5 * lower;
    s.chinCompression = clamp(e.chinCompression * lower, 0, 1); s.cornerRetract = clamp((e.cornerRetract + e.lipBite * .5) * lower, 0, 1);
  }

  update(dt, active = this.playing) {
    dt = clamp(Number.isFinite(dt) ? dt : 0, 0, .1);
    if (this.audio) this.time = Number.isFinite(this.audio.currentTime) ? this.audio.currentTime : this.time;
    const speaking = !!(active && this.playing && this.timeline.length && this.duration > 0);
    this.emotions.update(dt, { speechTime: this.time, speaking });
    // Emotion can change articulation rate between words, but an audio clock is
    // never scaled: audible speech and its timeline remain synchronized. The
    // director's rate is applied here once, never again by a second clock.
    if (!this.audio) this.time += dt * clamp(this.emotions.state.speechRate || 1, .65, 1.5) * clamp(this.director?.rate || 1, .25, 3);
    if (speaking && this.timeline.length && this.duration > 0) {
      if (this.time >= this.duration) {
        if (this.loop) this.time %= this.duration;
        else { this.time = this.duration; this.playing = false; active = false; }
      }
    }
    const target = active && this.playing ? this._targetAt(this.time, this.target) : copyInto(this.target, this._rest);
    // Co-speech prosody shares the facial clock and is sampled once per update.
    // It adds only small bounded accents; the existing viseme and jaw paths remain primary.
    this._syncDirectorClock();
    const hasProsodyOverride = this._prosodyOverride && Object.keys(this._prosodyOverride).length > 0;
    if (this._prosodyProvider || this.director?.timeline.length || this.director?.beats.length || this.director?.gestures.length || hasProsodyOverride) {
      if (this._prosodyCache.time !== this.time || this._prosodyCache.value === null) {
        const raw = this._prosodyProvider?.(this.time) || this.director?.sample(this.time) || null;
        const p = raw?.prosody || raw || {}, h = raw?.head || {};
        const value = raw ? {
          headNod: clamp((h.nod || 0) + (p.anticipation || 0) * (p.stress || 0) * .004 + (raw.beatPulse || 0) * .002, -.08, .08),
          headShake: clamp(h.shake || raw.shake || 0, -.08, .08),
          headTilt: clamp(h.tilt || raw.tilt || 0, -.06, .06),
          browRaise: clamp((p.anticipation || 0) * (p.stress || 0) * .12 + (raw.beatPulse || 0) * .035, 0, .3),
          lipPress: clamp(p.stress || 0, 0, 1) * .025,
          mouthTension: clamp(p.energy || 0, 0, 1) * .035,
        } : null;
        this._prosodyCache = { time: this.time, value };
      }
      if (this._prosodyCache.value) for (const [k, v] of Object.entries(this._prosodyCache.value)) if (Number.isFinite(v)) target[k] = (target[k] || 0) + v * (this.params.prosodyLayer ?? 1);
    }
    // Emit each semantic gesture once, while its active interval remains in
    // the director's head-motion sample.
    if (active && this.playing) this.director?.consumeCues(this.time);
    this._filter(target, dt); this._springJaw(dt); this._derive(dt);
    if (this.tmj) {
      this.tmj.update(dt, { hinge: this.state.jaw, protrusion: this.state.protrusion, lateral: this.state.lateral, mastication: this.state.masseter, suprahyoid: this.state.digastric });
      // The primary jaw spring is not fed back into itself. TMJ values are
      // diagnostics and an optional glide layer, not replacements for visemes.
      sSyncTmj(this.state, this.tmj.state);
    }
    return this.state;
  }

  /** Map the anatomical state onto the repository's existing facial pose units. */
  poseUnits(base = {}) {
    const s = this.state, u = { ...base }, add = (name, value) => { if (Math.abs(value) > .0001) u[name] = (u[name] || 0) + value; };
    add('JawDrop', s.jaw * .82); add('JawDropStretched', s.wide * .16);
    add('LipsKiss', s.round * .32 + s.press * .22);
    add('UpperLipForward', s.protrude * .42); add('UpperLipBackward', s.spread * .22); add('UpperLipUp', s.upperRaise * .52);
    add('lowerLipDown', s.lowerDrop * .48); add('lowerLipForward', s.lowerRoll * .28 + s.labiodental * .12);
    add('lowerLipUp', s.labiodental * .45 + s.press * .18); add('lowerLipBackward', s.spread * .18);
    add('MouthLeftPullUp', s.cornerUpL * .48); add('MouthRightPullUp', s.cornerUpR * .48);
    add('MouthLeftPullSide', s.cornerL * .28); add('MouthRightPullSide', s.cornerR * .28);
    add('MouthLeftPullDown', Math.max(0, -s.cornerUpL) * .25 + s.stress * .08);
    add('MouthRightPullDown', Math.max(0, -s.cornerUpR) * .25 + s.stress * .08);
    add('CheeksPump', s.cheekPuff * .55); add('CheeksSuck', s.cheekCompression * .45); add('NasolabialDeepener', s.nasolabial * .40);
    add('ChinDown', s.digastric * .12); add('ChinForward', s.protrusion * .12);
    add('TongueOut', s.tongueProtrude * .32); add('TongueUshape', s.tongueGroove * .42);
    add('TongueUp', Math.max(0, s.tongueDorsum) * .28 + Math.max(0, s.tongueTip) * .12);
    add('TongueDown', Math.max(0, -s.tongueDorsum) * .30 + Math.max(0, -s.tongueTip) * .20);
    add('TonguePointUp', Math.max(0, s.tongueTip) * .55); add('TonguePointDown', Math.max(0, -s.tongueTip) * .45);
    if (s.tongueLateral > .001) add('TongueLeft', s.tongueLateral * .35); else if (s.tongueLateral < -.001) add('TongueRight', -s.tongueLateral * .35);
    add('LeftInnerBrowUp', (s.browAccent + s.browRaise * .08) * s.asymL); add('RightInnerBrowUp', (s.browAccent + s.browRaise * .08) * s.asymR);
    add('LeftOuterBrowUp', (s.browAccent * .45 + s.browRaise * .04) * s.asymL); add('RightOuterBrowUp', (s.browAccent * .45 + s.browRaise * .04) * s.asymR);
    add('LeftUpperLidClosed', s.blink * .12 * s.asymL); add('RightUpperLidClosed', s.blink * .12 * s.asymR);
    const e = this.emotions?.state;
    if (e) {
      // Every pose name below is present in assets/core.js meta.pose. Unsupported
      // anatomical detail is handled by the bounded shader, never emitted as a
      // silently ignored unit.
      const lower = 1 - (this._emotionGuard || 0);
      add('LeftInnerBrowUp', e.browInnerUpL * s.asymL); add('RightInnerBrowUp', e.browInnerUpR * s.asymR);
      add('LeftOuterBrowUp', e.browOuterUpL * s.asymL); add('RightOuterBrowUp', e.browOuterUpR * s.asymR);
      add('LeftBrowDown', e.browDownL + e.browKnit * .20); add('RightBrowDown', e.browDownR + e.browKnit * .20);
      add('LeftUpperLidClosed', (e.upperLidClose + e.eyeSquint * .20 + e.blink * .75) * s.asymL);
      add('RightUpperLidClosed', (e.upperLidClose + e.eyeSquint * .20 + e.blink * .75) * s.asymR);
      add('LeftUpperLidOpen', e.upperLidOpen * s.asymL); add('RightUpperLidOpen', e.upperLidOpen * s.asymR);
      add('LeftLowerLidUp', (e.lowerLidUp + e.eyeSquint * .35) * s.asymL);
      add('RightLowerLidUp', (e.lowerLidUp + e.eyeSquint * .35) * s.asymR);
      add('LeftCheekUp', e.cheekUpL * .65 * lower); add('RightCheekUp', e.cheekUpR * .65 * lower);
      add('NoseWrinkler', e.noseWrinkle);
      add('UpperLipStretched', e.upperLipStretch * .35 * lower);
      add('MouthLeftPlatysma', e.platysma * .35 * lower); add('MouthRightPlatysma', e.platysma * .35 * lower);
      add('ChinForward', -e.jawRetract * .10 * lower);
      const yaw = e.gazeYaw + (e.saccadeX || 0), pitch = e.gazePitch + (e.saccadeY || 0);
      if (yaw >= 0) { add('LeftEyeturnRight', yaw * .55); add('RightEyeturnRight', yaw * .55); }
      else { add('LeftEyeturnLeft', -yaw * .55); add('RightEyeturnLeft', -yaw * .55); }
      if (pitch >= 0) { add('LeftEyeDown', pitch * .55); add('RightEyeDown', pitch * .55); }
      else { add('LeftEyeUp', -pitch * .55); add('RightEyeUp', -pitch * .55); }
    }
    return u;
  }

  _applyTransforms(rig) {
    if (!rig) return; const s = this.state;
    if (rig.setPosture) rig.setPosture();
    if (rig.addFaceRotation) {
      rig.addFaceRotation('tongue00', rotX(s.tongueRoot * .025));
      rig.addFaceRotation('tongue01', rotX(-s.tongueDorsum * .035));
      rig.addFaceRotation('tongue02', rotX(-s.tongueBlade * .025));
      rig.addFaceRotation('tongue03', rotX(-s.tongueTip * .045));
      rig.addFaceRotation('tongue04', rotX(-s.tongueTip * .035));
      rig.addFaceRotation('tongue06.L', rotY(s.tongueGroove * .035));
      rig.addFaceRotation('tongue06.R', rotY(-s.tongueGroove * .035));
    }
    if (this.tmj) this.tmj.apply(rig, this.tmj.state);
    else if (rig.applyTmj) rig.applyTmj({ protrusion: s.protrusion, lateral: s.lateral });
    else if (rig.setFaceTranslation) rig.setFaceTranslation('jaw', V3(s.lateral * .0006, -s.protrusion * .0002, s.protrusion * .0018));
    const e = this.emotions?.state;
    if (rig.setPosture && (e || s.headShake || s.headTilt)) {
      // These offsets are consumed by Rig's posture FK layer as neck/head joint
      // angles. They are not facial corrective rotations on the skull. Co-speech
      // shake/tilt stays small and never replaces a motion clip's neck pose.
      rig.setPosture({
        headPitch: ((e?.headPitch || 0) * .12 + (e?.nod || 0) * .035),
        headYaw: (e?.headYaw || 0) * .14 + (s.headShake || 0),
        headRoll: (e?.headRoll || 0) * .055 + (e?.headLean || 0) * .025 + (e?.headTremor || 0) + (s.headTilt || 0),
        neckPitch: (e?.neckPitch || 0) * .07 + (e?.neckTension || 0) * .012,
        neckYaw: (e?.neckYaw || 0) * .05,
        neckRoll: (e?.headRoll || 0) * .025,
      });
    }
  }

  /** Update the small tongue cage on the CPU; the face itself remains GPU-deformed.
   * `part.rest` is the neutral anatomical cage in the asset origin, while `part.base`
   * is the morphed cage in the render origin. Articulate in the former and apply the
   * resulting delta to the latter; never mix those two coordinate systems. */
  _updateTongue() {
    const part = this.model?.parts?.get('tongue'); if (!part?.topo || !part.base || !part.rest) return;
    const T = part.topo, n = T.nP, neutral = part.rest;
    if (!this._tongueWork || this._tongueWork.length !== n * 3) this._tongueWork = new Float32Array(n * 3);
    const work = this._tongueWork; T.evaluate(part.base, work);
    if (!this._tongueNeutral || this._tongueNeutral.length !== work.length) this._tongueNeutral = new Float32Array(work.length);
    this._tongueNeutral.set(work);
    const options = this._tongueOptions ??= { ...this.params };
    // `_derive` has already applied tongueMobility to the state. The standalone
    // deform function still supports raw states, but this path must not scale twice.
    Object.assign(options, this.params, { articulateOnly: true, proxy: null, tongueMobility: 1, stateScaled: true, jawMobility: this.params.tongueMobility });
    let corrections = 0; const point = this._tonguePoint;
    for (let i = 0; i < n; i++) {
      const o = i * 3;
      options.articulateOnly = true; options.proxy = null;
      point[0] = neutral[o] * 10; point[1] = neutral[o + 1] * 10; point[2] = neutral[o + 2] * 10;
      deformTonguePoint(point, this.state, options);
      const ax = point[0], ay = point[1], az = point[2];
      // Tooth contact is resolved after skinning in world space. A neutral
      // rest-space proxy is not a valid clearance surface once the jaw and head
      // bones move, and applying it here can pull authored contacts into large,
      // jagged per-vertex corrections. Keep the rest-space envelopes/lip guard
      // here; resolveOralCollision() owns the actual tooth surface.
      options.articulateOnly = false; options.proxy = null;
      constrainTonguePoint(point, this.state, options);
      if (Math.abs(point[0] - ax) + Math.abs(point[1] - ay) + Math.abs(point[2] - az) > .0001) corrections++;
      // Convert the neutral-space delta back to metres and add it to the current shape.
      work[o] += (point[0] - neutral[o] * 10) / 10;
      work[o + 1] += (point[1] - neutral[o + 1] * 10) / 10;
      work[o + 2] += (point[2] - neutral[o + 2] * 10) / 10;
    }
    part.pos.set(work); T.normals(work, part.nor);
    T.gather(part.pos, 3, part.geo.attributes.position.array); T.gather(part.nor, 3, part.geo.attributes.normal.array);
    part.geo.attributes.position.needsUpdate = part.geo.attributes.normal.needsUpdate = true;
    this.collision = { vertices: n, corrections, staticCorrections: corrections, skinnedCorrections: 0 };
  }

  /** Resolve tooth clearance after the controller has skinned the final pose.
   * The closed tooth mesh and tongue are compared in world space. A small numerical
   * Jacobian maps each correction back through the vertex's blended skin weights. */
  resolveOralCollision() {
    const part = this.model?.parts?.get('tongue'), teeth = this.model?.parts?.get('teeth'), skin = this.skin, rig = this.rig;
    if (!part?.pos || !part?.base || !teeth?.pos || !skin || !rig) return;
    const T = part.topo, n = T.nP, nt = teeth.topo.nP;
    // A jaw/TMJ pose can move the teeth even when the tongue cage has no
    // articulation delta. Cache the actual skinning and oral inputs instead of
    // using `part.pos != neutral` as the only invalidation condition.
    const state = this._oralSolve ??= { part: null, teeth: null, skin: null, input: null, output: null, matrices: null, teethInput: null, corrections: 0 };
    if (state.part !== part || state.teeth !== teeth || state.skin !== skin) Object.assign(state, { part, teeth, skin, input: null, output: null, matrices: null, teethInput: null, corrections: 0 });
    const same = (a, b) => { if (!a || !b || a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; };
    const matrices = skin.M || new Float32Array(0), finish = corrections => {
      state.corrections = corrections; if (!this.collision) return corrections;
      const staticCorrections = this.collision.staticCorrections ?? 0;
      this.collision.skinnedCorrections = corrections; this.collision.corrections = staticCorrections + corrections; return corrections;
    };
    const restore = () => {
      if (!state.output || same(part.pos, state.output)) return;
      part.pos.set(state.output); T.normals(part.pos, part.nor);
      if (part.geo) { T.gather(part.pos, 3, part.geo.attributes.position.array); T.gather(part.nor, 3, part.geo.attributes.normal.array); part.geo.attributes.position.needsUpdate = part.geo.attributes.normal.needsUpdate = true; }
    };
    if (state.output && same(part.pos, state.output) && same(matrices, state.matrices) && same(teeth.pos, state.teethInput)) return finish(state.corrections);
    // If a caller changed only the skeleton since the previous solve, start
    // again from the current articulated cage rather than pushing an old result.
    if (state.output && same(part.pos, state.output)) this._updateTongue();
    if (state.input && same(part.pos, state.input) && same(matrices, state.matrices) && same(teeth.pos, state.teethInput)) { restore(); return finish(state.corrections); }
    state.input = new Float32Array(part.pos); state.matrices = new Float32Array(matrices); state.teethInput = new Float32Array(teeth.pos); state.corrections = 0;
    if (!this._tongueNeutral || this._tongueNeutral.length !== n * 3) { this._tongueNeutral = new Float32Array(n * 3); T.evaluate(part.base, this._tongueNeutral); }
    const collision = toothCollisionSurface(teeth.topo); if (!collision.caps.length) { state.output = new Float32Array(part.pos); return finish(0); }
    const D = this._oralDynamic ??= {}, nv = collision.vertexCount;
    if (D.topology !== teeth.topo || !D.tooth || D.tooth.length !== nv * 3 || D.currentWorld?.length !== n * 3 || D.teethWorld?.length !== nt * 3 || D.tris?.length !== collision.tris.length) {
      D.neutralBase = new Float32Array(n * 3); D.neutralWorld = new Float32Array(n * 3); D.currentWorld = new Float32Array(n * 3);
      D.teethWorld = new Float32Array(nt * 3); D.tooth = new Float32Array(nv * 3); D.tris = new Uint32Array(collision.tris.length);
      D.source = new Float32Array(n * 3); D.skinOut = new Float32Array(n * 3); D.inv = new Float32Array(n * 9); D.ready = new Uint8Array(n);
      D.use = [0]; D.skinBase = [0, 0, 0]; D.skinAxis = [0, 0, 0]; D.localPoint = [0, 0, 0]; D.axisPoint = [0, 0, 0]; D.jacobian = new Float32Array(9);
      D.volumes = new Map(); D.topology = teeth.topo;
      // Indirect BVH traversal keeps triangle IDs stable. The geometry index is
      // allowed to change winding, but MeshBVH must never reorder those IDs.
      D.componentOfTriangle = collision.triComponents; D.componentTriangles = new Map();
      for (let tri = 0; tri < collision.triComponents.length; tri++) {
        const root = collision.triComponents[tri]; if (!D.componentTriangles.has(root)) D.componentTriangles.set(root, []);
        D.componentTriangles.get(root).push(tri);
      }
      D.componentBounds = new Map(); D.componentList = []; D.candidates = []; D.rayCounts = new Map(); D.rayUnique = [];
      D.ray = new Ray(V3(), V3(.613, .377, .691).normalize()); D.boundsPoint = V3(); D.componentPoint = V3(); D.componentHit = V3();
      D.nearA = {}; D.nearB = {}; D.componentNear = {}; D.geometry = new BufferGeometry(); D.positionAttribute = new BufferAttribute(D.tooth, 3); D.indexAttribute = new BufferAttribute(D.tris, 1);
      D.geometry.setAttribute('position', D.positionAttribute); D.geometry.setIndex(D.indexAttribute); D.bvhPoint = V3(); D.bvhTarget = { point: V3() }; D.bvh = null;
      // A rebuilt geometry must also rebuild the BVH. In particular, an indirect
      // BVH retains its triangle-ID buffer, so retaining it would leave the new
      // compact/winding arrays disconnected from the query metadata.
      D.tris.set(collision.tris);
    }
    if (D.vertexComponentTopology !== teeth.topo || !D.vertexComponent || D.vertexComponent.length !== nv) {
      D.vertexComponent = new Uint32Array(nv); D.vertexComponentTopology = teeth.topo; const componentOf = TOOTH_SURFACE_META.get(teeth.topo).componentOf;
      for (let i = 0; i < teeth.topo.nP; i++) D.vertexComponent[i] = componentOf[i]; for (const cap of collision.caps) D.vertexComponent[cap.vertex] = cap.component;
    }
    D.ready.fill(0); if (!D.bvh) D.tris.set(collision.tris);
    const boneIds = this._tongueBoneIds ??= new Set((this.model.bones || []).map((b, i) => b.name.startsWith('tongue') ? i : -1).filter(i => i >= 0));
    const savedQ = [], savedT = []; for (const [i, q] of [...rig.faceQ]) if (boneIds.has(i)) { savedQ.push([i, q]); rig.faceQ.delete(i); }
    if (rig.faceT) for (const [i, v] of [...rig.faceT]) if (boneIds.has(i)) { savedT.push([i, v]); rig.faceT.delete(i); }
    try {
      if (savedQ.length || savedT.length) { rig.compute(); skin.update(); }
      T.evaluate(part.base, D.neutralBase); skin.apply(D.neutralBase, part.skI, part.skW, n, D.neutralWorld);
    } finally {
      for (const [i, q] of savedQ) rig.faceQ.set(i, q); if (rig.faceT) for (const [i, v] of savedT) rig.faceT.set(i, v);
      if (savedQ.length || savedT.length) { rig.compute(); skin.update(); }
    }
    // Re-read both meshes in the restored final pose; the arrays are intentionally
    // reused so this remains allocation-free during speech.
    skin.apply(teeth.pos, teeth.skI, teeth.skW, nt, D.teethWorld); D.tooth.set(D.teethWorld);
    for (const cap of collision.caps) { const c = [0, 0, 0]; for (const id of cap.loop) for (let k = 0; k < 3; k++) c[k] += D.tooth[id * 3 + k] / cap.loop.length; for (let k = 0; k < 3; k++) D.tooth[cap.vertex * 3 + k] = c[k]; }
    // Bounds are only a broad phase: a point outside every component's AABB
    // cannot be inside that closed tooth. This avoids raycasts for most cage
    // vertices while retaining exact queries near and inside the oral surfaces.
    D.componentBounds.clear(); D.componentList.length = 0;
    for (const [root, triangles] of D.componentTriangles) {
      let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
      for (const tri of triangles) for (let j = 0; j < 3; j++) {
        const o = D.tris[tri * 3 + j] * 3, x = D.tooth[o], y = D.tooth[o + 1], z = D.tooth[o + 2];
        if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
      }
      const b = { root, minX, minY, minZ, maxX, maxY, maxZ }; D.componentBounds.set(root, b); D.componentList.push(b);
    }
    skin.apply(part.pos, part.skI, part.skW, n, D.currentWorld);
    D.volumes.clear();
    for (let t = 0; t < D.tris.length; t += 3) {
      const root = D.vertexComponent[D.tris[t]], a = D.tris[t] * 3, b = D.tris[t + 1] * 3, c = D.tris[t + 2] * 3;
      const ax = D.tooth[a], ay = D.tooth[a + 1], az = D.tooth[a + 2], bx = D.tooth[b], by = D.tooth[b + 1], bz = D.tooth[b + 2], cx = D.tooth[c], cy = D.tooth[c + 1], cz = D.tooth[c + 2];
      const volume = (ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx)) / 6; D.volumes.set(root, (D.volumes.get(root) || 0) + volume);
    }
    for (let t = 0; t < D.tris.length; t += 3) if ((D.volumes.get(D.vertexComponent[D.tris[t]]) || 0) < 0) { const tmp = D.tris[t + 1]; D.tris[t + 1] = D.tris[t + 2]; D.tris[t + 2] = tmp; }
    D.positionAttribute.needsUpdate = D.indexAttribute.needsUpdate = true; D.geometry.computeBoundingBox(); if (D.bvh) D.bvh.refit(); else D.bvh = new MeshBVH(D.geometry, { indirect: true });
    const tris = D.tris, tooth = D.tooth;
    const writeNearest = (x, y, z, distance, faceIndex, out) => {
      const t = faceIndex * 3, a = tris[t] * 3, b = tris[t + 1] * 3, c = tris[t + 2] * 3;
      const abx = tooth[b] - tooth[a], aby = tooth[b + 1] - tooth[a + 1], abz = tooth[b + 2] - tooth[a + 2], acx = tooth[c] - tooth[a], acy = tooth[c + 1] - tooth[a + 1], acz = tooth[c + 2] - tooth[a + 2];
      let nx = aby * acz - abz * acy, ny = abz * acx - abx * acz, nz = abx * acy - aby * acx; const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
      out.nx = nx; out.ny = ny; out.nz = nz; out.signed = nx * (x - D.bvhTarget.point.x) + ny * (y - D.bvhTarget.point.y) + nz * (z - D.bvhTarget.point.z);
      out.distance = distance; out.faceIndex = faceIndex; out.component = D.componentOfTriangle[faceIndex]; return out;
    };
    // The closest-point vector is the signed-distance gradient. A triangle
    // normal is only a fallback at the surface itself: on disconnected teeth,
    // UV seams and cap edges it can belong to the wrong side of the surface.
    const pushDirection = (x, y, z, out, inside) => {
      const d = out.distance;
      if (!(d > 1e-7)) return;
      const sign = inside ? -1 : 1;
      out.nx = sign * (x - D.bvhTarget.point.x) / d;
      out.ny = sign * (y - D.bvhTarget.point.y) / d;
      out.nz = sign * (z - D.bvhTarget.point.z) / d;
    };
    // Query one closed tooth component without building another BVH. With an
    // indirect BVH, shapecast and raycast return the original triangle ID.
    const closestComponent = (x, y, z, root, out) => {
      D.bvhPoint.set(x, y, z); let best = Infinity, bestTri = -1;
      D.bvh.shapecast({
        boundsTraverseOrder: box => { D.boundsPoint.copy(D.bvhPoint).clamp(box.min, box.max); return D.boundsPoint.distanceToSquared(D.bvhPoint); },
        intersectsBounds: (box, isLeaf, score) => score < best,
        intersectsTriangle: (tri, triIndex) => {
          if (D.componentOfTriangle[triIndex] !== root) return;
          tri.closestPointToPoint(D.bvhPoint, D.componentPoint);
          const dx = D.componentPoint.x - x, dy = D.componentPoint.y - y, dz = D.componentPoint.z - z, d = dx * dx + dy * dy + dz * dz;
          if (d < best) { best = d; bestTri = triIndex; D.componentHit.copy(D.componentPoint); }
        },
      });
      if (bestTri < 0) return false;
      D.bvhTarget.point.copy(D.componentHit); writeNearest(x, y, z, Math.sqrt(best), bestTri, out); return true;
    };
    const nearest = (x, y, z, out) => {
      D.bvhPoint.set(x, y, z); const hit = D.bvh.closestPointToPoint(D.bvhPoint, D.bvhTarget);
      if (!hit) { out.signed = Infinity; out.distance = Infinity; out.inside = false; return out; }
      // closestPointToPoint uses shapecast in this BVH version and therefore
      // already reports the original triangle ID, unlike internal slot queries.
      const faceIndex = hit.faceIndex;
      writeNearest(x, y, z, hit.distance, faceIndex, out);
      D.candidates.length = 0;
      for (const b of D.componentList) if (x >= b.minX && x <= b.maxX && y >= b.minY && y <= b.maxY && z >= b.minZ && z <= b.maxZ) D.candidates.push(b.root);
      const containingRoots = D.containing ??= [], query = closedComponentSignedDistance(D.bvh, D.bvhPoint, D.componentOfTriangle, D.componentBounds, {
        hit, triangleIndex: faceIndex, target: D.bvhTarget, candidates: D.candidates, ray: D.ray, unique: D.rayUnique, counts: D.rayCounts, containing: containingRoots, normalSigned: out.signed,
      });
      if (!query.inside) { out.inside = false; out.signed = query.signed; pushDirection(x, y, z, out, false); return out; }
      let containing = null, deepest = -1;
      for (const root of containingRoots) if (closestComponent(x, y, z, root, D.componentNear) && D.componentNear.distance > deepest) { containing = root; deepest = D.componentNear.distance; }
      if (containing === null) { out.inside = false; out.signed = hit.distance; return out; }
      closestComponent(x, y, z, containing, out); out.inside = true; out.signed = -out.distance; out.component = containing; pushDirection(x, y, z, out, true); return out;
    };
    const evalAt = (i, point, out, offset = 0) => {
      const o = i * 3; D.source[o] = point[0]; D.source[o + 1] = point[1]; D.source[o + 2] = point[2]; D.use[0] = i;
      skin.pair(D.source, null, part.skI, part.skW, n, D.skinOut, null, D.use); out[offset] = D.skinOut[o]; out[offset + 1] = D.skinOut[o + 1]; out[offset + 2] = D.skinOut[o + 2];
    };
    const getInverse = i => {
      if (D.ready[i] === 1) return D.inv.subarray(i * 9, i * 9 + 9); if (D.ready[i] === 2) return null;
      const o = i * 3, local = D.localPoint; local[0] = part.pos[o]; local[1] = part.pos[o + 1]; local[2] = part.pos[o + 2]; evalAt(i, local, D.skinBase);
      const J = D.jacobian, eps = 1e-5, axis = D.axisPoint; axis[0] = local[0]; axis[1] = local[1]; axis[2] = local[2];
      for (let k = 0; k < 3; k++) { axis[k] += eps; evalAt(i, axis, D.skinAxis); axis[k] -= eps; J[k] = (D.skinAxis[0] - D.skinBase[0]) / eps; J[3 + k] = (D.skinAxis[1] - D.skinBase[1]) / eps; J[6 + k] = (D.skinAxis[2] - D.skinBase[2]) / eps; }
      const inv = D.inv.subarray(i * 9, i * 9 + 9); D.ready[i] = inverse3(J, inv) ? 1 : 2; return D.ready[i] === 1 ? inv : null;
    };
    // A small outward margin covers float32 skinning and closest-point roundoff;
    // negative rest distances remain unchanged so authored contacts are preserved.
    const clearance = this.params.collisionClearance + .0001; let corrections = 0;
    for (let i = 0; i < n; i++) {
      const o = i * 3; let safe = null, changed = false;
      // Tooth/cap edge ties can alternate adjacent normals. Keep the bounded
      // solve long enough to settle instead of stopping on the first oscillation.
      for (let iteration = 0; iteration < 40; iteration++) {
        nearest(D.currentWorld[o], D.currentWorld[o + 1], D.currentWorld[o + 2], D.nearA); if (!Number.isFinite(D.nearA.signed) || D.nearA.signed >= clearance) break;
        if (safe === null) { nearest(D.neutralWorld[o], D.neutralWorld[o + 1], D.neutralWorld[o + 2], D.nearB); safe = Math.min(D.nearB.signed, clearance); }
        if (D.nearA.signed >= safe) break;
        const inv = getInverse(i); if (!inv) break;
        const push = Math.min(safe - D.nearA.signed, .04), wx = D.nearA.nx * push, wy = D.nearA.ny * push, wz = D.nearA.nz * push;
        let dx = inv[0] * wx + inv[1] * wy + inv[2] * wz, dy = inv[3] * wx + inv[4] * wy + inv[5] * wz, dz = inv[6] * wx + inv[7] * wy + inv[8] * wz;
        if (!Number.isFinite(dx + dy + dz)) break; const length = Math.hypot(dx, dy, dz); if (length > .02) { const scale = .02 / length; dx *= scale; dy *= scale; dz *= scale; }
        part.pos[o] += dx; part.pos[o + 1] += dy; part.pos[o + 2] += dz; D.localPoint[0] = part.pos[o]; D.localPoint[1] = part.pos[o + 1]; D.localPoint[2] = part.pos[o + 2]; evalAt(i, D.localPoint, D.currentWorld, o); changed = true;
      }
      if (changed) corrections++;
    }
    if (corrections) {
      T.normals(part.pos, part.nor); if (part.geo) { T.gather(part.pos, 3, part.geo.attributes.position.array); T.gather(part.nor, 3, part.geo.attributes.normal.array); part.geo.attributes.position.needsUpdate = part.geo.attributes.normal.needsUpdate = true; }
    }
    state.output = new Float32Array(part.pos);
    return finish(corrections);
  }

  apply(rig = this.rig, baseUnits = {}) {
    const units = this.poseUnits(baseUnits);
    if (rig) { rig.setFace(units); this._applyTransforms(rig); }
    updateFacialUniforms(this.uniforms, this.state, this.params, this.emotions?.state); this._updateTongue();
    return units;
  }

  snapshot() {
    const s = this.state;
    return {
      time: this.time, playing: this.playing, phoneme: this._currentPhone()?.phoneme || '_',
      emotion: this.emotions?.snapshot(),
      jaw: s.jaw, tmj: { hinge: this.tmj?.state.hinge ?? s.tmjHinge ?? s.jaw, protrusion: this.tmj?.state.protrusion ?? s.protrusion, lateral: this.tmj?.state.lateral ?? s.lateral, hingeDegrees: this.tmj?.state.hingeDegrees || 0, protrusionMm: this.tmj?.state.protrusionMm || 0, lateralMm: this.tmj?.state.lateralMm || 0, mastication: this.tmj?.state.mastication || 0, suprahyoid: this.tmj?.state.suprahyoid || 0, primaryHinge: s.jaw },
      muscles: { masseter: s.masseter, temporalis: s.temporalis, pterygoid: s.pterygoid, digastric: s.digastric, suprahyoid: s.suprahyoid },
      lips: { round: s.round, protrude: s.protrude, press: s.press, upperRaise: s.upperRaise, lowerDrop: s.lowerDrop, labiodental: s.labiodental },
      cheeks: { compression: s.cheekCompression, puff: s.cheekPuff, stretch: s.cheekStretch },
      tongue: { tip: s.tongueTip, blade: s.tongueBlade, dorsum: s.tongueDorsum, root: s.tongueRoot, groove: s.tongueGroove, bunch: s.tongueBunch },
      prosody: { energy: s.energy, stress: s.stress, anticipation: this.director?.sample(this.time).prosody.anticipation || 0, headNod: s.headNod, headShake: s.headShake, headTilt: s.headTilt, browAccent: s.browAccent, browRaise: s.browRaise, blink: s.blink },
      collision: { ...this.collision }, params: { ...this.params },
    };
  }
}

export { DEFAULT_SPEECH_TEXT };
