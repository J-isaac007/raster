import { describe, expect, it } from 'vitest';
import { rgba } from '@core/color';
import { TOOL_BY_ID } from './tools';
import { at, RED, setup } from './testing';

const G = rgba(0, 200, 0);

/** An 8×4 tilemap with one green 4×4 tile placed in both cells. */
function twoPlacements() {
  const t = setup(8, 4);
  const { ed } = t;
  ed.newTilemapLayer('Map', { tilesetId: null, tileWidth: 4, tileHeight: 4 });
  ed.addTile();
  const tileset = ed.activeTileset!;
  tileset.tiles = [new Uint32Array(16).fill(G)];
  const tile = TOOL_BY_ID.tile;
  tile.down(ed, at(0, 0));
  tile.move(ed, at(7, 0));
  tile.up(ed, at(7, 0));
  ed.history.clear();
  return { ...t, tileset };
}

describe('Editor tilemaps while painting', () => {
  it('shows a stroke in every placement as it goes, and records it once', () => {
    const { ed, px, tileset } = twoPlacements();
    const tiles = tileset.tiles;
    ed.setTool('pencil');
    const pencil = TOOL_BY_ID.pencil;
    pencil.down(ed, at(1, 1));
    expect(px(5, 1)).toBe(RED); // the other placement, mid-stroke
    expect(tileset.tiles).toBe(tiles); // tiles change only when the stroke ends
    pencil.up(ed, at(1, 1));
    expect(tileset.tiles[0][1 * 4 + 1]).toBe(RED);
    ed.undo();
    expect([px(1, 1), px(5, 1)]).toEqual([G, G]);
  });

  it('puts every placement back when a stroke is cancelled', () => {
    const { ed, px } = twoPlacements();
    ed.beginStroke();
    ed.dab(1, 1, RED);
    ed.touch();
    expect(px(5, 1)).toBe(RED);
    ed.cancelStroke();
    expect([px(1, 1), px(5, 1)]).toEqual([G, G]);
  });

  it('moves the tileset grid as one undo step', () => {
    const { ed, px, tileset } = twoPlacements();
    ed.setTilesetOffset(tileset.id, 2, 0);
    expect(tileset.offsetX).toBe(2);
    expect([px(0, 0), px(7, 0)]).toEqual([G, G]); // the picture stays the same
    expect(ed.getState().undoLabel).toBe('Tileset Grid');
    ed.undo();
    expect(tileset.offsetX ?? 0).toBe(0);
    expect([px(0, 0), px(7, 0)]).toEqual([G, G]);
  });
});
