// Anatomical boundaries shared by the rig, mesh binding and collision tests.
// The bundled MakeHuman skeleton names its soft-tissue helper chains differently
// from the clinical bone names. The clinical names are kept here as an explicit
// contract; in this asset the cranial bones are bound to `head`, and the sole
// movable skeletal facial bone is `jaw` (the mandible).
import { Topology } from './topology.js';

export const CRANIAL_FACIAL_BONES = Object.freeze([
  'maxilla.L', 'maxilla.R', 'zygomatic.L', 'zygomatic.R',
  'nasal.L', 'nasal.R', 'lacrimal.L', 'lacrimal.R',
  'palatine.L', 'palatine.R', 'inferiorNasalConcha.L', 'inferiorNasalConcha.R',
  'vomer',
]);
export const MANDIBLE_BONE = 'mandible';
export const FACIAL_BONES = Object.freeze([...CRANIAL_FACIAL_BONES, MANDIBLE_BONE]);
export const LOWER_ARCH_CLEARANCE = .0008; // metres: a small, real occlusal gap
export const TMJ_POSE_UNITS = Object.freeze(['JawDrop', 'JawDropStretched']);
// The asset authors these additional units directly on the mandible. They are
// not alternative skull rotations: the mandible is a rigid bone with its own
// TMJ/expression motion, while the cranium remains fixed.
export const MANDIBLE_POSE_UNITS = Object.freeze([
  ...TMJ_POSE_UNITS, 'ChinLeft', 'ChinRight', 'ChinDown', 'ChinForward', 'lowerLipUp',
]);

const cranial = new Set(CRANIAL_FACIAL_BONES);
const skeletal = new Set(['head', 'jaw', MANDIBLE_BONE, ...CRANIAL_FACIAL_BONES]);
export const isCranialFacialBone = name => cranial.has(name);
export const isFacialSkeletonBone = name => skeletal.has(name);
export const isRigidFacialBone = name => name === 'head' || isCranialFacialBone(name);
export const isMandibleBone = name => name === 'jaw' || name === MANDIBLE_BONE;
export const canDriveFacialBone = (name, unit = '', weight = 1) => {
  if (isMandibleBone(name)) return MANDIBLE_POSE_UNITS.includes(unit) && weight > 0;
  return isFacialControlBone(name);
};

// These are muscle/helper chains, not additional cranial bones. They may deform
// skin, but the binding mask below must keep them off fixed bone vertices.
export const SOFT_TISSUE_BONE_PREFIXES = Object.freeze([
  'levator', 'oris', 'risorius', 'temporalis', 'special', 'oculi', 'orbicularis', 'tongue',
]);
export const isSoftTissueBone = name => SOFT_TISSUE_BONE_PREFIXES.some(prefix => name.startsWith(prefix));
export const isFacialControlBone = name => isSoftTissueBone(name) || name === 'eye.L' || name === 'eye.R';
export const canCorrectFacialBone = name => isFacialControlBone(name) || isMandibleBone(name);

const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a || 1e-9)); return t * t * (3 - 2 * t); };
const gauss = (x, c, r) => Math.exp(-(((x - c) / r) ** 2));
const maskValue = x => x < .0001 ? 0 : clamp(x);
function lineMask(x, y, points, width) {
  let best = 1e9;
  for (let i = 0; i < points.length - 1; i++) {
    const [ax, ay] = points[i], [bx, by] = points[i + 1], dx = bx - ax, dy = by - ay;
    const t = clamp(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1e-9));
    best = Math.min(best, Math.hypot(x - ax - t * dx, y - ay - t * dy));
  }
  return gauss(best, 0, width);
}

// Neutral rest coordinates are decimetres. These are deliberately narrow
// masks: they protect the bony prominences, not the whole cheek or forehead.
const BROW = [[.10, 7.40], [.32, 7.47], [.56, 7.42]];
const ZYGOMATIC = [[.42, 7.06], [.60, 7.12], [.76, 7.22]];
const JAW_LINE = [[.70, 6.80], [.63, 6.56], [.46, 6.34], [.16, 6.22]];

