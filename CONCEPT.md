# Shadow-Picture — Concept

A browser tool that turns a picture into a physically buildable wall piece: a
cluster of small 3D-printed solids standing on a backboard, lit by one bulb,
whose collective shadow forms the picture. Unlit the cluster reads as an
abstract scatter of stones; lit, the picture appears on the board around them.

Everything runs client-side. The tool outputs a preview you can trust and a
build kit you can actually make.

---

## 1. The physical model

```
                        ●  bulb, centre L = (Lx, Ly, Lz), RADIUS R_b
                       ( )    a real bulb is 25–60 mm across; this matters
                        ●     more than anything else in this document

        ▟▙   ▄▟█▙        stones standing on the board, z ∈ [0, top]
  ══════██═══███═══════════════  backboard, z = 0
          ░░░░░░░░░░░░░░        each stone's shadow sweeps outward
```

- **Board** at `z = 0`, spanning `x ∈ [-W/2, W/2]`, `y ∈ [-H/2, H/2]`.
- **Bulb** a sphere of radius `R_b` centred at `L`. Never a point. See §2.
- **Stone** a solid standing on the board, occupying `z ∈ [0, top]`, with an
  irregular cross-section that may taper and lean with height.

No pegs, no standoffs, no drilled holes. Stones are glued to outlines on a
printed 1:1 template.

### Magnification is the one number that matters

A cross-section at height `z` projects onto the board scaled about the bulb axis
by

```
        Lz
m  =  ────────                    z = Lz · (1 − 1/m)
      Lz − z
```

### A solid sweeps; a plate does not

This is the heart of the design. A stone occupies a *range* of heights, so its
shadow is the union of its cross-section scaled from `m = 1` at the board up to
`m_top` — a radial sweep outward from its own footprint, not a single scaled
copy.

That matters three times over. The sweep fills the seams that would otherwise
show between neighbouring pieces; one stone covers a whole radial band, so the
piece count stays low; and because a stone at the board casts its own footprint,
even the spot directly under the bulb can be darkened.

| quantity | relation |
|---|---|
| shadow of a slice at height `z` | its cross-section scaled by `m(z)` about the bulb axis |
| shadow of the whole stone | the union of those slices — an outward sweep |
| footprint area | `shadow area / m²` at the top |
| **penumbra width** | **`2·R_b·(m − 1)`** |

---

## 2. The bulb has a size, and that is the binding constraint

A point-light simulator reports a crisp image while rewarding exactly the
geometry a real bulb turns into a smudge. Measured on one model, four sources:

| source | `R_b` | crisp wall pixels | blur at `m = 7.7` |
|---|---|---|---|
| point | 0 | 100 % | 0 mm |
| 5 mm LED chip | 2.5 mm | 86 % | 34 mm |
| 25 mm LED bulb | 12.5 mm | 28 % | 168 mm |
| 60 mm E27 globe | 30 mm | 8 % | 402 mm |

### The exact soft shadow

For a flat occluder the soft shadow has a closed form. A source point `s`
projects occluder point `p` to `m·p + (1 − m)·s`; as `s` sweeps the bulb's disc
of radius `R_b`, the hard shadow translates over a disc of radius `(m − 1)·R_b`.
Therefore

> **soft shadow of a slice = its hard shadow ⋆ disc of radius `(m − 1)·R_b`**

exactly, for a uniform disc source. Every slice carries its own blur, set by its
own height. The solver's fast path buckets slices by blur radius and convolves
each bucket once; a sampled path over the bulb's disc provides ground truth, and
the two are held to agreement by test.

---

## 3. Inputs

| input | required | meaning |
|---|---|---|
| **Target picture** `A` | yes | the shadow to form. Dark = shadow. |
| **Face-on silhouette** `B` | no | a shape the unlit cluster should fill. See §6. |

---

## 4. Algorithm

### 4.1 Polar decomposition

