import { cropPixels, frameRegions, type AnimationFrame } from './animation';

/**
 * Lossless WebP (VP8L) and animated WebP. Pure, no compression library:
 * pixels go through the subtract-green transform, LZ77 (backward references
 * found with a hash chain, plus the pixel to the left and the one above), and
 * canonical prefix codes built for each image. Exact colors and full alpha.
 * See RFC 9649 (WebP Image Format).
 */

/** VP8L stores sizes in 14 bits. */
export const WEBP_MAX_SIZE = 16384;

// ---- bit writer -------------------------------------------------------------------

/** Writes bits least-significant first, as VP8L reads them. */
class BitWriter {
  private buf = new Uint8Array(4096);
  private length = 0;
  private acc = 0;
  private bits = 0;

  /** Writes the low `n` bits of `value` (n ≤ 24). */
  put(value: number, n: number): void {
    if (n === 0) return;
    this.acc += (value & ((1 << n) - 1)) * 2 ** this.bits;
    this.bits += n;
    while (this.bits >= 8) {
      this.byte(this.acc % 256);
      this.acc = Math.floor(this.acc / 256);
      this.bits -= 8;
    }
  }

  private byte(b: number): void {
    if (this.length === this.buf.length) {
      const next = new Uint8Array(this.buf.length * 2);
      next.set(this.buf);
      this.buf = next;
    }
    this.buf[this.length++] = b;
  }

  finish(): Uint8Array {
    if (this.bits > 0) this.byte(this.acc);
    this.acc = 0;
    this.bits = 0;
    return this.buf.slice(0, this.length);
  }
}

// ---- prefix (Huffman) codes ----------------------------------------------------------

/** Code lengths for `counts`, none longer than `limit`. Unused symbols get 0. */
function codeLengths(counts: readonly number[], limit: number): Uint8Array {
  let weights = counts.slice();
  for (;;) {
    const lengths = rawLengths(weights);
    if (lengths.every((l) => l <= limit)) return lengths;
    // Too deep: flatten the weights and try again (converges to a balanced tree).
    weights = weights.map((w) => (w ? (w >> 1) + 1 : 0));
  }
}

/** Plain Huffman code lengths (at least two symbols must be used). */
function rawLengths(counts: readonly number[]): Uint8Array {
  type Node = { weight: number; symbol: number; left?: Node; right?: Node };
  let nodes: Node[] = [];
  counts.forEach((c, symbol) => c > 0 && nodes.push({ weight: c, symbol }));
  while (nodes.length > 1) {
    nodes.sort((a, b) => a.weight - b.weight || a.symbol - b.symbol);
    const [a, b] = nodes;
    nodes = [
      { weight: a.weight + b.weight, symbol: Math.min(a.symbol, b.symbol), left: a, right: b },
      ...nodes.slice(2),
    ];
  }
  const lengths = new Uint8Array(counts.length);
  const walk = (n: Node, depth: number) => {
    if (!n.left) lengths[n.symbol] = Math.max(1, depth);
    else {
      walk(n.left, depth + 1);
      walk(n.right!, depth + 1);
    }
  };
  if (nodes[0]) walk(nodes[0], 0);
  return lengths;
}

/** Canonical codes for `lengths`, bit-reversed so they can be written LSB first. */
function canonicalCodes(lengths: Uint8Array): Uint32Array {
  const max = Math.max(0, ...lengths);
  const count = new Uint32Array(max + 1);
  for (const l of lengths) if (l) count[l]++;
  const next = new Uint32Array(max + 2);
  let code = 0;
  for (let len = 1; len <= max; len++) {
    code = (code + count[len - 1]) << 1;
    next[len] = code;
  }
  const codes = new Uint32Array(lengths.length);
  lengths.forEach((len, symbol) => {
    if (!len) return;
    let c = next[len]++;
    let reversed = 0;
    for (let i = 0; i < len; i++) {
      reversed = (reversed << 1) | (c & 1);
      c >>= 1;
    }
    codes[symbol] = reversed;
  });
  return codes;
}

interface PrefixCode {
  lengths: Uint8Array;
  codes: Uint32Array;
}

/** Order the code-length code's lengths are stored in. */
const CODE_LENGTH_ORDER = [17, 18, 0, 1, 2, 3, 4, 5, 16, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];

