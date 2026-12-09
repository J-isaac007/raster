import { celTiles, setCelTiles, type CelTiles } from './cels';
import { newId, type Layer, type Sprite, type Surface } from './sprite';

/**
 * Tilemaps. A tileset is a list of same-size tiles. A tilemap layer points at
 * one tileset (`Layer.tilesetId`), and each of its cels carries a grid of
 * cells (see `CelTiles` in cels.ts) that says which tile sits where.
 *
 * The layer's ordinary pixels stay a rendered copy of its cells, so drawing,
 * compositing, exports and thumbnails work as for any layer. After any edit,
 * `reconcileTilemaps` brings the two back in line: pixels painted over a tile
 * are written into the tile (and every placement of it updates), and cels
 * whose grid no longer fits (a resized sprite, a cel moved in from another
 * layer) are cut into tiles again.
 *
 * Cell values follow Tiled: 0 is empty, otherwise the tile index + 1 in the
 * low 29 bits, plus flip bits. Flips apply diagonal first, then horizontal,
 * then vertical. Tiles, tile arrays and cell arrays are never changed in
 * place, so undo snapshots can keep references.
 */

export interface Tileset {
  id: string;
  name: string;
  tileWidth: number;
  tileHeight: number;
  /** Tile pixels, `tileWidth × tileHeight` each, row-major. */
  tiles: Uint32Array[];
  /**
   * Where the grid starts: vertical grid lines sit at x = offsetX + n ×
   * tileWidth (and likewise for y). 0 to tile size − 1; missing means 0.
   */
  offsetX?: number;
  offsetY?: number;
}

export const FLIP_X = 0x80000000;
export const FLIP_Y = 0x40000000;
/** Swaps x and y (with FLIP_X, a quarter turn clockwise). Square tiles only. */
export const FLIP_D = 0x20000000;
export const FLIP_BITS = (FLIP_X | FLIP_Y | FLIP_D) >>> 0;
export const TILE_INDEX = 0x1fffffff;
export const MAX_TILES = 16384;
export const MAX_TILE_SIZE = 256;

/** Every flip combination, the plain tile first. */
const ALL_FLAGS = [
  0,
  FLIP_X,
  FLIP_Y,
  FLIP_X | FLIP_Y,
  FLIP_D,
  FLIP_D | FLIP_X,
  FLIP_D | FLIP_Y,
  FLIP_D | FLIP_X | FLIP_Y,
].map((f) => f >>> 0);

/** The tile index in a cell value, or -1 for an empty cell. */
export const cellTile = (value: number): number => (value & TILE_INDEX) - 1;
export const cellFlags = (value: number): number => (value & FLIP_BITS) >>> 0;
export const cellValue = (tile: number, flags = 0): number => ((tile + 1) | flags) >>> 0;

export function createTileset(name: string, tileWidth: number, tileHeight: number): Tileset {
  return { id: newId(), name, tileWidth, tileHeight, tiles: [] };
}

/** A whole number of tile pixels from 1 to MAX_TILE_SIZE (16 when blank). */
export const clampTileSize = (n: number): number =>
  Math.min(MAX_TILE_SIZE, Math.max(1, Math.round(n) || 16));

/** The tileset a layer draws with, or undefined for a pixel layer. */
export function tilesetOf(sprite: Sprite, layer: Layer): Tileset | undefined {
  return layer.tilesetId ? sprite.tilesets.find((t) => t.id === layer.tilesetId) : undefined;
}

export const isTilemap = (sprite: Sprite, layer: Layer): boolean => !!tilesetOf(sprite, layer);

/** A grid offset that fits the tile size (0 to size − 1). */
export const clampTileOffset = (n: number, size: number): number =>
  Math.min(size - 1, Math.max(0, Math.round(Number(n)) || 0));

/**
 * The top-left corner of cell 0: the grid offset, moved back a whole tile
 * when the offset leaves a gap at the sprite's edge (so cell 0 may start
 * outside the sprite).
 */
export function gridOrigin(tileset: Tileset): { x: number; y: number } {
  const ox = tileset.offsetX ?? 0;
  const oy = tileset.offsetY ?? 0;
  return { x: ox ? ox - tileset.tileWidth : 0, y: oy ? oy - tileset.tileHeight : 0 };
}

