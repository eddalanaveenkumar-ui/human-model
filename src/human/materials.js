import * as THREE from 'three';
import './skinning.js';
import { rng, clamp } from '../core/math.js';
import { hairAtlas } from './Groom.js';
import { background } from '../core/background.js';
import { createFacialUniforms, FACIAL_VERTEX_PARS, FACIAL_VERTEX_BODY } from './FacialShader.js';

export const NOISE = `
float h31(vec3 p){p=fract(p*.3183099+.1);p*=17.0;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
float vn(vec3 x){vec3 i=floor(x),f=fract(x);f=f*f*(3.-2.*f);return mix(mix(mix(h31(i),h31(i+vec3(1,0,0)),f.x),mix(h31(i+vec3(0,1,0)),h31(i+vec3(1,1,0)),f.x),f.y),mix(mix(h31(i+vec3(0,0,1)),h31(i+vec3(1,0,1)),f.x),mix(h31(i+vec3(0,1,1)),h31(i+vec3(1,1,1)),f.x),f.y),f.z);}
float fbm(vec3 p){return vn(p)*.5+vn(p*2.1+3.)*.3+vn(p*4.3+7.)*.2;}
float sst(float a,float b,float x){return smoothstep(a,b,x);}`;
// every character surface runs the same vertex code: skinning + muscle flex + inflation, so skin and clothes move as one
const VERT_HEAD = `attribute vec3 aRest;attribute vec4 aMus;uniform vec4 uFlexL,uFlexR;varying vec3 vRest;varying vec3 vRestN;\n`;
const VERT_BODY = `\nvRest=aRest;vRestN=objectNormal;transformed+=objectNormal*dot(aMus,position.x>0.?uFlexL:uFlexR);\n`;
// part 0 is the skin cage; parts 1/2 are oral meshes with their own CPU/rig path.
// Other materials keep the original vertex patch and never pay for facial math.
const patchVert = (sh, U, part = -1, facial = false) => {
  const { facialU, ...uniforms } = U; Object.assign(sh.uniforms, uniforms);
  let head = VERT_HEAD, body = VERT_BODY;
  if (facialU && (part >= 0 || (part === 0 && facial))) {
    // The body shader declares the facial uniforms too. They must be attached to
    // the compiled program, not just to the shared material object, or all GPU
    // lip/cheek corrections silently evaluate at zero.
    for (const [k, v] of Object.entries(facialU)) sh.uniforms[k] = v;
    if (part >= 0) sh.uniforms.uFacePart = { value: part };
  }
  if (part === 0 && facial) { head += FACIAL_VERTEX_PARS; body += FACIAL_VERTEX_BODY; }
  sh.vertexShader = head + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>' + body);
};

/** wrap lighting + red terminator + back-scatter through thin parts (ears, nostrils, fingers) */
const SSS_PARS = `#include <lights_physical_pars_fragment>
uniform float uSSS;varying vec3 vRest;
void RE_Direct_Skin(const in IncidentLight directLight,const in vec3 geometryPosition,const in vec3 geometryNormal,const in vec3 geometryViewDir,const in vec3 geometryClearcoatNormal,const in PhysicalMaterial material,inout ReflectedLight reflectedLight){
 RE_Direct_Physical(directLight,geometryPosition,geometryNormal,geometryViewDir,geometryClearcoatNormal,material,reflectedLight);
 float nl=dot(geometryNormal,directLight.direction);
 vec3 w=vec3(.24,.105,.065)*uSSS;vec3 wrap=saturate((nl+w)/((1.+w)*(1.+w)));vec3 extra=max(wrap-vec3(saturate(nl)),vec3(0.));
 float ear=smoothstep(.72,.86,abs(vRest.x))*step(6.8,vRest.y)+.35*smoothstep(4.35,4.6,abs(vRest.x));
 float back=pow(saturate(dot(geometryViewDir,-directLight.direction)),2.)*(.12+1.1*ear);
 reflectedLight.directDiffuse+=directLight.color*material.diffuseColor*(extra+vec3(1.,.30,.15)*back*uSSS*.42)*RECIPROCAL_PI*(1.-gCloth);
}
void RE_Indirect_Skin(const in vec3 irradiance,const in vec3 geometryPosition,const in vec3 geometryNormal,const in vec3 geometryViewDir,const in vec3 geometryClearcoatNormal,const in PhysicalMaterial material,inout ReflectedLight reflectedLight){
 vec3 a=mix(vec3(gAO),pow(vec3(gAO),vec3(.72,1.05,1.15)),1.-gCloth); // light that leaks into folds of skin is red
 reflectedLight.indirectDiffuse+=irradiance*a*BRDF_Lambert(material.diffuseColor);}
#undef RE_IndirectDiffuse
#define RE_IndirectDiffuse RE_Indirect_Skin
#undef RE_Direct
#define RE_Direct RE_Direct_Skin`;

