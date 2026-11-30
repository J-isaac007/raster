/**
 * Slices: named rectangles on the sprite for game engines (hit boxes, UI
 * panels). A slice can carry a 9-slice center (the part that stretches) and a
 * pivot point. `center` and `pivot` are relative to the slice's top-left, as
 * in Aseprite, so moving a slice carries them along. Pure geometry and
 * validation; the editor keeps the list and the undo history.
 */

export interface SliceRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Slice {
  id: string;
  name: string;
  /** `#rrggbb`. */
  color: string;
  /** In sprite pixels. */
  bounds: SliceRect;
  /** The 9-slice center, relative to `bounds`; null when not a 9-slice. */
  center: SliceRect | null;
  /** Relative to `bounds`; null when the slice has no pivot. */
  pivot: { x: number; y: number } | null;
}

/** Colors new slices take in turn. */
export const SLICE_COLORS = ['#ffb020', '#6fa8ff', '#5fd38d', '#ff6b8a', '#b58cff', '#4fd1d9'];

export const MAX_SLICES = 500;

/** Which part of a slice a drag grabs. */
export type SlicePart =
  | 'move'
  | 'n'
  | 's'
  | 'e'
  | 'w'
  | 'ne'
  | 'nw'
  | 'se'
  | 'sw'
  | 'center-n'
  | 'center-s'
  | 'center-e'
  | 'center-w'
  | 'pivot';

export interface SliceHit {
  id: string;
  part: SlicePart;
}

const clampInt = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(v)));

/** A 9-slice center that fits inside a slice of size w×h (at least 1px of each). */
export function fitCenter(c: SliceRect, w: number, h: number): SliceRect {
  const x = clampInt(c.x, 0, w - 1);
  const y = clampInt(c.y, 0, h - 1);
  return { x, y, w: clampInt(c.w, 1, w - x), h: clampInt(c.h, 1, h - y) };
}

/** The default 9-slice center: the middle third each way. */
export function defaultCenter(w: number, h: number): SliceRect {
  return fitCenter(
    { x: Math.floor(w / 3), y: Math.floor(h / 3), w: Math.ceil(w / 3), h: Math.ceil(h / 3) },
    w,
    h,
  );
}

/** The default pivot: bottom center (feet, for characters). */
export const defaultPivot = (w: number, h: number) => ({ x: Math.floor(w / 2), y: h });

/**
 * Finds what's under the pointer at sprite coordinates (x, y), fractions
 * kept. The picked slice's handles, center edges and pivot come first, within
 * `tolerance` sprite pixels; then any slice's body, topmost (last) first.
 */
export function hitSlice(
  slices: readonly Slice[],
  activeId: string | null,
  x: number,
  y: number,
  tolerance: number,
): SliceHit | null {
  const near = (a: number, b: number) => Math.abs(a - b) <= tolerance;
  const active = slices.find((s) => s.id === activeId);
  if (active) {
    const { x: bx, y: by, w, h } = active.bounds;
    if (active.pivot && near(x, bx + active.pivot.x) && near(y, by + active.pivot.y)) {
      return { id: active.id, part: 'pivot' };
    }
    const inX = x >= bx - tolerance && x <= bx + w + tolerance;
    const inY = y >= by - tolerance && y <= by + h + tolerance;
    const left = near(x, bx);
    const right = near(x, bx + w);
    const top = near(y, by);
    const bottom = near(y, by + h);
    const midX = near(x, bx + w / 2);
    const midY = near(y, by + h / 2);
    if (top && left) return { id: active.id, part: 'nw' };
    if (top && right) return { id: active.id, part: 'ne' };
    if (bottom && left) return { id: active.id, part: 'sw' };
    if (bottom && right) return { id: active.id, part: 'se' };
    if (top && midX) return { id: active.id, part: 'n' };
    if (bottom && midX) return { id: active.id, part: 's' };
    if (left && midY) return { id: active.id, part: 'w' };
    if (right && midY) return { id: active.id, part: 'e' };
    if (active.center && inX && inY) {
      const c = active.center;
      const cx0 = bx + c.x;
      const cy0 = by + c.y;
      const withinY = y >= cy0 && y <= cy0 + c.h;
      const withinX = x >= cx0 && x <= cx0 + c.w;
      if (near(y, cy0) && withinX) return { id: active.id, part: 'center-n' };
      if (near(y, cy0 + c.h) && withinX) return { id: active.id, part: 'center-s' };
      if (near(x, cx0) && withinY) return { id: active.id, part: 'center-w' };
      if (near(x, cx0 + c.w) && withinY) return { id: active.id, part: 'center-e' };
    }
  }
  for (let i = slices.length - 1; i >= 0; i--) {
    const { x: bx, y: by, w, h } = slices[i].bounds;
    if (x >= bx && x < bx + w && y >= by && y < by + h) return { id: slices[i].id, part: 'move' };
  }
  return null;
}

