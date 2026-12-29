# Shadow-Picture — Concept

A wall piece: a board with one bare bulb poking up through a hole, or a wall or
ceiling with a lamp fitting, and a cluster of 3D-printed blocks fixed round it. With the lamp off the blocks read as
an abstract heap of offcuts (scatter mode) or as a tiled second picture
(mosaic mode). With the lamp on, their shadow on the board draws the picture.
The tool runs in the browser: picture in, preview and build kit out. The goal
was set by ten photos of gallery pieces, five pairs unlit and lit, which are other
people's and not in this repository: 1–2 wooden chips that cast a flying bird, 3–4 a
tiled heart that casts a woman's head, 5–6 a tiled disc with a trench that casts a
helmet, 7–8 gold chunks that cast a head, 9–10 floating cubes (out of scope). "Photo
n" below means those. The design is [`docs/redesign/spec.md`](./docs/redesign/spec.md)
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
interior stays partly lit ("inner leak", about 30 % in scatter; reported).

**Constant magnification.** Rim pieces sit at `r ≈ ρ·b_1(θ)`, so the cluster
is the picture shrunk about the lamp by the cluster size `ρ` and `m ≈ 1/ρ`
everywhere. Default `ρ = 0.55` (`m ≈ 1.8`); 0.45–0.70 works on a 400 mm board,
and a larger picture allows less (§5).

**Depth-staggered coverage.** A seam pass raises every bin at a seam between
chips to coverage ≥ 2 with a chip further in or out (`0.7–1.3 × ρ·b`); being
cone-topped it still casts to `b`, so a small placement error opens no crack.

**The emitter is a 3D ellipsoid**, default 8 mm wide × 4 mm tall, inside a
45 mm glass that is used only for keep-out. A rim chip at `ρ·b` gives a
penumbra of

    lateral·(1/ρ − 1)  +  axial·b·(1 − ρ)/(ρ·Lz)

The axial term grows with `b/Lz` and dominates on a large picture; with the
defaults it is 16.4 mm on the blob fixture. The picture is opened/closed at
`max(penumbra/4, 1.5 mm)` before solving, and runs on a ray closer than
`max(10 mm, penumbra)` are merged: detail finer than the penumbra cannot
survive and would only cost pieces. A quarter, not the half first used: the
wider opening rounded off tips (beaks, wing ends) that rim chips can reach.

**Sensitivity to the lamp.** The shadow tip moves with the emitter:
`dR/dLz = −b·(1/ρ − 1)/Lz` (about −2.5 mm per mm at `b = 120 mm`; a lower
lamp makes the picture larger); a test pins the mean shift on a 110 mm disc
for `Lz − 2 mm` below 12 mm. Constant magnification keeps this close to a
uniform scaling. A lateral offset `δ` shifts the picture by about `(m − 1)·δ`.
Hence the gauge and the tolerances of the guide (§6).

**Lamp position.** The geometry only proposes places; the solved match picks
one (§5, "The lamp's place"). The likeliest (`chooseLamp`): among target points deep enough to clear
the glass, the most star-shaped view with fewest later runs. The search runs on a coarse
raster (2 mm at 400 mm, 50 mm at 10 m); where that shows no room, or a spot
given by hand seems not to fit, the solver's own raster decides. If rim chips
cannot clear the glass (spec amendment 6 gate) the solve still runs and a
warning says how much to enlarge the picture; the spec says to refuse.

## 2. Scatter mode (`scatter.ts`, `chips.ts`)

`scatter.ts` runs the passes in order on one `Cluster` (`cluster.ts`: the
pieces placed so far and what they cover); each pass has its module.

Pieces are convex "chips" cut like offcuts: 4–6 straight sides with a parallel
pair, ± 1.5 mm vertex jitter, length lognormal with median 25 mm (12–45 mm) at a
400 mm board, aspect 1.5–3, never near-rotationally-symmetric. The few↔many
dial sets a budget of 30–60 pieces and scales chip size.

1. **Strays** (`strays.ts`; later runs, e.g. a detached wing): greedy chip cover per run,
   chips hugging the run's inner edge `a_k`, slid toward the lamp until they
   touch it. Done first because they need the room near the main run;
   uncovered bins are reported as dropped features. One greedy
   start is a matter of luck, so all strays are placed three times over with
   other random numbers and the best try is kept.
2. **Rim cover** (`cover.ts`): greedy set cover of first-run bins: for the widest
   uncovered span, 16 seeded candidates near `ρ·b_1`, valid ones scored
   `bins covered − 20·max(0, r_out/r_in − 1.25)`; on failure shrink, then
   sweep depth. Bins nothing fits are reported INFEASIBLE.
3. **Seams** (`cover.ts`): the depth-staggered second layer described above.
4. **Grow, fill, grow** (`fill.ts`): placed chips are enlarged toward 1–3 mm from their
   neighbours; low inner chips pack the largest holes left between the socket
   and `ρ·b_1`; a last growth pass closes what remains.
