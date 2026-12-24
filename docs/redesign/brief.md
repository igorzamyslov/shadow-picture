# Redesign brief — "light-cone blocks"

Status: DRAFT for adversarial review. Nothing here is settled until it survives.

## 0. What the user wants (ground truth = ten reference photos)

Pairs of unlit/lit photos of gallery pieces. They are other people's, so they are not in this
repository; the table says what each shows:

| photos | unlit object | lit shadow |
|---|---|---|
| 1, 2 | ~45 small wooden chips scattered round a bulb, a few strays far out | a flying bird filling the frame |
| 3, 4 | a heart, fully tiled like a broken mosaic | a woman's head in profile, much larger than the heart |
| 5, 6 | a Death Star, fully tiled with rectangular blocks | Darth Vader's helmet |
| 7, 8 | ~35 gold chunks scattered round a bulb | a head in profile |
| 9, 10 | gold cubes floating on pegs all over the board | a heart outline plus radial streaks |

What they have in common, and what the current implementation misses:

1. **The cluster is small, the shadow is big.** Shadow is 2–4× the linear size of
   the cluster. The current solver sits at m ≤ 2.2.
2. **The shadow edge is fairly crisp.** These are clear, crown-mirrored filament
   bulbs: the light source is the *filament* (a few mm), not the glass envelope.
   The current model treats the whole 25 mm envelope as the emitter. That one
   assumption is what capped magnification and made every result soft.
3. **Pieces are chunky, irregular, randomly oriented blocks with slanted tops** —
   not arcs facing the bulb. No rosette.
4. **The picture is read from its outline.** Inside the cluster the board is lit
   and glowing, with bright spokes between blocks; nobody minds. Beyond the
   outermost blocks the shadow is solid.
5. **With a silhouette (heart, Death Star) the object is a complete mosaic of
   that shape** — every tile inside it, the shape fully covered — and it still
   throws a different, larger picture.
6. A few stray pieces far from the bulb draw detached or re-entrant features.

## 1. The geometric idea

Board at z = 0. Light source: small emitter at L = (Lx, Ly, Lz), Lz ≈ 35–60 mm
(the bulb pokes through a hole in the board; its filament sits Lz above it).
Polar coordinates (r, θ) about the bulb axis.

A block standing on the board at radius r with its top at height h darkens the
board along its ray from r out to

    R = r · Lz / (Lz − h)          ⇔          h = Lz · (1 − r / R)

So for a target whose outline along direction θ lies at R(θ), **every point of
every block's top should lie on the cone with apex L and base the target
outline**:

    h(x, y) = Lz · (1 − r / R(θ))        (the "light cone" surface)

Consequences:

- Height is not optimised, it is *read off*. Any footprint, anywhere inside the
  outline, cut by that cone, casts exactly to the outline. Shadow outline is
  exact by construction (up to penumbra).
- The cone is locally a plane through L, so tops are slanted planes — the tilted
  chips in the photos.
- All block tops along one ray lie on one line through L, so inner blocks graze
  but never over-shadow outer ones.
- A direction is dark beyond a block iff *some* block stands on that ray. Blocks
  at different radii may overlap in angle freely, so angular coverage is closed
  by **staggering blocks in depth**, not by butting sectors together. This is
  what the rejected polar partition could not do, and why it produced seams and
  a rosette: it insisted on one piece per direction.
- Scatter is therefore free: footprints can be random convex chips at random
  orientations and radii. Only the union of their angular spans matters.

Non-star-shaped targets: along a ray the target may have several dark runs
[a_k, b_k]. A block serving run k stands at r ≥ a_k and is cut by the cone to
b_k. Run 1 normally starts at the cluster; later runs need a stray block standing
on the run's inner boundary (photo 1's outliers).

This is the user's original "loft from the shadow to the light, then keep only
some of it" idea — correct all along; what was missing was (a) the small source,
(b) cutting by the cone instead of voxel-carving, (c) depth-staggered coverage.

## 2. Two modes

**Scatter** (no silhouette; photos 1–2, 7–8). Blocks placed in an annulus
r ∈ [r_min, ρ·R(θ)], ρ = "cluster size" (≈ 0.25–0.5). Greedy placement of random
convex chips until every dark direction is covered at least once (target ~1.3×
angular overlap), preferring uncovered directions; a minority of blocks are
"extras" at a random fraction of cone height for visual variety. Strays for
later runs.

**Mosaic** (silhouette B given; photos 3–6). B is scaled/placed around the bulb
(bulb inside B), cut into irregular tiles (cracked-mosaic look, small gaps), every
tile inside B, B fully covered. Each tile is cut by the cone where it lies inside
the target outline; where B pokes outside the target, tiles are minimum height.
Since B surrounds the bulb, every direction is covered automatically. Random
height reduction on a subset for relief, keeping at least one full-height tile
per direction.

## 3. Source model

- `sourceDiameterMm` (emitter: filament) default 6. Penumbra = 2·R_src·(m − 1).
- `bulbDiameterMm` (glass, for clearance only) default 45.
- `bulbHeightMm` Lz default ~45.
Soft shadow by sampling the emitter disc; each sample projects every face of
every block (planar face → polygon) and unions them.

## 4. Metrics

Scored on the board **outside the piece footprints** (a viewer cannot see board
under a block):
- outline error: mean |R_shadow(θ) − R_target(θ)| over directions, in mm
- IoU / coverage / spill outside the cluster zone
- inner leak: lit fraction of target inside the cluster zone (reported, expected)
- piece count, filament, tallest block, max overhang

## 5. Build

Blocks glued to a board on a 1:1 printed template (outline + id per block). Slanted
tops print base-down without support. Board has one hole for the lamp holder.

## 6. Controls (default set)

target, silhouette (optional), wall size, cluster size (compact↔spread),
pieces (few↔many), shuffle. Advanced: source size, bulb height, bulb glass
diameter, gap, threshold, bulb position.

## 7. Open questions for reviewers

- Is the cone construction actually exact? Where does it break (penumbra,
  block thickness in r, tops near Lz, concave targets, bulb outside target)?
- Does depth-staggered coverage really close all directions with ~40 chunky
  blocks, or does it need far more?
- Where should the bulb go for a given target, and how should B be placed/scaled?
- Is the lit interior acceptable, and how should metrics treat it?
- Anything in the photos this still fails to reproduce?
