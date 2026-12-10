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
dark iff some solid nearer the axis on that ray reaches `≥ p`.

**The light cone.** Setting `R = b_k` gives `h = Lz·(1 − r/b_k)`: every point
on this surface casts exactly onto the outline, wherever it sits on the ray.
Each piece's top is

    h(x, y) = max( h_min, min( cone(x, y), plane(x, y), glassClear(r) ) )

with `h_min = 1.5 mm`. `plane` is absent for a cone-topped piece and a low,
possibly tilted plane otherwise; `glassClear` keeps every solid ≥ 6 mm from the
glass sphere. Because no top exceeds the cone, no piece can throw shadow past
the outline (except by `h_min`). The cone is curved where the outline curves
and has a vertical cliff where `b` jumps between bins (`cone.ts`).

**Only the outermost piece per ray is cone-topped.** The outermost piece on a
ray decides where that ray's shadow ends; anything nearer the axis is in its
shadow already. Making inner pieces cone-topped too would build a volcano
round the lamp (the cone rises to `Lz` at the axis), put the highest
magnifications, hence the softest edges, into the picture, and contradict the
photos, which show a low interior and a rim that does the drawing. So inner
pieces are 4–12 mm with tilted tops, and the cluster's own interior stays
partly lit ("inner leak", ~35 % in scatter mode; expected, reported).

**Constant magnification.** Rim pieces sit at `r ≈ ρ·b_1(θ)`, so the cluster
is the picture shrunk about the lamp by the cluster size `ρ` and `m ≈ 1/ρ`
everywhere. Default `ρ = 0.55` (`m ≈ 1.8`); the UI offers 0.45–0.70.

**Depth-staggered coverage.** Neighbouring chips are not butted edge to edge in
angle. A seam pass raises every bin at a seam to coverage ≥ 2 with a chip a
little further in or out (`0.7–1.3 × ρ·b`) that overlaps both neighbours in
angle. A chip at a different depth is still cone-topped, so it still casts to
`b`; the overlap means a small placement or `Lz` error opens no crack.

**The emitter is a 3D ellipsoid**, default 8 mm wide × 4 mm tall, inside a
45 mm glass that is used only for keep-out. A rim chip at `ρ·b` gives a
penumbra of

    lateral·(1/ρ − 1)  +  axial·b·(1 − ρ)/(ρ·Lz)

The axial term grows with `b/Lz` and dominates on a large picture; with the
defaults it is 16.4 mm on the blob fixture. The picture is opened/closed at
`max(penumbra/2, 1.5 mm)` before solving, and runs on a ray closer than
`max(10 mm, penumbra)` are merged: detail finer than the penumbra cannot
survive and would only cost pieces.

**Sensitivity to the lamp.** The tops are fixed solids, so the shadow tip moves
with the emitter: `dR/dLz = −b·(1/ρ − 1)/Lz` (about −2.5 mm per mm at
`b = 120 mm` with the defaults; a lower lamp makes the picture larger). Spec
amendment 5 measured 6–9 mm of outline movement for `Lz − 2 mm`; a test pins
the mean shift on a 110 mm disc below 12 mm. Constant magnification keeps such
an error close to a uniform scaling, but only approximately. A lateral offset
`δ` of the lamp shifts the picture by about `(m − 1)·δ`. This is why the kit
has a gnomon (§5) and the build guide asks for `Lz ± 1 mm` and the hole
`± 1 mm`.

**Lamp position.** Chosen automatically (`chooseLamp`): among target points
deep enough to clear the glass, the one from which the picture is most
star-shaped, with fewest later runs and the roundest first run. If the outline
is too close to the lamp for rim chips to clear the glass (spec amendment 6
gate), the solve still runs and the readout says how much to enlarge the
picture. The spec says to refuse; the code warns instead.

## 2. Scatter mode (`scatter.ts`, `chips.ts`)

