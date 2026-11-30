import { describe, expect, it } from 'vitest';
import { celTiles } from './cels';
import { rgba } from './color';
import { planExport } from './exporter';
import { DEFAULT_EXPORT_PRESET } from './exportPreset';
import { parseProject, serializeProject } from './format';
import { createSprite, type Sprite } from './sprite';
import {
  cellValue,
  composeFlags,
  convertToTilemap,
  createTileset,
  FLIP_D,
  FLIP_X,
  FLIP_Y,
  markStale,
  placeTile,
  reconcileTilemaps,
  removeTile,
  renderTilemaps,
  restoreTilemaps,
  snapshotTilemaps,
  TILE_TRANSFORMS,
  tileUses,
} from './tilemap';

const A = rgba(255, 0, 0);
const B = rgba(0, 255, 0);
const C = rgba(0, 0, 255);
const D = rgba(255, 255, 0);
const E = rgba(9, 9, 9);

/** A 4×2 sprite: a 2×2 tile [A B / C D] on the left, its mirror image on the right. */
function mirrored(): Sprite {
  const sprite = createSprite(4, 2);
  sprite.layers[0].pixels.set([A, B, B, A, C, D, D, C]);
  return sprite;
}

function tilemap(sprite: Sprite) {
  const tileset = createTileset('Ground', 2, 2);
  sprite.tilesets.push(tileset);
  expect(convertToTilemap(sprite, sprite.layers[0], tileset)).toBe(true);
  return { tileset, layer: sprite.layers[0] };
}

describe('tile placement', () => {
  const tile = Uint32Array.from([A, B, C, D]);

  it('flips and turns like Tiled', () => {
    expect([...placeTile(tile, FLIP_X, 2, 2)]).toEqual([B, A, D, C]);
    expect([...placeTile(tile, FLIP_Y, 2, 2)]).toEqual([C, D, A, B]);
    // A quarter turn clockwise is diagonal + horizontal.
    expect([...placeTile(tile, TILE_TRANSFORMS.rotate, 2, 2)]).toEqual([C, A, D, B]);
  });

  it('composes flips and turns', () => {
    const turn = TILE_TRANSFORMS.rotate;
    expect(composeFlags(FLIP_X, FLIP_X)).toBe(0);
    expect(composeFlags(turn, turn)).toBe((FLIP_X | FLIP_Y) >>> 0);
    expect(composeFlags(composeFlags(composeFlags(turn, turn), turn), turn)).toBe(0);
    // Turning then flipping, checked against the pixels.
    const f = composeFlags(turn, FLIP_Y);
    expect([...placeTile(tile, f, 2, 2)]).toEqual([
      ...placeTile(placeTile(tile, turn, 2, 2), FLIP_Y, 2, 2),
    ]);
  });
});