/** The cell grid that covers the sprite, starting at `gridOrigin`. */
export function gridOf(
  width: number,
  height: number,
  tileset: Tileset,
): { columns: number; rows: number; originX: number; originY: number } {
  const o = gridOrigin(tileset);
  return {
    columns: Math.ceil((width - o.x) / tileset.tileWidth),
    rows: Math.ceil((height - o.y) / tileset.tileHeight),
    originX: o.x,
    originY: o.y,
  };
}

/** The cell index under sprite pixel (x, y), or -1 outside the sprite. */
export function cellIndexAt(sprite: Sprite, tileset: Tileset, x: number, y: number): number {
  if (x < 0 || y < 0 || x >= sprite.width || y >= sprite.height) return -1;
  const { columns, originX, originY } = gridOf(sprite.width, sprite.height, tileset);
  return (
    Math.floor((y - originY) / tileset.tileHeight) * columns +
    Math.floor((x - originX) / tileset.tileWidth)
  );
}

/** The tile pixel shown at (ox, oy) of a cell placed with `flags`. */
export function sourceIndex(flags: number, ox: number, oy: number, tw: number, th: number): number {
  const x = flags & FLIP_X ? tw - 1 - ox : ox;
  const y = flags & FLIP_Y ? th - 1 - oy : oy;
  return flags & FLIP_D ? x * tw + y : y * tw + x;
}

/** A tile as it looks placed with `flags`. */
export function placeTile(tile: Uint32Array, flags: number, tw: number, th: number): Uint32Array {
  if (!flags) return tile;
  const out = new Uint32Array(tw * th);
  for (let oy = 0; oy < th; oy++) {
    for (let ox = 0; ox < tw; ox++) out[oy * tw + ox] = tile[sourceIndex(flags, ox, oy, tw, th)];
  }
  return out;
}

/** Where a pixel of an n×n tile ends up when placed with `flags`. */
function forward(flags: number, x: number, y: number, n: number): [number, number] {
  if (flags & FLIP_D) [x, y] = [y, x];
  if (flags & FLIP_X) x = n - 1 - x;
  if (flags & FLIP_Y) y = n - 1 - y;
  return [x, y];
}

/** The flags for placing with `first`, then flipping or turning the result by `then`. */
export function composeFlags(first: number, then: number): number {
  const points: [number, number][] = [
    [0, 0],
    [1, 0],
    [0, 1],
    [2, 1],
  ];
  return (
    ALL_FLAGS.find((h) =>
      points.every(([x, y]) => {
        const [ax, ay] = forward(h, x, y, 3);
        const [mx, my] = forward(first, x, y, 3);
        const [bx, by] = forward(then, mx, my, 3);
        return ax === bx && ay === by;
      }),
    ) ?? 0
  );
}

/** The brush's flip and turn actions, applied after its current flags. */
export const TILE_TRANSFORMS = {
  flipX: FLIP_X,
  flipY: FLIP_Y,
  rotate: (FLIP_D | FLIP_X) >>> 0,
} as const;

/** Renders cells into `out` (the sprite's size), clearing it first. */
export function renderCells(
  out: Uint32Array,
  width: number,
  height: number,
  tileset: Tileset,
  entry: CelTiles,
): void {
  out.fill(0);
  for (let i = 0; i < entry.cells.length; i++) renderCell(out, width, height, tileset, entry, i);
}

/** Renders one cell into `out` (the sprite's size): its tile, or transparent if empty. */
export function renderCell(
  out: Uint32Array,
  width: number,
  height: number,
  tileset: Tileset,
  entry: CelTiles,
  index: number,
): void {
  const { tileWidth: tw, tileHeight: th } = tileset;
  const o = gridOrigin(tileset);
  const cx = o.x + (index % entry.columns) * tw;
  const cy = o.y + Math.floor(index / entry.columns) * th;
  const value = entry.cells[index];
  const tile = value ? tileset.tiles[cellTile(value)] : undefined;
  const flags = cellFlags(value);
  for (let oy = 0; oy < th; oy++) {
    const py = cy + oy;
    if (py >= height) break;
    if (py < 0) continue;
    for (let ox = 0; ox < tw; ox++) {
      const px = cx + ox;
      if (px >= width) break;
      if (px < 0) continue;
      out[py * width + px] = tile ? tile[sourceIndex(flags, ox, oy, tw, th)] : 0;
    }
  }
}

const isTransparent = (c: number) => c >>> 24 === 0;

