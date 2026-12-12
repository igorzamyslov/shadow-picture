# Shadow-Picture — Concept

A wall piece: a board with one bare bulb poking up through a hole, and a cluster
of small 3D-printed blocks glued round it. With the lamp off the blocks read as
an abstract heap of offcuts (scatter mode) or as a tiled second picture
(mosaic mode). With the lamp on, their shadow on the board draws the picture.
The tool runs in the browser: picture in, preview and build kit out. The goal
is the photos in [`docs/redesign/reference/`](./docs/redesign/reference/) (odd
unlit, even lit); the design is [`docs/redesign/spec.md`](./docs/redesign/spec.md)
(its §12 overrides the rest). Where they differ, this document follows the code.

## 1. Geometry

Board at `z = 0`; lamp axis normal to it at `(Lx, Ly)`; emitter centre at
height `Lz` (default 40 mm). Everything is reasoned in polar coordinates
`(r, θ)` about the axis.

**Magnification.** A solid point at radius `r` and height `h` casts to
`R = r·Lz/(Lz − h)`, i.e. magnification `m = Lz/(Lz − h)`.

**Polar profile.** The picture is reduced to its dark runs `[a_k, b_k]` along
720 rays from the axis (`profile.ts`). A board point on ray θ at radius `p` is
dark iff some solid nearer the axis on that ray reaches `≥ p`. A later run's
inner edge `a_k` is taken where the bin's edge rays meet it, if nearer than
the centre ray's; otherwise an edge lying close to a ray (the bird's wing)
becomes a staircase that convex chips touch only at its corners.

**The light cone.** Setting `R = b_k` gives `h = Lz·(1 − r/b_k)`: every point
on this surface casts exactly onto the outline, wherever it sits on the ray.
Each piece's top is

    h(x, y) = max( h_min, min( cone(x, y), plane(x, y), glassClear(r) ) )

with `h_min = 1.5 mm`. `plane` is absent for a cone-topped piece and a low,
possibly tilted plane otherwise; `glassClear` keeps every solid ≥ 6 mm from the
glass sphere. Because no top exceeds the cone, no piece can throw shadow past
the outline (except by `h_min`). The cone is curved where the outline curves
and has a vertical cliff where `b` jumps between bins (`cone.ts`).

**Only the outermost piece per ray is cone-topped**: it decides where the
ray's shadow ends. Cone-topping inner pieces would build a volcano round the
lamp, put the softest edges into the picture, and contradict the photos' low
interior. So inner pieces are 4–12 mm with tilted tops, and the cluster's
interior stays partly lit ("inner leak", ~30–35 % in scatter; reported).

**Constant magnification.** Rim pieces sit at `r ≈ ρ·b_1(θ)`, so the cluster
is the picture shrunk about the lamp by the cluster size `ρ` and `m ≈ 1/ρ`
everywhere. Default `ρ = 0.55` (`m ≈ 1.8`); the UI offers 0.45–0.70.

**Depth-staggered coverage.** A seam pass raises every bin at a seam between
chips to coverage ≥ 2 with a chip further in or out (`0.7–1.3 × ρ·b`); being
cone-topped it still casts to `b`, so a small placement error opens no crack.

**The emitter is a 3D ellipsoid**, default 8 mm wide × 4 mm tall, inside a
45 mm glass that is used only for keep-out. A rim chip at `ρ·b` gives a
penumbra of

    lateral·(1/ρ − 1)  +  axial·b·(1 − ρ)/(ρ·Lz)

The axial term grows with `b/Lz` and dominates on a large picture; with the
defaults it is 16.4 mm on the blob fixture. The picture is opened/closed at
`max(penumbra/2, 1.5 mm)` before solving, and runs on a ray closer than
`max(10 mm, penumbra)` are merged: detail finer than the penumbra cannot
survive and would only cost pieces.

**Sensitivity to the lamp.** The shadow tip moves with the emitter:
`dR/dLz = −b·(1/ρ − 1)/Lz` (about −2.5 mm per mm at `b = 120 mm`; a lower
lamp makes the picture larger); a test pins the mean shift on a 110 mm disc
for `Lz − 2 mm` below 12 mm. Constant magnification keeps this close to a
uniform scaling. A lateral offset `δ` shifts the picture by about `(m − 1)·δ`.
Hence the gnomon (§5) and the build guide's `Lz ± 1 mm` and hole `± 1 mm`.

