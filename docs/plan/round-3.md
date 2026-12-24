# Round 3 plan

Source: four audits run on `improve/round-3` (solver, UI, tests and tooling, odd inputs) plus one
user requirement: **big installs must work** (for example a picture on a ceiling, several metres
across). Nothing may limit size without a physical reason.

Line numbers below are from commit `496f726`; marked `~` when approximate.

## Goals

1. No input the UI accepts may end in "Something went wrong". Every failure names its cause and
   offers a fix.
2. Any size from 150 mm to 10 m solves in a time close to the 400 mm case and yields parts that fit
   the user's printer.
3. A user's own photo gets a usable black-and-white picture without hunting for a threshold.
4. The downloaded kit can be built by a first-timer and recreated later.
5. Shadow quality on thin features improves; reported numbers are honest (means over seeds).
6. Tests guard the features that matter and run in about half the time.
7. The repository is public on GitHub with README, CI, Pages deploy and releases, like
   `boardgame-insert-generator`.

## Shared contracts (fixed, so workstreams can run in parallel)

- `Settings` gains `bedWidthMm`, `bedDepthMm`, `bedHeightMm` (defaults 220, 220, 250) and
  `paper: 'a4' | 'letter'` (default `a4`). `threshold` becomes `number | 'auto'` (default `'auto'`),
  stored per picture, not shared with the silhouette.
- `SolveOptions` gains `maxPieceMm?: { width: number; depth: number; height: number }` (the usable
  bed). When set, no piece's bounding box or height may exceed it; the solver uses more pieces.
- `solve` picks its own raster pitches from the board when the caller gives none:
  `solver = max(0.5, long/800)`, `metrics = max(1, long/400)`, lamp search lattice
  `max(2, long/200)`, print mesh pitch `max(1, long/400)` mm (`long` = longer board side).
- `Assembly` gains `status: 'ok' | 'unsuitable' | 'not-scorable'` with a machine-readable
  `reasons: SolveReason[]` (`{ code, ...numbers }`), and `shadow` (the simulated field the metrics
  used) so the worker does not simulate twice. Human wording stays in `src/ui/summary.ts`.
- Core exports `sceneProblems(scene): SceneProblem[]` with codes and the numbers needed for a fix
  (for example `{ code: 'lamp-too-low', minHeightMm }`, rounded up to a value that passes), and
  `clusterRange(scene, pictureRadiusMm): { min, max }` and
  `suggestLampHeight(boardLongMm, bedHeightMm): number`.
- `buildKit(assembly, { bed, paper, project })`; `project` is `{ settings, seed, pictures }` and is
  written to the zip as `project.json` (pictures as data URLs). The app can open it again.
- UI limits: picture size 150–10 000 mm; lamp height 12–2000 mm; glass 10–300 mm. Fields accept
  `mm`, `cm`, `m` suffixes and show metres above 1000 mm.

## Workstream A — solver (`src/core/**`, `src/worker/**`, `tools/**`)

A1. Correctness and quality at the normal size

- Scene validation: add `MIN_PIECE_HEIGHT_MM` to the minimum lamp height (`scene.ts:61`); blocks sat
  closer than 6 mm to the glass at lamp 24.3–25.5 mm with nothing reported. Export `sceneProblems`.
- Scatter: use exact `pieceMaxHeight` when accepting chips (`scatter.ts:470`) and run
  `buildRuleViolations` on the final scatter output as mosaic does; report, never ship silently.
- Picture filter 0.35× → 0.25× penumbra (`solve.ts:117`). Do not go to 0.15× globally (a 12-point
  star went from 1.3 % to 7 % lit). Add the star as a regression fixture.
- Repair budget 16 → 60 trials, 14 → 40 rounds (`scatter.ts:149`), bounded by a time budget.
- Stray count must respect the piece budget (`scatter.ts:957`; a 20 mm checkerboard gave 231 pieces
  against a 60 maximum); report what was dropped.