/**
 * Builds a prefix code for `counts` and writes its description. One or two
 * used symbols below 256 use VP8L's "simple" code (one symbol takes no bits
 * at all); anything else writes its code lengths, run-length coded with a
 * code-length code.
 */
function writePrefixCode(bw: BitWriter, counts: number[]): PrefixCode {
  const used = counts.flatMap((c, s) => (c > 0 ? [s] : []));
  if (used.length <= 2 && used.every((s) => s < 256)) {
    const symbols = used.length ? used : [0];
    bw.put(1, 1); // simple
    bw.put(symbols.length - 1, 1);
    if (symbols[0] < 2) {
      bw.put(0, 1);
      bw.put(symbols[0], 1);
    } else {
      bw.put(1, 1);
      bw.put(symbols[0], 8);
    }
    if (symbols.length === 2) bw.put(symbols[1], 8);
    const lengths = new Uint8Array(counts.length);
    if (symbols.length === 2) symbols.forEach((s) => (lengths[s] = 1));
    return { lengths, codes: canonicalCodes(lengths) };
  }
  // A normal code needs two symbols to have real codes; add a harmless one.
  const weights = counts.slice();
  if (used.length === 1) weights[used[0] === 0 ? 1 : 0] = 1;
  const lengths = codeLengths(weights, 15);
  bw.put(0, 1); // normal

  // Run-length tokens for the lengths: 0–15 literally, 16 repeats the last
  // length 3–6 times, 17 repeats zero 3–10 times, 18 repeats zero 11–138 times.
  const tokens: [symbol: number, extraBits: number, extra: number][] = [];
  for (let i = 0; i < lengths.length;) {
    const value = lengths[i];
    let run = 1;
    while (i + run < lengths.length && lengths[i + run] === value) run++;
    i += run;
    if (value === 0) {
      while (run >= 11) {
        const n = Math.min(run, 138);
        tokens.push([18, 7, n - 11]);
        run -= n;
      }
      if (run >= 3) {
        tokens.push([17, 3, run - 3]);
        run = 0;
      }
      while (run-- > 0) tokens.push([0, 0, 0]);
    } else {
      tokens.push([value, 0, 0]);
      run--;
      while (run >= 3) {
        const n = Math.min(run, 6);
        tokens.push([16, 2, n - 3]);
        run -= n;
      }
      while (run-- > 0) tokens.push([value, 0, 0]);
    }
  }
  const clCounts = new Array<number>(19).fill(0);
  for (const [s] of tokens) clCounts[s]++;
  const clUsed = clCounts.filter((c) => c > 0).length;
  if (clUsed === 1) clCounts[clCounts[0] ? 1 : 0] = 1;
  const clLengths = codeLengths(clCounts, 7);
  const clCodes = canonicalCodes(clLengths);
  let stored = 19;
  while (stored > 4 && clLengths[CODE_LENGTH_ORDER[stored - 1]] === 0) stored--;
  bw.put(stored - 4, 4);
  for (let i = 0; i < stored; i++) bw.put(clLengths[CODE_LENGTH_ORDER[i]], 3);
  bw.put(0, 1); // every symbol's length follows (no max_symbol)
  for (const [s, extraBits, extra] of tokens) {
    bw.put(clCodes[s], clLengths[s]);
    bw.put(extra, extraBits);
  }
  return { lengths, codes: canonicalCodes(lengths) };
}

// ---- LZ77 -------------------------------------------------------------------------------

const MIN_MATCH = 3;
const MAX_MATCH = 4096;
/** The largest distance a plane code can carry (40 distance prefixes, minus the 120 near codes). */
const MAX_DISTANCE = (1 << 20) - 120;
const HASH_BITS = 15;
const CHAIN = 16;

/** VP8L's prefix coding of a value ≥ 1: [prefix symbol, extra bit count, extra bits]. */
function prefixOf(value: number): [number, number, number] {
  const d = value - 1;
  if (d < 4) return [d, 0, 0];
  const h = 31 - Math.clz32(d);
  const second = (d >> (h - 1)) & 1;
  const extraBits = h - 1;
  return [2 * h + second, extraBits, d & ((1 << extraBits) - 1)];
}

type Token = { literal: number } | { length: number; distance: number };

