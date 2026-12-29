# Changelog

What changed in Shadow Picture, version by version, for the people who use it. Newest first.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/): each version lists
what was Added, Changed, Fixed and Removed. Each version is also a release on GitHub with the same
notes.

New entries go under "Unreleased" until a version is cut.

## [Unreleased]

## [0.3.0] - 2026-12-29

### Added

- **Largest silhouette size**, under "More options" once you add a silhouette. Type how large it may be
  along its longer side, or leave it empty and the app chooses. If the bulb needs a larger one to hide
  behind, or the limit may cost the match, a note says so and offers a change.
- **Where the lamp goes in the silhouette**, beside its place in the picture. Choose "Fixed place" and
  the lamp is marked where the app had put it.
- **The size of the silhouette** is said beside the number of blocks.
- **A word on soft edges**, when the shadow's edge is wide for the size of the picture.

### Changed

- **A better best spot.** The app now looks at the shadow more as a person does. It no longer leaves one
  part of the picture, such as a head, washed out while another is crisp, and it prefers the middle of a
  silhouette that is alike left and right. Between equals it takes the one with less filament. With a silhouette
  this can take a few seconds longer.
- **Place the lamp on the image itself.** With "Fixed place", "More options" shows the picture in black
  and white with the lamp marked on it: click it, drag the lamp, or type the place. The silhouette has
  the same. Where the bulb cannot hide, the lamp takes the nearest place where it can. A place is typed
  in percent from the middle; in the picture a distance does as well, like 40 mm. Clicking the 3D view
  or the flat view no longer moves the lamp.
- When a silhouette leaves parts of the outline out of reach and you fixed the lamp's place, the note
  offers the best spot.
- Kits keep the two new settings. Kits and settings from before still open, with the same size, fitting
  and fixed lamp. Where the app chooses a place, it may choose another than before, and so cut
  other blocks: to print more of a kit you have started, use the files in it.

## [0.2.0] - 2026-12-29

### Added

- **Measure your lamp.** Download a small gauge by itself, print it and stand it anywhere beside the
  lit lamp. Read three numbers off it, type them in, and the app sets how high the light is. One gauge fits every light from 3 to 25 cm
  and prints on a bed of 180 mm. You need no ruler and need not know where the middle of the lamp is. Numbers that do not go
  together, such as a spot read from the wrong line, are refused, with what to read again.
- **A ring for wide fittings.** For a fitting over 30 mm the kit has a flat ring that goes round it with
  the lamp in place, in two halves, or in more parts where the bed is small. With the gauge it finds
  the middle of the light, and every block is then measured from the ring, not from a point under
  the fitting.
- **A check of the finished shadow.** The guide says how wide and high the shadow should be, and what
  to change first when it is not.
- **Blocks that are in their places already.** The kit prints the blocks standing on a thin base. On
  a small printer the base comes in sections with tongues and pockets, and arrows that go to the two
  lines through the lamp.
- **Stencils**, if you want no base: numbered frames with a hole for every block. Glue the blocks
  through them and lift them off.
- **How to place the blocks** under "More options" chooses between a base, stencils and paper. The
  paper template and the table stay in every kit. Where a base or stencils cannot be printed or
  would come in too many sections, the app says why and the kit is the paper one.
- **Which bulb to use**, beside the lamp's fitting, with what to do for one wider than 57 mm.
- **Your printer in plain view.** Choose it from a list by name, or type the size of another bed. The
  download shows it once more, and says to print the gauge first while the light is not measured.

### Changed

- **Far fewer questions.** The page asks for the picture, its longer side, the width of the lamp's
  fitting and your printer, and offers to add a silhouette. "More options" keeps what some pictures
  and lamps need. The height of the light is under "Measure your lamp".
- **No more choosing between a board, a wall and a ceiling.** One guide covers all three. The width of
  the fitting counts on a board too, where the hole was always 30 mm.
- **The lamp stays where it is** once you have measured or typed the height of the light, so a hole you
  have cut stays right. "Best spot" under "More options" lets it move again.
