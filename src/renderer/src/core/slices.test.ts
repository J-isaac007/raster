import { describe, expect, it } from 'vitest';
import { planExport } from './exporter';
import { DEFAULT_EXPORT_PRESET } from './exportPreset';
import { parseProject, serializeProject } from './format';
import {
  defaultCenter,
  dragSlice,
  hitSlice,
  sanitizeSlice,
  sliceMeta,
  sliceRectFrom,
  type Slice,
} from './slices';
import { createSprite } from './sprite';

const slice = (patch: Partial<Slice> = {}): Slice => ({
  id: 'a',
  name: 'hitbox',
  color: '#ffb020',
  bounds: { x: 4, y: 2, w: 10, h: 12 },
  center: null,
  pivot: null,
  ...patch,
});

describe('slice geometry', () => {
  it('finds handles of the picked slice, then any slice body', () => {
    const a = slice({ center: { x: 2, y: 3, w: 6, h: 6 }, pivot: { x: 5, y: 12 } });
    const b = slice({ id: 'b', bounds: { x: 0, y: 0, w: 3, h: 3 } });
    const all = [a, b];
    expect(hitSlice(all, 'a', 4, 2, 0.3)).toEqual({ id: 'a', part: 'nw' });
    expect(hitSlice(all, 'a', 14, 8, 0.3)).toEqual({ id: 'a', part: 'e' });
    expect(hitSlice(all, 'a', 9, 14, 0.3)).toEqual({ id: 'a', part: 'pivot' });
    expect(hitSlice(all, 'a', 8, 5, 0.3)).toEqual({ id: 'a', part: 'center-n' });
    expect(hitSlice(all, 'a', 7.5, 9, 0.3)).toEqual({ id: 'a', part: 'move' });
    // Handles only for the picked slice.
    expect(hitSlice(all, null, 4, 2, 0.3)).toEqual({ id: 'a', part: 'move' });
    expect(hitSlice(all, 'a', 1, 1, 0.3)).toEqual({ id: 'b', part: 'move' });
    expect(hitSlice(all, 'a', 30, 30, 0.3)).toBeNull();
  });

  it('moves and resizes, keeping the center and pivot in place on the canvas', () => {
    const a = slice({ center: { x: 2, y: 2, w: 4, h: 4 }, pivot: { x: 5, y: 12 } });
    expect(dragSlice(a, 'move', 3, -1).bounds).toEqual({ x: 7, y: 1, w: 10, h: 12 });
    const grown = dragSlice(a, 'nw', -2, -1);
    expect(grown.bounds).toEqual({ x: 2, y: 1, w: 12, h: 13 });
    expect(grown.center).toEqual({ x: 4, y: 3, w: 4, h: 4 });
    expect(grown.pivot).toEqual({ x: 7, y: 13 });
    // Never smaller than 1×1.
    expect(dragSlice(a, 'e', -50, 0).bounds.w).toBe(1);
    expect(dragSlice(a, 'n', 0, 50).bounds.h).toBe(1);
  });

  it('keeps the 9-slice center inside the slice', () => {
    const a = slice({ center: defaultCenter(10, 12) });
    expect(a.center).toEqual({ x: 3, y: 4, w: 4, h: 4 });
    expect(dragSlice(a, 'center-e', 50, 0).center).toEqual({ x: 3, y: 4, w: 7, h: 4 });
    expect(dragSlice(a, 'center-n', 0, -50).center).toEqual({ x: 3, y: 0, w: 4, h: 8 });
    expect(dragSlice(a, 'center-w', 50, 0).center?.w).toBe(1);
  });

  it('builds rectangles from corners and reads saved slices', () => {
    expect(sliceRectFrom(5, 5, 2, 8)).toEqual({ x: 2, y: 5, w: 4, h: 4 });
    expect(sanitizeSlice({ bounds: { x: 0, y: 0, w: 0, h: 2 } }, 'x')).toBeNull();
    expect(
      sanitizeSlice(
        {
          name: ' ',
          color: 'red',
          bounds: { x: 1, y: 1, w: 4, h: 4 },
          center: { x: 3, y: 3, w: 9, h: 9 },
        },
        'x',
      ),
    ).toEqual({
      id: 'x',
      name: 'Slice',
      color: '#ffb020',
      bounds: { x: 1, y: 1, w: 4, h: 4 },
      center: { x: 3, y: 3, w: 1, h: 1 },
      pivot: null,
    });
  });
});

describe('slices in files and exports', () => {
  it('round-trip through a .raster file', () => {
    const sprite = createSprite(16, 16);
    sprite.slices = [slice({ center: { x: 1, y: 1, w: 2, h: 2 }, pivot: { x: 5, y: 12 } })];
    const back = parseProject(serializeProject({ sprite, palette: [] })).sprite;
    expect(back.slices).toHaveLength(1);
    const { id: _a, ...was } = sprite.slices[0];
    const { id: _b, ...now } = back.slices[0];
    void _a;
    void _b;
    expect(now).toEqual(was);
  });

  it('export as Aseprite meta.slices, scaled, and as Godot comments', () => {
    const sprite = createSprite(16, 16);
    sprite.slices = [slice({ pivot: { x: 5, y: 12 } })];
    expect(sliceMeta(sprite.slices, 2)[0]).toEqual({
      name: 'hitbox',
      color: '#ffb020ff',
      keys: [{ frame: 0, bounds: { x: 8, y: 4, w: 20, h: 24 }, pivot: { x: 10, y: 24 } }],
    });
    const preset = { ...DEFAULT_EXPORT_PRESET, format: 'sheet' as const, scale: 2 };
    const json = planExport({
      sprite,
      preset: { ...preset, data: 'array' },
      baseName: 'h',
      currentFrame: 0,
    })[1];
    expect(json.kind === 'text' && JSON.parse(json.text).meta.slices[0].keys[0].bounds).toEqual({
      x: 8,
      y: 4,
      w: 20,
      h: 24,
    });
    const tres = planExport({
      sprite,
      preset: { ...preset, data: 'godot' },
      baseName: 'h',
      currentFrame: 0,
    })[1];
    expect(tres.kind === 'text' && tres.text).toContain(
      '; slice "hitbox" Rect2(8, 4, 20, 24) pivot=Vector2(10, 24)',
    );
  });
});
