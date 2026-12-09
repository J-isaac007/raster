/**
 * A small PNG encoder (8-bit RGBA, no interlacing). Pure: compression is
 * passed in as `deflate`, a zlib-format compressor. The page uses
 * `CompressionStream('deflate')`; the command-line export uses Node's zlib.
 * The chunk and row helpers are shared with the APNG encoder (apng.ts).
 */

/** Compresses bytes in the zlib format (RFC 1950), as PNG's IDAT needs. */
export type Deflate = (data: Uint8Array) => Uint8Array | Promise<Uint8Array>;

export const PNG_SIGNATURE = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array, crc = 0xffffffff): number {
  let c = crc;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return c >>> 0;
}

/** One PNG chunk: length, type, data and CRC. */
export function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)) ^ 0xffffffff);
  return out;
}

/** The IHDR data for an 8-bit RGBA image. */
export function pngHeader(width: number, height: number): Uint8Array {
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, width);
  v.setUint32(4, height);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return ihdr;
}

/**
 * Raster's packed colors (R in the low byte, straight alpha) as filtered PNG
 * rows, ready to compress. Each row uses the "Sub" filter, which suits pixel
 * art's runs of equal colors and compresses well.
 */
export function pngRows(pixels: Uint32Array, width: number, height: number): Uint8Array {
  const rgba = new Uint8Array(pixels.buffer, pixels.byteOffset, width * height * 4);
  const stride = width * 4;
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const at = y * (stride + 1);
    raw[at] = 1; // Sub
    const row = y * stride;
    for (let i = 0; i < stride; i++) {
      const left = i >= 4 ? rgba[row + i - 4] : 0;
      raw[at + 1 + i] = (rgba[row + i] - left) & 255;
    }
  }
  return raw;
}

export function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** Encodes straight-alpha pixels (Raster's packed colors) as a PNG file. */
export async function encodePng(
  pixels: Uint32Array,
  width: number,
  height: number,
  deflate: Deflate,
): Promise<Uint8Array> {
  if (width < 1 || height < 1 || pixels.length !== width * height) {
    throw new RangeError('PNG size does not match the pixels.');
  }
  return concatBytes([
    PNG_SIGNATURE,
    pngChunk('IHDR', pngHeader(width, height)),
    pngChunk('IDAT', await deflate(pngRows(pixels, width, height))),
    pngChunk('IEND', new Uint8Array()),
  ]);
}
