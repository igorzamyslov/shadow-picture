/**
 * Bookkeeping for the repair pass: the simulated soft shadow of an assembly,
 * where it leaves the picture lit, and what a trial change would do to it.
 *
 * The solvers place pieces from per-bin geometry under a point source; the
 * truth is the soft shadow. This ledger holds that truth at the scoring
 * resolution (so the final field doubles as the one the metrics are scored
 * on), finds the lit patches of the user's picture, and re-simulates only
 * the window a change can affect, counting lit and spill there exactly as
 * `computeMetrics` does.
 */

import { type Heightfield, rasterizeOnto, rasterizePiece } from './heightfield';
import { CLUSTER_ZONE_FACTOR } from './metrics';
import { binOfDirection } from './profile';
import { type Field, type GridSpec, type Mask, gridAtResolution, resampleMask } from './raster';
import { type PixelWindow, renderShadow, windowGuardPx } from './simulate';
import { bounds } from './polygon';
import { type Piece, type PolarProfile, type Ring, type Scene } from './types';

/** A connected lit patch of the picture beyond the cluster zone. */
export interface LitRegion {
  /** Pixel indices on the ledger's grid. */
  readonly pixels: readonly number[];
  readonly areaMm2: number;
}

export interface TrialResult {
  /** Change in lit picture beyond the cluster, mm² (negative is better). */
  readonly dLitMm2: number;
  /** Change in dark board outside the picture, mm². */
  readonly dSpillMm2: number;
  /** Make the trial the ledger's state. */
  commit(): void;
}

export interface TrialEdit {
  /** Index of the piece replaced, or `pieces.length` for an added one. */
  readonly index: number;
  readonly piece: Piece;
  /** The footprint replaced, if any: only its box is searched for its pixels. */
  readonly previous?: Ring;
}

/** Every pixel of piece `index` within the box of `ring`, with its world centre and the pixel's size. */
function visitPiece(
  hf: Heightfield,
  ring: Ring | undefined,
  index: number,
  f: (i: number, x: number, y: number, px: number) => void,
): void {
  if (!ring) return;
  const { width, height, board } = hf.grid;
  const px = board.width / width;
  const b = bounds(ring);
  const x0 = Math.max(0, Math.floor((b.minX + board.width / 2) / px) - 1);
  const x1 = Math.min(width - 1, Math.ceil((b.maxX + board.width / 2) / px) + 1);
  const y0 = Math.max(0, Math.floor((board.height / 2 - b.maxY) / px) - 1);
  const y1 = Math.min(height - 1, Math.ceil((board.height / 2 - b.minY) / px) + 1);
  for (let y = y0; y <= y1; y++) {
    for (let x = x0, i = y * width + x0; x <= x1; x++, i++) {
      if (hf.ids[i] === index)
        f(i, -board.width / 2 + (x + 0.5) * px, board.height / 2 - (y + 0.5) * px, px);
    }
  }
}

export class ShadowLedger {
  readonly grid: GridSpec;
  /** The pieces as the simulator sees them. */
  hf: Heightfield;
  /** The pieces on `grid`, whose board under them is not scored; `hf` itself when that is on `grid`. */
  view: Heightfield;
  field: Field;
  /**
   * Pixels simulated by trials so far: what they cost, in a unit that is the
   * same on every machine. A limit in seconds would make the result depend on
   * how busy the computer was.
   */
  workPx = 0;
  /** Per pixel: 1 in the user's picture. */
  private readonly inTarget: Uint8Array;
  /** Per pixel: 1 beyond the cluster zone (where lit picture is scored). */
  private readonly beyond: Uint8Array;
  /** The pixels where lit picture is scored: in the picture, beyond the zone. */
  private readonly scored: Int32Array;
  private readonly px: number;
  private readonly cx: number;
  private readonly cy: number;

