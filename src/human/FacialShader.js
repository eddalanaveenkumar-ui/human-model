import * as THREE from 'three';

// Shared by skin, teeth and tongue materials in one character. Keeping these as
// uniforms (rather than rebuilding geometry) makes the corrective layer cheap.
export function createFacialUniforms() {
  const v = () => ({ value: new THREE.Vector4() });
  return {
    uFaceJaw: v(),       // hinge/open, anterior glide, lateral glide, wide-open weight
    uFaceLipsA: v(),     // round, protrude, bilabial press, upper-lip raise
    uFaceLipsB: v(),     // lower drop, lower roll, labiodental tuck, spread
    uFaceCorners: v(),   // left/right lateral, left/right elevation
    uFaceMuscles: v(),   // masseter, temporalis, pterygoid, digastric/suprahyoid
    uFaceCheeks: v(),    // compression, puff, stretch, nasolabial fold
    uFaceTongue: v(),    // tip, blade, dorsum, root (also useful to oral shaders)
    uFaceTongueB: v(),   // protrude, retract, groove, bunch
    uFaceMisc: v(),      // left/right asymmetry, speech energy, clearance (decimetres)
    uFaceEmotion: v(),   // smile, concern, chin compression, corner retraction
    uFaceEmotionB: v(),  // nose wrinkle, nostril flare, upper-lid open/close
    uFaceEmotionC: v(),  // blush, pallor, neck tension, organic tremor
    uFaceEmotionD: v(),  // brow down, brow knit, cheek raise, lip bite/tuck
  };
}

const put = (uniform, a, b, c, d) => uniform.value.set(a || 0, b || 0, c || 0, d || 0);
export function updateFacialUniforms(U, s, params = {}, emotion = null) {
  if (!U) return;
  const e = emotion || {}, clearance = (params.collisionClearance ?? .0012) * 10; // metres -> decimetres
  put(U.uFaceJaw, s.jaw, s.protrusion, s.lateral, s.wide);
  put(U.uFaceLipsA, s.round, s.protrude, s.press, s.upperRaise);
  put(U.uFaceLipsB, s.lowerDrop, s.lowerRoll, s.labiodental, s.spread);
  put(U.uFaceCorners, s.cornerL, s.cornerR, s.cornerUpL, s.cornerUpR);
  put(U.uFaceMuscles, s.masseter, s.temporalis, s.pterygoid, s.digastric);
  put(U.uFaceCheeks, s.cheekCompression, s.cheekPuff, s.cheekStretch, s.nasolabial);
  put(U.uFaceTongue, s.tongueTip, s.tongueBlade, s.tongueDorsum, s.tongueRoot);
  put(U.uFaceTongueB, s.tongueProtrude, s.tongueRetract, s.tongueGroove, s.tongueBunch);
  put(U.uFaceMisc, s.asymL, s.asymR, s.energy, clearance);
  put(U.uFaceEmotion,
    e.smile ?? s.emotionSmile ?? ((e.cornerUpL || 0) + (e.cornerUpR || 0)) * .35,
    e.concern ?? s.emotionConcern ?? ((e.browInnerUpL || 0) + (e.browInnerUpR || 0) + (e.cornerDownL || 0) + (e.cornerDownR || 0)) * .18,
    s.chinCompression ?? e.chinCompression ?? 0, s.cornerRetract ?? e.cornerRetract ?? 0);
  put(U.uFaceEmotionB, e.noseWrinkle, e.nostrilFlare, e.upperLidOpen, e.upperLidClose);
  const skin = Math.max(0, Math.min(1, params.emotionSkinFlushing ?? 1));
  put(U.uFaceEmotionC, (e.blush || 0) * skin, (e.pallor || 0) * skin, e.neckTension, e.tremor);
  put(U.uFaceEmotionD, ((e.browDownL || 0) + (e.browDownR || 0)) * .5, e.browKnit, s.emotionCheekRaise ?? ((e.cheekUpL || 0) + (e.cheekUpR || 0)) * .5, s.cornerRetract ?? Math.max(e.lipBite || 0, e.lowerLipTuck || 0));
}