/** FNV-1a over pixel values, with every transparent pixel counted as 0. */
function hashPixels(p: Uint32Array): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < p.length; i++) {
    h ^= isTransparent(p[i]) ? 0 : p[i];
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function samePixels(a: Uint32Array, b: Uint32Array): boolean {
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i] && !(isTransparent(a[i]) && isTransparent(b[i]))) return false;
  }
  return true;
}

/**
 * Finds tiles by content, in every placement (flips, and turns for square
 * tiles), adding tiles it doesn't have yet. `tiles` is a new array whenever a
 * tile was added.
 */
export class TileMatcher {
  tiles: Tileset['tiles'];
  added = 0;
  private byHash = new Map<number, { tile: number; flags: number; image: Uint32Array }[]>();
  private readonly orientations: number[];

  constructor(private readonly tileset: Tileset) {
    this.tiles = tileset.tiles;
    const { tileWidth: tw, tileHeight: th } = tileset;
    this.orientations = tw === th ? ALL_FLAGS : ALL_FLAGS.filter((f) => !(f & FLIP_D));
    tileset.tiles.forEach((t, i) => this.index(t, i));
  }

  private index(tile: Uint32Array, i: number): void {
    const { tileWidth: tw, tileHeight: th } = this.tileset;
    for (const flags of this.orientations) {
      const image = placeTile(tile, flags, tw, th);
      const h = hashPixels(image);
      const list = this.byHash.get(h);
      if (list) list.push({ tile: i, flags, image });
      else this.byHash.set(h, [{ tile: i, flags, image }]);
    }
  }

  /** The cell value showing `image`: 0 if it's transparent, else a matching (or new) tile. */
  valueFor(image: Uint32Array): number {
    if (image.every(isTransparent)) return 0;
    const found = this.byHash.get(hashPixels(image))?.find((m) => samePixels(m.image, image));
    if (found) return cellValue(found.tile, found.flags);
    const tile = image.map((c) => (isTransparent(c) ? 0 : c));
    if (this.added === 0) this.tiles = [...this.tiles];
    this.tiles.push(tile);
    this.added++;
    this.index(tile, this.tiles.length - 1);
    return cellValue(this.tiles.length - 1);
  }
}

/** Cuts a sprite-size image into cells of `tileset`, matching or adding tiles. */
export function tileImage(
  pixels: Uint32Array,
  width: number,
  height: number,
  tileset: Tileset,
  matcher: TileMatcher,
): CelTiles {
  const { tileWidth: tw, tileHeight: th } = tileset;
  const { columns, rows, originX, originY } = gridOf(width, height, tileset);
  const cells = new Uint32Array(columns * rows);
  const image = new Uint32Array(tw * th);
  for (let cy = 0; cy < rows; cy++) {
    for (let cx = 0; cx < columns; cx++) {
      image.fill(0);
      for (let oy = 0; oy < th; oy++) {
        const py = originY + cy * th + oy;
        if (py >= height) break;
        if (py < 0) continue;
        for (let ox = 0; ox < tw; ox++) {
          const px = originX + cx * tw + ox;
          if (px >= width) break;
          if (px < 0) continue;
          image[oy * tw + ox] = pixels[py * width + px];
        }
      }
      cells[cy * columns + cx] = matcher.valueFor(image);
    }
  }
  return { tilesetId: tileset.id, columns, cells };
}

/** An empty grid of cells for `tileset` at the sprite's size. */
export function emptyCells(width: number, height: number, tileset: Tileset): CelTiles {
  const { columns, rows } = gridOf(width, height, tileset);
  return { tilesetId: tileset.id, columns, cells: new Uint32Array(columns * rows) };
}

function fits(entry: CelTiles | undefined, tileset: Tileset, columns: number, rows: number) {
  return (
    !!entry &&
    entry.tilesetId === tileset.id &&
    entry.columns === columns &&
    entry.cells.length === columns * rows
  );
}

/** The tilemap layers and the tileset each draws with. */
function tilemapLayers(sprite: Sprite): { layer: Layer; tileset: Tileset }[] {
  const out: { layer: Layer; tileset: Tileset }[] = [];
  for (const layer of sprite.layers) {
    const tileset = tilesetOf(sprite, layer);
    if (tileset) out.push({ layer, tileset });
  }
  return out;
}