- **"Best spot" is the best spot.** The app now tries several places for the lamp and keeps the one
  whose shadow matches best. Before, with a silhouette, it could pick one that left a part of the
  picture lit, though another place would have shadowed it. A picture that is hard to match takes a
  moment longer.
- **How close the blocks stand** follows from the size. Big pictures take less filament for it.
- **Another try by itself** when a block comes out that cannot be printed, or when a part of the
  picture gets none, in place of "Shuffle the blocks".
- **The printer starts at 180 × 180 × 180 mm**, not 220 × 220 × 250 mm. One you chose before is kept,
  but for that old default.
- **A smaller kit.** The template covers the part of the picture that has blocks. Its paper, A4 or
  Letter, goes by your browser's region.
- The guide for a small picture round a big fitting starts with the paper template, and its table
  also has the distances from the ring.
- Kits and settings from before still open. Where the blocks may differ from the ones in the kit, the
  app says so.

### Removed

- The controls for the gap, the shape of the blocks, how far they spread, the bulb's glow and the
  picture's margins; the size buttons, the small examples beside your picture, "Details",
  "Reset all" and the choice of light or dark, which follows your system.
- From the kit: the plain-text guide, the template on one sheet, the separate plate maps, the table as a
  spreadsheet and the file of figures for programs. The guide has the maps and the table.
- The old gauge, a single post that needed a measured distance from the lamp. Kits made with it
  still open.

## [0.1.5] - 2026-12-28

### Changed

- **New examples.** Six drawn pictures take the place of the old head: a portrait, a cat, a hare, a
  songbird, a tree and a horse. In three of them the blocks form a picture too: a heart, a moon and
  an apple. They stand as a gallery on the first visit and as a row of small pictures beside your
  own. Kits made from the old examples still open.

## [0.1.0] - 2026-12-24

The first public version.

### Added

- **A picture from a shadow.** Drop or paste a picture, or start from an example, and get a set of
  3D-printable blocks to fix round a bare bulb. Lit, their shadow draws the picture.
- **From 15 cm to 10 m.** Type the size in mm, cm, m, feet or inches, or press a common one. The
  height of the light and the gap between the blocks follow the size until you set your own.
- **A board, a wall or a ceiling.** Say where the picture goes: a board with a hole for the lamp, or
  a wall or ceiling with a lamp fitting, which the blocks keep clear of.
- **A second picture for the blocks.** Give a silhouette as well, and the blocks themselves fill
  that shape while their shadow still draws the first picture.
- **Pictures prepared for you.** The app finds what counts as dark, inverts a light shape on a dark
  ground and cuts wide empty margins off. Each of these can be changed. A picture of one plain
  colour, of specks or of very few pixels is said to be one.
- **Made for your printer.** Set the size of its bed and its print height, and no block is bigger. A
  design takes 1500 blocks at the most; past that the app says what would need fewer.
- **Lamp on, lamp off, flat.** The 3D view shows the blocks unlit or with the soft shadow a real bulb
  gives. The flat view shows the shadow straight on and marks where it is wrong, and works without
  3D graphics.
- **Plain answers.** The status says how closely the shadow matches the picture. Notes under the view
  name what is in the way, most of them with a button that puts it right.
- **Your lamp.** Set the bulb's glass, glow and height, and place the lamp yourself if you like. When
  a value cannot work, the app says why and offers one that does.
- **The build kit.** One download with the blocks laid out on print beds and a map of each bed, a
  full-size template on A4 or Letter pages and on one sheet, a table of every block's place, a gauge
  for the height of the light, and a guide with the steps, the accuracy they need at your size and
  the weight of each block. For a wall or a ceiling it places the blocks with a string, and a large
  job is split into batches.
- **What it takes, before you download.** Plates, filament and pages are counted first, and a big
  print comes with a smaller way to cast the same picture where there is one.
- **Open a kit again.** Drop the zip, or the project file in it, to go on where you left off. Your
  own printer stays as you set it; a note offers the one the kit was made for.
- **Undo and redo** for the pictures and every setting but the printer's.
- **Stays on your computer.** Everything runs in the browser and no picture is uploaded. Settings
  are remembered in the browser; pictures are not.
