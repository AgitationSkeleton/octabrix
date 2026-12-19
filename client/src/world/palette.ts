/**
 * Default level palette: saturated toy-plastic colours, sRGB 0..255.
 * Lighting is done in gamma space on purpose (period-correct), so these values go to the
 * shaders unconverted.
 */
export interface PaletteEntry {
  name: string;
  rgb: [number, number, number];
}

export const DEFAULT_PALETTE: PaletteEntry[] = [
  { name: 'White', rgb: [242, 243, 242] },
  { name: 'Light Gray', rgb: [163, 162, 165] },
  { name: 'Dark Gray', rgb: [99, 95, 98] },
  { name: 'Black', rgb: [27, 42, 53] },
  { name: 'Red', rgb: [196, 40, 28] },
  { name: 'Orange', rgb: [218, 133, 65] },
  { name: 'Yellow', rgb: [245, 205, 48] },
  { name: 'Lime', rgb: [164, 189, 71] },
  { name: 'Green', rgb: [40, 127, 71] },
  { name: 'Grass', rgb: [75, 151, 75] },
  { name: 'Teal', rgb: [18, 238, 212] },
  { name: 'Sky', rgb: [128, 187, 220] },
  { name: 'Blue', rgb: [13, 105, 172] },
  { name: 'Navy', rgb: [33, 84, 185] },
  { name: 'Purple', rgb: [107, 50, 124] },
  { name: 'Pink', rgb: [232, 186, 200] },
  { name: 'Tan', rgb: [215, 197, 154] },
  { name: 'Brown', rgb: [124, 92, 70] },
  { name: 'Reddish Brown', rgb: [105, 64, 40] },
  { name: 'Glass Blue', rgb: [123, 182, 232] },
];

export enum Col {
  White = 0,
  LightGray = 1,
  DarkGray = 2,
  Black = 3,
  Red = 4,
  Orange = 5,
  Yellow = 6,
  Lime = 7,
  Green = 8,
  Grass = 9,
  Teal = 10,
  Sky = 11,
  Blue = 12,
  Navy = 13,
  Purple = 14,
  Pink = 15,
  Tan = 16,
  Brown = 17,
  ReddishBrown = 18,
  GlassBlue = 19,
}
