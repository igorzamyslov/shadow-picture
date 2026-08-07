/**
 * Mulberry32 — a tiny, seeded pseudo-random generator.
 *
 * Deterministic for a given seed, so re-solving the same scene always produces
 * the same tile layout. That matters once a layout has been printed: the user
 * must be able to regenerate the exact build kit later.
 */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 0x100000000;
  };
}
