import { type BinaryMask, sampleMask } from './image';
import { type SceneConfig } from './geometry';
import { mulberry32 } from './random';

export interface VoxelGrid {
  readonly nx: number;
  readonly ny: number;
  readonly nz: number;
  /** 1 = solid, 0 = empty. Length = `nx * ny * nz`. */
  readonly data: Uint8Array;
}

export function gridIndex(nx: number, ny: number, i: number, j: number, k: number): number {
  return (k * ny + j) * nx + i;
}

export function gridGet(g: VoxelGrid, i: number, j: number, k: number): boolean {
  if (i < 0 || i >= g.nx) return false;
  if (j < 0 || j >= g.ny) return false;
  if (k < 0 || k >= g.nz) return false;
  return (g.data[gridIndex(g.nx, g.ny, i, j, k)] ?? 0) === 1;
}

export interface GenerationStats {
  readonly solidCount: number;
  /** TP / (TP + FN): fraction of target shadow pixels actually shadowed. */
  readonly shadowCoverage: number;
  /** TP / (TP + FP): fraction of simulated-shadow pixels that hit a real target pixel. */
  readonly shadowPrecision: number;
  /**
   * (FP + FN) / total mismatched pixels in the union (target ∪ simulated):
   * 0 = simulated matches target exactly, 1 = total mismatch. The single
   * scalar the precision slider should reduce as you turn it up.
   */
  readonly shadowError: number;
  /** Fraction of black boundary cells whose voxel column has at least one solid voxel. */
  readonly boundaryCoverage: number;
}

export interface GenerationResult {
  readonly grid: VoxelGrid;
  readonly stats: GenerationStats;
}

export interface GenerateLoftCarvingOptions {
  readonly scene: SceneConfig;
  readonly shadow: BinaryMask;
  readonly boundary?: BinaryMask;
  /** Max acceptable shadow error in [0, 1]. 0.1 means the carved result must match the target 90 %. */
  readonly maxError?: number;
  /**
   * Optional structural cone supports — if `> 0`, every surviving pillar is
   * thickened into a cone whose apex sits at the pillar's top voxel and whose
   * base sits on the wall. The value is the full apex angle in degrees.
   * `0` (the default) disables cones. Larger values flare the base wider.
   */
  readonly coneAngleDeg?: number;
}

/**
 * Loft-and-carve shadow generation using multi-resolution voxel-level carving.
 *
 * 1. Build a coarse-to-fine resolution schedule by halving each axis up to 4
 *    times (stopping when any axis would drop below 4 voxels). The final entry
 *    is always the target scene.resolution.
 * 2. At each resolution, build the loft (per-voxel admissibility), upsample the
 *    previous pass result (or start from the full loft), mask out non-admitted
 *    voxels, run voxel-level greedy carving, then prune floating components.
 * 3. The result is an organic 3D sculpture with smooth surfaces — no block
 *    artefacts because every decision is made at voxel granularity.
 */
export function generateLoftCarving(opts: GenerateLoftCarvingOptions): GenerationResult {
  const { scene, shadow, boundary } = opts;
  const maxError = Math.max(0, Math.min(1, opts.maxError ?? 0.1));

  // --- Step 1: Build the resolution schedule. ---
  // Start from target resolution and coarsen (halving each axis via ceil(n/2))
  // up to 4 times, stopping early if any axis would drop below 4. Then reverse
  // so we go coarsest → finest.
  const target = scene.resolution;
  interface Res { nx: number; ny: number; nz: number }
  const schedule: Res[] = [];
  let cur: Res = { nx: target.nx, ny: target.ny, nz: target.nz };
  for (let pass = 0; pass < 4; pass++) {
    const next: Res = {
      nx: Math.ceil(cur.nx / 2),
      ny: Math.ceil(cur.ny / 2),
      nz: Math.ceil(cur.nz / 2),
    };
    if (next.nx < 4 || next.ny < 4 || next.nz < 4) break;
    if (next.nx === cur.nx && next.ny === cur.ny && next.nz === cur.nz) break;
    cur = next;
    schedule.push(cur);
  }
  schedule.reverse();
  // Always end with the target resolution.
  schedule.push(target);

  // --- Steps 2 & 3: Coarse-to-fine multi-resolution carving. ---
  let data: Uint8Array | null = null;
  let prevRes: Res | null = null;

  for (const passRes of schedule) {
    const passScene = { ...scene, resolution: passRes };
    const loft = buildLoft(passScene, shadow, boundary);

    let passData: Uint8Array;
    if (data === null || prevRes === null) {
      // First pass: start from the full loft.
      passData = new Uint8Array(loft);
    } else {
      // Upsample previous pass result and mask against the new loft.
      passData = upsampleGrid(data, prevRes, passRes);
      for (let idx = 0; idx < passData.length; idx++) {
        if (loft[idx] !== 1) passData[idx] = 0;
      }
    }

    refineByVoxel(passData, passScene, shadow, maxError);
    pruneDisconnectedComponents(passData, passRes.nx, passRes.ny, passRes.nz);

    data = passData;
    prevRes = passRes;
  }

  const { nx, ny, nz } = target;
  // `schedule` always has at least one entry (target), so `data` is always set.
  const finalData = data ?? new Uint8Array(nx * ny * nz);

  // Optional structural cones: thicken every pillar into a cone toward the
  // wall. Added AFTER the carving so the carver doesn't waste budget on
  // material the user wants regardless of shadow fit. Stats below reflect
  // the with-cones grid.
  const coneAngleDeg = Math.max(0, opts.coneAngleDeg ?? 0);
  if (coneAngleDeg > 0) {
    addPillarCones(finalData, scene, coneAngleDeg, boundary);
  }

  const grid: VoxelGrid = { nx, ny, nz, data: finalData };
  let solidCount = 0;
  for (const val of finalData) if (val === 1) solidCount++;

  const accuracy = simulationAccuracy(grid, scene, shadow);
  return {
    grid,
    stats: {
      solidCount,
      shadowCoverage: accuracy.coverage,
      shadowPrecision: accuracy.precision,
      shadowError: accuracy.error,
      boundaryCoverage: boundary ? columnCoverage(grid, boundary) : 1,
    },
  };
}

