# shadow-picture

Turns a picture into a buildable wall piece: small 3D-printed solids standing on
a backboard, lit by one bulb, whose collective shadow forms the picture. Runs
entirely in the browser.

Two things make it different from the usual shadow-art generator:

- **The bulb has a size.** A real 25 mm bulb blurs a shadow edge by
  `2·R·(m − 1)` mm, which at typical magnifications is tens of millimetres. The
  preview shows that blur, the solver optimises against it, and the readout
  states the limits it cannot get around.
- **The output is a build kit**, not a mesh. Stones nested on print plates, a
  1:1 placement template to glue them onto, a manifest and a build guide.

See [`CONCEPT.md`](./CONCEPT.md) for the geometry, the physics, and §9 for
everything that was tried and rejected along the way, with the measurements.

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
| `npm run check`     | typecheck → lint → test → build (stop the dev server first) |
| `npm run render`    | Solve a few sample targets, write PNGs to `tools/out/` |
| `npm run test`      | Vitest                                          |

## Using it

1. **Target picture** — the shadow you want. Dark = shadow.
2. **Face-on silhouette** *(optional)* — a shape the unlit cluster should fill.
   Only partly reachable; see CONCEPT.md §6 for why.
3. **Bulb diameter** is the control that matters most. It sets the blur floor
   and therefore how much magnification — and so how little material — you can
   get away with.
4. **Pieces** (few↔many) and **Look** (faithful↔abstract). Look is the
   interesting one: faithful lays the picture out almost flat on the board,
   sharp and cheap and giving itself away; abstract lifts it into tall stones
   near the bulb that tell you nothing.
5. **Download build kit** for `plate-*.stl`, `template.svg`, `assembly.json`,
   `assembly.md`.

### What the readout is telling you

- **Contrast** is the number that decides whether the picture reads at all. A
  heavily blurred result can score a respectable IoU while being invisible;
  contrast catches that.
- **Gives away** is how much of the shadow the unlit object sits on top of.
  Low means you cannot read the picture off it, which is the point of building
  it this way.
- **Magnification band** is the usable range of piece heights. A bigger bulb
  squeezes it toward 1, which means wider bases and more filament.

## Layout

```
src/
├── core/                Pure geometry and physics, fully unit-tested
│   ├── types.ts         Piece, Assembly, SceneConfig
│   ├── scene.ts         Magnification, penumbra, feasible bands
│   ├── polygon.ts       Ring maths: area, clipping tests, smoothing, hulls
│   ├── raster.ts        Masks, grids, distance transforms, disc convolution
│   ├── polar.ts         Target → annular sectors about the bulb axis
│   ├── shadow.ts        Soft-shadow simulation, two paths that must agree
│   ├── solve.ts         Sectors → stones: choosing each one's size and height
│   └── mesh.ts          Extrusion with chamfers, cylinders, triangulation
├── export/              Print plates, placement template, manifest, build guide
├── worker/              Solving off the main thread
├── ui/                  React components
└── io/                  STL encoding, image loading
tools/                   Diagnostic renderer (`npm run render`)
```
