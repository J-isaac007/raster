import { describe, expect, it } from 'vitest';
import { ease, EASINGS, placementAt, tweenPlacements } from '@core/easing';
import { RED, setup } from './testing';

describe('easing', () => {
  it('starts at 0, ends at 1 and never goes back', () => {
    for (const e of EASINGS) {
      expect(ease(e, 0)).toBe(0);
      expect(ease(e, 1)).toBe(1);
      for (let t = 0; t < 1; t += 0.05)
        expect(ease(e, t + 0.05)).toBeGreaterThanOrEqual(ease(e, t));
    }
    expect(ease('easeIn', 0.5)).toBe(0.125);
    expect(ease('easeOut', 0.5)).toBe(0.875);
    expect(ease('easeInOut', 0.5)).toBe(0.5);
  });

  it('moves and turns evenly and grows by the same factor each step', () => {
    const from = { cx: 0, cy: 0, angle: 0, scaleX: 1, scaleY: 1 };
    const to = { cx: 10, cy: -4, angle: 90, scaleX: 4, scaleY: 1 };
    expect(placementAt(from, to, 0.5)).toEqual({ cx: 5, cy: -2, angle: 45, scaleX: 2, scaleY: 1 });
    const steps = tweenPlacements(from, to, 4, 'linear');
    expect(steps).toHaveLength(4);
    expect(steps[3]).toEqual(to);
  });
});

/** A 16×16 editor with a 2×2 red square at (1, 1) on frame 1 of `frames`, selected. */
function square(frames = 3, duplicate = false) {
  const t = setup(16, 16);
  const { ed } = t;
  for (const [x, y] of [
    [1, 1],
    [2, 1],
    [1, 2],
    [2, 2],
  ])
    ed.activeLayer.pixels[y * 16 + x] = RED;
  for (let i = 1; i < frames; i++) {
    if (duplicate) ed.duplicateFrame();
    else ed.addFrame();
  }
  ed.setFrame(0);
  ed.select({ x: 1, y: 1, width: 2, height: 2 });
  ed.history.clear();
  return t;
}

const redAt = (cel: Uint32Array) =>
  [...cel].flatMap((c, i) => (c === RED ? [[i % 16, Math.floor(i / 16)]] : []));

describe('Editor tween', () => {
  it('draws the selection along the way to the end placement, as one undo step', () => {
    const { ed } = square(3);
    expect(ed.beginTween()).toBe(true);
    const t = ed.getState().tween!;
    expect(t).toMatchObject({ start: 0, end: 2, easing: 'linear', from: { cx: 2, cy: 2 } });
    ed.setTransform({ cx: 10, cy: 2 });
    ed.applyTween();
    const cels = ed.activeLayer.cels;
    expect(redAt(cels[0])).toEqual([
      [1, 1],
      [2, 1],
      [1, 2],
      [2, 2],
    ]); // start untouched
    expect(redAt(cels[1])[0]).toEqual([5, 1]);
    expect(redAt(cels[2])[0]).toEqual([9, 1]);
    expect(ed.getState().tween).toBeNull();
    expect(ed.getState().undoLabel).toBe('Tween');
    ed.undo();
    expect(redAt(ed.activeLayer.cels[1])).toEqual([]);
  });

  it('adds frames past the last one, as copies of the start frame', () => {
    const { ed } = square(2);
    ed.addTag({ name: 'all', from: 0, to: 1 });
    ed.beginTween();
    ed.setTweenOptions({ end: 4, easing: 'easeIn' });
    ed.setTransform({ cx: 14, cy: 2 });
    ed.applyTween();
    expect(ed.sprite.frames).toHaveLength(5);
    expect(ed.sprite.tags[0]).toMatchObject({ from: 0, to: 4 });
    // Ease in: slow start, so frame 2 has barely moved.
    expect(redAt(ed.activeLayer.cels[1])[0][0]).toBeLessThan(3);
    expect(redAt(ed.activeLayer.cels[4])[0]).toEqual([13, 1]);
    ed.undo();
    expect(ed.sprite.frames).toHaveLength(2);
  });

  it('clears the original on later frames, or keeps it', () => {
    const { ed } = square(2, true);
    ed.beginTween();
    ed.setTransform({ cx: 10, cy: 10 });
    ed.applyTween();
    expect(redAt(ed.activeLayer.cels[1])).toEqual([
      [9, 9],
      [10, 9],
      [9, 10],
      [10, 10],
    ]);

    const second = square(2, true).ed;
    second.beginTween();
    second.setTweenOptions({ clearOriginal: false });
    second.setTransform({ cx: 10, cy: 10 });
    second.applyTween();
    expect(redAt(second.activeLayer.cels[1])).toHaveLength(8);
  });

  it('unlinks linked cels it draws on', () => {
    const { ed } = square(1);
    ed.duplicateLinkedFrame();
    ed.setFrame(0);
    ed.select({ x: 1, y: 1, width: 2, height: 2 });
    expect(ed.activeLayer.cels[1]).toBe(ed.activeLayer.cels[0]);
    ed.beginTween();
    ed.setTransform({ cx: 8, cy: 8 });
    ed.applyTween();
    expect(ed.activeLayer.cels[1]).not.toBe(ed.activeLayer.cels[0]);
    expect(redAt(ed.activeLayer.cels[0])[0]).toEqual([1, 1]);
  });

  it('turns and scales on the way, and cancels without a trace', () => {
    const { ed } = square(3);
    ed.beginTween();
    ed.setTransform({ angle: 90, scaleX: 2, scaleY: 2, cx: 8, cy: 8 });
    ed.applyTween();
    expect(redAt(ed.activeLayer.cels[2])).toHaveLength(16); // 4×4 at the end
    expect(redAt(ed.activeLayer.cels[1]).length).toBeGreaterThan(4);

    const other = square(3).ed;
    other.beginTween();
    other.setTransform({ cx: 12 });
    other.cancelTween();
    expect(other.getState().tween).toBeNull();
    expect(other.getState().transform).toBeNull();
    expect(redAt(other.activeLayer.cels[0])).toHaveLength(4);
    expect(redAt(other.activeLayer.cels[1])).toHaveLength(0);
    expect(other.getState().undoLabel).toBeUndefined();
  });

  it('applies through Apply Transform (Enter) too', () => {
    const { ed } = square(2);
    ed.beginTween();
    ed.setTransform({ cx: 6 });
    ed.applyTransform();
    expect(ed.getState().undoLabel).toBe('Tween');
  });
});
