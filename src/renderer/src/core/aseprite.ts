import { setCelOpacity } from './cels';
import { rgba, type BlendMode, type Color } from './color';
import { FormatError, MAX_FRAMES, type Project } from './format';
import { pruneGroups } from './groups';
import { MAX_SLICES, SLICE_COLORS, sanitizeSlice, type Slice } from './slices';
import {
  assertValidSize,
  createGroup,
  createLayer,
  DEFAULT_FRAME_MS,
  newId,
  showFrame,
  type Group,
  type Layer,
  type Sprite,
} from './sprite';
import { cleanTag, TAG_DIRECTIONS, type Tag } from './tags';
import {
  clampTileSize,
  createTileset,
  FLIP_D,
  FLIP_X,
  FLIP_Y,
  MAX_TILES,
  reconcileTilemaps,
  sourceIndex,
  type Tileset,
} from './tilemap';

/**
 * Opening Aseprite files (.ase / .aseprite), read-only. Pure: zlib data is
 * inflated by the function passed in (DecompressionStream in the page, zlib
 * in the command line). See https://github.com/aseprite/aseprite/blob/main/docs/ase-file-specs.md
 *
 * What comes across: frames and durations; layers (normal, group, tilemap)
 * with visibility, lock, opacity, blend mode and reference; cels (raw,
 * compressed, linked, tilemap) at their offsets with their opacity; RGBA,
 * grayscale and indexed pixels; the palette; tags; slices (their first key);
 * and tilesets stored in the file. Anything Raster can't show is listed in
 * `notes` so the app can say what changed.
 */

/** zlib-wrapped deflate data in, raw bytes out. */
export type Inflate = (data: Uint8Array) => Uint8Array | Promise<Uint8Array>;

export const ASEPRITE_EXTENSIONS = ['.ase', '.aseprite'] as const;

export const isAsepriteFile = (name: string): boolean =>
  ASEPRITE_EXTENSIONS.some((ext) => name.toLowerCase().endsWith(ext));

/** True if the bytes start like an Aseprite file (magic number 0xA5E0 at byte 4). */
export const isAsepriteData = (bytes: Uint8Array): boolean =>
  bytes.length >= 128 && bytes[4] === 0xe0 && bytes[5] === 0xa5;

export interface AsepriteResult {
  project: Project;
  /** What didn't come across exactly, in a few words each. */
  notes: string[];
}

const HEADER_MAGIC = 0xa5e0;
const FRAME_MAGIC = 0xf1fa;

/** Aseprite's blend modes in file order, mapped to the nearest of Raster's. */
const BLEND: (BlendMode | null)[] = [
  'normal',
  'multiply',
  'screen',
  'overlay',
  'darken',
  'lighten',
  null, // color dodge
  null, // color burn
  null, // hard light
  null, // soft light
  'difference',
  null, // exclusion
  null, // hue
  null, // saturation
  null, // color
  null, // luminosity
  'add', // addition
  null, // subtract
  null, // divide
];

const damaged = () => new FormatError('This Aseprite file is damaged or cut short.');

/** Little-endian reads with bounds checks. */
class Reader {
  private readonly view: DataView;
  pos = 0;