5. **Repair** (`repair.ts`, on the running shadow in `ledger.ts`): steps 1–4 assume a point source. This pass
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
   reported. What weighs most is the share of the picture the shadow can draw:
   a tile that ends at `r` and stands `h` high reaches `r·Lz/(Lz − h)`, with `h`
   bounded by the lamp's headroom, the glass and the printer. So a notch in B
   close to the lamp must not face a far part of the picture.
   The person may cap the longer side of B's dark part (`silhouetteMaxMm`) and
   name the anchor (`silhouetteLamp`). The fit runs without the cap first, so one
   that B keeps by itself changes nothing. Under a cap only anchors deep enough to
   hide the bulb at that size count. If there is none, B is as large as the bulb
   needs. An anchor too near B's edge goes to the nearest one that hides the bulb
   with B as large as the board (`lampInSilhouette`).
2. **Tile B** on the raster by recursive straight cuts. Each tile sits ≥ g/2 inside its cell, so the gap is
   guaranteed. A cut meeting B's outline within 22° of a ray from the lamp is
   rejected, because a gap along a ray lets a light spoke through the picture.
   Tile side is sized from the dial (22.5 → 13 mm at a 400 mm board,
   geometric), count capped at 55–130.
3. **Heights**: the outermost tile on each ray is cone-topped (capped flat if a
   build rule would be broken, never below the cone where it is outermost).
   Others are flat at 6–16 mm, one in four tilted 10–25°, with a 3–5 mm disc
   near the lamp; the best of up to 30 tries is kept so that neighbours differ
   by 1.5 mm in mean height or by a few degrees. Every tile is re-checked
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
the band where it disagrees gets the rest, and empty rays are skipped. At
400 mm, metrics use a 1 mm pitch and previews 0.5 mm (larger boards: §5). Tests
hold it within 0.3 mm (mean) of an analytic point-source edge, and a brute-
force ray march puts a solved disc's edge within 1 mm of the disc in ≥ 97 % of
directions. Ambient light is display-only (the spec put it in the sim).

**Metrics** (`metrics.ts`). A pixel is dark at ≥ 50 % emitter occlusion.
Scored against the raw picture the user drew, not the filtered profile; pixels
under a footprint are skipped (you cannot see shadow under a block). The
cluster zone `r ≤ 1.15·ρ·b_1(θ)` is scored separately as inner leak, because a
lit interior is the intended look. Beyond it: lit target area (mm² and %),
IoU, coverage, spill (dark outside the target, over target area), outline
error (where the 50 % contour ends along each ray, to the nearest picture
edge, mean and p95), per-run coverage, plus pieces, tallest piece and a
filament estimate (1.2 mm walls, 0.8 mm skins, 15 % infill, PLA).

**How soft the edge is** (`softness.ts`). The match cuts the shadow at 50 %, so a
blur even on both sides costs it nothing. The width from 10 to 90 % occlusion,
square to the outline, is measured apart (mean and p90). For a wall at `r` whose
shadow ends at `b = m·r` it is `0.61·√(x² + y²)`, with `x = lateral·(m − 1)` and
`y = axial·b·(m − 1)/Lz`; on a thin ring the simulation is within 0.3 mm of that.
The two terms of §1 add this way for an ellipsoid. `penumbraMm` still adds them
plainly, which overstates the blur a little, and only sets the filter. The
examples have a mean of 2 to 3 % of the longer side, up to 5 % at small sizes. A
silhouette held small has 5 to 9 %, and from 5 % on the page says it.

The mean decides nothing, and as a tie-breaker it changed next to nothing. It hides what a person
sees first: a washed head behind a hem that is long and crisp. The **softest part** (`softestPart`,
`softestPartMm`) does not: each place on the outline gets the mean of what is round it, over about
8 % of the longer side, and the answer is what only a twentieth of the outline goes over. This one
chooses the lamp's place (§5). The match itself still means what it did. Softness against the width
of the feature it blurs was tried too and preferred the crisp hem: scallops are narrow as well.

## 5. Sizes, from a card to a ceiling (`scale.ts`, `sizes.ts`)

Nothing caps the board. Three kinds of length are kept apart:

- **Set by printer, bulb or hand** (narrowest footprint, least gap, glass
  clearance, socket): the same millimetres at any size.
- **Set by the eye** (raster pitches, filter floors, lit patches worth
  mending): tuned at 400 mm and multiplied by `long side / 400`, never below 1.
  The gap, too, but more slowly (below).
- **Block size**: grows with the cluster until the printer's bed stops it.

**Pitches.** The solver raster is 0.5 mm up to 400 mm, then 800 pixels along
the longer side; metrics 1 mm, then 400 pixels; the lamp search 2 mm, then 200;
printed tops 1 mm, then a 400th of the longer side. So the rasters, and with
them the errors as a share of the picture, stay the same at any size.

