import { describe, expect, it } from 'vitest';
import { dragSlice } from '@core/slices';
import { setup } from './testing';

describe('Editor slices', () => {
  it('adds, edits and deletes slices undoably', () => {
    const { ed } = setup(16, 16);
    const id = ed.addSlice({ x: 1, y: 1, w: 4, h: 4 })!;
    expect(ed.getState().activeSliceId).toBe(id);
    expect(ed.getState().slices[0]).toMatchObject({
      name: 'Slice 1',
      bounds: { x: 1, y: 1, w: 4, h: 4 },
    });
    expect(ed.getState().dirty).toBe(true);

    // A drag: many updates with one key merge into one undo step.
    const start = ed.getState().slices[0];
    for (let d = 1; d <= 3; d++) {
      const { id: _id, ...next } = dragSlice(start, 'move', d, 0);
      void _id;
      ed.updateSlice(id, next, 'drag-1');
    }
    ed.sealHistory();
    expect(ed.getState().slices[0].bounds.x).toBe(4);
    ed.undo();
    expect(ed.getState().slices[0].bounds.x).toBe(1);
    ed.redo();

    ed.deleteSlice(id);
    expect(ed.getState().slices).toEqual([]);
    expect(ed.getState().activeSliceId).toBeNull();
    ed.undo();
    expect(ed.getState().slices).toHaveLength(1);
    ed.undo();
    ed.undo();
    expect(ed.getState().slices).toEqual([]);
  });

  it('gives new slices their own colors and names', () => {
    const { ed } = setup(8, 8);
    ed.addSlice({ x: 0, y: 0, w: 2, h: 2 });
    ed.addSlice({ x: 2, y: 2, w: 2, h: 2 });
    const [a, b] = ed.getState().slices;
    expect([a.name, b.name]).toEqual(['Slice 1', 'Slice 2']);
    expect(a.color).not.toBe(b.color);
  });
});
