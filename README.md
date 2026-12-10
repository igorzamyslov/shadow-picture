# shadow-picture

Turns a picture into a buildable wall piece: a cluster of small 3D-printed
blocks round a bare bulb that pokes up through a board. Lit, the blocks' shadow
draws the picture on the board. Unlit, they read as a heap of offcuts, or as a
tiled second picture if you give one. Runs entirely in the browser.

Each block on the outer edge has its top cut by the light cone from the bulb to
the picture's outline, so its shadow ends exactly on the outline; inner blocks
stay low. The bulb's filament is simulated in 3D, so the preview shows the real
soft edge. See [`CONCEPT.md`](./CONCEPT.md) for the geometry, measured results,
limits, and the approaches that were tried and dropped.

## Quick start

```sh
npm install
npm run dev      # Vite dev server
npm run check    # typecheck, lint, test, build (stop the dev server first)
npm run render   # solve the sample pictures, print metrics, PNGs to tools/out/
```

## Using the app

- **Picture**: the shadow you want, dark shape on light. Drop a file or click
  one of the examples ("head", "head + heart").
- **Silhouette** (optional): a second picture for the blocks themselves to
  form. With one, the app switches from scatter mode to mosaic mode: the
  silhouette is fitted round the lamp and cut into tiles.
- **Pieces**: few ↔ many. Scatter: about 30–60 chips; mosaic: smaller tiles.
- **Cluster size** (scatter only): compact ↔ spread. How far the picture is
  shrunk about the lamp to form the cluster (0.45–0.70, default 0.55).
  Compact crowds the bulb; spread makes the rim taller with softer edges.
- **Shuffle**: a new random layout with the same settings.
- **Lamp off / Lamp on**: the 3D view unlit (room light) or lit (dark room,
  simulated soft shadow on the board). Picture and silhouette outlines can be
  overlaid.
- **Advanced**: board size, black threshold, lamp height, filament (emitter)
  width and height, glass diameter, lamp position (automatic or manual; click
  the board to place it), gnomon calibration, gap between pieces, tile style
  (shards or masonry).
- **Download build kit**: saves the kit files one by one.

The readout reports how well the shadow matches the picture beyond the blocks,
outline accuracy, lit gaps, coverage of detached parts, piece count, tallest
piece and filament, plus solver notes (lamp position, warnings).

## The build kit

| file                         | what it is                                                                                                                                        |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `plate-N.stl`, `plate-N.svg` | parts nested on 220 mm print beds, base down, no supports; map of ids on each bed                                                                 |
| `template.svg`               | 1:1 board template: footprints with ids, lamp hole, gnomon outline, scale bar. Print at 100 %, mark the board through it, glue parts to the board |
| `gnomon.stl`                 | calibration post: stand it 40 mm from the lamp axis, measure its shadow tip, enter it under Advanced to set the lamp height                       |
| `assembly.json`              | full manifest                                                                                                                                     |
| `assembly.md`                | bill of materials, step-by-step build, tolerances                                                                                                 |

Each part has a small groove on the side that faces the lamp, matched by a tick
on the template, so it cannot be glued the wrong way round. Print in opaque
filament with at least 3 walls.

## The bulb

A **clear** (not frosted) bulb with a **compact, short filament** and a
**crown-silvered (mirrored) top**, in an E14 holder (30 mm hole). The defaults
assume a 45 mm glass and an emitter about 8 mm wide by 4 mm tall, centred 40 mm
above the board; change them under Advanced if yours differs. Avoid long LED
filament strips: they smear the picture. The lamp height matters most: set it
to ± 1 mm, using the gnomon.