**Lamp position** (`chooseLamp`): among target points deep enough to clear
the glass, the most star-shaped view with fewest later runs. If rim chips
cannot clear the glass (spec amendment 6 gate) the solve still runs and a
warning says how much to enlarge the picture; the spec says to refuse.

## 2. Scatter mode (`scatter.ts`, `chips.ts`)

Pieces are convex "chips" cut like offcuts: 4–6 straight sides with a parallel
pair, ± 1.5 mm vertex jitter, length lognormal with median 25 mm (12–45 mm) at a
400 mm board, aspect 1.5–3, never near-rotationally-symmetric. The few↔many
dial sets a budget of 30–60 pieces and scales chip size.

1. **Strays** (later runs, e.g. a detached wing): greedy chip cover per run,
   chips hugging the run's inner edge `a_k`, slid toward the lamp until they
   touch it. Done first because they need the room near the main run;
   uncovered bins are reported as dropped features.
2. **Rim cover**: greedy set cover of first-run bins: for the widest
   uncovered span, 16 seeded candidates near `ρ·b_1`, valid ones scored
   `bins covered − 20·max(0, r_out/r_in − 1.25)`; on failure shrink, then
   sweep depth. Bins nothing fits are reported INFEASIBLE.
3. **Seams**: the depth-staggered second layer described above.
4. **Grow, fill, grow**: placed chips are enlarged toward 1–3 mm from their
   neighbours; low inner chips pack the largest holes left between the socket
   and `ρ·b_1`; a last growth pass closes what remains.
5. **Repair** (`repair.ts`): steps 1–4 assume a point source. This pass
   simulates the soft shadow, finds lit patches of the picture beyond the
   cluster zone, and for each tries: stretch a cone-topped chip beside them
   over their rays, cone-top a low chip under them, or add a chip (at most 6).
   A fix is kept only if re-simulating its window confirms less lit area at
   no more than a quarter as much added spill. Metrics reuse the final field.

The spec orders these rim → inner → strays; the code places strays first.

## 3. Mosaic mode (`mosaic.ts`, `tiling.ts`)

Active when a silhouette B is given. The cluster _is_ B, tiled.

1. **Fit B**: grid search over lamp position (10 mm lattice, 12 shortlisted)
   and B's anchor; scale follows in closed form so that `median(ρ_B)` is near
   0.65, B stays 5 mm inside the picture, `b_1/ρ_B ≤ 3`, and the lamp is deep
   enough inside B. B is never rotated. Overhang beyond the picture is
   reported.
2. **Tile B** on the raster: `shards` (recursive straight cuts) or `masonry`
   (coursed rectangles). Each tile sits ≥ g/2 inside its cell, so the gap is
   guaranteed. A cut meeting B's outline within 22° of a ray from the lamp is
   rejected, because a gap along a ray lets a light spoke through the picture.
   Tile side is sized from the dial (22.5 → 13 mm at a 400 mm board,
   geometric), count capped at 55–130. Masonry is level courses cut by B.
3. **Heights**: the outermost tile on each ray is cone-topped (capped flat if a
   build rule would be broken, never below the cone where it is outermost).
   Others are flat at 8–15 mm, 20 % tilted 8–20°, a 3–5 mm disc near the lamp,
   and no two neighbours within 1 mm of each other. Every tile is re-checked
   against the build rules and dropped if it fails.
4. Later runs past B's outline are not drawn; they are reported as dropped.

## 4. Simulation and metrics

**Simulator** (`heightfield.ts`, `simulate.ts`). The assembly is rasterised to
a height map, each pixel evaluated from the analytic top formula. For each
emitter sample (32 Halton points in the ellipsoid, never fewer) every ray from
the sample is marched outward keeping the running maximum of
`|q|·sz/(sz − H(q))`; a board point is dark for that sample iff the maximum
before it reaches it. The average is the soft shadow; O(pixels) per sample,
exact for a heightfield. A spread-out subset of samples runs everywhere; only
the band where it disagrees gets the rest, and empty rays are skipped. Metrics
use a 1 mm pitch, previews 0.5 mm. Tests hold it within 0.3 mm (mean) of an
analytic point-source edge, and a brute-force ray march puts a solved disc's
edge within 1 mm of the disc in ≥ 97 % of directions. Ambient light is display-only (the spec put it in the sim).