**Bed cap** (`maxPieceMm`: width, depth, height). Blocks that would outgrow it
are drawn at 60–100 % of the limit and there are more of them, so they still
vary. If the rim needs blocks taller than the printer, the solve says which
printer height or lamp height would do.

**Cluster range** (`clusterRange`). The blur is relatively smaller on a big
picture, so the blocks may stand closer round the lamp. The least `ρ` is where
the first of these gives out: blur relative to the picture as at 0.45 on
400 mm; blocks slim enough to topple; the clearance round the glass; the
height under the lamp or in the printer. A size outside the range is brought
to its nearer end.

**Cluster position** (`clusterAt`). `ρ` is given as a place on a dial from
compact (0) to spread (1): position 0 is the least of the
range, 1 its most. Even steps at 400 mm; on a larger picture the dial is bent,
so that its default, 0.4, is `ρ = 0.55` at 400 mm and a fifth above the least at
every size. The app sets it by the size alone (`clusterPositionFor`): the default up to
400 mm, then evenly down to 0 at 800 mm. On six pictures from 0.8 to 3 m the
closest blocks matched within 0.4 points of the default ones and took 6 to 28 % less
filament. A silhouette's median `ρ` follows
the same way (`mosaicClusterFor`): 0.65 at 400 mm, less on a larger picture,
never under 0.35, where its few tiles would leave light through the outline.

**Gap** (`defaultGapFor`, `gapRange`): `(long side / 400)^0.4` mm, so 1 mm up to
400 mm, 2.2 mm at 3 m and 3.6 mm at 10 m. From 1 to 5 mm the match
stays the same, but for a 10 m mosaic, which can lose a point or two; hairlines between half-metre blocks are only harder to glue.
The widest gap offered is 5 mm at 400 mm and 9 mm at 10 m; at 400 mm a mosaic
loses 3 points of overlap by 8 mm. The same number is the mosaic's crack.

**The lamp's place** (`automatic.ts`, `worthTrying`). What the picture's geometry says of a place is
only a guess at the shadow, so the likeliest places are solved and the best result is kept: one that
works before one that does not, then the one worth more (`worth`), in points of the match:

    match − 0.3 · softest part (% of the longer side) − 0.3 · off the axis (0 to 1) − ln(filament)

The softest part is that of §4. Off the axis counts only in a silhouette that is alike left and right (its
mirror image covers 90 % of it): a lamp in one wing looks like a mistake. A tenth less filament is a
tenth of a point, so it settles ties. Another place must be worth 0.3 more than the first.

The first place is `chooseLamp`'s; the others stand a twelfth of the longer side apart. A
silhouette is fitted in two ways, by the reach of its blocks alone and with the softest part and
the axis weighed as well (`weighsEdge`), up to four places each, as either may come out better. A
result that matches 97 % with a softest part under 4.5 % is taken at once, one with 96 % and 5.5 %
after three tries. A lamp held by hand gets the better of the two fits, so holding it where the
app put it moves no block. The trials use the usual number of blocks and one seed, so neither moves
the lamp, and the worker remembers the choice, so changing them takes one solve.

What this mends: on a figure with a small head and a wide cloak, 1.1 m, with an emblem as the
silhouette, the lamp went in the emblem's wing. The far wing and tail then stood up to 406 mm from
the lamp, next to the hem, 5 mm high there, and threw a shadow 1.08 times as far, all but a print
of the silhouette, with a 1 mm fade. The head was drawn by blocks 64 to 120 mm out, enlarged up to 7
times, and faded over 77 mm. The match, 95.3 %, saw no fault in it; each lamp place got only one fit
of the silhouette, and after three tries over 90 % the search stopped. Now the lamp is in the emblem's
middle: 96.1 %, the head fades over 51 mm and the hem over 40, with 43 blocks for 57 and 13 % less filament.

On 16 pairs of picture and silhouette (the examples and others) at 400 mm and 1.1 m, the best of up
to 25 × 25 pairs of places is worth 0.6 points more than the app's at most; before, 2.3. No match fell by
more than 0.04 points. At 300 mm, 600 mm and 1.8 m, which the rules were not made on, it is under 1 but
for a cat on a heart at 300 mm, 2.0, which matches 82 % and is as before. Up to 1.1 m a pair with a silhouette takes 1.4
to 6 s where it took 0.6 to 2.7; plain blocks take as long as before.

**Trying again** (`automatic.ts`, `solveWell`). Two more things a person could only put right by
trying are tried for them, in a fixed order, so the same options still give the same blocks.
Where parts of the picture got no blocks and the usual number was asked for, the solve is run with
more. Where a block came out that cannot be made, up to three other seeds are tried: of 96 usual
layouts two dropped a block, and their next seeds did not. The first result with nothing left to
put right is taken, or the best of them. On the examples nothing changed at 400 mm; at 200 mm the
Portrait went from 91.9 to 94.8 %.

