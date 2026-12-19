/**
 * "Fixed-function" brick material: a shader reimplementation of the Direct3D 9 fixed-function
 * lighting equation (see docs/research/rendering-bricks-editor.md §2).
 *
 *   colour = paint * (globalAmbient + hemisphereAmbient + Σ diffuse_i)   (Gouraud, per vertex)
 *   final  = colour * surfaceTexture + specular                           (specular added AFTER texture)
 *   final  = mix(fogColour, final, fogFactor)
 *
 * Lighting runs in gamma space on purpose: no linear workflow, no tone mapping. That is what
 * gives the punchy saturated plastic of 2000s renderers.
 */
import * as THREE from 'three';

export const MAX_LIGHTS = 8;

export interface FFLight {
  /** Directional: direction *towards* the light. Point: world position. */
  vec: THREE.Vector3;
  directional: boolean;
  diffuse: THREE.Color;
  specular: THREE.Color;
  /** att0, att1, att2, range (point lights only). */
  atten?: [number, number, number, number];
}

export enum FogMode {
  None = 0,
  Linear = 1,
  Exp = 2,
  Exp2 = 3,
}

/** Uniforms shared by every material that uses the fixed-function look. */
export function createSharedUniforms(surfaceTex: THREE.Texture) {
  return {
    uSurfaceTex: { value: surfaceTex },
    uGlobalAmbient: { value: new THREE.Color(0, 0, 0) },
    uSkyAmbient: { value: new THREE.Color(0.45, 0.45, 0.48) },
    uGroundAmbient: { value: new THREE.Color(0.28, 0.27, 0.25) },
    uNumLights: { value: 0 },
    uLightPos: { value: Array.from({ length: MAX_LIGHTS }, () => new THREE.Vector4()) },
    uLightDiffuse: { value: Array.from({ length: MAX_LIGHTS }, () => new THREE.Color()) },
    uLightSpecular: { value: Array.from({ length: MAX_LIGHTS }, () => new THREE.Color()) },
    uLightAtten: { value: Array.from({ length: MAX_LIGHTS }, () => new THREE.Vector4(1, 0, 0, 1e9)) },
    uSpecEnable: { value: 1 },
    uLocalViewer: { value: 0 },
    uViewDir: { value: new THREE.Vector3(0, 0, 1) },
    uPower: { value: 24 },
    uMatSpecular: { value: new THREE.Color(0.5, 0.5, 0.5) },
    uPerPixel: { value: 0 },
    /** x start, y end, z density, w mode (FogMode). */
    uFog: { value: new THREE.Vector4(80, 400, 0.006, FogMode.Linear) },
    uVertexFog: { value: 0 },
    uFogColor: { value: new THREE.Color(0.75, 0.84, 0.95) },
    /** xyz camera position, w radius inside which top-face texture studs give way to 3D studs. */
    uStudNear: { value: new THREE.Vector4(0, 0, 0, 0) },
    /** Soft bevels: width in studs (0 = off). Edge normals tilt outward in a rounded profile. */
    uBevel: { value: 0.07 },
    uSideGradient: { value: 0 },
    uDither16: { value: 0 },
    /** Ghost previews: rgb tint colour, a = tint amount. */
    uTint: { value: new THREE.Vector4(1, 1, 1, 0) },
    uAlphaMul: { value: 1 },
    /** Hard sun shadows (see shadows.ts). Shadowed = colour x uShadowColor. */
    uShadowOn: { value: 0 },
    uShadowMapNear: { value: null as THREE.Texture | null },
    uShadowMatrixNear: { value: new THREE.Matrix4() },
    uShadowMapFar: { value: null as THREE.Texture | null },
    uShadowMatrixFar: { value: new THREE.Matrix4() },
    uShadowColor: { value: new THREE.Color(0.7, 0.7, 0.72) },
    /** Per-material decal (characters); shared default is none. */
    uDecal: { value: null as THREE.Texture | null },
    uHasDecal: { value: 0 },
    /** Seconds, for animated special bricks (lava, water, teleporters, jump pads). */
    uTime: { value: 0 },
    /** 1 in play mode: teleporters fade to a faint shimmer unless set visible. */
    uPlayMode: { value: 0 },
  };
}
export type SharedUniforms = ReturnType<typeof createSharedUniforms>;