/** Fixed cranial/maxillary surface mask used by the procedural skin shader. */
export function cranialRigidMask(x, y, z) {
  const ax = Math.abs(x), front = smooth(-.15, .45, z);
  const brow = lineMask(ax, y, BROW, .070) * front;
  const zygomatic = lineMask(ax, y, ZYGOMATIC, .080) * front;
  const orbitalRadius = Math.hypot((ax - .33) / .19, (y - 7.29) / .105);
  const orbital = gauss(orbitalRadius - 1, 0, .16) * front;
  const upperNasal = gauss(ax, 0, .105) * smooth(7.00, 7.16, y) * (1 - smooth(7.42, 7.55, y)) * smooth(1.15, 1.40, z);
  // The inner maxillary/palatal shell is behind the outer lip. Keeping this
  // separate from `lip` is important: the lip itself remains soft tissue.
  const upperOral = smooth(6.58, 6.66, y) * (1 - smooth(6.80, 6.88, y))
    * smooth(.62, .82, z) * (1 - smooth(1.22, 1.38, z)) * (1 - smooth(.30, .43, ax));
  return maskValue(Math.max(brow, zygomatic, orbital, upperNasal, upperOral));
}

/** The inner mandibular shell, kept separate from the outer jaw-line skin. */
export function innerMandibleMask(x, y, z) {
  const ax = Math.abs(x);
  return maskValue(smooth(6.18, 6.28, y) * (1 - smooth(6.58, 6.70, y))
    * smooth(.58, .78, z) * (1 - smooth(1.20, 1.36, z)) * (1 - smooth(.34, .48, ax)));
}

/** Narrow mandibular bone mask used for weight clamping, not for freezing skin. */
export function mandibleRigidMask(x, y, z) {
  const ax = Math.abs(x), front = smooth(-.10, .40, z);
  const jawLine = lineMask(ax, y, JAW_LINE, .065) * front;
  return maskValue(Math.max(jawLine * .85, innerMandibleMask(x, y, z)));
}

/**
 * Return the rigid bone for a body vertex, or -1 when it is soft tissue.
 * Only head/jaw-dominant skin is clamped. Eye, eyelid, tongue, neck, and other
 * helper-chain vertices can overlap these regions and must remain articulable.
 * The inner mandibular shell also corrects a head-dominant lower-arch vertex;
 * outer lip and cheek vertices still require jaw dominance.
 */
export function rigidBodyBone(x, y, z, dominantBone, headBone, jawBone) {
  const cranialMask = cranialRigidMask(x, y, z), jawMask = mandibleRigidMask(x, y, z);
  if (cranialMask > .58 && dominantBone === headBone) return headBone;
  if (jawMask > .58 && (dominantBone === jawBone || dominantBone === headBone && innerMandibleMask(x, y, z) > .58)) return jawBone;
  return -1;
}

/**
 * Split the oral pack into rigid upper/lower patches. The source gum shell has
 * a few quads whose corners belong to different arches. Those quads are split
 * along the cleaner diagonal; vertices are duplicated by `(source vertex, arch)`.
 * Consequently every output triangle has one rigid bone, while triangles in the
 * same arch still share vertices and remain suitable for collision capping.
 *
 * Returns a non-subdivided Topology and an expanded bind pack. `oralGum` is
 * topology metadata used by the collision code to exclude gum from tooth caps.
 */
