/**
 * How far a block can end up from its place, from what the joints and holes let
 * through and how closely the first section is set by eye. It goes from section to
 * section: one that is held by another has that one's error too, carried out to
 * where it stands, so a small turn near the lamp counts for more farther out.
 */

import { type Vec2 } from '../../core/types';
import { type BaseDrawing } from './base';
import { type Field, anyOf } from './field';
import { Nearest } from './nearest';
import { HOLE_CLEARANCE_MM } from './plan';
import { LOOSE_MM, playOf } from './play';
import { type Mark, middle } from './shapes';
import { StencilDrawing } from './stencil';

/** How closely an arrow is set to a line, or the opening to the edge of the hole, by eye. */
const BY_EYE_MM = 0.5;
/** What a print is off its size by, as a share of it: shrinkage and the printer's own scale. */
const PRINT_SCALE = 0.002;
/** Marks closer together than this say nothing about the angle. */
const LEAST_SPAN_MM = 20;

/** What a section is set by: marks, by eye; the sections before it; or the table, where those are too vague. */
export type SetBy = 'marks' | 'sections' | 'table';
/** Past this the paper template or a string does better. */
const VAGUE_MM = 3;
/** What those give, for whatever is held by a section that was set by them. */
const BY_TABLE_MM = 2;

export interface Accuracy {
  /** The worst of all blocks but those placed by the table, mm. */
  readonly mm: number;
  /** By place of the section; null where it is placed by the table. */
  readonly bySection: readonly (number | null)[];
  readonly setBy: readonly SetBy[];
}

type ErrorAt = (p: Vec2) => number;

/** What marks set by eye let a point move; null when they leave a section free to shift or turn. */
function byMarks(marks: readonly Mark[]): ErrorAt | null {
  // Along a single line a section can still slide.
  if (!marks.some((m) => m.line === null) && new Set(marks.map((m) => m.line)).size < 2)
    return null;
  let span = 0;
  let mid: Vec2 = { x: 0, y: 0 };
  for (const { at: a } of marks)
    for (const { at: b } of marks) {
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (d <= span) continue;
      span = d;
      mid = middle(a, b);
    }
  if (span < LEAST_SPAN_MM) return null;
  return (p) =>
    BY_EYE_MM * Math.hypot(1, (Math.SQRT2 * Math.hypot(p.x - mid.x, p.y - mid.y)) / span);
}

export function accuracyOf(drawing: BaseDrawing | StencilDrawing): Accuracy {
  const { plan } = drawing;
  const { blocks, lamp } = plan.input;
  const { sectionOf, sections } = plan;
  const stencil = drawing instanceof StencilDrawing;
  /** How far a point is from what stands before this section is put down. */
  const roomBefore = (s: number): Field => {
    if (!stencil) return anyOf(sections.slice(0, s).map((_, i) => drawing.field(i)));
    const standing = blocks.filter((_, i) => (sectionOf[i] ?? 0) < s).map((b) => b.ring);
    const nearest = new Nearest(standing, 4);
    return (p) => nearest.two(p).first.d;
  };
  const errors: ErrorAt[] = [];
  const setBy: SetBy[] = [];
  const bySection = sections.map((section, s): number | null => {
    const eye = byMarks(drawing.marks(s));
    let error = eye ?? (s === 0 ? (): number => 2 * BY_EYE_MM : null);
    const before = drawing
      .holders(s)
      .sort((a, b) => a - b)
      .map((h) => errors[h])[0];
    if (before) {
      const play = playOf(drawing.outline(s), roomBefore(s));
      const chain: ErrorAt = (p) => Math.hypot(Math.min(play.at(p), LOOSE_MM), before(p));
      // Its own marks may do better than a long way round.
      error = eye ? (p): number => Math.min(chain(p), eye(p)) : chain;
    }
    const inHole = stencil ? Math.SQRT2 * HOLE_CLEARANCE_MM : 0;
    let worst = error ? 0 : Infinity;
    for (const i of section.blocks)
      for (const q of blocks[i]?.ring ?? []) {
        const scale = PRINT_SCALE * Math.hypot(q.x - lamp.x, q.y - lamp.y);
        worst = Math.max(worst, Math.hypot(error?.(q) ?? 0, scale, inHole));
      }
    // The first starts the rest off, whatever it has to go by.
    const vague = worst > VAGUE_MM && s > 0;
    errors.push(vague || !error ? (): number => BY_TABLE_MM : error);
    setBy.push(vague ? 'table' : before ? 'sections' : 'marks');
    return vague ? null : worst;
  });
  return { mm: bySection.reduce<number>((a, b) => Math.max(a, b ?? 0), 0), bySection, setBy };
}