**Lamp height** (`suggestLampHeight`): `40·√(long side / 400)` mm, less if the
printer is low (the app also keeps it under twice the usable bed's shorter side,
`maxLampForBed`, as narrow blocks cannot stand taller). From 40 to 300 mm the match changes by under 1 %; low lamps
blur more, high ones need tall blocks, and the two limits on `ρ` meet there.

**Most blocks** (`MAX_BLOCKS` = 1500). Where the bed limits the blocks, their
number goes with the area of the cluster: a 10 m picture spread wide from a
100 mm bed asked for over 5000 and took a minute. A scatter over the limit is
made more compact until it fits, and says so; a mosaic, whose size is its
silhouette's, is refused before it starts, with the bed that would do. The
repair pass may simulate three boards' worth of pixels
(`report.repairBoards`), a limit that, unlike one in seconds, gives the same
blocks on every machine.

The core's defaults (head, seed 1, bed 210 × 210 × 250 mm). The app sets the blocks closer from 400 mm up
(position 0 from 800 mm), and its default printer is 180 mm wide, deep and high:

| long side | lamp height | gap    | cluster range | `ρ`  | blocks | largest | IoU   | filament | time   |
| --------- | ----------- | ------ | ------------- | ---- | ------ | ------- | ----- | -------- | ------ |
| 400 mm    | 40 mm       | 1 mm   | 0.45–0.70     | 0.55 | 42     | 47 mm   | 0.982 | 0.12 kg  | 0.26 s |
| 1.2 m     | 69 mm       | 1.6 mm | 0.28–0.70     | 0.35 | 32     | 95 mm   | 0.987 | 0.73 kg  | 0.26 s |
| 3 m       | 110 mm      | 2.2 mm | 0.18–0.70     | 0.23 | 30     | 202 mm  | 0.989 | 3.2 kg   | 0.31 s |
| 6 m       | 155 mm      | 3 mm   | 0.14–0.70     | 0.17 | 34     | 205 mm  | 0.988 | 8.4 kg   | 0.34 s |
| 10 m      | 200 mm      | 3.6 mm | 0.11–0.70     | 0.13 | 53     | 208 mm  | 0.989 | 18 kg    | 0.34 s |

The same with a heart as the silhouette:

| long side | `ρ`  | blocks | largest | IoU   | filament | time   |
| --------- | ---- | ------ | ------- | ----- | -------- | ------ |
| 400 mm    | 0.65 | 61     | 34 mm   | 0.971 | 0.13 kg  | 0.65 s |
| 1.2 m     | 0.40 | 36     | 122 mm  | 0.977 | 0.85 kg  | 0.78 s |
| 3 m       | 0.35 | 55     | 188 mm  | 0.983 | 6.4 kg   | 1.1 s  |
| 6 m       | 0.35 | 194    | 204 mm  | 0.984 | 29 kg    | 1.6 s  |
| 10 m      | 0.35 | 545    | 198 mm  | 0.982 | 94 kg    | 2.1 s  |

At 150 mm a mosaic no longer fits round the bulb.

**What is said of a poor result** (`reasons.ts`). Under an overlap of 0.5, or
with over half the picture lit, a result is `unsuitable`. Under 0.85, or with
over 10 % lit, it stays `ok` but carries `poor-match`, after the cause: lamp too
high or too low, printer too low, picture too small or only a line (narrower
than 8 % of its reach), a silhouette that light gets past, more
separate parts than blocks. Each limit was set by solving again with the change
the reason names.

## 6. Build rules and kit

**Rules** (`rules.ts`, re-checked independently of the solvers): footprint
inradius ≥ 2 mm, area ≥ 25 mm²; chips convex (mosaic tiles may not be);
`h_min = 1.5 mm`; `h ≤ 3 × min width` (local width for non-convex tiles);
`h ≤ Lz − 8`; gap between pieces as asked (default 1 mm at 400 mm, §5; never under 0.6 mm); no footprint
within 15 mm of the axis (socket), or within the lamp fitting's radius (`lamp.socketRadiusMm`); ≥ 6 mm from the glass; inside the target,
never where the cone is below `h_min` (except reported mosaic overhang).

**Kit** (`src/export`), downloaded as one zip (`src/io/zip.ts`, a
dependency-free store-only writer, since browsers drop files downloaded one
after another):

