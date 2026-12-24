# Shadow Picture

A browser app that turns a picture into 3D-printable blocks round a bulb, so that their shadow
draws the picture (Vite, TypeScript, React 19, three.js). Everything runs in the browser; the
solver runs in a Web Worker. There is no server.

## Read before changing anything

- **[README.md](README.md)**: what the app does and what the downloaded kit holds.
- **[CONCEPT.md](CONCEPT.md)**: the geometry, the measured results, the limits, and what was tried
  and dropped. Read it before touching the solver.
- **[docs/redesign/spec.md](docs/redesign/spec.md)**: the solver's design; its §12 overrides the
  rest, and where it differs from the code, `CONCEPT.md` follows the code.
- **The design rules** are the sibling project's: `docs/DESIGN.md` in
  [boardgame-insert-generator](https://github.com/igorzamyslov/boardgame-insert-generator). Read
  it before any UI or copy change.

## Layout

| Folder        | What it does                                                                      |
| ------------- | --------------------------------------------------------------------------------- |
| `src/core/`   | The solver: scene, picture, blocks, simulated shadow, metrics. No DOM, no React   |
| `src/worker/` | Runs `solve` off the main thread and bakes the lit board for the view             |
| `src/export/` | The build kit: STL plates, template, guide, placement table, manifest             |
| `src/io/`     | Reading pictures; writing STL and zip                                             |
| `src/ui/`     | The interface; `ui/kit/` holds its primitives, `summary.ts` the result's wording  |
| `src/styles/` | The CSS; colours and sizes come from `tokens.css`                                 |
| `tools/`      | Command-line solver checks (`npm run render`, `npx vite-node tools/leak.ts bird`) |
| `scripts/`    | Release tooling and the smoke test of `dist/`                                     |

## Rules that matter here

- **Style and wording are tested.** `src/styles/style.test.ts` holds the CSS to the design rules
  (colours only from tokens, contrast, breakpoints, 44 px targets); `src/ui/copy.test.ts` and
  `src/export/copy.test.ts` hold the words. What is printed is called "blocks", never tiles,
  pieces, chips or bins, and none of the solver's own vocabulary reaches the screen or the guide.
  Change a rule on purpose, in the same commit as the code; don't work around it.
- **Strict TypeScript**, `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes` included, and
  typescript-eslint's strict type-checked rules.
- **The solver is deterministic**: the same options and seed give the same blocks. No
  `Math.random` or clock in a result.
- **No request to another host**, and asset URLs stay relative (`base: './'`): Pages serves the app
  from `/shadow-picture/`. A new bundled library or font must appear in
  `third-party-licenses.txt` (`licenses.config.ts`).

## Working here

- `npm run dev` for the app, `npm test` for the tests. `npm run check` is the gate (typecheck,
  formatting, lint, tests, build, dist smoke test) and CI runs the same; run it before every commit.
- `npm run coverage` for the tests with their coverage and its thresholds (`vite.config.ts`).
- Every PR raises the version in `package.json` and adds its entry to `CHANGELOG.md` under
  "Unreleased" or under its own version (CI checks both). A push to main deploys the app, and one
  that changes the version tags it and publishes a GitHub release.
- Never add `Co-Authored-By:` or any other trailer to commit messages.
