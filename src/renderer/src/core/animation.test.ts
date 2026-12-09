import { describe, expect, it } from 'vitest';
import { changedRect, frameRegions, type AnimationFrame } from './animation';
import { encodeApng } from './apng';
import { rgba } from './color';
import { planExport, encodeOutputs } from './exporter';
import { DEFAULT_EXPORT_PRESET } from './exportPreset';
import { crc32 } from './png';
import { createSprite } from './sprite';
import { encodeVp8l, encodeWebp } from './webp';

const stream = async (s: CompressionStream | DecompressionStream, data: Uint8Array) =>
  new Uint8Array(
    await new Response(new Blob([data as BlobPart]).stream().pipeThrough(s)).arrayBuffer(),
  );
const deflate = (d: Uint8Array) => stream(new CompressionStream('deflate'), d);
const inflate = (d: Uint8Array) => stream(new DecompressionStream('deflate'), d);

// ---- test images ---------------------------------------------------------------------

/** A small pseudo-random generator, so test images are the same every run. */
function rng(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

/** Pixel art: flat runs, repeated rows, a few colors, some transparency. */
function art(w: number, h: number, seed = 1): Uint32Array {
  const r = rng(seed);
  const colors = [
    0,
    rgba(20, 20, 40),
    rgba(240, 80, 60),
    rgba(250, 220, 90),
    rgba(90, 200, 120, 128),
  ];
  const out = new Uint32Array(w * h);
  for (let y = 0; y < h; y++) {
    if (y > 0 && r() < 0.3) {
      out.copyWithin(y * w, (y - 1) * w, y * w);
      continue;
    }
    for (let x = 0; x < w;) {
      const c = colors[Math.floor(r() * colors.length)];
      const run = 1 + Math.floor(r() * 6);
      for (let k = 0; k < run && x < w; k++, x++) out[y * w + x] = c;
    }
  }
  return out;
}

/** Many distinct colors, so the prefix codes must be full ("normal") codes. */
function noise(w: number, h: number, seed = 2): Uint32Array {
  const r = rng(seed);
  return Uint32Array.from({ length: w * h }, () => (r() * 2 ** 32) >>> 0);
}

/** A sprite moving across frames: later frames change only a small area. */
function moving(w: number, h: number, n: number): AnimationFrame[] {
  const base = art(w, h, 7);
  return Array.from({ length: n }, (_, i) => {
    const pixels = base.slice();
    for (let y = 3; y < 7; y++)
      for (let x = 2 + i; x < 6 + i; x++) pixels[y * w + x] = rgba(255, 0, 255);
    return { pixels, delayMs: 80 + i * 10 };
  });
}

// ---- APNG reader -------------------------------------------------------------------------

async function readApng(bytes: Uint8Array) {
  expect([...bytes.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  const view = new DataView(bytes.buffer, bytes.byteOffset);
  let at = 8;
  let width = 0;
  let height = 0;
  let plays = -1;
  let numFrames = 0;
  const sequence: number[] = [];
  const frames: {
    x: number;
    y: number;
    w: number;
    h: number;
    delay: number;
    data: Uint8Array[];
  }[] = [];
  while (at < bytes.length) {
    const len = view.getUint32(at);
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    const data = bytes.subarray(at + 8, at + 8 + len);
    expect(view.getUint32(at + 8 + len)).toBe(
      (crc32(bytes.subarray(at + 4, at + 8 + len)) ^ 0xffffffff) >>> 0,
    );
    const d = new DataView(data.buffer, data.byteOffset, data.byteLength);
    if (type === 'IHDR') [width, height] = [d.getUint32(0), d.getUint32(4)];
    if (type === 'acTL') [numFrames, plays] = [d.getUint32(0), d.getUint32(4)];
    if (type === 'fcTL') {
      sequence.push(d.getUint32(0));
      expect([data[24], data[25]]).toEqual([0, 0]);
      frames.push({
        w: d.getUint32(4),
        h: d.getUint32(8),
        x: d.getUint32(12),
        y: d.getUint32(16),
        delay: (d.getUint16(20) / d.getUint16(22)) * 1000,
        data: [],
      });
    }
    if (type === 'IDAT') frames.at(-1)!.data.push(data);
    if (type === 'fdAT') {
      sequence.push(d.getUint32(0));
      frames.at(-1)!.data.push(data.subarray(4));
    }
    at += 12 + len;
  }
  expect(sequence).toEqual(sequence.map((_, i) => i));
  expect(frames).toHaveLength(numFrames);
  // Rebuild every frame on a canvas (dispose none, blend source).
  const canvas = new Uint32Array(width * height);
  const shown: Uint32Array[] = [];
  for (const f of frames) {
    const raw = await inflate(Uint8Array.from(f.data.flatMap((p) => [...p])));
    const stride = f.w * 4;
    const rgbaBytes = new Uint8Array(f.w * f.h * 4);
    for (let y = 0; y < f.h; y++) {
      const filter = raw[y * (stride + 1)];
      for (let i = 0; i < stride; i++) {
        const v = raw[y * (stride + 1) + 1 + i];
        const left = i >= 4 ? rgbaBytes[y * stride + i - 4] : 0;
        rgbaBytes[y * stride + i] = filter === 1 ? (v + left) & 255 : v;
      }
    }
    const px = new Uint32Array(rgbaBytes.buffer);
    for (let y = 0; y < f.h; y++)
      canvas.set(px.subarray(y * f.w, (y + 1) * f.w), (f.y + y) * width + f.x);
    shown.push(canvas.slice());
  }
  return { width, height, plays, frames, shown };
}

// ---- VP8L / WebP reader -----------------------------------------------------------------------

class Bits {
  private pos = 0;
  constructor(private readonly bytes: Uint8Array) {}
  read(n: number): number {
    let v = 0;
    for (let i = 0; i < n; i++, this.pos++) {
      if (this.pos >> 3 >= this.bytes.length) throw new Error('read past the end');
      v |= ((this.bytes[this.pos >> 3] >> (this.pos & 7)) & 1) << i;
    }
    return v >>> 0;
  }
}

const ORDER = [17, 18, 0, 1, 2, 3, 4, 5, 16, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];

/** A prefix-code reader from code lengths (canonical codes, read first bit first). */
function decoder(lengths: number[]): (b: Bits) => number {
  const used = lengths.flatMap((l, s) => (l ? [s] : []));
  if (used.length === 1) return () => used[0];
  const max = Math.max(...lengths);
  const count = new Array(max + 1).fill(0);
  lengths.forEach((l) => l && count[l]++);
  const next: number[] = [];
  let code = 0;
  for (let len = 1; len <= max; len++) {
    code = (code + (count[len - 1] ?? 0)) << 1;
    next[len] = code;
  }
  const table = new Map<string, number>();
  lengths.forEach((l, s) => l && table.set(`${l}:${next[l]++}`, s));
  return (b) => {
    let c = 0;
    for (let len = 1; len <= max; len++) {
      c = (c << 1) | b.read(1);
      const s = table.get(`${len}:${c}`);
      if (s !== undefined) return s;
    }
    throw new Error('bad prefix code');
  };
}

function readPrefixCode(b: Bits, size: number): (b: Bits) => number {
  const lengths = new Array<number>(size).fill(0);
  if (b.read(1)) {
    const n = b.read(1) + 1;
    const s0 = b.read(b.read(1) ? 8 : 1);
    lengths[s0] = 1;
    if (n === 2) lengths[b.read(8)] = 1;
    return decoder(lengths);
  }
  const cl = new Array<number>(19).fill(0);
  const stored = b.read(4) + 4;
  for (let i = 0; i < stored; i++) cl[ORDER[i]] = b.read(3);
  const readLength = decoder(cl);
  expect(b.read(1)).toBe(0);
  let prev = 8;
  for (let s = 0; s < size;) {
    const c = readLength(b);
    if (c < 16) {
      lengths[s++] = c;
      if (c) prev = c;
    } else {
      const repeat = b.read([2, 3, 7][c - 16]) + [3, 3, 11][c - 16];
      for (let k = 0; k < repeat; k++) lengths[s++] = c === 16 ? prev : 0;
    }
  }
  return decoder(lengths);
}

const prefixValue = (symbol: number, b: Bits) => {
  if (symbol < 4) return symbol + 1;
  const extra = (symbol - 2) >> 1;
  return ((2 + (symbol & 1)) << extra) + b.read(extra) + 1;
};

/** Decodes the VP8L streams Raster writes (subtract green, no color cache). */
function decodeVp8l(bytes: Uint8Array): { width: number; height: number; pixels: Uint32Array } {
  const b = new Bits(bytes);
  expect(b.read(8)).toBe(0x2f);
  const width = b.read(14) + 1;
  const height = b.read(14) + 1;
  b.read(1);
  expect(b.read(3)).toBe(0);
  let subtractGreen = false;
  while (b.read(1)) {
    expect(b.read(2)).toBe(2);
    subtractGreen = true;
  }
  expect(b.read(1)).toBe(0); // color cache
  expect(b.read(1)).toBe(0); // meta codes
  const [G, R, B, A, D] = [280, 256, 256, 256, 40].map((n) => readPrefixCode(b, n));
  const argb = new Uint32Array(width * height);
  for (let i = 0; i < argb.length;) {
    const g = G(b);
    if (g < 256) {
      const r = R(b);
      const bl = B(b);
      const a = A(b);
      argb[i++] = ((a << 24) | (r << 16) | (g << 8) | bl) >>> 0;
      continue;
    }
    const length = prefixValue(g - 256, b);
    const code = prefixValue(D(b), b);
    const distance = code === 1 ? width : code === 2 ? 1 : code - 120;
    expect(code === 1 || code === 2 || code > 120).toBe(true);
    for (let k = 0; k < length; k++, i++) argb[i] = argb[i - distance];
  }
  const pixels = argb.map((c) => {
    const a = c >>> 24;
    const g = (c >>> 8) & 255;
    const r = subtractGreen ? (((c >>> 16) & 255) + g) & 255 : (c >>> 16) & 255;
    const bl = subtractGreen ? ((c & 255) + g) & 255 : c & 255;
    return ((a << 24) | (bl << 16) | (g << 8) | r) >>> 0;
  });
  return { width, height, pixels };
}

function readWebp(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset);
  const tag = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
  expect(tag(0)).toBe('RIFF');
  expect(view.getUint32(4, true)).toBe(bytes.length - 8);
  expect(tag(8)).toBe('WEBP');
  const chunks: { type: string; data: Uint8Array }[] = [];
  for (let at = 12; at < bytes.length;) {
    const size = view.getUint32(at + 4, true);
    chunks.push({ type: tag(at), data: bytes.subarray(at + 8, at + 8 + size) });
    at += 8 + size + (size & 1);
  }
  const u24 = (d: Uint8Array, at: number) => d[at] | (d[at + 1] << 8) | (d[at + 2] << 16);
  if (chunks[0].type === 'VP8L') {
    const still = decodeVp8l(chunks[0].data);
    return { ...still, shown: [still.pixels], plays: 0, durations: [0], flags: 0 };
  }
  expect(chunks.map((c) => c.type).slice(0, 2)).toEqual(['VP8X', 'ANIM']);
  const vp8x = chunks[0].data;
  const width = u24(vp8x, 4) + 1;
  const height = u24(vp8x, 7) + 1;
  const anim = chunks[1].data;
  const plays = anim[4] | (anim[5] << 8);
  const canvas = new Uint32Array(width * height);
  const shown: Uint32Array[] = [];
  const durations: number[] = [];
  for (const c of chunks.slice(2)) {
    expect(c.type).toBe('ANMF');
    const d = c.data;
    const x = u24(d, 0) * 2;
    const y = u24(d, 3) * 2;
    const w = u24(d, 6) + 1;
    const h = u24(d, 9) + 1;
    durations.push(u24(d, 12));
    expect(d[15]).toBe(0x02);
    expect(String.fromCharCode(...d.subarray(16, 20))).toBe('VP8L');
    const size = new DataView(d.buffer, d.byteOffset).getUint32(20, true);
    const img = decodeVp8l(d.subarray(24, 24 + size));
    expect([img.width, img.height]).toEqual([w, h]);
    for (let row = 0; row < h; row++)
      canvas.set(img.pixels.subarray(row * w, (row + 1) * w), (y + row) * width + x);
    shown.push(canvas.slice());
  }
  return { width, height, plays, shown, durations, flags: vp8x[0] };
}

// ---- tests --------------------------------------------------------------------------------------

describe('frame regions', () => {
  it('find what changed, aligned to even pixels for WebP', () => {
    const a = new Uint32Array(16);
    const b = a.slice();
    b[1 * 4 + 3] = 1;
    b[2 * 4 + 1] = 1;
    expect(changedRect(a, b, 4, 4)).toEqual({ x: 1, y: 1, w: 3, h: 2 });
    expect(changedRect(a, a, 4, 4)).toBeNull();
    const frames = [a, b, b].map((pixels) => ({ pixels, delayMs: 1 }));
    expect(frameRegions(frames, 4, 4, 2)).toEqual([
      { x: 0, y: 0, w: 4, h: 4 },
      { x: 0, y: 0, w: 4, h: 3 },
      { x: 0, y: 0, w: 1, h: 1 },
    ]);
  });
});

describe('APNG', () => {
  it('stores changed rectangles and plays back every frame exactly', async () => {
    const frames = moving(24, 12, 5);
    const apng = await readApng(await encodeApng(frames, 24, 12, deflate, 3));
    expect([apng.width, apng.height, apng.plays]).toEqual([24, 12, 3]);
    expect(apng.frames.map((f) => f.delay)).toEqual([80, 90, 100, 110, 120]);
    expect(apng.frames[1].w).toBeLessThan(24);
    apng.shown.forEach((px, i) => expect([...px]).toEqual([...frames[i].pixels]));
  });

  it('keeps a single frame and loops forever by default', async () => {
    const pixels = art(5, 3);
    const apng = await readApng(await encodeApng([{ pixels, delayMs: 100 }], 5, 3, deflate));
    expect(apng.plays).toBe(0);
    expect([...apng.shown[0]]).toEqual([...pixels]);
  });
});

describe('lossless WebP', () => {
  it.each([
    ['pixel art', 37, () => art(37, 23)],
    ['noise (full prefix codes)', 19, () => noise(19, 11)],
    ['one color', 8, () => new Uint32Array(64).fill(rgba(10, 20, 30))],
    [
      'two colors',
      6,
      () => Uint32Array.from({ length: 30 }, (_, i) => (i % 3 ? 0 : rgba(255, 0, 0))),
    ],
    ['a single pixel', 1, () => Uint32Array.of(rgba(1, 2, 3, 4))],
    ['long runs', 100, () => new Uint32Array(5000)],
  ] as const)('round-trips %s exactly', (_, width, make) => {
    const pixels = make();
    const height = pixels.length / width;
    const decoded = decodeVp8l(encodeVp8l(pixels, width, height));
    expect([decoded.width, decoded.height]).toEqual([width, height]);
    expect([...decoded.pixels]).toEqual([...pixels]);
  });

  it('compresses flat pixel art well', () => {
    const pixels = art(128, 128);
    expect(encodeVp8l(pixels, 128, 128).length).toBeLessThan(pixels.length * 4 * 0.15);
  });

  it('writes animations with changed rectangles, durations and a play count', () => {
    const frames = moving(25, 13, 4);
    const webp = readWebp(encodeWebp(frames, 25, 13, 2));
    expect([webp.width, webp.height, webp.plays]).toEqual([25, 13, 2]);
    expect(webp.flags & 0x02).toBe(0x02); // animated
    expect(webp.flags & 0x10).toBe(0x10); // has alpha
    expect(webp.durations).toEqual([80, 90, 100, 110]);
    webp.shown.forEach((px, i) => expect([...px]).toEqual([...frames[i].pixels]));
  });

  it('writes one frame as a still image', () => {
    const pixels = art(9, 9);
    const still = readWebp(encodeWebp([{ pixels, delayMs: 100 }], 9, 9));
    expect([...still.shown[0]]).toEqual([...pixels]);
  });

  it('refuses images over 16384 pixels wide', () => {
    expect(() => encodeVp8l(new Uint32Array(16385), 16385, 1)).toThrow(/16384/);
  });
});

describe('animated exports', () => {
  it('plan and encode APNG and WebP per tag, in the tag direction', async () => {
    const sprite = createSprite(4, 4, 3);
    sprite.layers[0].cels.forEach((c, i) => c.fill(rgba(i * 80, 0, 0)));
    sprite.tags = [{ name: 'bob', from: 0, to: 2, direction: 'pingpong', repeat: 2 }];
    for (const format of ['apng', 'webp'] as const) {
      const outputs = planExport({
        sprite,
        preset: { ...DEFAULT_EXPORT_PRESET, format, scope: 'eachTag', scale: 2 },
        baseName: 'hero',
        currentFrame: 0,
      });
      expect(outputs.map((o) => o.name)).toEqual([
        format === 'apng' ? 'hero-bob.png' : 'hero-bob.webp',
      ]);
      const [file] = await encodeOutputs(outputs, deflate);
      const read = format === 'apng' ? await readApng(file.bytes) : readWebp(file.bytes);
      expect(read.plays).toBe(2);
      // Ping-pong 0 1 2 1, at 2×: the top-left pixel of each frame.
      expect(read.shown.map((px) => px[0])).toEqual([0, 1, 2, 1].map((i) => rgba(i * 80, 0, 0)));
      expect([read.width, read.height]).toEqual([8, 8]);
    }
  });

  it('explains WebP size limits', () => {
    const sprite = createSprite(2048, 1);
    expect(() =>
      planExport({
        sprite,
        preset: { ...DEFAULT_EXPORT_PRESET, format: 'webp', scale: 16 },
        baseName: 'wide',
        currentFrame: 0,
      }),
    ).toThrow(/16384/);
  });
});