/** Build the loft (per-voxel admissibility) for a scene. */
function buildLoft(
  scene: SceneConfig,
  shadow: BinaryMask,
  boundary: BinaryMask | undefined,
): Uint8Array {
  const { nx, ny, nz } = scene.resolution;
  const halfW = scene.wall.width / 2;
  const halfH = scene.wall.height / 2;
  const dxCell = scene.wall.width / nx;
  const dyCell = scene.wall.height / ny;
  const dzCellVal = (scene.objectZMax - scene.objectZMin) / nz;
  const loft = new Uint8Array(nx * ny * nz);
  for (let k = 0; k < nz; k++) {
    const cz = scene.objectZMin + (k + 1) * dzCellVal;
    if (cz <= 0 || cz >= scene.light.z) continue;
    const cs = scene.light.z / (scene.light.z - cz);
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const cx = -halfW + (i + 0.5) * dxCell;
        const cy = -halfH + (j + 0.5) * dyCell;
        const px = scene.light.x + cs * (cx - scene.light.x);
        const py = scene.light.y + cs * (cy - scene.light.y);
        const u = (px + halfW) / scene.wall.width;
        const v = 1 - (py + halfH) / scene.wall.height;
        if (u < 0 || u > 1 || v < 0 || v > 1) continue;
        if (!sampleMask(shadow, u, v)) continue;
        if (boundary) {
          const bu = (i + 0.5) / nx;
          const bv = 1 - (j + 0.5) / ny;
          if (!sampleMask(boundary, bu, bv)) continue;
        }
        loft[gridIndex(nx, ny, i, j, k)] = 1;
      }
    }
  }
  return loft;
}

/**
 * Thicken each surviving pillar into a cone.
 *
 * For each xy column with at least one solid voxel, find the topmost solid
 * voxel — that's the cone's apex. Then, going downward, fill voxels within
 * a circular disc whose radius grows linearly with the distance from the
 * apex:
 *
 *   r(k) = (topK - k) * dzCell * tan(angle / 2)
 *
 * where `angle` is the full apex angle of the cone in radians. The result is
 * a wall-anchored cone of material wrapping each pillar.
 *
 * Notes:
 *   - The cone apex is exactly at the pillar's top voxel, so the cone
 *     contains the pillar (no air pocket between pillar and cone).
 *   - The original top-K values are sampled BEFORE any cones are written,
 *     so cones widening from one pillar don't move neighbouring pillars'
 *     apex upward as they fill in.
 *   - Boundary mask is respected if supplied — cones don't bleed outside
 *     the allowed wall region.
 *   - Cones from different pillars OR together where they overlap.
 */
function addPillarCones(
  data: Uint8Array,
  scene: SceneConfig,
  coneAngleDeg: number,
  boundary: BinaryMask | undefined,
): void {
  const { nx, ny, nz } = scene.resolution;
  const dxCell = scene.wall.width / nx;
  const dyCell = scene.wall.height / ny;
  const dzCellVal = (scene.objectZMax - scene.objectZMin) / nz;
  const halfAngleRad = (coneAngleDeg / 2) * (Math.PI / 180);
  const tanHalf = Math.tan(halfAngleRad);
  if (tanHalf <= 0) return;

  // Snapshot the top of each pillar BEFORE writing any cone voxels —
  // otherwise the cones would chain (one cone raises the apparent top of an
  // adjacent column and the next cone would build off the new top).
  const topK = new Int32Array(nx * ny).fill(-1);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      for (let k = nz - 1; k >= 0; k--) {
        if (data[(k * ny + j) * nx + i] === 1) {
          topK[j * nx + i] = k;
          break;
        }
      }
    }
  }

  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const top = topK[j * nx + i] ?? -1;
      if (top < 0) continue;
      // Draw the disc at each k from the apex down to the wall.
      for (let k = top - 1; k >= 0; k--) {
        const dz = (top - k) * dzCellVal;
        const rWorld = dz * tanHalf;
        if (rWorld <= 0) continue;
        const r2 = rWorld * rWorld;
        const dijMax = Math.ceil(rWorld / Math.min(dxCell, dyCell));
        for (let dj = -dijMax; dj <= dijMax; dj++) {
          const nj = j + dj;
          if (nj < 0 || nj >= ny) continue;
          const dy2 = (dj * dyCell) ** 2;
          if (dy2 > r2) continue;
          for (let di = -dijMax; di <= dijMax; di++) {
            const ni = i + di;
            if (ni < 0 || ni >= nx) continue;
            const dx2 = (di * dxCell) ** 2;
            if (dx2 + dy2 > r2) continue;
            if (boundary) {
              const bu = (ni + 0.5) / nx;
              const bv = 1 - (nj + 0.5) / ny;
              if (!sampleMask(boundary, bu, bv)) continue;
            }
            data[(k * ny + nj) * nx + ni] = 1;
          }
        }
      }
    }
  }
}