// Rest coordinates in this file are decimetres. Use aRest, not position: morphing
// shifts the render cage to the ground, whereas aRest remains in the anatomical frame.
// The final offset is converted back to metres by the vertex patch. All fields are
// tapered at the mouth corners and the total displacement is bounded to prevent tearing.
export const FACIAL_VERTEX_PARS = `
attribute float aFaceRigid;
uniform vec4 uFaceJaw,uFaceLipsA,uFaceLipsB,uFaceCorners,uFaceMuscles,uFaceCheeks,uFaceTongue,uFaceTongueB,uFaceMisc,uFaceEmotion,uFaceEmotionB,uFaceEmotionC,uFaceEmotionD;
float hfSmooth(float a,float b,float x){float t=clamp((x-a)/(b-a),0.,1.);return t*t*(3.-2.*t);}
float hfGauss(vec3 p,vec3 c,vec3 r){vec3 q=(p-c)/r;return exp(-dot(q,q));}
vec3 hfBodyOffset(vec3 p,vec3 n,float rigid){
 float ax=abs(p.x),side=p.x<0.? -1.:1.;
 float front=hfSmooth(-.15,.55,p.z);
 float head=hfSmooth(5.72,6.02,p.y)*(1.-hfSmooth(7.86,8.16,p.y));
 float lip=hfGauss(vec3(ax,p.y,p.z),vec3(0.,6.655,1.43),vec3(.38,.19,.38))*front;
 float upper=lip*hfSmooth(6.635,6.69,p.y);
 float lower=lip*(1.-hfSmooth(6.605,6.66,p.y));
 float corner=hfGauss(vec3(ax,p.y,p.z),vec3(.32,6.645,1.34),vec3(.19,.18,.34))*front;
 float cheek=hfGauss(vec3(ax,p.y,p.z),vec3(.38,6.55,1.00),vec3(.30,.34,.52))*front;
 float jawAngle=hfGauss(vec3(ax,p.y,p.z),vec3(.46,6.25,.78),vec3(.18,.25,.35))*front;
 float temple=hfGauss(vec3(ax,p.y,p.z),vec3(.58,7.34,1.02),vec3(.22,.25,.35))*front;
 float submental=hfGauss(vec3(ax,p.y,p.z),vec3(0.,6.08,.86),vec3(.42,.30,.55))*front;
 float chin=hfGauss(vec3(ax,p.y,p.z),vec3(0.,6.30,1.25),vec3(.24,.18,.30))*front;
 float foldDistance=abs((ax-.52)*.58+(p.y-6.84)*.81);
 float fold=exp(-foldDistance*foldDistance/.010)*hfSmooth(6.35,6.55,p.y)*(1.-hfSmooth(6.92,7.12,p.y))*front;
 float open=clamp(uFaceJaw.x,0.,1.15),wide=hfSmooth(.35,1.05,open);
 float rounding=uFaceLipsA.x,protrude=uFaceLipsA.y,press=uFaceLipsA.z,upperLift=uFaceLipsA.w;
 float drop=uFaceLipsB.x,roll=uFaceLipsB.y,labio=uFaceLipsB.z,spread=uFaceLipsB.w;
 float cornerSide=side>0.?uFaceCorners.x:uFaceCorners.y;
 float cornerUp=side>0.?uFaceCorners.z:uFaceCorners.w;
 float mass=uFaceMuscles.x,temp=uFaceMuscles.y,ptery=uFaceMuscles.z,dig=uFaceMuscles.w;
 float compression=uFaceCheeks.x,puff=uFaceCheeks.y,stretch=uFaceCheeks.z,nasolabial=uFaceCheeks.w;
 float smile=uFaceEmotion.x,concern=uFaceEmotion.y,chinPress=uFaceEmotion.z,retract=uFaceEmotion.w;
 float noseW=uFaceEmotionB.x,nostril=uFaceEmotionB.y,lidOpen=uFaceEmotionB.z,lidClose=uFaceEmotionB.w;
 float blush=uFaceEmotionC.x,pallor=uFaceEmotionC.y,neckTension=uFaceEmotionC.z,tremor=uFaceEmotionC.w;
 float browDown=uFaceEmotionD.x,browKnit=uFaceEmotionD.y,cheekRaise=uFaceEmotionD.z,lipTuck=uFaceEmotionD.w;
 // Only the flexible lower nasal cartilage/skin may wrinkle. The upper nasal
 // bones stay in the rigid mask and receive no procedural offset.
 float noseBridge=hfGauss(vec3(ax,p.y,p.z),vec3(0.,6.86,1.50),vec3(.16,.12,.25))*front*(1.-hfSmooth(6.96,7.08,p.y));
 float noseWing=hfGauss(vec3(ax,p.y,p.z),vec3(.13,6.87,1.45),vec3(.13,.13,.23))*front;
 // Brow motion is a soft-tissue fold below the fixed brow ridge.
 float brow=hfGauss(vec3(ax,p.y,p.z),vec3(.32,7.34,1.25),vec3(.28,.12,.35))*front;
 float forehead=hfGauss(vec3(ax,p.y,p.z),vec3(0.,7.72,1.15),vec3(.55,.28,.45))*front;
 float neck=hfGauss(vec3(ax,p.y,p.z),vec3(0.,5.72,.75),vec3(.65,.35,.65));
 vec3 d=vec3(0.);
 // Orbicularis oris: radial sphincter contraction and a forward funnel, not a uniform scale.
 vec2 radial=vec2(p.x,(p.y-6.655)*1.35);
 d.x-=radial.x*rounding*lip*.10;
 d.y-=radial.y*rounding*lip*.08;
 d.z+=(rounding*.010+protrude*.022)*lip;
 // Bilabial closure brings the two lip margins toward the seam.
 d.y-=sign(p.y-6.655)*press*lip*.010;
 d.z+=press*lip*.004;
 // Independent levator/depressor zones. The upper limit is intentionally conservative
 // so a smile exposes incisors without pulling the gumline down with them.
 d.y+=upper*upperLift*.020;
 d.y-=lower*drop*.026;
 d.z+=lower*roll*.012;
 d.y+=lower*labio*.012;
 d.z-=lower*labio*.012;
 // Mentalis compression and independent corner retraction/emotional micro-blends.
 d.y+=chin*chinPress*.008;
 d.z-=chin*chinPress*.006;
 d.x+=side*(cornerSide*.010+spread*.008)*corner-side*retract*.008*corner;
 d.y+=cornerUp*.014*corner+smile*corner*.004-concern*corner*.003;
 // Buccinator/cheek volume: paired normal and lateral motion avoids a collapsed cheek.
 d+=n*cheek*(puff*.020-compression*.012+stretch*.006+open*.003);
 d.x+=side*cheek*(puff*.010-compression*.008+cornerSide*.003);
 d.z+=cheek*(puff*.006-compression*.004);
 d.y+=cheek*(puff*.003-compression*.005);
 d-=n*fold*nasolabial*.008;
 // Masseter/temporalis tension and pterygoid glide, with a submental depressor pull.
 d+=n*jawAngle*(mass*.006+ptery*.004);
 d.x+=side*jawAngle*(mass*.008+ptery*.006);
 d.z-=jawAngle*mass*.004;
 d+=n*temple*temp*.005;
 d.x+=side*temple*temp*.004;
 d.y-=submental*dig*.010;
 d.z+=submental*dig*.003;
 // Soft-tissue follow-through of the mandibular glide.
 float lowerFace=hfSmooth(6.0,6.5,p.y)*(1.-hfSmooth(6.75,6.95,p.y));
 d.z+=uFaceJaw.y*lowerFace*.010;
 d.x+=uFaceJaw.z*lowerFace*side*.004;
 // Corrective emotion detail for regions without a dedicated pose unit. These
 // offsets are deliberately small and remain inside the same displacement bound.
 d.y+=noseBridge*noseW*.006;
 d.z-=noseBridge*noseW*.004;
 d.x+=side*noseWing*nostril*.007;
 d.z+=noseWing*nostril*.003;
 d.y-=brow*browDown*.004;
 d.z-=forehead*browKnit*.003;
 d+=n*cheek*cheekRaise*.004;
 d.y+=lip*lipTuck*.003;
 d+=n*neck*neckTension*.003;
 d.x+=side*neck*tremor*.0006;
 // Keep the corner region compliant and bound every corrective displacement.
 d*=1.-corner*.20;
 float dl=length(d);d*=min(1.,.045/max(dl,.0001));
 // A rest-aware incisor guard acts only while the lips are articulating. It is
 // deliberately limited to the outer lip surface; inner oral mucosa stays free.
 float articulate=clamp(press+labio+drop+roll+rounding+protrude+open,0.,1.);
 float outer=lip*hfSmooth(1.30,1.48,p.z);
 float qz=p.z+d.z;
 float minZ=mix(1.47,1.50,upper)+uFaceMisc.w*.15;
 d.z+=min(.020,max(0.,minZ-qz))*outer*articulate;
 return d*max(head,neck)*(1.-clamp(rigid,0.,1.));
}
`;

export const FACIAL_VERTEX_BODY = `
transformed+=hfBodyOffset(aRest,objectNormal,aFaceRigid)*0.1;
`;