| file                | what it is                                                                                                                                                                                                                                                                            |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `guide.html`        | The build in order: print the gauge, find the middle of the lamp and check its height, print, place, fix, light. One guide for a board, a wall and a ceiling, with the accuracy each step needs, a table of every block's angle and distance and, without a base, a map of each plate |
| `lamp-gauge.stl`    | The gauge that measures the lamp (§6.1), the same in every kit, where the light is in its reach and it fits the bed                                                                                                                                                                   |
| `centre-ring-N.stl` | For a fitting over 30 mm: the parts of the ring, two or more, that finds the middle of the light (§6.1)                                                                                                                                                                               |
| `plate-N.stl`       | Blocks nested on the printer's bed, base down, never rotated (bed +y is picture +y). Not with a base                                                                                                                                                                                  |
| `base-N.stl`        | The blocks on their base, in sections (§6.2). Or `stencil-N.stl`, beside the plates                                                                                                                                                                                                   |
| `template.pdf`      | The blocks' places at full size on A4 or Letter pages that overlap, with marks to join them by and a page that shows how they go together. Only the part of the picture that has blocks                                                                                               |
| `project.json`      | Settings, seed and the pictures (as data URLs), to open the kit in the app again                                                                                                                                                                                                      |

Gone, because nobody could name who reads them: `guide.md`, `plate-N.svg` (its maps are in the
guide), `template.svg`, `placement.csv` and `assembly.json`. Only `project.json` is read when a kit
is opened, so older kits still open. Fields that went (`mounting`, `clusterPosition`, `tileStyle`,
`gapMm`, the glow, `paper`) are passed over, and the app says that the blocks were worked out again.

The app counts the plates, pages and filament before the download, and names any
block that does not fit the bed.

**The fitting** (`socketRadiusMm`). Nothing asks whether the picture goes on a board, a wall or a
ceiling: what matters is how wide the fitting is, 30 mm for a plain E14 holder until it is said
otherwise. No block stands in it, and on a board it is the hole. Over 30 mm the middle of the lamp
cannot be reached under it, so a printed ring round it stands in for it (§6.1), on a board too: the
guide draws a circle round the ring with a loop of string and places each block by its angle and its
distance from the ring. Where most blocks lie under the ring (a small picture round a big fitting) the
paper comes first. The step that cuts a board's hole says to skip it on a wall or a ceiling. The
guide gives each block's weight, for choosing what holds it, and warns everyone about blocks
overhead.

**Tolerances** (`guide.ts`). The light's height matters most: within 2.5 % of it,
never asked closer than 1 mm. The middle of the lamp within 1 mm. Blocks within
what a string or paper gives when a tape is read to 1 mm, which grows with the
distance (`stringTolerance`: 2 mm at 25 cm, 9 mm at 4.6 m). The last check is
the shadow's own width and height, which show an error of the light's height
enlarged.

Every part is a z-graph prism (flat base, vertical walls, heightfield top), so
it prints without supports; meshes are watertight with outward normals. Where
the cone has a cliff the mesher puts a vertical wall, not a ramp, so tops
stay on the analytic surface (worst case on the bird 0.06 mm below). Tops
slope away from the lamp, so a part glued 180° round casts the wrong shadow:
each part has a 1.6 mm V groove down the wall that faces the lamp, matched by a
tick on the template. The spec's debossed id and 0.4 mm base chamfer are not
implemented; identity comes from the plate map and from each chip fitting only
its own outline.

### 6.1 Measuring the lamp (`src/core/gauge.ts`, `src/core/centreRing.ts`)

One part for every lamp: two plates, 169 × 89 and 169 × 50 mm, joined to an L. One lies on
the surface with its scales up, the other stands toward the lamp with small windows in it.
A window at height `h` under a light at `L` throws its spot sideways by `M = L/(L − h)`,
whatever the distance and direction of the lamp. The outer windows of a line are 75 or
80 mm apart, so the spots' spread gives `M`, and `M` gives `L`. A lamp `y` off the gauge's
middle line pushes all three by `(M − 1)·y`, which finds the axis.

**Lines.** A window reads only lights 1.6 to 4.5 times as high as itself: lower ones throw
the outer spots off the scale, higher ones hardly move them. So there are several lines,
each about a third higher than the one before: 12.9, 17.7, 23.5, 32 and 42.4 mm up in the
low way (wide plate flat), 45.1, 58.9 and 75.3 mm in the tall way (narrow plate flat), whose
numbers are all 100 more. Nobody has to say which line or which way it was: three spots give
`M` and `y` and leave one number over, and each line has its windows in places of its own.

The places, mm left, middle and right of the middle line: low 39.8, −10.4, 35.2; 35.2, 13.7,
39.8; 39.8, 7.4, 35.2; 35.2, −2, 39.8; 39.8, −14, 35.2; tall 41.9, −19.8, 38.1; 38.1, 3.7,
41.9; 41.9, −5.8, 38.1. Wide side and narrow side change over from line to line, so a spot
taken from the next line fits neither. With symmetrical outer windows only
the middle spot tells the lines apart, and far from the lamp, where the lines spread nearly
alike, that is too little. The places come from a random search over the ray model's sums. A
line's own mark could also be a second middle window; three numbers proved enough.

