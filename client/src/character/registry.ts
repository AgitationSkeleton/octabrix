/**
 * Registries of character content. Content modules add their arrays here.
 */
import { Accessory, FaceDesign, TorsoPrint } from './catalog';
import { BASIC_FACES } from './faces/basic';
import { BASIC_PRINTS } from './prints/basic';
import { CLASSIC_FACES, HAIR_LAYERS, SHINY_FACE_IDS } from './faces/classic';
import { EXTRA_FACES } from './faces/extra';
import { CLASSIC_PRINTS } from './prints/classic';
import { HATS } from './accessories/hats';
import { TOOLS } from './accessories/tools';
import { BUILD_TOOL_MODELS } from './accessories/buildTools';

/** Each face with eye shine is followed by a twin without the white dots. */
function withMatteTwins(faces: FaceDesign[]): FaceDesign[] {
  return faces.flatMap((f) =>
    SHINY_FACE_IDS.includes(f.id)
      ? [f, { ...f, id: `${f.id}-noshine`, name: `${f.name} (no shine)`, draw: (ctx, size, o) => f.draw(ctx, size, { ...o, noShine: true }) }]
      : [f],
  );
}

/** Hair and facial-hair layers combined with these plain expressions. */
const HAIR_BASES = ['dots', 'content'];

function hairCombos(): FaceDesign[] {
  const out: FaceDesign[] = [];
  const inUnits = (ctx: CanvasRenderingContext2D, s: number, fn: () => void, lift = 0) => {
    ctx.save();
    ctx.scale(s, s);
    ctx.translate(0, -lift);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    fn();
    ctx.restore();
  };
  for (const hair of HAIR_LAYERS)
    for (const baseId of HAIR_BASES) {
      const base = BASIC_FACES.find((f) => f.id === baseId)!;
      out.push({
        id: `${hair.id}-${baseId}`,
        name: `${base.name} + ${hair.name}`,
        draw(ctx, s, o) {
          if (hair.behind) inUnits(ctx, s, () => hair.behind!(ctx, o));
          base.draw(ctx, s, o);
          if (hair.front) inUnits(ctx, s, () => hair.front!(ctx, o), hair.frontLift ?? 0);
        },
      });
    }
  return out;
}

const ALL_FACES: FaceDesign[] = withMatteTwins([...BASIC_FACES, ...CLASSIC_FACES, ...EXTRA_FACES, ...hairCombos()]);

/**
 * Faces in rows of related designs, for the character editor: each hair style's original face
 * sits beside the same hair on the plain expressions (e.g. every blonde swept fringe in one row),
 * and every "no shine" twin sits next to its original.
 */
export const FACE_GROUPS: { name: string; faces: FaceDesign[] }[] = (() => {
  const byId = new Map(ALL_FACES.map((f) => [f.id, f]));
  const used = new Set<string>();
  const take = (ids: string[]) =>
    ids.flatMap((id) => [id, `${id}-noshine`]).flatMap((id) => {
      const f = byId.get(id);
      if (!f || used.has(id)) return [];
      used.add(id);
      return [f];
    });
  // the classic face each hair layer was taken from
  const HAIR_SOURCE: Record<string, string> = {
    spiky: 'scruffy',
    'bushy-beard': 'sea-dog',
    'ginger-fringe': 'headset',
    'swept-fringe': 'swept-fringe',
    handlebar: 'handlebar',
    chinstrap: 'ginger-beard',
  };
  const groups = [
    { name: 'Basic', faces: take(BASIC_FACES.map((f) => f.id)) },
    ...HAIR_LAYERS.map((h) => ({ name: h.name, faces: take([HAIR_SOURCE[h.id], ...HAIR_BASES.map((b) => `${h.id}-${b}`)]) })),
    { name: 'Lipstick', faces: take(['lashes', 'sweet']) },
    { name: 'Stern', faces: take(['two-dot', 'steady', 'furrowed']) },
    { name: 'Masks and paint', faces: take(['aqua-visor', 'balaclava', 'war-paint', 'mask-frame']) },
    { name: 'Skulls and droids', faces: take(['skull-fiend', 'skull-grin', 'droid']) },
    { name: 'Extra', faces: take(EXTRA_FACES.map((f) => f.id)) },
  ];
  const rest = ALL_FACES.filter((f) => !used.has(f.id));
  if (rest.length) groups.push({ name: 'Other', faces: rest });
  return groups.filter((g) => g.faces.length);
})();

/** Every face, in the same order as FACE_GROUPS. */
export const FACES: FaceDesign[] = FACE_GROUPS.flatMap((g) => g.faces);
export const PRINTS: TorsoPrint[] = [...BASIC_PRINTS, ...CLASSIC_PRINTS];
export const ACCESSORIES: Accessory[] = [...HATS, ...TOOLS, ...BUILD_TOOL_MODELS];

export const faceById = (id: string) => FACES.find((f) => f.id === id) ?? FACES.find((f) => f.id === 'content') ?? FACES[0];
export const printById = (id: string | null) => (id ? PRINTS.find((p) => p.id === id) ?? null : null);
export const accessoryById = (id: string | null) => (id ? ACCESSORIES.find((a) => a.id === id) ?? null : null);
