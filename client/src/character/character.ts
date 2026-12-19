/**
 * A figure in the scene: joints, part meshes, face and torso decals, hat and tool.
 *
 *   root (feet at y = 0, facing +Z; the controller moves and turns this)
 *    └ body (animation offset / flips; see animation.ts)
 *    ├ torso, hips
 *    ├ neck  → head, hat
 *    ├ leftShoulder / rightShoulder → arm (the spec's handedness picks the hand holding the tool)
 *    └ leftHip / rightHip → leg
 */
import * as THREE from 'three';
import { createFFMaterial, SharedUniforms } from '../render/ffMaterial';
import { SHADOW_LAYER } from '../render/shadows';
import { AccessoryBuildOptions, BodyPart, FACE_TEX, TORSO_TEX_H, TORSO_TEX_W } from './catalog';
import { HAND, HEAD_H, JOINTS, buildBodyPart } from './body';
import { CharacterSpec } from './spec';
import type { RGB } from './geometry';
import { accessoryById, faceById, printById } from './registry';
import { applyPose, restPose } from './animation';

function canvasTexture(w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  draw(ctx);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace; // gamma-space maths, like the rest of the renderer
  t.anisotropy = 4;
  t.flipY = true;
  return t;
}

export function faceTexture(id: string, inverted: boolean) {
  return canvasTexture(FACE_TEX, FACE_TEX, (ctx) => faceById(id).draw(ctx, FACE_TEX, { inverted }));
}

export function printTexture(id: string | null) {
  const p = printById(id);
  return canvasTexture(TORSO_TEX_W, TORSO_TEX_H, (ctx) => p?.draw(ctx, TORSO_TEX_W, TORSO_TEX_H));
}

/** Temporary colours over the saved outfit (team uniforms): body parts and the weapon colour. */
export type ColorOverride = Partial<Record<BodyPart, RGB>> & { weapon?: RGB };

/**
 * Materials shared by many figures (NPC crowds): one body and one see-through material for all,
 * and one face / torso decal material per (face, contrast, print). Figures built with a pool never
 * dispose its materials; call pool.dispose() when the whole crowd goes.
 */
export class FigureMaterialPool {
  readonly body: THREE.ShaderMaterial;
  readonly alpha: THREE.ShaderMaterial;
  private decals = new Map<string, { face: THREE.ShaderMaterial; torso: THREE.ShaderMaterial }>();

  constructor(private shared: SharedUniforms) {
    this.body = createFFMaterial(shared);
    this.alpha = createFFMaterial(shared, { transparent: true });
  }

  decalMats(spec: CharacterSpec) {
    const key = `${spec.face}|${spec.faceInverted ? 1 : 0}|${spec.torsoPrint ?? ''}`;
    let m = this.decals.get(key);
    if (!m) {
      const face = createFFMaterial({ ...this.shared, uDecal: { value: faceTexture(spec.face, spec.faceInverted) }, uHasDecal: { value: 1 } });
      const torso = createFFMaterial({ ...this.shared, uDecal: { value: printTexture(spec.torsoPrint) }, uHasDecal: { value: spec.torsoPrint ? 1 : 0 } });
      m = { face, torso };
      this.decals.set(key, m);
    }
    return m;
  }

  /** Number of distinct decal material pairs (tests). */
  get decalCount() {
    return this.decals.size;
  }

  dispose() {
    for (const { face, torso } of this.decals.values())
      for (const mat of [face, torso]) {
        (mat.uniforms.uDecal?.value as THREE.Texture | null)?.dispose?.();
        mat.dispose();
      }
    this.decals.clear();
    this.body.dispose();
    this.alpha.dispose();
  }
}