/** Nearest-neighbour upsample of a coarse grid into a finer grid. */
function upsampleGrid(
  oldData: Uint8Array,
  oldRes: { nx: number; ny: number; nz: number },
  newRes: { nx: number; ny: number; nz: number },
): Uint8Array {
  const { nx: oldNx, ny: oldNy, nz: oldNz } = oldRes;
  const { nx: newNx, ny: newNy, nz: newNz } = newRes;
  const result = new Uint8Array(newNx * newNy * newNz);
  for (let k = 0; k < newNz; k++) {
    const ok = Math.min(Math.floor((k * oldNz) / newNz), oldNz - 1);
    for (let j = 0; j < newNy; j++) {
      const oj = Math.min(Math.floor((j * oldNy) / newNy), oldNy - 1);
      for (let i = 0; i < newNx; i++) {
        const oi = Math.min(Math.floor((i * oldNx) / newNx), oldNx - 1);
        result[(k * newNy + j) * newNx + i] = oldData[(ok * oldNy + oj) * oldNx + oi] ?? 0;
      }
    }
  }
  return result;
}

/**
 * Voxel-level greedy refinement.
 *
 * Walks every currently solid voxel in top-down outside-in order and tries
 * to drop it. Each tentative removal re-simulates only the wall pixels
 * whose light-ray was passing through that voxel, then commits the removal
 * iff the new shadow error either respects `maxError` or strictly improves
 * the current error.
 *
 * Two safeguards keep the result printable:
 *   - The wall-anchor guard prevents removing a k=0 voxel whose column has
 *     surviving voxels above (they would orphan).
 *   - The caller runs `pruneDisconnectedComponents` after refinement as a
 *     belt-and-braces check.
 *
 * Cost: building `pixelVoxels` is one ray-march per pixel (linear in the
 * image size). After that, each candidate removal pays one ray-march per
 * affected pixel, which is small because each voxel only touches a handful
 * of pixels. The pass scales roughly with the surface area of the carved
 * shape, not its volume.
 */
