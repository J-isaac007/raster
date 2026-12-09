import { describe, expect, it } from 'vitest';
import { celTiles } from './cels';
import { rgba } from './color';
import { planExport } from './exporter';
import { DEFAULT_EXPORT_PRESET } from './exportPreset';
import { parseProject, serializeProject } from './format';
import { createSprite } from './sprite';
import {
  cellIndexAt,
  cellValue,
  convertToTilemap,
  createTileset,
  FLIP_X,
  gridOf,
  previewTileStroke,
  reconcileTilemaps,
} from './tilemap';

const A = rgba(255, 0, 0);
const B = rgba(0, 255, 0);
const E = rgba(9, 9, 9);

describe('tileset grid offset', () => {
  it('shifts the grid: cell 0 starts outside the sprite', () => {
    const tileset = createTileset('t', 2, 2);
    tileset.offsetX = 1;
    expect(gridOf(4, 2, tileset)).toEqual({ columns: 3, rows: 1, originX: -1, originY: 0 });
    const sprite = createSprite(4, 2);
    expect([0, 1, 2, 3].map((x) => cellIndexAt(sprite, tileset, x, 0))).toEqual([0, 1, 1, 2]);
  });

  it('cuts and draws tiles on the shifted grid', () => {
    // [B | A A | B] with the grid at x = 1: the middle cell is one 2×1-wide tile.
    const sprite = createSprite(4, 1);
    sprite.layers[0].pixels.set([B, A, A, B]);
    const tileset = createTileset('t', 2, 1);
    tileset.offsetX = 1;
    sprite.tilesets.push(tileset);
    convertToTilemap(sprite, sprite.layers[0], tileset);
    expect(celTiles(sprite.layers[0].pixels)!.cells).toHaveLength(3);
    expect(tileset.tiles.map((t) => [...t])).toEqual([
      [0, B],
      [A, A],
    ]);
    expect(celTiles(sprite.layers[0].pixels)!.cells[2]).toBe(cellValue(0, FLIP_X));
    expect([...sprite.layers[0].pixels]).toEqual([B, A, A, B]);

    // Saved, read back and exported with the offset.
    const back = parseProject(serializeProject({ sprite, palette: [] })).sprite;
    expect(back.tilesets[0].offsetX).toBe(1);
    expect([...back.layers[0].pixels]).toEqual([B, A, A, B]);
    const [, json] = planExport({
      sprite,
      preset: { ...DEFAULT_EXPORT_PRESET, format: 'tilemap', scale: 2 },
      baseName: 'x',
      currentFrame: 0,
    });
    expect(json.kind === 'text' && JSON.parse(json.text).layers[0]).toMatchObject({
      x: -2,
      y: 0,
      columns: 3,
    });
  });
});

describe('live tile preview', () => {
  it('shows a stroke in every placement without touching the tiles', () => {
    const sprite = createSprite(4, 2);
    sprite.layers[0].pixels.set([A, B, B, A, B, A, A, B]);
    const tileset = createTileset('t', 2, 2);
    sprite.tilesets.push(tileset);
    convertToTilemap(sprite, sprite.layers[0], tileset); // right cell = left one flipped
    const layer = sprite.layers[0];
    const tiles = tileset.tiles;
    const base = layer.pixels.slice();
    layer.pixels[0] = E; // paint the left cell's top-left
    expect(previewTileStroke(sprite, layer, base)).toBe(false);
    expect(tileset.tiles).toBe(tiles); // real tiles untouched
    expect(layer.pixels[3]).toBe(E); // the flipped placement shows it, mirrored
    // The stroke's history step makes it real.
    reconcileTilemaps(sprite);
    expect(tileset.tiles[0][0]).toBe(E);
    expect([...layer.pixels]).toEqual([E, B, B, E, B, A, A, B]);
  });
});