- Metrics: when the cluster zone swallows the picture (`metrics.ts:86`, `:161`) return
  `not-scorable` instead of 0 % or an empty 100 %. Expose `innerLeak`.
- Simulator: size the ray table from the picture's extent, not the solids' (`simulate.ts:114`,
  `:261-264`), so the ledger agrees with a fresh render.
- Return the shadow field from `solve`; the worker reuses it (`solve.worker.ts:52`, saves ~140 ms).
- Mosaic: count silhouette area cropped by the board as overhang; add reason
  `silhouette-too-thin` (`mosaic.ts:~279`).
- Structured reasons for hopeless pictures (6 mm stripes: 97.8 % lit; 25 mm disc: 0 pieces), for a
  glow that is large against the lamp height, and for a lamp height that puts the picture out of
  reach (name the height and a workable range).
- Optional, only if measured gain holds inside the time budget: multi-start strays (8 geometry-only
  starts) and best-of-3 seeds selected by lit area, sharing lamp, filter and profile.
- Speed: skip solids that cannot touch the band and run the first pass at half resolution
  (`simulate.ts:63`); incremental distance transform in inner fill (`scatter.ts:1031`); cache hulls
  in `localWidthExcess`; reject too-tall rim candidates before rasterising (`scatter.ts:697`).
  Targets: scatter ≤ 350 ms, mosaic ≤ 650 ms at 400 mm.

A2. Any size

- Scale-aware pitches as in the contracts. Target: a 1200 mm solve ≤ 1.5 s, 5 m ≤ 3 s, kit ≤ 15 MB.
- `maxPieceMm`: cap rim chips, inner pieces and mosaic tiles to the bed; cap height to
  `min(Lz − 8, bed height)`; the "how many" dial stays relative, the count grows with size.
- `clusterRange`: on a big picture the bulb's blur is relatively small, so the cluster may be far
  more compact than 0.45; derive the lower bound from penumbra against picture size and from block
  height against the bed.
- `suggestLampHeight`.
- Tests at 150, 400, 1200, 3000 and 6000 mm: time bound, rule violations, every piece fits the bed.

A3. Maintenance

- Split `scatter.ts` (1620 lines) into cover, strays, fill, repair; split `renderShadow`,
  `solveMosaic`, `repairEdits`. Guard with assembly hashes taken before the split.
- Remove unused exports and `tools/dbg.ts`. `tools/seeds.ts` reports mean ± sd over 8 seeds.

## Workstream B — kit (`src/export/**`, `src/io/zip.ts`)

- Groove: give `straightEdgeMark` (`parts.ts:159`) the containment check `bridgedMark` has, plus at
  least 0.8 mm of wall behind the tip; otherwise try the next edge. One part in ~8000 was not
  watertight.
- Guide: calibrate first (print the gnomon, cut the hole, measure the lamp, set the height in the
  app), then print the blocks. Write it in the app's words ("blocks", no "penumbra", "star-shaped",
  "infeasible bins", "IoU"); ship it as printable `guide.html` plus `guide.md`; diagnostics only in
  `assembly.json`. Extend `copy.test.ts` rules to `src/export`.
- Placement for big installs: a table of every block by angle and distance from the lamp, and
  instructions for marking a ceiling with a string from the lamp, as an alternative to the template.
- Template: besides the 1:1 SVG, a tiled PDF (`template.pdf`, A4 or Letter, overlap and alignment
  marks, page grid index, row/column labels) written without dependencies.
- Bed from options; a part that cannot fit is a reported problem, not a line in the guide.
- `project.json` in the zip; the kit records seed and all settings.
- Tests: unzip the real kit bytes and check every STL is watertight; CRC against `node:zlib`;
  groove never opens a mesh over many seeds; PDF structure parses.

## Workstream C — app (`src/App.tsx`, `src/ui/**`, `src/styles/**`, `src/io/imageLoader.ts`)

