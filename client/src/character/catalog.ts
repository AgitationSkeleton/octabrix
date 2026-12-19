/**
 * Catalog interfaces for character content: faces, torso prints, and accessories (hats, tools).
 *
 * All content is ORIGINAL Octabrix design. Entries may name what they are loosely *inspired by*
 * (a kind of classic toy element, e.g. "pirate captain torso"), but must not copy any real
 * product's artwork, logo, emblem, lettering or exact shape.
 */
import * as THREE from 'three';
import { RGB } from './geometry';

/** Face decal canvas is FACE_TEX x FACE_TEX; it maps onto the head's front (see body.ts). */
export const FACE_TEX = 256;
/** Torso print canvas: TORSO_TEX_W x TORSO_TEX_H, mapped onto the torso front. */
export const TORSO_TEX_W = 256;
export const TORSO_TEX_H = 224;

export interface FaceOptions {
  /** Inverted contrast: light features for dark heads. */
  inverted: boolean;
  /** Leave out the white catch-light dots in the eyes (faces that have them). */
  noShine?: boolean;
}

export interface FaceDesign {
  id: string;
  name: string;
  /** Short note on what kind of classic element it nods to, if any. */
  inspiredBy?: string;
  /**
   * Draw on a transparent FACE_TEX square. The square covers FACE_SPAN x FACE_SPAN studs in the
   * middle of the head front (body.ts); the flat front is about the middle 90%; only the outer rim
   * falls on the small chamfers. Things like hair or a helmet line may run to the edges.
   * Draw ink in `ink(opts)` colours so inverted contrast works.
   */
  draw(ctx: CanvasRenderingContext2D, size: number, opts: FaceOptions): void;
}

export interface TorsoPrint {
  id: string;
  name: string;
  inspiredBy?: string;
  /** Suggested body colours that go with the print (applied when the print is picked). */
  suggested?: Partial<Record<BodyPart, RGB>>;
  /** Draw on a transparent TORSO_TEX_W x TORSO_TEX_H canvas over the torso colour. */
  draw(ctx: CanvasRenderingContext2D, w: number, h: number): void;
}

export type AccessorySlot = 'hat' | 'tool';

/** Render settings that change how some accessories are built. */
export interface AccessoryBuildOptions {
  /** Real 3D studs on accessory parts (hidden when off, like on bricks). */
  studs3d: boolean;
  /** Bevelled edges on brick-like accessory parts. */
  bevels: boolean;
  /** Energy colour for beam blades (and, later, laser bolts); null = each weapon's own colour. */
  weaponColor?: [number, number, number] | null;
  /** Main colour of a hat; null = the hat's default. */
  primary?: [number, number, number] | null;
  /** Secondary colour (e.g. a visor); null = the hat's default. */
  secondary?: [number, number, number] | null;
  /** Whether the secondary part is see-through. */
  secondaryTransparent?: boolean;
}

export interface Accessory {
  id: string;
  name: string;
  slot: AccessorySlot;
  inspiredBy?: string;
  /** Set on held models of building tools (shown in play mode, not offered in the editor). */
  buildTool?: string;
  /**
   * Build the accessory as geometries already prepared with toFF() (geometry.ts). Coordinates:
   *  - hat:  head space. Origin at the CENTRE OF THE TOP of the head; +Y up, +Z = where the face
   *          looks. The head is HEAD_W wide, HEAD_H tall, HEAD_D deep (body.ts), so it occupies
   *          x in [-HEAD_W/2, HEAD_W/2], y in [-HEAD_H, 0], z in [-HEAD_D/2, HEAD_D/2].
   *  - tool: grip space. Origin at the centre of the grip (inside the fist); the handle runs along
   *          Y and the business end points to +Y (as if held upright); +Z faces forward, away
   *          from the holder. The grip is about 0.25 studs inside the end of the arm (the
   *          "fist"): when held, the arm occupies x in [-0.43, 0.43], y in [-0.48, 0.48],
   *          z < 0.25 of grip space, so anything behind z = 0.25 must clear that box.
   * Mark see-through parts with toFF(..., { alpha }) and they are drawn transparent.
   */
  build(opts?: AccessoryBuildOptions): THREE.BufferGeometry[];
  /** Colourable hats: default main colour, and an optional secondary part (name + default). */
  /** transparent: the secondary part is see-through by default and offers an opaque option. */
  colors?: { primary: RGB; secondary?: { name: string; color: RGB; transparent: boolean } };
}

export type BodyPart = 'head' | 'torso' | 'hips' | 'leftArm' | 'rightArm' | 'leftLeg' | 'rightLeg';
export const BODY_PARTS: BodyPart[] = ['head', 'torso', 'hips', 'leftArm', 'rightArm', 'leftLeg', 'rightLeg'];

/** Ink colours for faces: dark features normally, light features when inverted. */
export function ink(opts: FaceOptions) {
  return opts.inverted
    ? { line: '#f2f2ee', fill: '#f2f2ee', mouth: '#e8e4dc', tongue: '#c0485a', blush: 'rgba(255,140,150,0.55)' }
    : { line: '#141414', fill: '#141414', mouth: '#141414', tongue: '#e0606e', blush: 'rgba(240,90,90,0.45)' };
}