// mid / far distance: same tones, base layer, scalp, beard shadow, belt and folds, but no micro relief and no per-strand noise
const SKIN_LITE = `
vec4 tx=texture2D(map,vMapUv);vec3 msk=texture2D(uMask,vMapUv).rgb;vec3 c=tx.rgb*uGain;vec3 p=vRest;float ax=abs(p.x);float cloth=baseLayer(p);gCloth=cloth;
{float head=sst(5.7,6.2,p.y);c=mix(c,uTone,msk.r*.92);c=mix(c,mix(mix(c,uTone*vec3(1.02,.66,.66),.35),uLip*.8,uP2.w*.6),msk.g);c=mix(c,uHair*mix(.55,.20,step(1.2,uP3.x)),clamp(msk.r*uP3.x*.85,0.,.97));c=mix(c,uBeard*.6,clamp(msk.b*uP3.y*.7,0.,.9));gOil=head*.4;
 c=mix(c,mix(uBaseCol2,uBaseCol,step(2.,p.y)),cloth);float oc=clamp(vCav.x*.62+sst(.10,.75,vCav.y)*.75,0.,1.);gAO=1.-oc*.8;c*=mix(vec3(1.),vec3(.58,.42,.36),oc*(1.-cloth*.5)*.72);}
diffuseColor.rgb=max(c,vec3(.0015));`;
const CLOTH_LITE_PARS = `#include <common>\nvarying float vZone;varying vec3 vRest;varying vec3 vRestN;uniform vec3 uTop,uBot,uBelC;uniform vec4 uTint,uBelt;uniform vec2 uFab,uPlain;uniform float uWet;float gRo=.85;${NOISE}`;
const CLOTH_LITE = `#include <map_fragment>\n{float l=dot(diffuseColor.rgb,vec3(.3,.55,.15));float z=step(.5,vZone);float k=mix(uTint.y,uTint.x,z),mean=mix(uTint.w,uTint.z,z),pl=mix(uPlain.y,uPlain.x,z);diffuseColor.rgb=mix(diffuseColor.rgb,mix(uBot,uTop,z)*mix(clamp(l/mean,.12,1.9),1.,pl),k);diffuseColor.rgb*=.84+.28*vn(vec3(vRest.x*1.6,vRest.y*4.5,vRest.z*2.));float t=mix(uFab.y,uFab.x,z);gRo=t>1.5&&t<2.5?.5:.84;if(uBelt.x>.5&&z<.5&&abs(vRest.y-uBelt.z)<.135){diffuseColor.rgb=uBelC;gRo=.5;}diffuseColor.rgb*=1.-uWet*.45;}`;
/** fine surface of the face; a flat grey stands in until the background thread has drawn it */
let _face; const faceTile = () => { if (_face) return _face; const t = _face = new THREE.DataTexture(new Uint8Array([140, 128, 128, 128]), 1, 1); t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true; background('face', 1024).then(d => { t.dispose(); t.image = { data: d, width: 1024, height: 1024 }; t.needsUpdate = true; }); return t; };
let _pore; const poreTile = () => _pore ??= makePores();
function makePores() {                       // tileable micro-relief: pores + fine criss-cross lines
  const N = 256, c = document.createElement('canvas'); c.width = c.height = N; const x = c.getContext('2d'), r = rng(5); x.fillStyle = '#909090'; x.fillRect(0, 0, N, N);
  const wrap = f => { for (const a of [-N, 0, N]) for (const b of [-N, 0, N]) f(a, b); };
  for (let i = 0; i < 520; i++) { const px = r() * N, py = r() * N, l = 10 + r() * 26, a = (r() < .5 ? .6 : 2.2) + (r() - .5) * .7; x.strokeStyle = `rgba(60,60,60,${.10 + r() * .15})`; x.lineWidth = .7 + r(); wrap((q, w) => { x.beginPath(); x.moveTo(px + q, py + w); x.lineTo(px + q + Math.cos(a) * l, py + w + Math.sin(a) * l); x.stroke(); }); }
  for (let i = 0; i < 900; i++) { const px = r() * N, py = r() * N, s = .8 + r() * 1.9; x.fillStyle = `rgba(25,25,25,${.25 + r() * .4})`; wrap((q, w) => { x.beginPath(); x.ellipse(px + q, py + w, s, s * .75, r() * 3, 0, 7); x.fill(); }); }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; return t;
}