export function setLights(u: SharedUniforms, lights: FFLight[]) {
  const n = Math.min(lights.length, MAX_LIGHTS);
  u.uNumLights.value = n;
  for (let i = 0; i < n; i++) {
    const l = lights[i];
    const v = l.directional ? l.vec.clone().normalize() : l.vec;
    u.uLightPos.value[i].set(v.x, v.y, v.z, l.directional ? 0 : 1);
    u.uLightDiffuse.value[i].copy(l.diffuse);
    u.uLightSpecular.value[i].copy(l.specular);
    const a = l.atten ?? [1, 0, 0, 1e9];
    u.uLightAtten.value[i].set(a[0], a[1], a[2], a[3]);
  }
}

const LIGHTING_GLSL = /* glsl */ `
#define MAX_LIGHTS ${MAX_LIGHTS}
uniform vec3 uGlobalAmbient;
uniform vec3 uSkyAmbient;
uniform vec3 uGroundAmbient;
uniform int uNumLights;
uniform vec4 uLightPos[MAX_LIGHTS];
uniform vec3 uLightDiffuse[MAX_LIGHTS];
uniform vec3 uLightSpecular[MAX_LIGHTS];
uniform vec4 uLightAtten[MAX_LIGHTS];
uniform float uSpecEnable;
uniform float uLocalViewer;
uniform vec3 uViewDir;
uniform float uPower;
uniform vec3 uMatSpecular;

// D3D9: Ambient + Diffuse with material source = vertex colour; specular returned separately.
// Returns the light amount (ambient + diffuse, unclamped); ffLight multiplies by the paint.
vec3 ffLightRaw(vec3 P, vec3 N, out vec3 spec) {
  vec3 V = uLocalViewer > 0.5 ? normalize(cameraPosition - P) : uViewDir;
  vec3 amb = uGlobalAmbient + mix(uGroundAmbient, uSkyAmbient, N.y * 0.5 + 0.5);
  vec3 diff = vec3(0.0);
  spec = vec3(0.0);
  for (int i = 0; i < MAX_LIGHTS; i++) {
    if (i >= uNumLights) break;
    vec3 L;
    float att = 1.0;
    if (uLightPos[i].w == 0.0) {
      L = uLightPos[i].xyz;
    } else {
      vec3 d = uLightPos[i].xyz - P;
      float dist = length(d);
      L = d / max(dist, 1e-4);
      vec4 a = uLightAtten[i];
      att = dist > a.w ? 0.0 : 1.0 / (a.x + a.y * dist + a.z * dist * dist);
    }
    float nl = max(dot(N, L), 0.0);
    diff += uLightDiffuse[i] * nl * att;
    if (uSpecEnable > 0.5 && nl > 0.0) {
      vec3 H = normalize(L + V);
      spec += uLightSpecular[i] * pow(max(dot(N, H), 0.0), uPower) * att;
    }
  }
  spec = clamp(uMatSpecular * spec, 0.0, 1.0);
  return amb + diff;
}

vec3 ffLight(vec3 P, vec3 N, vec3 paint, out vec3 spec) {
  return clamp(paint * ffLightRaw(P, N, spec), 0.0, 1.0);
}
`;

