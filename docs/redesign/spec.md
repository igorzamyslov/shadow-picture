# Spec v2 — light-cone blocks

Supersedes `brief.md` after review round 1 (physics, photo fidelity, buildability).
Ground truth is a set of ten photos, described in `brief.md` §0 and not in this repository
(odd = unlit, even = lit).

## 1. Scope

In: **Scatter** (photos 1–2, 7–8) and **Mosaic** (photos 3–6).
Out, explicitly: photo 9–10 (cubes floating on pegs drawing an outline with
streaks) — a different technique needing pegs and pieces all over the board.

## 2. Scene

- Board: z = 0, `width × height` mm, default long side 400.
- Lamp: axis at (Lx, Ly), normal to the board, poking through a hole.
  - `lampHeightMm` Lz: emitter centre above the board. Default 40. Calibratable (§9).
  - `glassDiameterMm`: default 45. Used only for keep-out.
  - Emitter: an ellipsoid, `emitterLateralMm` (default 8) × `emitterAxialMm`
    (default 4). **Axial extent matters ~R/Lz times more than lateral** and must
    be sampled in 3D. Never a point, never the whole glass.
- Polar coordinates (r, θ) about the lamp axis.

## 3. The construction

A board point at radius p on ray θ is dark iff some solid point q on that ray
(nearer the lamp) has `|q|·Lz/(Lz − h(q)) ≥ p`.

**Polar profile** of the target: 720 angular bins; per bin the dark runs
`[a_k, b_k]`. The target is first opened/closed at radius max(penumbra/2, 1.5 mm)
so unreproducible detail is removed before solving, and R is clamped at the
board edge.

**Cone height** at a board point (x, y) inside dark run k of its ray:

    cone(x, y) = Lz · (1 − r / b_k(θ))

It is a true conical heightfield — curved where the outline curves, with a
vertical cliff where b jumps. NOT a plane. Outside the target, cone = 0.

**Piece** = a footprint polygon standing on the board with top heightfield

    h(x, y) = max( h_min , min( cone(x, y), plane(x, y), glassClear(r) ) )

- `plane` is +∞ for a **rim** piece (top exactly on the cone → casts exactly to
  the outline) and a low random tilted plane for an **inner** piece.
- A piece never exceeds the cone, so no piece ever spills past the outline
  (except by h_min, see rules).
- `glassClear(r)` keeps every solid ≥ 6 mm from the glass sphere.

**Only the outermost piece on a ray needs to be a rim piece.** Inner pieces are
low (4–12 mm), which is what every photo shows: a low, lit interior and a rim
that does the drawing. It also avoids a volcano round the lamp and keeps the
softest (highest-m) edges out of the picture.

**Constant magnification**: rim pieces are centred at `r ≈ ρ · b_1(θ)`, so
m ≈ 1/ρ everywhere. An error in Lz then scales the picture instead of distorting
it. Default ρ = 0.55 (m ≈ 1.8); the photos sit at 1.3–2.2×.

## 4. Lamp position

Candidates: target pixels whose distance-to-edge ≥ glass radius + 6 mm.
Score = fraction of target area visible from the candidate in its first run
(star-shapedness), minus a penalty for later runs, minus spread of b_1.
Deterministic argmax. If no candidate exists, report it; do not guess.

## 5. Scatter mode

Cluster zone per bin: `r ∈ [r_keep, ρ·b_1(θ)·(1 ± 15 % jitter)]` — the cluster
is the target in miniature, not a disc.

1. **Rim cover** — greedy set cover over `need[θ]` (bins with a dark first run):
   pick the widest uncovered span; generate K = 16 seeded candidate chips centred
   near `ρ·b_1`; reject on overlap with any placed footprint dilated by the gap,
   leaving the target, violating a build rule after the cone cut, or being
   near-rotationally-symmetric; keep the one covering most uncovered bins.
   Coverage is counted on the footprint inset by 0.5 mm. On failure shrink ×0.8
   to the minimum, then sweep r; else mark the bin INFEASIBLE and report it.
   Terminates in ≤ 720 passes. Second pass raises seam bins to coverage ≥ 2 by
   staggering in depth (a piece slightly further in or out that straddles the
   seam).
2. **Inner fill** — low pieces scattered inside the zone until the piece budget
   is met; ≤ 30 % of pieces inside 0.5·ρ·b_1; some deliberate near-touching pairs.
3. **Strays** — for each later run component, a strip whose inner edge follows
   `a_k(θ)`, cut by the cone to `b_k`. If its area exceeds a budget, skip it and
   report the feature as dropped.

Chips: convex, 4–6 straight sides with at least one parallel pair (cut-stock
look), footprint lognormal median 25 mm (12–45) at a 400 mm board, aspect
1.5–3; rim long axes tangential ± 30°, interior random; ± 1.5 mm vertex jitter.
Target 35–55 pieces.

## 6. Mosaic mode

1. **Fit B** by grid search over scale and offset with the lamp inside B:
   B ⊆ target (5 mm margin), `median(b_1 / ρ_B)` near 1/ρ, max ≤ 3,
   B's distance-to-edge at the lamp ≥ keep-out. If B cannot fit inside the
   target, pick the best fit and report the overhang.
2. **Tile B**: `shards` — recursive random line splits, each cut offset g/2 both
   sides (guaranteed gap), reject cuts leaving inradius < 4 mm or running
   radially from the keep-out to B's edge. (`masonry`, coursed
   rectangles, was built and later removed.) 60–130 tiles, 15–50 mm, gap 1–2 mm.
