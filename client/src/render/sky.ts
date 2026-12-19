/**
 * PLACEHOLDER procedural sky until Sky Lab cube maps exist (docs/PLAN.md §9).
 * Gradient dome + horizon haze band + sun/moon disc with glow + optional star field.
 * The colours come from the active environment (environments.ts). Our own maths; no game images.
 */
import * as THREE from 'three';

export interface SkyStyle {
  zenith: THREE.Color;
  horizon: THREE.Color;
  /** Warm band just above the horizon; strongest toward the sun's side. */
  haze: THREE.Color;
  hazeAmount: number;
  below: THREE.Color;
  /** Disc colour: the sun by day, the moon by night. */
  discColor: THREE.Color;
  /** Angular radius of the disc in degrees. */
  discSize: number;
  /** Strength of the soft glow around the disc. */
  glow: number;
  /** 0..1 star field density/brightness. */
  stars: number;
  /** Cloud layer: 0 = none, 1 = overcast. */
  cloudCover: number;
  cloudColor: THREE.Color;
  /** Colour of the cloud undersides / thick parts. */
  cloudShade: THREE.Color;
}

export function createSky(sunDir: THREE.Vector3) {
  const uniforms = {
    uZenith: { value: new THREE.Color() },
    uHorizon: { value: new THREE.Color() },
    uHaze: { value: new THREE.Color() },
    uHazeAmount: { value: 0 },
    uBelow: { value: new THREE.Color() },
    uSunDir: { value: sunDir },
    uDiscColor: { value: new THREE.Color() },
    uDiscCos: { value: Math.cos(THREE.MathUtils.degToRad(1.5)) },
    uGlow: { value: 1 },
    uStars: { value: 0 },
    uCloudCover: { value: 0 },
    uCloudColor: { value: new THREE.Color() },
    uCloudShade: { value: new THREE.Color() },
  };
  const mat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    vertexShader: /* glsl */ `
      out vec3 vDir;
      void main() {
        vDir = position;
        vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0);
        gl_Position = p.xyww;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uZenith, uHorizon, uHaze, uBelow, uSunDir, uDiscColor;
      uniform float uHazeAmount, uDiscCos, uGlow, uStars, uCloudCover;
      uniform vec3 uCloudColor, uCloudShade;
      in vec3 vDir;
      layout(location = 0) out highp vec4 outColor;

      float hash(vec3 p) {
        p = fract(p * 0.3183099 + 0.1);
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }

      float vhash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
      }
      float vnoise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(vhash(i), vhash(i + vec2(1, 0)), f.x), mix(vhash(i + vec2(0, 1)), vhash(i + vec2(1, 1)), f.x), f.y);
      }
      float fbm(vec2 p) {
        float a = 0.5, s = 0.0;
        for (int i = 0; i < 5; i++) { s += a * vnoise(p); p = p * 2.03 + vec2(17.1, 9.3); a *= 0.5; }
        return s;
      }

      void main() {
        vec3 d = normalize(vDir);
        vec3 sd = normalize(uSunDir);
        float h = d.y;
        vec3 c;
        if (h >= 0.0) {
          c = mix(uHorizon, uZenith, pow(h, 0.6));
          float side = 0.55 + 0.45 * max(dot(normalize(vec3(d.x, 0.0, d.z) + 1e-5), normalize(vec3(sd.x, 0.0, sd.z) + 1e-5)), 0.0);
          float band = exp(-h * 9.0) * uHazeAmount * side;
          c = mix(c, uHaze, clamp(band, 0.0, 1.0));
          if (uCloudCover > 0.0) {
            // streaky cloud deck: project onto a plane above the camera, stretch along one axis
            vec2 q = d.xz / (h + 0.12) * 1.6;
            q *= vec2(0.55, 1.6);
            float n = fbm(q + vec2(3.7, 1.2));
            float t = smoothstep(1.0 - uCloudCover - 0.05, 1.0 - uCloudCover + 0.35, n);
            // thickness shading: offset sample toward the sun gives a lit edge
            float n2 = fbm(q + vec2(3.7, 1.2) - normalize(sd.xz + 1e-5) * 0.12);
            vec3 cc = mix(uCloudShade, uCloudColor, clamp(0.55 + (n - n2) * 4.0, 0.0, 1.0));
            c = mix(c, cc, t * smoothstep(0.0, 0.12, h));
          }
          if (uStars > 0.0) {
            vec3 cell = floor(d * 260.0);
            float r = hash(cell);
            if (r > 1.0 - 0.004 * uStars) c += vec3(0.75 + 0.25 * fract(r * 91.0)) * smoothstep(0.0, 0.25, h);
          }
        } else {
          c = mix(uHorizon, uBelow, clamp(-h * 4.0, 0.0, 1.0));
        }
        float s = max(dot(d, sd), 0.0);
        float disc = smoothstep(uDiscCos - 0.00015, uDiscCos + 0.00015, s);
        c = mix(c, uDiscColor, disc);
        c += uDiscColor * uGlow * (pow(s, 64.0) * 0.35 + pow(s, 8.0) * 0.06);
        outColor = vec4(clamp(c, 0.0, 1.0), 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(10, 48, 24), mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1000;

  function setStyle(s: SkyStyle) {
    uniforms.uZenith.value.copy(s.zenith);
    uniforms.uHorizon.value.copy(s.horizon);
    uniforms.uHaze.value.copy(s.haze);
    uniforms.uHazeAmount.value = s.hazeAmount;
    uniforms.uBelow.value.copy(s.below);
    uniforms.uDiscColor.value.copy(s.discColor);
    uniforms.uDiscCos.value = Math.cos(THREE.MathUtils.degToRad(s.discSize));
    uniforms.uGlow.value = s.glow;
    uniforms.uStars.value = s.stars;
    uniforms.uCloudCover.value = s.cloudCover;
    uniforms.uCloudColor.value.copy(s.cloudColor);
    uniforms.uCloudShade.value.copy(s.cloudShade);
  }
  return { mesh, uniforms, setStyle };
}