function refineByVoxel(
  data: Uint8Array,
  scene: SceneConfig,
  shadow: BinaryMask,
  maxError: number,
): void {
  const { nx, ny, nz } = scene.resolution;
  const layerStride = nx * ny;
  const grid: VoxelGrid = { nx, ny, nz, data };

  const halfW = scene.wall.width / 2;
  const halfH = scene.wall.height / 2;
  const dxCell = scene.wall.width / nx;
  const dyCell = scene.wall.height / ny;
  const dzCellVal = (scene.objectZMax - scene.objectZMin) / nz;
  const rayStep = dzCellVal / 2;

  const targetW = shadow.width;
  const targetH = shadow.height;
  const numPixels = targetW * targetH;

  // Map each wall pixel's light-ray to the solid voxels it passes through.
  const voxelPixels = new Array<number[] | undefined>(data.length);
  const pixelWX = new Float32Array(numPixels);
  const pixelWY = new Float32Array(numPixels);
  const seen = new Set<number>();
  for (let pj = 0; pj < targetH; pj++) {
    for (let pi = 0; pi < targetW; pi++) {
      const u = (pi + 0.5) / targetW;
      const v = (pj + 0.5) / targetH;
      const wx = (u - 0.5) * scene.wall.width;
      const wy = (0.5 - v) * scene.wall.height;
      const pIdx = pj * targetW + pi;
      pixelWX[pIdx] = wx;
      pixelWY[pIdx] = wy;

      const dx = wx - scene.light.x;
      const dy = wy - scene.light.y;
      const dzTotal = -scene.light.z;
      const len = Math.hypot(dx, dy, dzTotal);
      const numSteps = Math.max(1, Math.ceil(len / rayStep));
      seen.clear();
      for (let s = 0; s <= numSteps; s++) {
        const t = s / numSteps;
        const x = scene.light.x + t * dx;
        const y = scene.light.y + t * dy;
        const z = scene.light.z + t * dzTotal;
        if (z < scene.objectZMin || z > scene.objectZMax) continue;
        const i = Math.floor((x + halfW) / dxCell);
        const j = Math.floor((y + halfH) / dyCell);
        const k = Math.floor((z - scene.objectZMin) / dzCellVal);
        if (i < 0 || i >= nx || j < 0 || j >= ny || k < 0 || k >= nz) continue;
        const vIdx = (k * ny + j) * nx + i;
        if (data[vIdx] !== 1) continue;
        if (seen.has(vIdx)) continue;
        seen.add(vIdx);
        const list = voxelPixels[vIdx];
        if (list) list.push(pIdx);
        else voxelPixels[vIdx] = [pIdx];
      }
    }
  }

  // Initial pixel-state snapshot via a full ray-march on the carved grid.
  const pixelShadowed = new Uint8Array(numPixels);
  for (let p = 0; p < numPixels; p++) {
    pixelShadowed[p] = rayHits(grid, scene, pixelWX[p] ?? 0, pixelWY[p] ?? 0, rayStep) ? 1 : 0;
  }
  let truePos = 0;
  let falsePos = 0;
  let falseNeg = 0;
  for (let p = 0; p < numPixels; p++) {
    const isShadowed = pixelShadowed[p] === 1;
    const isTarget = shadow.data[p] === 1;
    if (isTarget && isShadowed) truePos++;
    else if (!isTarget && isShadowed) falsePos++;
    else if (isTarget && !isShadowed) falseNeg++;
  }
  const currErr = (tp: number, fp: number, fn: number): number => {
    const union = tp + fp + fn;
    return union === 0 ? 0 : (fp + fn) / union;
  };

  // Candidate ordering: outside-in, column-by-column, top-down within column.
  // Matches the main block carving so each pass agrees on which columns to
  // drop entirely vs which to keep tall.
  const candidates: number[] = [];
  for (let v = 0; v < data.length; v++) if (data[v] === 1) candidates.push(v);
  candidates.sort((a, b) => {
    const ka = Math.floor(a / layerStride);
    const kb = Math.floor(b / layerStride);
    const ja = Math.floor((a - ka * layerStride) / nx);
    const ia = a - ka * layerStride - ja * nx;
    const jb = Math.floor((b - kb * layerStride) / nx);
    const ib = b - kb * layerStride - jb * nx;
    const xa = -halfW + (ia + 0.5) * dxCell;
    const ya = -halfH + (ja + 0.5) * dyCell;
    const xb = -halfW + (ib + 0.5) * dxCell;
    const yb = -halfH + (jb + 0.5) * dyCell;
    const da = Math.hypot(xa - scene.light.x, ya - scene.light.y);
    const db = Math.hypot(xb - scene.light.x, yb - scene.light.y);
    if (Math.abs(db - da) > 1e-6) return db - da;
    const colA = ja * nx + ia;
    const colB = jb * nx + ib;
    if (colA !== colB) return colA - colB;
    return kb - ka;
  });

  const snap: { p: number; ns: number }[] = [];
  for (const v of candidates) {
    if (data[v] !== 1) continue;
    const k = Math.floor(v / layerStride);
    // Column-contiguity guard: only remove this voxel if its column has
    // no solid voxels above (otherwise the removal would orphan them).
    const j = Math.floor((v - k * layerStride) / nx);
    const i = v - k * layerStride - j * nx;
    let hasUpperSolid = false;
    for (let kk = k + 1; kk < nz; kk++) {
      if (data[kk * layerStride + j * nx + i] === 1) {
        hasUpperSolid = true;
        break;
      }
    }
    if (hasUpperSolid) continue;
    data[v] = 0;
    snap.length = 0;
    let dTP = 0;
    let dFP = 0;
    let dFN = 0;
    const affected = voxelPixels[v] ?? [];
    for (const p of affected) {
      const oldShad = pixelShadowed[p] ?? 0;
      if (oldShad !== 1) continue;
      const newShad = rayHits(grid, scene, pixelWX[p] ?? 0, pixelWY[p] ?? 0, rayStep) ? 1 : 0;
      if (newShad === oldShad) continue;
      snap.push({ p, ns: newShad });
      const isT = shadow.data[p] === 1;
      if (isT) {
        dTP--;
        dFN++;
      } else {
        dFP--;
      }
    }
    const newTP = truePos + dTP;
    const newFN = falseNeg + dFN;
    const newFP = falsePos + dFP;
    const oldE = currErr(truePos, falsePos, falseNeg);
    const newE = currErr(newTP, newFP, newFN);
    const okInBudget = newE <= maxError;
    const okPullingDown = oldE > maxError && newE < oldE - 1e-9;
    if (okInBudget || okPullingDown) {
      truePos = newTP;
      falseNeg = newFN;
      falsePos = newFP;
      for (const s of snap) pixelShadowed[s.p] = s.ns;
    } else {
      data[v] = 1;
    }
  }
}

/**
 * In-place pruning: keeps only solid voxels reachable from the wall layer
 * (`k = 0`) via 6-connectivity (face-adjacent neighbours). Disconnected
 * islands are zeroed out so the printed object is a single connected piece.
 */
function pruneDisconnectedComponents(
  data: Uint8Array,
  nx: number,
  ny: number,
  nz: number,
): void {
  const visited = new Uint8Array(data.length);
  // BFS frontier: indices.
  const queue: number[] = [];
  // Seed every wall-touching solid voxel.
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const idx = (0 * ny + j) * nx + i;
      if (data[idx] === 1) {
        visited[idx] = 1;
        queue.push(idx);
      }
    }
  }
  const layerStride = nx * ny;
  while (queue.length > 0) {
    const idx = queue.pop() ?? 0;
    const k = Math.floor(idx / layerStride);
    const j = Math.floor((idx - k * layerStride) / nx);
    const i = idx - k * layerStride - j * nx;
    // 6 face-adjacent neighbours.
    if (i > 0) {
      const n = idx - 1;
      if (data[n] === 1 && !visited[n]) { visited[n] = 1; queue.push(n); }
    }
    if (i < nx - 1) {
      const n = idx + 1;
      if (data[n] === 1 && !visited[n]) { visited[n] = 1; queue.push(n); }
    }
    if (j > 0) {
      const n = idx - nx;
      if (data[n] === 1 && !visited[n]) { visited[n] = 1; queue.push(n); }
    }
    if (j < ny - 1) {
      const n = idx + nx;
      if (data[n] === 1 && !visited[n]) { visited[n] = 1; queue.push(n); }
    }
    if (k > 0) {
      const n = idx - layerStride;
      if (data[n] === 1 && !visited[n]) { visited[n] = 1; queue.push(n); }
    }
    if (k < nz - 1) {
      const n = idx + layerStride;
      if (data[n] === 1 && !visited[n]) { visited[n] = 1; queue.push(n); }
    }
  }
  // Zero out unreached solids.
  for (let v = 0; v < data.length; v++) {
    if (data[v] === 1 && !visited[v]) data[v] = 0;
  }
}

