import { celOpacity, celTiles, setCelOpacity, setCelTiles } from './cels';
import { fromHex, isBlendMode, toHex, type BlendMode, type Color } from './color';
import {
  assertValidSize,
  createGroup,
  createLayer,
  DEFAULT_FRAME_MS,
  newId,
  type Group,
  type Sprite,
} from './sprite';
import { sanitizeExportPreset } from './exportPreset';
import { pruneGroups } from './groups';
import { MAX_SLICES, sanitizeSlice, type Slice } from './slices';
import { cleanTag, type Tag } from './tags';
import {
  cellTile,
  clampTileOffset,
  clampTileSize,
  createTileset,
  gridOf,
  MAX_TILES,
  reconcileTilemaps,
  renderTilemaps,
  type Tileset,
} from './tilemap';

/**
 * The `.raster` project format: UTF-8 JSON. Cel pixels are raw RGBA bytes,
 * row-major from the top-left, base64 encoded. See docs/file-format.md.
 */
export const FILE_EXTENSION = '.raster';
export const FORMAT_VERSION = 8;
export const MAX_RECENT_COLORS = 16;
export const MAX_FRAMES = 1000;

interface LayerJson {
  name: string;
  visible: boolean;
  locked: boolean;
  opacity: number;
  /** v6+. Absent means `normal`. */
  blendMode?: BlendMode;
  /** v6+. A reference layer: shown, never exported. */
  reference?: boolean;
  /** v6+. Index into `groups`, or null/absent at the top level. */
  group?: number | null;
  /** v7+. A tilemap layer: index into `tilesets`. */
  tileset?: number;
  /**
   * v2+: one entry per frame. v3: `{ link: n }` reuses frame n's cel (an
   * earlier frame of the same layer). v6: `{ data, opacity }` is a cel with
   * its own opacity. v7: a tilemap cel adds `tiles` (its cells as base64
   * little-endian uint32, Tiled-style values) and `columns`.
   */
  cels?: (string | { link: number } | CelJson)[];
  /** v1: the only image. */
  data?: string;
}

interface CelJson {
  data: string;
  opacity?: number;
  tiles?: string;
  columns?: number;
}

interface TilesetJson {
  name: string;
  tileWidth: number;
  tileHeight: number;
  /** Each tile's pixels, raw RGBA bytes, base64. */
  tiles: string[];
  /** v8+. Where the grid starts (0 to tile size − 1); missing means 0. */
  offsetX?: number;
  offsetY?: number;
}

interface RasterFileJson {
  format: 'raster';
  version: number;
  width: number;
  height: number;
  palette: string[];
  /** v2+. */
  frames?: { duration: number }[];
  /** v3+. v8 adds `direction` and `repeat` (left out when forward / forever). */
  tags?: Tag[];
  /** v4+. Absent means `rgb`. */
  colorMode?: 'rgb' | 'indexed';
  /** v5+. Recently used drawing colors, newest first. */
  recentColors?: string[];
  /** v7+. Slices (bounds in sprite pixels; center and pivot relative to them). */
  slices?: unknown[];
  /** v7+. Remembered export settings (Export Again, the command line). */
  export?: unknown;
  /** v6+. Layer groups; `parent` is an index into this list. */
  groups?: GroupJson[];
  /** v7+. Tilesets for tilemap layers. */
  tilesets?: TilesetJson[];
  layers: LayerJson[];
}

interface GroupJson {
  name: string;
  parent: number | null;
  visible: boolean;
  opacity: number;
  blendMode: BlendMode;
  collapsed: boolean;
}

export interface Project {
  sprite: Sprite;
  palette: Color[];
  /** Indexed color mode (pixels limited to the palette). */
  indexed?: boolean;
  /** Recently used drawing colors, newest first, at most `MAX_RECENT_COLORS`. */
  recentColors?: Color[];
}

