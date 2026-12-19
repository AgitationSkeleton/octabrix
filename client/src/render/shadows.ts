/**
 * Hard sun shadows that imitate 2008-era modulative stencil shadows:
 *  - razor-sharp edges (no filtering),
 *  - anything in shadow is multiplied by the shadow colour (ambient and specular included),
 *  - faces turned away from the sun count as shadowed too (they sit inside their own volume).
 *
 * Done with a shadow map instead of stencil volumes: one orthographic depth map from the sun,
 * following the camera and snapped to whole texels so edges don't shimmer. Casters are objects on
 * layer SHADOW_LAYER. Two of these are used as cascades: a fine one near the camera and a
 * coarse one further out. Back faces are rendered into the map, which removes acne on lit faces; the
 * "facing away" rule handles the back faces themselves.
 */
import * as THREE from 'three';

export const SHADOW_LAYER = 1;

export class SunShadows {
  readonly target: THREE.WebGLRenderTarget;
  readonly camera: THREE.OrthographicCamera;
  readonly matrix = new THREE.Matrix4();
  private depthMat: THREE.MeshDepthMaterial;
  private texel: number;

  constructor(
    renderer: THREE.WebGLRenderer,
    readonly halfSize = 72,
    size = 4096,
  ) {
    const max = renderer.capabilities.maxTextureSize;
    const res = Math.min(size, max);
    this.texel = (2 * halfSize) / res;
    const depth = new THREE.DepthTexture(res, res, THREE.UnsignedIntType);
    // hardware depth compare: 2x2 compare-then-filter gives a one-texel ramp, so edges look
    // straight and hard (like stencil shadows) instead of stair-stepped
    depth.compareFunction = THREE.LessEqualCompare;
    depth.minFilter = THREE.LinearFilter;
    depth.magFilter = THREE.LinearFilter;
    this.target = new THREE.WebGLRenderTarget(res, res, { depthTexture: depth, depthBuffer: true });
    this.target.texture.minFilter = THREE.NearestFilter;
    this.target.texture.magFilter = THREE.NearestFilter;
    this.camera = new THREE.OrthographicCamera(-halfSize, halfSize, halfSize, -halfSize, 1, 800);
    this.camera.layers.set(SHADOW_LAYER);
    this.depthMat = new THREE.MeshDepthMaterial({ side: THREE.BackSide });
  }

  get depthTexture() {
    return this.target.depthTexture!;
  }

  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, sunDir: THREE.Vector3, focus: THREE.Vector3) {
    const cam = this.camera;
    // light-space basis
    const fwd = sunDir.clone().normalize().negate();
    const up = Math.abs(fwd.y) > 0.99 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    const right = new THREE.Vector3().crossVectors(fwd, up).normalize();
    const camUp = new THREE.Vector3().crossVectors(right, fwd).normalize();
    // snap the focus to whole texels in light space so shadow edges stay put while moving
    const r = Math.round(focus.dot(right) / this.texel) * this.texel;
    const u = Math.round(focus.dot(camUp) / this.texel) * this.texel;
    const f = focus.dot(fwd);
    const center = right.clone().multiplyScalar(r).addScaledVector(camUp, u).addScaledVector(fwd, f);
    cam.position.copy(center).addScaledVector(fwd, -400);
    cam.up.copy(camUp);
    cam.lookAt(center);
    cam.updateMatrixWorld();
    cam.updateProjectionMatrix();

    // world -> [0,1] shadow texture coordinates and depth
    this.matrix
      .set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
      .multiply(cam.projectionMatrix)
      .multiply(cam.matrixWorldInverse);

    const prevTarget = renderer.getRenderTarget();
    const prevOverride = scene.overrideMaterial;
    const prevBg = scene.background;
    scene.overrideMaterial = this.depthMat;
    scene.background = null;
    renderer.setRenderTarget(this.target);
    renderer.clear(true, true, false);
    renderer.render(scene, cam);
    renderer.setRenderTarget(prevTarget);
    scene.overrideMaterial = prevOverride;
    scene.background = prevBg;
  }
}
