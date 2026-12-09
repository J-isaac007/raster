import { describe, expect, it } from 'vitest';
import { rgba } from './color';
import { ExportError, encodeOutputs, planExport } from './exporter';
import { cleanFileName, DEFAULT_EXPORT_PRESET, sanitizeExportPreset } from './exportPreset';
import { parseProject, serializeProject } from './format';
import { crc32, encodePng } from './png';
import { godotSpriteFrames, gridSheet, packTrimmed, sheetJsonArray, sheetJsonHash } from './sheet';
import { createSprite } from './sprite';

const stream = async (s: CompressionStream | DecompressionStream, data: Uint8Array) =>
  new Uint8Array(
    await new Response(new Blob([data as BlobPart]).stream().pipeThrough(s)).arrayBuffer(),
  );
const deflate = (d: Uint8Array) => stream(new CompressionStream('deflate'), d);
const inflate = (d: Uint8Array) => stream(new DecompressionStream('deflate'), d);

/** Reads back a PNG written by `encodePng`: checks CRCs and undoes the Sub filter. */
async function decodePng(png: Uint8Array) {
  expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  const view = new DataView(png.buffer, png.byteOffset);
  let at = 8;
  let width = 0;
  let height = 0;
  const idat: Uint8Array[] = [];
  while (at < png.length) {
    const len = view.getUint32(at);
    const type = String.fromCharCode(...png.subarray(at + 4, at + 8));
    const data = png.subarray(at + 8, at + 8 + len);
    expect(view.getUint32(at + 8 + len)).toBe(
      (crc32(png.subarray(at + 4, at + 8 + len)) ^ 0xffffffff) >>> 0,
    );
    if (type === 'IHDR') {
      width = view.getUint32(at + 8);
      height = view.getUint32(at + 12);
      expect([data[8], data[9]]).toEqual([8, 6]);
    }
    if (type === 'IDAT') idat.push(data);
    at += 12 + len;
  }
  const raw = await inflate(Uint8Array.from(idat.flatMap((d) => [...d])));
  const stride = width * 4;
  const rgbaBytes = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    expect(raw[y * (stride + 1)]).toBe(1);
    for (let i = 0; i < stride; i++) {
      const left = i >= 4 ? rgbaBytes[y * stride + i - 4] : 0;
      rgbaBytes[y * stride + i] = (raw[y * (stride + 1) + 1 + i] + left) & 255;
    }
  }
  return { width, height, pixels: new Uint32Array(rgbaBytes.buffer) };
}

describe('PNG encoder', () => {
  it('round-trips pixels, alpha included', async () => {
    const pixels = Uint32Array.from([
      rgba(255, 0, 0),
      rgba(0, 255, 0, 128),
      0,
      rgba(1, 2, 3, 4),
      rgba(9, 9, 9),
      0,
    ]);
    const png = await encodePng(pixels, 3, 2, deflate);
    const back = await decodePng(png);
    expect([back.width, back.height]).toEqual([3, 2]);
    expect([...back.pixels]).toEqual([...pixels]);
  });

  it('refuses a size that does not match the pixels', async () => {
    await expect(encodePng(new Uint32Array(3), 2, 2, deflate)).rejects.toThrow(RangeError);
  });
});

/** A frame of `size`×`size` with a filled square at (x, y) of side `s`. */
function frame(
  size: number,
  x: number,
  y: number,
  s: number,
  color = rgba(200, 50, 50),
): Uint32Array {
  const p = new Uint32Array(size * size);
  for (let yy = y; yy < y + s; yy++) for (let xx = x; xx < x + s; xx++) p[yy * size + xx] = color;
  return p;
}

const overlaps = (a: { x: number; y: number; w: number; h: number }, b: typeof a) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

