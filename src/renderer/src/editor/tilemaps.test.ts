import { describe, expect, it } from 'vitest';
import { celTiles } from '@core/cels';
import { rgba } from '@core/color';
import { cellValue, FLIP_X } from '@core/tilemap';
import { TOOL_BY_ID } from './tools';
import { at, RED, setup } from './testing';

const G = rgba(0, 200, 0);

/** An 8×4 editor with an empty 4×4-tile tilemap layer on top and one green tile. */
function withTilemap() {
  const t = setup(8, 4);
  const { ed } = t;
  ed.newTilemapLayer('Map', { tilesetId: null, tileWidth: 4, tileHeight: 4 });
  ed.addTile();
  const tileset = ed.activeTileset!;
  // Paint the new tile green through the tileset itself, as a starting point.
  tileset.tiles = [new Uint32Array(16).fill(G)];
  ed.history.clear();
  return { ...t, tileset };
}

const stamp = (
  ed: ReturnType<typeof setup>['ed'],
  from: [number, number],
  to = from,
  button = 0,
) => {
  const tool = TOOL_BY_ID.tile;
  tool.down(ed, at(...from, { button }));
  tool.move(ed, at(...to, { button }));
  tool.up(ed, at(...to, { button }));
};

describe('Editor tilemaps', () => {
  it('stamps tiles with the tile brush, as one undo step', () => {
    const { ed, px } = withTilemap();
    expect(ed.getState().layers.at(-1)?.tilesetId).toBe(ed.activeTileset?.id);
    stamp(ed, [1, 1], [6, 1]);
    expect([...celTiles(ed.activeLayer.pixels)!.cells]).toEqual([cellValue(0), cellValue(0)]);
    expect([px(0, 0), px(7, 3)]).toEqual([G, G]);
    ed.undo();
    expect([px(0, 0), px(7, 3)]).toEqual([0, 0]);
    ed.redo();
    stamp(ed, [5, 0], [5, 0], 2); // right button clears
    expect(px(5, 0)).toBe(0);
    expect(ed.getState().undoLabel).toBe('Clear Tiles');
  });

  it('edits a tile by drawing on it, updating every placement', () => {
    const { ed, px, drag, tileset } = withTilemap();
    ed.transformBrush('flipX');
    stamp(ed, [5, 0]); // right cell, flipped
    ed.resetBrushFlags();
    stamp(ed, [0, 0]); // left cell
    ed.setTool('pencil');
    drag('pencil', [0, 0], [0, 0]);
    expect(tileset.tiles[0][0]).toBe(RED);
    expect(px(0, 0)).toBe(RED);
    expect(px(7, 0)).toBe(RED); // the flipped placement, mirrored
    ed.undo();
    expect(tileset.tiles[0][0]).toBe(G);
    expect([px(0, 0), px(7, 0)]).toEqual([G, G]);
    ed.redo();
    expect(px(7, 0)).toBe(RED);
  });

  it('drops paint on empty cells and says so', () => {
    const { ed, px, drag } = withTilemap();
    ed.setTool('pencil');
    drag('pencil', [1, 1], [1, 1]);
    expect(px(1, 1)).toBe(0);
    expect(ed.getState().message).toMatch(/Place a tile first/);
    ed.redo();
    ed.undo();
    ed.redo();
    expect(px(1, 1)).toBe(0);
  });

  it('picks the tile and flips under the cursor with Alt', () => {
    const { ed } = withTilemap();
    ed.transformBrush('flipX');
    stamp(ed, [0, 0]);
    ed.resetBrushFlags();
    TOOL_BY_ID.tile.down(ed, at(0, 0, { alt: true }));
    expect(ed.getState().tileBrush).toEqual({ tile: 0, flags: FLIP_X >>> 0 });
  });

  it('converts a drawn layer into tiles and back, undoably', () => {
    const { ed, px, drag } = setup(8, 4);
    drag('pencil', [0, 0], [0, 0]);
    drag('pencil', [7, 0], [7, 0]);
    ed.convertToTilemap({ tilesetId: null, tileWidth: 4, tileHeight: 4 });
    const tileset = ed.activeTileset!;
    expect(tileset.tiles).toHaveLength(1); // the right cell is the left one flipped
    expect([px(0, 0), px(7, 0)]).toEqual([RED, RED]);
    ed.undo();
    expect(ed.activeTileset).toBeUndefined();
    expect(ed.sprite.tilesets).toEqual([]);
    ed.redo();
    ed.convertToPixels();
    expect(ed.activeTileset).toBeUndefined();
    expect(px(7, 0)).toBe(RED);
  });

  it('keeps tilemaps in line through sprite rotation and layer flips', () => {
    const { ed, px, drag } = setup(8, 4);
    drag('pencil', [0, 0], [0, 0]);
    ed.convertToTilemap({ tilesetId: null, tileWidth: 4, tileHeight: 4 });
    const tileset = ed.activeTileset!;
    ed.rotateSprite(2);
    expect(px(7, 3)).toBe(RED);
    expect(tileset.tiles).toHaveLength(1); // matched as a flipped placement
    ed.flip('horizontal', 'layer');
    expect(px(0, 3)).toBe(RED);
    expect(tileset.tiles).toHaveLength(1);
    expect([...tileset.tiles[0]].filter((c) => c === RED)).toHaveLength(1);
    ed.undo();
    ed.undo();
    expect(px(0, 0)).toBe(RED);
    expect([...tileset.tiles[0]].filter((c) => c === RED)).toHaveLength(1);
  });

  it('adds, duplicates and deletes tiles', () => {
    const { ed, tileset } = withTilemap();
    stamp(ed, [0, 0]);
    ed.duplicateTile(0);
    expect(tileset.tiles).toHaveLength(2);
    expect(ed.getState().tileBrush.tile).toBe(1);
    ed.deleteTile(0);
    expect(tileset.tiles).toHaveLength(1);
    expect(celTiles(ed.activeLayer.pixels)!.cells[0]).toBe(0);
    ed.undo();
    expect(celTiles(ed.activeLayer.pixels)!.cells[0]).toBe(cellValue(0));
  });

  it("won't merge onto a tilemap layer", () => {
    const { ed } = withTilemap();
    ed.addLayer();
    ed.mergeDown();
    expect(ed.getState().message).toMatch(/tilemap/);
    expect(ed.sprite.layers).toHaveLength(3);
  });
});
