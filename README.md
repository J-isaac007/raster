<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/logo-dark.svg" />
    <img src="docs/logo-light.svg" alt="Raster" height="72" />
  </picture>
</h1>

<p align="center"><strong>A free, open source pixel art editor.</strong></p>

<p align="center">
  <a href="https://github.com/J-isaac007/raster/releases/latest"><strong>Download for Windows</strong></a> ·
  <a href="docs/install.md">Install guide</a> ·
  <a href="docs/privacy.md">Privacy</a>
</p>

Raster is a fast, focused desktop editor for sprites, icons and game art. It
works offline, needs no account, and keeps your work on your machine.

[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

## Features

- **Drawing tools**: pencil, eraser, shade, flood fill, dithered gradient,
  line, rectangle (with rounded corners), ellipse, polygon and color picker,
  with brush sizes from 1 to 32 px
- **Custom brushes**: turn any selection into a brush that stamps its own
  colors or the current color
- **Pixel art brushes**: pixel-perfect strokes, ordered dithering and
  palette-aware shading
- **Animation**: a layers × frames timeline where you pick, drag and copy
  frames and cels, scrub, and set per-cel opacity; onion skinning with
  adjustable range, tint and opacity; per-frame timing and playback; tags
  that play forward, in reverse or ping-pong, a set number of times;
  in-betweening that moves, turns and scales a selection across frames with
  easing; export animated GIF, APNG, lossless animated WebP and sprite sheets
  with JSON frame data
- **Text**: a text tool with two built-in pixel fonts (one with accented
  letters) and your own .ttf/.otf pixel fonts, drawn crisply, editable until
  you apply it
- **Tilemaps**: tilemap layers drawn with a tile brush (flips and turns),
  a Tileset panel, and tiles you edit in place: every placement updates as
  you draw. Convert a drawn layer into tiles, with flipped copies matched, and
  shift the tile grid
- **Tiles**: tile mode for seamless textures, tile grid for tilesets, and a
  reference image overlay for tracing
- **Game engine export**: slices with 9-slice centers and pivots; sprite
  sheets packed or in a grid, per tag or all frames, with TexturePacker/Phaser
  JSON or a Godot 4 SpriteFrames file; tilemaps as tileset PNGs plus
  Tiled-style map data; settings saved per sprite for Export Again
- **Command line**: `Raster.exe --export` renders sprites in build scripts
  and CI ([docs/cli.md](docs/cli.md))
- **Selection**: rectangle select, move, cut, copy and paste (including images
  from other apps)
- **Transform**: drag handles on the canvas to scale and rotate a selection or
  layer (`Ctrl+T`), or type the angle and size; rotation uses RotSprite (lines
  stay crisp, no new colors). Quarter turns, flips and scaling for a selection
  or the whole sprite; crop to selection and trim empty edges
- **Symmetry**: mirror strokes horizontally, vertically or both
- **Layers**: groups (nested, foldable), blend modes (multiply, screen,
  overlay, add, darken, lighten, difference), reference layers that never
  export; reorder, merge, rename, set opacity, hide and lock
- **Tabs**: several sprites open at once, each with its own undo history;
  every tab comes back after a restart
- **Colors**: color wheel, primary and secondary colors with alpha, hex
  entry, recent colors saved with the sprite, hue-shifted ramps for shading,
  indexed color mode and palette swapping
- **Adjust**: hue/saturation, replace color, invert, desaturate, outline and
  drop shadow, with live previews on the selection or layer
- **Palette library**: 28 built-in palettes (PICO-8, Endesga, Resurrect 64,
  NES, Game Boy and more, each credited in [docs/palettes.md](docs/palettes.md)),
  plus My palettes for your own. Import `.hex`, `.gpl`, JASC `.pal`,
  Paint.NET `.txt`, Adobe `.act` and `.ase`; export `.hex`, `.gpl` or `.pal`
- **Full undo/redo** for every change to the document
- **Files**: save and open `.raster` projects, open Aseprite files (`.ase`,
  `.aseprite`), import PNG and animated GIF, export PNG, GIF, APNG, WebP, PNG
  frames, sprite sheets or tilemaps at 1×–16× scale
- **Automatic updates**: the installed app updates itself from GitHub
  Releases
- **Native desktop app**: Windows installer, `.raster` files open with a
  double-click, native open and save dialogs, works fully offline
- **Autosave**: a refresh or crash never loses your work
- **Keyboard first**: shortcuts for every tool and command (press `?`), and a
  command palette (`Ctrl+K`) to find any of them by name
- **Welcome screen and recent files**: start from a size preset or reopen
  recent work; your last sprite comes back when Raster starts
- **Preferences** (`Ctrl+,`): accent color, checkerboard size, grid color,
  autosave and the update check

## Install

Raster is a desktop app for **Windows 10 and 11**.

1. Download `Raster-Setup-<version>.exe` from the
   [latest release](https://github.com/J-isaac007/raster/releases/latest).
2. Run it. If Windows says "Windows protected your PC", click
   **More info › Run anyway** (Windows doesn't know new apps yet).
3. Open Raster from the Start menu.

There's also a portable `.exe` that runs without installing. The
[install guide](docs/install.md) covers updating, uninstalling, where your
data lives and troubleshooting.

## Development

You need [Node.js](https://nodejs.org/) 20 or newer.

```bash
git clone https://github.com/J-isaac007/raster.git
cd raster
npm install
npm run dev
```

`npm run dev` opens Raster in a desktop window with hot reload.

### Scripts

| Command             | What it does                                                 |
| ------------------- | ------------------------------------------------------------ |
| `npm run dev`       | Run the desktop app with hot reload                          |
| `npm start`         | Run the last production build (`npm run build` first)        |
| `npm run build`     | Typecheck and build into `out/`                              |
| `npm run dist`      | Build the Windows installer and portable `.exe` (`release/`) |
| `npm test`          | Run the unit tests                                           |
| `npm run typecheck` | Typecheck the main process, preload and page                 |
| `npm run lint`      | Lint with ESLint, including the layer rules                  |
| `npm run format`    | Format with Prettier                                         |

How the code fits together: [docs/architecture.md](docs/architecture.md).

## Using Raster

| Action                              | Input                                               |
| ----------------------------------- | --------------------------------------------------- |
| Draw with primary / secondary       | Left / right click                                  |
| Pick a color                        | `Alt` + click, or the picker (`I`)                  |
| Straight line from last point       | `Shift` + click (pencil, eraser)                    |
| Snap lines and square shapes        | Hold `Shift` while dragging                         |
| Pan                                 | `Space` + drag, or middle mouse                     |
| Zoom at cursor                      | Mouse wheel                                         |
| Tools                               | `M` `Q` `W` `B` `E` `G` `L` `U` `O` `I` `S` `T` `F` |
| Move a selection                    | Drag inside it (selection tools)                    |
| Add to / subtract a selection       | `Shift` / `Ctrl` (lasso, wand)                      |
| Invert selection                    | `Ctrl+Shift+I`                                      |
| Cut / copy / paste                  | `Ctrl+X` / `Ctrl+C` / `Ctrl+V`                      |
| Select all / deselect               | `Ctrl+A` / `Ctrl+D`                                 |
| Play / pause animation              | `Enter`                                             |
| Previous / next frame               | `←` / `→`                                           |
| New / duplicate frame               | `Alt+N` / `Alt+D`                                   |
| Duplicate as linked frame           | `Shift+Alt+D`                                       |
| New tag (named loop)                | `Alt+T`                                             |
| Onion skin                          | `Shift+O`                                           |
| Tile mode / tile grid               | `Shift+T` / `Shift+G`                               |
| Swap colors                         | `X`                                                 |
| Flip / turn the tile brush's tile   | `X` `Y` / `Z` (Tile brush)                          |
| Pick a placed tile                  | `Alt` + click (Tile brush)                          |
| Export / Export Again               | `Ctrl+Shift+E` / `Ctrl+Alt+E`                       |
| Apply / cancel text                 | `Ctrl+Enter` / `Esc` (Text tool)                    |
| Tween a selection across frames     | `Ctrl+Shift+T`                                      |
| Swap a palette color                | Double-click it                                     |
| Indexed color mode                  | `Shift+I`                                           |
| Browse palettes                     | `Ctrl+Alt+P`                                        |
| Hue/saturation / desaturate         | `Ctrl+U` / `Ctrl+Shift+U`                           |
| Group / ungroup layers              | `Ctrl+G` / `Ctrl+Shift+G`                           |
| Next / previous tab                 | `Ctrl+Tab` / `Ctrl+Shift+Tab`                       |
| Close tab                           | `Ctrl+W`                                            |
| Copy while dragging in the timeline | Hold `Ctrl`                                         |
| Flip selection or layer             | `Shift+H` / `Shift+V`                               |
| Rotate / scale with handles         | `Ctrl+T`, then `Enter` / `Esc`                      |
| Sprite size (scale)                 | `Ctrl+Alt+I`                                        |
| Brush size                          | `[` and `]`                                         |
| Brush from selection / square       | `Ctrl+B` / `Ctrl+Shift+B`                           |
| Undo / redo                         | `Ctrl+Z` / `Ctrl+Shift+Z`                           |
| All shortcuts                       | `?`                                                 |

On macOS, use `⌘` in place of `Ctrl`.

## Roadmap

Done so far:

- [x] Rectangle selection with move and copy/paste
- [x] Animation: frames, timeline, onion skinning, playback
- [x] GIF and sprite sheet export
- [x] Pixel-perfect strokes, dithering and shading
- [x] Tile mode, tile grid and reference images
- [x] Windows desktop app
- [x] Lasso and magic wand selection
- [x] Animation tags (named loops) and linked cels
- [x] Indexed color mode and palette swapping
- [x] Custom brushes from selections
- [x] Automatic updates
- [x] Transform: RotSprite rotation, scaling, flips, crop and trim
- [x] Refreshed interface, welcome screen, command palette, preferences
- [x] Palette library: built-in palettes, My palettes, six import formats
- [x] Transform with the mouse: scale and rotate handles on the canvas
- [x] Color and paint: color wheel, ramps, gradients, polygons, Adjust menu
- [x] Documents and layers: tabs, layer groups, blend modes, reference layers,
      a layers × frames timeline
- [x] Game development: tilemaps, slices, engine export, command-line export,
      opening Aseprite files
- [x] Animation and output: APNG and WebP export, a text tool with pixel fonts,
      in-betweening, tag direction and repeat

Next up: saving Aseprite files, Unity sprite data and Tiled maps. The full plan is in [docs/roadmap.md](docs/roadmap.md). Ideas and votes are
welcome in the issue tracker.

## Privacy

Raster doesn't send any information to other networked systems,
except the installed app's update check, which asks GitHub for the latest
release and can be turned off. See the [privacy policy](docs/privacy.md).

## Contributing

Contributions of all sizes are welcome: bug reports, docs, features and tests.
Read [CONTRIBUTING.md](CONTRIBUTING.md) to get set up and learn how the code
is organized. Everyone taking part agrees to the
[Code of Conduct](CODE_OF_CONDUCT.md).

## License

Raster is released under the [MIT License](LICENSE). Art you make with Raster
is yours.
