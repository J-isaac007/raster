import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { rgba } from '@core/color';
import { DEFAULT_EXPORT_PRESET } from '@core/exportPreset';
import { serializeProject } from '@core/format';
import { createSprite } from '@core/sprite';
import { runCli } from './cli';
import { isCliInvocation, parseCliArgs } from './cliArgs';

describe('command-line arguments', () => {
  it('recognizes command-line runs', () => {
    expect(isCliInvocation(['--export', 'a.raster'])).toBe(true);
    expect(isCliInvocation(['--help'])).toBe(true);
    expect(isCliInvocation(['C:/art/a.raster'])).toBe(false);
  });

  it('parses options in both spellings', () => {
    const cmd = parseCliArgs([
      '--export',
      'hero.raster',
      '--format=sheet',
      '--packed',
      '--data',
      'godot',
      '--scale',
      '4',
      '--each-tag',
      '--out',
      'build',
      '--quiet',
    ]);
    expect(cmd).toEqual({
      kind: 'export',
      file: 'hero.raster',
      overrides: { format: 'sheet', layout: 'packed', data: 'godot', scale: 4, scope: 'eachTag' },
      frame: 0,
      out: 'build',
      quiet: true,
    });
    expect(parseCliArgs(['--export', 'a.raster', '--tag', 'walk', '--frame', '3'])).toMatchObject({
      overrides: { scope: 'tag', tag: 'walk' },
      frame: 2,
    });
    expect(parseCliArgs(['--export', 'a.raster', '--tilemap'])).toMatchObject({
      overrides: { format: 'tilemap' },
    });
  });

  it('explains bad arguments', () => {
    const msg = (args: string[]) => {
      const c = parseCliArgs(args);
      return c.kind === 'error' ? c.message : null;
    };
    expect(msg(['--format', 'sheet'])).toMatch(/--export needs/);
    expect(msg(['--export', 'a.raster', '--format', 'bmp'])).toMatch(/png, gif, apng, webp, sheet/);
    expect(msg(['--export', 'a.raster', '--scale', '3'])).toMatch(/1, 2, 4, 8, 16/);
    expect(msg(['--export', 'a.raster', '--tag', 'a', '--each-tag'])).toMatch(/only one/);
    expect(msg(['--export', 'a.raster', '--colour'])).toMatch(/Unknown option --colour/);
    expect(msg(['--export'])).toMatch(/needs a value/);
    expect(parseCliArgs(['--help'])).toEqual({ kind: 'help' });
  });
});

describe('command-line export', () => {
  let dir: string;
  const io = () => {
    const out: string[] = [];
    const err: string[] = [];
    return { out, err, io: { out: (l: string) => out.push(l), err: (l: string) => err.push(l) } };
  };

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'raster-cli-'));
    const sprite = createSprite(4, 4, 3);
    sprite.layers[0].cels.forEach((c, i) => c.fill(rgba(50 * (i + 1), 0, 0)));
    sprite.tags = [
      { name: 'walk', from: 0, to: 1 },
      { name: 'idle', from: 2, to: 2 },
    ];
    sprite.exportPreset = { ...DEFAULT_EXPORT_PRESET, format: 'sheet', data: 'array', scale: 2 };
    await writeFile(join(dir, 'hero.raster'), serializeProject({ sprite, palette: [] }));
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  it('uses the preset saved in the file', async () => {
    const t = io();
    expect(await runCli(['--export', join(dir, 'hero.raster')], t.io)).toBe(0);
    expect((await readdir(dir)).sort()).toEqual(['hero.json', 'hero.png', 'hero.raster']);
    const json = JSON.parse(await readFile(join(dir, 'hero.json'), 'utf8'));
    expect(json.frames).toHaveLength(3);
    expect(json.frames[0].frame.w).toBe(8);
    expect(t.out).toHaveLength(2);
    const png = await readFile(join(dir, 'hero.png'));
    expect([...png.subarray(1, 4)].map((c) => String.fromCharCode(c)).join('')).toBe('PNG');
  });

  it('lets options override the preset and writes to --out', async () => {
    const out = join(dir, 'build', 'sprites');
    const t = io();
    const code = await runCli(
      [
        '--export',
        join(dir, 'hero.raster'),
        '--each-tag',
        '--data',
        'godot',
        '--out',
        out,
        '--quiet',
      ],
      t.io,
    );
    expect(code).toBe(0);
    expect((await readdir(out)).sort()).toEqual([
      'hero-idle.png',
      'hero-idle.tres',
      'hero-walk.png',
      'hero-walk.tres',
    ]);
    expect(t.out).toEqual([]);
  });

  it('exports straight from an Aseprite file', async () => {
    // A 2×1 RGBA sprite: one layer, one raw cel with a red and a blue pixel.
    const le = (n: number, size: number) => [...Array(size)].map((_, i) => (n >>> (8 * i)) & 0xff);
    const name = [...new TextEncoder().encode('L')];
    const layerBody = [
      ...le(3, 2),
      ...le(0, 2),
      ...le(0, 2),
      ...le(0, 4),
      ...le(0, 2),
      255,
      0,
      0,
      0,
      ...le(name.length, 2),
      ...name,
    ];
    const celBody = [
      ...le(0, 2),
      ...le(0, 2),
      ...le(0, 2),
      255,
      ...le(0, 2),
      ...le(0, 2),
      0,
      0,
      0,
      0,
      0,
      ...le(2, 2),
      ...le(1, 2),
      255,
      0,
      0,
      255,
      0,
      0,
      255,
      255,
    ];
    const chunk = (type: number, body: number[]) => [
      ...le(6 + body.length, 4),
      ...le(type, 2),
      ...body,
    ];
    const chunks = [...chunk(0x2004, layerBody), ...chunk(0x2005, celBody)];
    const frame = [
      ...le(16 + chunks.length, 4),
      ...le(0xf1fa, 2),
      ...le(2, 2),
      ...le(100, 2),
      0,
      0,
      ...le(2, 4),
      ...chunks,
    ];
    const header = [
      ...le(128 + frame.length, 4),
      ...le(0xa5e0, 2),
      ...le(1, 2),
      ...le(2, 2),
      ...le(1, 2),
      ...le(32, 2),
      ...le(1, 4),
      ...new Array(128 - 18).fill(0),
    ];
    await writeFile(join(dir, 'gem.aseprite'), Uint8Array.from([...header, ...frame]));
    const t = io();
    expect(await runCli(['--export', join(dir, 'gem.aseprite'), '--scale', '4'], t.io)).toBe(0);
    expect(t.out).toEqual([join(dir, 'gem.png')]);
    const png = await readFile(join(dir, 'gem.png'));
    expect(png.readUInt32BE(16)).toBe(8); // IHDR width: 2 px at 4×
  });

  it('returns 1 for bad arguments and 2 for files it cannot use', async () => {
    const t = io();
    expect(await runCli(['--export', join(dir, 'hero.raster'), '--scale', '0'], t.io)).toBe(1);
    expect(await runCli(['--export', join(dir, 'missing.raster')], t.io)).toBe(2);
    await writeFile(join(dir, 'broken.raster'), '{');
    expect(await runCli(['--export', join(dir, 'broken.raster')], t.io)).toBe(2);
    expect(await runCli(['--export', join(dir, 'hero.raster'), '--tag', 'run'], t.io)).toBe(2);
    expect(t.err.at(-1)).toMatch(/no tag named "run"/);
    expect(await runCli(['--export', join(dir, 'hero.png')], t.io)).toBe(1);
  });
});
