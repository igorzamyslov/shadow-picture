# Shadow-Picture — Concept

A small browser app that turns a black-and-white image into a 3D-printable
cluster of wall-anchored pillars whose **collective shadow** matches the
picture. Everything runs client-side; no server.

## Inputs

| Input | Required | Meaning |
|------|---------|---------|
| **Shadow image** (`A`) | yes | The shadow on the wall. Black = shadow. |
| **Boundary image** (`B`) | no | Where material is allowed. Black = allowed column. |

Both are interpreted as black-and-white via a luminance threshold (configurable).

## Geometry

```
viewer  →  ●  L = (Lx, Ly, Lz)
           │
       wall (z = 0)        light hovers just above the tallest pillar
       ░░░░░░░░░░░         and the pillars stand on the wall, casting
       │█ │ █│  │ ▌█       long radial shadows outward
       │ █│██│  │█ ▌
       ───────────────  ← back wall (the picture forms here)
```

- **Wall** lies in the plane `z = 0`. The shadow image `A` maps onto this wall.
- **Pillars** are vertical voxel columns standing on the wall (each pillar
  has its base at `z = 0` and extends up to its own `z_top`).
- **Light source** is a point at `L = (Lx, Ly, Lz)` hovering above the pillars
  (`Lz` is auto-picked at `1.1 · objectZMax` unless overridden).

## Defaults

| Parameter | Default | Notes |
|----------|---------|-------|
| Wall size | larger side = 200 mm, aspect from shadow image | controllable |
| Object Z range | `[0, max(40, wallSize/3)]` mm | starts at wall surface |
| Light position | `(0, 0, 1.15·objectZMax)` mm | bulb centred over cluster |
| Voxel resolution | 60 × 60 × 30 | fixed |
| Threshold | 128 / 255 | for binarising |
| Precision | 6 of 10 | sets `pixelStride` |

## Algorithm — wall-anchored pillars

For each black target shadow pixel `P_w = (x_w, y_w, 0)`:

1. **Subsample** the target shadow `A` by `pixelStride` (auto-derived from the
   precision slider: precision=10 → stride=1, precision=1 → stride=10).
2. Pick a per-pillar `r` by jittering the base fraction (auto = 0.3) by
   `±heightVariation/2` (auto = 0.45). Different `r` per pillar → different
   heights → the cluster reads as stair-stepped tiles rather than a flat slab.
3. Compute the pillar position at that `r` along the radial from `(L.x, L.y)`
   to `(x_w, y_w)`:
   `xp = L.x + r·(x_w − L.x), yp = L.y + r·(y_w − L.y)`.
4. **Snap** `(xp, yp)` to a grid of `pixelStride` voxel cells so adjacent
   rays can't fill adjacent cells — this is what produces visible gaps
   between pillars.
5. Compute the height that makes the shadow land on `P_w`:
   `z_top = L.z · (1 − t)` where `t` is the parametric distance to the
   snapped cell centre along the light → wall-pixel ray.

Pillars sharing the same `(i, j)` column collapse into a single pillar at the
max required height. Each pillar is dilated to a 3×3 xy footprint and filled
from `z = 0` up to its `z_top`.

The light is auto-placed just barely above the tallest possible pillar
(`1.1 · zMax`) so it sits among the tops of the pieces and shadows fan
radially across the (typically much larger) wall.

## Mesh export

After computing the solid voxel set, we emit a **surface mesh**:

- For each solid voxel, emit a face only when the neighbouring voxel in that
  direction is empty / outside the grid.
- Each face = two triangles → STL ASCII + binary. The binary header carries
  scene metadata so the recipient can rebuild the physical light setup.

## UI

Single-page React app, two columns:

- **Left** — file pickers (shadow + optional boundary), wall size, light X/Y,
  light height (auto/manual), threshold, precision, wall-overlay toggles,
  export button, stats panel.
- **Right** — Three.js viewer: the wall plane (with optional target /
  simulated / boundary overlays in distinct hues), the pillar mesh, the light
  marker, the light's projection frustum.

## Stack

- Vite + React + TypeScript (strict).
- Three.js for the 3D viewer.
- Vitest for unit tests on the pure library (geometry / pillars / mesh / STL).
- ESLint `@typescript-eslint/strict-type-checked` + `stylistic-type-checked`,
  Prettier.
- `npm run check` → `typecheck && lint && test && build`.
