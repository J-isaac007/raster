import { encodeGif } from './gif';
import { cleanFileName, type ExportPreset } from './exportPreset';
import type { AnimationFrame } from './animation';
import { encodeApng } from './apng';
import { encodePng, type Deflate } from './png';
import { encodeWebp, WEBP_MAX_SIZE } from './webp';
import {
  godotSpriteFrames,
  gridSheet,
  packTrimmed,
  sheetJsonArray,
  sheetJsonHash,
  type PackedSheet,
  type SheetAnimation,
} from './sheet';
import { sliceMeta } from './slices';
import { compositeFrame, type Sprite, type Surface } from './sprite';
import { tagRepeat, tagSequence, type Tag } from './tags';
import { celTiles } from './cels';
import { gridOf, tilesetOf, tilesetSheet, type Tileset } from './tilemap';
import { scaleNearest } from './transform';

/**
 * Turning a sprite and an export preset into files. Pure and shared by the
 * Export dialog and the command line: images come back as pixels and are
 * encoded by `encodeOutputs` with whichever compressor the caller has.
 */

export class ExportError extends Error {
  override name = 'ExportError';
}

export type ExportOutput =
  | { name: string; kind: 'png'; image: Surface }
  /** An APNG or WebP animation, encoded by `encodeOutputs` (it can take a moment). */
  | {
      name: string;
      kind: 'animation';
      format: 'apng' | 'webp';
      width: number;
      height: number;
      frames: AnimationFrame[];
      /** How many times it plays; 0 loops forever. */
      plays: number;
    }
  | { name: string; kind: 'bytes'; bytes: Uint8Array }
  | { name: string; kind: 'text'; text: string };

export interface ExportRequest {
  sprite: Sprite;
  preset: ExportPreset;
  /** Used when the preset has no file name (usually the sprite's name). */
  baseName: string;
  /** The frame a PNG export (or the `current` scope) uses. */
  currentFrame: number;
}

interface Unit {
  /** Added to the file name: `-walk` for a tag in an each-tag export. */
  suffix: string;
  /** The frames, each once and in order (sheets, PNG frames). */
  frames: number[];
  /** The frames as an animation plays them (GIF and other animations). */
  play: number[];
  /** How many times the animation plays; 0 loops forever. */
  plays: number;
  /** Tags as frame ranges within `frames` (for engine data). */
  tags: Tag[];
}

const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);

function units(req: ExportRequest): Unit[] {
  const { sprite, preset, currentFrame } = req;
  const all = range(0, sprite.frames.length - 1);
  switch (preset.scope) {
    case 'current':
      return [{ suffix: '', frames: [currentFrame], play: [currentFrame], plays: 0, tags: [] }];
    case 'all':
      return [{ suffix: '', frames: all, play: all, plays: 0, tags: [...sprite.tags] }];
    case 'tag': {
      const tag = sprite.tags.find((t) => t.name === preset.tag);
      if (!tag) throw new ExportError(`This sprite has no tag named "${preset.tag ?? ''}".`);
      return [
        {
          suffix: '',
          frames: range(tag.from, tag.to),
          play: tagSequence(tag),
          plays: tagRepeat(tag),
          tags: [{ ...tag, from: 0, to: tag.to - tag.from }],
        },
      ];
    }
    case 'eachTag': {
      if (sprite.tags.length === 0)
        throw new ExportError('This sprite has no tags to export one by one.');
      return sprite.tags.map((tag) => ({
        suffix: `-${cleanFileName(tag.name) ?? 'tag'}`,
        frames: range(tag.from, tag.to),
        play: tagSequence(tag),
        plays: tagRepeat(tag),
        tags: [{ ...tag, from: 0, to: tag.to - tag.from }],
      }));
    }
  }
}