**Metrics** (`metrics.ts`). A pixel is dark at ≥ 50 % emitter occlusion.
Scored against the raw picture the user drew, not the filtered profile; pixels
under a footprint are skipped (you cannot see shadow under a block). The
cluster zone `r ≤ 1.15·ρ·b_1(θ)` is scored separately as inner leak, because a
lit interior is the intended look. Beyond it: lit target area (mm² and %),
IoU, coverage, spill (dark outside the target, over target area), outline
error (where the 50 % contour ends along each ray, to the nearest picture
edge, mean and p95), per-run coverage, plus pieces, tallest piece and a
filament estimate (1.2 mm walls, 0.8 mm skins, 15 % infill, PLA).

## 5. Build rules and kit

**Rules** (`rules.ts`, re-checked independently of the solvers): footprint
inradius ≥ 2 mm, area ≥ 25 mm²; chips convex (mosaic tiles may not be);
`h_min = 1.5 mm`; `h ≤ 3 × min width` (local width for non-convex tiles);
`h ≤ Lz − 8`; gap ≥ 1 mm between pieces (solver floor 0.6 mm); no footprint
within 15 mm of the axis (socket); ≥ 6 mm from the glass; inside the target,
never where the cone is below `h_min` (except reported mosaic overhang).

**Kit** (`src/export`), downloaded as one zip (`src/io/zip.ts`, a
dependency-free store-only writer, since browsers drop files downloaded one
after another):

| file                           | what it is                                                                                                                                                                                                          |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `plate-N.stl`                  | parts nested on 220 mm beds, base down, never rotated (bed +y is board +y)                                                                                                                                          |
| `plate-N.svg`                  | map of which id sits where on that plate                                                                                                                                                                            |
| `template.svg`                 | 1:1 board template in mm: footprints with ids and orientation ticks, lamp hole (30 mm, E14 holder), gnomon outline and ruler, 100 mm scale bar. Used to mark the board; parts are glued to the board, not the paper |
| `gnomon.stl`                   | 25 mm post whose far face stands 40 mm from the axis; measure its shadow tip `R` and set `Lz = h·R/(R − r)` under More options                                                                                      |
| `assembly.json`, `assembly.md` | manifest; bill of materials, bulb guidance, ordered steps, tolerances                                                                                                                                               |

Every part is a z-graph prism (flat base, vertical walls, heightfield top), so
it prints without supports; meshes are watertight with outward normals. Where
the cone has a cliff the mesher puts a vertical wall, not a ramp, so tops
stay on the analytic surface (worst case on the bird 0.06 mm below). Tops
slope away from the lamp, so a part glued 180° round casts the wrong shadow:
each part has a 1.6 mm V groove down the wall that faces the lamp, matched by a
tick on the template. The spec's debossed id and 0.4 mm base chamfer are not
implemented; identity comes from the plate map and from each chip fitting only
its own outline.

## 6. Interface

The UI uses the design system of the sibling boardgame-insert-generator:
tokens, self-hosted Bricolage Grotesque and Figtree, a header with one
Download, a settings rail beside the 3D stage, System/Light/Dark themes.
`src/styles/style.test.ts` holds the CSS to it (tokens, contrast,
breakpoints, 44 px targets); `src/ui/copy.test.ts` the wording ("blocks", no
solver vocabulary). Pictures are dropped or pasted, shown as given and as a
shadow, and can be inverted; rare settings sit under More options. Settings
persist in the browser; pictures, shuffle and a hand-placed lamp do not.

## 7. Measured results