export class Character {
  readonly root = new THREE.Group();
  /** Everything visible hangs here, so animation can flip and offset the body inside root. */
  readonly body = new THREE.Group();
  readonly joints = {
    neck: new THREE.Group(),
    leftShoulder: new THREE.Group(),
    rightShoulder: new THREE.Group(),
    leftHip: new THREE.Group(),
    rightHip: new THREE.Group(),
  };
  private bodyMat: THREE.ShaderMaterial;
  private alphaMat: THREE.ShaderMaterial;
  private faceMat: THREE.ShaderMaterial;
  private torsoMat: THREE.ShaderMaterial;
  private owned: THREE.Mesh[] = [];
  /** The seven body part meshes (torso, hips, head, arms, legs), rebuilt by setSpec. */
  partMeshes: THREE.Mesh[] = [];
  private glowMat: THREE.MeshBasicMaterial | null = null;
  private handOwned: THREE.Mesh[] = [];
  /** The grip on the tool arm; held tools hang here. */
  readonly hand = new THREE.Group();
  /** Tool shown instead of spec.tool (play-mode hotbar); undefined = use the spec. */
  private heldOverride: string | null | undefined = undefined;
  /** Double saber: whether the second blade is lit (play mode toggles it). */
  private secondBlade = true;
  spec!: CharacterSpec;
  /** Colours shown instead of the spec's (team uniforms); the saved spec is left alone. */
  private colorOverride: ColorOverride | null = null;
  /** Render settings for accessories (3D studs, bevels); change with setOptions(). */
  options: AccessoryBuildOptions = { studs3d: false, bevels: true };
  /** See-through amount of the whole figure (1 = solid), the materials' uAlphaMul; setFade(). */
  private fadeU = { value: 1 };
  private fadeMode: 'opaque' | 'fade' | 'hidden' = 'opaque';
  /** Depth-only pass drawn just before a faded figure, so only its front-most surface shows. */
  private prepassMat: THREE.ShaderMaterial | null = null;

  constructor(
    shared: SharedUniforms,
    spec: CharacterSpec,
    /** Shared materials (NPC crowds); without one the figure owns its materials. */
    private pool?: FigureMaterialPool,
  ) {
    if (pool) {
      this.bodyMat = pool.body;
      this.alphaMat = pool.alpha;
      this.faceMat = this.torsoMat = pool.body; // replaced by setSpec
    } else {
      // an own uAlphaMul, so the figure can fade (setFade) without touching the world
      const u = { ...shared, uAlphaMul: this.fadeU };
      this.bodyMat = createFFMaterial(u);
      this.alphaMat = createFFMaterial(u, { transparent: true });
      this.faceMat = createFFMaterial({ ...u, uDecal: { value: null }, uHasDecal: { value: 1 } });
      this.torsoMat = createFFMaterial({ ...u, uDecal: { value: null }, uHasDecal: { value: 1 } });
      this.prepassMat = createFFMaterial(u, { transparent: true });
      this.prepassMat.depthWrite = true;
      this.prepassMat.colorWrite = false;
    }
    this.root.add(this.body);
    for (const [k, g] of Object.entries(this.joints)) {
      g.position.copy(JOINTS[k as keyof typeof JOINTS]);
      this.body.add(g);
    }
    this.hand.position.copy(HAND);
    this.setSpec(spec);
  }

  /** Rebuild if the render settings that affect accessories changed. */
  setOptions(o: AccessoryBuildOptions) {
    if (o.studs3d === this.options.studs3d && o.bevels === this.options.bevels) return;
    this.options = { ...o };
    this.setSpec(this.spec);
  }