const VERT = /* glsl */ `
${LIGHTING_GLSL}
uniform vec4 uFog;
uniform float uVertexFog;
uniform float uPerPixel;
uniform float uSideGradient;

in vec4 aColor;     // paint rgb (sRGB 0..1) + opacity
in float aSurface;  // surface texture layer
in vec4 aFaceUV;    // face-local coords (stud units) xy, face size zw (0 = no bevel)
in vec3 aTangent;   // world direction of the face's u axis
in vec3 aDecal;     // decal uv + enable flag (z > 0.5): face and torso prints on characters
in vec4 aFx;        // special bricks: effect code, parameter, glow, top flag (world/specials.ts fxOf)
uniform float uTime;

out vec4 vDiffuse;
out vec3 vSpecular;
out vec3 vWorld;
out vec3 vNormal;
out vec3 vPaint;
out vec4 vFaceUV;
out vec3 vTangent;
out vec3 vDecal;
out vec3 vLight;
out float vVertFog;
flat out float vSurface;
flat out vec4 vFx;

float fogFactor(float d) {
  int mode = int(uFog.w + 0.5);
  if (mode == 1) return clamp((uFog.y - d) / (uFog.y - uFog.x), 0.0, 1.0);
  if (mode == 2) return exp(-d * uFog.z);
  if (mode == 3) return exp(-pow(d * uFog.z, 2.0));
  return 1.0;
}

void main() {
  vec4 local = vec4(position, 1.0);
  mat3 nmat = mat3(modelMatrix);
  vec3 paint = aColor.rgb;
  float alpha = aColor.a;
#ifdef USE_INSTANCING
  local = instanceMatrix * local;
  nmat = nmat * mat3(instanceMatrix);
  alpha = 1.0;
#endif
#ifdef USE_INSTANCING_COLOR
  paint = instanceColor;
#endif
  vec4 world = modelMatrix * local;
  vec3 N = normalize(nmat * normal);

  // "undulo": lava and water tops heave. The surface only dips (never rises above the brick), so
  // it cannot poke through bricks above; the side faces' top edges follow it.
  float code = floor(aFx.x + 0.5);
  if ((code == 1.0 || code == 2.0) && aFx.y > 0.0 && aFx.w > 0.5) {
    float sp = code == 1.0 ? 0.55 : 1.0;
    float ax = world.x * 0.9 + uTime * 1.7 * sp;
    float az = world.z * 0.7 - uTime * 1.3 * sp;
    float w1 = sin(ax) * cos(az);
    float w2 = sin(world.x * 0.37 - world.z * 0.53 + uTime * 0.9 * sp);
    float h = 0.5 * (0.7 * w1 + 0.3 * w2 - 1.0);
    world.y += aFx.y * h;
    if (N.y > 0.5) {
      float dx = aFx.y * 0.5 * (0.7 * 0.9 * cos(ax) * cos(az) + 0.3 * 0.37 * cos(world.x * 0.37 - world.z * 0.53 + uTime * 0.9 * sp));
      float dz = aFx.y * 0.5 * (-0.7 * 0.7 * sin(ax) * sin(az) - 0.3 * 0.53 * cos(world.x * 0.37 - world.z * 0.53 + uTime * 0.9 * sp));
      N = normalize(vec3(-dx, 1.0, -dz));
    }
  }
  vFx = aFx;

  // "Torque'05" look: vertical gradient on side faces (lighter at the top of each face).
  if (uSideGradient > 0.5 && abs(N.y) < 0.5 && aFaceUV.w > 0.0) {
    paint *= mix(0.82, 1.05, clamp(aFaceUV.y / aFaceUV.w, 0.0, 1.0));
  }

  vec3 spec;
  vec3 light = ffLightRaw(world.xyz, N, spec);
  vec3 diffuse = uPerPixel > 0.5 ? paint : clamp(paint * light, 0.0, 1.0);
  if (uPerPixel > 0.5) spec = vec3(0.0);
  vLight = light;
  vDecal = aDecal;

  vDiffuse = vec4(diffuse, alpha);
  vSpecular = spec;
  vWorld = world.xyz;
  vNormal = N;
  vPaint = paint;
  vFaceUV = aFaceUV;
  vTangent = nmat * aTangent;
  vSurface = aSurface;
  vVertFog = fogFactor(distance(world.xyz, cameraPosition));
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const FRAG = /* glsl */ `
precision highp sampler2DArray;
${LIGHTING_GLSL}
uniform sampler2DArray uSurfaceTex;
uniform vec4 uFog;
uniform float uVertexFog;
uniform float uPerPixel;
uniform vec3 uFogColor;
uniform vec4 uStudNear;
uniform float uBevel;
uniform float uDither16;
uniform vec4 uTint;
uniform float uAlphaMul;
uniform float uShadowOn;
uniform highp sampler2DShadow uShadowMapNear;
uniform mat4 uShadowMatrixNear;
uniform highp sampler2DShadow uShadowMapFar;
uniform mat4 uShadowMatrixFar;
uniform vec3 uShadowColor;