Dead ends: a wider baseline on the same plate _narrows_ what a line reads, since its spots
start nearer the edge; and low windows alone cannot do lights over 11 cm, where one mark is
5 % of the height from a window 40 mm up. Hence the second way to stand.

**The ring** lies round a fitting, in two halves or, where the bed is small, in four or
eight parts, so that it goes on with the lamp in place. On a bed of 180 mm that serves
every fitting up to 400 mm. Each side has a tab for the notch in the gauge. Once the app
puts the lamp on the gauge's middle on two sides that meet, the ring's middle is behind the light. A loop of string round its rim
then pulls straight out from there, and a tape butted against it measures from it.

Accuracy, by a ray model of the glow, checked in a test against the shadow simulation;
lights of 28 to 205 mm, wall 25 to 150 mm from the axis, the eye losing the spot at 7 to
25 % of its brightest, every reading rounded and then off by up to one mark, lamp up to
3 mm off the middle line, 15 000 readings:

| wall from the lamp | height, median / p95 | refused |
| ------------------ | -------------------- | ------- |
| 25 to 80 mm        | 1.0 / 3.2 %          | 0.6 %   |
| 100 to 150 mm      | 1.4 / 4.8 %          | 2.7 %   |
| all                | 1.1 / 3.9 %          | 1.3 %   |

| glow (wide × tall) | height, median / p95 |
| ------------------ | -------------------- |
| 5 × 3 mm           | 0.9 / 3.5 %          |
| 8 × 4 mm           | 1.0 / 3.7 %          |
| 12 × 5 mm          | 1.1 / 3.8 %          |
| 16 × 8 mm          | 1.5 / 4.6 %          |

Nine gauges of different sizes, each for its own heights, gave 0.9 / 3.2 %: the price of one gauge.

**The glow is not measured.** The middle window is a pinhole camera, and the width of its spot once
gave the width of the glow, from two more readings. A design solved for the glow it is lit by,
against the usual design lit by the same: at most 0.6 points better, and up to 19 worse (the
Songbird under a glow of 8 × 30 mm: 73.2 against 91.8 %). So the solver always takes a glow of
8 × 4 mm (`DEFAULT_EMITTER_LATERAL_MM`, `DEFAULT_EMITTER_AXIAL_MM`), a clear bulb
with a small filament, and the app says which bulb to buy.

**Spots of two lines.** One or two of the three taken from the next line, 69 000 mixes: a
height more than 10 % off is taken from 0.25 % of them (it was 15 % with symmetrical outer
windows). The worst mix, a left spot from the line farther back, is at 2 %, and rare. The
app names the spot that would fit if it came from the next line. It is the right one in two
cases of three, so all three are to be read again.

The marks are 5 mm apart and the millimetres between them are judged by eye; the model's
one mark off either way stands for that. Marks every 2 mm take 20 minutes more to print.

Limits: under 3 cm nothing lands on the scales, and a light of 3 to 4 cm needs the gauge
within 8 to 10 cm. Up to 250 mm p95 is 4.2 % from close by. The lamp may be 3 mm to the
side; past that the app says how far and to which side, and gives no height: beyond it, mixes
pass more often (1 % at 5 mm). From far off, where one mark is over 3 % of the height, the app
asks to move the gauge closer.

What an error does to the match, head picture, solved for the wrong lamp and lit by the
right one (400 mm at 40 mm; 3 m at 110 mm is within a point of it):

| lamp solved for        | match         |
| ---------------------- | ------------- |
| the true one           | 98.5 %        |
| 1 % low / high         | 98.0 / 94.8 % |
| 3 % low / high         | 94.5 / 85.9 % |
| 10 % low / high        | 82.6 / 58.5 % |
| glow 6 or 11, not 8 mm | 98.6 %        |

So the height is what counts, the glow's width hardly, and the guide ends with the
shadow's size, which corrects what is left.

Left out: **the glass**, since the bulb's name gives it (G45 is 45 mm); **the fitting's
width**, which only has to be wide enough, and the ring has 4 mm to spare; **reading a
photo**, since three numbers are quicker than a photo at an angle, though the gauge's
corners and windows are at known places should it come; **the glow**, as above. Not for frosted bulbs or closed shades, which throw one wide patch; long LED
strips smear the spots.

### 6.2 Setting the blocks down (`src/export/placing/`)