/**
 * The slice after dragging `part` by (dx, dy) whole sprite pixels from
 * `start`. Bounds keep at least 1×1; the center stays inside the bounds and
 * keeps its place when the slice moves.
 */
export function dragSlice(start: Slice, part: SlicePart, dx: number, dy: number): Slice {
  const b = start.bounds;
  if (part === 'move') return { ...start, bounds: { ...b, x: b.x + dx, y: b.y + dy } };
  if (part === 'pivot' && start.pivot) {
    return { ...start, pivot: { x: start.pivot.x + dx, y: start.pivot.y + dy } };
  }
  if (part.startsWith('center-') && start.center) {
    const c = { ...start.center };
    if (part === 'center-n') {
      const y = clampInt(c.y + dy, 0, c.y + c.h - 1);
      c.h += c.y - y;
      c.y = y;
    } else if (part === 'center-s') c.h = clampInt(c.h + dy, 1, b.h - c.y);
    else if (part === 'center-w') {
      const x = clampInt(c.x + dx, 0, c.x + c.w - 1);
      c.w += c.x - x;
      c.x = x;
    } else c.w = clampInt(c.w + dx, 1, b.w - c.x);
    return { ...start, center: fitCenter(c, b.w, b.h) };
  }
  let { x: x0, y: y0 } = b;
  let x1 = b.x + b.w;
  let y1 = b.y + b.h;
  if (part.includes('w')) x0 = Math.min(x1 - 1, x0 + dx);
  if (part.includes('e')) x1 = Math.max(x0 + 1, x1 + dx);
  if (part.includes('n')) y0 = Math.min(y1 - 1, y0 + dy);
  if (part.includes('s')) y1 = Math.max(y0 + 1, y1 + dy);
  const bounds = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  // The center and pivot stay put on the canvas while an edge moves.
  const shiftX = b.x - x0;
  const shiftY = b.y - y0;
  return {
    ...start,
    bounds,
    center: start.center
      ? fitCenter(
          { ...start.center, x: start.center.x + shiftX, y: start.center.y + shiftY },
          bounds.w,
          bounds.h,
        )
      : null,
    pivot: start.pivot ? { x: start.pivot.x + shiftX, y: start.pivot.y + shiftY } : null,
  };
}

/** A rectangle from two corners (inclusive pixels), at least 1×1. */
export function sliceRectFrom(x0: number, y0: number, x1: number, y1: number): SliceRect {
  return {
    x: Math.min(x0, x1),
    y: Math.min(y0, y1),
    w: Math.abs(x1 - x0) + 1,
    h: Math.abs(y1 - y0) + 1,
  };
}

const HEX = /^#[0-9a-f]{6}$/i;
const isRect = (r: unknown): r is SliceRect => {
  const o = r as Record<string, unknown> | null;
  return (
    !!o &&
    ['x', 'y', 'w', 'h'].every((k) => Number.isInteger(o[k])) &&
    (o.w as number) >= 1 &&
    (o.h as number) >= 1
  );
};

/** A slice read from a file, or null if it's unusable. `id` is assigned by the caller. */
export function sanitizeSlice(input: unknown, id: string): Slice | null {
  const o = input && typeof input === 'object' ? (input as Record<string, unknown>) : null;
  if (!o || !isRect(o.bounds)) return null;
  const bounds = { x: o.bounds.x, y: o.bounds.y, w: o.bounds.w, h: o.bounds.h };
  const p = o.pivot as Record<string, unknown> | null | undefined;
  return {
    id,
    name: typeof o.name === 'string' && o.name.trim() ? o.name.trim().slice(0, 60) : 'Slice',
    color:
      typeof o.color === 'string' && HEX.test(o.color) ? o.color.toLowerCase() : SLICE_COLORS[0],
    bounds,
    center: isRect(o.center) ? fitCenter(o.center, bounds.w, bounds.h) : null,
    pivot:
      p && Number.isInteger(p.x) && Number.isInteger(p.y)
        ? { x: p.x as number, y: p.y as number }
        : null,
  };
}

/** Aseprite-style `meta.slices` entries, scaled for an export at `scale`. */
export function sliceMeta(slices: readonly Slice[], scale = 1) {
  const s = (r: SliceRect) => ({ x: r.x * scale, y: r.y * scale, w: r.w * scale, h: r.h * scale });
  return slices.map((slice) => ({
    name: slice.name,
    color: `${slice.color}ff`,
    keys: [
      {
        frame: 0,
        bounds: s(slice.bounds),
        ...(slice.center ? { center: s(slice.center) } : {}),
        ...(slice.pivot ? { pivot: { x: slice.pivot.x * scale, y: slice.pivot.y * scale } } : {}),
      },
    ],
  }));
}
