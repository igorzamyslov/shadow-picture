# shadow-picture

Browser tool that turns a black-and-white image into a 3D-printable cluster of
wall-anchored pillars whose collective shadow matches the picture. Everything
runs client-side.

See [`CONCEPT.md`](./CONCEPT.md) for the geometry and algorithm.

## Quick start

```sh
npm install
npm run dev            # http://localhost:5173
```

## Scripts

| Command             | What it does                                  |
| ------------------- | --------------------------------------------- |
| `npm run dev`       | Vite dev server                               |
| `npm run build`     | Type-check + production bundle in `dist/`     |
| `npm run typecheck` | `tsc --noEmit`                                |
| `npm run lint`      | ESLint (strict + stylistic, type-checked)     |
| `npm run test`      | Vitest unit tests                             |
| `npm run check`     | typecheck → lint → test → build (run them all)|

## Using the tool

1. Drop a black-and-white **shadow image**. Black = where shadow should fall.
2. *(Optional)* drop a **boundary image** that constrains where pillars are
   allowed.
3. Tune four sliders:
   - **Wall size** — how large the white back wall is in mm. Bigger walls give
     the shadow more room to fan out around the bulb.
   - **Light X / Y** — bulb position on the wall plane.
   - **Light height** — auto by default (sits just above the tallest pillar);
     untick *Auto height* to drive manually.
   - **Threshold** — luminance cutoff that turns the input image into black /
     white before generation.
4. *(Optional)* tune **Precision** to trade off shadow accuracy against
   material. Higher detail = more pillars = sharper shadow but more volume.
5. Toggle **Show on wall** layers to see the target shadow (dark grey), the
   actual simulated shadow (blue), and/or the boundary (yellow) projected
   directly onto the wall in the 3D viewer.
6. Hit **Export STL** to download a binary `.stl`. The first 80 bytes carry
   `shadow-picture pillars Lz=…mm(auto) Lxy=(…,…) W=…x… zmax=…` so you know
   the geometry to recreate physically.

## Layout

```
src/
├── lib/                 Pure logic — fully unit-tested
│   ├── image.ts         RGBA → binary mask, sampling, aspect helpers
│   ├── geometry.ts      Scene config, projection, voxel coordinates
│   ├── voxels.ts        Wall-pillar generator + shadow simulation
│   ├── mesh.ts          Voxel grid → surface triangle mesh
│   ├── stl.ts           ASCII + binary STL emitters
│   ├── random.ts        Mulberry32 seeded RNG
│   ├── imageLoader.ts   File → RasterImage (browser-only)
│   └── *.test.ts        Vitest specs
└── components/          React UI
    ├── ImageDrop.tsx
    ├── SceneControls.tsx
    └── Viewer3D.tsx     Three.js scene, render loop, wall-overlay textures
```