  constructor(
    private readonly scene: Scene,
    private readonly profile: PolarProfile,
    target: Mask,
    clusterSize: number,
    pieces: readonly Piece[],
    mmPerPx: number,
    private readonly samples: number,
    solidMmPerPx = mmPerPx,
  ) {
    this.grid = gridAtResolution(scene.board, mmPerPx);
    const { width, height } = this.grid;
    this.px = this.grid.board.width / width;
    const t =
      target.width === width && target.height === height
        ? target
        : resampleMask(target, width, height);
    this.inTarget = Uint8Array.from(t.data);
    this.beyond = new Uint8Array(width * height);
    this.cx = profile.center.x;
    this.cy = profile.center.y;
    for (let py = 0; py < height; py++) {
      const dy = this.grid.board.height / 2 - (py + 0.5) * this.px - this.cy;
      for (let x = 0; x < width; x++) {
        const dx = -this.grid.board.width / 2 + (x + 0.5) * this.px - this.cx;
        const b1 = profile.runs[binOfDirection(profile.bins, dx, dy)]?.[0]?.b;
        const inZone =
          b1 !== undefined && Math.hypot(dx, dy) <= clusterSize * b1 * CLUSTER_ZONE_FACTOR;
        this.beyond[py * width + x] = inZone ? 0 : 1;
      }
    }
    const scored: number[] = [];
    for (let i = 0; i < width * height; i++)
      if (this.inTarget[i] === 1 && this.beyond[i] === 1) scored.push(i);
    this.scored = Int32Array.from(scored);
    this.view = rasterizeOnto(scene, profile, pieces, this.grid);
    this.hf =
      solidMmPerPx < mmPerPx
        ? rasterizeOnto(scene, profile, pieces, gridAtResolution(scene.board, solidMmPerPx))
        : this.view;
    this.field = renderShadow(scene, this.hf, this.grid, { samples });
  }

  /** World centre of pixel `i`. */
  at(i: number): { x: number; y: number } {
    const w = this.grid.width;
    return {
      x: -this.grid.board.width / 2 + ((i % w) + 0.5) * this.px,
      y: this.grid.board.height / 2 - (Math.floor(i / w) + 0.5) * this.px,
    };
  }

  private isLit(i: number, ids: Int32Array, field: Field): boolean {
    return (
      this.inTarget[i] === 1 &&
      this.beyond[i] === 1 &&
      (ids[i] ?? -1) < 0 &&
      (field.data[i] ?? 0) < 0.5
    );
  }

  private isSpill(i: number, ids: Int32Array, field: Field): boolean {
    return this.inTarget[i] !== 1 && (ids[i] ?? -1) < 0 && (field.data[i] ?? 0) >= 0.5;
  }

  /** Lit patches of at least `minMm2`, largest first (4-connected). */
  regions(minMm2: number): LitRegion[] {
    const { width, height } = this.grid;
    const n = width * height;
    const seen = new Uint8Array(n);
    const out: LitRegion[] = [];
    const stack: number[] = [];
    const a2 = this.px * this.px;
    for (const s of this.scored) {
      if (seen[s] === 1 || !this.isLit(s, this.view.ids, this.field)) continue;
      const pixels: number[] = [];
      seen[s] = 1;
      stack.push(s);
      while (stack.length > 0) {
        const i = stack.pop() ?? 0;
        pixels.push(i);
        const x = i % width;
        const y = (i - x) / width;
        const nb = [
          x > 0 ? i - 1 : -1,
          x < width - 1 ? i + 1 : -1,
          y > 0 ? i - width : -1,
          y < height - 1 ? i + width : -1,
        ];
        for (const j of nb) {
          if (j < 0 || seen[j] === 1 || !this.isLit(j, this.view.ids, this.field)) continue;
          seen[j] = 1;
          stack.push(j);
        }
      }
      if (pixels.length * a2 >= minMm2) out.push({ pixels, areaMm2: pixels.length * a2 });
    }
    out.sort((p, q) => q.areaMm2 - p.areaMm2);
    return out;
  }

