/** How a tag plays its frames (Aseprite's four directions). */
export const TAG_DIRECTIONS = ['forward', 'reverse', 'pingpong', 'pingpongReverse'] as const;
export type TagDirection = (typeof TAG_DIRECTIONS)[number];

export const TAG_DIRECTION_LABELS: Record<TagDirection, string> = {
  forward: 'Forward',
  reverse: 'Reverse',
  pingpong: 'Ping-pong',
  pingpongReverse: 'Ping-pong reverse',
};

/**
 * A named range of frames, such as "walk" or "idle": one animation loop in a
 * sprite. `from` and `to` are frame indices, both included. `direction` and
 * `repeat` are left out when they're the defaults (forward, forever); read
 * them with `tagDirection` and `tagRepeat`.
 */
export interface Tag {
  name: string;
  from: number;
  to: number;
  direction?: TagDirection;
  /** How many times the tag plays before stopping; 0 or missing plays forever. */
  repeat?: number;
}

export const MAX_TAG_NAME = 64;
export const MAX_TAG_REPEAT = 9999;

export const tagDirection = (t: Tag): TagDirection => t.direction ?? 'forward';
export const tagRepeat = (t: Tag): number => t.repeat ?? 0;

/**
 * The frames one pass of a tag plays, in order. Ping-pong runs to the end and
 * back without repeating the end frames (as Aseprite does): 1 2 3 2, then
 * again from 1.
 */
export function tagSequence(t: Tag): number[] {
  const up = Array.from({ length: t.to - t.from + 1 }, (_, i) => t.from + i);
  const down = [...up].reverse();
  switch (tagDirection(t)) {
    case 'forward':
      return up;
    case 'reverse':
      return down;
    case 'pingpong':
      return [...up, ...down.slice(1, -1)];
    case 'pingpongReverse':
      return [...down, ...up.slice(1, -1)];
  }
}

/** Where playback is: the frame order it loops through and how many passes are left. */
export interface Playback {
  order: number[];
  /** Index into `order` of the frame showing. */
  at: number;
  /** Passes left, counting the current one; Infinity loops forever. */
  passes: number;
}

/**
 * Starts playback on `frame`: through `tag`'s frames in its direction, or
 * every frame in order when there's no tag.
 */
export function startPlayback(tag: Tag | null, frame: number, frameCount: number): Playback {
  const order = tag ? tagSequence(tag) : Array.from({ length: frameCount }, (_, i) => i);
  const repeat = tag ? tagRepeat(tag) : 0;
  return { order, at: Math.max(0, order.indexOf(frame)), passes: repeat > 0 ? repeat : Infinity };
}

/** The next step of playback, or null when the tag has played its last pass. */
export function stepPlayback(p: Playback): { playback: Playback; frame: number } | null {
  let at = p.at + 1;
  let passes = p.passes;
  if (at >= p.order.length) {
    passes -= 1;
    if (passes <= 0) return null;
    at = 0;
  }
  return { playback: { ...p, at, passes }, frame: p.order[at] };
}

/** The tag that `frame` plays in: the shortest one containing it, or null. */
export function tagAt(tags: readonly Tag[], frame: number): Tag | null {
  let best: Tag | null = null;
  for (const t of tags) {
    if (frame < t.from || frame > t.to) continue;
    if (!best || t.to - t.from < best.to - best.from) best = t;
  }
  return best;
}

/**
 * Tags after a frame is inserted at `index`. Tags after it shift right; a tag
 * the new frame lands inside, or right after, grows to include it.
 */
export function tagsAfterInsert(tags: readonly Tag[], index: number): Tag[] {
  return tags.map((t) => {
    if (t.from >= index) return { ...t, from: t.from + 1, to: t.to + 1 };
    if (t.to + 1 >= index) return { ...t, to: t.to + 1 };
    return t;
  });
}

/** Tags after the frame at `index` is deleted. Tags left with no frames are removed. */
export function tagsAfterDelete(tags: readonly Tag[], index: number): Tag[] {
  return tags.flatMap((t) => {
    if (t.from > index) return [{ ...t, from: t.from - 1, to: t.to - 1 }];
    if (t.to < index) return [t];
    return t.from === t.to ? [] : [{ ...t, to: t.to - 1 }];
  });
}

/**
 * A tag with a tidy name, a frame range that fits `frameCount` frames, and a
 * known direction and repeat (left out when they're the defaults).
 */
export function cleanTag(tag: Tag, frameCount: number): Tag {
  const clamp = (n: number) => Math.min(frameCount - 1, Math.max(0, Math.round(n) || 0));
  const a = clamp(tag.from);
  const b = clamp(tag.to);
  const name = String(tag.name ?? '')
    .trim()
    .slice(0, MAX_TAG_NAME);
  const direction = (TAG_DIRECTIONS as readonly unknown[]).includes(tag.direction)
    ? tag.direction!
    : 'forward';
  const repeat = Math.min(MAX_TAG_REPEAT, Math.max(0, Math.round(Number(tag.repeat)) || 0));
  return {
    name: name || 'Tag',
    from: Math.min(a, b),
    to: Math.max(a, b),
    ...(direction !== 'forward' ? { direction } : {}),
    ...(repeat > 0 ? { repeat } : {}),
  };
}
