# Command-line export

Raster can export sprites without opening a window, for build scripts and CI.
It reads `.raster` projects and Aseprite files (`.ase`, `.aseprite`):

```bash
Raster.exe --export hero.raster
```

With no options, it uses the export settings saved in the file: open the
sprite, choose File › Export…, tick **Remember for Export Again**, export once,
and save. A file with no saved settings exports frame 1 as a PNG.

Options on the command line override the saved settings:

```bash
Raster.exe --export hero.raster --format sheet --packed --data godot --each-tag --scale 4 --out build/sprites
```

| Option                              | Meaning                                                                                     |
| ----------------------------------- | ------------------------------------------------------------------------------------------- |
| `--format <name>`                   | `png`, `gif`, `apng`, `webp` (lossless), `sheet`, `frames` (one PNG per frame) or `tilemap` |
| `--tilemap`                         | Short for `--format tilemap` (see below)                                                    |
| `--tag <name>`                      | Only the frames of this tag                                                                 |
| `--each-tag`                        | One export per tag: `hero-walk.png`, `hero-jump.png`, …                                     |
| `--all`                             | Every frame (the default for GIFs, sheets and frames)                                       |
| `--frame <n>`                       | The frame a PNG export uses, counting from 1                                                |
| `--scale <1\|2\|4\|8\|16>`          | Pixel scale                                                                                 |
| `--layout <grid\|packed>`           | Sprite sheet layout; `--packed` is short for `--layout packed`                              |
| `--columns <n>`                     | Grid columns; 0 picks a roughly square grid                                                 |
| `--padding <n>`                     | Transparent pixels between sheet frames                                                     |
| `--data <none\|array\|hash\|godot>` | The data file next to a sheet (see below)                                                   |
| `--name <name>`                     | Base file name; defaults to the sprite file's name                                          |
| `--out <folder>`                    | Where to write; created if missing. Defaults to the file's folder                           |
| `--quiet`                           | Print nothing on success                                                                    |
| `--help`                            | Print the usage                                                                             |

APNG and WebP keep every color and full transparency (GIF has 256 colors and
on/off transparency). Exporting one tag (`--tag`, `--each-tag`) plays it in its
direction and stops after its repeat count.

Data files:

- `array`: TexturePacker/Aseprite JSON with a `frames` array (Phaser's
  `load.atlas`, PixiJS and most engine plugins).
- `hash`: the same with `frames` keyed by name.
- `godot`: a Godot 4 `SpriteFrames` resource (`.tres`). Keep it next to its
  PNG inside your Godot project and assign it to an `AnimatedSprite2D`; each
  tag becomes an animation.

Packed sheets trim every frame to its visible pixels and store identical
frames once; the data file keeps each frame's offset (`spriteSourceSize`, or
the AtlasTexture `margin` in Godot) so frames line up.

## Tilemaps

`--tilemap` writes each tileset of the sprite's tilemap layers as a PNG
(`hero-Ground.png`, 16 tiles per row) and the layers as `hero.tilemap.json`:

```json
{
  "format": "raster-tilemap",
  "version": 1,
  "width": 320,
  "height": 180,
  "frameDurations": [100],
  "tilesets": [
    {
      "name": "Ground",
      "image": "hero-Ground.png",
      "tileWidth": 16,
      "tileHeight": 16,
      "tileCount": 24,
      "columns": 16,
      "firstId": 1
    }
  ],
  "layers": [
    {
      "name": "Floor",
      "tileset": 0,
      "columns": 20,
      "rows": 12,
      "visible": true,
      "opacity": 1,
      "data": [1, 1, 2147483650, 0]
    }
  ]
}
```

Cell values work like Tiled's: 0 is an empty cell, otherwise the tile number
(from `firstId`, 1) with bit 31 set for a horizontal flip, bit 30 for a
vertical flip and bit 29 for a diagonal flip (diagonal first). `data` is
the current frame; a sprite with several frames also gets `frames`, one
array per frame. Reference layers are left out.

## Exit codes

| Code | Meaning                                                     |
| ---- | ----------------------------------------------------------- |
| 0    | Done; each written file's path is printed on its own line   |
| 1    | Bad arguments (the message says which)                      |
| 2    | The file couldn't be read or the output couldn't be written |

Windows treats Raster as a desktop app: typed straight into `cmd` or
PowerShell, it runs in the background and its messages and exit code are lost.
Pipe its output (or use `start /wait` in `cmd`) so the shell waits for it,
shows the messages and gets the exit code:

```powershell
& "$env:LOCALAPPDATA\Programs\Raster\Raster.exe" --export hero.raster | Out-Host
```

In CI and in npm scripts the output is piped already:

```json
{
  "scripts": {
    "sprites": "Raster.exe --export art/hero.raster --out public/sprites"
  }
}
```

Exports run in parallel safely; the command line never opens a window or
touches an open Raster.
