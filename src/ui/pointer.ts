/** A touch screen turns and zooms with fingers, not a wheel. */
export function coarsePointer(): boolean {
  return globalThis.matchMedia('(pointer: coarse)').matches;
}
