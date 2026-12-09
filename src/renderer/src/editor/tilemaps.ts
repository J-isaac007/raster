import { celTiles, setCelTiles, type CelTiles } from '@core/cels';
import type { Command } from '@core/history';
import { createLayer, type Layer } from '@core/sprite';
import {
  cellFlags,
  cellIndexAt,
  cellTile,
  cellValue,
  clampTileSize,
  composeFlags,
  convertToPixels,
  clampTileOffset,
  convertToTilemap,
  createTileset,
  emptyCells,
  gridOf,
  markStale,
  MAX_TILES,
  previewTileStroke,
  reconcileTilemaps,
  removeTile,
  renderCell,
  renderTilemaps,
  restoreTilemaps,
  snapshotTilemaps,
  TILE_TRANSFORMS,
  tilemapsChanged,
  tilesetOf,
  type TilemapSnapshot,
  type Tileset,
} from '@core/tilemap';
import type { EditorCore } from './core';

/** Which tileset a new or converted tilemap layer uses. */
export interface TilesetChoice {
  /** An existing tileset (its tile size wins), or null for a new one. */
  tilesetId: string | null;
  tileWidth: number;
  tileHeight: number;
}

interface TileStroke {
  layer: Layer;
  cel: Uint32Array;
  tileset: Tileset;
  /** The cel's cells, copied for this stroke (changed in place until it ends). */
  entry: CelTiles;
  before: TilemapSnapshot;
}

/**
 * Tilemap editing: the tile brush, tileset edits, tilemap layers, and the
 * history hook that keeps tilemap pixels, cells and tiles in line after any
 * other edit (see core/tilemap.ts).
 */
export class EditorTilemaps {
  private stroke: TileStroke | null = null;

  constructor(private readonly core: EditorCore) {}

  get stroking(): boolean {
    return this.stroke !== null;
  }

  /** The active layer's tileset, if it's a tilemap layer. */
  get activeTileset(): Tileset | undefined {
    return tilesetOf(this.core.sprite, this.core.activeLayer);
  }

  /**
   * History hook, run on every command as it's recorded. Writes pixels painted
   * on tilemap layers back into their tiles (and re-cuts cels whose grid no
   * longer fits), and folds that into the command so undo and redo cover it.
   */
  reconcile(cmd: Command): Command {
    const sprite = this.core.sprite;
    if (!sprite.layers.some((l) => l.tilesetId)) return cmd;
    const before = snapshotTilemaps(sprite);
    const result = reconcileTilemaps(sprite);
    if (result.emptyPainted) this.core.notify('Place a tile first: only tiles can be painted');
    if (!result.changed && !result.emptyPainted) return cmd;
    const after = snapshotTilemaps(sprite);
    return {
      ...cmd,
      undo: () => {
        cmd.undo();
        restoreTilemaps(sprite, before);
      },
      redo: () => {
        cmd.redo();
        restoreTilemaps(sprite, after);
      },
    };
  }

  /** Runs a tilemap change as one undo step (restoring by snapshot). */
  private change(
    label: string,
    fn: () => boolean | void,
    after: { activeLayerId?: string; frame?: number } = {},
  ): boolean {
    const { core } = this;
    core.settle();
    const sprite = core.sprite;
    const before = snapshotTilemaps(sprite);
    if (fn() === false) {
      restoreTilemaps(sprite, before);
      return false;
    }
    if (!tilemapsChanged(sprite, before)) return false;
    const done = snapshotTilemaps(sprite);
    core.history.push({
      label,
      frame: after.frame,
      undo: () => restoreTilemaps(sprite, before),
      redo: () => restoreTilemaps(sprite, done),
    });
    core.commit({ dirty: true });
    return true;
  }

  // ---- tile brush -------------------------------------------------------------

