// Fabrics. Each class is described by a real thread height field; colour variation, normals (Sobel), roughness, occlusion and
// alpha are all derived from that one field, so they always agree. Textures are cached by hash and reference counted.
import * as THREE from 'three';
import { NOISE } from '../human/materials.js';
import { clamp, rng } from '../core/math.js';
import { tileNoise } from './noise.js';
import { FABRICS } from './fabrics.js';
import { background } from '../core/background.js';
export { FABRICS };

let _loom; function loom() { if (_loom !== undefined) return _loom; try { const url = URL.createObjectURL(new Blob([worker], { type: 'text/javascript' })), w = new Worker(url), wait = new Map(); let id = 0; w.onmessage = e => { wait.get(e.data.id)?.[0](e.data); wait.delete(e.data.id); }; w.onerror = () => { for (const [, bad] of wait.values()) bad(new Error('worker')); wait.clear(); _loom = null; }; _loom = (name, N) => new Promise((ok, bad) => { wait.set(++id, [ok, bad]); w.postMessage({ id, name, N }); }); } catch { _loom = null; } return _loom; }

/** larger prints that sit on top of the weave. size = metres per repeat */
export const SWATCHES = {
  stripe: { size: .08, draw: (x, n, c) => { x.fillStyle = c[0]; x.fillRect(0, 0, n, n); x.fillStyle = c[1]; x.fillRect(0, 0, n * .5, n); } },
  pinstripe: { size: .028, draw: (x, n, c) => { x.fillStyle = c[0]; x.fillRect(0, 0, n, n); x.fillStyle = c[1]; for (let i = 0; i < 128; i++) x.fillRect(n * .48, i * n / 128, n * .035, n / 200); } },
  check: { size: .11, draw: (x, n, c) => { x.fillStyle = c[0]; x.fillRect(0, 0, n, n); x.globalAlpha = .55; for (const [k, a, w] of [[1, .05, .30], [2, .50, .10], [1, .68, .05], [3, .80, .035]]) { x.fillStyle = c[k % c.length]; x.fillRect(a * n, 0, w * n, n); x.fillRect(0, a * n, n, w * n); } x.globalAlpha = 1; } },
  camo: { size: .55, draw: (x, n, c) => { const f = [tileNoise(31, 5), tileNoise(32, 7), tileNoise(33, 9)], g = tileNoise(34, 24), im = x.createImageData(n, n), P = c.map(h => { const k = new THREE.Color(h).convertLinearToSRGB(); return [k.r * 255, k.g * 255, k.b * 255]; }); for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const u = i / n, v = j / n, w = (g(u, v) - .5) * .12; let k = 0; f.forEach((q, a) => { if (P[a + 1] && q(u, v) + w > .58) k = a + 1; }); const o = (j * n + i) * 4; for (let q = 0; q < 3; q++) im.data[o + q] = P[k][q]; im.data[o + 3] = 255; } x.putImageData(im, 0, 0); } },
  floral: { size: .42, draw: (x, n, c) => { const R = rng(12); x.fillStyle = c[0]; x.fillRect(0, 0, n, n); const wrap = f => { for (const a of [-n, 0, n]) for (const b of [-n, 0, n]) { x.save(); x.translate(a, b); f(); x.restore(); } }; for (let k = 0; k < 26; k++) { const X = R() * n, Y = R() * n, a = R() * 6.3, s = n * (.10 + R() * .08), col = c[1 + k % Math.max(1, c.length - 2)]; wrap(() => { x.translate(X, Y); x.rotate(a); x.fillStyle = col; for (let q = 0; q < 9; q++) { x.save(); x.rotate((q - 4) * .27); x.beginPath(); x.ellipse(s * .55, 0, s * (.62 - Math.abs(q - 4) * .06), s * .055, 0, 0, 7); x.fill(); x.restore(); } }); } for (let k = 0; k < 9; k++) { const X = R() * n, Y = R() * n, a = R() * 6.3, s = n * (.05 + R() * .03); wrap(() => { x.translate(X, Y); x.rotate(a); x.fillStyle = c[c.length - 1]; for (let q = 0; q < 5; q++) { x.save(); x.rotate(q * 1.2566); x.beginPath(); x.ellipse(s * .62, 0, s * .6, s * .4, 0, 0, 7); x.fill(); x.restore(); } x.fillStyle = c[0]; x.beginPath(); x.arc(0, 0, s * .2, 0, 7); x.fill(); }); } } },
  paisley: { size: .16, draw: (x, n, c) => { x.fillStyle = c[0]; x.fillRect(0, 0, n, n); const drop = (X, Y, s, a) => { for (const p of [-n, 0, n]) for (const q of [-n, 0, n]) for (const [k, w] of [[1, 1], [0, .78], [1, .55], [0, .3]]) { x.save(); x.translate(X + p, Y + q); x.rotate(a); x.scale(s * w, s * w); x.fillStyle = c[k]; x.beginPath(); x.moveTo(0, -1.5); x.bezierCurveTo(1.5, -.9, 1.1, 1, 0, 1); x.bezierCurveTo(-1.3, 1, -1.1, -.4, -.3, -.6); x.bezierCurveTo(.2, -.8, .2, -1.2, 0, -1.5); x.fill(); x.restore(); } }; drop(n * .25, n * .28, n * .13, .3); drop(n * .75, n * .78, n * .13, 3.4); x.fillStyle = c[1]; const R = rng(4); for (let i = 0; i < 90; i++) { x.beginPath(); x.arc(R() * n, R() * n, n * .008, 0, 7); x.fill(); } } },
};