C1. Bugs

- Cross-check lamp fields with `sceneProblems`; show the needed value and a one-click fix; never
  persist a scene that cannot solve. Range-check stored settings (`persist.ts:38`).
- Clear `error` on a new request (`App.tsx:488-516`, `useSolver.ts:97`); respawn the worker when its
  script failed to load (`useSolver.ts:65`); number picture loads so the last drop wins
  (`App.tsx:349`); compute the "use a … mm board" fix from the result's own size (`App.tsx:452`).
- Notes go under the view, first three then "Show all"; merge repeated notes (`Stage.tsx:71`).
- Canvas `touch-action: pan-y` on phones (`viewerEngine.ts:173`).
- "at most" → "within Y for 95 % of it" (`summary.ts:197`). Silhouette failures name the silhouette
  (`summary.ts:269`). Manual-lamp wording (`noLampRoom`). Lamp position fields get ranges
  (`Controls.tsx:512-527`).
- Focus returns to a sensible control after every action that removes the focused one; kit failure
  is an alert (`Notice.tsx:33`).
- Images: use alpha only when the opaque pixels are nearly one tone; rasterise SVG at ≥ 512 px;
  keep the original for the "As given" thumbnail; note tiny bitmaps.

C2. Features

- Picture preparation: automatic threshold (Otsu) per picture, a live slider directly under the
  thumbnails, automatic trim of empty margins with a way back.
- Size is a first-class control in the rail ("Picture size"), with units, no artificial cap, lamp
  height suggestion as a note with a fix, and cluster slider range from `clusterRange`.
- Printer: bed size under "More options" with common presets; plate count shown; paper size.
- Open a `project.json` ("Open kit file"); header Undo/Redo with shortcuts.
- Flat view: the shadow straight on with leaks and spill marked; also the fallback without WebGL.
- Headline context: light between the blocks near the lamp is normal.
- Download summary before saving: plates, bed, filament, template pages.
- Load the 3D viewer lazily (entry 775 kB → ~250 kB).
- Phone: controls reachable while the view is visible.

C3. Tests

- happy-dom tests of `App` with a stub worker and a mocked viewer: example → solve → download;
  superseded solve; error → retry; stale download blocked. Worker round trip. `imageLoader` cases.

## Workstream D — tests and tooling

- Guard the repair pass: bird wing ≥ 0.90 dark and lit ≤ 1.5 % at default pitch; tighten head to
  IoU ≥ 0.96, p95 ≤ 2 mm; replace the three tests that cannot fail.
- Suite speed (15 s → ~7 s): count-then-assert in `simulate.test.ts:71`; shared solves in
  `beforeAll`; 1 mm solver pitch for invariant tests only; split `mesh.test.ts`.
- Coverage over all of `src` with thresholds; `prettier --check` in `npm run check`; format once.
- `npm audit fix`; then majors (vite, vitest, happy-dom, three, eslint) one at a time.
- Vite `base` for a sub-path deploy; ship font licences.
- Fix `CONCEPT.md` (filter factor, tilt share, the "3 % floor", results as means over 8 seeds).

## Workstream E — repository

- LICENSE, README in the reference's shape, CHANGELOG, `CLAUDE.md`, Renovate.
- `.github/workflows`: `ci.yml` (`npm run check`), `deploy.yml` (Pages), `release.yml`.
- Remove `docs/redesign/reference` photos from history before the first push; keep them on disk,
  git-ignored.
- Create `igorzamyslov/shadow-picture` (public), push, enable Pages, confirm CI and the live site.

## Order

1. Wave 1, in parallel: A1, B, C1 + C3 (disjoint files).
2. Wave 2: A2 + A3, then C2 on top of A2 and B.
3. Wave 3: D, independent review of everything, fixes, full check, browser pass, stress harness.
4. Wave 4: E.