describe('packed sprite sheets', () => {
  it('trims frames, keeps offsets and stores duplicates once', () => {
    const frames = [frame(8, 1, 2, 3), frame(8, 4, 4, 2), frame(8, 1, 2, 3), new Uint32Array(64)];
    const sheet = packTrimmed(frames, 8, 8, 1);
    const [a, b, c, empty] = sheet.entries;
    expect(a.source).toEqual({ x: 1, y: 2, w: 3, h: 3 });
    expect(a.trimmed).toBe(true);
    expect(a.sourceSize).toEqual({ w: 8, h: 8 });
    expect(c.frame).toEqual(a.frame);
    expect(b.source).toEqual({ x: 4, y: 4, w: 2, h: 2 });
    expect(empty.frame.w * empty.frame.h).toBe(1);
    const unique = [a, b, empty].map((e) => e.frame);
    for (let i = 0; i < unique.length; i++) {
      for (let j = i + 1; j < unique.length; j++)
        expect(overlaps(unique[i], unique[j])).toBe(false);
    }
    // Pixels landed where the entries say.
    expect(sheet.pixels[a.frame.y * sheet.width + a.frame.x]).toBe(rgba(200, 50, 50));
  });

  it('writes JSON array and hash with trim data and tags', () => {
    const sheet = packTrimmed([frame(4, 1, 1, 2), frame(4, 0, 0, 4)], 4, 4);
    const opts = {
      imageName: 'hero.png',
      sheetSize: { w: sheet.width, h: sheet.height },
      durationsMs: [100, 150],
      frameName: (i: number) => `hero-${i}`,
      tags: [{ name: 'walk', from: 0, to: 1 }],
    };
    const array = JSON.parse(sheetJsonArray(sheet.entries, opts));
    expect(array.frames[0]).toMatchObject({
      filename: 'hero-0',
      trimmed: true,
      spriteSourceSize: { x: 1, y: 1, w: 2, h: 2 },
      duration: 100,
    });
    expect(array.meta.frameTags).toEqual([{ name: 'walk', from: 0, to: 1, direction: 'forward' }]);
    const hash = JSON.parse(sheetJsonHash(sheet.entries, opts));
    expect(Object.keys(hash.frames)).toEqual(['hero-0', 'hero-1']);
    expect(hash.frames['hero-1']).toMatchObject({ trimmed: false, duration: 150 });
  });

  it('writes a Godot SpriteFrames resource with margins and relative durations', () => {
    const sheet = packTrimmed([frame(4, 1, 1, 2), frame(4, 0, 0, 4), frame(4, 0, 0, 1)], 4, 4);
    const tres = godotSpriteFrames(
      sheet.entries,
      'hero.png',
      [100, 200, 100],
      [
        { name: 'walk', frames: [0, 1] },
        { name: 'idle', frames: [2] },
      ],
    );
    expect(tres).toMatch(/^\[gd_resource type="SpriteFrames" load_steps=5 format=3\]/);
    expect(tres).toContain('[ext_resource type="Texture2D" path="hero.png" id="1_sheet"]');
    expect(tres).toContain('margin = Rect2(1, 1, 2, 2)');
    expect(tres).toContain('"name": &"walk",\n"speed": 10.0');
    expect(tres).toContain('"duration": 2.0');
    expect(tres).toContain('"name": &"idle"');
  });
});

