/** What a figure looks like: part colours, face, torso print, hat and tool. Saved locally. */
import { BODY_PARTS, BodyPart } from './catalog';
import { RGB } from './geometry';

export interface CharacterSpec {
  colors: Record<BodyPart, RGB>;
  face: string;
  faceInverted: boolean;
  torsoPrint: string | null;
  hat: string | null;
  tool: string | null;
  /** Which hand holds tools. */
  handedness: 'right' | 'left';
  /** Energy colour for beam blades and laser bolts; null = each weapon's default. */
  weaponColor: RGB | null;
  /** Hat main colour; null = the hat's default. */
  hatColor: RGB | null;
  /** Hat secondary colour (visor); null = default. */
  hatSecondary: RGB | null;
  /** Make the hat's secondary part (visor) opaque instead of see-through. */
  hatSecondaryOpaque: boolean;
  /** Shape variant per body part (see PART_VARIANTS); missing = standard. */
  variants: Partial<Record<BodyPart, string>>;
}

export const YELLOW: RGB = [245, 205, 48];
export const BLUE: RGB = [13, 105, 172];
export const RED: RGB = [196, 40, 28];

/** Default figure: yellow head with the Content face, blue body and legs, red arms. */
export function defaultSpec(): CharacterSpec {
  return {
    colors: { head: YELLOW, torso: BLUE, hips: BLUE, leftArm: RED, rightArm: RED, leftLeg: BLUE, rightLeg: BLUE },
    face: 'content',
    faceInverted: false,
    torsoPrint: null,
    hat: null,
    tool: null,
    handedness: 'right',
    weaponColor: null,
    hatColor: null,
    hatSecondary: null,
    hatSecondaryOpaque: false,
    variants: {},
  };
}

/** Colours offered in the editor: the brick palette plus figure tones. */
export const FIGURE_COLORS: { name: string; rgb: RGB }[] = [
  { name: 'Yellow', rgb: YELLOW },
  { name: 'Light Tan', rgb: [236, 200, 160] },
  { name: 'Tan', rgb: [204, 155, 110] },
  { name: 'Brown', rgb: [140, 90, 60] },
  { name: 'Dark Brown', rgb: [88, 57, 39] },
  { name: 'White', rgb: [242, 243, 242] },
  { name: 'Light Gray', rgb: [163, 162, 165] },
  { name: 'Dark Gray', rgb: [99, 95, 98] },
  { name: 'Black', rgb: [27, 42, 53] },
  { name: 'Red', rgb: RED },
  { name: 'Dark Red', rgb: [123, 46, 47] },
  { name: 'Orange', rgb: [218, 133, 65] },
  { name: 'Lime', rgb: [164, 189, 71] },
  { name: 'Green', rgb: [40, 127, 71] },
  { name: 'Teal', rgb: [18, 160, 150] },
  { name: 'Sky', rgb: [128, 187, 220] },
  { name: 'Blue', rgb: BLUE },
  { name: 'Navy', rgb: [33, 50, 110] },
  { name: 'Purple', rgb: [107, 50, 124] },
  { name: 'Pink', rgb: [232, 160, 190] },
];

/** Energy colours offered for beam blades and bolts. */
export const WEAPON_COLORS: { name: string; rgb: RGB }[] = [
  { name: 'Blue', rgb: [61, 141, 255] },
  { name: 'Red', rgb: [255, 42, 26] },
  { name: 'Green', rgb: [40, 230, 70] },
  { name: 'Purple', rgb: [170, 60, 255] },
  { name: 'Yellow', rgb: [255, 220, 40] },
  { name: 'Cyan', rgb: [30, 230, 230] },
  { name: 'Orange', rgb: [255, 130, 20] },
  { name: 'Pink', rgb: [255, 80, 190] },
  { name: 'White', rgb: [235, 240, 255] },
];

const KEY = 'octabrix.character.v1';

export function loadSpec(): CharacterSpec {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const s = JSON.parse(raw) as CharacterSpec;
      const d = defaultSpec();
      for (const p of BODY_PARTS) if (!Array.isArray(s.colors?.[p])) return d;
      return { ...d, ...s };
    }
  } catch {
    /* fall back */
  }
  return defaultSpec();
}

export function saveSpec(s: CharacterSpec) {
  localStorage.setItem(KEY, JSON.stringify(s));
}