describe('tilemap layers', () => {
  it('convert a layer into tiles, matching flipped copies', () => {
    const sprite = mirrored();
    const { tileset, layer } = tilemap(sprite);
    expect(tileset.tiles).toHaveLength(1);
    expect([...celTiles(layer.pixels)!.cells]).toEqual([cellValue(0), cellValue(0, FLIP_X)]);
    expect([...layer.pixels]).toEqual([A, B, B, A, C, D, D, C]);
  });

  it('write painted pixels into the tile, updating every placement', () => {
    const sprite = mirrored();
    const { tileset, layer } = tilemap(sprite);
    const before = tileset.tiles;
    layer.pixels[0] = E; // top-left of the plain placement
    const result = reconcileTilemaps(sprite);
    expect(result).toEqual({ changed: true, emptyPainted: false });
    expect(tileset.tiles).not.toBe(before); // never changed in place
    expect([...tileset.tiles[0]]).toEqual([E, B, C, D]);
    // The mirrored placement shows it on its top-right.
    expect([...layer.pixels]).toEqual([E, B, B, E, C, D, D, C]);
  });

  it('drop paint on empty cells', () => {
    const sprite = createSprite(4, 2);
    sprite.layers[0].pixels.set([A, B, 0, 0, C, D, 0, 0]);
    const { layer } = tilemap(sprite);
    layer.pixels[3] = E;
    expect(reconcileTilemaps(sprite).emptyPainted).toBe(true);
    expect(layer.pixels[3]).toBe(0);
  });

  it('cut moved cels into tiles again instead of painting over tiles', () => {
    const sprite = mirrored();
    const { tileset, layer } = tilemap(sprite);
    layer.pixels.set([A, B, B, A, C, D, D, C].reverse()); // turned 180°
    markStale(layer.pixels);
    reconcileTilemaps(sprite);
    expect(tileset.tiles).toHaveLength(1);
    expect([...tileset.tiles[0]]).toEqual([A, B, C, D]);
    expect([...celTiles(layer.pixels)!.cells]).toEqual([
      cellValue(0, FLIP_Y),
      cellValue(0, (FLIP_X | FLIP_Y) >>> 0),
    ]);
  });

  it('re-cut cels whose grid no longer fits (a resized sprite)', () => {
    const sprite = mirrored();
    const { tileset, layer } = tilemap(sprite);
    const wide = new Uint32Array(6 * 2);
    wide.set([A, B, B, A, A, B], 0);
    wide.set([C, D, D, C, C, D], 6);
    sprite.width = 6;
    layer.width = 6;
    layer.cels[0] = wide;
    layer.pixels = wide;
    reconcileTilemaps(sprite);
    expect(tileset.tiles).toHaveLength(1);
    expect(celTiles(wide)!.columns).toBe(3);
  });

  it('delete tiles, clearing their cells and renumbering the rest', () => {
    const sprite = createSprite(4, 2);
    sprite.layers[0].pixels.set([A, A, B, B, A, A, B, B]);
    const { tileset, layer } = tilemap(sprite);
    expect(tileset.tiles).toHaveLength(2);
    expect(tileUses(sprite, tileset)).toEqual([1, 1]);
    removeTile(sprite, tileset, 0);
    expect([...celTiles(layer.pixels)!.cells]).toEqual([0, cellValue(0)]);
    expect([...layer.pixels]).toEqual([0, 0, B, B, 0, 0, B, B]);
  });

  it('snapshot and restore everything about tilemaps', () => {
    const sprite = mirrored();
    const snap = snapshotTilemaps(sprite);
    const { layer } = tilemap(sprite);
    layer.pixels[0] = E;
    reconcileTilemaps(sprite);
    restoreTilemaps(sprite, snap);
    expect(sprite.tilesets).toEqual([]);
    expect(layer.tilesetId).toBeUndefined();
    expect(celTiles(layer.pixels)).toBeUndefined();
  });

  it('only turn square tiles', () => {
    const sprite = createSprite(4, 2);
    sprite.layers[0].pixels.set([A, B, C, D, D, C, B, A]);
    const tileset = createTileset('Wide', 4, 2);
    sprite.tilesets.push(tileset);
    convertToTilemap(sprite, sprite.layers[0], tileset);
    // [A B C D / D C B A] turned 180° is itself; no diagonal flags for 4×2 tiles.
    expect(celTiles(sprite.layers[0].pixels)!.cells[0] & FLIP_D).toBe(0);
  });
});

describe('tilemaps in files and exports', () => {
  it('round-trip through a .raster file', () => {
    const sprite = mirrored();
    tilemap(sprite);
    const back = parseProject(serializeProject({ sprite, palette: [] })).sprite;
    expect(back.tilesets).toHaveLength(1);
    expect(back.tilesets[0]).toMatchObject({ name: 'Ground', tileWidth: 2, tileHeight: 2 });
    expect(back.layers[0].tilesetId).toBe(back.tilesets[0].id);
    expect([...celTiles(back.layers[0].pixels)!.cells]).toEqual([
      cellValue(0),
      cellValue(0, FLIP_X),
    ]);
    expect([...back.layers[0].pixels]).toEqual([A, B, B, A, C, D, D, C]);
  });

  it('draw the cells, not the saved pixels, when they disagree', () => {
    const sprite = mirrored();
    tilemap(sprite);
    const json = JSON.parse(serializeProject({ sprite, palette: [] }));
    json.layers[0].cels[0].data = btoa(String.fromCharCode(...new Uint8Array(4 * 8)));
    const back = parseProject(JSON.stringify(json)).sprite;
    expect([...back.layers[0].pixels]).toEqual([A, B, B, A, C, D, D, C]);
  });

  it('export a tileset PNG and Tiled-style map data', () => {
    const sprite = mirrored();
    const { tileset } = tilemap(sprite);
    tileset.tiles = [...tileset.tiles, Uint32Array.from([E, E, E, E])];
    renderTilemaps(sprite);
    const out = planExport({
      sprite,
      preset: { ...DEFAULT_EXPORT_PRESET, format: 'tilemap', scale: 2 },
      baseName: 'level',
      currentFrame: 0,
    });
    expect(out.map((o) => o.name)).toEqual(['level-Ground.png', 'level.tilemap.json']);
    expect(out[0].kind === 'png' && [out[0].image.width, out[0].image.height]).toEqual([8, 4]);
    const json = out[1].kind === 'text' ? JSON.parse(out[1].text) : null;
    expect(json.tilesets[0]).toMatchObject({ tileWidth: 4, tileCount: 2, firstId: 1 });
    expect(json.layers[0]).toMatchObject({ columns: 2, rows: 1, data: [1, 0x80000001] });
  });

  it('refuse a tilemap export without tilemap layers', () => {
    expect(() =>
      planExport({
        sprite: createSprite(2, 2),
        preset: { ...DEFAULT_EXPORT_PRESET, format: 'tilemap' },
        baseName: 'x',
        currentFrame: 0,
      }),
    ).toThrow('no tilemap layers');
  });
});
