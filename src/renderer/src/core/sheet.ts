import type { Surface } from './sprite';
import { tagDirection, tagRepeat, type Tag, type TagDirection } from './tags';

export interface SheetOptions {
  /** Frames per row. Defaults to a roughly square grid. */
  columns?: number;
  /** Transparent pixels between frames. Default 0. */
  padding?: number;
}

export interface FrameRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface SheetLayout {
  width: number;
  height: number;
  frames: FrameRect[];
  columns: number;
  rows: number;
}

export interface Sheet extends SheetLayout, Surface {}

/** Where each of `count` frames goes in a grid, left to right, top to bottom. */
export function layoutSheet(
  count: number,
  width: number,
  height: number,
  options: SheetOptions = {},
): SheetLayout {
  if (count === 0) throw new RangeError('A sprite sheet needs at least one frame.');
  const columns = Math.min(count, Math.max(1, options.columns ?? Math.ceil(Math.sqrt(count))));
  const rows = Math.ceil(count / columns);
  const pad = Math.max(0, options.padding ?? 0);
  const frames = Array.from({ length: count }, (_, i) => ({
    x: (i % columns) * (width + pad),
    y: Math.floor(i / columns) * (height + pad),
    w: width,
    h: height,
  }));
  return {
    width: columns * width + (columns - 1) * pad,
    height: rows * height + (rows - 1) * pad,
    frames,
    columns,
    rows,
  };
}

/** Copies frames into a sprite sheet laid out by `layoutSheet`. */
export function packSheet(
  frames: Uint32Array[],
  width: number,
  height: number,
  options: SheetOptions = {},
): Sheet {
  const layout = layoutSheet(frames.length, width, height, options);
  const pixels = new Uint32Array(layout.width * layout.height);
  frames.forEach((src, i) => {
    const { x, y } = layout.frames[i];
    for (let row = 0; row < height; row++) {
      pixels.set(src.subarray(row * width, (row + 1) * width), (y + row) * layout.width + x);
    }
  });
  return { ...layout, pixels };
}

/**
 * JSON metadata in the widely supported "array" layout (as written by
 * Aseprite and TexturePacker), so game engines can slice the sheet. Tags are
 * written as Aseprite-style `frameTags`.
 */
export function sheetMetadata(
  sheet: SheetLayout,
  imageName: string,
  durationsMs: number[],
  frameName = (i: number) => `${i}`,
  tags: readonly Tag[] = [],
): string {
  return JSON.stringify(
    {
      frames: sheet.frames.map((r, i) => ({
        filename: frameName(i),
        frame: r,
        rotated: false,
        trimmed: false,
        spriteSourceSize: { x: 0, y: 0, w: r.w, h: r.h },
        sourceSize: { w: r.w, h: r.h },
        duration: durationsMs[i] ?? 100,
      })),
      meta: {
        app: 'Raster',
        image: imageName,
        format: 'RGBA8888',
        size: { w: sheet.width, h: sheet.height },
        scale: '1',
        frameTags: tags.map(frameTag),
      },
    },
    null,
    2,
  );
}

// ---- packed sheets and engine data ---------------------------------------------

/** One exported frame: where it sits in the sheet, and where that is in the sprite. */
export interface SheetEntry {
  /** The frame's rectangle in the sheet. */
  frame: FrameRect;
  /** The trimmed part's position and size within the untrimmed frame. */
  source: FrameRect;
  /** The untrimmed frame size. */
  sourceSize: { w: number; h: number };
  trimmed: boolean;
}

export interface PackedSheet extends Surface {
  /** One entry per input frame; identical frames share a rectangle. */
  entries: SheetEntry[];
}

/** Lays frames out on a grid (no trimming), as `packSheet` does, but with entries. */
export function gridSheet(
  frames: Uint32Array[],
  width: number,
  height: number,
  options: SheetOptions = {},
): PackedSheet {
  const sheet = packSheet(frames, width, height, options);
  return {
    width: sheet.width,
    height: sheet.height,
    pixels: sheet.pixels,
    entries: sheet.frames.map((frame) => ({
      frame,
      source: { x: 0, y: 0, w: width, h: height },
      sourceSize: { w: width, h: height },
      trimmed: false,
    })),
  };
}

