// Assets are shipped as small .js files so the app also works when index.html
// is opened straight from disk (file://), where fetch() is blocked by browsers.
import * as THREE from 'three';
const waiting = new Map(), cache = new Map();
globalThis.__HS__ = (name, b64) => { waiting.get(name)?.(b64); waiting.delete(name); };
const BASE = globalThis.HS_ASSET_BASE || 'assets/';
function bytes(b64) { if (Uint8Array.fromBase64) return Uint8Array.fromBase64(b64); const s = atob(b64), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; }
function raw(name) {
  return new Promise((ok, bad) => {
    waiting.set(name, b => ok(bytes(b)));
    const s = document.createElement('script'); s.src = BASE + name + '.js'; s.onload = () => s.remove();
    s.onerror = () => { waiting.delete(name); cache.delete(name); bad(new Error('Could not load ' + s.src)); };
    document.head.append(s);
  });
}
const once = (key, fn) => { if (!cache.has(key)) cache.set(key, fn()); return cache.get(key); };
const TYPES = { f4: Float32Array, u2: Uint16Array, i2: Int16Array, u1: Uint8Array };
export const loadPack = name => once(name, async () => {
  const buf = await new Response(new Blob([await raw(name)]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer();
  const n = new DataView(buf).getUint32(0, true), head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n))), out = { meta: head.meta };
  for (const k in head.arrays) { const [t, o, c] = head.arrays[k]; out[k] = new TYPES[t](buf.slice(4 + n + o, 4 + n + o + c * TYPES[t].BYTES_PER_ELEMENT)); }
  return out;
});
export const loadBitmap = name => once('bmp:' + name, async () => createImageBitmap(new Blob([await raw(name)], { type: 'image/webp' }), { imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' }));
export const loadTexture = (name, srgb = true) => once('tex:' + name + srgb, async () => {
  const t = new THREE.Texture(await loadBitmap(name)); t.flipY = false; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 8; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.needsUpdate = true; return t;
});