/** Sample a light-ray ground-truth: does it hit any solid voxel? */
function rayHits(
  grid: VoxelGrid,
  scene: SceneConfig,
  wx: number,
  wy: number,
  step: number,
): boolean {
  const halfW = scene.wall.width / 2;
  const halfH = scene.wall.height / 2;
  const dxCell = scene.wall.width / grid.nx;
  const dyCell = scene.wall.height / grid.ny;
  const dzCell = (scene.objectZMax - scene.objectZMin) / grid.nz;
  const dx = wx - scene.light.x;
  const dy = wy - scene.light.y;
  const dz = -scene.light.z;
  const len = Math.hypot(dx, dy, dz);
  const numSteps = Math.max(1, Math.ceil(len / step));
  for (let s = 0; s <= numSteps; s++) {
    const t = s / numSteps;
    const z = scene.light.z + t * dz;
    if (z < scene.objectZMin || z > scene.objectZMax) continue;
    const x = scene.light.x + t * dx;
    const y = scene.light.y + t * dy;
    const i = Math.floor((x + halfW) / dxCell);
    const j = Math.floor((y + halfH) / dyCell);
    const k = Math.floor((z - scene.objectZMin) / dzCell);
    if (i < 0 || i >= grid.nx || j < 0 || j >= grid.ny || k < 0 || k >= grid.nz) continue;
    if ((grid.data[gridIndex(grid.nx, grid.ny, i, j, k)] ?? 0) === 1) return true;
  }
  return false;
}

export interface GeneratePillarsOptions {
  readonly scene: SceneConfig;
  readonly shadow: BinaryMask;
  readonly boundary?: BinaryMask;
  /**
   * Subsample the target shadow image AND snap pillar positions to this grid
   * step (in voxel cells). Bigger value → fewer pillars, looser fit.
   */
  readonly pixelStride?: number;
  /** Radius (in voxels) added to each pillar's xy footprint. `0` = single-voxel column. */
  readonly pieceRadius?: number;
  /**
   * 0..1 — how much to vary each pillar from the strict grid:
   *   - 0: every pillar is a single voxel at its snapped grid cell (sharpest shadow)
   *   - 1: pillars can pick up random neighbours and shift their cell by ±1
   *
   * Higher variability looks more organic but widens shadow slabs and shifts
   * them slightly, increasing false-positive shadow area.
   */
  readonly variability?: number;
  /** Seed for deterministic randomness. */
  readonly seed?: number;
}

/**
 * Wall-anchored pillar mode with **near-wall pillar placement**.
 *
 * For each black target shadow pixel `P_w`, the pillar sits close to the
 * wall pixel itself (`r ≈ 0.85` of the way from the bulb), so its shadow
 * line is short and stays close to `P_w`. A pillar at fraction `r` along the
 * `L → P_w` radial casts a shadow slab whose end is `1/r` wider than its
 * footprint, so small `r` (near the bulb) magnifies the footprint heavily
 * and leaks into white target areas; large `r` (near the wall) keeps the
 * slab almost the same width as the pillar footprint, giving tight,
 * precise shadow.
 *
 * `r` per pillar is the higher of (a) the static target `0.85` and (b) the
 * smallest safe r found by walking from `P_w` inward to the first white
 * target pixel — that walk only matters when the target has thin features
 * where 0.85 would already put the pillar's xy inside a white region.
 */