  /** Starts placing tiles on the active layer. False (and says why) if it can't. */
  beginTiles(): boolean {
    const { core } = this;
    core.settle();
    const layer = core.activeLayer;
    const tileset = this.activeTileset;
    if (!tileset) {
      core.notify('Pick a tilemap layer to place tiles');
      return false;
    }
    if (!core.canEdit(layer)) return false;
    const sprite = core.sprite;
    const cel = layer.pixels;
    const { columns, rows } = gridOf(sprite.width, sprite.height, tileset);
    const fitsGrid = (e: CelTiles | undefined) =>
      !!e &&
      e.tilesetId === tileset.id &&
      e.columns === columns &&
      e.cells.length === columns * rows;
    // Normally every cel is in line after each history step; bring it in line if not.
    if (!fitsGrid(celTiles(cel))) reconcileTilemaps(sprite);
    const entry = celTiles(cel) ?? emptyCells(sprite.width, sprite.height, tileset);
    const before = snapshotTilemaps(sprite);
    const own = { ...entry, cells: entry.cells.slice() };
    setCelTiles(cel, own);
    this.stroke = { layer, cel, tileset, entry: own, before };
    return true;
  }

  /** Puts the brush tile (or nothing, with `clear`) in the cell under (x, y). */
  stampTile(x: number, y: number, clear = false): void {
    const s = this.stroke;
    if (!s) return;
    const sprite = this.core.sprite;
    const i = cellIndexAt(sprite, s.tileset, x, y);
    if (i < 0) return;
    let value = 0;
    if (!clear) {
      const { tile, flags } = this.core.getState().tileBrush;
      if (tile < 0 || tile >= s.tileset.tiles.length) {
        this.core.notify('Pick a tile in the Tileset panel');
        return;
      }
      value = cellValue(tile, flags);
    }
    if (s.entry.cells[i] === value) return;
    s.entry.cells[i] = value;
    renderCell(s.cel, sprite.width, sprite.height, s.tileset, s.entry, i);
    this.touch();
  }

  endTiles(label: string): void {
    const s = this.stroke;
    this.stroke = null;
    if (!s) return;
    const sprite = this.core.sprite;
    if (!tilemapsChanged(sprite, s.before) || sameCells(s.before.cels.get(s.cel), s.entry)) {
      restoreTilemaps(sprite, s.before);
      this.touch();
      return;
    }
    const before = s.before;
    const after = snapshotTilemaps(sprite);
    this.core.record({
      label,
      frame: this.core.getState().frame,
      undo: () => restoreTilemaps(sprite, before),
      redo: () => restoreTilemaps(sprite, after),
    });
  }

  /** Drops a tile stroke without recording it (the document is being replaced). */
  discard(): void {
    this.stroke = null;
  }

  private touch(): void {
    this.core.set({ revision: this.core.getState().revision + 1 });
  }

  /** Makes the tile in the cell under (x, y) the brush tile, with its flips. */
  pickTile(x: number, y: number): void {
    const tileset = this.activeTileset;
    if (!tileset) return;
    const i = cellIndexAt(this.core.sprite, tileset, x, y);
    const value = i < 0 ? 0 : (celTiles(this.core.activeLayer.pixels)?.cells[i] ?? 0);
    if (!value) {
      this.core.notify('No tile there');
      return;
    }
    this.core.set({ tileBrush: { tile: cellTile(value), flags: cellFlags(value) } });
  }

  setBrushTile(tile: number): void {
    this.core.set({ tileBrush: { ...this.core.getState().tileBrush, tile } });
  }

  /** Flips or turns the brush tile. Turning needs square tiles. */
  transformBrush(kind: keyof typeof TILE_TRANSFORMS): void {
    const tileset = this.activeTileset;
    if (kind === 'rotate' && tileset && tileset.tileWidth !== tileset.tileHeight) {
      this.core.notify('Only square tiles can turn');
      return;
    }
    const brush = this.core.getState().tileBrush;
    this.core.set({
      tileBrush: { ...brush, flags: composeFlags(brush.flags, TILE_TRANSFORMS[kind]) },
    });
  }

  resetBrushFlags(): void {
    this.core.set({ tileBrush: { ...this.core.getState().tileBrush, flags: 0 } });
  }

