/** The picture sizes the app offers, in one place for the field, the fixes and the tests. */

/**
 * The largest picture, along its longer side: a ceiling. Nothing in the solver stops there; past it
 * a small bulb lights the far edge too little to see a shadow in.
 */
export const BOARD_MAX_MM = 10_000;
/** The smallest: below it the bulb itself covers most of the picture. */
export const BOARD_MIN_MM = 150;
/** The size the examples and the defaults are drawn for. */
export const BOARD_DEFAULT_MM = 400;
/** One-press sizes: a shelf, a frame over a sofa, a wall, two for a ceiling. */
export const QUICK_SIZES_MM = [400, 800, 1500, 3000, 5000] as const;
/** Above this an ordinary bulb's light is spread so thin that the shadow is hard to see. */
export const DIM_FROM_MM = 2000;
