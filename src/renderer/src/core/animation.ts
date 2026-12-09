/**
 * Shared by the animated encoders (APNG, WebP): the frames to write, and the
 * rectangle that changed from one frame to the next, so later frames only
 * store what moved.
 */

/** One frame of an animation: full-size pixels and how long it shows. */
export interface AnimationFrame {
  pixels: Uint32Array;
  delayMs: number;
}

export interface PixelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The smallest rectangle where `a` and `b` differ, or null if they're the same. */
export function changedRect(
  a: Uint32Array,
  b: Uint32Array,
  width: number,
  height: number,
): PixelRect | null {
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      if (a[row + x] === b[row + x]) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      y1 = y;
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** The pixels of `rect` from a `width`-wide image. */
export function cropPixels(pixels: Uint32Array, width: number, rect: PixelRect): Uint32Array {
  const out = new Uint32Array(rect.w * rect.h);
  for (let y = 0; y < rect.h; y++) {
    const at = (rect.y + y) * width + rect.x;
    out.set(pixels.subarray(at, at + rect.w), y * rect.w);
  }
  return out;
}

/**
 * The region each frame stores: the whole canvas for the first frame, then
 * what changed from the frame before (a 1×1 corner when nothing did).
 * `align` rounds the corner down to a multiple (WebP frames start on even
 * pixels).
 */
export function frameRegions(
  frames: readonly AnimationFrame[],
  width: number,
  height: number,
  align = 1,
): PixelRect[] {
  return frames.map((f, i) => {
    if (i === 0) return { x: 0, y: 0, w: width, h: height };
    const r = changedRect(frames[i - 1].pixels, f.pixels, width, height) ?? {
      x: 0,
      y: 0,
      w: 1,
      h: 1,
    };
    const x = r.x - (r.x % align);
    const y = r.y - (r.y % align);
    return { x, y, w: r.x + r.w - x, h: r.y + r.h - y };
  });
}