const VERT = `attribute vec2 aSeam;attribute float aAO;attribute vec3 aRest;attribute float aPin;attribute float aSink;uniform vec3 uWind;uniform float uT;varying vec2 vSeam;varying float vAO;varying vec3 vRest;varying float vPin;varying vec2 vUvm;\n`;
const FRAG = `#include <common>
varying vec2 vSeam;varying float vAO;varying vec3 vRest;varying float vPin;varying vec2 vUvm;uniform vec3 uColor,uColor2,uLining,uThread;uniform sampler2D uSwatch,uDecal;uniform vec4 uSw,uDec;uniform float uDecSide,uWet,uWear,uAbsorb,uFold,uStitch,uDebug,uFade;float gH=0.;float gF=1.;float gRo=0.;${NOISE}
float creases(vec2 u,vec3 p){float a=vn(vec3(u.x*9.,u.y*26.+vn(vec3(u*7.,1.))*2.5,1.7)),b=vn(vec3(u.x*21.+3.,u.y*13.,4.1)),c=fbm(vec3(u*5.,9.));return (a-.5)*.55+(b-.5)*.25+(c-.5)*.5;}`;
const MAP = `
{vec4 tx=texture2D(map,vMapUv);vec3 b=gl_FrontFacing?mix(uColor,uColor2,tx.g*step(.5,uSw.z+1.)):uLining;if(uSw.x>.5&&gl_FrontFacing)b=mix(texture2D(uSwatch,vUvm/uSw.y).rgb,uColor2,tx.g*uSw.w);
 vec3 c=b*tx.r*1.12;c*=.94+.12*fbm(vec3(vUvm*11.,2.));diffuseColor.a*=tx.a;
 if(uDec.z>0.&&gl_FrontFacing&&vRest.z*uDecSide>0.){vec2 q=(vec2(vRest.x*uDecSide,vRest.y)-uDec.xy)/uDec.zw+.5;if(q.x>0.&&q.x<1.&&q.y>0.&&q.y<1.){vec4 d=texture2D(uDecal,q);c=mix(c,d.rgb*(.82+.2*tx.r),d.a*(1.-uFade*sst(.45,.8,vn(vec3(vUvm*60.,3.)))));}}
 // sun fading on shoulders, edge wear beside seams and hems
 float up=sst(3.6,5.6,vRest.y);float nz=fbm(vec3(vUvm*70.,5.));float ed=min(vSeam.x,vSeam.y);float wear=uWear*(exp(-ed*260.)*sst(.32,.62,nz)*.55+up*.10*fbm(vec3(vUvm*6.,8.)));c=mix(c,c*1.55+.035,clamp(wear,0.,.8));
 // stitches: a double row beside seams, one row above hems
 float px=max(length(dFdx(vUvm)),length(dFdy(vUvm)));float vis=1.-sst(.0004,.0016,px);float dash=sst(.30,.36,abs(fract((vUvm.x+vUvm.y)*230.)-.5)*2.);float s1=1.-sst(.0,.0007+px*.6,abs(vSeam.x-.0045)-.00045),s2=1.-sst(0.,.0007+px*.6,abs(vSeam.y-.0165)-.00045);float st=max(s1,s2)*dash*uStitch;c=mix(c,uThread*(.8+.3*tx.r),st*mix(.16,.95,vis));gH+=st*.00045*vis;
 float se=1.-sst(0.,.0022,vSeam.x);gH-=se*.0006*vis;gH+=(1.-sst(.0,.014,vSeam.y))*.0006;c*=1.-.22*se*(.4+.6*vis);
 float F=creases(vUvm,vRest)*uFold;gH+=F*.0052;gF=clamp(vAO*(1.+F*.75),.25,1.08);c*=mix(1.,min(gF,1.),.35);
 c*=1.-uWet*uAbsorb*(.75+.25*nz);if(uDebug>.5)c=mix(vec3(.9,.06,.05),mix(vec3(.95,.8,.1),vec3(.05,.25,.95),sst(.3,.9,vPin)),sst(0.,.45,vPin));
 diffuseColor.rgb=max(c,vec3(.0012));}`;