`npm run render`, 400 mm board, default scene and dials, seed 1 (mosaic cases
use the 1.1 mm mosaic gap; the app's default gap is 1.0 mm). "Beyond" means
outside the cluster zone. bird-thin is the bird with a thinner wing.

| case                          | pieces | IoU beyond | lit beyond      | outline mean / p95 | tallest | filament | time    |
| ----------------------------- | ------ | ---------- | --------------- | ------------------ | ------- | -------- | ------- |
| blob (scatter)                | 42     | 0.990      | 49 mm² (0.2 %)  | 0.4 / 0.9 mm       | 29.0 mm | 119 g    | 515 ms  |
| head (scatter)                | 44     | 0.982      | 78 mm² (0.3 %)  | 0.5 / 1.0 mm       | 28.7 mm | 126 g    | 512 ms  |
| bird (scatter)                | 48     | 0.950      | 238 mm² (1.0 %) | 0.6 / 1.4 mm       | 31.7 mm | 114 g    | 630 ms  |
| bird-thin (scatter)           | 39     | 0.870      | 967 mm² (8.7 %) | 0.5 / 1.3 mm       | 29.4 mm | 56 g     | 516 ms  |
| head + heart (mosaic, shards) | 61     | 0.972      | 265 mm² (1.3 %) | 0.6 / 1.5 mm       | 29.7 mm | 127 g    | 1006 ms |
| head + disc (mosaic, masonry) | 53     | 0.978      | 169 mm² (0.8 %) | 0.5 / 1.2 mm       | 28.0 mm | 111 g    | 795 ms  |

Bird: 7 strays, 9 repairs, wing (run 2) 31/35 bins and 94 % dark, gate
×1.18. bird-thin: 13 strays, 10 repairs, wing 62/78 bins and 75 % dark, 28
bins infeasible, gate ×1.82. Inner leak 0.29–0.35 in scatter (bird-thin 0.48),
0.07–0.09 in mosaic; B 86–87 % tiled (99.6 % counting gaps), `ρ` 0.64–0.65.

Dev aids in `tools/`: `seeds.ts` (metrics over several seeds), `leak.ts`
(lit picture beyond the cluster split by cause, and the floor with an ideal
blocker per bin), `profile.ts` (time by stage), `bench-sim.ts`, `dbg.ts`.

## 8. Limits

- **Thin or detached features** come out worst: the bird's wing is 94 % dark
  at seed 1, about 88 % over seeds. Beyond the main run `tools/leak.ts` puts
  the floor (ideal blocker per bin) at 105 mm² (~0.5 %) against 209 mm² actual
  on the bird, 324 mm² (~3 %) against 770 mm² on bird-thin; mosaic mode does
  not draw them at all.
- **Lamp height** is the number the picture is most sensitive to (§1). Without
  calibration a few mm of error visibly scales and shifts the outline.
- **Rim chips** are spaced fairly evenly, which reads less like a heap of
  offcuts than the photos.
- **Solve time** is 0.5–0.6 s in scatter mode and 0.8–1.0 s in mosaic mode.
- **No physical print has been built yet.** All numbers are simulated.
- **Out of scope**: photos 9–10 (cubes floating on pegs drawing an outline
  with streaks) need pegs and pieces spread over the whole board.

## 9. Approaches tried and dropped

**Voxel loft-carving** over wall-anchored pillars (`c619ee6`): point-light
only, could lower a column but never raise one. **Flat tiles on pegs**:
seamed and spindly; solids beat it by 12–16 IoU points with half the pieces.

**Solid stones on polar sectors** (replaced in `b8a042a`): annular-sector
bases, a 25–60 mm spherical bulb so blur dominated, and a rosette look. The
photos showed a small filament, chunky blocks at random angles, and a picture
read from its outline over a lit interior. Lessons that still hold:

- Pinning tiles to minimum height to save gap shadow cost 6–12 IoU points:
  blur is what closed the seams.
- Grading tile size by distance-to-edge cost 10–15 points: it shrinks exactly
  the rim pieces that define the silhouette.
- Profiling tops to the boundary gained only 2–3 points under a large bulb
  (the loss was the penumbra band at the rim); the cone top is that profiling
  done exactly, and pays off now that the emitter is small.
- Overshooting the boundary by half a penumbra made things worse (cat 79 → 69
  %): reach and blur were the same parameter.
- Greedy scattered pebbles gave a field of dots (cat 72 % vs 82 % IoU); a
  cone-topped chip anywhere on a ray casts exactly to the outline.

**Within this redesign**: tangential rim chips read as a ring of plates (now
random angles); randomly dropped inner chips left an empty ring round the lamp
(now packed into the largest holes); a fixed mosaic tile count gave crazy
paving (now sized); cliffs chamfered by the mesher lowered tops by up to 15 mm
(now vertical walls); placement from point-source geometry alone left lit
strips the soft shadow reveals (now repaired against the simulation).
