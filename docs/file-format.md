# The `.raster` file format

A `.raster` file is UTF-8 JSON. Version 8 looks like this:

```json
{
  "format": "raster",
  "version": 8,
  "width": 32,
  "height": 32,
  "palette": ["#000000", "#ff004d", "#29adff80"],
  "colorMode": "rgb",
  "recentColors": ["#ef7d57", "#29adff"],
  "frames": [{ "duration": 100 }, { "duration": 150 }, { "duration": 100 }],
  "tags": [
    { "name": "walk", "from": 0, "to": 1 },
    { "name": "idle", "from": 2, "to": 2, "direction": "pingpong", "repeat": 3 }
  ],
  "slices": [
    {
      "name": "hitbox",
      "color": "#ffb020",
      "bounds": { "x": 4, "y": 2, "w": 24, "h": 28 },
      "center": { "x": 4, "y": 4, "w": 16, "h": 20 },
      "pivot": { "x": 12, "y": 28 }
    }
  ],
  "export": {
    "format": "sheet",
    "scope": "all",
    "tag": null,
    "scale": 2,
    "columns": 0,
    "padding": 0,
    "layout": "packed",
    "data": "hash",
    "fileName": null
  },
  "tilesets": [
    { "name": "Ground", "tileWidth": 16, "tileHeight": 16, "tiles": ["AAAA…", "AAAA…"] }
  ],
  "groups": [
    {
      "name": "Body",
      "parent": null,
      "visible": true,
      "opacity": 1,
      "blendMode": "normal",
      "collapsed": false
    }
  ],
  "layers": [
    {
      "name": "Layer 1",
      "visible": true,
      "locked": false,
      "opacity": 1,
      "blendMode": "normal",
      "reference": false,
      "group": null,
      "cels": ["AAAA…", { "data": "AAAA…", "opacity": 0.5 }, { "link": 0 }]
    },
    {
      "name": "Shading",
      "visible": true,
      "locked": false,
      "opacity": 1,
      "blendMode": "multiply",
      "reference": false,
      "group": 0,
      "cels": ["AAAA…", "AAAA…", "AAAA…"]
    },
    {
      "name": "Floor",
      "visible": true,
      "locked": false,
      "opacity": 1,
      "blendMode": "normal",
      "reference": false,
      "group": null,
      "tileset": 0,
      "cels": [
        { "data": "AAAA…", "tiles": "AQAAAAEAAIA…", "columns": 2 },
        { "link": 0 },
        { "link": 0 }
      ]
    }
  ]
}
```

| Field          | Meaning                                                                                                                       |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `format`       | Always `"raster"`.                                                                                                            |
| `version`      | Format version. Readers must refuse versions newer than they know.                                                            |
| `width`        | Sprite width in pixels, 1–2048.                                                                                               |
| `height`       | Sprite height in pixels, 1–2048.                                                                                              |
| `palette`      | Colors as `#rrggbb` or `#rrggbbaa`.                                                                                           |
| `colorMode`    | `"rgb"` or `"indexed"`. Missing means `"rgb"`.                                                                                |
| `recentColors` | Recently used drawing colors, newest first, as `#rrggbb` or `#rrggbbaa`. At most 16.                                          |
| `frames`       | Animation frames in order, 1–1000. `duration` is in milliseconds.                                                             |
| `tags`         | Named frame ranges (animation loops). `from` and `to` are 0-based, both included; see version 8 for `direction` and `repeat`. |
| `layers`       | Bottom to top. At least one.                                                                                                  |
| `opacity`      | Layer opacity from 0 to 1.                                                                                                    |
| `blendMode`    | `normal`, `multiply`, `screen`, `overlay`, `add`, `darken`, `lighten` or `difference`.                                        |
| `reference`    | A reference layer: shown while drawing, left out of exports.                                                                  |
| `group`        | Index into `groups` of the layer's innermost group, or `null` at the top level.                                               |
| `groups`       | Layer groups. `parent` is an index into the same list, or `null`.                                                             |
| `cels`         | One image per frame: base64 of raw RGBA bytes, row-major from the top-left, or `{ "link": n }`                                |
| `slices`       | Named rectangles for game engines, with an optional 9-slice `center` and `pivot`.                                             |
| `export`       | The export settings the sprite remembers (Export Again and the command line).                                                 |
| `tilesets`     | Tilesets for tilemap layers: tile size and each tile's RGBA pixels, base64.                                                   |
| `tileset`      | On a layer: index into `tilesets`, making it a tilemap layer.                                                                 |

Each cel decodes to exactly `width × height × 4` bytes. Colors use straight
(not premultiplied) alpha.

