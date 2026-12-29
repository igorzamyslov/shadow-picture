# shadow-picture

Built app: **Vite + TypeScript + React + three.js**. Turns a picture into 3D-printable blocks that
stand round one bare bulb: lit, their shadow draws the picture. It works from 150 mm on a board to
10 m across a wall or a ceiling. Everything runs in the browser and no picture is uploaded.

**Use it: <https://igorzamyslov.github.io/shadow-picture/>**

Design, geometry, measured results and the approaches that were dropped: [`CONCEPT.md`](CONCEPT.md).

Status: **preview (0.x)**: kits may not open in a later version. What changed:
[`CHANGELOG.md`](CHANGELOG.md).

![The app with an example picture: the settings on the left, and on the right the lit blocks and the shadow they cast](docs/app.jpg)

## How to use it

1. **Choose a picture**: a dark shape on a light ground works best. Drop it anywhere, paste it, or
   start from an example.
2. **Set the size and where it goes**: a board with a hole for the lamp, or a wall or ceiling that
   has a lamp fitting.
3. **Look at the shadow**, change the number of blocks or their spread, and read what the notes
   under the view suggest.
4. **Download the kit** and start with `guide.html`. Set up the lamp first: the blocks are cut for
   one exact height of the light.

You need a **clear bulb with a small glowing part** and a mirrored top, opaque filament and a 3D
printer. Bulbs with long LED strips blur the picture.

## What the app does

- **Any size up to 10 m.** Type it in mm, cm, m, feet or inches. The height of the light and the
  gap between the blocks follow the size until you set your own.
- **Board, wall or ceiling.** For a wall or a ceiling the blocks keep clear of the fitting, and the
  guide places them with a printed ring round it and a tape measure, gives the weight of each and
  says how to work in batches.
- **Measures your lamp.** Download a small gauge under "Measure your lamp", print it and stand it
  anywhere beside the lit lamp. Three numbers read off it tell how high the light is, two more how
  wide it glows. One gauge does for any light from 3 to 25 cm out, with no ruler and without
  knowing where the middle of the lamp is.
- **Puts the blocks in their places.** They come standing on a thin base, in sections that lock
  together where the bed is small. Or print stencils to glue them through, or use paper.
- **Silhouettes.** Give a second picture and the blocks themselves form it with the lamp off, while
  their shadow still draws the first.
- **Pictures are prepared for you.** The app finds what counts as dark, turns light-on-dark
  pictures round, fills in see-through ones and cuts wide margins off. Each can be changed. It says
  so when a picture is one plain colour or comes out as specks.
- **A true preview.** The bulb's glow is simulated, so the 3D view shows the real soft edge, and the
  status says how much of the picture the shadow matches. There is also a flat view of the shadow
  straight on, which needs no 3D graphics.
- **Honest about the job.** Filament and plates are counted before you download, and a big print
  comes with a smaller way to cast the same picture where there is one.
- **Undo and redo** cover the pictures and every setting.
- **Open a kit again.** Drop the zip, or its `project.json`, to go on where you left off. Your own
  printer's size stays as you set it.
- Settings are kept in the browser. Pictures are not.

## What is in the kit

| File                         | What it is                                                                   |
| ---------------------------- | ---------------------------------------------------------------------------- |
| `guide.html`, `guide.md`     | The build, step by step, with maps and a table of where every block goes     |
| `lamp-gauge.stl`             | A small gauge that measures the lamp, for a light 3 to 25 cm out             |
| `centre-ring-N.stl`          | Wall or ceiling: a ring round the fitting that finds the middle of the light |
| `plate-N.stl`, `plate-N.svg` | The blocks laid out on print beds, no supports; which block is which on each |
| `base-N.stl`                 | The blocks on a thin base, in sections that fit the bed (in place of plates) |
| `stencil-N.stl`              | If you choose stencils: frames with a hole for every block, to lift off      |
| `template.pdf`               | The places of the blocks at full size, on A4 or Letter pages                 |
| `template.svg`               | The same on one sheet                                                        |
| `placement.csv`              | Angle, distance, plate and weight of every block                             |
| `project.json`               | The pictures and settings, to open the kit in the app again                  |
| `assembly.json`              | Every figure behind the kit, for programs                                    |

Each block has a small groove on the side that faces the lamp, so that it cannot go in the wrong
way round.

## Development

Needs Node 26.13 or newer.

```bash
npm ci
npm run dev        # dev server
npm test           # vitest run
npm run check      # typecheck, formatting, lint, test, build and smoke test (what CI runs)
npm run build      # typecheck, vite build → dist/, smoke test of dist/
npm run preview    # serve the production build
npm run render     # solve the sample pictures, print figures, PNGs to tools/out/
npm run format     # prettier
```

| Folder        | What it does                                                                                              |
| ------------- | --------------------------------------------------------------------------------------------------------- |
| `src/core/`   | The solver: picture → blocks, their shapes, the simulated shadow, the reasons when it falls short. No DOM |
| `src/worker/` | Runs the solver off the main thread                                                                       |
| `src/export/` | The kit: plates, template, maps, table, guide. Loaded when first needed                                   |
| `src/io/`     | Reading pictures, writing STL and zip                                                                     |
| `src/ui/`     | The controls, the stage, the 3D and flat views, settings, undo, words                                     |
| `src/styles/` | Tokens, components, layout; `style.test.ts` holds the design rules                                        |
| `tools/`      | Command-line helpers for looking into the solver                                                          |

**Data flow.** The pictures and the design are one value with one undo history; the printer is kept
apart, because it belongs to the person and not to the project. A change waits a moment, goes to the
worker, and the result comes back with its simulated shadow. A result whose inputs have changed
since is never exported.

The look is shared with
[boardgame-insert-generator](https://github.com/igorzamyslov/boardgame-insert-generator).
`src/styles/style.test.ts`, `src/ui/copy.test.ts` and `src/export/copy.test.ts` hold the CSS and the
wording to it.

## Publishing

Every push to `main` builds and publishes to GitHub Pages (`.github/workflows/deploy.yml`). The
build uses relative URLs, so it works under any subpath. A pull request to `main` must raise
`version` in `package.json` and add to `CHANGELOG.md`; a push that changes the version tags it and
makes a release with those notes (`.github/workflows/release.yml`).

## Licence

[PolyForm Noncommercial 1.0.0](LICENSE): free for any noncommercial use.