  // ---- tileset ------------------------------------------------------------------

  /** Adds an empty tile to the active layer's tileset and picks it. */
  addTile(): void {
    const tileset = this.activeTileset;
    if (!tileset) return;
    if (tileset.tiles.length >= MAX_TILES) {
      this.core.notify(`A tileset holds at most ${MAX_TILES} tiles`);
      return;
    }
    const index = tileset.tiles.length;
    if (
      this.change('New Tile', () => {
        tileset.tiles = [...tileset.tiles, new Uint32Array(tileset.tileWidth * tileset.tileHeight)];
      })
    ) {
      this.setBrushTile(index);
    }
  }

  /** Adds a copy of tile `index` at the end of the tileset and picks it. */
  duplicateTile(index = this.core.getState().tileBrush.tile): void {
    const tileset = this.activeTileset;
    const tile = tileset?.tiles[index];
    if (!tileset || !tile) return;
    if (tileset.tiles.length >= MAX_TILES) {
      this.core.notify(`A tileset holds at most ${MAX_TILES} tiles`);
      return;
    }
    const at = tileset.tiles.length;
    if (
      this.change('Duplicate Tile', () => void (tileset.tiles = [...tileset.tiles, tile.slice()]))
    ) {
      this.setBrushTile(at);
    }
  }

  /** Deletes tile `index`, clearing the cells that placed it. */
  deleteTile(index = this.core.getState().tileBrush.tile): void {
    const tileset = this.activeTileset;
    if (!tileset || !tileset.tiles[index]) return;
    this.change('Delete Tile', () => removeTile(this.core.sprite, tileset, index));
    const { tile } = this.core.getState().tileBrush;
    if (tile >= tileset.tiles.length) this.setBrushTile(tileset.tiles.length - 1);
  }

  renameTileset(id: string, name: string): void {
    const tileset = this.core.sprite.tilesets.find((t) => t.id === id);
    const clean = name.trim();
    if (!tileset || !clean || clean === tileset.name) return;
    this.change('Rename Tileset', () => void (tileset.name = clean));
  }

  /** Moves the tileset's grid, cutting every cel that uses it into tiles again. */
  setTilesetOffset(id: string, offsetX: number, offsetY: number): void {
    const sprite = this.core.sprite;
    const tileset = sprite.tilesets.find((t) => t.id === id);
    if (!tileset) return;
    const x = clampTileOffset(offsetX, tileset.tileWidth);
    const y = clampTileOffset(offsetY, tileset.tileHeight);
    if (x === (tileset.offsetX ?? 0) && y === (tileset.offsetY ?? 0)) return;
    this.change('Tileset Grid', () => {
      tileset.offsetX = x;
      tileset.offsetY = y;
      for (const layer of sprite.layers) {
        if (layer.tilesetId === id) new Set(layer.cels).forEach(markStale);
      }
      reconcileTilemaps(sprite);
    });
  }

  // ---- live preview ----------------------------------------------------------------

  /** Whether the last stroke preview left placements drawn from preview tiles. */
  private previewing = false;

  /**
   * Shows a stroke on a tilemap layer in every placement of its tiles while
   * it's drawn (see `previewTileStroke`); with no stroke, puts the
   * placements back as the real tiles show them.
   */
  previewStroke(stroke: { layer: Layer; base: Uint32Array } | null): void {
    const sprite = this.core.sprite;
    if (stroke && stroke.layer.tilesetId) {
      if (previewTileStroke(sprite, stroke.layer, stroke.base) && !this.warned) {
        this.warned = true;
        this.core.notify('Place a tile first: only tiles can be painted');
      }
      this.previewing = true;
      return;
    }
    this.warned = false;
    if (this.previewing) {
      this.previewing = false;
      renderTilemaps(sprite);
    }
  }

  private warned = false;

  // ---- layers -----------------------------------------------------------------