export function generatePillars(opts: GeneratePillarsOptions): GenerationResult {
  const { scene, shadow, boundary } = opts;
  const stride = Math.max(1, opts.pixelStride ?? 2);
  const pieceRadius = Math.max(0, opts.pieceRadius ?? 0);
  const variability = Math.max(0, Math.min(1, opts.variability ?? 0.4));
  const seed = opts.seed ?? 1;

  const { nx, ny, nz } = scene.resolution;
  const data = new Uint8Array(nx * ny * nz);
  const requiredZTop = new Float32Array(nx * ny);

  const halfW = scene.wall.width / 2;
  const halfH = scene.wall.height / 2;
  const dxCell = scene.wall.width / nx;
  const dyCell = scene.wall.height / ny;
  const R_TARGET = 0.85;
  const R_MAX = 0.97;
  const R_MIN = 0.05;
  // Pillars too close to the bulb projection need near-max height to cover
  // anything; skipped to avoid the "tall wall" artefact.
  const minPillarDistFromLight = 2 * Math.min(dxCell, dyCell);

  // Collect every candidate target pixel (subsampled by stride) with its
  // distance from the bulb projection, then process them outermost-first.
  // After placing a pillar, mark every wall pixel its shadow line covers as
  // "already shadowed"; any subsequent inner pixel falling on the same line
  // is then redundant and skipped. This is greedy set-cover with the natural
  // observation that an outer pillar's shadow line passes inward through the
  // body, so far pillars cover near pixels on the same radial.
  interface Candidate {
    readonly pi: number;
    readonly pj: number;
    readonly wx: number;
    readonly wy: number;
    readonly dist: number;
  }
  const candidates: Candidate[] = [];
  for (let pj = 0; pj < shadow.height; pj += stride) {
    for (let pi = 0; pi < shadow.width; pi += stride) {
      if (!cellHasBlackPixel(shadow, pi, pj, stride)) continue;
      const u = (pi + stride / 2) / shadow.width;
      const v = (pj + stride / 2) / shadow.height;
      const wx = (u - 0.5) * scene.wall.width;
      const wy = (0.5 - v) * scene.wall.height;
      const dist = Math.hypot(wx - scene.light.x, wy - scene.light.y);
      candidates.push({ pi, pj, wx, wy, dist });
    }
  }
  candidates.sort((a, b) => b.dist - a.dist);

  const covered = new Uint8Array(shadow.width * shadow.height);

  for (const cand of candidates) {
    if (covered[cand.pj * shadow.width + cand.pi]) continue;
    const { wx, wy } = cand;

    const rSafe = smallestSafeR(shadow, scene, wx, wy, R_MIN, R_MAX);
    const r = Math.max(R_TARGET, rSafe);
    if (r >= R_MAX) continue;

    const xp = scene.light.x + r * (wx - scene.light.x);
    const yp = scene.light.y + r * (wy - scene.light.y);
    const ipRaw = Math.floor(((xp + halfW) / scene.wall.width) * nx);
    const jpRaw = Math.floor(((yp + halfH) / scene.wall.height) * ny);
    let ipBase = Math.floor(ipRaw / stride) * stride;
    let jpBase = Math.floor(jpRaw / stride) * stride;
    // Per-pillar positional jitter so the cluster doesn't look like a grid.
    // Limited to a small range that scales with `variability`; the resulting
    // shadow shifts by ≤ 1 image pixel which is acceptable.
    if (variability > 0) {
      const posRng = mulberry32((cand.pi * 12_500_011) ^ (cand.pj * 47_293) ^ seed);
      const maxOffset = Math.max(1, Math.floor(stride * 0.5));
      const jitterRange = Math.round(variability * maxOffset);
      if (jitterRange > 0) {
        const jx = Math.floor(posRng() * (jitterRange * 2 + 1)) - jitterRange;
        const jy = Math.floor(posRng() * (jitterRange * 2 + 1)) - jitterRange;
        ipBase += jx;
        jpBase += jy;
      }
    }
    const ip = ipBase;
    const jp = jpBase;
    if (ip < 0 || ip >= nx || jp < 0 || jp >= ny) continue;

    if (boundary) {
      const bu = (ip + 0.5) / nx;
      const bv = 1 - (jp + 0.5) / ny;
      if (!sampleMask(boundary, bu, bv)) continue;
    }

    const xpActual = -halfW + (ip + 0.5) * dxCell;
    const ypActual = -halfH + (jp + 0.5) * dyCell;
    const distFromLight = Math.hypot(
      xpActual - scene.light.x,
      ypActual - scene.light.y,
    );
    if (distFromLight < minPillarDistFromLight) continue;
    const t = averageT(scene.light, xpActual, ypActual, wx, wy);
    if (!Number.isFinite(t) || t <= 0 || t >= 1) continue;
    const zTop = scene.light.z * (1 - t);

    const idx = jp * nx + ip;
    if (zTop > (requiredZTop[idx] ?? 0)) {
      requiredZTop[idx] = zTop;
    }

    // Mark the wall pixels this pillar's shadow line covers, so any inner
    // target pixel on the same radial is skipped.
    markShadowLine(covered, shadow.width, shadow.height, scene, xpActual, ypActual, zTop);
  }

  let solidCount = 0;
  for (let jp = 0; jp < ny; jp++) {
    for (let ip = 0; ip < nx; ip++) {
      const zTop = requiredZTop[jp * nx + ip] ?? 0;
      if (zTop <= scene.objectZMin) continue;
      // Build an irregular footprint so the cluster doesn't look like a
      // perfectly regular grid of identical squares. Always include the
      // central column; randomly add cardinal / diagonal neighbours.
      const footprint = randomFootprint(ip, jp, seed, pieceRadius, variability);
      for (const [ddx, ddy] of footprint) {
        const i = ip + ddx;
        const j = jp + ddy;
        if (i < 0 || i >= nx || j < 0 || j >= ny) continue;
        for (let k = 0; k < nz; k++) {
          const z = scene.objectZMin + ((k + 0.5) / nz) * (scene.objectZMax - scene.objectZMin);
          if (z > zTop) break;
          const dataIdx = gridIndex(nx, ny, i, j, k);
          if (data[dataIdx] === 0) {
            data[dataIdx] = 1;
            solidCount++;
          }
        }
      }
    }
  }

  const grid: VoxelGrid = { nx, ny, nz, data };
  const accuracy = simulationAccuracy(grid, scene, shadow);
  return {
    grid,
    stats: {
      solidCount,
      shadowCoverage: accuracy.coverage,
      shadowPrecision: accuracy.precision,
      shadowError: accuracy.error,
      boundaryCoverage: boundary ? columnCoverage(grid, boundary) : 1,
    },
  };
}

/**
 * Mark every wall pixel along the pillar's shadow line as covered. The line
 * runs from `(xpActual, ypActual)` (pillar base on the wall) to the projected
 * top of the pillar `(s · xpActual, s · ypActual)` where `s = Lz / (Lz - zTop)`.
 */