Pieces are convex "chips" cut like offcuts: 4–6 straight sides with a parallel
pair, ± 1.5 mm vertex jitter, length lognormal with median 25 mm (12–45 mm) at a
400 mm board, aspect 1.5–3, never near-rotationally-symmetric. The few↔many
dial sets a budget of 30–60 pieces and scales chip size.

1. **Strays** (later runs, e.g. a detached wing): greedy chip cover per run,
   chips hugging the run's inner edge `a_k`, slid toward the lamp until they
   touch it. Done first because they need the room near the main run;
   uncovered bins are reported as dropped features.
2. **Rim cover**: greedy set cover of first-run bins. Take the widest uncovered
   span, generate 16 seeded candidates near `ρ·b_1`, reject any that overlap,
   leave the target or break a build rule after the cone cut, keep the one
   scoring `bins covered − 20·max(0, r_out/r_in − 1.25)`. On failure shrink,
   then sweep depth; slim chips pointing at the lamp are a last resort. Bins
   nothing fits are reported INFEASIBLE.
3. **Seams**: the depth-staggered second layer described above.
4. **Grow, fill, grow**: placed chips are enlarged toward 1–3 mm from their
   neighbours; low inner chips pack the largest holes left between the socket
   and `ρ·b_1`; a last growth pass closes what remains.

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
   Tile side is sized from the dial (28 → 18 mm at a 400 mm board), count
   capped at 40–100.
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
exact for a heightfield. Metrics use a 1 mm pitch, previews 0.5 mm. Tests
hold it within 0.3 mm (mean) of an independent analytic point-source edge, and
a brute-force ray march puts a solved disc's edge within 1 mm of the disc in
≥ 97 % of directions. Ambient light is display-only (the spec put it in the sim).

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

**Kit** (`src/export`), downloaded as separate files:

| file                           | what it is                                                                                                                                                                                                          |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `plate-N.stl`                  | parts nested on 220 mm beds, base down, never rotated (bed +y is board +y)                                                                                                                                          |
| `plate-N.svg`                  | map of which id sits where on that plate                                                                                                                                                                            |
| `template.svg`                 | 1:1 board template in mm: footprints with ids and orientation ticks, lamp hole (30 mm, E14 holder), gnomon outline and ruler, 100 mm scale bar. Used to mark the board; parts are glued to the board, not the paper |
| `gnomon.stl`                   | 25 mm post whose far face stands 40 mm from the axis; measure its shadow tip `R` and set `Lz = h·R/(R − r)` under Advanced                                                                                          |
| `assembly.json`, `assembly.md` | manifest; bill of materials, bulb guidance, ordered steps, tolerances                                                                                                                                               |

Every part is a z-graph prism (flat base, vertical walls, heightfield top), so
it prints without supports; meshes are watertight with outward normals. Tops
slope away from the lamp, so a part glued 180° round casts the wrong shadow:
each part has a 1.6 mm V groove down the wall that faces the lamp, matched by a
tick on the template. The spec's debossed id and 0.4 mm base chamfer are not
implemented; identity comes from the plate map and from each chip fitting only
its own outline.

## 6. Measured results

