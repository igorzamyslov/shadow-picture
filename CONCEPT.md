# Shadow-Picture — Concept

A browser tool that turns a picture into a physically buildable wall piece: a
scatter of small 3D-printed tiles, each held off a backboard on a thin
standoff, lit by a single bulb. Unlit the tiles read as an abstract cluster
(optionally filling a silhouette you choose). Lit, their collective shadow
forms the picture.

Everything runs client-side. The tool outputs both a preview you can trust and
a build kit you can actually make.

> The previous implementation (voxel loft-carving over wall-anchored pillars)
> is preserved in git history at the `Baseline` commit. [Why it was replaced](#why-the-voxel-model-was-replaced).

---

## 1. The physical model

```
                        ●  bulb, centre L = (Lx, Ly, Lz), RADIUS R_b
                       ( )    ← a real bulb is 25–60 mm across; this matters more
                        ●       than anything else in this document

              ▄▄▄        tile: a flat polygon at height z_t, thickness t,
             ╱          parallel to the wall, on a standoff rod aimed at the bulb
            ╱
  ══════════▪════════════════════════════  backboard / wall, z = 0
             ░░░░░░░░              the tile's shadow: a scaled copy of the tile,
                                   softened by the bulb's size
```

- **Wall** at `z = 0`, spanning `x ∈ [-W/2, W/2]`, `y ∈ [-H/2, H/2]`.
- **Bulb** a sphere of radius `R_b` centred at `L`. Not a point. See §2.
- **Tile** a planar polygon `P` at height `z_t`, extruded to thickness `t`.
- **Standoff** a thin rod from the tile down to the backboard, *collinear with
  the light ray through the tile* (§5) so it casts no shadow of its own.

### Magnification is the one number that matters

A tile at height `z_t` projects onto the wall scaled about the bulb axis by

```
        Lz
m  =  ────────                    z_t = Lz · (1 − 1/m)
      Lz − z_t
```

Everything else follows from `m`:

| quantity | relation | meaning |
|---|---|---|
| shadow polygon | `m·(P − L_xy) + L_xy` | an exact scaled copy — sharp, analytic |
| tile area | `patch area / m²` | material falls off **quadratically** with `m` |
| tile radius from axis | `shadow radius / m` | high `m` ⇒ tiles cluster near the bulb |
| **penumbra width** | **`2·R_b·(m − 1)`** | blur grows **linearly** with `m` |
| unshadeable disc | radius `m·R_b` | a bright hole around the bulb, always |

The whole design lives on the tension in the last two rows: **you want `m`
large to save material, and small to keep the picture sharp.**

---

## 2. The bulb has a size, and that is the binding constraint

This is what the previous implementation got wrong, and it is why the project
never produced anything buildable. A point-light simulator reports a crisp
image while rewarding exactly the geometry (all material crammed next to the
bulb, `m ≈ 8`) that a real bulb turns into a smudge.

Measured on the old engine's own default output, same model, four sources:

| source | `R_b` | crisp wall pixels | blur at `m = 7.7` |
|---|---|---|---|
| point (what the old tool simulated) | 0 | 100 % | 0 mm |
| 5 mm LED chip | 2.5 mm | 86 % | 34 mm |
| 25 mm LED bulb | 12.5 mm | 28 % | 168 mm |
| 60 mm E27 globe | 30 mm | 8 % | 402 mm |

### The exact soft shadow

For a flat tile the soft shadow is not an approximation to be sampled — it has
a closed form. A source point `s` in the bulb's plane projects tile point `p`
to `m·p + (1 − m)·s`. As `s` sweeps the bulb's disc of radius `R_b`, the
hard-shadow polygon translates over a disc of radius `(m − 1)·R_b`. Therefore

> **soft shadow of a tile  =  its hard shadow ⋆ disc of radius `(m − 1)·R_b`**

exactly, for a uniform disc source. Two consequences: the fast path in the
solver is a convolution, not a ray-march; and every tile carries *its own*
blur radius, set by its own height.

For overlapping tiles the union is not a product of coverages, so the
validation path samples the source properly (§6) and the fast path is checked
against it.

### Designing for a real bulb

With `R_b = 12.5 mm` and a blur budget `β`, the feasible band is
`m ≤ 1 + β/(2·R_b)`. A 30 mm blur budget gives `m ≤ 2.2`. So tiles sit around
40–55 % of the way to the bulb and the cluster is roughly half the linear size
of the shadow.

That is not a compromise forced on us — it is what the reference pieces
actually do. In the gallery photos the heart-shaped cluster sits *on* the heart
outline (`m ≈ 1.3`), and the bird piece, which sits much closer in (`m ≈ 3–4`),
is correspondingly much softer. **Blur is the medium, not the enemy.**

### The bright hole is unavoidable

To shadow a wall point at radius `ρ` you need material at radius `ρ/m`. If
`ρ/m < R_b` the material would have to be inside the bulb. So a disc of radius
`m·R_b` around the bulb axis can never be shadowed. The tool reports it and
places the bulb to make it least harmful — ideally over a light region of the
target. The reference pieces embrace it: the glowing centre *is* the design.

---

## 3. Inputs

| input | required | meaning |
|---|---|---|
| **Target image** `A` | yes | the picture the shadow should form. Dark = shadow. |
| **Silhouette image** `B` | no | what the tile cluster should look like face-on, unlit. Dark = tiles wanted here. |

`B` is a real objective, not just a mask (§5.4). It is reachable because a
tile's placement along its own radial is a free variable.

---

## 4. Why the voxel model was replaced

| the old model | the consequence |
|---|---|
| vertical columns anchored at `z = 0`, carved only from the top | the result is a **heightmap**; the solver can lower a column but never raise one |
| every column's base lies inside its own shadow | material always covers the shadow footprint — it can only ever be a shrunken copy of the target, never an independent cluster |
| a column smears radially from `ρ` to `m·ρ` | radial streaks cannot be removed; the thin-stripes target scored 28.5 % error, its worst case |
| point light | see §2 |
| voxel surface mesh | stair-steps; "I don't like blocks, it creates a checkerboard result" |
| one STL of everything | at 10 % error: 57 loose slivers, 48 with a ≤4 mm side, 32 tip-over-prone. At 2 % error: a single solid 228 cm³ pyramid. No middle setting exists. |

Flat tiles fix all six at once: the forward model becomes analytic, the tile is
free to sit anywhere along its radial, shadows are scaled copies rather than
smears, geometry is smooth extruded polygon, and every part is a real,
separately-manufacturable object with a known position.

---

## 5. Algorithm

### 5.1 Contour

`A` → binary mask → closed polygon outlines (marching squares) → Douglas-Peucker
simplify → Chaikin smoothing. Holes are kept as reversed-winding rings. No
raster survives past this step, which is where the blockiness went.

### 5.2 Organic decomposition

Split the silhouette into `N` patches:

1. Poisson-disc seeds inside the silhouette, Lloyd-relaxed for even spacing.
2. Voronoi cells, clipped to the silhouette outline.
3. Chaikin-smooth each cell boundary → pebble shapes, like the wooden chips in
   the reference photos.
4. Inset by `gap/2`. `gap = 0` gives a seamless shadow; a small gap gives the
   visible separation the reference pieces have.

`N` is the user's main aesthetic dial: few large tiles (bold, cheap, coarse) vs
many small ones (detailed, more parts to mount).

### 5.3 Height assignment — detail-aware

Each patch `j` gets its own `m_j`, and therefore its own height and its own
blur. The budget is set by how much detail is locally at stake:

```
β_j  =  k · localFeatureSize_j          (distance transform of A at the patch)
m_j  =  clamp(1 + β_j / (2·R_b),  m_min,  m_max)
```

A patch deep inside a solid region tolerates a lot of blur → high `m` → small
tile close to the bulb. A patch on a thin limb or a sharp corner needs a low
`m` → bigger tile further out. This is physically motivated *and* it is what
makes the heights vary organically, which is what the reference pieces look
like.

Subject to:

- `m_j ∈ [m_min, m_max]` from the blur budget
- tile radius `ρ_j/m_j ≥ R_b + clearance` — must clear the bulb
- min feature size after scaling ≥ FDM minimum (nozzle-derived, ~2 mm)
- `z_t + t` within the frame depth
- no tile–tile collision: two tiles collide only if their *z-ranges overlap
  and* their footprints overlap. Different heights may overlap freely — the
  shadow is a union, so an occluded tile wastes material but breaks nothing.

A repair pass nudges `m_j` for any colliding pair.

### 5.4 Silhouette fill

Any tile whose shadow lands entirely inside already-shadowed area adds no
error. Those are free, and they are how `B` gets filled: greedily place extra
tiles over unfilled parts of `B`, choosing each one's `m` so that `m·F ⊆ A`.

### 5.5 Standoffs that cast no shadow

A rod aimed at the bulb projects to a single point — every point along it
shares one light ray. So each standoff runs from its tile down to the wall
**along the ray from the bulb through the tile**, meeting the backboard at
`m·c_t`, inside that tile's own shadow.

The rods therefore contribute nothing to the picture, are hidden behind their
tiles as seen from the bulb, and read as an attractive radial fan face-on. The
angle is free for FDM — the rod prints as part of the tile.

---

## 6. Simulation and metrics

Two paths, and they must agree:

- **Fast** (solver inner loop): rasterise each tile's hard shadow polygon,
  convolve with its own disc of radius `(m − 1)R_b`, composite. Exact where
  penumbrae don't overlap.
- **Ground truth** (validation, final preview): sample the bulb's disc,
  rasterise every tile per sample with correct inter-tile occlusion, average.

Metrics are computed against the **soft** shadow. Reporting point-light
accuracy is what made the old numbers meaningless.

- soft IoU against the target
- coverage and precision at a 50 % illumination threshold
- **contrast** — mean illumination inside the target vs outside. A blurred
  picture can score well on IoU while being invisible; contrast catches that.
- material volume, part count, and the size of the unshadeable disc

---

## 7. Outputs

**Preview** — a 3D view (tiles, rods, bulb at true radius, wall carrying the
soft-shadow render) and a photoreal 2D shadow render.

**Build kit** —

| file | what it is |
|---|---|
| `tiles.stl` | every tile nested flat on a print plate, ID embossed, rod socket in the back |
| `rods.stl` / BOM | printed pegs, or a table of standoff lengths to buy |
| `template.svg` | **1:1 drilling template** for the backboard — hole positions and IDs |
| `frame.stl` | optional shadow box with the bulb mount at the exact `(Lx, Ly, Lz)` |
| `assembly.json` | the full parametric description |
| `assembly.md` | ordered build steps |

The template is the piece that makes the whole thing buildable: without exact
hole positions, a scatter of 60 tiles cannot be assembled at all.

---

## 8. UI

Single page, three columns: inputs and controls / 3D view / soft-shadow
preview. Solving runs in a web worker so the UI never blocks.

Controls, and nothing else:

- target image, optional silhouette image, black threshold
- wall size, frame depth
- **bulb diameter** and height — the two knobs that set the whole trade-off
- tile count and gap
- blur budget

Plus an honest readout: achievable blur, feasible `m` band, material volume,
part count, unshadeable disc radius.

---

## 9. Stack

Vite + React + TypeScript (strict), Three.js, Vitest. ESLint
`strict-type-checked` + `stylistic-type-checked`, Prettier.
`npm run check` → `typecheck && lint && test && build`.