3. **Heights**: the outermost tile on each ray is a rim tile (cone). All others:
   base relief 8–15 mm ± 4 mm, 20 % tilted 8–20°, always ≤ cone. Flat low disc
   of tiles (3–5 mm) round the lamp.
4. Every tile inside B; B covered except gaps and the lamp keep-out.

## 7. Simulation — heightfield horizon

Rasterise the assembly to a height map H(x, y) (≤ 0.5 mm px), evaluating each
piece's h analytically. For an emitter sample s = (sx, sy, sz): resample H on a
polar grid about (sx, sy), compute `reach(q) = |q|·sz/(sz − H(q))`, take the
running max along r, and a board pixel p is dark iff runningMax(before |p|) ≥ |p|.
Average over emitter samples (3D ellipsoid) for the soft shadow. O(pixels) per
sample. Add an ambient floor so the umbra is not black.

A second, independent **analytic point-source path** (per-bin `[r_in, R]` from
the pieces' geometry) exists for tests.

## 8. Metrics

Scored on board not covered by a footprint:
- **outline error** — mean and p95 of |R_shadow(θ) − b(θ)| in mm (50 % contour)
- IoU / coverage / spill beyond the cluster zone
- inner leak (lit target inside the cluster zone; expected, reported)
- pieces, filament, tallest piece, INFEASIBLE bins, dropped features, B overhang

## 9. Build kit

- `plate-N.stl` — pieces base-down. Every piece is a z-graph prism: no overhang.
  No top chamfer; 0.4 mm base chamfer. ID debossed on the base.
- `template.svg` — 1:1 footprints with IDs, lamp hole, scale bar. Used to *mark*
  the board; pieces are glued to the board itself, not to paper.
- `gnomon.stl` — a calibration post (h = 20 mm at r = 40 mm). The user measures
  its shadow length; the tool solves `Lz = h·R/(R − r)` and re-solves.
- `assembly.json`, `assembly.md` (BOM, steps, tolerances, bulb guidance: clear
  crown-mirror filament bulb, compact filament; warn against long LED strips).

Build rules enforced by the solver: footprint inradius ≥ 2 mm, area ≥ 25 mm²;
h_min 1.5 mm; h ≤ 3 × min width; h ≤ Lz − 8; gap ≥ 1 mm; ≥ 6 mm from the glass;
no footprint where cone < h_min unless mosaic overhang (reported).

## 10. UI

Default controls: picture, silhouette (optional), pieces (few↔many), cluster
size (scatter only), shuffle. Advanced: board size, emitter size, lamp height +
gnomon calibration, glass diameter, threshold (`CONCEPT.md` §7 has what became of it).

View: one 3D scene framed like the photos (frontal, ~10° off axis, orbit
allowed) with a **Lamp on / off** toggle — off: soft room light and small contact
shadows; on: dark room, warm light, board carrying the simulated soft shadow,
piece faces lit by the lamp. Target-outline overlay toggle. Readout as §8.

## 11. Tests to pin

Point-source exactness (rim tops on the cone ⇒ analytic shadow edge = b(θ) within
half a bin); heightfield sim agrees with the analytic path; no intersecting
solids, none inside the glass keep-out; containment in target / in B; mosaic
covers B (area error < 1 %); every non-INFEASIBLE bin covered; termination and
determinism per seed, fuzzed over random targets; build rules hold on exported
meshes; meshes watertight with outward normals; an Lz perturbation at constant m
is a pure scaling.

---

## 12. Amendments after review round 2 (numeric prototype)

A throwaway prototype (`prototype/proto.py`, renders alongside) ran the scatter
pipeline end to end. Solid star-shaped targets work: IoU 0.96–0.98 beyond the
cluster, outline error ~1 mm mean / 3 mm p95, a solid silhouette — not the field
of dots of the earlier pebble attempts. Thin curved features (a bird's long
wings) reach only ~0.84 coverage. These amendments are binding and override
anything above that conflicts.

1. A footprint must lie in the target, in **any** run. Each point's height is cut
   by the cone of the run it sits in (`b_k`). Coverage is counted per (bin, run).
2. §5.3 strays: not strips. A greedy chip cover per later run, each chip centred
   at `r = a_k + U(0.25, 0.6)·min(L, b_k − a_k)`, any orientation, cone-cut to
   `b_k`. Uncovered bins of each run are reported.
3. Before solving, merge runs on a ray whose gap is ≤ max(10 mm, penumbra).
4. Penumbra used for pre-filtering the target:
   `lateral·(1/ρ − 1) + axial·b·(1 − ρ)/(ρ·Lz)`.
5. Rim orientation is **uniform random**, not tangential (tangential reads as a
   ring of plates). Candidates are scored `bins covered − 20·max(0, r_out/r_in − 1.25)`
   — a preference for radially compact chips, which is what keeps an Lz error
   close to a scaling. The "pure scaling" claim in §3 is withdrawn: it is
   approximate, and Lz − 2 mm moves the outline ~6–9 mm.
6. Lamp gate: if `P10(b_1) < (r_glass + 14)/ρ`, do not solve; report
   "picture too small around the lamp — enlarge ×k".
7. Inner fill: place chips 1–3 mm from existing ones (near-touching), up to 2000
   attempts, until the piece budget is met. The prototype's interior was too
   sparse.
8. Gnomon: h = 25 mm at r = 40 mm. Tolerances stated in the guide: Lz ± 1 mm,
   lamp hole ± 1 mm.
9. Metrics: ≥ 32 emitter samples always. Headline numbers are **lit target area
   beyond the cluster (mm² and %)** and **per-run coverage**; first-run outline
   error alone hides failures.
10. Binding build rules observed: `h ≤ Lz − 8` and `h ≤ 3 × min width`.