/** Greedy LZ77 over ARGB pixels. */
function lz77(argb: Uint32Array, width: number): Token[] {
  const n = argb.length;
  const head = new Int32Array(1 << HASH_BITS).fill(-1);
  const prev = new Int32Array(n).fill(-1);
  const hash = (i: number) =>
    i + 1 < n
      ? Math.imul(argb[i] ^ Math.imul(argb[i + 1], 0x9e3779b1), 0x85ebca6b) >>> (32 - HASH_BITS)
      : -1;
  const insert = (i: number) => {
    const h = hash(i);
    if (h < 0) return;
    prev[i] = head[h];
    head[h] = i;
  };
  const matchLength = (from: number, at: number) => {
    const max = Math.min(MAX_MATCH, n - at);
    let len = 0;
    while (len < max && argb[from + len] === argb[at + len]) len++;
    return len;
  };
  const tokens: Token[] = [];
  for (let i = 0; i < n;) {
    let best = 0;
    let bestDistance = 0;
    const consider = (j: number) => {
      const distance = i - j;
      if (j < 0 || distance <= 0 || distance > MAX_DISTANCE) return;
      const len = matchLength(j, i);
      if (len > best) {
        best = len;
        bestDistance = distance;
      }
    };
    consider(i - 1);
    if (i >= width) consider(i - width);
    const h = hash(i);
    if (h >= 0) {
      for (let j = head[h], k = 0; j >= 0 && k < CHAIN && best < MAX_MATCH; j = prev[j], k++) {
        consider(j);
      }
    }
    if (best >= MIN_MATCH) {
      tokens.push({ length: best, distance: bestDistance });
      for (let k = 0; k < best; k++) insert(i + k);
      i += best;
    } else {
      tokens.push({ literal: i });
      insert(i);
      i++;
    }
  }
  return tokens;
}

/** The distance code for a pixel distance: the two nearest neighbors have short codes. */
const planeCode = (distance: number, width: number) =>
  distance === width ? 1 : distance === 1 ? 2 : distance + 120;

// ---- VP8L --------------------------------------------------------------------------------

/** One image as a VP8L bitstream (without the chunk header). */
export function encodeVp8l(pixels: Uint32Array, width: number, height: number): Uint8Array {
  if (width < 1 || height < 1 || pixels.length !== width * height) {
    throw new RangeError('WebP size does not match the pixels.');
  }
  if (width > WEBP_MAX_SIZE || height > WEBP_MAX_SIZE) {
    throw new RangeError(`WebP images are at most ${WEBP_MAX_SIZE} pixels wide and tall.`);
  }
  // Raster's colors (R in the low byte) to VP8L's ARGB, with green subtracted
  // from red and blue (the subtract-green transform).
  const argb = new Uint32Array(pixels.length);
  let hasAlpha = false;
  for (let i = 0; i < pixels.length; i++) {
    const c = pixels[i];
    const r = c & 255;
    const g = (c >>> 8) & 255;
    const b = (c >>> 16) & 255;
    const a = c >>> 24;
    if (a !== 255) hasAlpha = true;
    argb[i] = ((a << 24) | (((r - g) & 255) << 16) | (g << 8) | ((b - g) & 255)) >>> 0;
  }
  const tokens = lz77(argb, width);

  const green = new Array<number>(256 + 24).fill(0);
  const red = new Array<number>(256).fill(0);
  const blue = new Array<number>(256).fill(0);
  const alpha = new Array<number>(256).fill(0);
  const dist = new Array<number>(40).fill(0);
  for (const t of tokens) {
    if ('literal' in t) {
      const c = argb[t.literal];
      green[(c >>> 8) & 255]++;
      red[(c >>> 16) & 255]++;
      blue[c & 255]++;
      alpha[c >>> 24]++;
    } else {
      green[256 + prefixOf(t.length)[0]]++;
      dist[prefixOf(planeCode(t.distance, width))[0]]++;
    }
  }

  const bw = new BitWriter();
  bw.put(0x2f, 8); // signature
  bw.put(width - 1, 14);
  bw.put(height - 1, 14);
  bw.put(hasAlpha ? 1 : 0, 1);
  bw.put(0, 3); // version
  bw.put(1, 1); // a transform follows:
  bw.put(2, 2); // subtract green
  bw.put(0, 1); // no more transforms
  bw.put(0, 1); // no color cache
  bw.put(0, 1); // one set of prefix codes for the whole image
  const codes = [green, red, blue, alpha, dist].map((counts) => writePrefixCode(bw, counts));
  const [G, R, B, A, D] = codes;
  const write = (code: PrefixCode, symbol: number) =>
    bw.put(code.codes[symbol], code.lengths[symbol]);
  for (const t of tokens) {
    if ('literal' in t) {
      const c = argb[t.literal];
      write(G, (c >>> 8) & 255);
      write(R, (c >>> 16) & 255);
      write(B, c & 255);
      write(A, c >>> 24);
    } else {
      const [lp, lBits, lExtra] = prefixOf(t.length);
      write(G, 256 + lp);
      bw.put(lExtra, lBits);
      const [dp, dBits, dExtra] = prefixOf(planeCode(t.distance, width));
      write(D, dp);
      bw.put(dExtra, dBits);
    }
  }
  return bw.finish();
}

