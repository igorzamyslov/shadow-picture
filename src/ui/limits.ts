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
/** The blocks come this close to the usual bulb, all round: a wider one would touch them. */
export const BIG_BULB_MM = 57;
/** Above this an ordinary bulb's light is spread so thin that the shadow is hard to see. */
export const DIM_FROM_MM = 2000;
