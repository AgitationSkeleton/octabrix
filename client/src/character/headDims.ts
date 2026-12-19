/**
 * The head's size, on its own: body.ts and accessories/shapes.ts both need it, and they import
 * each other, so whichever loads first must not read the other's half-made constants.
 */
export const HEAD_W = 1.3;
export const HEAD_H = 1.2;
export const HEAD_D = 1.2;
export const HEAD_CHAMFER = 0.18;