function markShadowLine(
  covered: Uint8Array,
  width: number,
  height: number,
  scene: SceneConfig,
  xpActual: number,
  ypActual: number,
  zTop: number,
): void {
  if (zTop <= 0 || zTop >= scene.light.z) return;
  const s = scene.light.z / (scene.light.z - zTop);
  const dx = scene.light.x + s * (xpActual - scene.light.x) - xpActual;
  const dy = scene.light.y + s * (ypActual - scene.light.y) - ypActual;
  const dist = Math.hypot(dx, dy);
  if (dist < 1e-6) return;
  const stepWorld = 0.5 * Math.min(scene.wall.width / width, scene.wall.height / height);
  const numSteps = Math.max(1, Math.ceil(dist / stepWorld));
  const halfW = scene.wall.width / 2;
  const halfH = scene.wall.height / 2;
  for (let i = 0; i <= numSteps; i++) {
    const tStep = i / numSteps;
    const wx = xpActual + tStep * dx;
    const wy = ypActual + tStep * dy;
    const u = (wx + halfW) / scene.wall.width;
    const v = 1 - (wy + halfH) / scene.wall.height;
    if (u < 0 || u > 1 || v < 0 || v > 1) continue;
    const pi = Math.min(Math.floor(u * width), width - 1);
    const pj = Math.min(Math.floor(v * height), height - 1);
    covered[pj * width + pi] = 1;
  }
}

/**
 * Per-pillar footprint pattern: always the central cell, plus a deterministic
 * random subset of the 8 surrounding cells. `pieceRadius` extends the random
 * sampling to a `(2·pieceRadius + 1) × (2·pieceRadius + 1)` window. The
 * randomness is keyed by `(ip, jp, seed)` so the same scene reproduces the
 * same pattern, but each pillar in the cluster gets its own irregular blob
 * shape rather than a square.
 */
function randomFootprint(
  ip: number,
  jp: number,
  seed: number,
  pieceRadius: number,
  variability: number,
): readonly (readonly [number, number])[] {
  // Always include the central column. Even at variability = 0 we still
  // honour `pieceRadius` (a deterministic, square dilation).
  const cells: [number, number][] = [[0, 0]];
  if (pieceRadius > 0) {
    for (let dy = -pieceRadius; dy <= pieceRadius; dy++) {
      for (let dx = -pieceRadius; dx <= pieceRadius; dx++) {
        if (dx === 0 && dy === 0) continue;
        cells.push([dx, dy]);
      }
    }
  }
  if (variability <= 0) return cells;
  const rng = mulberry32((ip * 73856093) ^ (jp * 19349663) ^ seed);
  const ringR = pieceRadius + 1;
  // Probability scales linearly with `variability`. Cardinal cells of the
  // next ring most likely; outer rings drop off with Chebyshev distance.
  for (let dy = -ringR; dy <= ringR; dy++) {
    for (let dx = -ringR; dx <= ringR; dx++) {
      if (Math.abs(dx) <= pieceRadius && Math.abs(dy) <= pieceRadius) continue;
      const cheb = Math.max(Math.abs(dx), Math.abs(dy));
      const isCardinal = (Math.abs(dx) === 0) !== (Math.abs(dy) === 0);
      const base = cheb === ringR
        ? (isCardinal ? 0.55 : 0.3)
        : 0.18 / cheb;
      if (rng() < base * variability) cells.push([dx, dy]);
    }
  }
  return cells;
}

/**
 * Walk along the radial from `(wx, wy)` toward `(L.x, L.y)` and return the
 * smallest `r` for which every sampled point at fractions `r' ∈ [r, 1]` is
 * BLACK in `shadow`. The pillar's shadow line is safe (no leakage into
 * white) for any `r ≥` this returned value.
 *
 * Returns `rMin` if the entire walk to `rMin` stays black, or some
 * intermediate value when a white pixel is hit.
 */
function smallestSafeR(
  shadow: BinaryMask,
  scene: SceneConfig,
  wx: number,
  wy: number,
  rMin: number,
  rMax: number,
): number {
  const halfW = scene.wall.width / 2;
  const halfH = scene.wall.height / 2;
  const dx = wx - scene.light.x;
  const dy = wy - scene.light.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 1e-6) return rMax;
  const pixelStepWorld =
    0.5 * Math.min(scene.wall.width / shadow.width, scene.wall.height / shadow.height);
  const numSteps = Math.ceil(dist / pixelStepWorld);
  let lastGoodR = rMax;
  for (let i = 1; i <= numSteps; i++) {
    const r = 1 - (i * pixelStepWorld) / dist;
    if (r < rMin) return Math.max(lastGoodR, rMin);
    const checkX = scene.light.x + r * dx;
    const checkY = scene.light.y + r * dy;
    const u = (checkX + halfW) / scene.wall.width;
    const v = 1 - (checkY + halfH) / scene.wall.height;
    if (!sampleMask(shadow, u, v)) {
      // Hit white. Pillar must stay at the previous (more outward) position.
      return lastGoodR;
    }
    lastGoodR = r;
  }
  return Math.max(lastGoodR, rMin);
}

/**
 * Average of the X and Y parametric `t`s along the light→wall ray. When the
 * quantised cell centre is slightly off the exact ray, X and Y disagree on
 * `t`; the mean is the best symmetric compromise.
 */