  /** The chosen tileset, or a new one added to the sprite. */
  private tilesetFor(choice: TilesetChoice): Tileset {
    const sprite = this.core.sprite;
    const found = choice.tilesetId && sprite.tilesets.find((t) => t.id === choice.tilesetId);
    if (found) return found;
    const tileset = createTileset(
      `Tileset ${sprite.tilesets.length + 1}`,
      clampTileSize(choice.tileWidth),
      clampTileSize(choice.tileHeight),
    );
    sprite.tilesets = [...sprite.tilesets, tileset];
    return tileset;
  }

  /** Adds an empty tilemap layer above the active layer, in its group. */
  newTilemapLayer(name: string, choice: TilesetChoice): void {
    const { core } = this;
    core.settle();
    const sprite = core.sprite;
    const active = core.activeLayer;
    const index = sprite.layers.indexOf(active) + 1;
    const layer = createLayer(
      sprite.width,
      sprite.height,
      name.trim() || `Tilemap ${sprite.layers.filter((l) => l.tilesetId).length + 1}`,
      sprite.frames.length,
    );
    layer.groupId = active.groupId;
    const prev = core.getState().activeLayerId;
    const before = snapshotTilemaps(sprite);
    const tileset = this.tilesetFor(choice);
    layer.tilesetId = tileset.id;
    for (const cel of layer.cels)
      setCelTiles(cel, emptyCells(sprite.width, sprite.height, tileset));
    sprite.layers.splice(index, 0, layer);
    const after = snapshotTilemaps(sprite);
    core.history.push({
      label: 'New Tilemap Layer',
      undo: () => {
        sprite.layers.splice(sprite.layers.indexOf(layer), 1);
        restoreTilemaps(sprite, before);
        core.stage({ activeLayerId: prev, activeGroupId: null });
      },
      redo: () => {
        sprite.layers.splice(index, 0, layer);
        restoreTilemaps(sprite, after);
        core.stage({ activeLayerId: layer.id, activeGroupId: null });
      },
    });
    core.commit({
      activeLayerId: layer.id,
      activeGroupId: null,
      dirty: true,
      tileBrush: { tile: tileset.tiles.length ? 0 : -1, flags: 0 },
    });
  }

  /** Cuts the active pixel layer into tiles, making it a tilemap layer. */
  convertToTilemap(choice: TilesetChoice): void {
    const { core } = this;
    const layer = core.activeLayer;
    if (layer.tilesetId) {
      core.notify('Already a tilemap layer');
      return;
    }
    if (layer.reference) {
      core.notify("Reference layers can't be tilemaps");
      return;
    }
    let tileset: Tileset | undefined;
    const ok = this.change('Convert to Tilemap', () => {
      tileset = this.tilesetFor(choice);
      return convertToTilemap(core.sprite, layer, tileset);
    });
    if (!tileset) return;
    if (!ok && !layer.tilesetId) {
      core.notify(`That would take more than ${MAX_TILES} tiles; try a bigger tile size`);
      return;
    }
    const n = tileset.tiles.length;
    core.set({ tileBrush: { tile: n ? 0 : -1, flags: 0 } });
    core.notify(`${tileset.name}: ${n} tile${n === 1 ? '' : 's'}`);
  }

  /** Turns the active tilemap layer into a plain pixel layer. */
  convertToPixels(): void {
    const layer = this.core.activeLayer;
    if (!layer.tilesetId) {
      this.core.notify('Not a tilemap layer');
      return;
    }
    this.change('Convert to Pixel Layer', () => convertToPixels(layer));
  }

  /**
   * Marks tilemap cels to be cut into tiles again at the next history step
   * (after a change that moves pixels around, like a flip).
   */
  retile(cels: Iterable<Uint32Array>): void {
    for (const cel of cels) markStale(cel);
  }
}

function sameCells(a: CelTiles | undefined, b: CelTiles): boolean {
  if (!a || a.tilesetId !== b.tilesetId || a.cells.length !== b.cells.length) return false;
  for (let i = 0; i < a.cells.length; i++) if (a.cells[i] !== b.cells[i]) return false;
  return true;
}