export class ProceduralPBRFactory {
  constructor(size = 1024) { this.size = size; this.tex = new Map(); this.maps = new Map(); this.open = new Set(); this.globals = { uWet: { value: 0 }, uT: { value: 0 }, uWind: { value: new THREE.Vector3() }, uDebug: { value: 0 } }; this.live = new Set(); this.blank = new THREE.DataTexture(new Uint8Array([255, 255, 255, 0]), 1, 1); this.blank.needsUpdate = true; this.ms = 0; }
  /** rain: 0 dry, 1 soaked. Every garment made by this factory reacts at once */
  setWetness(v) { this.globals.uWet.value = clamp(v); for (const m of this.live) m.userData.base && (m.clearcoat = Math.max(m.userData.base.clearcoat, .002)); }
  get wetness() { return this.globals.uWet.value; }

  // ------------------------------------------------------------ textures
  _hold(hash, make) { let e = this.tex.get(hash); if (!e) this.tex.set(hash, e = { v: make(), n: 0 }); e.n++; return e.v; }
  _drop(hash) { const e = this.tex.get(hash); if (!e || --e.n > 0) return; for (const t of e.v.all) t.dispose(); this.tex.delete(hash); }
  /** start weaving in the background; material() then finds the pictures ready */
  prefetch(names) { for (const n of new Set(names)) this._maps(n); }
  _maps(name) {
    const k = name + '@' + this.size; let e = this.maps.get(k); if (e) { this.maps.delete(k); this.maps.set(k, e); return e; } e = { v: null, p: null }; this.maps.set(k, e); if (this.maps.size > 7) { const [o, q] = this.maps.entries().next().value; if (q.v) this.maps.delete(o); }
    const t = performance.now(); e.p = background('weave', name, this.size).then(v => { e.v = v; this.ms += performance.now() - t; }); return e;
  }
  /** resolves when every texture in use has its picture */
  async settled() { while (this.open.size) await Promise.all([...this.open]); }
  _fabric(name) {
    const N = this.size, F = FABRICS[name], T = () => { const t = new THREE.DataTexture(null, N, N, THREE.RGBAFormat); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = 8; t.repeat.setScalar(1 / F.tile); return t; }, map = T(), normal = T(), orm = T(), e = this._maps(name), fill = () => { [map, normal, orm].forEach((t, i) => { t.image.data = e.v['ABM'[i]]; t.needsUpdate = true; }); }; if (e.v) fill(); else { const p = e.p.then(() => { fill(); this.open.delete(p); }); this.open.add(p); } return { map, normal, orm, all: [map, normal, orm] };
  }
  _swatch(p) { const n = 512, c = document.createElement('canvas'); c.width = c.height = n; SWATCHES[p.type].draw(c.getContext('2d'), n, p.colors); const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return { t, all: [t] }; }