/** Re-renders the pixels of every tilemap cel (only those using `only`, if given). */
export function renderTilemaps(sprite: Sprite, only?: ReadonlySet<Tileset>): void {
  const { width, height } = sprite;
  for (const { layer, tileset } of tilemapLayers(sprite)) {
    if (only && !only.has(tileset)) continue;
    const { columns, rows } = gridOf(width, height, tileset);
    for (const cel of new Set(layer.cels)) {
      const entry = celTiles(cel);
      if (fits(entry, tileset, columns, rows)) renderCells(cel, width, height, tileset, entry!);
    }
  }
}

/** Cels whose pixels moved as a whole (a flip, a resize): cut into tiles again, not written back. */
const stale = new WeakSet<Uint32Array>();

/**
 * Marks a tilemap cel to be cut into tiles again at the next reconcile, instead
 * of having its changed pixels written into its tiles.
 */
export function markStale(cel: Uint32Array): void {
  stale.add(cel);
}

export interface ReconcileResult {
  /** Tiles or cells changed. */
  changed: boolean;
  /** Some painted pixels fell on empty cells and were dropped. */
  emptyPainted: boolean;
}

/**
 * Brings tilemap cells, tiles and pixels back in line after an edit (see the
 * top of this file). Pixels that differ from what the cells show are written
 * into their tiles, except over empty cells, where they're dropped. Cels
 * whose grid doesn't fit their layer are cut into tiles again. Every changed
 * tileset's placements are then re-rendered.
 */
export function reconcileTilemaps(sprite: Sprite): ReconcileResult {
  const result: ReconcileResult = { changed: false, emptyPainted: false };
  const layers = tilemapLayers(sprite);
  if (layers.length === 0) return result;
  const { width, height } = sprite;
  const shown = new Uint32Array(width * height);
  const matchers = new Map<Tileset, TileMatcher>();
  /** Per tileset: tile index → (tile pixel → new color). */
  const writes = new Map<Tileset, Map<number, Map<number, number>>>();
  const touched = new Set<Tileset>();

  for (const { layer, tileset } of layers) {
    const { tileWidth: tw, tileHeight: th } = tileset;
    const { columns, rows, originX, originY } = gridOf(width, height, tileset);
    for (const cel of new Set(layer.cels)) {
      const entry = celTiles(cel);
      const wasStale = stale.delete(cel);
      if (wasStale || !fits(entry, tileset, columns, rows)) {
        if (cel.every(isTransparent)) {
          setCelTiles(cel, emptyCells(width, height, tileset));
          continue;
        }
        let matcher = matchers.get(tileset);
        if (!matcher) matchers.set(tileset, (matcher = new TileMatcher(tileset)));
        setCelTiles(cel, tileImage(cel, width, height, tileset, matcher));
        result.changed = true;
        touched.add(tileset);
        continue;
      }
      renderCells(shown, width, height, tileset, entry!);
      for (let i = 0; i < cel.length; i++) {
        const now = cel[i];
        const was = shown[i];
        if (now === was || (isTransparent(now) && isTransparent(was))) continue;
        const x = (i % width) - originX;
        const y = Math.floor(i / width) - originY;
        const value = entry!.cells[Math.floor(y / th) * columns + Math.floor(x / tw)];
        touched.add(tileset);
        if (!value) {
          result.emptyPainted = true;
          continue;
        }
        let byTile = writes.get(tileset);
        if (!byTile) writes.set(tileset, (byTile = new Map()));
        const tile = cellTile(value);
        let pixels = byTile.get(tile);
        if (!pixels) byTile.set(tile, (pixels = new Map()));
        pixels.set(
          sourceIndex(cellFlags(value), x % tw, y % th, tw, th),
          isTransparent(now) ? 0 : now,
        );
      }
    }
  }

  for (const [tileset, matcher] of matchers) if (matcher.added) tileset.tiles = matcher.tiles;
  for (const [tileset, byTile] of writes) {
    const tiles = [...tileset.tiles];
    for (const [t, pixels] of byTile) {
      if (!tiles[t]) continue;
      const tile = tiles[t].slice();
      for (const [i, c] of pixels) tile[i] = c;
      tiles[t] = tile;
    }
    tileset.tiles = tiles;
    result.changed = true;
  }
  if (touched.size) renderTilemaps(sprite, touched);
  return result;
}