`placing` says what puts the blocks in their places: `base` (the app's default), `stencil`, or
`paper`, the ways of §6. The template and the guide's table are in every kit, as a fallback.

**The base.** The lowest 0.8 mm of the blocks are one plate: tops stay where they were, so the light
height does too. The plate is the blocks with a 0.4 mm lip, webs between near neighbours, a hub round
the lamp's opening and 6 mm strips to blocks that stand apart. It is cut into sections that fit the
bed less 5 mm a side. A seam runs midway between the nearest blocks of the two sections, so there is
always a path and it never meets a block; the plates stay 0.3 mm apart. Where two sections meet, up
to two T-shaped tongues of the lower-numbered one, as far apart as they can be, lie in pockets
1.2 mm high under blocks of the other, with 0.2 mm clearance. Sections go straight down, never
sideways.

**The stencils.** Frames 2.4 mm thick with a hole per block, 0.2 mm wider all round, a tooth for the
groove and the number beside the hole where there is room (under the block always). They are used one
after another: each goes round two blocks that stand already.

**Which way round.** Of blocks alone, 33 of 61 (Portrait), 49 of 80 (Tree) and 4 of 23 (Hare) in
the coursed cut there was then would also have gone into their holes turned round, and 2 to 4 in the
scatters of the Cat and the Horse. With the groove none does. The usual groove, 1.6 mm wide and
0.8 mm deep, stopped the closest call by only 0.25 mm (Cat), against a clearance of 0.2 mm, so with
stencils it is 2.4 mm wide and 1.2 mm deep: 0.39 mm. A block too small for that keeps the usual one,
and the guide says to look for the groove.

**Error.** Sections refer to the lamp where they can: arrows (base) or raised lines (stencils) meet the
two set-out lines through its middle. What is counted, for the worst block (`accuracy.ts`): marks met
by eye to 0.5 mm, turned into an angle by how far apart they are; the play of each joint, found from
its real contacts; the error of the section it hangs on, carried out to the block; 0.2 % of print
scale; the clearance of a hole. Independent parts add as root of squares. A section that
could be more than 3 mm out is not trusted to its joints: the guide has two of its blocks marked by
hand. Warping is not modelled. On a 180 mm bed, worst block in mm (paper and string: 2 mm at 400 mm):

| Picture  | 400 mm: blocks span | base: sections, error | stencils: number, error |
| -------- | ------------------- | --------------------- | ----------------------- |
| Portrait | 162 × 159 mm        | 2, 1.2                | 2, 0.8                  |
| Cat      | 252 × 247 mm        | 3, 1.0                | 4, 2.7                  |
| Hare     | 143 × 151 mm        | 1, 0.8                | 1, 0.9                  |
| Songbird | 240 × 236 mm        | 4, 2.0                | 4, 1.7                  |
| Tree     | 161 × 188 mm        | 2, 0.7                | 2, 0.9                  |
| Horse    | 232 × 275 mm        | 4, 1.2                | 4, 1.1                  |

At 1 m the base takes 5 to 12 sections, and those far out often go by the hand marks. Blocks span
about 0.4 to 0.6 of the picture, so on a 256 mm bed 400 mm takes 1 to 3 sections and 1 m 3 to 7.

**Refused**, with the reason, and the kit is then the paper one: a block larger than the bed, more
than 12 sections (`MOST_SECTIONS`; from about 1 to 1.5 m on a 180 mm bed), or for stencils a gap
under 0.85 mm, too thin a wall. At 3 m most pictures would need 28 sections or more.

**Light.** With the Cat's base in the simulation, 62 mm² of board changes by more than a tenth, all
of it right beside the plate. The plate itself is lit between the blocks near the lamp, so its colour shows.

`npx vite-node tools/placement.ts Cat 400 180 out` prints these figures and writes both kits.

## 7. Interface

The UI uses the design system of the sibling boardgame-insert-generator:
tokens, self-hosted Bricolage Grotesque and Figtree, a header with one
Download, a settings rail beside the 3D stage. Light or dark follows the
system; there is no switch for it, which is a deliberate departure.
`src/styles/style.test.ts` holds the CSS to it (tokens, contrast,
breakpoints, 44 px targets); `src/ui/copy.test.ts` the wording ("blocks", no
solver vocabulary).

**What is asked.** The rail shows five things: the picture, its longer side, the
width of the lamp's fitting, the printer, and a silhouette to add. A control is
there only if the app cannot work the answer out, and under More options only if a
named case needs it:

| under More options      | who needs it                                                           |
| ----------------------- | ---------------------------------------------------------------------- |
| What counts as dark     | a photo with close tones                                               |
| Invert                  | a light-on-dark picture the app misjudged                              |
| How many blocks         | fewer to place                                                         |
| How to place the blocks | the base's colour near the lamp is unwanted, or no base can be printed |
| Glass diameter          | a bulb over 57 mm, which the blocks could touch                        |
| Where the lamp goes     | a hole that is already cut, a fitting near a corner                    |
| … in the silhouette     | the lamp should be in one part of the shape                            |
| Largest silhouette size | the blocks must fit a space                                            |

The last two are there only with a silhouette. Without one there is no size to cap: how far the
blocks spread is the app's own answer.

The height of the light is under "Measure your lamp", with the gauge.

**The lamp keeps its place** (`heldAt`). The best spot for the lamp moves with the light's
height: from 40 to 44 mm it moved the hole by 32 mm on one example. So using a measured
height, or typing one, fixes the lamp where the blocks shown have it; its place then grows
with the picture. "Best spot" under More options lets it move again, and so does a new
picture. Opening a kit does not fix it, because the same settings give the same place.

**The lamp is placed on the image** (`ui/SpotField.tsx`), the same way in the picture and in the
silhouette: a click on it in black and white, a drag of the marker, or two fields. It starts where
the app had put it. Where the bulb cannot hide, the lamp goes to the nearest place where it can
(`lampInPicture`, `lampInSilhouette`), at the moment it is placed: a place that a kit brings is
left as it is. Places are in percent from the middle, as the silhouette has no size in mm until it
is solved; the picture's fields also take a length, for a hole that is cut. The settings keep the
picture's place in mm. The views only show: a click there would be a second way, and hard to aim
in 3D.

Pictures are dropped or pasted, shown as given and as a shadow, and prepared by the app
(threshold, inversion, margins). Pictures and design share one undo history. The light's
height follows the size until the person sets it (`followSize`). Settings persist in the
browser; pictures, the cut, the lamp's places and the silhouette's largest size do not.

## 8. Measured results

400 mm board, default scene and dials, mean ± sd over seeds 1–8 (mosaic cases
use a 1.1 mm gap; the app's default is 1.0 mm). "Beyond" means outside the
cluster zone. bird-thin is the bird with a thinner wing. Times are from a
laptop that was busy with other work.

| case                  | pieces | IoU beyond    | lit beyond    | outline mean / p95 | tallest | filament | time   |
| --------------------- | ------ | ------------- | ------------- | ------------------ | ------- | -------- | ------ |
| blob (scatter)        | 40 ± 3 | 0.991 ± 0.001 | 0.19 ± 0.03 % | 0.4 / 0.9 mm       | 28.5 mm | 110 g    | 226 ms |
| head (scatter)        | 42 ± 2 | 0.982 ± 0.001 | 0.27 ± 0.04 % | 0.5 / 1.0 mm       | 30.2 mm | 125 g    | 242 ms |
| bird (scatter)        | 44 ± 2 | 0.951 ± 0.002 | 1.39 ± 0.18 % | 0.5 / 1.3 mm       | 31.4 mm | 104 g    | 358 ms |
| bird-thin (scatter)   | 39 ± 3 | 0.891 ± 0.005 | 6.20 ± 0.52 % | 0.5 / 1.1 mm       | 31.0 mm | 57 g     | 385 ms |
| star (scatter)        | 49 ± 2 | 0.927 ± 0.003 | 1.15 ± 0.08 % | 0.8 / 2.4 mm       | 31.8 mm | 137 g    | 440 ms |
| head + heart (mosaic) | 61 ± 0 | 0.970 ± 0.002 | 1.33 ± 0.21 % | 0.6 / 1.5 mm       | 30.6 mm | 129 g    | 636 ms |

The wing (run 2) is 88 ± 2 % dark on the bird and 75 ± 2 % on bird-thin, where
38 ± 8 bins stay infeasible. Inner leak is 0.29–0.37 in scatter (bird-thin
0.48) and 0.06–0.09 in mosaic; B is 86–87 % tiled at seed 1 (99.6 % counting
gaps), `ρ` 0.64–0.65.

Dev aids in `tools/`: `seeds.ts` (mean ± sd over 8 seeds), `leak.ts` (lit
picture beyond the cluster split by cause, and what an ideal blocker per bin
would leave), `profile.ts` (time by stage), `bench-sim.ts`, `render.ts`.

## 9. Limits

- **Thin or detached features** come out worst (the wings above). Beyond the
  main run, `tools/leak.ts` finds 277 mm² lit on the bird where an ideal blocker
  per bin would leave 65 mm², and 613 against 123 mm² on bird-thin (means over
  8 seeds). An earlier version put that floor at 3 % of bird-thin; most of it
  was the wider filter dropping the tips, not physics. What is left is mainly
  strips no chip stands in front of. Mosaic mode does not draw them at all.
- **Large pictures** are bright only near the lamp: one bulb close to the board
  lights a point metres away weakly and at a grazing angle. The simulation
  scores shape, not brightness, so it does not show this.
- **Lamp height** is the number the picture is most sensitive to (§1). Without
  calibration a few mm of error visibly scales and shifts the outline.
- **Rim chips** are spaced fairly evenly, which reads less like a heap of
  offcuts than the photos.
- **No physical print has been built yet.** All numbers are simulated.
- **Out of scope**: photos 9–10 (cubes floating on pegs drawing an outline
  with streaks) need pegs and pieces spread over the whole board.

## 10. Approaches tried and dropped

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
