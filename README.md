# shadow-picture

Turns a picture into a buildable wall piece: a cluster of small 3D-printed
blocks round a bare bulb that pokes up through a board. Lit, the blocks' shadow
draws the picture on the board. Unlit, they read as a heap of offcuts, or as a
tiled second picture if you give one. Runs entirely in the browser.

Each block on the outer edge has its top cut by the light cone from the bulb to
the picture's outline, so its shadow ends exactly on the outline; inner blocks
stay low. The bulb's filament is simulated in 3D, so the preview shows the real
soft edge. After placing the blocks the solver simulates that shadow and
repairs lit patches. See [`CONCEPT.md`](./CONCEPT.md) for the geometry,
measured results, limits, and the approaches that were tried and dropped.

## Quick start

```sh
npm install
npm run dev      # Vite dev server
npm run check    # typecheck, lint, test, build (stop the dev server first)
npm run render   # solve the sample pictures, print metrics, PNGs to tools/out/
npx vite-node tools/leak.ts bird   # why the picture is lit (also seeds.ts, profile.ts)
```

## Using the app

The interface shares its design system with the sibling project
boardgame-insert-generator; `src/styles/style.test.ts` and
`src/ui/copy.test.ts` hold the CSS and the wording to it.

- **Picture**: the shadow you want, dark shape on light. Drop or paste it
  anywhere, or try an example. It is shown as given and as the shadow will
  draw it; light-on-dark and transparent pictures are handled.
- **Silhouette** (optional): a second picture for the blocks themselves to
  form. With one, the app switches from scatter to mosaic mode.
- **How many blocks**: few ↔ many. **Cluster size** (without a silhouette):
  compact ↔ spread, how far the picture is shrunk about the lamp (0.45–0.70).
- **Shuffle the blocks**: a new random layout with the same settings.
- **Lamp off / Lamp on**: the 3D view unlit or lit, with the simulated soft
  shadow; picture and silhouette outlines can be overlaid.
- **More options**: black threshold and invert, board size, gap, block shape
  (shards or masonry), lamp height, glass, glow size, lamp position, lamp
  height measured with the gnomon, appearance. Settings are kept in the
  browser; pictures are not.
- **Download**: the whole build kit as one zip.

## The build kit

| file                         | what it is                                                                                                                                        |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `plate-N.stl`, `plate-N.svg` | parts nested on 220 mm print beds, base down, no supports; map of ids on each bed                                                                 |
| `template.svg`               | 1:1 board template: footprints with ids, lamp hole, gnomon outline, scale bar. Print at 100 %, mark the board through it, glue parts to the board |
| `gnomon.stl`                 | calibration post: stand it 40 mm from the lamp axis, measure its shadow tip, enter it under More options to set the lamp height                   |
| `assembly.json`              | full manifest                                                                                                                                     |
| `assembly.md`                | bill of materials, step-by-step build, tolerances                                                                                                 |

Each part has a small groove on the side that faces the lamp, matched by a tick
on the template, so it cannot be glued the wrong way round. Print in opaque
filament with at least 3 walls.

## The bulb

A **clear** (not frosted) bulb with a **compact, short filament** and a
**crown-silvered (mirrored) top**, in an E14 holder (30 mm hole). The defaults
assume a 45 mm glass and an emitter about 8 mm wide by 4 mm tall, centred 40 mm
above the board; change them under More options if yours differs. Avoid long LED
filament strips: they smear the picture. The lamp height matters most: set it
to ± 1 mm, using the gnomon.