/** The smallest rectangle holding every visible pixel, or null if there is none. */
function trimRect(p: Uint32Array, width: number, height: number): FrameRect | null {
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (p[y * width + x] >>> 24 === 0) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

function crop(p: Uint32Array, width: number, r: FrameRect): Uint32Array {
  const out = new Uint32Array(r.w * r.h);
  for (let y = 0; y < r.h; y++) {
    out.set(p.subarray((r.y + y) * width + r.x, (r.y + y) * width + r.x + r.w), y * r.w);
  }
  return out;
}

function hashPixels(p: Uint32Array): number {
  let h = 2166136261;
  for (let i = 0; i < p.length; i++) h = Math.imul(h ^ p[i], 16777619);
  return h >>> 0;
}

function samePixels(a: Uint32Array, b: Uint32Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * Packs frames tightly: each is trimmed to its visible pixels, identical
 * frames are stored once, and the pieces are placed on shelves (tallest
 * first) in a sheet about as wide as it is tall. Empty frames become a 1×1
 * transparent piece so engines still get every frame.
 */
export function packTrimmed(
  frames: Uint32Array[],
  width: number,
  height: number,
  padding = 0,
): PackedSheet {
  if (frames.length === 0) throw new RangeError('A sprite sheet needs at least one frame.');
  const pad = Math.max(0, padding);
  const pieces: { rect: FrameRect; pixels: Uint32Array; at: FrameRect | null }[] = [];
  const byKey = new Map<string, number[]>();
  const pieceOf: number[] = [];
  const sources: FrameRect[] = [];
  for (const p of frames) {
    const r = trimRect(p, width, height) ?? { x: 0, y: 0, w: 1, h: 1 };
    const pixels = crop(p, width, r);
    const key = `${r.w}x${r.h}:${hashPixels(pixels)}`;
    const same = (byKey.get(key) ?? []).find((i) => samePixels(pieces[i].pixels, pixels));
    let index = same;
    if (index === undefined) {
      index = pieces.length;
      pieces.push({ rect: r, pixels, at: null });
      byKey.set(key, [...(byKey.get(key) ?? []), index]);
    }
    pieceOf.push(index);
    sources.push(r);
  }
  // Shelf packing, tallest first, aiming for a square-ish sheet.
  const area = pieces.reduce((n, p) => n + (p.rect.w + pad) * (p.rect.h + pad), 0);
  const widest = Math.max(...pieces.map((p) => p.rect.w));
  const target = Math.max(widest, Math.ceil(Math.sqrt(area)));
  const order = pieces
    .map((_, i) => i)
    .sort((a, b) => pieces[b].rect.h - pieces[a].rect.h || a - b);
  let x = 0;
  let y = 0;
  let shelf = 0;
  let sheetW = 0;
  for (const i of order) {
    const { w, h } = pieces[i].rect;
    if (x > 0 && x + w > target) {
      x = 0;
      y += shelf + pad;
      shelf = 0;
    }
    pieces[i].at = { x, y, w, h };
    x += w + pad;
    shelf = Math.max(shelf, h);
    sheetW = Math.max(sheetW, x - pad);
  }
  const sheetH = y + shelf;
  const pixels = new Uint32Array(sheetW * sheetH);
  for (const piece of pieces) {
    const at = piece.at!;
    for (let row = 0; row < at.h; row++) {
      pixels.set(piece.pixels.subarray(row * at.w, (row + 1) * at.w), (at.y + row) * sheetW + at.x);
    }
  }
  return {
    width: sheetW,
    height: sheetH,
    pixels,
    entries: frames.map((_, f) => ({
      frame: { ...pieces[pieceOf[f]].at! },
      source: sources[f],
      sourceSize: { w: width, h: height },
      trimmed: sources[f].w !== width || sources[f].h !== height,
    })),
  };
}

/** An animation for engine data: frame indices into the sheet's entries, in play order. */
export interface SheetAnimation {
  name: string;
  frames: number[];
  /** False for a tag that plays a set number of times. Default true. */
  loop?: boolean;
}

/** Aseprite's JSON names for tag directions. */
const ASEPRITE_DIRECTION: Record<TagDirection, string> = {
  forward: 'forward',
  reverse: 'reverse',
  pingpong: 'pingpong',
  pingpongReverse: 'pingpong_reverse',
};

/** A tag as Aseprite writes it in `meta.frameTags` (`repeat` is a string there, left out for 0). */
export function frameTag(t: Tag) {
  const repeat = tagRepeat(t);
  return {
    name: t.name,
    from: t.from,
    to: t.to,
    direction: ASEPRITE_DIRECTION[tagDirection(t)],
    ...(repeat ? { repeat: String(repeat) } : {}),
  };
}

export interface SheetDataOptions {
  imageName: string;
  sheetSize: { w: number; h: number };
  durationsMs: number[];
  frameName: (i: number) => string;
  /** Becomes Aseprite-style `frameTags` (frame ranges into the entries). */
  tags?: readonly Tag[];
  /** Aseprite-style `meta.slices` (see core/slices.ts `sliceMeta`). */
  slices?: readonly unknown[];
}

function frameRecord(e: SheetEntry, durationMs: number) {
  return {
    frame: e.frame,
    rotated: false,
    trimmed: e.trimmed,
    spriteSourceSize: e.source,
    sourceSize: e.sourceSize,
    duration: durationMs,
  };
}

function metaRecord(o: SheetDataOptions) {
  return {
    app: 'Raster',
    image: o.imageName,
    format: 'RGBA8888',
    size: o.sheetSize,
    scale: '1',
    ...(o.slices?.length ? { slices: o.slices } : {}),
    frameTags: (o.tags ?? []).map(frameTag),
  };
}

/** TexturePacker / Aseprite JSON with frames as an array (Phaser `atlas`, most engine plugins). */
export function sheetJsonArray(entries: SheetEntry[], o: SheetDataOptions): string {
  return JSON.stringify(
    {
      frames: entries.map((e, i) => ({
        filename: o.frameName(i),
        ...frameRecord(e, o.durationsMs[i] ?? 100),
      })),
      meta: metaRecord(o),
    },
    null,
    2,
  );
}

/** TexturePacker / Aseprite JSON with frames keyed by name (Phaser, PixiJS). */
export function sheetJsonHash(entries: SheetEntry[], o: SheetDataOptions): string {
  const frames: Record<string, ReturnType<typeof frameRecord>> = {};
  entries.forEach((e, i) => (frames[o.frameName(i)] = frameRecord(e, o.durationsMs[i] ?? 100)));
  return JSON.stringify({ frames, meta: metaRecord(o) }, null, 2);
}

const godotNumber = (n: number) =>
  Number.isInteger(n) ? `${n}.0` : `${Math.round(n * 10000) / 10000}`;
const godotString = (s: string) => JSON.stringify(s);

/**
 * A Godot 4 SpriteFrames resource (`.tres`) for AnimatedSprite2D: one
 * AtlasTexture per sheet entry used (trim offsets become margins) and one
 * animation per item of `animations`. Each animation's speed comes from its
 * shortest frame, and frame durations are relative to it. `imagePath` is
 * relative to the `.tres` file (keep both in the same folder).
 */
export function godotSpriteFrames(
  entries: SheetEntry[],
  imagePath: string,
  durationsMs: number[],
  animations: SheetAnimation[],
  /** Written as comments (SpriteFrames has no place for them): name, rect, 9-slice, pivot. */
  slices: readonly {
    name: string;
    bounds: FrameRect;
    center?: FrameRect;
    pivot?: { x: number; y: number };
  }[] = [],
): string {
  const used = [...new Set(animations.flatMap((a) => a.frames))].sort((a, b) => a - b);
  const subId = new Map(used.map((f, i) => [f, `AtlasTexture_${i}`]));
  const lines = [`[gd_resource type="SpriteFrames" load_steps=${used.length + 2} format=3]`, ''];
  const rect = (r: FrameRect) => `Rect2(${r.x}, ${r.y}, ${r.w}, ${r.h})`;
  for (const s of slices) {
    const extra = [
      s.center ? ` center=${rect(s.center)}` : '',
      s.pivot ? ` pivot=Vector2(${s.pivot.x}, ${s.pivot.y})` : '',
    ].join('');
    lines.push(`; slice ${godotString(s.name)} ${rect(s.bounds)}${extra}`);
  }
  if (slices.length) lines.push('');
  lines.push(`[ext_resource type="Texture2D" path=${godotString(imagePath)} id="1_sheet"]`, '');
  for (const f of used) {
    const e = entries[f];
    lines.push(`[sub_resource type="AtlasTexture" id="${subId.get(f)}"]`);
    lines.push('atlas = ExtResource("1_sheet")');
    lines.push(`region = Rect2(${e.frame.x}, ${e.frame.y}, ${e.frame.w}, ${e.frame.h})`);
    if (e.trimmed) {
      const margin = [
        e.source.x,
        e.source.y,
        e.sourceSize.w - e.source.w,
        e.sourceSize.h - e.source.h,
      ];
      lines.push(`margin = Rect2(${margin.join(', ')})`);
    }
    lines.push('');
  }
  const anims = animations.map((a) => {
    const base = Math.max(1, Math.min(...a.frames.map((f) => durationsMs[f] ?? 100)));
    const frames = a.frames
      .map(
        (f) =>
          `{\n"duration": ${godotNumber((durationsMs[f] ?? 100) / base)},\n"texture": SubResource("${subId.get(f)}")\n}`,
      )
      .join(', ');
    return `{\n"frames": [${frames}],\n"loop": ${a.loop === false ? 'false' : 'true'},\n"name": &${godotString(a.name)},\n"speed": ${godotNumber(1000 / base)}\n}`;
  });
  lines.push('[resource]', `animations = [${anims.join(', ')}]`, '');
  return lines.join('\n');
}
