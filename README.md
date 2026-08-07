# shadow-picture

Turns a picture into a buildable wall piece: small 3D-printed tiles standing off
a backboard on pegs, lit by one bulb, whose collective shadow forms the picture.
Runs entirely in the browser.

Two things make it different from the usual shadow-art generator:

- **The bulb has a size.** A real 25 mm bulb blurs a shadow edge by
  `2·R·(m − 1)` mm, which at typical magnifications is tens of millimetres. The
  preview shows that blur, the solver optimises against it, and the readout
  states the limits it cannot get around.
- **The output is a build kit**, not a mesh. Tiles nested on a print plate, a
  1:1 drilling template for the board, a manifest and a build guide.

See [`CONCEPT.md`](./CONCEPT.md) for the geometry, the physics, and why the
earlier voxel implementation was replaced.

## Quick start

```sh
npm install
npm run dev
```

Drop a picture on the left. Dark areas become shadow.

## Scripts

| Command             | What it does                                    |
| ------------------- | ----------------------------------------------- |
| `npm run dev`       | Vite dev server                                 |
| `npm run check`     | typecheck → lint → test → build                 |
| `npm run render`    | Solve a few sample targets, write PNGs to `tools/out/` |
| `npm run test`      | Vitest                                          |

## Using it

1. **Target picture** — the shadow you want. Dark = shadow.
2. **Face-on silhouette** *(optional)* — a shape the unlit tile cluster should
   fill. Tiles whose shadow lands inside already-dark area are free, and that
   slack is what gets spent filling it.
3. **Bulb diameter** is the control that matters most. It sets the blur floor
   and therefore how much magnification — and so how little material — you can
   get away with.
4. **Tile count** and **gap** are aesthetic. The gap is real millimetres between
   physical pieces; it costs shadow, and the readout shows how much.
5. **Download build kit** for `plate-*.stl`, `template.svg`, `assembly.json`,
   `assembly.md`.

### What the readout is telling you

- **Contrast** is the number that decides whether the picture reads at all. A
  heavily blurred result can score a respectable IoU while being invisible;
  contrast catches that.
- **Bright disc** is a hole around the bulb that no tile can shadow — the
  material would have to be inside the glass. Every reference piece has one.
- **Magnification band** is the usable range of tile heights. A bigger bulb
  squeezes it toward 1, which means bigger tiles and more filament.

## Layout

```
src/
├── core/                Pure geometry and physics, fully unit-tested
│   ├── types.ts         Tile, Standoff, Assembly, SceneConfig
│   ├── scene.ts         Magnification, penumbra, feasible bands
│   ├── polygon.ts       Ring maths: area, clipping tests, smoothing, hulls
│   ├── raster.ts        Masks, grids, distance transforms, disc convolution
│   ├── contour.ts       Marching squares → smooth world-space rings
│   ├── decompose.ts     Target → organic patches (Lloyd-relaxed Voronoi)
│   ├── shadow.ts        Soft-shadow simulation, two paths that must agree
│   ├── solve.ts         Patch → tile: choosing each one's height
│   ├── fill.ts          Spending free shadow on the face-on silhouette
│   └── mesh.ts          Extrusion with chamfers, cylinders, triangulation
├── export/              Print plates, drilling template, manifest, build guide
├── worker/              Solving off the main thread
├── ui/                  React components
└── io/                  STL encoding, image loading
tools/                   Diagnostic renderer (`npm run render`)
```
