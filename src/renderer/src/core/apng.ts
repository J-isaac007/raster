import { cropPixels, frameRegions, type AnimationFrame } from './animation';
import { concatBytes, PNG_SIGNATURE, pngChunk, pngHeader, pngRows, type Deflate } from './png';

/**
 * Animated PNG (APNG): exact colors and full alpha, unlike GIF. The first
 * frame is the default image (IDAT); each later frame stores only the
 * rectangle that changed (fcTL + fdAT), replacing those pixels (blend SOURCE)
 * and leaving the canvas as it is (dispose NONE). Browsers and most image
 * viewers play it; anything else shows the first frame.
 */
export async function encodeApng(
  frames: readonly AnimationFrame[],
  width: number,
  height: number,
  deflate: Deflate,
  /** How many times it plays; 0 loops forever. */
  plays = 0,
): Promise<Uint8Array> {
  if (frames.length === 0) throw new RangeError('An animation needs at least one frame.');
  if (width < 1 || height < 1 || frames.some((f) => f.pixels.length !== width * height)) {
    throw new RangeError('APNG size does not match the pixels.');
  }
  const actl = new Uint8Array(8);
  new DataView(actl.buffer).setUint32(0, frames.length);
  new DataView(actl.buffer).setUint32(4, Math.max(0, Math.floor(plays)));
  const parts = [PNG_SIGNATURE, pngChunk('IHDR', pngHeader(width, height)), pngChunk('acTL', actl)];

  let sequence = 0;
  const regions = frameRegions(frames, width, height);
  for (let i = 0; i < frames.length; i++) {
    const r = regions[i];
    const fctl = new Uint8Array(26);
    const v = new DataView(fctl.buffer);
    v.setUint32(0, sequence++);
    v.setUint32(4, r.w);
    v.setUint32(8, r.h);
    v.setUint32(12, r.x);
    v.setUint32(16, r.y);
    // Delay as a fraction of a second: milliseconds over 1000 (frames are at most 60 s).
    v.setUint16(20, Math.min(65535, Math.max(0, Math.round(frames[i].delayMs))));
    v.setUint16(22, 1000);
    fctl[24] = 0; // dispose: none
    fctl[25] = 0; // blend: source
    parts.push(pngChunk('fcTL', fctl));
    const pixels = i === 0 ? frames[0].pixels : cropPixels(frames[i].pixels, width, r);
    const data = await deflate(pngRows(pixels, r.w, r.h));
    if (i === 0) {
      parts.push(pngChunk('IDAT', data));
    } else {
      const fdat = new Uint8Array(4 + data.length);
      new DataView(fdat.buffer).setUint32(0, sequence++);
      fdat.set(data, 4);
      parts.push(pngChunk('fdAT', fdat));
    }
  }
  parts.push(pngChunk('IEND', new Uint8Array()));
  return concatBytes(parts);
}