  /**
   * Re-simulate with `edits` applied (each replaces or appends one piece)
   * and report what changed in the lit picture and the spill.
   */
  trial(edits: readonly TrialEdit[]): TrialResult {
    const { width, height } = this.grid;
    const { lamp } = this.scene;
    const low = lamp.heightMm - lamp.emitterAxialMm / 2;
    const e = lamp.emitterLateralMm / 2;
    // The box whose shadow can change: every pixel of the old and new
    // pieces, and where each casts to from the emitter's lowest point
    // (which throws it farthest), widened sideways by what an emitter point
    // off the axis adds, e·(m − 1).
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const take = (x: number, y: number, h: number, px: number): void => {
      const m = h >= low - 1e-6 ? 1e3 : low / (low - h);
      const pad = e * (m - 1) + px;
      const fx = this.cx + (x - this.cx) * m;
      const fy = this.cy + (y - this.cy) * m;
      minX = Math.min(minX, x - px, fx - pad);
      maxX = Math.max(maxX, x + px, fx + pad);
      minY = Math.min(minY, y - px, fy - pad);
      maxY = Math.max(maxY, y + px, fy + pad);
    };
    // The trial heightfields: copies with the edited pieces' pixels redone.
    const redo = (old: Heightfield): Heightfield => {
      const hf: Heightfield = {
        ...old,
        heights: Float32Array.from(old.heights),
        ids: Int32Array.from(old.ids),
      };
      for (const ed of edits) {
        visitPiece(hf, ed.previous, ed.index, (i, x, y, px) => {
          take(x, y, hf.heights[i] ?? 0, px);
          hf.ids[i] = -1;
          hf.heights[i] = 0;
        });
      }
      for (const ed of edits) rasterizePiece(this.scene, this.profile, ed.piece, ed.index, hf);
      for (const ed of edits)
        visitPiece(hf, ed.piece.footprint, ed.index, (i, x, y, px) => {
          take(x, y, hf.heights[i] ?? 0, px);
        });
      return hf;
    };
    const view = redo(this.view);
    const hf = this.hf === this.view ? view : redo(this.hf);
    if (!Number.isFinite(minX)) {
      return { dLitMm2: 0, dSpillMm2: 0, commit: () => undefined };
    }
    const toPx = (x: number, y: number): [number, number] => [
      Math.floor((x + this.grid.board.width / 2) / this.px),
      Math.floor((this.grid.board.height / 2 - y) / this.px),
    ];
    const [ax, ay] = toPx(minX, maxY);
    const [bx, by] = toPx(maxX, minY);
    const change: PixelWindow = {
      x0: Math.max(0, ax),
      y0: Math.max(0, ay),
      x1: Math.min(width - 1, bx),
      y1: Math.min(height - 1, by),
    };
    const guard = windowGuardPx(this.grid);
    const win: PixelWindow = {
      x0: Math.max(0, change.x0 - guard),
      y0: Math.max(0, change.y0 - guard),
      x1: Math.min(width - 1, change.x1 + guard),
      y1: Math.min(height - 1, change.y1 + guard),
    };

    this.workPx += (win.x1 - win.x0 + 1) * (win.y1 - win.y0 + 1);
    const field = renderShadow(this.scene, hf, this.grid, { samples: this.samples, window: win });

    let dLit = 0;
    let dSpill = 0;
    for (let y = change.y0; y <= change.y1; y++) {
      for (let x = change.x0; x <= change.x1; x++) {
        const i = y * width + x;
        dLit +=
          (this.isLit(i, view.ids, field) ? 1 : 0) -
          (this.isLit(i, this.view.ids, this.field) ? 1 : 0);
        dSpill +=
          (this.isSpill(i, view.ids, field) ? 1 : 0) -
          (this.isSpill(i, this.view.ids, this.field) ? 1 : 0);
      }
    }
    const a2 = this.px * this.px;
    return {
      dLitMm2: dLit * a2,
      dSpillMm2: dSpill * a2,
      commit: () => {
        const merged = Float32Array.from(this.field.data);
        for (let y = change.y0; y <= change.y1; y++) {
          for (let x = change.x0; x <= change.x1; x++)
            merged[y * width + x] = field.data[y * width + x] ?? 0;
        }
        this.field = { width, height, data: merged };
        this.view = view;
        this.hf = hf;
      },
    };
  }
}