Scaling about the bulb axis preserves angles, so a stone whose base is an arc
sector `[r0, r0+t] × [θ1, θ2]` sweeps *exactly* the annular sector
`[r0, m·(r0+t)] × [θ1, θ2]`. Radial coverage therefore comes out seamless by
construction — gaps can only appear between angular neighbours, and blur closes
those.

So the target is cut in polar coordinates: sample dark radial runs along rays
from the bulb axis, then merge consecutive angular bins wanting the same run
into sectors. One sector, however long radially, needs one stone.

### 4.2 Thickness is the dial, not magnification

For a run `[r0, r1]`, a base ending at `r0 + t` must rise to `m = r1/(r0 + t)`
to sweep out to `r1`. Parameterising by `m` instead does not work: the reachable
magnification is capped at `r1/r0`, so a fixed `m` leaves most sectors demanding
a negative thickness.

Thickness is also bounded *below*, near the stone size. Left free, the optimiser
picks a base a few millimetres thick and fifty tall — maximum reach for minimum
material, and a blade. A long run is instead covered by several chunky stones
stepping outward.

### 4.3 Magnification is the faithful↔abstract axis

```
m → 1     a flat plate cut to the picture's own shape. Cheap, perfectly
          sharp, and it gives the entire game away — the object *is* the
          picture.
m high    a small footprint near the bulb throwing a large shadow. The
          object tells you nothing; you pay in material and in blur.
```

One dial drives abstraction, material and sharpness together, capped by the blur
budget. The `tellTale` metric measures where you landed: ~91 % at the faithful
end, ~42 % at the abstract end.

### 4.4 Constraints

- blur budget → `m ≤ 1 + β/(2R_b)`
- frame depth
- bulb keep-out, which tightens toward the axis: a stone directly under the bulb
  must stay short
- minimum printable feature

---

## 5. Simulation and metrics

Metrics are computed against the **soft** shadow. Reporting point-light accuracy
is what made an earlier version's numbers meaningless.

- **contrast** — mean illumination outside the target minus inside. The number
  that decides whether the picture reads at all: a result blurred to uniform
  grey scores a respectable IoU and a contrast near zero.
- **softIou**, **coverage**, **precision** — the usual, continuous so partial
  shadow counts partially.
- **tellTale** — how much of the shadow the footprints sit on top of. Low means
  you cannot read the picture off the unlit object.
- **filament** — walls plus sparse infill, not enclosed volume, which overstates
  a hollow print by three to five times.

---

## 6. The face-on silhouette, and its limit

`B` is only partly reachable, and the reason is worth stating.

A stone standing on the board casts its own footprint at `m = 1`, so its shadow
*begins* at its own position. The base must therefore start at its run's inner
radius — there is no choice about where it sits. The only freedom left is its
thickness.

So structural stones cannot be moved into an arbitrary silhouette. What `B` can
do is be *filled*: any stone whose sweep lands inside already-dark area costs the
picture nothing, so extra stones can be added wherever `B` wants them. The tool
reports both `silhouetteFill` and `silhouetteContainment` honestly rather than
implying more.

This is a direct trade against §1. Floating tiles on pegs could slide anywhere
along their radial and so could satisfy `B` much better; they were dropped
because they looked wrong and covered the picture worse.

---

## 7. Outputs

**Preview** — a 3D view (stones lit by the bulb with real inter-piece shadows,
bulb at true diameter, board carrying the soft-shadow render) and a flat
photoreal shadow render.

**Build kit** —

| file | what it is |
|---|---|
| `plate-N.stl` | stones nested on print plates, each sitting flat on the bed |
| `template.svg` | **1:1 placement template** — glue each stone onto its own outline |
| `assembly.json` | the full parametric description |
| `assembly.md` | bill of materials and ordered build steps |

The template is what makes the whole thing buildable: without exact positions, a
scatter of forty stones cannot be assembled at all.

---

## 8. UI

Five controls: black threshold, wall size, bulb diameter, Pieces (few↔many),
Look (faithful↔abstract). Plus Shuffle. Gap, blur budget, bulb height and the
accurate-preview toggle sit behind Advanced.