describe('export plans', () => {
  function tagged() {
    const sprite = createSprite(4, 4, 4);
    sprite.layers[0].cels.forEach((c, i) => c.fill(rgba(i * 40, 0, 0)));
    sprite.frames.forEach((f, i) => (f.duration = (i + 1) * 100));
    sprite.tags = [
      { name: 'walk', from: 0, to: 1 },
      { name: 'jump', from: 2, to: 3 },
    ];
    return sprite;
  }
  const plan = (patch: Partial<typeof DEFAULT_EXPORT_PRESET>, sprite = tagged()) =>
    planExport({
      sprite,
      preset: { ...DEFAULT_EXPORT_PRESET, ...patch },
      baseName: 'hero',
      currentFrame: 1,
    });

  it('exports the current frame as PNG at scale', () => {
    const [out] = plan({ format: 'png', scale: 2 });
    expect(out.name).toBe('hero.png');
    expect(out.kind === 'png' && [out.image.width, out.image.height]).toEqual([8, 8]);
    expect(out.kind === 'png' && out.image.pixels[0]).toBe(rgba(40, 0, 0));
  });

  it('writes one sheet and data file per tag', () => {
    const outs = plan({ format: 'sheet', scope: 'eachTag', data: 'godot', layout: 'packed' });
    expect(outs.map((o) => o.name)).toEqual([
      'hero-walk.png',
      'hero-walk.tres',
      'hero-jump.png',
      'hero-jump.tres',
    ]);
    const tres = outs[1].kind === 'text' ? outs[1].text : '';
    expect(tres).toContain('"name": &"walk"');
  });

  it('writes a frame per PNG, a GIF per tag, and the right data names', () => {
    expect(plan({ format: 'frames', scope: 'tag', tag: 'jump' }).map((o) => o.name)).toEqual([
      'hero-0.png',
      'hero-1.png',
    ]);
    expect(plan({ format: 'gif', scope: 'eachTag' }).map((o) => o.name)).toEqual([
      'hero-walk.gif',
      'hero-jump.gif',
    ]);
    expect(plan({ format: 'sheet', data: 'hash', fileName: 'atlas' }).map((o) => o.name)).toEqual([
      'atlas.png',
      'atlas.json',
    ]);
    expect(plan({ format: 'sheet', data: 'none' }).map((o) => o.name)).toEqual(['hero.png']);
  });

  it('explains impossible requests', () => {
    expect(() => plan({ format: 'sheet', scope: 'tag', tag: 'run' })).toThrow(ExportError);
    const plain = createSprite(2, 2);
    expect(() => plan({ format: 'gif', scope: 'eachTag' }, plain)).toThrow(/no tags/);
  });

  it('encodes every output', async () => {
    const files = await encodeOutputs(plan({ format: 'sheet', data: 'array' }), deflate);
    expect(files.map((f) => f.name)).toEqual(['hero.png', 'hero.json']);
    const png = await decodePng(files[0].bytes);
    expect([png.width, png.height]).toEqual([8, 8]);
    expect(JSON.parse(new TextDecoder().decode(files[1].bytes)).frames).toHaveLength(4);
  });

  it('plays tags in their direction and repeat count', () => {
    const sprite = createSprite(2, 2, 3);
    sprite.layers[0].cels.forEach((c, i) => c.fill(rgba(i * 80, 0, 0)));
    sprite.tags = [{ name: 'bob', from: 0, to: 2, direction: 'pingpong', repeat: 2 }];
    const gifOf = (repeat: number) => {
      sprite.tags[0].repeat = repeat;
      const [out] = plan({ format: 'gif', scope: 'tag', tag: 'bob' }, sprite);
      return out.kind === 'bytes' ? out.bytes : new Uint8Array();
    };
    const count = (bytes: Uint8Array, seq: number[]) => {
      let n = 0;
      for (let i = 0; i + seq.length <= bytes.length; i++) {
        if (seq.every((b, k) => bytes[i + k] === b)) n++;
      }
      return n;
    };
    const netscape = [...'NETSCAPE2.0'].map((c) => c.charCodeAt(0));
    const twice = gifOf(2);
    expect(count(twice, [0x21, 0xf9, 0x04])).toBe(4); // 0 1 2 1
    const at = twice.findIndex((_, i) => netscape.every((b, k) => twice[i + k] === b));
    expect(twice[at + 13] | (twice[at + 14] << 8)).toBe(1); // one repeat after the first play
    expect(count(gifOf(1), netscape)).toBe(0); // plays once: no loop block
    expect(count(gifOf(0), netscape)).toBe(1);

    sprite.tags[0].repeat = 2;
    const [, json] = plan({ format: 'sheet', data: 'hash', scope: 'all' }, sprite);
    expect(json.kind === 'text' && JSON.parse(json.text).meta.frameTags).toEqual([
      { name: 'bob', from: 0, to: 2, direction: 'pingpong', repeat: '2' },
    ]);
    const [, tres] = plan({ format: 'sheet', data: 'godot', scope: 'all' }, sprite);
    const text = tres.kind === 'text' ? tres.text : '';
    expect(text.match(/"texture"/g)).toHaveLength(4);
    expect(text).toContain('"loop": false');
  });

  it('keeps grid sheets untrimmed', () => {
    const sheet = gridSheet([frame(4, 0, 0, 1), frame(4, 0, 0, 1)], 4, 4, { columns: 2 });
    expect(sheet.entries.map((e) => e.trimmed)).toEqual([false, false]);
    expect([sheet.width, sheet.height]).toEqual([8, 4]);
  });
});

describe('export presets', () => {
  it('sanitizes input and cleans file names', () => {
    const p = sanitizeExportPreset({
      format: 'bmp',
      scope: 'tag',
      tag: ' walk ',
      scale: 32,
      padding: 2,
      data: 'godot',
      fileName: 'a/b:c',
    });
    expect(p).toMatchObject({
      format: 'png',
      scope: 'tag',
      tag: 'walk',
      scale: 1,
      padding: 2,
      data: 'godot',
      fileName: 'a-b-c',
    });
    expect(cleanFileName('  name. ')).toBe('name');
    expect(cleanFileName('...')).toBeNull();
  });

  it('keeps tag direction and repeat in a .raster file (version 8)', () => {
    const sprite = createSprite(2, 2, 3);
    sprite.tags = [
      { name: 'a', from: 0, to: 2, direction: 'pingpongReverse', repeat: 3 },
      { name: 'b', from: 1, to: 1 },
    ];
    const json = JSON.parse(serializeProject({ sprite, palette: [] }));
    expect(json.version).toBe(8);
    expect(json.tags[1]).toEqual({ name: 'b', from: 1, to: 1 });
    expect(parseProject(JSON.stringify(json)).sprite.tags).toEqual(sprite.tags);
  });

  it('round-trips in a .raster file (version 7)', () => {
    const sprite = createSprite(2, 2);
    sprite.exportPreset = {
      ...DEFAULT_EXPORT_PRESET,
      format: 'sheet',
      layout: 'packed',
      data: 'hash',
      scale: 4,
    };
    const back = parseProject(serializeProject({ sprite, palette: [] })).sprite;
    expect(back.exportPreset).toEqual(sprite.exportPreset);
    expect(
      parseProject(serializeProject({ sprite: createSprite(1, 1), palette: [] })).sprite
        .exportPreset,
    ).toBeUndefined();
  });
});