export function buildRigidOralMesh(pack, core, boneIndex) {
  const head = boneIndex.head, jaw = boneIndex.jaw;
  if (head === undefined || jaw === undefined) throw new Error('Oral rig requires head and jaw bones');
  const n = pack.refs.length / 3, upperWeight = new Float64Array(n), lowerWeight = new Float64Array(n);
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) {
    const w = Math.max(0, pack.w[i * 3 + k]); if (!w) continue;
    const v = pack.refs[i * 3 + k] * 4;
    for (let j = 0; j < 4; j++) {
      const weight = core.skinWeight[v + j] / 65535, bone = core.skinIndex[v + j];
      if (bone === head) upperWeight[i] += w * weight;
      else if (bone === jaw) lowerWeight[i] += w * weight;
    }
  }
  const archOf = i => upperWeight[i] >= lowerWeight[i] ? 0 : 1;
  const parent = Int32Array.from({ length: n }, (_, i) => i);
  const find = a => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; };
  const union = (a, b) => { a = find(a); b = find(b); if (a !== b) parent[b] = a; };
  for (let f = 0; f < pack.quads.length / 4; f++) {
    const a = pack.quads[f * 4]; for (let k = 1; k < 4; k++) union(a, pack.quads[f * 4 + k]);
  }
  const componentSize = new Uint32Array(n);
  for (let i = 0; i < n; i++) componentSize[find(i)]++;

  const quads = [], quadsUV = [], refs = [], weights = [], offsets = [], rigidBone = [], gum = [], source = [], archOut = [];
  const patchVertex = new Map();
  const addVertex = (v, arch) => {
    const key = v + ':' + arch;
    let id = patchVertex.get(key);
    if (id !== undefined) return id;
    id = refs.length / 3; patchVertex.set(key, id);
    for (let c = 0; c < 3; c++) { refs.push(pack.refs[v * 3 + c]); weights.push(pack.w[v * 3 + c]); offsets.push(pack.off[v * 3 + c]); }
    rigidBone.push(arch ? jaw : head); gum.push(componentSize[find(v)] > n * .25 ? 1 : 0); source.push(v); archOut.push(arch);
    return id;
  };
  const addFace = (ids, uvs, arch) => {
    const triangle = ids.length === 3;
    for (let k = 0; k < (triangle ? 3 : 4); k++) quads.push(addVertex(ids[k], arch));
    if (triangle) quads.push(quads[quads.length - 1]);
    for (let k = 0; k < (triangle ? 3 : 4); k++) quadsUV.push(uvs[k]);
    if (triangle) quadsUV.push(uvs[2]);
  };
  const archFor = ids => {
    let upper = 0, lower = 0;
    for (const v of ids) { upper += upperWeight[v]; lower += lowerWeight[v]; }
    return upper >= lower ? 0 : 1;
  };
  // Prefer a diagonal with fewer mixed-weight triangles, then the one with the
  // strongest rigid majority. This matters only at the gum/arch boundary.
  const bestDiagonal = ids => {
    const options = [
      [[ids[0], ids[1], ids[2]], [ids[0], ids[2], ids[3]]],
      [[ids[1], ids[2], ids[3]], [ids[1], ids[3], ids[0]]],
    ];
    let best = options[0], bestScore = -Infinity;
    for (const triangles of options) {
      let mixed = 0, strength = 0;
      for (const tri of triangles) {
        let upper = 0, lower = 0; for (const v of tri) { upper += upperWeight[v]; lower += lowerWeight[v]; }
        const total = upper + lower || 1; mixed += Math.min(upper, lower) / total; strength += Math.abs(upper - lower) / total;
      }
      const score = strength - mixed * 4;
      if (score > bestScore) { bestScore = score; best = triangles; }
    }
    return best;
  };
  for (let f = 0; f < pack.quads.length / 4; f++) {
    const ids = Array.from({ length: 4 }, (_, k) => pack.quads[f * 4 + k]);
    const uvs = Array.from({ length: 4 }, (_, k) => pack.quadsUV[f * 4 + k]);
    const triangle = ids[3] === ids[2], count = triangle ? 3 : 4, faceIds = ids.slice(0, count), faceUV = uvs.slice(0, count);
    const labels = new Set(faceIds.map(archOf));
    if (labels.size === 1 || triangle) addFace(faceIds, faceUV, archFor(faceIds));
    else for (const tri of bestDiagonal(faceIds)) {
      const triUV = tri.map(v => faceUV[faceIds.indexOf(v)]);
      addFace(tri, triUV, archFor(tri));
    }
  }
  const topo = new Topology(Uint32Array.from(quads), Uint32Array.from(quadsUV), pack.uv, false);
  topo.oralGum = Uint8Array.from({ length: topo.nV }, (_, i) => gum[topo.used[i]]);
  topo.oralArch = Uint8Array.from({ length: topo.nV }, (_, i) => archOut[topo.used[i]]);
  topo.rigidBone = Uint16Array.from({ length: topo.nV }, (_, i) => rigidBone[topo.used[i]]);
  const bind = {
    refs: Uint16Array.from(refs), w: Float32Array.from(weights), off: Float32Array.from(offsets), meta: pack.meta,
    rigidBone: Uint16Array.from(rigidBone), source: Uint16Array.from(source),
    rigidOffset: new Float32Array(rigidBone.length * 3),
  };
  for (let i = 0; i < rigidBone.length; i++) if (rigidBone[i] === jaw) bind.rigidOffset[i * 3 + 1] = -LOWER_ARCH_CLEARANCE;
  return { topo, bind };
}

/** Apply a part's rigid rest offset without accumulating it on morph rebuilds. */
export function applyRigidOffset(part, target) {
  const offset = part?.rigidOffset; if (!offset || !target) return target;
  for (let i = 0; i < offset.length; i++) target[i] += offset[i];
  return target;
}