A cel written as `{ "link": n }` is a linked cel: it is the same image as
frame `n` of the same layer, and `n` must be an earlier frame. Editing a
linked cel changes every frame linked to it.

In `"indexed"` mode every pixel is either fully transparent or one of the
`palette` colors, and the editor keeps it that way. Pixels still store full
RGBA, so readers that ignore `colorMode` see the same image.

Readers clamp tag ranges to the frames that exist and skip tags without
numeric `from` and `to`.

The reference image overlay and view settings (zoom, grid, tile mode) are not
saved in the file.

## Version 8

Version 8 added tag playback and tileset grid offsets.

- A tag may have `direction`: `"forward"` (the default when missing),
  `"reverse"`, `"pingpong"` or `"pingpongReverse"`. Ping-pong runs to the end
  and back without repeating the end frames (1 2 3 2, 1 2 3 2, …).
- A tag may have `repeat`: how many times it plays before stopping, 1–9999.
  Missing or 0 plays forever. Readers ignore unknown directions and bad
  repeat counts.
- A tileset may have `offsetX` and `offsetY` (0 to the tile size − 1, missing
  means 0): its grid lines sit at x = offsetX + n × tileWidth, so the first
  column of cells starts `offsetX − tileWidth` pixels from the left edge when
  the offset isn't 0. A tilemap cel's `columns` and `tiles` cover that grid.

## Version 7

Version 7 added slices, a remembered export preset and tilemaps.

- `slices` lists named rectangles in sprite pixels (`bounds`, at least 1×1).
  `center` (the 9-slice middle) and `pivot` are relative to the slice's
  top-left corner, or `null`. Readers clamp the center inside the slice,
  give unnamed slices a name, and keep at most 500.
- `export` holds the last export settings the user chose to remember:
  `format` (`png`, `gif`, `sheet`, `frames` or `tilemap`), `scope` (`current`,
  `all`, `tag` or `eachTag`), `tag`, `scale` (1, 2, 4, 8 or 16), `columns`
  (0 for automatic), `padding`, `layout` (`grid` or `packed`), `data` (`none`,
  `array`, `hash` or `godot`) and `fileName` (`null` for the file's own name).
  Readers fall back to the defaults for anything missing or unknown.
- `tilesets` lists tilesets. Each tile is `tileWidth × tileHeight × 4` bytes of
  RGBA, base64; tile sizes are 1–256.
- A layer with `tileset` is a tilemap layer. Each of its cels adds `tiles`
  and `columns`: the cell grid, one little-endian uint32 per cell, row by row,
  covering the sprite from its top-left corner (`columns` is the sprite width
  divided by the tile width, rounded up). A cell is 0 when empty, otherwise
  the tile index + 1 in the low 29 bits, with bit 31 flipping it
  horizontally, bit 30 vertically and bit 29 diagonally (as in Tiled:
  diagonal first, then horizontal, then vertical). `data` still holds the
  rendered image, so readers that don't know tilemaps see the right picture;
  Raster redraws it from the cells, which win if the two disagree.

## Version 6

Version 6 added layer groups, blend modes, reference layers and cel opacity.

- `groups` lists the groups; each layer's `group` points at its innermost
  one. A group's layers are a contiguous run of `layers`. Groups nest through
  `parent`; readers drop groups that hold no layers and break parent loops.
- `blendMode` on a layer or group says how it combines with what's below.
  Missing or unknown values mean `normal`. A group whose mode is `normal`
  passes through: its layers composite straight onto what's below, scaled by
  the group's opacity. A group with another mode composites its layers on
  their own first, then blends the result with its opacity and mode.
- `reference: true` marks a layer that is shown but never exported.
- A cel may be `{ "data": "…", "opacity": 0.5 }`: its image plus an opacity
  from 0 to 1 that multiplies the layer's. Linked cels share the opacity of
  the cel they link to.

## Version 5

Version 5 added `recentColors`: the drawing colors most recently set with the
color wheel, the hex field or the system color dialog, or picked from the
canvas, newest first, at most 16, without repeats. They belong to the
document, so each file keeps its own. Readers skip entries that aren't valid
colors, drop repeats and keep the first 16.

## Version 4

Version 4 had no `recentColors`. Readers treat it as an empty list.

## Version 3

Version 3 had no `colorMode`. Readers treat it as `"rgb"`.

## Version 2

Version 2 had no `tags`, and every cel was a base64 string (no links).

## Version 1

Version 1 had no `frames`, and each layer stored its single image in `data`
instead of `cels`. Readers treat it as one frame of 100 ms.

## Compatibility

The reference reader and writer live in [`src/renderer/src/core/format.ts`](../src/renderer/src/core/format.ts).
Any change to the format must bump `version` and keep reading older files.