in vec4 vDiffuse;
in vec3 vSpecular;
in vec3 vWorld;
in vec3 vNormal;
in vec3 vPaint;
in vec4 vFaceUV;
in vec3 vTangent;
in vec3 vDecal;
in vec3 vLight;
in float vVertFog;
flat in float vSurface;
flat in vec4 vFx;
uniform float uTime;
uniform float uPlayMode;
uniform sampler2D uDecal;
uniform float uHasDecal;
layout(location = 0) out highp vec4 outColor;

float bayer4(vec2 p) {
  ivec2 i = ivec2(mod(p, 4.0));
  int idx = i.x + i.y * 4;
  int m[16] = int[16](0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5);
  return (float(m[idx]) + 0.5) / 16.0;
}

float fogFactor(float d) {
  int mode = int(uFog.w + 0.5);
  if (mode == 1) return clamp((uFog.y - d) / (uFog.y - uFog.x), 0.0, 1.0);
  if (mode == 2) return exp(-d * uFog.z);
  if (mode == 3) return exp(-pow(d * uFog.z, 2.0));
  return 1.0;
}

// ---- special bricks: procedural, chunky (8 texels per stud) like period textures
float fxHash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float fxNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(fxHash(i), fxHash(i + vec2(1.0, 0.0)), u.x), mix(fxHash(i + vec2(0.0, 1.0)), fxHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fxFbm(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    s += a * fxNoise(p);
    p = p * 2.03 + vec2(17.1, 9.2);
    a *= 0.5;
  }
  return s;
}
/** Planar coordinates for a face (top: xz, sides: along the face), snapped to 1/8 stud texels. */
vec2 fxPlane(vec3 N) {
  vec2 p = abs(N.y) > 0.5 ? vWorld.xz : abs(N.x) > 0.5 ? vec2(vWorld.z, vWorld.y) : vec2(vWorld.x, vWorld.y);
  return floor(p * 8.0) / 8.0;
}
float octDist(vec2 p) {
  p = abs(p);
  return max(max(p.x, p.y), (p.x + p.y) * 0.70710678);
}
vec3 teamRgb(float i) {
  if (i < 0.5) return vec3(0.16, 0.17, 0.2);
  if (i < 1.5) return vec3(0.9, 0.12, 0.08);
  if (i < 2.5) return vec3(0.1, 0.35, 0.95);
  if (i < 3.5) return vec3(0.12, 0.75, 0.2);
  return vec3(1.0, 0.85, 0.1);
}

// 1 = lit by the sun, 0 = in shadow. Light 0 is always the sun (directional).
float sunVisibility(vec3 N) {
  if (uShadowOn < 0.5) return 1.0;
  if (dot(N, uLightPos[0].xyz) <= 0.0) return 0.0;      // facing away: inside its own volume
  vec4 w = vec4(vWorld + N * 0.02, 1.0);
  vec4 p = uShadowMatrixNear * w;                        // fine cascade first
  if (p.x > 0.01 && p.x < 0.99 && p.y > 0.01 && p.y < 0.99 && p.z < 1.0)
    return texture(uShadowMapNear, vec3(p.xy, p.z - 0.0001));
  p = uShadowMatrixFar * w;
  if (p.x <= 0.0 || p.x >= 1.0 || p.y <= 0.0 || p.y >= 1.0 || p.z >= 1.0) return 1.0;
  return texture(uShadowMapFar, vec3(p.xy, p.z - 0.0002));
}

