/**
 * What each block weighs, for choosing what holds it to a wall or a ceiling. The same estimate as
 * the total the app shows (walls, top and bottom, 15 % infill), shared out so that the two agree.
 */

import { footprintSamples, pieceTopHeight, sampleScale } from '../core/cone';
import { area, perimeter } from '../core/polygon';
import { type Assembly } from '../core/types';

const WALLS_MM = 1.2;
const SKIN_MM = 0.8;
const INFILL = 0.15;

export function blockGrams(assembly: Assembly): ReadonlyMap<number, number> {
  const { scene, profile, pieces, metrics } = assembly;
  const share = new Map<number, number>();
  let total = 0;
  for (const p of pieces) {
    const at = footprintSamples(p, sampleScale(p.footprint));
    const mean =
      at.reduce((sum, q) => sum + pieceTopHeight(scene, profile, p, q.x, q.y), 0) /
      Math.max(1, at.length);
    const base = area(p.footprint);
    const solid = base * mean;
    const shell = Math.min(solid, perimeter(p.footprint) * mean * WALLS_MM + 2 * base * SKIN_MM);
    const plastic = shell + INFILL * (solid - shell);
    share.set(p.id, plastic);
    total += plastic;
  }
  const perShare = total > 0 ? metrics.filamentGrams / total : 0;
  return new Map([...share].map(([id, v]) => [id, v * perShare]));
}
