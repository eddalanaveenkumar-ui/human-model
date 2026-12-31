// Joint deformation. Plain linear blending averages bone matrices, which loses volume when a joint bends or twists far
// (the "pinched" hip, knee and shoulder). Here the rotation part is blended as dual quaternions instead, which keeps the
// distance to the joint, and mixed with a little linear blending so that deep creases do not balloon.
// The mix is set by DUAL.
// The patch replaces three.js' shared shader chunks, so skin, clothes, hair and their shadows all bend the same way.
import * as THREE from 'three';

export const DUAL = globalThis.HS_DUAL ?? .64;   // 0 = linear, 1 = pure dual quaternion
const C = THREE.ShaderChunk;
if (!C.__human) {
  C.__human = '1';
  C.skinning_pars_vertex += `
#ifdef USE_SKINNING
vec4 hsQ(mat3 m){ // rotation relative to the strongest bone, always well below 180 degrees
 vec4 q=.5*sqrt(max(vec4(0.),vec4(1.+m[0][0]-m[1][1]-m[2][2],1.-m[0][0]+m[1][1]-m[2][2],1.-m[0][0]-m[1][1]+m[2][2],1.+m[0][0]+m[1][1]+m[2][2])));
 q.x=m[1][2]<m[2][1]?-q.x:q.x;q.y=m[2][0]<m[0][2]?-q.y:q.y;q.z=m[0][1]<m[1][0]?-q.z:q.z;return q;}
vec4 hsMul(vec4 a,vec4 b){return vec4(a.w*b.xyz+b.w*a.xyz+cross(a.xyz,b.xyz),a.w*b.w-dot(a.xyz,b.xyz));}
#endif`;
  C.skinbase_vertex = `
#ifdef USE_SKINNING
 mat4 boneMatX=getBoneMatrix(skinIndex.x);mat4 boneMatY=getBoneMatrix(skinIndex.y);mat4 boneMatZ=getBoneMatrix(skinIndex.z);mat4 boneMatW=getBoneMatrix(skinIndex.w);
 mat4 skinBlend=boneMatX*skinWeight.x+boneMatY*skinWeight.y+boneMatZ*skinWeight.z+boneMatW*skinWeight.w;
#ifndef HS_LINEAR
 if(skinWeight.x<.995){ // relative transforms: M0^-1 * Mi
  mat3 R0=mat3(boneMatX),Rt=transpose(R0);vec4 qr=vec4(0.,0.,0.,skinWeight.x),qd=vec4(0.);
#define HS_ADD(M,w) if(w>.001){vec4 q=hsQ(Rt*mat3(M));vec3 t=Rt*(M[3].xyz-boneMatX[3].xyz);qr+=q*w;qd+=hsMul(vec4(t*.5,0.),q)*w;}
  HS_ADD(boneMatY,skinWeight.y) HS_ADD(boneMatZ,skinWeight.z) HS_ADD(boneMatW,skinWeight.w)
  float l=length(qr);qr/=l;qd/=l;vec3 a=qr.xyz;float w=qr.w;vec3 t=2.*(w*qd.xyz-qd.w*a+cross(a,qd.xyz));
  mat3 Rq=mat3(1.-2.*(a.y*a.y+a.z*a.z),2.*(a.x*a.y+w*a.z),2.*(a.x*a.z-w*a.y),2.*(a.x*a.y-w*a.z),1.-2.*(a.x*a.x+a.z*a.z),2.*(a.y*a.z+w*a.x),2.*(a.x*a.z+w*a.y),2.*(a.y*a.z-w*a.x),1.-2.*(a.x*a.x+a.y*a.y));
  mat3 R=R0*Rq;vec3 T=R0*t+boneMatX[3].xyz;mat4 D=mat4(vec4(R[0],0.),vec4(R[1],0.),vec4(R[2],0.),vec4(T,1.));skinBlend=skinBlend*(1.-HS_DUAL)+D*HS_DUAL;}
#endif
#endif
`.replaceAll('HS_DUAL', DUAL.toFixed(3));
  C.skinnormal_vertex = `
#ifdef USE_SKINNING
 mat4 skinMatrix=bindMatrixInverse*skinBlend*bindMatrix;objectNormal=(skinMatrix*vec4(objectNormal,0.)).xyz;
#ifdef USE_TANGENT
 objectTangent=(skinMatrix*vec4(objectTangent,0.)).xyz;
#endif
#endif
`;
  C.skinning_vertex = `
#ifdef USE_SKINNING
 transformed=(bindMatrixInverse*(skinBlend*(bindMatrix*vec4(transformed,1.)))).xyz;
#endif
`;
}