/**
 * Shows a stroke in progress on a tilemap layer everywhere its tiles are
 * placed: the pixels `layer` has changed since `base` go into copies of the
 * tiles, and every placement of the tileset is drawn from those (paint over
 * empty cells disappears). The real tiles are untouched; the stroke's undo
 * step writes them as usual (`reconcileTilemaps`). True if paint fell on
 * empty cells.
 */
export function previewTileStroke(sprite: Sprite, layer: Layer, base: Uint32Array): boolean {
  const tileset = tilesetOf(sprite, layer);
  const cel = layer.pixels;
  const entry = celTiles(cel);
  const { width, height } = sprite;
  if (!tileset) return false;
  const { columns, rows, originX, originY } = gridOf(width, height, tileset);
  if (!fits(entry, tileset, columns, rows)) return false;
  const { tileWidth: tw, tileHeight: th } = tileset;
  const tiles = [...tileset.tiles];
  const copied = new Set<number>();
  let emptyPainted = false;
  for (let i = 0; i < cel.length; i++) {
    const now = cel[i];
    const was = base[i];
    if (now === was || (isTransparent(now) && isTransparent(was))) continue;
    const x = (i % width) - originX;
    const y = Math.floor(i / width) - originY;
    const value = entry!.cells[Math.floor(y / th) * columns + Math.floor(x / tw)];
    if (!value) {
      emptyPainted = true;
      continue;
    }
    const t = cellTile(value);
    if (!tiles[t]) continue;
    if (!copied.has(t)) {
      tiles[t] = tiles[t].slice();
      copied.add(t);
    }
    tiles[t][sourceIndex(cellFlags(value), x % tw, y % th, tw, th)] = isTransparent(now) ? 0 : now;
  }
  const preview: Tileset = { ...tileset, tiles };
  for (const { layer: l, tileset: t } of tilemapLayers(sprite)) {
    if (t !== tileset) continue;
    for (const c of new Set(l.cels)) {
      const e = celTiles(c);
      if (fits(e, tileset, columns, rows)) renderCells(c, width, height, preview, e!);
    }
  }
  return emptyPainted;
}

/** How many cells place each tile of `tileset`, over every tilemap layer and frame. */
export function tileUses(sprite: Sprite, tileset: Tileset): number[] {
  const counts = new Array<number>(tileset.tiles.length).fill(0);
  for (const { layer, tileset: t } of tilemapLayers(sprite)) {
    if (t !== tileset) continue;
    for (const cel of new Set(layer.cels)) {
      const entry = celTiles(cel);
      if (!entry || entry.tilesetId !== tileset.id) continue;
      for (const v of entry.cells)
        if (v && counts[cellTile(v)] !== undefined) counts[cellTile(v)]++;
    }
  }
  return counts;
}

/** Rewrites every cel's cells that use `tileset` through `fn` (new arrays). */
export function mapTilesetCells(
  sprite: Sprite,
  tileset: Tileset,
  fn: (value: number) => number,
): void {
  for (const layer of sprite.layers) {
    for (const cel of new Set(layer.cels)) {
      const entry = celTiles(cel);
      if (!entry || entry.tilesetId !== tileset.id) continue;
      setCelTiles(cel, { ...entry, cells: entry.cells.map(fn) });
    }
  }
}

/** Removes tile `index`, clearing the cells that placed it. Re-renders. */
export function removeTile(sprite: Sprite, tileset: Tileset, index: number): void {
  tileset.tiles = tileset.tiles.filter((_, i) => i !== index);
  mapTilesetCells(sprite, tileset, (v) => {
    if (!v) return 0;
    const t = cellTile(v);
    if (t === index) return 0;
    return t > index ? cellValue(t - 1, cellFlags(v)) : v;
  });
  renderTilemaps(sprite, new Set([tileset]));
}

/**
 * Turns `layer` into a tilemap layer of `tileset`, cutting every cel into
 * tiles (matching existing ones, flips included). False, with nothing
 * changed, if that would take more than MAX_TILES tiles.
 */
export function convertToTilemap(sprite: Sprite, layer: Layer, tileset: Tileset): boolean {
  const matcher = new TileMatcher(tileset);
  const entries = new Map<Uint32Array, CelTiles>();
  for (const cel of new Set(layer.cels)) {
    entries.set(cel, tileImage(cel, sprite.width, sprite.height, tileset, matcher));
    if (matcher.tiles.length > MAX_TILES) return false;
  }
  tileset.tiles = matcher.tiles;
  for (const [cel, entry] of entries) setCelTiles(cel, entry);
  layer.tilesetId = tileset.id;
  renderTilemaps(sprite, new Set([tileset]));
  return true;
}