Solving runs in a web worker; requests are numbered so a superseded result
cannot land on top of a newer one.

---

## 9. What was tried and rejected

Kept because each was measured, and because the reasons are not obvious.

**Voxel loft-carving over wall-anchored pillars** (the original implementation,
preserved at the `Baseline` commit). Point-light only; carving from the top made
the result a heightmap that could lower a column but never raise one; no middle
setting existed between 57 loose slivers and one solid 228 cm³ pyramid.

**Flat tiles floating on perpendicular pegs.** Analytic and smooth, but the
shadow was seamed where tiles met, and the pegs looked spindly. Solids beat it
by 12–16 points of IoU with half the pieces.

**Predicting the gap's shadow cost from patch geometry.** Pinned every tile to
minimum height, cost 6–12 points of IoU. It revealed something useful: blur is
what closes the seams between pieces, so driving `m` down hurts coverage.

**Grading tile size by distance-to-edge.** Cost 10–15 points on four targets.
Distance-to-edge is small at *every* boundary, so it shrinks the rim pieces that
define the silhouette.

**Profiling the tops of the stones.** A stone's top is flat, so the outer edge
of its shadow is a single arc while the picture's boundary curves across its
angular span. Shaping the top — `h(θ) = Lz·(1 − r_outer/r₁(θ))` — would make that
edge follow the boundary exactly. Sound, and measured to be worth only 2–3
points: a fine angular decomposition is the limiting case of a profiled top, and
it does not help (82 % against 80 % once its extra gaps are discounted).

The measurement that settles it locates the loss by depth into the picture:

| depth from the edge | target area | unshadowed |
|---|---|---|
| 0–5 mm | 1184 px | **45 %** |
| 5–10 mm | 1534 px | 30 % |
| 10–20 mm | 2248 px | 21 % |
| 20–40 mm | 3318 px | 5 % |
| 40 mm+ | 4144 px | 6 % |

Almost all of it is a soft band around the rim, and that band is the penumbra.

**Overshooting the boundary to centre the penumbra.** Following from the above:
put the *soft* edge on the picture's boundary rather than the hard one, by
aiming each stone half a penumbra past it. It backfires badly — cat 79 % → 69 %,
heart 82 % → 74 % — because reach and blur are the same parameter. A stone
cannot be sent further without being made taller, and a taller stone blurs
everything it casts, opening the seams between neighbours faster than the rim is
recovered.

Which means the soft rim is close to irreducible at this bulb size. It is the
constraint from §2 arriving in its final form: with a 25 mm bulb the picture's
edge is soft, and no arrangement of material changes that.

**Greedy scattered pebbles instead of polar sectors** (twice, on
`experiment/scattered-pebbles`). Produces a genuinely scatter-like object with no
radial structure — and a wall showing a field of dots rather than a silhouette.
Sizing stones from the picture's local width fixed the spill (precision 80 % →
95 %) but not the core problem: cat 72 % IoU vs 82 %, tellTale 80 % vs 42 %,
1100 ms vs 60 ms.

The reason looks structural. Covering a solid region with radial sweeps is a
polar tiling problem; an equiaxed stone's sweep is a wedge that widens as it
travels, so it either spills sideways or stays flat. Wedges are what the geometry
wants, and a field of wedges facing a bulb is a rosette. **The radial look is the
target's own polar structure showing through, not an artefact of the
decomposition.**

---

## 10. Stack

Vite + React + TypeScript (strict), Three.js, Vitest. ESLint
`strict-type-checked` + `stylistic-type-checked`, Prettier.
`npm run check` → `typecheck && lint && test && build`.
`npm run render` writes diagnostic PNGs to `tools/out/`.

> Note: run `npm run check` with the dev server stopped. Its WebGL render loop
> starves the test workers badly enough to turn a 5-second suite into a
> 143-second one and trip timeouts.
