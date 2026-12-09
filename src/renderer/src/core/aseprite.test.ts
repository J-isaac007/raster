import { describe, expect, it } from 'vitest';
import { isAsepriteData, isAsepriteFile, parseAseprite } from './aseprite';
import { celOpacity, celTiles } from './cels';
import { rgba } from './color';
import { FormatError } from './format';
import { cellValue, FLIP_X } from './tilemap';

// ---- a tiny Aseprite writer -------------------------------------------------

const stream = async (s: CompressionStream | DecompressionStream, data: Uint8Array) =>
  new Uint8Array(
    await new Response(new Blob([data as BlobPart]).stream().pipeThrough(s)).arrayBuffer(),
  );
const zlib = (d: Uint8Array) => stream(new CompressionStream('deflate'), d);
/**
 * Inflates into a view that starts partway into a larger buffer, as Node's
 * zlib does (its Buffers share a pool), so the parser must not read `.buffer`.
 */
const inflate = async (d: Uint8Array) => {
  const out = await stream(new DecompressionStream('deflate'), d);
  const pool = new Uint8Array(out.length + 5);
  pool.set(out, 3);
  return pool.subarray(3, 3 + out.length);
};

class Bytes {
  out: number[] = [];
  byte(v: number) {
    this.out.push(v & 0xff);
    return this;
  }
  word(v: number) {
    return this.byte(v).byte(v >> 8);
  }
  dword(v: number) {
    return this.word(v & 0xffff).word((v >>> 16) & 0xffff);
  }
  zeros(n: number) {
    for (let i = 0; i < n; i++) this.byte(0);
    return this;
  }
  str(s: string) {
    const b = new TextEncoder().encode(s);
    this.word(b.length);
    b.forEach((x) => this.byte(x));
    return this;
  }
  raw(b: ArrayLike<number>) {
    for (let i = 0; i < b.length; i++) this.byte(b[i]);
    return this;
  }
}

const chunk = (type: number, body: Bytes) =>
  new Bytes()
    .dword(6 + body.out.length)
    .word(type)
    .raw(body.out);

const frame = (chunks: Bytes[], duration = 100) => {
  const body = chunks.flatMap((c) => c.out);
  return new Bytes()
    .dword(16 + body.length)
    .word(0xf1fa)
    .word(chunks.length)
    .word(duration)
    .zeros(2)
    .dword(chunks.length)
    .raw(body);
};

function file(
  { width = 4, height = 4, depth = 32, transparent = 0 } = {},
  frames: Bytes[],
): Uint8Array {
  const body = frames.flatMap((f) => f.out);
  const h = new Bytes()
    .dword(128 + body.length)
    .word(0xa5e0)
    .word(frames.length)
    .word(width)
    .word(height)
    .word(depth)
    .dword(1) // layer opacity is valid
    .word(100)
    .dword(0)
    .dword(0)
    .byte(transparent)
    .zeros(3)
    .word(0)
    .byte(1)
    .byte(1)
    .zeros(4 + 4 + 84);
  return Uint8Array.from([...h.out, ...body]);
}

const layer = (
  name: string,
  { flags = 3, type = 0, level = 0, blend = 0, opacity = 255, tileset = -1 } = {},
) => {
  const b = new Bytes()
    .word(flags)
    .word(type)
    .word(level)
    .zeros(4)
    .word(blend)
    .byte(opacity)
    .zeros(3)
    .str(name);
  if (type === 2) b.dword(tileset);
  return chunk(0x2004, b);
};

const celHead = (layerIndex: number, x: number, y: number, type: number, opacity = 255) =>
  new Bytes().word(layerIndex).word(x).word(y).byte(opacity).word(type).word(0).zeros(5);

const rawCel = (layerIndex: number, x: number, y: number, w: number, h: number, px: number[]) =>
  chunk(0x2005, celHead(layerIndex, x, y, 0).word(w).word(h).raw(px));

const zipCel = async (
  layerIndex: number,
  x: number,
  y: number,
  w: number,
  h: number,
  px: number[],
  opacity = 255,
) =>
  chunk(
    0x2005,
    celHead(layerIndex, x, y, 2, opacity)
      .word(w)
      .word(h)
      .raw(await zlib(Uint8Array.from(px))),
  );

const linkCel = (layerIndex: number, to: number) =>
  chunk(0x2005, celHead(layerIndex, 0, 0, 1).word(to));

const RED = [255, 0, 0, 255];
const BLUE = [0, 0, 255, 255];

// ---- tests -------------------------------------------------------------------