/** The files an export writes, in order. Throws `ExportError` for impossible requests. */
export function planExport(req: ExportRequest): ExportOutput[] {
  const { sprite, preset } = req;
  const base = preset.fileName ?? cleanFileName(req.baseName) ?? 'sprite';
  const scale = preset.scale;
  const { width, height } = sprite;
  const flatten = (f: number) => compositeFrame(sprite, f, undefined, { forExport: true });
  const scaled = (pixels: Uint32Array): Uint32Array =>
    scale === 1
      ? pixels
      : scaleNearest({ width, height, pixels }, width * scale, height * scale).pixels;

  if (preset.format === 'tilemap') return planTilemap(req, base);

  if (preset.format === 'png') {
    const f = Math.min(sprite.frames.length - 1, Math.max(0, req.currentFrame));
    return [
      {
        name: `${base}.png`,
        kind: 'png',
        image: { width: width * scale, height: height * scale, pixels: scaled(flatten(f)) },
      },
    ];
  }

  const outputs: ExportOutput[] = [];
  for (const unit of units(req)) {
    const name = `${base}${unit.suffix}`;
    const durations = unit.frames.map((f) => sprite.frames[f].duration);
    if (preset.format === 'apng' || preset.format === 'webp') {
      const w = width * scale;
      const h = height * scale;
      if (preset.format === 'webp' && Math.max(w, h) > WEBP_MAX_SIZE) {
        throw new ExportError(
          `WebP images are at most ${WEBP_MAX_SIZE} pixels wide; pick a smaller scale.`,
        );
      }
      outputs.push({
        name: `${name}.${preset.format === 'apng' ? 'png' : 'webp'}`,
        kind: 'animation',
        format: preset.format,
        width: w,
        height: h,
        frames: unit.play.map((f) => ({
          pixels: scaled(flatten(f)),
          delayMs: sprite.frames[f].duration,
        })),
        plays: unit.plays,
      });
      continue;
    }
    if (preset.format === 'gif') {
      const bytes = encodeGif(
        width,
        height,
        unit.play.map((f) => ({ pixels: flatten(f), delayMs: sprite.frames[f].duration })),
        { scale, plays: unit.plays },
      );
      outputs.push({ name: `${name}.gif`, kind: 'bytes', bytes });
      continue;
    }
    const images = unit.frames.map((f) => scaled(flatten(f)));
    const w = width * scale;
    const h = height * scale;
    if (preset.format === 'frames') {
      images.forEach((pixels, i) =>
        outputs.push({
          name: `${name}-${i}.png`,
          kind: 'png',
          image: { width: w, height: h, pixels },
        }),
      );
      continue;
    }
    // Sprite sheet.
    const sheet: PackedSheet =
      preset.layout === 'packed'
        ? packTrimmed(images, w, h, preset.padding)
        : gridSheet(images, w, h, {
            columns: preset.columns || undefined,
            padding: preset.padding,
          });
    const imageName = `${name}.png`;
    outputs.push({ name: imageName, kind: 'png', image: sheet });
    const data = {
      imageName,
      sheetSize: { w: sheet.width, h: sheet.height },
      durationsMs: durations,
      frameName: (i: number) => `${name}-${i}`,
      tags: unit.tags,
      slices: sliceMeta(sprite.slices, scale),
    };
    if (preset.data === 'array')
      outputs.push({
        name: `${name}.json`,
        kind: 'text',
        text: sheetJsonArray(sheet.entries, data),
      });
    if (preset.data === 'hash')
      outputs.push({
        name: `${name}.json`,
        kind: 'text',
        text: sheetJsonHash(sheet.entries, data),
      });
    if (preset.data === 'godot') {
      const animations: SheetAnimation[] = unit.tags.length
        ? unit.tags.map((t) => ({
            name: t.name,
            frames: tagSequence(t),
            loop: tagRepeat(t) === 0,
          }))
        : [
            {
              name: preset.scope === 'tag' ? (preset.tag ?? 'default') : 'default',
              frames: range(0, images.length - 1),
            },
          ];
      outputs.push({
        name: `${name}.tres`,
        kind: 'text',
        text: godotSpriteFrames(
          sheet.entries,
          imageName,
          durations,
          animations,
          sliceMeta(sprite.slices, scale).map((s) => ({ name: s.name, ...s.keys[0] })),
        ),
      });
    }
  }
  return outputs;
}