function averageT(
  light: { x: number; y: number; z: number },
  xCell: number,
  yCell: number,
  wx: number,
  wy: number,
): number {
  const dx = wx - light.x;
  const dy = wy - light.y;
  if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) return Number.POSITIVE_INFINITY;
  const tx = Math.abs(dx) >= 1e-6 ? (xCell - light.x) / dx : Number.NaN;
  const ty = Math.abs(dy) >= 1e-6 ? (yCell - light.y) / dy : Number.NaN;
  if (Number.isNaN(tx)) return ty;
  if (Number.isNaN(ty)) return tx;
  return (tx + ty) / 2;
}

/** True if any pixel inside the `(stride × stride)` cell anchored at `(pi, pj)` is black. */
function cellHasBlackPixel(
  mask: BinaryMask,
  pi: number,
  pj: number,
  stride: number,
): boolean {
  const jEnd = Math.min(pj + stride, mask.height);
  const iEnd = Math.min(pi + stride, mask.width);
  for (let j = pj; j < jEnd; j++) {
    for (let i = pi; i < iEnd; i++) {
      if (mask.data[j * mask.width + i] === 1) return true;
    }
  }
  return false;
}

interface SimAccuracy {
  readonly coverage: number;
  readonly precision: number;
  readonly error: number;
}

function simulationAccuracy(
  grid: VoxelGrid,
  scene: SceneConfig,
  target: BinaryMask,
): SimAccuracy {
  const sim = simulateShadow(grid, scene, target.width, target.height);
  let truePos = 0;
  let falsePos = 0;
  let falseNeg = 0;
  for (let i = 0; i < target.data.length; i++) {
    const t = target.data[i] === 1;
    const s = sim.data[i] === 1;
    if (t && s) truePos++;
    else if (s && !t) falsePos++;
    else if (t && !s) falseNeg++;
  }
  const coverage = truePos + falseNeg === 0 ? 1 : truePos / (truePos + falseNeg);
  const precision = truePos + falsePos === 0 ? 1 : truePos / (truePos + falsePos);
  // Jaccard-style mismatch: union of target and simulated minus their
  // intersection, normalised by the union. 0 = perfect match.
  const union = truePos + falsePos + falseNeg;
  const error = union === 0 ? 0 : (falsePos + falseNeg) / union;
  return { coverage, precision, error };
}

/** Fraction of black `boundary` cells whose voxel column has at least one solid voxel. */
function columnCoverage(grid: VoxelGrid, boundary: BinaryMask): number {
  let total = 0;
  let covered = 0;
  for (let bj = 0; bj < boundary.height; bj++) {
    for (let bi = 0; bi < boundary.width; bi++) {
      if (boundary.data[bj * boundary.width + bi] !== 1) continue;
      total++;
      const u = (bi + 0.5) / boundary.width;
      const v = 1 - (bj + 0.5) / boundary.height;
      const i = Math.min(Math.floor(u * grid.nx), grid.nx - 1);
      const j = Math.min(Math.floor(v * grid.ny), grid.ny - 1);
      let any = false;
      for (let k = 0; k < grid.nz; k++) {
        if (gridGet(grid, i, j, k)) {
          any = true;
          break;
        }
      }
      if (any) covered++;
    }
  }
  return total === 0 ? 1 : covered / total;
}

/**
 * Render the actual cast shadow of `grid` onto a wall-sized image of
 * `(width, height)` pixels by ray-marching from the light source through the
 * centre of each wall pixel.
 */
export function simulateShadow(
  grid: VoxelGrid,
  scene: SceneConfig,
  width: number,
  height: number,
): BinaryMask {
  const data = new Uint8Array(width * height);
  const dz = (scene.objectZMax - scene.objectZMin) / scene.resolution.nz;
  const step = dz / 2;
  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) {
      const u = (i + 0.5) / width;
      const v = (j + 0.5) / height;
      const wx = (u - 0.5) * scene.wall.width;
      const wy = (0.5 - v) * scene.wall.height;
      const blocked = rayHitsAnyVoxel(grid, scene, scene.light, { x: wx, y: wy, z: 0 }, step);
      data[j * width + i] = blocked ? 1 : 0;
    }
  }
  return { width, height, data };
}

function rayHitsAnyVoxel(
  grid: VoxelGrid,
  scene: SceneConfig,
  origin: { x: number; y: number; z: number },
  target: { x: number; y: number; z: number },
  step: number,
): boolean {
  const dx = target.x - origin.x;
  const dy = target.y - origin.y;
  const dz = target.z - origin.z;
  const len = Math.hypot(dx, dy, dz);
  const steps = Math.ceil(len / step);
  const sceneDx = scene.wall.width / scene.resolution.nx;
  const sceneDy = scene.wall.height / scene.resolution.ny;
  const sceneDz = (scene.objectZMax - scene.objectZMin) / scene.resolution.nz;
  const x0 = -scene.wall.width / 2;
  const y0 = -scene.wall.height / 2;
  const z0 = scene.objectZMin;
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    const z = origin.z + dz * t;
    if (z < scene.objectZMin || z > scene.objectZMax) continue;
    const x = origin.x + dx * t;
    const y = origin.y + dy * t;
    const i = Math.floor((x - x0) / sceneDx);
    const j = Math.floor((y - y0) / sceneDy);
    const k = Math.floor((z - z0) / sceneDz);
    if (gridGet(grid, i, j, k)) return true;
  }
  return false;
}