// ---- RIFF container --------------------------------------------------------------------

function riffChunk(fourcc: string, data: Uint8Array): Uint8Array {
  const padded = data.length + (data.length & 1);
  const out = new Uint8Array(8 + padded);
  for (let i = 0; i < 4; i++) out[i] = fourcc.charCodeAt(i);
  new DataView(out.buffer).setUint32(4, data.length, true);
  out.set(data, 8);
  return out;
}

const join = (parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

const u24 = (out: Uint8Array, at: number, v: number) => {
  out[at] = v & 255;
  out[at + 1] = (v >> 8) & 255;
  out[at + 2] = (v >> 16) & 255;
};

function riff(chunks: Uint8Array[]): Uint8Array {
  const body = join(chunks);
  const out = new Uint8Array(12 + body.length);
  out.set([82, 73, 70, 70], 0); // RIFF
  new DataView(out.buffer).setUint32(4, 4 + body.length, true);
  out.set([87, 69, 66, 80], 8); // WEBP
  out.set(body, 12);
  return out;
}

/**
 * Encodes frames as a lossless WebP: a still image for one frame, an
 * animation otherwise. Later frames store only the rectangle that changed
 * (starting on even pixels, as WebP requires), replacing those pixels
 * without blending.
 */
export function encodeWebp(
  frames: readonly AnimationFrame[],
  width: number,
  height: number,
  /** How many times it plays; 0 loops forever. */
  plays = 0,
): Uint8Array {
  if (frames.length === 0) throw new RangeError('An animation needs at least one frame.');
  if (frames.some((f) => f.pixels.length !== width * height)) {
    throw new RangeError('WebP size does not match the pixels.');
  }
  if (frames.length === 1)
    return riff([riffChunk('VP8L', encodeVp8l(frames[0].pixels, width, height))]);

  const hasAlpha = frames.some((f) => f.pixels.some((c) => c >>> 24 !== 255));
  const vp8x = new Uint8Array(10);
  vp8x[0] = 0x02 | (hasAlpha ? 0x10 : 0); // animation, alpha
  u24(vp8x, 4, width - 1);
  u24(vp8x, 7, height - 1);
  const anim = new Uint8Array(6); // background: transparent black
  new DataView(anim.buffer).setUint16(4, Math.min(65535, Math.max(0, Math.floor(plays))), true);
  const chunks = [riffChunk('VP8X', vp8x), riffChunk('ANIM', anim)];
  const regions = frameRegions(frames, width, height, 2);
  frames.forEach((f, i) => {
    const r = regions[i];
    const pixels = i === 0 ? f.pixels : cropPixels(f.pixels, width, r);
    const image = riffChunk('VP8L', encodeVp8l(pixels, r.w, r.h));
    const head = new Uint8Array(16);
    u24(head, 0, r.x / 2);
    u24(head, 3, r.y / 2);
    u24(head, 6, r.w - 1);
    u24(head, 9, r.h - 1);
    u24(head, 12, Math.min(0xffffff, Math.max(0, Math.round(f.delayMs))));
    head[15] = 0x02; // don't blend; don't dispose
    chunks.push(riffChunk('ANMF', join([head, image])));
  });
  return riff(chunks);
}