  // ------------------------------------------------------------ materials
  /** @param look {fabric, color, color2, lining, thread, swatch:{type,colors,size}, wear, fold, stitch, transmission, metal, ...MeshPhysicalMaterial overrides under `mat`} */
  /** the same material without its pictures: only good for compiling the shader ahead of time */
  sample(look) { const m = this.material(look, this.bare ??= { map: this.blank, normal: this.blank, orm: this.blank, all: [] }); this.live.delete(m); m.userData.kind = [m.sheen > 0, m.clearcoat > 0, m.anisotropy > 0, m.transmission > 0, m.alphaTest > 0, !!m.normalMap, !!m.roughnessMap, m.metalness > 0].join(); return m; }
  material(look, bare = null) {
    const F = FABRICS[look.fabric], hash = `${look.fabric}@${this.size}`, X = bare || this._hold(hash, () => this._fabric(look.fabric)), col = (v, d) => new THREE.Color(v ?? d), base = { roughness: 1, clearcoat: 0, clearcoatRoughness: .25, ...F.mat, ...(look.mat || {}) };
    const m = new THREE.MeshPhysicalMaterial({ map: X.map, normalMap: X.normal, roughnessMap: X.orm, aoMap: X.orm, side: THREE.DoubleSide, envMapIntensity: .9, ...base, clearcoat: Math.max(base.clearcoat, .002) });
    if (F.sheen[0]) { m.sheen = F.sheen[0]; m.sheenRoughness = F.sheen[1]; m.sheenColor = col(F.sheen[2]); if (F.tintSheen) m.sheenColor.lerp(col(look.color, '#888'), F.tintSheen * .75); m.sheenColor.multiplyScalar(.55); }
    if (look.transmission) { m.transmission = look.transmission; m.thickness = .0012; m.ior = 1.42; }
    const U = { ...this.globals, uColor: { value: col(look.color, '#777') }, uColor2: { value: col(look.color2 ?? (look.fabric === 'denim' ? '#c9c9c4' : look.color), '#777') }, uLining: { value: col(look.lining ?? look.color, '#666').multiplyScalar(look.lining ? 1 : .7) }, uThread: { value: col(look.thread ?? look.color, '#777') }, uSwatch: { value: this.blank }, uSw: { value: new THREE.Vector4(0, 1, 0, 0) }, uDecal: { value: this.blank }, uDec: { value: new THREE.Vector4() }, uDecSide: { value: 1 }, uFade: { value: 0 }, uWear: { value: look.wear ?? F.wear }, uAbsorb: { value: F.absorb }, uFold: { value: look.fold ?? 1 }, uStitch: { value: look.stitch ?? 1 } }; m.userData = { U, base, look, hashes: [hash], F };
    if (look.swatch && !bare) this.setSwatch(m, look.swatch); if (look.metal) { m.metalness = look.metal; m.roughnessMap = null; m.roughness = look.rough ?? .3; m.normalMap = null; m.aoMap = null; }
    m.customProgramCacheKey = () => 'garment4';
    m.onBeforeCompile = sh => { Object.assign(sh.uniforms, U); sh.vertexShader = VERT + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>\nvSeam=aSeam;vAO=aAO;vRest=aRest;vPin=aPin;vUvm=uv;\n#ifdef USE_SKINNING\n{float w=length(uWind);float a=uT*(2.2+w*.5)+dot(position,vec3(7.,5.,9.));transformed+=(uWind*(.012+.010*sin(a))+normal*(.004+.0035*w)*sin(a*1.7+position.y*6.))*aPin;}\n#endif`).replace('#include <project_vertex>', '#include <project_vertex>\n{vec4 k=projectionMatrix*vec4(mvPosition.xyz*(1.+(aSink<0.?(dot(normalMatrix*objectNormal,mvPosition.xyz)>0.?-aSink:aSink*.5):aSink)/max(.05,length(mvPosition.xyz))),1.);gl_Position.z=k.z/k.w*gl_Position.w;}'); /* negative: inside of a hem or collar, set back while it faces away and brought forward while it faces the viewer. Cloth under another garment is drawn a finger behind it, so a thread that slips through is never seen */
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', FRAG).replace('#include <map_fragment>', MAP).replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor=clamp(mix(roughnessFactor,max(.09,roughnessFactor*.38),uWet*(.35+uAbsorb)),.05,1.);if(uDebug>.5)roughnessFactor=.8;')
        .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n{vec2 dH=vec2(dFdx(gH),dFdy(gH));vec3 sx=dFdx(-vViewPosition),sy=dFdy(-vViewPosition),R1=cross(sy,normal),R2=cross(normal,sx);float det=dot(sx,R1)*faceDirection;normal=normalize(abs(det)*normal-sign(det)*(dH.x*R1+dH.y*R2));}')
        .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\n#ifdef USE_CLEARCOAT\nmaterial.clearcoat=max(material.clearcoat,uWet*(.30+.45*(1.-uAbsorb)));material.clearcoatRoughness=mix(material.clearcoatRoughness,.10,uWet);\n#endif\n#ifdef USE_SHEEN\nmaterial.sheenColor*=1.-.85*uWet;\n#endif\n#ifdef USE_ANISOTROPY\n{vec3 g=(viewMatrix*vec4(.12,1.,.05,0.)).xyz;material.anisotropyT=normalize(cross(g,normal));material.anisotropyB=cross(normal,material.anisotropyT);}\n#endif')
        .replace('#include <aomap_fragment>', '#include <aomap_fragment>\nreflectedLight.indirectDiffuse*=gF;reflectedLight.indirectSpecular*=gF;reflectedLight.directDiffuse*=mix(1.,min(gF,1.),.45);'); };
    this.live.add(m); return m;
  }
  /** change colours at run time without touching a texture */
  recolor(m, c) { const U = m.userData.U; if (c.color) { U.uColor.value.set(c.color); if (!c.color2 && m.userData.look.fabric !== 'denim') U.uColor2.value.set(c.color); if (!c.lining && !m.userData.look.lining) U.uLining.value.set(c.color).multiplyScalar(.7); if (!c.thread && !m.userData.look.thread) U.uThread.value.set(c.color); } if (c.color2) U.uColor2.value.set(c.color2); if (c.lining) U.uLining.value.set(c.lining); if (c.thread) U.uThread.value.set(c.thread); if ('swatch' in c) this.setSwatch(m, c.swatch); }
  setSwatch(m, p) { const D = m.userData, i = D.hashes.findIndex(h => h[0] === '#'); if (i >= 0) { this._drop(D.hashes[i]); D.hashes.splice(i, 1); } if (!p) { D.U.uSw.value.x = 0; D.U.uSwatch.value = this.blank; return; } const h = '#' + p.type + p.colors.join(); D.U.uSwatch.value = this._hold(h, () => this._swatch(p)).t; D.hashes.push(h); D.U.uSw.value.set(1, p.size || SWATCHES[p.type].size, 0, D.look.fabric === 'denim' ? .4 : 0); }
  /** logo or artwork on the garment. at = [x, y] in body decimetres, size = [w, h], back = true for the back */
  setDecal(m, image, { at = [0, 3.9], size = [2.2, 2.2], back = false, fade = 0 } = {}) { const U = m.userData.U; if (U.uDecal.value !== this.blank) U.uDecal.value.dispose(); if (!image) { U.uDecal.value = this.blank; U.uDec.value.set(0, 0, 0, 0); return; } const t = new THREE.CanvasTexture(image); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; U.uDecal.value = t; U.uDec.value.set(at[0], at[1], size[0], size[1]); U.uDecSide.value = back ? -1 : 1; U.uFade.value = fade; }
  release(m) { if (!this.live.delete(m)) return; const D = m.userData; if (D.U.uDecal.value !== this.blank) D.U.uDecal.value.dispose(); for (const h of D.hashes) this._drop(h); m.dispose(); }
  stats() { return { textures: [...this.tex.values()].reduce((n, e) => n + e.v.all.length, 0), sets: this.tex.size, materials: this.live.size }; }
}