/** Encodes the outputs to bytes (PNGs and APNGs with `deflate`). */
export async function encodeOutputs(
  outputs: ExportOutput[],
  deflate: Deflate,
): Promise<{ name: string; bytes: Uint8Array }[]> {
  const text = new TextEncoder();
  return Promise.all(
    outputs.map(async (o) => ({
      name: o.name,
      bytes:
        o.kind === 'png'
          ? await encodePng(o.image.pixels, o.image.width, o.image.height, deflate)
          : o.kind === 'animation'
            ? o.format === 'apng'
              ? await encodeApng(o.frames, o.width, o.height, deflate, o.plays)
              : encodeWebp(o.frames, o.width, o.height, o.plays)
            : o.kind === 'bytes'
              ? o.bytes
              : text.encode(o.text),
    })),
  );
}

/** Tiles per row in an exported tileset image (fewer when there are fewer tiles). */
const TILESET_COLUMNS = 16;

/**
 * Tilemap export: one PNG per tileset (tiles left to right, top to bottom,
 * TILESET_COLUMNS per row) and `base.tilemap.json` with every tilemap layer's
 * cells. Cell values follow Tiled: 0 is empty, else the tile number from 1
 * (`firstId` 1) plus flip bits 31 (horizontal), 30 (vertical) and 29
 * (diagonal). `data` is the current frame; `frames` has every frame when there
 * are several. Reference layers are left out.
 */
function planTilemap(req: ExportRequest, base: string): ExportOutput[] {
  const { sprite, preset } = req;
  const scale = preset.scale;
  const layers = sprite.layers
    .map((layer) => ({ layer, tileset: tilesetOf(sprite, layer) }))
    .filter(
      (l): l is { layer: typeof l.layer; tileset: Tileset } => !!l.tileset && !l.layer.reference,
    );
  if (layers.length === 0) throw new ExportError('This sprite has no tilemap layers.');
  const tilesets = [...new Set(layers.map((l) => l.tileset))];
  const current = Math.min(sprite.frames.length - 1, Math.max(0, req.currentFrame));
  const outputs: ExportOutput[] = [];
  const names = new Set<string>();
  const tilesetJson = tilesets.map((t, i) => {
    let name = `${base}-${cleanFileName(t.name) ?? `tileset-${i + 1}`}`;
    while (names.has(name)) name += `-${i + 1}`;
    names.add(name);
    const sheet = tilesetSheet(t, TILESET_COLUMNS);
    const image =
      scale === 1 ? sheet : scaleNearest(sheet, sheet.width * scale, sheet.height * scale);
    outputs.push({ name: `${name}.png`, kind: 'png', image });
    return {
      name: t.name,
      image: `${name}.png`,
      tileWidth: t.tileWidth * scale,
      tileHeight: t.tileHeight * scale,
      tileCount: t.tiles.length,
      columns: Math.max(1, Math.min(t.tiles.length, TILESET_COLUMNS)),
      firstId: 1,
    };
  });
  const cellsOf = (l: (typeof layers)[number], frame: number): number[] => {
    const { columns, rows } = gridOf(sprite.width, sprite.height, l.tileset);
    const entry = celTiles(l.layer.cels[frame]);
    return entry && entry.tilesetId === l.tileset.id && entry.cells.length === columns * rows
      ? Array.from(entry.cells)
      : new Array<number>(columns * rows).fill(0);
  };
  const json = {
    format: 'raster-tilemap',
    version: 1,
    width: sprite.width * scale,
    height: sprite.height * scale,
    frameDurations: sprite.frames.map((f) => f.duration),
    tilesets: tilesetJson,
    layers: layers.map((l) => {
      const { columns, rows, originX, originY } = gridOf(sprite.width, sprite.height, l.tileset);
      return {
        name: l.layer.name,
        tileset: tilesets.indexOf(l.tileset),
        columns,
        rows,
        // The top-left corner of the first cell (negative when the grid is offset).
        x: originX * scale,
        y: originY * scale,
        visible: l.layer.visible,
        opacity: l.layer.opacity,
        data: cellsOf(l, current),
        ...(sprite.frames.length > 1 ? { frames: sprite.frames.map((_, f) => cellsOf(l, f)) } : {}),
      };
    }),
  };
  outputs.push({
    name: `${base}.tilemap.json`,
    kind: 'text',
    text: JSON.stringify(json, null, 2),
  });
  return outputs;
}