/** Turns a tilemap layer back into a plain pixel layer (its pixels stay). */
export function convertToPixels(layer: Layer): void {
  delete layer.tilesetId;
  for (const cel of new Set(layer.cels)) setCelTiles(cel, undefined);
}

/** Tilesets no layer uses any more. */
export function unusedTilesets(sprite: Sprite): Tileset[] {
  const used = new Set(sprite.layers.map((l) => l.tilesetId).filter(Boolean));
  return sprite.tilesets.filter((t) => !used.has(t.id));
}

/**
 * Everything about tilemaps that edits change, by reference (tiles and cells
 * are never changed in place). See `restoreTilemaps`.
 */
export interface TilemapSnapshot {
  tilesets: Tileset[];
  tiles: Tileset['tiles'][];
  names: string[];
  offsets: [number, number][];
  layers: Map<Layer, string | undefined>;
  cels: Map<Uint32Array, CelTiles | undefined>;
}

export function snapshotTilemaps(sprite: Sprite): TilemapSnapshot {
  const cels = new Map<Uint32Array, CelTiles | undefined>();
  for (const layer of sprite.layers) for (const cel of layer.cels) cels.set(cel, celTiles(cel));
  return {
    tilesets: [...sprite.tilesets],
    tiles: sprite.tilesets.map((t) => t.tiles),
    names: sprite.tilesets.map((t) => t.name),
    offsets: sprite.tilesets.map((t) => [t.offsetX ?? 0, t.offsetY ?? 0]),
    layers: new Map(sprite.layers.map((l) => [l, l.tilesetId])),
    cels,
  };
}

/** Puts tilesets, tilemap layers and cells back as snapshotted, and re-renders. */
export function restoreTilemaps(sprite: Sprite, snap: TilemapSnapshot): void {
  sprite.tilesets = [...snap.tilesets];
  snap.tilesets.forEach((t, i) => {
    t.tiles = snap.tiles[i];
    t.name = snap.names[i];
    [t.offsetX, t.offsetY] = snap.offsets[i];
  });
  for (const [layer, id] of snap.layers) {
    if (id) layer.tilesetId = id;
    else delete layer.tilesetId;
  }
  for (const [cel, entry] of snap.cels) setCelTiles(cel, entry);
  renderTilemaps(sprite);
}

/** True if the snapshot shows tilemaps differently from the sprite now. */
export function tilemapsChanged(sprite: Sprite, snap: TilemapSnapshot): boolean {
  const now = snapshotTilemaps(sprite);
  if (now.tilesets.length !== snap.tilesets.length) return true;
  if (now.tilesets.some((t, i) => t !== snap.tilesets[i] || now.tiles[i] !== snap.tiles[i]))
    return true;
  if (now.names.some((n, i) => n !== snap.names[i])) return true;
  if (now.offsets.some(([x, y], i) => x !== snap.offsets[i][0] || y !== snap.offsets[i][1])) {
    return true;
  }
  for (const [layer, id] of now.layers) if (snap.layers.get(layer) !== id) return true;
  for (const [cel, entry] of now.cels) if (snap.cels.get(cel) !== entry) return true;
  return false;
}

/**
 * The tileset as one image: tiles left to right, top to bottom, `columns`
 * per row (all of them in one row when 0).
 */
export function tilesetSheet(tileset: Tileset, columns = 0): Surface {
  const n = tileset.tiles.length;
  const { tileWidth: tw, tileHeight: th } = tileset;
  const cols = Math.max(1, Math.min(n, columns > 0 ? columns : n));
  const rows = Math.max(1, Math.ceil(n / cols));
  const width = cols * tw;
  const height = rows * th;
  const pixels = new Uint32Array(width * height);
  tileset.tiles.forEach((tile, i) => {
    const x0 = (i % cols) * tw;
    const y0 = Math.floor(i / cols) * th;
    for (let y = 0; y < th; y++)
      pixels.set(tile.subarray(y * tw, (y + 1) * tw), (y0 + y) * width + x0);
  });
  return { width, height, pixels };
}