/** @param base reuse the uniforms of another set, @param lite simplified shaders for people in the middle distance and beyond */
export function makeMaterials(base = null, lite = false) {
  const flex = base?.flex || { uFlexL: { value: new THREE.Vector4(0, 0, 0, 0) }, uFlexR: { value: new THREE.Vector4(0, 0, 0, 0) }, facialU: createFacialUniforms() };
  if (!flex.facialU) flex.facialU = createFacialUniforms();
  const bend = base?.bend || { uBendL: { value: new THREE.Vector4() }, uBendR: { value: new THREE.Vector4() } }; // elbow, knee, hip, shoulder in radians
  const skinU = base?.skinU || { ...flex, uMask: { value: null }, uPore: { value: poreTile() }, uFace: { value: faceTile() }, uGain: { value: new THREE.Vector3(1, 1, 1) }, uTone: { value: new THREE.Color() }, uHair: { value: new THREE.Color() }, uBeard: { value: new THREE.Color() }, uSSS: { value: .7 },
    uP1: { value: new THREE.Vector4() }, /* freckles, spots, redness, pores */ uP2: { value: new THREE.Vector4() }, /* oil, veins, bodyHair, makeup */ uP3: { value: new THREE.Vector4() }, /* scalp shade, beard shade, wet, old */
    uLip: { value: new THREE.Color() }, uBase: { value: new THREE.Vector3(1, 1, 1) }, /* top, straps, shorts */ uBaseCol: { value: new THREE.Color('#23262d') }, uBaseCol2: { value: new THREE.Color('#23262d') }, uSeed: { value: 1 }, uMode: { value: 0 }, uFemale: { value: 1 }, uMel: { value: .3 }, uColF: { value: new THREE.Color('#ff4f8b') }, uColM: { value: new THREE.Color('#2f8cff') } };
  const skin = new THREE.MeshPhysicalMaterial({ roughness: .5, ior: 1.4, specularIntensity: .85, sheen: .25, sheenRoughness: .5, sheenColor: new THREE.Color('#7a4a3c'), clearcoat: .06, clearcoatRoughness: .4 });
  if (lite) { skin.sheen = 0; skin.clearcoat = 0; } skin.customProgramCacheKey = () => 'skin' + lite;
  skin.onBeforeCompile = sh => {
    patchVert(sh, skinU, 0, !lite); sh.vertexShader = 'attribute float aSex;attribute vec2 aCav;varying float vSex;varying vec2 vCav;\n' + sh.vertexShader.replace('vRest=aRest;', 'vRest=aRest;vSex=aSex;vCav=aCav;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
uniform sampler2D uMask,uPore,uFace;float gPore=0.;uniform vec3 uGain,uTone,uHair,uBeard,uLip,uBase,uBaseCol,uBaseCol2;uniform vec4 uP1,uP2,uP3,uFaceEmotionB,uFaceEmotionC,uFaceEmotionD;uniform int uMode;uniform float uFemale;uniform vec3 uColF,uColM;varying vec3 vRestN;varying float vSex;varying vec2 vCav;uniform float uMel,uSeed;
float gCloth=0.;float gLip=0.;float gAO=1.;float gH=0.;float gOil=0.;float gTear=0.;${NOISE}
// always-on modest base layer, defined in rest-pose space (decimetres) so it never slides
float baseLayer(vec3 p){float ax=abs(p.x),w;
 float sh=min(1.42+.06*cos(p.x*2.)-p.y,min(p.y+1.25+.1*sst(.2,1.6,ax),2.4-ax));float d=uBase.z>.5?sh:-1.;
 if(uBase.x>.5){float arm=mix(1.42,1.13,sst(3.7,4.7,p.y))-ax;float f=sst(-.3,.3,p.z);float nk=uBase.y>.5?mix(4.62,4.22,f):mix(4.75,4.28,f);d=max(d,min(min(nk-p.y,p.y-2.75),arm));if(uBase.y>.5)d=max(d,min(.21-abs(ax-1.00-.10*(p.y-4.9)),p.y-4.1));}
 w=max(fwidth(d)*.8,.003);
 return smoothstep(-w,w,d);}
float strands(vec3 p,float s){return sst(.80,.93,vn(vec3(p.x*s,p.y*s*.16,p.z*s)));}`)
      .replace('#include <map_fragment>', lite ? SKIN_LITE : `
vec4 tx=texture2D(map,vMapUv);vec3 msk=texture2D(uMask,vMapUv).rgb;vec3 c=tx.rgb*uGain;vec3 p=vRest;float ax=abs(p.x);
float cloth=baseLayer(p);gCloth=cloth;float lum=dot(tx.rgb,vec3(.3,.55,.15));
if(uMode==0){
 float toneL=dot(uTone,vec3(.3,.55,.15));
 float head=sst(5.7,6.2,p.y),front=sst(.7,1.1,p.z);
 // scalp: remove baked hair, then add follicles of the character's own hair colour
 float sc=msk.r;vec3 clean=uTone*(.92+.16*fbm(p*9.));c=mix(c,clean,sc*.92);
 // melanin mottling, redness, blood flow
 float mot=fbm(p*5.)-.5,m2=vn(p*46.)-.5;c*=1.+mot*.10+m2*.035+(vn(p*190.)-.5)*.05*head;
 float red=(exp(-dot((vec3(ax,p.y,p.z)-vec3(.42,6.95,1.35))/vec3(.26,.22,.4),(vec3(ax,p.y,p.z)-vec3(.42,6.95,1.35))/vec3(.26,.22,.4)))+.9*exp(-dot((p-vec3(0.,6.95,1.68))/vec3(.16,.16,.2),(p-vec3(0.,6.95,1.68))/vec3(.16,.16,.2)))+.5*sst(.8,.9,ax)*head)*uP1.z;
 float ends=sst(4.3,4.7,ax)*.5+sst(-7.6,-7.9,p.y)*.35;red+=ends*uP1.z;c*=vec3(1.+.07*red,1.-.17*red,1.-.15*red);
 // freckles & age spots
 float sun=head*.9+sst(4.3,5.2,p.y)*.5+sst(2.2,3.4,ax)*.35;float fr=sst(.70,.83,vn(p*34.))*sst(.25,.6,fbm(p*3.))*uP1.x*sun*(.4+.6*front*head+.3*(1.-head));c*=mix(vec3(1.),vec3(.66,.5,.4),clamp(fr,0.,1.)*.62);
 float sp=sst(.74,.84,fbm(p*11.+4.))*uP1.y*uP3.w*sun;c*=mix(vec3(1.),vec3(.7,.54,.42),clamp(sp,0.,1.));
 // colour zones of a real face: sallow forehead, cool jaw, thin dark skin round the eyes, blood in the nose and ears
 if(head*front>.01){float hf=head*front;c*=mix(vec3(1.),vec3(1.0,.995,.955),hf*sst(7.5,7.8,p.y));c*=mix(vec3(1.),vec3(.955,.975,.985),hf*sst(6.75,6.45,p.y)*(1.-msk.g));
  vec2 ue=(vec2(ax,p.y)-vec2(.315,7.165))/vec2(.17,.062);c*=mix(vec3(1.),vec3(.84,.77,.79),exp(-dot(ue,ue))*(.45+.4*uP3.w)*hf);
  vec2 lc=(vec2(ax,p.y)-vec2(.165,7.31))/vec2(.055,.07);c*=mix(vec3(1.),vec3(.86,.76,.74),exp(-dot(lc,lc))*.55*hf);
  vec2 al=(vec2(ax,p.y)-vec2(.17,6.90))/vec2(.05,.07);c*=mix(vec3(1.),vec3(1.0,.80,.78),exp(-dot(al,al))*.6*hf*uP1.z);
  // moles: a handful per person, always in the same place
  vec2 g=p.xy*4.4+uSeed*vec2(.37,.71),ci=floor(g),cf=fract(g);float h1=h31(vec3(ci,uSeed));if(h1>.86&&vRestN.z>.3&&msk.r<.2){vec2 mp=.25+.5*vec2(h31(vec3(ci,3.)),h31(vec3(ci,7.)));float rr=.022+.030*h31(vec3(ci,9.));float d=length(cf-mp)+(vn(p*60.)-.5)*.02;float mo=(1.-sst(rr*.25,rr,d))*hf*uP1.y*1.7;c*=mix(vec3(1.),vec3(.40,.28,.23),clamp(mo,0.,.8));}}
 // the drawn surface of the face: pores, furrows, blood
 {float w=head*sst(.10,.55,p.z)*(1.-msk.r*.9);if(w>.01){vec4 fd=texture2D(uFace,vec2(p.x+1.1,p.y-6.)/2.2);vec2 n0=(vec2(ax,p.y)-vec2(0.,6.98))/vec2(.24,.24),n1=(vec2(ax,p.y)-vec2(.36,6.93))/vec2(.22,.24),n2=(vec2(ax,p.y)-vec2(0.,7.70))/vec2(.42,.17),n3=(vec2(ax,p.y)-vec2(0.,6.33))/vec2(.22,.16),ey=(vec2(ax,p.y)-vec2(.33,7.29))/vec2(.22,.10);
  float zp=(.42+.75*exp(-dot(n0,n0))+.55*exp(-dot(n1,n1))+.30*exp(-dot(n2,n2))+.35*exp(-dot(n3,n3)))*(1.-.75*exp(-dot(ey,ey)))*(1.-msk.g)*(.55+.75*uP1.w)*w;float po=(fd.r-.6)*zp;gPore=max(0.,-po);
  float age=.09+.98*uP3.w+.10*(1.-uFemale);float ln=(.5-fd.g)*2.*age*w*(1.-msk.g),al=(.5-fd.a)*2.*w*(.75+.5*uP3.w);
  gH+=po*.00031-ln*.00085-al*mix(.00075,.00034,msk.g);
  c*=1.+po*.30;c*=mix(vec3(1.),vec3(.70,.52,.46),clamp(ln*.55+al*mix(.42,.30,msk.g),0.,1.));float bl2=(fd.b-.5)*w*(1.-msk.g);c*=vec3(1.+.16*bl2,1.-.20*bl2,1.-.16*bl2);}}
 // veins on hands, forearms, biceps, feet
 float vz=(sst(1.9,2.6,ax)*(1.-head)+sst(-6.6,-7.4,p.y)*.7)*uP2.y;if(vz>.01){float n=abs(fbm(vec3(p.x*1.6,p.y*1.6,p.z*1.6)+fbm(p*2.7)*1.2)-.5);float v=(1.-sst(0.,.045,n))*vz*sst(.3,.6,fbm(p*1.3+9.));c*=mix(vec3(1.),vec3(.88,.96,.98),v);gH+=v*.0007;}
 // body hair (chest, belly line, forearms, shins)
 if(uP2.z>.02){float chest=exp(-pow((p.y-4.1)/.7,2.)-pow(p.x/.85,2.))*sst(.3,.8,p.z);float line=exp(-pow(p.x/.16,2.))*sst(3.6,3.,p.y)*sst(1.2,1.5,p.y)*sst(.3,.8,p.z);float limb=sst(2.7,3.2,ax)*sst(4.6,4.2,ax)*.8+sst(-1.6,-3.,p.y)*sst(-7.2,-6.4,p.y);
  float bh=(chest+line+limb)*uP2.z;c=mix(c,uBeard*.7,strands(p+vec3(fbm(p*6.)*.25),52.)*clamp(bh,0.,1.)*.75);}
 // lips + makeup
 gLip=msk.g;float mk=uP2.w;vec3 lipBase=mix(c,uTone*mix(vec3(.80,.50,.47),vec3(.90,.52,.51),uFemale),.52);float lh=texture2D(uMask,vMapUv,4.5).g*(1.-gLip)*head;c*=1.+.07*lh;float ll=vn(vec3(p.x*70.,p.y*7.,p.z*8.));gH+=gLip*(ll-.5)*.00055;lipBase*=.90+.18*ll;lipBase*=mix(1.,.62,exp(-pow((p.y-6.655)/.018,2.)));c=mix(c,mix(lipBase,uLip*(.55+lum*.9),mk*.62),gLip*gLip*(3.-2.*gLip)*.92);
 {vec2 tl=(vec2(ax,p.y)-vec2(.325,7.285))/vec2(.140,.072);gTear=exp(-pow((length(tl)-1.)/.13,2.))*head*front;c*=mix(vec3(1.),vec3(.80,.52,.48),gTear*.85*step(p.y,7.30));}
 vec3 e=vec3(ax-.33,p.y-7.30,p.z-1.42);float lid=exp(-dot(e/vec3(.24,.10,.3),e/vec3(.24,.10,.3)))*head;c*=mix(vec3(1.),vec3(.58,.50,.48),lid*mk*.42);
 float bl=exp(-dot((vec3(ax,p.y,0.)-vec3(.52,6.98,0.))/vec3(.2,.16,1.),(vec3(ax,p.y,0.)-vec3(.52,6.98,0.))/vec3(.2,.16,1.)))*front*head;c*=mix(vec3(1.),vec3(1.03,.86,.84),bl*mk*.5);
 // follicle shading for buzz cuts, shaved beards and hair roots
 float fpx=length(dFdx(p))+length(dFdy(p));float fol=mix(.5,sst(.45,.78,vn(p*vec3(170.,130.,170.))*.7+vn(p*vec3(330.))*.3),1.-sst(.004,.014,fpx));float sh=sc*uP3.x*(1.-front*head*sst(7.84,7.68,p.y));c=mix(c,uHair*mix(.55,.20,step(1.2,uP3.x)),clamp(sh*(.55+.6*fol),0.,.97));float bd=mix(msk.b,texture2D(uMask,vMapUv,5.).b,.8)*msk.b*uP3.y;c=mix(c,mix(uBeard*.7,c*.5,.35),clamp(bd*bd*.35+bd*(.30+.50*fol),0.,.93));
 gOil=head*front*(exp(-pow(ax/.3,2.))*.8+.25)*(1.-msk.b*.4);
}else if(uMode==1){c=vec3(.42,.27,.20);}else if(uMode==3){c=vec3(.36,.345,.325);float f=smoothstep(.12,1.05,-vSex)*uFemale,m=smoothstep(.12,1.05,vSex)*(1.-uFemale);c=mix(c,uColF,f);c=mix(c,uColM,m);float a=max(f,m);float ln=abs(fract(a*4.)-.5)/max(fwidth(a*4.),1e-4);c*=mix(.80,1.,clamp(ln-.0,0.,1.)+step(a,.02));}else if(uMode==2){vec3 g=abs(fract(p*4.)-.5)/fwidth(p*4.);float l=min(min(g.x+step(.9,abs(vRestN.x))*99.,g.y+step(.9,abs(vRestN.y))*99.),g.z+step(.9,abs(vRestN.z))*99.);c=mix(vec3(.12,.25,.42),vec3(.74,.71,.64),clamp(l,0.,1.));}
if(uMode==3){c*=1.-cloth*.25;gCloth*=.6;}else if(uMode!=1){float seam=cloth*(1.-smoothstep(.0,.9,cloth));float weave=.92+.16*sin(p.x*420.)*sin(p.y*420.);c=mix(c,mix(uBaseCol2,uBaseCol,step(2.,p.y))*weave,cloth);}
if(uMode==0||uMode==1){float oc=clamp(vCav.x*.62+sst(.10,.75,vCav.y)*.75,0.,1.);gAO=1.-oc*(1.-cloth*.35);vec3 deep=mix(vec3(.60,.40,.34),vec3(.52,.42,.40),uMel);c*=mix(vec3(1.),deep,oc*(1.-cloth*.5)*.72);}
if(uMode==4)c=vSex>.5?vec3(1.,0.,1.):vec3(.02);
// Optional emotion-dependent skin response: warm cheeks/ears and a restrained
// pallor for fear/shock. The mask is in rest space, so it follows the face.
float emotionHead=sst(5.7,6.2,p.y)*(1.-sst(7.9,8.2,p.y)),emotionFront=sst(.05,.65,p.z);
float flush=uFaceEmotionC.x*emotionHead*emotionFront*(exp(-dot((vec3(ax,p.y,p.z)-vec3(.42,6.98,1.30))/vec3(.28,.24,.45),vec3(.28,.24,.45)))+.55*exp(-dot((vec3(ax,p.y,p.z)-vec3(.72,6.75,.75))/vec3(.20,.30,.40),vec3(.20,.30,.40))));
c*=mix(vec3(1.),vec3(1.10,.72,.68),clamp(flush,0.,.65));
float pale=uFaceEmotionC.y*emotionHead*emotionFront,grey=dot(c,vec3(.3,.55,.15));
c=mix(c,vec3(grey)*vec3(.93,.96,1.02),clamp(pale*.45,0.,.45));
diffuseColor.rgb=max(c,vec3(.0015));`)
      .replace('#include <roughnessmap_fragment>', lite ? 'float roughnessFactor=mix(mix(.56,.46,gOil),.82,gCloth);' : `float roughnessFactor=roughness;{float pr=texture2D(uPore,vMapUv*34.).r;float ax=abs(vRest.x),py=vRest.y;float shoulder=sst(4.5,5.0,py)*sst(5.75,5.45,py)*sst(.2,.8,ax);float collar=exp(-pow((py-5.28)/.22,2.))*sst(0.,.5,vRest.z)*sst(1.6,1.3,ax);float dry=sst(2.9,3.4,ax)*sst(4.7,4.3,ax)+sst(-3.6,-4.4,py)*sst(-7.4,-7.0,py)+sst(3.0,3.16,ax)*sst(3.4,3.25,ax)*.6;
 roughnessFactor=mix(.60,.43,gOil)-uP2.x*.16*(.35+gOil+.5*shoulder)-.085*shoulder-.07*collar+.10*dry+(.55-pr)*.22+vCav.x*.06+(fbm(vRest*7.)-.5)*.10;roughnessFactor+=gPore*.55;roughnessFactor=mix(roughnessFactor,.40,gLip);roughnessFactor=mix(roughnessFactor,.30,gTear*step(vRest.y,7.30)*.8);roughnessFactor=mix(roughnessFactor,.92,texture2D(uMask,vMapUv).r*step(.5,uP3.x));roughnessFactor-=uP3.z*.22;if(uMode==1||uMode==3)roughnessFactor=.68;roughnessFactor=clamp(mix(roughnessFactor,.82,gCloth),.16,.95);}`)
      .replace('#include <normal_fragment_maps>', lite ? '' : `{ // photographic luminance + micro pores drive a derivative bump (no tangent seams)
 vec2 dx=dFdx(vMapUv),dy=dFdy(vMapUv);float k=uMode==0?1.:.25;float fade=1.-sst(.0006,.0035,length(dx)+length(dy));float pz=mix(.7,1.5,gOil);
 #define SKH(u) (dot(texture2D(map,u).rgb,vec3(.3,.55,.15))*.0015*k*(uTone.g>.12?1.:2.2)*(1.-msk.r)+(texture2D(uPore,(u)*44.).r*.00011*pz+texture2D(uPore,(u)*97.).r*.00008)*uP1.w*fade)
 float h0=SKH(vMapUv);vec2 dH=vec2(SKH(vMapUv+dx)-h0,SKH(vMapUv+dy)-h0)+vec2(dFdx(gH),dFdy(gH));dH*=1.-gCloth;
 vec3 sx=dFdx(-vViewPosition),sy=dFdy(-vViewPosition),R1=cross(sy,normal),R2=cross(normal,sx);float det=dot(sx,R1)*faceDirection;normal=normalize(abs(det)*normal-sign(det)*(dH.x*R1+dH.y*R2));}`)
      .replace('#include <lights_physical_pars_fragment>', SSS_PARS)
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>\n#ifdef USE_CLEARCOAT\nmaterial.specularColor*=mix(1.,gAO,.8);\nmaterial.clearcoat=saturate(material.clearcoat*(1.-gCloth)+uP3.z*.8*(1.-gCloth)+gLip*uP2.w*.35);\n#endif\n#ifdef USE_SHEEN\nmaterial.sheenColor*=1.-gCloth*.6;\n#endif`);
  };

  const cloth = ({ key = '', from = null } = {}) => {
    const U = from || { ...flex, uTop: { value: new THREE.Color('#fff') }, uBot: { value: new THREE.Color('#fff') }, uTint: { value: new THREE.Vector4(0, 0, 1, 1) }, uWet: { value: 0 }, uClay: { value: 0 }, uFab: { value: new THREE.Vector2(0, 1) }, uPlain: { value: new THREE.Vector2(0, 0) }, uBelt: { value: new THREE.Vector4(0, 0, 1, 1) }, uBelC: { value: new THREE.Color('#3a2416') }, ...bend };
    const m = new THREE.MeshPhysicalMaterial({ roughness: .85, side: THREE.DoubleSide, sheen: .35, sheenRoughness: .6, sheenColor: new THREE.Color('#555') }); m.userData.U = U; m.specularIntensity = .7; if (lite) m.sheen = 0; m.customProgramCacheKey = () => 'cloth' + key + lite;
    m.onBeforeCompile = sh => { patchVert(sh, U); sh.vertexShader = 'attribute float aZone;varying float vZone;\n' + sh.vertexShader.replace('vRest=aRest;', 'vRest=aRest;vZone=aZone;');
      if (lite) { sh.fragmentShader = sh.fragmentShader.replace('#include <common>', CLOTH_LITE_PARS).replace('#include <map_fragment>', CLOTH_LITE).replace('#include <roughnessmap_fragment>', 'float roughnessFactor=gRo;'); return; }
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
varying float vZone;varying vec3 vRest;varying vec3 vRestN;uniform vec3 uTop,uBot,uBelC;uniform vec4 uTint,uBelt,uBendL,uBendR;uniform vec2 uFab,uPlain;uniform float uWet,uClay;float gH=0.;float gRo=.85;float gSh=1.;float gAO=1.;float gMe=0.;${NOISE}
// 0 cotton knit, 1 denim, 2 leather, 3 twill / canvas, 4 wool knit, 5 technical stretch
vec2 fuv(vec3 p,vec3 n){vec3 a=abs(n);return a.x>a.y&&a.x>a.z?p.zy:a.y>a.z?p.xz:p.xy;}
float grain(vec2 u){vec2 i=floor(u),f=fract(u);float d=1.;for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){vec2 g=vec2(x,y);vec2 o=vec2(h31(vec3(i+g,1.)),h31(vec3(i+g,7.)));d=min(d,length(g+o-f));}return d;}
void fabric(float t,vec2 u,float px,out float h,out float ro,out float sh,out float tone){float a=0.;h=0.;tone=1.;
 if(t<.5){a=1.-sst(.12,.5,px*70.);vec2 q=u*70.;float v=abs(fract(q.x)-.5);h=(sin((q.y+v*1.1)*6.283)*.5+.5)*(1.-v)*a*.00012;ro=.86;sh=.9;tone=mix(1.,.90+.16*h/.00012,a);}
 else if(t<1.5){a=1.-sst(.12,.5,px*62.);float w=sin((u.x*.62+u.y)*62.*6.283*.62);float sl=vn(vec3(u.x*130.,u.y*5.,2.));h=(w*.5+.5)*a*.00020+sl*a*.00006;ro=.78;sh=.35;tone=mix(1.,.80+.30*(w*.5+.5)*(.6+.8*sl),a*.9);}
 else if(t<2.5){a=1.-sst(.12,.5,px*26.);float g=grain(u*26.);h=sst(.0,.55,g)*-.00030*a+fbm(vec3(u*6.,3.))*.0005;ro=.44+.16*g*a;sh=0.;tone=mix(1.,.86+.2*(1.-g),a);}
 else if(t<3.5){a=1.-sst(.12,.5,px*48.);float w=sin((u.x-u.y*1.1)*48.*6.283*.6);float rip=sst(.94,.985,max(abs(sin(u.x*7.5)),abs(sin(u.y*7.5))));h=((w*.5+.5)*.00015+rip*.00010)*a;ro=.72;sh=.25;tone=mix(1.,.90+.16*(w*.5+.5),a);}
 else if(t<4.5){a=1.-sst(.12,.5,px*24.);vec2 q=u*24.;float v=abs(fract(q.x)-.5);h=(sin((q.y+v*1.4)*6.283)*.5+.5)*a*.00075;ro=.94;sh=1.6;tone=mix(1.,.72+.42*h/.00075,a);}
 else{a=1.-sst(.12,.5,px*90.);h=sin(u.x*90.*6.283*.5)*sin(u.y*90.*6.283*.5)*a*.00005;ro=.46;sh=.15;}}
// folds: always-on drape plus compression folds that deepen as elbow, knee and hip close
float folds(vec3 p){vec4 B=p.x>0.?uBendL:uBendR;float ax=abs(p.x),z=step(.5,vZone);vec3 q=p+vec3(vn(p*1.7)*.35);float h=0.;
 float kn=exp(-pow((p.y+3.72)/.62,2.))*(1.-z);float ho=exp(-pow((p.y-.35-.25*ax)/.42,2.))*(1.-z);float an=exp(-pow((p.y+6.9)/.45,2.))*(1.-z);vec3 e=vec3(ax-3.13,p.y-3.49,p.z-.13);float el=exp(-dot(e,e)/.42)*z;float wa=exp(-pow((p.y-1.75)/.55,2.))*z*sst(2.3,1.7,ax);float ar=exp(-pow((ax-1.55)/.3,2.)-pow((p.y-4.2)/.55,2.))*z;
 h+=(vn(vec3(q.x*1.6,q.y*6.5,q.z*2.2))-.5)*kn*(.25+1.1*min(B.y,1.6));h+=(vn(vec3(q.x*2.4,q.y*7.+ax*3.,q.z*2.))-.5)*ho*(.25+.9*clamp(B.z,0.,1.6));h+=(vn(vec3(q.x*1.5,q.y*7.5,q.z*1.5))-.5)*an*.8;
 h+=(vn(vec3((ax*.78-p.y*.62)*7.,q.z*2.,3.))-.5)*el*(.25+.9*min(B.x,1.8));h+=(vn(vec3(q.x*1.2,q.y*5.5+abs(q.x)*1.5,q.z*1.2))-.5)*wa*.55;h+=(vn(vec3(q.x*4.,q.y*2.4+ax*3.,q.z*3.))-.5)*ar*(.5+.5*B.w);h+=(fbm(vec3(q.x*1.3,q.y*.7,q.z*1.3))-.5)*.30;return h;}`)
        .replace('#include <map_fragment>', `#include <map_fragment>\n{float l=dot(diffuseColor.rgb,vec3(.3,.55,.15));float z=step(.5,vZone);float k=mix(uTint.y,uTint.x,z),mean=mix(uTint.w,uTint.z,z),pl=mix(uPlain.y,uPlain.x,z);vec3 t=mix(uBot,uTop,z);
 diffuseColor.rgb=mix(diffuseColor.rgb,t*mix(clamp(l/mean,.12,1.9),1.,pl),k);diffuseColor.rgb*=.93+.12*fbm(vRest*7.);
 vec2 fu=fuv(vRest,vRestN);float px=max(length(dFdx(vRest)),length(dFdy(vRest)));float fh,ro,sh,tn;fabric(mix(uFab.y,uFab.x,z),fu,px,fh,ro,sh,tn);diffuseColor.rgb*=tn;gH=fh;gRo=ro;gSh=sh;float F=folds(vRest);float ty=mix(uFab.y,uFab.x,z);float amp=ty>1.5&&ty<2.5?.5:ty>4.5?.35:1.;gH+=F*.0105*amp;gAO=clamp(1.+F*1.5*amp,.45,1.);diffuseColor.rgb*=mix(1.,gAO,.35);
 // cargo pockets, side seam, fly and belt are painted in rest space, so they stay in place in every pose
 float ax=abs(vRest.x);if(z<.5){float w=max(px,.004);if(uBelt.y>.5){vec2 q=vec2(vRest.z-.16,vRest.y+1.75);float sd=max(abs(q.x)-.62,abs(q.y)-.66)*step(1.,ax);float in1=(1.-sst(0.,w*2.+.03,sd))*step(1.35,ax);float edge=in1*sst(-.075,-.03,sd);float flap=in1*(1.-sst(0.,w+.02,abs(q.y-.30)-.012));gH+=in1*.0022-edge*.0012-flap*.0030;diffuseColor.rgb*=1.-.22*edge-.40*flap;gAO*=1.-.3*flap;}
  if(uBelt.x>.5){float bm=vRest.y-(uBelt.z+.05*sst(0.,1.,-vRest.z));float b=1.-sst(-w,w,abs(bm)-.135);if(b>0.){float st=sst(.10,.112,abs(bm))*sst(.125,.112,abs(bm));vec3 bc=uBelC*(.8+.3*fbm(vRest*vec3(3.,9.,3.)));bc*=1.-.3*st;float bk=step(0.,vRest.z)*(1.-sst(0.,w,max(ax-.24,abs(bm)-.165)));float hole=sst(0.,w,max(ax-.15,abs(bm)-.09));vec3 col=mix(bc,vec3(.55,.52,.46),bk*hole);diffuseColor.rgb=mix(diffuseColor.rgb,col,b);gH=mix(gH,.0022+bk*hole*.0008,sst(.0,1.,1.-sst(-.03,.02,abs(bm)-.135)));gRo=mix(gRo,mix(.58,.28,bk*hole),b);gSh*=1.-b;gMe=b*bk*hole;}float lp=step(.9,abs(sin(vRest.x*2.6+1.2)))*(1.-sst(0.,w,abs(bm)-.19))*(1.-b);diffuseColor.rgb*=1.-.15*lp;}}
 diffuseColor.rgb*=1.-uWet*.45;if(uClay>.5)diffuseColor.rgb=vec3(.33,.31,.30);}`)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=clamp(gRo-uWet*.45,.12,1.);')
        .replace('#include <metalnessmap_fragment>', 'float metalnessFactor=gMe;')
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n{vec2 dH=vec2(dFdx(gH),dFdy(gH));vec3 sx=dFdx(-vViewPosition),sy=dFdy(-vViewPosition),R1=cross(sy,normal),R2=cross(normal,sx);float det=dot(sx,R1)*faceDirection;normal=normalize(abs(det)*normal-sign(det)*(dH.x*R1+dH.y*R2));}`)
        .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>\n#ifdef USE_SHEEN\nmaterial.sheenColor*=gSh*(1.-uWet);\n#endif`)
        .replace('#include <aomap_fragment>', '#include <aomap_fragment>\nreflectedLight.indirectDiffuse*=gAO;reflectedLight.indirectSpecular*=gAO;'); };
    return m; };

  const hairU = base?.hairU || { ...flex, uHair: { value: new THREE.Color('#2a1a12') }, uGray: { value: 0 }, uWet: { value: 0 } };
  const hair = new THREE.MeshPhysicalMaterial({ map: hairAtlas(), roughness: .55, side: THREE.DoubleSide, specularIntensity: .25, envMapIntensity: .55, alphaTest: .32, alphaToCoverage: true });
  hair.customProgramCacheKey = () => 'groom'; hair.onBeforeCompile = sh => { patchVert(sh, hairU);
    sh.vertexShader = 'attribute vec3 aTan;attribute vec3 aHair;varying vec3 vTan;varying vec3 vHair;\n' + sh.vertexShader.replace('#include <skinnormal_vertex>', '#include <skinnormal_vertex>\n{vec3 t=aTan;\n#ifdef USE_SKINNING\nt=(skinMatrix*vec4(t,0.)).xyz;\n#endif\nvTan=(modelViewMatrix*vec4(t,0.)).xyz;vHair=aHair;}');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>\nuniform vec3 uHair;uniform float uGray,uWet;varying vec3 vRest;varying vec3 vTan;varying vec3 vHair;vec3 gT;float gS;float gD;${NOISE}`)
      .replace('#include <map_fragment>', `{vec4 tx=texture2D(map,vMapUv);vec2 d=fwidth(vMapUv*1024.);float mip=max(0.,log2(max(d.x,d.y)));diffuseColor.a=min(1.,tx.a*(1.+mip*.40))*mix(.45+.55*smoothstep(.0,.16,vHair.x+tx.r*.10-.03),1.,min(1.,mip*.5)); // thin hairs keep their coverage far away
 float l=clamp(tx.r/max(tx.a,.08),0.,1.);gS=l;float n=vHair.y*.7+l*.3,g=clamp(uGray*1.25+(n-.5)*1.3*uGray*(1.6-uGray),0.,1.);vec3 b=mix(uHair*(.50+.95*vHair.y*vHair.y+.15),vec3(.27,.265,.255)*(.6+.7*vHair.y),g);b=mix(b,b*vec3(1.18,1.08,.98)+.003,smoothstep(.45,1.,vHair.x)*.5); // ends are lighter and warmer
 gD=mix(.30,1.,smoothstep(0.,.45,vHair.x+vHair.z*.25))*mix(.45,1.,vHair.z);diffuseColor.rgb=b*(.16+1.75*l)*mix(.45,1.,gD)*(1.-uWet*.45);gT=normalize(vTan-vNormal*dot(vTan,vNormal)*.2+vec3(1e-5));}`)
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal=normalize(vNormal);')
      .replace('#include <aomap_fragment>', 'reflectedLight.indirectDiffuse*=gD;reflectedLight.indirectSpecular*=gD*gD;')
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>\n#if NUM_DIR_LIGHTS > 0\n{float sh=0.;for(int i=0;i<1;i++){}}\nfor(int i=0;i<NUM_DIR_LIGHTS;i++){vec3 Ld=directionalLights[i].direction,H=normalize(Ld+geometryViewDir);vec3 T1=normalize(gT+normal*(.08+(gS-.5)*.30)),T2=normalize(gT-normal*(.12-(gS-.5)*.30));float a=dot(T1,H),c=dot(T2,H);float vis=saturate(dot(normal,Ld)*.7+.35)*gD*(i==0?gLit:1.);float thru=pow(saturate(dot(-Ld,geometryViewDir)),6.)*vHair.z;
 reflectedLight.directSpecular+=directionalLights[i].color*vis*(vec3(.046+uWet*.05)*pow(max(0.,1.-a*a),90.)*(.25+1.3*gS)+(diffuseColor.rgb*.70+vec3(.017,.0135,.0105))*pow(max(0.,1.-c*c),12.)*(.3+1.2*gS))+directionalLights[i].color*diffuseColor.rgb*thru*.9;}\n#endif`)
      .replace('#include <lights_fragment_begin>', 'float gLit=1.;\n' + THREE.ShaderChunk.lights_fragment_begin.replace('directLight.color *= ( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap[ i ]', '{ float s0 = ( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap[ i ]').replace(/(vDirectionalShadowCoord\[ i \] \)) : 1\.0;/, '$1 : 1.0; directLight.color *= s0; if ( UNROLLED_LOOP_INDEX == 0 ) gLit = s0; }')); };
  const hairThin = hair.clone(); hairThin.onBeforeCompile = hair.onBeforeCompile; hairThin.customProgramCacheKey = () => 'groomThin'; Object.assign(hairThin, { transparent: true, depthWrite: false, alphaTest: .02, alphaToCoverage: false }); // single hairs are thinner than a pixel, so they blend
  // strand mesh (beards, buzz cut): vertex-coloured ribbons
  const strand = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .6, side: THREE.DoubleSide, envMapIntensity: .5, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
  strand.onBeforeCompile = sh => patchVert(sh, flex); strand.customProgramCacheKey = () => 'strand';
  const card = () => { const m = new THREE.MeshStandardMaterial({ transparent: true, depthWrite: false, roughness: .7, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }); m.onBeforeCompile = sh => patchVert(sh, flex); m.customProgramCacheKey = () => 'card'; return m; };
  const DISC = 'vMapUv.x>.865&&vMapUv.y<.135'; // the eye texture reserves this disc for the clear cornea shell
  const eyeU = base?.eyeU || { ...flex, uIris: { value: new THREE.Vector3(1, 1, 1) } };
  const eye = new THREE.MeshPhysicalMaterial({ roughness: .28, specularIntensity: .5, envMapIntensity: .8 });
  eye.onBeforeCompile = sh => { patchVert(sh, eyeU); sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vRest;uniform vec3 uIris;${NOISE}`)
    .replace('#include <map_fragment>', `if(${DISC})discard;\n#include <map_fragment>\n{vec2 c=vMapUv.x>.45&&vMapUv.y>.45?vec2(.7055,.703):vec2(.2915,.291);float r=length(vMapUv-c);float ir=1.-smoothstep(.105,.122,r);
 diffuseColor.rgb*=mix(vec3(1.),uIris,ir);diffuseColor.rgb*=1.-.68*smoothstep(.086,.108,r)*(1.-smoothstep(.114,.130,r)); // limbal ring
diffuseColor.rgb*=mix(1.,2.5,ir*(1.-smoothstep(.07,.11,r))*smoothstep(.036,.045,r));float ao=smoothstep(.115,.0,vRest.y-7.285);float side=smoothstep(.06,.2,abs(abs(vRest.x)-.32));diffuseColor.rgb*=mix(.26,1.,ao)*(1.-.40*side)*mix(vec3(.86,.83,.80),vec3(.90,.66,.61),side*(1.-ir)*.8);
 // white of the eye: thin vessels that grow in from the corners, and the wet pink rim on the lower lid
 vec3 q=vRest*vec3(9.,26.,9.);float vs=(1.-smoothstep(.0,.055,abs(vn(q+vn(q*1.7)*1.6)-.5)))*smoothstep(.115,.18,r)+.7*(1.-smoothstep(.0,.035,abs(vn(q*2.1+7.)-.5)))*smoothstep(.13,.20,r);diffuseColor.rgb*=mix(vec3(1.),vec3(.92,.55,.50),clamp(vs,0.,1.)*(1.-ir)*.60);diffuseColor.rgb*=mix(vec3(1.),vec3(.70,.46,.42),smoothstep(7.262,7.222,vRest.y)*(1.-ir));}`); };
  eye.customProgramCacheKey = () => 'eye';
  const cornea = new THREE.MeshPhysicalMaterial({ color: 0x000000, roughness: .05, ior: 1.45, clearcoat: 1, clearcoatRoughness: .05, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, envMapIntensity: 1.25 });
  cornea.onBeforeCompile = sh => { patchVert(sh, flex); sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vRest;').replace('#include <map_fragment>', `if(!(${DISC}))discard;`); };
  cornea.customProgramCacheKey = () => 'cornea';
  const gum = new THREE.MeshPhysicalMaterial({ roughness: .3, clearcoat: .6 }); gum.onBeforeCompile = sh => patchVert(sh, flex, 1); gum.customProgramCacheKey = () => 'gum';
  // The gum's wet clearcoat is too reflective on the broad tongue surface and
  // washes out its atlas under the facial lights. Keep the same CPU/skin patch,
  // but use a restrained standard tissue response for the tongue itself.
  const tongue = new THREE.MeshStandardMaterial({ color: 0xd0d0d0, roughness: .68, metalness: 0, envMapIntensity: .25 });
  tongue.onBeforeCompile = sh => patchVert(sh, flex, 2); tongue.customProgramCacheKey = () => 'tongueStandard';
  /** one bare material per clothes shader, for compiling ahead of time */
  cloth.kinds = () => { const T = new THREE.DataTexture(new Uint8Array(4), 1, 1); return ['cloth', 'clothn', 'shoes', 'shoesn', 'skirt'].map(key => { const m = cloth({ key }); if (key !== 'skirt') { m.map = T; if (/n$/.test(key)) m.normalMap = T; } return m; }).concat(Object.assign(card(), { map: T })); };
  return { bend, skin, skinU, cloth, hair, hairThin, hairU, strand, card, eye, eyeU, cornea, gum, tongue, flex, facialU: flex.facialU };
}