describe('Aseprite files', () => {
  it('tell Aseprite sprites from Adobe swatch files', () => {
    expect(isAsepriteFile('hero.aseprite')).toBe(true);
    expect(isAsepriteFile('HERO.ASE')).toBe(true);
    expect(isAsepriteData(file({}, [frame([])]))).toBe(true);
    const swatch = new Uint8Array(200);
    swatch.set([65, 83, 69, 70]); // "ASEF"
    expect(isAsepriteData(swatch)).toBe(false);
  });

  it('read frames, layers, cels, links, opacity, blend modes and tags', async () => {
    const tags = new Bytes().word(1).zeros(8);
    tags.word(0).word(1).byte(2).word(0).zeros(6).zeros(3).zeros(1).str('walk');
    const bytes = file({}, [
      frame(
        [
          layer('Back', { opacity: 128, blend: 1 }),
          layer('Hidden', { flags: 2 }),
          await zipCel(0, 1, 1, 2, 2, [...RED, ...RED, ...RED, ...BLUE], 64),
          chunk(0x2018, tags),
        ],
        120,
      ),
      frame([linkCel(0, 0)], 80),
    ]);
    const { project, notes } = await parseAseprite(bytes, inflate);
    const { sprite } = project;
    expect(sprite.frames.map((f) => f.duration)).toEqual([120, 80]);
    const [back, hidden] = sprite.layers;
    expect(back).toMatchObject({ name: 'Back', blendMode: 'multiply', visible: true });
    expect(back.opacity).toBeCloseTo(128 / 255);
    expect(hidden).toMatchObject({ name: 'Hidden', visible: false });
    expect(back.cels[0][1 * 4 + 1]).toBe(rgba(255, 0, 0));
    expect(back.cels[0][2 * 4 + 2]).toBe(rgba(0, 0, 255));
    expect(back.cels[0][0]).toBe(0);
    expect(back.cels[1]).toBe(back.cels[0]); // linked
    expect(celOpacity(back.cels[0])).toBeCloseTo(64 / 255);
    expect(sprite.tags).toEqual([{ name: 'walk', from: 0, to: 1, direction: 'pingpong' }]);
    expect(notes.join(' ')).not.toMatch(/tags open as/);
  });

  it('nest layers in groups and map unknown blend modes to Normal', async () => {
    const bytes = file({}, [
      frame([
        layer('Body', { type: 1, flags: 1 | 32 }),
        layer('Arm', { level: 1, blend: 8 }),
        layer('Top'),
      ]),
    ]);
    const { project, notes } = await parseAseprite(bytes, inflate);
    const { sprite } = project;
    expect(sprite.groups).toHaveLength(1);
    expect(sprite.groups[0]).toMatchObject({ name: 'Body', collapsed: true });
    expect(sprite.layers.map((l) => [l.name, l.groupId])).toEqual([
      ['Arm', sprite.groups[0].id],
      ['Top', null],
    ]);
    expect(sprite.layers[0].blendMode).toBe('normal');
    expect(notes).toContain('some blend modes open as Normal');
  });

  it('read grayscale and indexed pixels, the palette and transparency', async () => {
    const gray = await parseAseprite(
      file({ depth: 16, width: 2, height: 1 }, [
        frame([layer('L'), rawCel(0, 0, 0, 2, 1, [10, 255, 200, 0])]),
      ]),
      inflate,
    );
    expect([...gray.project.sprite.layers[0].pixels]).toEqual([rgba(10, 10, 10), 0]);

    const pal = new Bytes().dword(3).dword(0).dword(2).zeros(8);
    pal
      .word(0)
      .raw([0, 0, 0, 255])
      .word(0)
      .raw([255, 0, 0, 255])
      .word(1)
      .raw([0, 255, 0, 255])
      .str('green');
    const indexed = await parseAseprite(
      file({ depth: 8, width: 3, height: 1, transparent: 0 }, [
        frame([
          chunk(0x2019, pal),
          layer('Bg', { flags: 3 | 8 }),
          layer('Fg'),
          rawCel(0, 0, 0, 3, 1, [0, 1, 2]),
          rawCel(1, 0, 0, 3, 1, [0, 1, 2]),
        ]),
      ]),
      inflate,
    );
    const { sprite, palette, indexed: isIndexed } = indexed.project;
    expect(palette).toEqual([rgba(0, 0, 0), rgba(255, 0, 0), rgba(0, 255, 0)]);
    expect(isIndexed).toBe(true);
    // Index 0 is transparent, except on the background layer.
    expect([...sprite.layers[0].pixels]).toEqual(palette);
    expect([...sprite.layers[1].pixels]).toEqual([0, rgba(255, 0, 0), rgba(0, 255, 0)]);
  });

  it('read old palette chunks', async () => {
    const old = new Bytes().word(1).byte(0).byte(2).raw([255, 0, 0, 0, 0, 255]);
    const { project } = await parseAseprite(file({}, [frame([chunk(0x0004, old)])]), inflate);
    expect(project.palette).toEqual([rgba(255, 0, 0), rgba(0, 0, 255)]);
  });

  it('read slices with their 9-slice center and pivot', async () => {
    const s = new Bytes().dword(2).dword(3).dword(0).str('hitbox');
    s.dword(0).dword(1).dword(1).dword(3).dword(2); // key: frame, x, y, w, h
    s.dword(1).dword(0).dword(1).dword(2); // center
    s.dword(1).dword(2); // pivot
    s.dword(1)
      .dword(0)
      .dword(0)
      .dword(1)
      .dword(1)
      .dword(0)
      .dword(0)
      .dword(1)
      .dword(1)
      .dword(0)
      .dword(0);
    const { project, notes } = await parseAseprite(file({}, [frame([chunk(0x2022, s)])]), inflate);
    expect(project.sprite.slices[0]).toMatchObject({
      name: 'hitbox',
      bounds: { x: 1, y: 1, w: 3, h: 2 },
      center: { x: 1, y: 0, w: 1, h: 2 },
      pivot: { x: 1, y: 2 },
    });
    expect(notes).toContain('slices keep their first key');
  });

  it('read tilesets and tilemap cels, flips included', async () => {
    // Tileset of 2×2 tiles: Aseprite's empty tile 0, then one red/blue tile.
    const tilePixels = [...new Array(16).fill(0), ...RED, ...BLUE, ...BLUE, ...BLUE];
    const ts = new Bytes()
      .dword(0)
      .dword(2 | 4)
      .dword(2)
      .word(2)
      .word(2)
      .word(1)
      .zeros(14)
      .str('Ground');
    const zipped = await zlib(Uint8Array.from(tilePixels));
    ts.dword(zipped.length).raw(zipped);
    const cells = new Bytes().dword(1).dword(1 | 0x80000000);
    const tilemapCel = chunk(
      0x2005,
      celHead(0, 0, 0, 3)
        .word(2)
        .word(1)
        .word(32)
        .dword(0x1fffffff)
        .dword(0x80000000)
        .dword(0x40000000)
        .dword(0x20000000)
        .zeros(10)
        .raw(await zlib(Uint8Array.from(cells.out))),
    );
    const { project } = await parseAseprite(
      file({ width: 4, height: 2 }, [
        frame([chunk(0x2023, ts), layer('Map', { type: 2, tileset: 0 }), tilemapCel]),
      ]),
      inflate,
    );
    const { sprite } = project;
    expect(sprite.tilesets).toHaveLength(1);
    expect(sprite.tilesets[0].tiles).toHaveLength(1);
    const map = sprite.layers[0];
    expect(map.tilesetId).toBe(sprite.tilesets[0].id);
    expect([...celTiles(map.pixels)!.cells]).toEqual([cellValue(0), cellValue(0, FLIP_X)]);
    const R = rgba(255, 0, 0);
    const B = rgba(0, 0, 255);
    expect([...map.pixels]).toEqual([R, B, B, R, B, B, B, B]);
  });

  it('refuse damaged and oversized files with a clear message', async () => {
    const good = file({}, [frame([layer('L'), await zipCel(0, 0, 0, 1, 1, RED)])]);
    await expect(parseAseprite(good.slice(0, good.length - 5), inflate)).rejects.toThrow(
      FormatError,
    );
    const bad = good.slice();
    bad[4] = 0;
    await expect(parseAseprite(bad, inflate)).rejects.toThrow('Not an Aseprite file');
    await expect(parseAseprite(file({ width: 4096 }, [frame([])]), inflate)).rejects.toThrow(
      /up to 2048/,
    );
  });

  it('draw a cel with a z-index at its place in the stack', async () => {
    // Back (index 0) and Front (index 1); on frame 1 Back's cel has z +1, so it draws over Front.
    const zCel = (layerIndex: number, z: number, px: number[]) =>
      chunk(
        0x2005,
        new Bytes()
          .word(layerIndex)
          .word(0)
          .word(0)
          .byte(255)
          .word(0)
          .word(z)
          .zeros(5)
          .word(1)
          .word(1)
          .raw(px),
      );
    const { project, notes } = await parseAseprite(
      file({ width: 1, height: 1 }, [
        frame([layer('Back'), layer('Front'), zCel(0, 1, RED), zCel(1, 0, BLUE)]),
        frame([zCel(0, 0, RED), zCel(1, 0, BLUE)]),
      ]),
      inflate,
    );
    const { sprite } = project;
    expect(sprite.layers.map((l) => l.name)).toEqual(['Back', 'Front', 'Back (z +1)']);
    const top = (f: number) => {
      for (let i = sprite.layers.length - 1; i >= 0; i--) {
        const c = sprite.layers[i].cels[f][0];
        if (c) return c;
      }
      return 0;
    };
    expect(top(0)).toBe(rgba(255, 0, 0)); // Back over Front
    expect(top(1)).toBe(rgba(0, 0, 255)); // the usual order
    expect(notes.join(' ')).not.toMatch(/z-order/);
  });
});
