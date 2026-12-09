import { describe, expect, it } from 'vitest';
import {
  cleanTag,
  startPlayback,
  stepPlayback,
  tagAt,
  tagsAfterDelete,
  tagsAfterInsert,
  tagSequence,
  type Playback,
  type Tag,
} from './tags';

const walk = { name: 'walk', from: 1, to: 3 };
const idle = { name: 'idle', from: 5, to: 6 };

describe('tagAt', () => {
  it('finds the shortest tag containing a frame', () => {
    const blink = { name: 'blink', from: 2, to: 2 };
    expect(tagAt([walk, idle], 0)).toBeNull();
    expect(tagAt([walk, idle], 3)).toBe(walk);
    expect(tagAt([walk, blink], 2)).toBe(blink);
  });
});

describe('tag sequences and playback', () => {
  const tag = (direction: Tag['direction'], from = 1, to = 3, repeat = 0): Tag => ({
    name: 't',
    from,
    to,
    direction,
    repeat,
  });

  it('play each direction, without repeating ping-pong ends', () => {
    expect(tagSequence(tag('forward'))).toEqual([1, 2, 3]);
    expect(tagSequence(tag('reverse'))).toEqual([3, 2, 1]);
    expect(tagSequence(tag('pingpong'))).toEqual([1, 2, 3, 2]);
    expect(tagSequence(tag('pingpongReverse'))).toEqual([3, 2, 1, 2]);
    expect(tagSequence(tag('pingpong', 4, 5))).toEqual([4, 5]);
    expect(tagSequence(tag('pingpong', 4, 4))).toEqual([4]);
    expect(tagSequence({ name: 'old', from: 0, to: 1 })).toEqual([0, 1]);
  });

  it('loop forever, or stop after the repeat count', () => {
    const frames = (p: Playback, n: number) => {
      const out: number[] = [];
      for (let i = 0; i < n; i++) {
        const next = stepPlayback(p);
        if (!next) break;
        p = next.playback;
        out.push(next.frame);
      }
      return out;
    };
    expect(frames(startPlayback(tag('pingpong'), 1, 8), 9)).toEqual([2, 3, 2, 1, 2, 3, 2, 1, 2]);
    expect(frames(startPlayback(tag('reverse', 1, 3, 2), 3, 8), 20)).toEqual([2, 1, 3, 2, 1]);
    // No tag: every frame in order, forever.
    expect(frames(startPlayback(null, 6, 8), 3)).toEqual([7, 0, 1]);
  });
});

describe('tagsAfterInsert', () => {
  it('shifts later tags and grows tags the frame lands in or right after', () => {
    expect(tagsAfterInsert([walk, idle], 2)).toEqual([
      { name: 'walk', from: 1, to: 4 },
      { name: 'idle', from: 6, to: 7 },
    ]);
    expect(tagsAfterInsert([walk], 4)).toEqual([{ name: 'walk', from: 1, to: 4 }]);
    expect(tagsAfterInsert([walk], 1)).toEqual([{ name: 'walk', from: 2, to: 4 }]);
    expect(tagsAfterInsert([walk], 6)).toEqual([walk]);
  });
});

describe('tagsAfterDelete', () => {
  it('shrinks or shifts tags and drops empty ones', () => {
    expect(tagsAfterDelete([walk, idle], 2)).toEqual([
      { name: 'walk', from: 1, to: 2 },
      { name: 'idle', from: 4, to: 5 },
    ]);
    expect(tagsAfterDelete([walk], 0)).toEqual([{ name: 'walk', from: 0, to: 2 }]);
    expect(tagsAfterDelete([{ name: 'one', from: 2, to: 2 }], 2)).toEqual([]);
    expect(tagsAfterDelete([walk], 7)).toEqual([walk]);
  });
});

describe('cleanTag', () => {
  it('orders and clamps the range and tidies the name', () => {
    expect(cleanTag({ name: '  run ', from: 9, to: -2 }, 4)).toEqual({
      name: 'run',
      from: 0,
      to: 3,
    });
    expect(cleanTag({ name: '', from: 1, to: 1 }, 4).name).toBe('Tag');
    // Direction and repeat: kept when valid, left out when they're the defaults.
    expect(cleanTag({ name: 'a', from: 0, to: 1, direction: 'pingpong', repeat: 3.4 }, 4)).toEqual({
      name: 'a',
      from: 0,
      to: 1,
      direction: 'pingpong',
      repeat: 3,
    });
    expect(
      cleanTag({ name: 'a', from: 0, to: 1, direction: 'sideways' as never, repeat: -2 }, 4),
    ).toEqual({ name: 'a', from: 0, to: 1 });
  });
});