  constructor(readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  private need(n: number): void {
    if (n < 0 || this.pos + n > this.bytes.length) throw damaged();
  }
  byte(): number {
    this.need(1);
    return this.view.getUint8(this.pos++);
  }
  word(): number {
    this.need(2);
    const v = this.view.getUint16(this.pos, true);
    this.pos += 2;
    return v;
  }
  short(): number {
    this.need(2);
    const v = this.view.getInt16(this.pos, true);
    this.pos += 2;
    return v;
  }
  dword(): number {
    this.need(4);
    const v = this.view.getUint32(this.pos, true);
    this.pos += 4;
    return v;
  }
  long(): number {
    this.need(4);
    const v = this.view.getInt32(this.pos, true);
    this.pos += 4;
    return v;
  }
  skip(n: number): void {
    this.need(n);
    this.pos += n;
  }
  take(n: number): Uint8Array {
    this.need(n);
    const out = this.bytes.subarray(this.pos, this.pos + n);
    this.pos += n;
    return out;
  }
  string(): string {
    const n = this.word();
    return new TextDecoder().decode(this.take(n));
  }
}

/** A cel's pixels at its own size, before placing it on the canvas. */
interface CelImage {
  x: number;
  y: number;
  width: number;
  height: number;
  pixels: Uint32Array;
}

export async function parseAseprite(bytes: Uint8Array, inflate: Inflate): Promise<AsepriteResult> {
  const r = new Reader(bytes);
  const notes = new Set<string>();
  if (bytes.length < 128) throw new FormatError('Not an Aseprite file.');
  r.dword(); // file size
  if (r.word() !== HEADER_MAGIC) throw new FormatError('Not an Aseprite file.');
  const frameCount = r.word();
  const width = r.word();
  const height = r.word();
  const depth = r.word();
  const flags = r.dword();
  r.skip(2 + 4 + 4); // speed, reserved
  const transparentIndex = r.byte();
  r.skip(3);
  r.word(); // number of colors
  r.skip(2 + 4 + 4 + 84); // pixel ratio, grid, reserved
  if (r.pos !== 128) throw damaged();

  try {
    assertValidSize(width, height);
  } catch {
    throw new FormatError(
      `Raster opens sprites up to 2048 × 2048; this one is ${width} × ${height}.`,
    );
  }
  if (![32, 16, 8].includes(depth)) throw new FormatError(`Unknown color depth ${depth}.`);
  if (frameCount < 1 || frameCount > MAX_FRAMES) {
    throw new FormatError(`Raster opens sprites with 1 to ${MAX_FRAMES} frames.`);
  }
  const layerOpacityValid = (flags & 1) !== 0;
  const hasUuids = (flags & 4) !== 0;

  const palette: Color[] = [];
  let paletteFromNewChunk = false;
  const durations: number[] = [];
  /** Every layer chunk in order (groups too), as cels refer to them. */
  const layerChunks: {
    layer: Layer | null;
    group: Group | null;
    background: boolean;
    tilesetIndex: number;
  }[] = [];
  const groups: Group[] = [];
  const openGroups: Group[] = [];
  const tags: Tag[] = [];
  const slices: Slice[] = [];
  /** Aseprite tileset index → tileset (tiles without Aseprite's empty tile 0). */
  const tilesets = new Map<number, Tileset>();
  /** Cels by layer chunk index, then frame. */
  const cels = new Map<number, (CelImage | { link: number } | null)[]>();
  /** Cels drawn at another place in the layer stack (Aseprite's per-cel z-index). */
  const zIndexes: { layer: number; frame: number; z: number }[] = [];
  let hasTilemapCels = false;

  /** Turns `count` pixels of the file's color depth into colors. */
  const toColors = (data: Uint8Array, count: number, background: boolean): Uint32Array => {
    const out = new Uint32Array(count);
    if (depth === 32) {
      if (data.length < count * 4) throw damaged();
      out.set(uint32s(data, count));
    } else if (depth === 16) {
      if (data.length < count * 2) throw damaged();
      for (let i = 0; i < count; i++) {
        const v = data[i * 2];
        out[i] = rgba(v, v, v, data[i * 2 + 1]);
      }
    } else {
      if (data.length < count) throw damaged();
      for (let i = 0; i < count; i++) {
        const index = data[i];
        out[i] = !background && index === transparentIndex ? 0 : (palette[index] ?? 0);
      }
    }
    for (let i = 0; i < count; i++) if (out[i] >>> 24 === 0) out[i] = 0;
    return out;
  };
  const bytesPerPixel = depth / 8;

  for (let f = 0; f < frameCount; f++) {
    const frameStart = r.pos;
    const frameSize = r.dword();
    if (r.word() !== FRAME_MAGIC) throw damaged();
    const oldChunks = r.word();
    durations.push(Math.max(10, r.word() || DEFAULT_FRAME_MS));
    r.skip(2);
    const newChunks = r.dword();
    const chunkCount = newChunks === 0 ? oldChunks : newChunks;
    if (frameStart + frameSize > bytes.length) throw damaged();

    for (let c = 0; c < chunkCount; c++) {
      const chunkStart = r.pos;
      const chunkSize = r.dword();
      const type = r.word();
      if (chunkSize < 6 || chunkStart + chunkSize > frameStart + frameSize) throw damaged();
      const end = chunkStart + chunkSize;
      const chunk = new Reader(bytes.subarray(r.pos, end));
      switch (type) {
        case 0x0004: // old palette (0..255 values)
        case 0x0011: {
          // old palette (0..63 values)
          if (paletteFromNewChunk) break;
          const packets = chunk.word();
          let index = 0;
          for (let p = 0; p < packets; p++) {
            index += chunk.byte();
            const n = chunk.byte() || 256;
            for (let k = 0; k < n; k++, index++) {
              const scale = (v: number) => (type === 0x0011 ? (v << 2) | (v >> 4) : v);
              palette[index] = rgba(scale(chunk.byte()), scale(chunk.byte()), scale(chunk.byte()));
            }
          }
          break;
        }
        case 0x2019: {
          // palette
          paletteFromNewChunk = true;
          const size = chunk.dword();
          const first = chunk.dword();
          const last = chunk.dword();
          chunk.skip(8);
          if (size > 4096 || last >= size) throw damaged();
          for (let i = first; i <= last; i++) {
            const entryFlags = chunk.word();
            palette[i] = rgba(chunk.byte(), chunk.byte(), chunk.byte(), chunk.byte());
            if (entryFlags & 1) chunk.string();
          }
          break;
        }
        case 0x2004: {
          // layer
          const layerFlags = chunk.word();
          const kind = chunk.word();
          const level = chunk.word();
          chunk.skip(4); // default width/height
          const blend = chunk.word();
          const opacity = chunk.byte();
          chunk.skip(3);
          const name = chunk.string();
          const tilesetIndex = kind === 2 ? chunk.dword() : -1;
          if (hasUuids) chunk.skip(16);
          openGroups.length = Math.min(openGroups.length, level);
          const parent = level > 0 ? (openGroups[level - 1] ?? null) : null;
          const mode = BLEND[blend] ?? 'normal';
          if (BLEND[blend] === undefined || BLEND[blend] === null) {
            if (blend !== 0) notes.add('some blend modes open as Normal');
          }
          const visible = (layerFlags & 1) !== 0;
          const alpha = layerOpacityValid ? opacity / 255 : 1;
          if (kind === 1) {
            const group = createGroup(name || `Group ${groups.length + 1}`, parent?.id ?? null);
            group.visible = visible;
            group.opacity = alpha;
            group.blendMode = mode;
            group.collapsed = (layerFlags & 32) !== 0;
            groups.push(group);
            openGroups[level] = group;
            layerChunks.push({ layer: null, group, background: false, tilesetIndex });
          } else {
            const layer = createLayer(width, height, name || 'Layer', frameCount);
            layer.visible = visible;
            layer.locked = (layerFlags & 2) === 0;
            layer.opacity = alpha;
            layer.blendMode = mode;
            layer.reference = (layerFlags & 64) !== 0;
            layer.groupId = parent?.id ?? null;
            layerChunks.push({
              layer,
              group: null,
              background: (layerFlags & 8) !== 0,
              tilesetIndex,
            });
          }
          break;
        }
        case 0x2005: {
          // cel
          const layerIndex = chunk.word();
          const x = chunk.short();
          const y = chunk.short();
          const opacity = chunk.byte();
          const celType = chunk.word();
          const z = chunk.short();
          chunk.skip(5);
          if (z !== 0) zIndexes.push({ layer: layerIndex, frame: f, z });
          const target = layerChunks[layerIndex];
          if (!target?.layer) break;
          let list = cels.get(layerIndex);
          if (!list) cels.set(layerIndex, (list = new Array(frameCount).fill(null)));
          if (celType === 1) {
            list[f] = { link: chunk.word() };
            break;
          }
          let image: CelImage | null = null;
          if (celType === 0 || celType === 2) {
            const w = chunk.word();
            const h = chunk.word();
            const raw = chunk.take(chunk.bytes.length - chunk.pos);
            const data = celType === 2 ? await inflate(raw) : raw;
            if (w * h > 0) {
              if (data.length < w * h * bytesPerPixel) throw damaged();
              image = {
                x,
                y,
                width: w,
                height: h,
                pixels: toColors(data, w * h, target.background),
              };
            }
          } else if (celType === 3) {
            hasTilemapCels = true;
            const w = chunk.word();
            const h = chunk.word();
            const bits = chunk.word();
            const idMask = chunk.dword();
            const xMask = chunk.dword();
            const yMask = chunk.dword();
            const dMask = chunk.dword();
            chunk.skip(10);
            const data = await inflate(chunk.take(chunk.bytes.length - chunk.pos));
            const tileset = tilesets.get(target.tilesetIndex);
            if (bits !== 32) throw new FormatError(`Unsupported tilemap with ${bits}-bit tiles.`);
            if (!tileset) {
              notes.add('tilemaps without their tileset open empty');
            } else if (w * h > 0) {
              if (data.length < w * h * 4) throw damaged();
              // The cel sits on the tile grid: its position gives the grid offset.
              if (tileset.offsetX === undefined) {
                const mod = (v: number, n: number) => ((v % n) + n) % n;
                tileset.offsetX = mod(x, tileset.tileWidth);
                tileset.offsetY = mod(y, tileset.tileHeight);
              }
              const values = uint32s(data, w * h);
              image = renderAsepriteTilemap(values, w, h, tileset, x, y, {
                idMask,
                xMask,
                yMask,
                dMask,
              });
            }
          } else {
            notes.add('unknown cel types were skipped');
          }
          if (image) {
            list[f] = image;
            if (opacity !== 255) celOpacities.set(image, opacity / 255);
          }
          break;
        }
        case 0x2018: {
          // tags
          const n = chunk.word();
          chunk.skip(8);
          for (let i = 0; i < n; i++) {
            const from = chunk.word();
            const to = chunk.word();
            const direction = TAG_DIRECTIONS[chunk.byte()] ?? 'forward';
            const repeat = chunk.word();
            chunk.skip(6 + 3 + 1);
            const name = chunk.string();
            tags.push(cleanTag({ name, from, to, direction, repeat }, frameCount));
          }
          break;
        }
        case 0x2022: {
          // slice
          const keys = chunk.dword();
          const sliceFlags = chunk.dword();
          chunk.dword();
          const name = chunk.string();
          if (keys > 1) notes.add('slices keep their first key');
          if (keys === 0) break;
          chunk.dword(); // frame
          const bounds = { x: chunk.long(), y: chunk.long(), w: chunk.dword(), h: chunk.dword() };
          const center =
            sliceFlags & 1
              ? { x: chunk.long(), y: chunk.long(), w: chunk.dword(), h: chunk.dword() }
              : null;
          const pivot = sliceFlags & 2 ? { x: chunk.long(), y: chunk.long() } : null;
          const slice = sanitizeSlice(
            {
              name,
              color: SLICE_COLORS[slices.length % SLICE_COLORS.length],
              bounds,
              center,
              pivot,
            },
            newId(),
          );
          if (slice && slices.length < MAX_SLICES) slices.push(slice);
          break;
        }
        case 0x2023: {
          // tileset
          const index = chunk.dword();
          const tsFlags = chunk.dword();
          const count = chunk.dword();
          const tw = chunk.word();
          const th = chunk.word();
          chunk.short(); // base index (display only)
          chunk.skip(14);
          const name = chunk.string();
          if (tsFlags & 1) {
            chunk.skip(8);
            if (!(tsFlags & 2)) notes.add('tilesets in other files open empty');
          }
          const tileset = createTileset(name || `Tileset ${tilesets.size + 1}`, tw, th);
          if (tw !== clampTileSize(tw) || th !== clampTileSize(th) || count > MAX_TILES + 1) {
            throw new FormatError(`Unsupported tileset "${tileset.name}".`);
          }
          if (tsFlags & 2) {
            const length = chunk.dword();
            const data = await inflate(chunk.take(length));
            const all = toColors(data, tw * th * count, false);
            // Aseprite's tile 0 is the empty tile; Raster's cells use 0 for empty.
            for (let t = 1; t < count; t++) {
              tileset.tiles.push(all.slice(t * tw * th, (t + 1) * tw * th));
            }
          }
          tilesets.set(index, tileset);
          break;
        }
        default:
          // Cel extras, color profiles, external files, masks, paths, user data:
          // nothing Raster shows.
          break;
      }
      r.pos = end;
    }
    r.pos = frameStart + frameSize;
  }

  // Place cels on the canvas, linking frames that share one.
  const layers: Layer[] = [];
  layerChunks.forEach((chunk, index) => {
    const layer = chunk.layer;
    if (!layer) return;
    const list = cels.get(index) ?? [];
    for (let f = 0; f < frameCount; f++) {
      const cel = list[f];
      if (!cel) continue;
      if ('link' in cel) continue;
      placeCel(layer.cels[f], width, height, cel);
      const opacity = celOpacities.get(cel);
      if (opacity !== undefined) setCelOpacity(layer.cels[f], opacity);
    }
    for (let f = 0; f < frameCount; f++) {
      const cel = list[f];
      if (cel && 'link' in cel && cel.link < frameCount && cel.link !== f) {
        layer.cels[f] = layer.cels[cel.link];
      }
    }
    const tileset = tilesets.get(chunk.tilesetIndex);
    if (tileset) layer.tilesetId = tileset.id;
    layers.push(layer);
  });
  if (layers.length === 0) layers.push(createLayer(width, height, 'Layer 1', frameCount));
  moveZIndexedCels(layers, layerChunks, zIndexes, width, height, frameCount);

  const usedTilesets = [...tilesets.values()].filter((t) =>
    layers.some((l) => l.tilesetId === t.id),
  );
  const sprite: Sprite = {
    width,
    height,
    layers,
    groups,
    frames: durations.map((duration) => ({ duration })),
    tags,
    slices,
    tilesets: usedTilesets,
  };
  pruneGroups(sprite);
  // Tilemap layers came in as pixels; cut them into the tilesets' tiles.
  if (hasTilemapCels || usedTilesets.length) reconcileTilemaps(sprite);
  showFrame(sprite, 0);
  return {
    project: {
      sprite,
      palette: palette.filter((c) => c !== undefined),
      indexed: depth === 8,
      recentColors: [],
    },
    notes: [...notes],
  };
}

/**
 * The first `count` little-endian uint32s of `data`, copied: inflated data can be
 * a view into a larger shared buffer (Node's Buffer pool), so its `.buffer`
 * can't be read directly.
 */
function uint32s(data: Uint8Array, count: number): Uint32Array {
  return new Uint32Array(new Uint8Array(data.subarray(0, count * 4)).buffer);
}

/**
 * Aseprite can draw a cel at another place in the layer stack on one frame:
 * its order is its layer's index plus its z-index (and on a tie, the larger
 * z-index is on top). Raster's stack is the same on every frame, so each
 * layer and z-index gets a layer of its own ("Arm (z +1)"), placed above
 * (or below) the layer it moves to, among the layers of its group, holding
 * only those cels.
 */
function moveZIndexedCels(
  layers: Layer[],
  chunks: readonly { layer: Layer | null }[],
  moves: readonly { layer: number; frame: number; z: number }[],
  width: number,
  height: number,
  frameCount: number,
): void {
  const chunkOf = new Map<Layer, number>();
  chunks.forEach((c, i) => c.layer && chunkOf.set(c.layer, i));
  const extras = new Map<string, { layer: Layer; source: Layer; chunk: number; z: number }>();
  for (const m of moves) {
    const source = chunks[m.layer]?.layer;
    if (!source || m.frame >= frameCount) continue;
    const key = `${m.layer}:${m.z}`;
    let extra = extras.get(key);
    if (!extra) {
      const layer = createLayer(
        width,
        height,
        `${source.name} (z ${m.z > 0 ? '+' : ''}${m.z})`,
        frameCount,
      );
      Object.assign(layer, {
        visible: source.visible,
        locked: source.locked,
        opacity: source.opacity,
        blendMode: source.blendMode,
        reference: source.reference,
        groupId: source.groupId,
        ...(source.tilesetId ? { tilesetId: source.tilesetId } : {}),
      });
      extras.set(key, (extra = { layer, source, chunk: m.layer, z: m.z }));
    }
    extra.layer.cels[m.frame] = source.cels[m.frame];
    source.cels[m.frame] = new Uint32Array(width * height);
  }
  for (const { layer, source, chunk, z } of extras.values()) {
    // The layers of the same group, bottom to top, and the one the cel moves next to.
    const siblings = layers.filter((l) => l.groupId === source.groupId && chunkOf.has(l));
    const target = chunk + z;
    const anchor =
      z > 0
        ? [...siblings].reverse().find((l) => chunkOf.get(l)! <= target)
        : siblings.find((l) => chunkOf.get(l)! >= target);
    const at = layers.indexOf(anchor ?? source);
    layers.splice(z > 0 ? at + 1 : at, 0, layer);
  }
}

/** Cel opacities, kept aside until the cels are placed. */
const celOpacities = new WeakMap<CelImage, number>();

/** Copies a cel's pixels onto a canvas-size buffer at its offset (clipped). */
function placeCel(out: Uint32Array, width: number, height: number, cel: CelImage): void {
  for (let row = 0; row < cel.height; row++) {
    const y = cel.y + row;
    if (y < 0 || y >= height) continue;
    for (let col = 0; col < cel.width; col++) {
      const x = cel.x + col;
      if (x < 0 || x >= width) continue;
      out[y * width + x] = cel.pixels[row * cel.width + col];
    }
  }
}

/** Draws an Aseprite tilemap cel (w × h tiles) as pixels, with its flips. */
function renderAsepriteTilemap(
  values: Uint32Array,
  w: number,
  h: number,
  tileset: Tileset,
  x: number,
  y: number,
  masks: { idMask: number; xMask: number; yMask: number; dMask: number },
): CelImage {
  const { tileWidth: tw, tileHeight: th } = tileset;
  const pixels = new Uint32Array(w * tw * h * th);
  const rowWidth = w * tw;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    const id = v & masks.idMask;
    const tile = id > 0 ? tileset.tiles[id - 1] : undefined;
    if (!tile) continue;
    const flags =
      ((v & masks.xMask ? FLIP_X : 0) |
        (v & masks.yMask ? FLIP_Y : 0) |
        (v & masks.dMask ? FLIP_D : 0)) >>>
      0;
    const cx = (i % w) * tw;
    const cy = Math.floor(i / w) * th;
    for (let oy = 0; oy < th; oy++) {
      for (let ox = 0; ox < tw; ox++) {
        pixels[(cy + oy) * rowWidth + cx + ox] = tile[sourceIndex(flags, ox, oy, tw, th)];
      }
    }
  }
  return { x, y, width: w * tw, height: h * th, pixels };
}