`npm run render`, 400 mm board, default scene and dials, seed 1 (mosaic cases
use the 1.1 mm mosaic gap; the app's default gap is 1.0 mm). "Beyond" means
outside the cluster zone.

| case                          | pieces | IoU beyond | lit beyond      | outline mean / p95 | tallest | filament | time    |
| ----------------------------- | ------ | ---------- | --------------- | ------------------ | ------- | -------- | ------- |
| blob (scatter)                | 42     | 0.990      | 48 mm² (0.2 %)  | 0.4 / 0.9 mm       | 29.0 mm | 119 g    | 674 ms  |
| head (scatter)                | 42     | 0.981      | 108 mm² (0.4 %) | 0.5 / 1.2 mm       | 28.7 mm | 125 g    | 747 ms  |
| bird (scatter)                | 45     | 0.940      | 584 mm² (2.3 %) | 0.7 / 1.9 mm       | 31.9 mm | 103 g    | 617 ms  |
| head + heart (mosaic, shards) | 41     | 0.969      | 270 mm² (1.3 %) | 0.6 / 1.6 mm       | 29.7 mm | 127 g    | 1186 ms |
| head + disc (mosaic, masonry) | 37     | 0.972      | 174 mm² (0.8 %) | 0.6 / 1.3 mm       | 30.0 mm | 121 g    | 915 ms  |

Bird: 6 stray chips; its detached wing (run 2) is 27/34 bins covered and 85 %
dark, and the lamp gate asks for ×1.16 enlargement. Inner leak is 0.33–0.35 in
scatter and 0.06–0.08 in mosaic. Mosaic B is 89 % tiled, 99.9–100 % covered
counting gaps, achieved `ρ` 0.64–0.65.

## 7. Limits

- **Thin or detached features** are drawn by strays and come out worst: the
  bird's wing is 85 % dark. Mosaic mode does not draw them at all.
- **Lamp height** is the number the picture is most sensitive to (§1). Without
  calibration a few mm of error visibly scales and shifts the outline.
- **Cliffs in the cone**, where `b` jumps between bins, are chamfered on their
  high side by the mesher so no facet rises above the analytic top. The
  printed top is therefore slightly below the cone there and the shadow can
  fall a little short at sharp outline steps.
- **Mosaic tile counts** come out at 37–41 on the fixtures, below both the
  spec's 60–130 and photo 3's ~65; tiles are sized, not counted, and the
  40–100 budget is only an upper bound.
- **No physical print has been built yet.** All numbers are simulated.
- **Out of scope**: photos 9–10 (cubes floating on pegs drawing an outline
  with streaks) need pegs and pieces spread over the whole board.

## 8. Approaches tried and dropped

**Voxel loft-carving** over wall-anchored pillars (`c619ee6`): point-light
only, could lower a column but never raise one, nothing between 57 loose
slivers and one 228 cm³ pyramid. **Flat tiles on pegs**: seamed where tiles
met, spindly; solids beat it by 12–16 IoU points with half the pieces.

**Solid stones on polar sectors** (the model before this one, replaced in
`b8a042a`). Each stone's base was an annular sector about the axis, so its
outward sweep was exactly a sector and seamless radially. It modelled the bulb
as a 25–60 mm sphere, so blur dominated, and it looked like a rosette. The
photos showed a small filament, chunky blocks at random angles, and a picture
read from its outline over a lit interior. Lessons that still hold:

- Predicting the gap's shadow cost from patch geometry pinned tiles to minimum
  height and cost 6–12 IoU points: blur is what closed the seams.
- Grading tile size by distance-to-edge cost 10–15 points: it shrinks exactly
  the rim pieces that define the silhouette.
- Profiling each stone's top to follow the boundary was worth only 2–3 points
  there, because most of the loss was the penumbra band at the rim (45 % of
  target area within 5 mm of the edge was unshadowed, against 6 % deeper than
  40 mm). The cone top in this design is that profiling done exactly, and it
  pays off now that the emitter is small.
- Overshooting the boundary by half a penumbra made things worse (cat 79 → 69 %,
  heart 82 → 74 %): reach and blur were the same parameter.
- Greedy scattered pebbles gave a field of dots rather than a silhouette (cat
  72 % vs 82 % IoU). This design avoids it: a cone-topped chip anywhere on a
  ray casts exactly to the outline, whatever its shape.

**Within this redesign**: tangential rim chips read as a ring of plates (now
random angles); randomly dropped inner chips left wide gaps and an empty ring
round the lamp (now packed into the largest holes); a fixed mosaic tile count
gave 13 mm crazy paving (now sized); sampled peak heights missed the cone–glass
ridge by 0.2 mm (now exact).