void main() {
  vec4 diffuse = vDiffuse;
  vec3 spec = vSpecular;
  vec3 light = vLight;
  if (uPerPixel > 0.5) {
    light = ffLightRaw(vWorld, normalize(vNormal), spec);
    diffuse.rgb = clamp(vPaint * light, 0.0, 1.0);
  }

  // Near the camera, top-face texture studs hand over to real 3D octagonal studs.
  float layer = vSurface;
  if (layer == 1.0 && uStudNear.w > 0.0) {
    float d = distance(vWorld, uStudNear.xyz);
    float t = clamp((uStudNear.w - d) / 2.0, 0.0, 1.0);
    if (bayer4(gl_FragCoord.xy) < t) layer = 0.0;
  }

  // Soft bevels: within uBevel of a face edge, tilt the normal outward (up to 45 degrees at the
  // very edge, rounded profile) and add the lighting difference. Main faces keep their Gouraud look.
  if (uBevel > 0.0 && vFaceUV.z > 0.0 && dot(vTangent, vTangent) > 0.5) {
    vec3 N = normalize(vNormal);
    vec3 T = normalize(vTangent);
    vec3 B = cross(N, T);                       // the face's v axis (u x v = n)
    vec2 f = vFaceUV.xy;
    vec2 sz = vFaceUV.zw;
    float w = min(uBevel, 0.5 * min(sz.x, sz.y));
    vec3 tilt = vec3(0.0);
    tilt -= T * smoothstep(w, 0.0, f.x);
    tilt += T * smoothstep(w, 0.0, sz.x - f.x);
    tilt -= B * smoothstep(w, 0.0, f.y);
    tilt += B * smoothstep(w, 0.0, sz.y - f.y);
    if (dot(tilt, tilt) > 0.0) {
      vec3 Nb = normalize(N + tilt);
      vec3 sFlat, sBent;
      vec3 dFlat = ffLight(vWorld, N, vPaint, sFlat);
      vec3 dBent = ffLight(vWorld, Nb, vPaint, sBent);
      diffuse.rgb = clamp(diffuse.rgb + dBent - dFlat, 0.0, 1.0);
      spec = clamp(spec + sBent - sFlat, 0.0, 1.0);
    }
  }

  vec3 tex = texture(uSurfaceTex, vec3(vFaceUV.xy, min(layer, 7.0))).rgb * 2.0;   // D3DTOP_MODULATE2X
  vec3 c = diffuse.rgb * tex;

  // printed decal (faces, torso prints): replaces the paint and is lit the same way
  if (uHasDecal > 0.5 && vDecal.z > 0.5) {
    vec4 dc = texture(uDecal, vDecal.xy);
    c = mix(c, clamp(dc.rgb * light, 0.0, 1.0), dc.a);
  }

  // special bricks (code in vFx.x, see world/specials.ts fxOf)
  float code = floor(vFx.x + 0.5);
  float alphaFx = 1.0;
  if (code > 0.5) {
    vec3 N = normalize(vNormal);
    bool top = N.y > 0.5;
    vec2 fc = vFaceUV.xy - vFaceUV.zw * 0.5;                 // face coords from the face centre
    float fr = max(0.5 * min(vFaceUV.z, vFaceUV.w), 0.5);    // half the shorter side
    if (code == 1.0) {
      // lava: slow churning heat, dark crust breaking over bright cracks; the paint shifts the hue
      vec2 p = fxPlane(N) * 0.45;
      float t = uTime;
      vec2 q = vec2(fxFbm(p + vec2(0.0, t * 0.11)), fxFbm(p + vec2(5.2, 1.3) - vec2(t * 0.09, 0.0)));
      float heat = fxFbm(p * 1.3 + 2.2 * q + vec2(t * 0.05));
      heat = clamp((heat - 0.28) * 2.1, 0.0, 1.0);
      heat = floor(heat * 7.0 + 0.5) / 7.0;                  // a few hard steps, period palette
      vec3 ramp = mix(vec3(0.32, 0.03, 0.0), vec3(0.85, 0.22, 0.02), smoothstep(0.0, 0.45, heat));
      ramp = mix(ramp, vec3(1.0, 0.62, 0.08), smoothstep(0.4, 0.8, heat));
      ramp = mix(ramp, vec3(1.0, 0.95, 0.6), smoothstep(0.82, 1.0, heat));
      ramp = clamp(ramp * (vPaint / vec3(0.855, 0.522, 0.255)), 0.0, 1.0);
      c = mix(clamp(ramp * light, 0.0, 1.0), ramp, vFx.z);
      spec *= 0.35;
    } else if (code == 2.0) {
      // water: drifting ripple highlights on top, faint caustic shimmer on the sides
      vec2 p = fxPlane(N);
      float t = uTime;
      float r = sin(dot(p, vec2(1.3, 0.7)) * 1.6 + t * 1.8) * sin(dot(p, vec2(-0.6, 1.1)) * 1.9 - t * 1.4);
      float n = fxNoise(p * 0.8 + vec2(t * 0.3, -t * 0.2));
      float hl = smoothstep(0.55, 0.95, r * 0.7 + n * 0.5);
      c = c * (top ? 0.95 : 0.85) + hl * (top ? 0.28 : 0.1);
    } else if (code == 3.0) {
      // teleporter: a spinning swirl of rings on the top, glowing edges elsewhere
      float d = length(fc) / fr;
      float a = atan(fc.y, fc.x);
      float sw = sin(d * 11.0 - uTime * 5.0 + a * 3.0);
      float ring = top ? smoothstep(0.2, 0.9, sw) * (1.0 - smoothstep(0.85, 1.0, d)) : 0.35;
      vec3 glowC = mix(vPaint, vec3(1.0), 0.45);
      c = mix(c, glowC, clamp(ring * 0.85 + 0.15, 0.0, 1.0) * vFx.z / 0.7);
      if (uPlayMode > 0.5 && vFx.y < 0.5) alphaFx = 0.18;
    } else if (code == 4.0) {
      // jump pad: octagon rings rushing outward on top
      float d = octDist(fc) / fr;
      float ring = top ? step(0.5, fract(d * 3.0 - uTime * 1.6)) * step(d, 0.92) * step(0.12, d) : 0.0;
      vec3 glowC = clamp(vPaint * 1.25 + 0.15, 0.0, 1.0);
      c = mix(c, glowC, ring * 0.75);
      c = mix(c, vPaint, vFx.z * 0.25);
    } else if (code == 5.0) {
      // spawn: an octagon ring and centre dot in the team colour on the top
      if (top) {
        float d = octDist(fc) / fr;
        float m = (step(0.52, d) - step(0.72, d)) + (1.0 - step(0.2, d));
        float pulse = 0.85 + 0.15 * sin(uTime * 3.0);
        vec3 tc = teamRgb(vFx.y);
        c = mix(c, mix(clamp(tc * light, 0.0, 1.0), tc * pulse, vFx.z + 0.3), m);
      }
    } else if (code == 6.0) {
      // editor-only marker (NPC spawners, waypoints): gone while playing
      if (uPlayMode > 0.5) discard;
    }
  }

  c += spec;                                                        // specular after texture
  c = mix(c * uShadowColor, c, sunVisibility(normalize(vNormal))); // modulative shadow
  if (vSurface > 14.5) c = vPaint;                                  // fullbright (beam blades, lamps)
  c = mix(c, uTint.rgb, uTint.a);
  float fog = uVertexFog > 0.5 ? vVertFog : fogFactor(distance(vWorld, cameraPosition));
  c = mix(uFogColor, c, fog);

  if (uDither16 > 0.5) {
    vec3 q = vec3(31.0, 63.0, 31.0);
    c = floor(c * q + bayer4(gl_FragCoord.xy)) / q;
  }
  outColor = vec4(c, diffuse.a * uAlphaMul * alphaFx);
}
`;

export function createFFMaterial(shared: SharedUniforms, opts: { transparent?: boolean } = {}) {
  const mat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: shared,
    vertexShader: VERT,
    fragmentShader: FRAG,
    transparent: !!opts.transparent,
    depthWrite: !opts.transparent,
    side: THREE.FrontSide,
  });
  return mat;
}