function toBase64(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function fromBase64(text: string): Uint8Array {
  let bin: string;
  try {
    bin = atob(text);
  } catch {
    throw new FormatError('Pixel data is not valid base64.');
  }
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

const bytesOf = (a: Uint32Array) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);

/** Reads base64 uint32 data of exactly `count` values, or null. */
function uint32s(text: unknown, count: number): Uint32Array | null {
  if (typeof text !== 'string') return null;
  const bytes = fromBase64(text);
  if (bytes.length !== count * 4) return null;
  const out = new Uint32Array(count);
  new Uint8Array(out.buffer).set(bytes);
  return out;
}

function parseTilesets(list: unknown): Tileset[] {
  if (!Array.isArray(list)) return [];
  return list.slice(0, 256).map((t: Partial<TilesetJson> | null, i) => {
    const tw = clampTileSize(Number(t?.tileWidth));
    const th = clampTileSize(Number(t?.tileHeight));
    const tileset = createTileset(String(t?.name ?? `Tileset ${i + 1}`), tw, th);
    const ox = clampTileOffset(Number(t?.offsetX), tw);
    const oy = clampTileOffset(Number(t?.offsetY), th);
    if (ox) tileset.offsetX = ox;
    if (oy) tileset.offsetY = oy;
    tileset.tiles = (Array.isArray(t?.tiles) ? t.tiles : [])
      .slice(0, MAX_TILES)
      .map((data) => uint32s(data, tw * th))
      .filter((tile): tile is Uint32Array => tile !== null);
    return tileset;
  });
}

export function serializeProject({ sprite, palette, indexed, recentColors }: Project): string {
  const groupIndex = new Map(sprite.groups.map((g, i) => [g.id, i]));
  const tilesetIndex = new Map(sprite.tilesets.map((t, i) => [t.id, i]));
  const file: RasterFileJson = {
    format: 'raster',
    version: FORMAT_VERSION,
    width: sprite.width,
    height: sprite.height,
    palette: palette.map((c) => toHex(c)),
    frames: sprite.frames.map((f) => ({ duration: f.duration })),
    tags: sprite.tags.map(({ name, from, to, direction, repeat }) => ({
      name,
      from,
      to,
      ...(direction && direction !== 'forward' ? { direction } : {}),
      ...(repeat ? { repeat } : {}),
    })),
    colorMode: indexed ? 'indexed' : 'rgb',
    recentColors: (recentColors ?? []).map((c) => toHex(c)),
    ...(sprite.exportPreset ? { export: sprite.exportPreset } : {}),
    ...(sprite.slices.length
      ? {
          slices: sprite.slices.map(({ name, color, bounds, center, pivot }) => ({
            name,
            color,
            bounds,
            center,
            pivot,
          })),
        }
      : {}),
    groups: sprite.groups.map((g) => ({
      name: g.name,
      parent: g.parentId ? (groupIndex.get(g.parentId) ?? null) : null,
      visible: g.visible,
      opacity: g.opacity,
      blendMode: g.blendMode,
      collapsed: g.collapsed,
    })),
    ...(sprite.tilesets.length
      ? {
          tilesets: sprite.tilesets.map((t) => ({
            name: t.name,
            tileWidth: t.tileWidth,
            tileHeight: t.tileHeight,
            tiles: t.tiles.map((tile) => toBase64(bytesOf(tile))),
            ...(t.offsetX ? { offsetX: t.offsetX } : {}),
            ...(t.offsetY ? { offsetY: t.offsetY } : {}),
          })),
        }
      : {}),
    layers: sprite.layers.map((l) => {
      const tileset = l.tilesetId !== undefined ? tilesetIndex.get(l.tilesetId) : undefined;
      return {
        name: l.name,
        visible: l.visible,
        locked: l.locked,
        opacity: l.opacity,
        blendMode: l.blendMode,
        reference: l.reference,
        group: l.groupId ? (groupIndex.get(l.groupId) ?? null) : null,
        ...(tileset !== undefined ? { tileset } : {}),
        cels: l.cels.map((c, f) => {
          const first = l.cels.indexOf(c);
          if (first < f) return { link: first };
          const data = toBase64(bytesOf(c));
          const opacity = celOpacity(c);
          const tiles = tileset !== undefined ? celTiles(c) : undefined;
          if (tiles && tiles.tilesetId === l.tilesetId) {
            return {
              data,
              ...(opacity === 1 ? {} : { opacity }),
              tiles: toBase64(bytesOf(tiles.cells)),
              columns: tiles.columns,
            };
          }
          return opacity === 1 ? data : { data, opacity };
        }),
      };
    }),
  };
  return JSON.stringify(file);
}

/** Reads the v6 group list; bad parents (missing, or forming a loop) become top level. */
function parseGroups(list: unknown): Group[] {
  if (!Array.isArray(list)) return [];
  const groups = list.map((g: Partial<GroupJson> | null, i) => {
    const group = createGroup(String(g?.name ?? `Group ${i + 1}`));
    group.visible = g?.visible !== false;
    group.opacity = Math.min(1, Math.max(0, Number(g?.opacity ?? 1)));
    group.blendMode = isBlendMode(g?.blendMode) ? g.blendMode : 'normal';
    group.collapsed = g?.collapsed === true;
    return group;
  });
  list.forEach((g: Partial<GroupJson> | null, i) => {
    const p = g?.parent;
    if (Number.isInteger(p) && p !== i && groups[p as number])
      groups[i].parentId = groups[p as number].id;
  });
  // Break parent loops.
  const byId = new Map(groups.map((g) => [g.id, g]));
  for (const g of groups) {
    const seen = new Set<string>([g.id]);
    for (let p = g.parentId; p; p = byId.get(p)?.parentId ?? null) {
      if (seen.has(p)) {
        g.parentId = null;
        break;
      }
      seen.add(p);
    }
  }
  return groups;
}

const withPrunedGroups = (sprite: Sprite): Sprite => {
  pruneGroups(sprite);
  return sprite;
};

export class FormatError extends Error {
  override name = 'FormatError';
}

export function parseProject(text: string): Project {
  let json: RasterFileJson;
  try {
    json = JSON.parse(text);
  } catch {
    throw new FormatError('File is not valid JSON.');
  }
  if (json?.format !== 'raster') throw new FormatError('Not a Raster project file.');
  if (typeof json.version !== 'number' || json.version > FORMAT_VERSION) {
    throw new FormatError(`Unsupported file version ${json.version}. Update Raster to open it.`);
  }
  const { width, height } = json;
  try {
    assertValidSize(width, height);
  } catch (e) {
    throw new FormatError((e as Error).message);
  }
  if (!Array.isArray(json.layers) || json.layers.length === 0) {
    throw new FormatError('Project has no layers.');
  }

  const frames = (json.version >= 2 && Array.isArray(json.frames) ? json.frames : [{}]).map(
    (f: { duration?: number }) => ({
      duration: Math.max(10, Math.round(Number(f?.duration) || DEFAULT_FRAME_MS)),
    }),
  );
  if (frames.length === 0 || frames.length > MAX_FRAMES) {
    throw new FormatError(`Projects need 1 to ${MAX_FRAMES} frames.`);
  }

  const groups = parseGroups(json.version >= 6 ? json.groups : undefined);
  const tilesets = parseTilesets(json.version >= 7 ? json.tilesets : undefined);

  const layers = json.layers.map((l, i) => {
    const layer = createLayer(width, height, String(l.name ?? `Layer ${i + 1}`), frames.length);
    const cels = json.version >= 2 ? l.cels : [l.data];
    if (!Array.isArray(cels) || cels.length !== frames.length) {
      throw new FormatError(`Layer "${layer.name}" needs one cel per frame.`);
    }
    const tileset = Number.isInteger(l.tileset) ? tilesets[l.tileset as number] : undefined;
    if (tileset) layer.tilesetId = tileset.id;
    cels.forEach((entry, f) => {
      let data = entry;
      let opacity = 1;
      if (typeof entry === 'object' && entry !== null && 'data' in entry) {
        data = entry.data;
        opacity = Number(entry.opacity);
        if (tileset) readCelTiles(layer.cels[f], entry, tileset, width, height);
      } else if (typeof entry === 'object' && entry !== null) {
        const link = (entry as { link: number }).link;
        if (!Number.isInteger(link) || link < 0 || link >= f) {
          throw new FormatError(`Layer "${layer.name}" has a bad cel link.`);
        }
        layer.cels[f] = layer.cels[link];
        return;
      }
      const bytes = fromBase64(String(data ?? ''));
      if (bytes.length !== width * height * 4) {
        throw new FormatError(`Layer "${layer.name}" has the wrong amount of pixel data.`);
      }
      new Uint8Array(layer.cels[f].buffer).set(bytes);
      if (Number.isFinite(opacity) && opacity !== 1) setCelOpacity(layer.cels[f], opacity);
    });
    layer.visible = l.visible !== false;
    layer.locked = l.locked === true;
    layer.opacity = Math.min(1, Math.max(0, Number(l.opacity ?? 1)));
    layer.blendMode = isBlendMode(l.blendMode) ? l.blendMode : 'normal';
    layer.reference = l.reference === true;
    layer.groupId = Number.isInteger(l.group) ? (groups[l.group as number]?.id ?? null) : null;
    layer.pixels = layer.cels[0];
    return layer;
  });

  const tags = (Array.isArray(json.tags) ? json.tags : [])
    .filter((t) => t && Number.isFinite(t.from) && Number.isFinite(t.to))
    .map((t) => cleanTag(t, frames.length));

  const palette = (Array.isArray(json.palette) ? json.palette : [])
    .map((h) => fromHex(String(h)))
    .filter((c): c is Color => c !== null);

  const recentColors = (
    json.version >= 5 && Array.isArray(json.recentColors) ? json.recentColors : []
  )
    .map((h) => fromHex(String(h)))
    .filter((c, i, all): c is Color => c !== null && all.indexOf(c) === i)
    .slice(0, MAX_RECENT_COLORS);

  const sprite: Sprite = withPrunedGroups({
    width,
    height,
    layers,
    groups,
    frames,
    tags,
    tilesets,
    slices: (json.version >= 7 && Array.isArray(json.slices) ? json.slices : [])
      .map((s) => sanitizeSlice(s, newId()))
      .filter((s): s is Slice => s !== null)
      .slice(0, MAX_SLICES),
    ...(json.version >= 7 && json.export
      ? { exportPreset: sanitizeExportPreset(json.export) }
      : {}),
  });
  // The cells are what counts: draw them, then cut any cel saved without
  // usable cells into tiles.
  renderTilemaps(sprite);
  reconcileTilemaps(sprite);
  sprite.layers.forEach((l) => (l.pixels = l.cels[0]));

  return {
    sprite,
    palette,
    indexed: json.colorMode === 'indexed',
    recentColors,
  };
}

/** Reads a v7 tilemap cel's cells; values pointing past the tileset become empty. */
function readCelTiles(
  cel: Uint32Array,
  entry: CelJson,
  tileset: Tileset,
  width: number,
  height: number,
): void {
  const { columns, rows } = gridOf(width, height, tileset);
  if (entry.columns !== columns) return;
  const cells = uint32s(entry.tiles, columns * rows);
  if (!cells) return;
  const count = tileset.tiles.length;
  for (let i = 0; i < cells.length; i++) {
    const t = cellTile(cells[i]);
    if (t < 0 || t >= count) cells[i] = 0;
  }
  setCelTiles(cel, { tilesetId: tileset.id, columns, cells });
}