  /**
   * Glowing outline around each body part (spawn protection). `strength` 0 removes it; any other
   * value sets the glow's brightness, and `hue` (0..1) its colour (call every frame to animate it).
   */
  setGlow(strength: number, hue = 0.53) {
    if (strength <= 0) {
      if (!this.glowMat) return;
      for (const m of this.partMeshes) for (const c of [...m.children]) if (c.userData.glow) c.removeFromParent();
      this.glowMat.dispose();
      this.glowMat = null;
      return;
    }
    if (!this.glowMat) {
      this.glowMat = new THREE.MeshBasicMaterial({ color: 0x8fe6ff, side: THREE.BackSide, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
      this.addGlow();
    }
    this.glowMat.opacity = Math.min(1, strength) * this.fadeU.value;
    this.glowMat.color.setHSL(hue % 1, 1, 0.6);
  }

  /** A slightly larger back-faced copy of each part: a constant-width shell around it. */
  private addGlow() {
    const OFF = 0.09;
    for (const m of this.partMeshes) {
      m.geometry.computeBoundingBox();
      const b = m.geometry.boundingBox!;
      const size = b.getSize(new THREE.Vector3());
      const c = b.getCenter(new THREE.Vector3());
      const shell = new THREE.Mesh(m.geometry, this.glowMat!);
      shell.userData.glow = true;
      shell.scale.set((size.x + 2 * OFF) / size.x, (size.y + 2 * OFF) / size.y, (size.z + 2 * OFF) / size.z);
      shell.position.copy(c).multiply(new THREE.Vector3(1, 1, 1).sub(shell.scale)); // scale about the part's centre
      shell.renderOrder = 1;
      m.add(shell);
    }
    this.applyFade();
  }

  /**
   * Fade the whole figure (parts, face and torso decals, hat, held tool, glow): 1 = solid,
   * 0 = gone from view. Used for the player's own figure when the camera comes close
   * (play/camView.ts). Figures sharing a material pool (NPCs) ignore it.
   *
   * While see-through, every part draws after the world's transparent bricks: first a depth-only
   * pass, then the colour with the same depth, so only the figure's front-most surface shows (no
   * arm seen through the torso). At 0 the figure leaves the main view but stays in the shadow
   * pass: it keeps its shadow (also in first person, where it is hidden the same way).
   */
  setFade(alpha: number) {
    if (this.pool) return;
    const a = Math.min(1, Math.max(0, alpha));
    this.fadeU.value = a; // the glow follows on its next setGlow (every frame while it shows)
    const mode = a <= 0.02 ? 'hidden' : a >= 0.995 ? 'opaque' : 'fade';
    if (mode === this.fadeMode) return;
    this.fadeMode = mode;
    this.applyFade();
  }

  /** The figure's fade (1 = solid). */
  get fade(): number {
    return this.fadeU.value;
  }

  /** Whether the double saber's second blade is lit. */
  get secondBladeLit(): boolean {
    return this.secondBlade;
  }

  /** Put every mesh of the figure in the current fade mode (after any rebuild too). */
  private applyFade() {
    if (this.pool) return;
    const faded = this.fadeMode === 'fade';
    const hidden = this.fadeMode === 'hidden';
    for (const m of [this.bodyMat, this.faceMat, this.torsoMat])
      if (m.transparent !== faded) {
        m.transparent = faded;
        m.needsUpdate = true;
      }
    const meshes: THREE.Mesh[] = [];
    this.body.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh);
    });
    for (const m of meshes) {
      if (m.userData.prepass) {
        m.visible = faded;
        continue;
      }
      // layer 0 is the main view; the shadow layer stays on
      if (hidden) m.layers.disable(0);
      else m.layers.enable(0);
      if (m.userData.glow) {
        m.renderOrder = faded ? 11 : 1;
        continue;
      }
      m.renderOrder = faded ? 10 : 0;
      if (faded && m.material !== this.alphaMat && !m.userData.hasPrepass && this.prepassMat) {
        const pre = new THREE.Mesh(m.geometry, this.prepassMat);
        pre.userData.prepass = true;
        pre.renderOrder = 9;
        m.userData.hasPrepass = true;
        m.add(pre);
      }
    }
  }

  /** Show other part colours (team uniform) without touching the spec; null = the spec's own. */
  setColorOverride(o: ColorOverride | null) {
    if (JSON.stringify(o) === JSON.stringify(this.colorOverride)) return;
    this.colorOverride = o ? { ...o } : null;
    this.setSpec(this.spec);
  }

  /** The colours shown over the spec (team uniform), or null. */
  get override(): ColorOverride | null {
    return this.colorOverride;
  }

  /** Weapon colour in use (beam blades, blaster bolts, rockets): the override (team) or the spec's. */
  weaponColor(): RGB | null {
    return this.colorOverride?.weapon ?? this.spec.weaponColor ?? null;
  }

  /** The colour a part is drawn in (override or spec). */
  partColor(p: BodyPart): RGB {
    return this.colorOverride?.[p] ?? this.spec.colors[p];
  }

  setSpec(spec: CharacterSpec) {
    this.spec = structuredClone(spec);
    for (const m of this.owned) {
      m.removeFromParent();
      (m as THREE.Mesh).geometry?.dispose?.();
    }
    this.owned = [];
    this.partMeshes = [];

    const add = (parent: THREE.Object3D, g: THREE.BufferGeometry, mat: THREE.Material) => {
      const m = new THREE.Mesh(g, mat);
      m.layers.enable(SHADOW_LAYER);
      parent.add(m);
      this.owned.push(m);
      return m;
    };
    const part = (p: BodyPart) => buildBodyPart(p, this.colorOverride?.[p] ?? spec.colors[p], spec.variants?.[p] ?? 'standard', this.options.studs3d, this.options.bevels);

    if (this.pool) {
      const m = this.pool.decalMats(spec);
      this.faceMat = m.face;
      this.torsoMat = m.torso;
    } else {
      (this.faceMat.uniforms.uDecal.value as THREE.Texture | null)?.dispose();
      (this.torsoMat.uniforms.uDecal.value as THREE.Texture | null)?.dispose();
      this.faceMat.uniforms.uDecal.value = faceTexture(spec.face, spec.faceInverted);
      this.torsoMat.uniforms.uDecal.value = printTexture(spec.torsoPrint);
      this.torsoMat.uniforms.uHasDecal.value = spec.torsoPrint ? 1 : 0;
    }

    this.partMeshes = [
      add(this.body, part('torso'), this.torsoMat),
      add(this.body, part('hips'), this.bodyMat),
      add(this.joints.neck, part('head'), this.faceMat),
      add(this.joints.leftShoulder, part('leftArm'), this.bodyMat),
      add(this.joints.rightShoulder, part('rightArm'), this.bodyMat),
      add(this.joints.leftHip, part('leftLeg'), this.bodyMat),
      add(this.joints.rightHip, part('rightLeg'), this.bodyMat),
    ];
    if (this.glowMat) this.addGlow();

    const hat = accessoryById(spec.hat);
    if (hat) {
      const holder = new THREE.Group();
      holder.position.set(0, HEAD_H, 0); // hat space origin: top centre of the head
      this.joints.neck.add(holder);
      for (const g of hat.build({
        ...this.options,
        primary: spec.hatColor ?? null,
        secondary: spec.hatSecondary ?? null,
        secondaryTransparent: !spec.hatSecondaryOpaque,
      })) add(holder, g, this.isTransparent(g) ? this.alphaMat : this.bodyMat);
      this.owned.push(holder as unknown as THREE.Mesh);
    }

    this.buildHand();
    // static pose (the classic hold when a tool is held); play mode animates over it
    applyPose(this, restPose(spec, this.heldTool));
    this.applyFade();
  }

  /** The tool currently in the hand: the override if set, else the spec's tool. */
  get heldTool(): string | null {
    return this.heldOverride !== undefined ? this.heldOverride : this.spec.tool;
  }

  /**
   * Show a different tool in the hand without touching the saved spec (play-mode hotbar).
   * `undefined` goes back to spec.tool; `null` means empty hands. Rebuilds only the hand.
   */
  setHeldTool(id: string | null | undefined) {
    if (id === this.heldOverride) return;
    this.heldOverride = id;
    this.buildHand();
  }

  /**
   * Light or put out the second blade of the double saber (its +X end in grip space; the first
   * blade, -X, stays lit). Other tools ignore it.
   */
  setSecondBlade(on: boolean) {
    this.secondBlade = on;
    this.applyBlades();
  }

  private applyBlades() {
    const dbl = this.heldTool === 'tool-double-beam-saber';
    const c = new THREE.Vector3();
    for (const m of this.handOwned) {
      if (!dbl) {
        m.visible = true;
        continue;
      }
      if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
      m.geometry.boundingBox!.getCenter(c);
      m.visible = this.secondBlade || c.x < 0.9;
    }
  }

  private buildHand() {
    for (const m of this.handOwned) {
      m.removeFromParent();
      m.geometry?.dispose?.();
    }
    this.handOwned = [];
    const spec = this.spec;
    const toolArm = spec.handedness === 'left' ? this.joints.leftShoulder : this.joints.rightShoulder;
    toolArm.add(this.hand);
    const tool = accessoryById(this.heldTool);
    if (!tool) return;
    for (const g of tool.build({ ...this.options, weaponColor: this.weaponColor() })) {
      const m = new THREE.Mesh(g, this.isTransparent(g) ? this.alphaMat : this.bodyMat);
      m.layers.enable(SHADOW_LAYER);
      this.hand.add(m);
      this.handOwned.push(m);
    }
    this.applyBlades();
    this.applyFade();
  }

  private isTransparent(g: THREE.BufferGeometry) {
    const c = g.getAttribute('aColor');
    return !!c && c.count > 0 && c.getW(0) < 0.99;
  }

  dispose() {
    for (const m of [...this.owned, ...this.handOwned]) {
      m.removeFromParent();
      (m as THREE.Mesh).geometry?.dispose?.();
    }
    this.glowMat?.dispose();
    this.prepassMat?.dispose();
    if (!this.pool)
      for (const mat of [this.bodyMat, this.alphaMat, this.faceMat, this.torsoMat]) {
        (mat.uniforms.uDecal?.value as THREE.Texture | null)?.dispose?.();
        mat.dispose();
      }
    this.root.removeFromParent();
  }
}
