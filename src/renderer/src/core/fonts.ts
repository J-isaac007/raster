/**
 * Pixel fonts and text layout for the text tool. Two fonts are drawn for
 * Raster here ("Mini 3×5", capitals only, and "Classic 5×7"); fonts loaded
 * from .ttf/.otf files are rasterized in the page (platform/fontRaster.ts) and
 * implement the same `PixelFont` interface, so `layoutText` handles both.
 */

/** One glyph as a bitmap: `rows` × `width` pixels, row-major, 1 where inked. */
export interface Glyph {
  width: number;
  rows: number;
  /** Row of the bitmap's top, relative to the top of the line (accents above capitals go negative). */
  top: number;
  bits: Uint8Array;
}

export interface PixelFont {
  id: string;
  name: string;
  /** Rows from the top of one line to the top of the next before line spacing (descenders included). */
  lineHeight: number;
  /** Pixels between letters before the user's letter spacing. */
  gap: number;
  /** How wide a space is. */
  spaceWidth: number;
  /** The glyph for one character (a box for characters the font lacks). */
  glyph(ch: string): Glyph;
}

export type TextAlign = 'left' | 'center' | 'right';

export interface TextOptions {
  /** Extra pixels between letters (can be negative). Default 0. */
  spacing?: number;
  /** Extra pixels between lines. Default 1. */
  lineSpacing?: number;
  align?: TextAlign;
  /** Whole-number pixel scale (built-in fonts are drawn at 1×–4×). Default 1. */
  scale?: number;
}

export interface TextLayout {
  /** The text box, in pixels, from its top-left corner. */
  width: number;
  height: number;
  /**
   * The inked pixels, `maskWidth` × `maskHeight`, with its top-left corner at
   * (`maskLeft`, `maskTop`) from the box's (accents and descenders can reach outside the box).
   */
  mask: Uint8Array;
  maskWidth: number;
  maskHeight: number;
  maskLeft: number;
  maskTop: number;
  /** Per line: its top, and the x of the caret before each character and after the last. */
  lines: { y: number; height: number; carets: number[] }[];
}

// ---- building glyphs from drawings ------------------------------------------------------

function draw(rows: readonly string[], top = 0): Glyph {
  const width = Math.max(1, ...rows.map((r) => r.length));
  const bits = new Uint8Array(width * rows.length);
  rows.forEach((row, y) => [...row].forEach((c, x) => (bits[y * width + x] = c === '#' ? 1 : 0)));
  return { width, rows: rows.length, top, bits };
}

/** Puts `mark` centered above (`top` < 0 or rows 0–1) or below the base glyph. */
function compose(base: Glyph, mark: Glyph, markTop: number): Glyph {
  const width = Math.max(base.width, mark.width);
  const top = Math.min(base.top, markTop);
  const bottom = Math.max(base.top + base.rows, markTop + mark.rows);
  const out = new Uint8Array(width * (bottom - top));
  const blit = (g: Glyph, gTop: number) => {
    const dx = Math.floor((width - g.width) / 2);
    for (let y = 0; y < g.rows; y++) {
      for (let x = 0; x < g.width; x++) {
        if (g.bits[y * g.width + x]) out[(gTop - top + y) * width + dx + x] = 1;
      }
    }
  };
  blit(base, base.top);
  blit(mark, markTop);
  return { width, rows: bottom - top, top, bits: out };
}

/** A font from drawings, with fallbacks for case and accents. */
function builtInFont(spec: {
  id: string;
  name: string;
  lineHeight: number;
  spaceWidth: number;
  /** Lowercase letters print as capitals (for fonts without lowercase). */
  capitalsOnly: boolean;
  glyphs: Record<string, readonly string[]>;
  unknown: readonly string[];
  /** Accents: combining mark → [drawing, rows above lowercase x-height top, rows above capitals]. */
  marks?: Record<string, { rows: readonly string[]; lower: number; upper: number }>;
  /** Letters to use under an accent (a dotless i). */
  bases?: Record<string, readonly string[]>;
}): PixelFont {
  const cache = new Map<string, Glyph>();
  const drawn = new Map(Object.entries(spec.glyphs).map(([ch, rows]) => [ch, draw(rows)]));
  const unknown = draw(spec.unknown);
  const plain = (ch: string): Glyph | undefined => {
    const c = spec.capitalsOnly ? ch.toUpperCase() : ch;
    return drawn.get(c);
  };
  const make = (ch: string): Glyph => {
    const direct = plain(ch);
    if (direct) return direct;
    // Accented letters: the base letter with its marks (when the font has them).
    const [base, ...marks] = [...ch.normalize('NFD')];
    const baseGlyph =
      (spec.bases && marks.length && spec.bases[base] && draw(spec.bases[base])) || plain(base);
    if (!baseGlyph) return unknown;
    let g = baseGlyph;
    for (const m of marks) {
      const mark = spec.marks?.[m];
      if (!mark || spec.capitalsOnly) continue;
      const upper = base !== base.toLowerCase();
      const markGlyph = draw(mark.rows);
      g = compose(g, markGlyph, upper ? mark.upper : mark.lower);
    }
    return g;
  };
  return {
    id: spec.id,
    name: spec.name,
    lineHeight: spec.lineHeight,
    gap: 1,
    spaceWidth: spec.spaceWidth,
    glyph(ch) {
      let g = cache.get(ch);
      if (!g) cache.set(ch, (g = make(ch)));
      return g;
    },
  };
}

// ---- Mini 3×5 (capitals only) ------------------------------------------------------------

export const MINI = builtInFont({
  id: 'mini',
  name: 'Mini 3×5',
  lineHeight: 5,
  spaceWidth: 2,
  capitalsOnly: true,
  // A checkered block, unlike any letter (a plain box would look like 0).
  unknown: ['#.#', '.#.', '#.#', '.#.', '#.#'],
  glyphs: {
    A: ['.#.', '#.#', '###', '#.#', '#.#'],
    B: ['##.', '#.#', '##.', '#.#', '##.'],
    C: ['.##', '#..', '#..', '#..', '.##'],
    D: ['##.', '#.#', '#.#', '#.#', '##.'],
    E: ['###', '#..', '##.', '#..', '###'],
    F: ['###', '#..', '##.', '#..', '#..'],
    G: ['.##', '#..', '#.#', '#.#', '.##'],
    H: ['#.#', '#.#', '###', '#.#', '#.#'],
    I: ['###', '.#.', '.#.', '.#.', '###'],
    J: ['..#', '..#', '..#', '#.#', '.#.'],
    K: ['#.#', '#.#', '##.', '#.#', '#.#'],
    L: ['#..', '#..', '#..', '#..', '###'],
    M: ['#.#', '###', '###', '#.#', '#.#'],
    N: ['##.', '#.#', '#.#', '#.#', '#.#'],
    O: ['.#.', '#.#', '#.#', '#.#', '.#.'],
    P: ['##.', '#.#', '##.', '#..', '#..'],
    Q: ['.#.', '#.#', '#.#', '##.', '.##'],
    R: ['##.', '#.#', '##.', '#.#', '#.#'],
    S: ['.##', '#..', '.#.', '..#', '##.'],
    T: ['###', '.#.', '.#.', '.#.', '.#.'],
    U: ['#.#', '#.#', '#.#', '#.#', '###'],
    V: ['#.#', '#.#', '#.#', '#.#', '.#.'],
    W: ['#.#', '#.#', '###', '###', '#.#'],
    X: ['#.#', '#.#', '.#.', '#.#', '#.#'],
    Y: ['#.#', '#.#', '.#.', '.#.', '.#.'],
    Z: ['###', '..#', '.#.', '#..', '###'],
    '0': ['###', '#.#', '#.#', '#.#', '###'],
    '1': ['.#.', '##.', '.#.', '.#.', '###'],
    '2': ['##.', '..#', '.#.', '#..', '###'],
    '3': ['##.', '..#', '.#.', '..#', '##.'],
    '4': ['#.#', '#.#', '###', '..#', '..#'],
    '5': ['###', '#..', '##.', '..#', '##.'],
    '6': ['.##', '#..', '###', '#.#', '###'],
    '7': ['###', '..#', '.#.', '.#.', '.#.'],
    '8': ['###', '#.#', '###', '#.#', '###'],
    '9': ['###', '#.#', '###', '..#', '##.'],
    '!': ['#', '#', '#', '.', '#'],
    '"': ['#.#', '#.#'],
    '#': ['#.#', '###', '#.#', '###', '#.#'],
    $: ['.##', '##.', '.#.', '.##', '##.'],
    '%': ['#.#', '..#', '.#.', '#..', '#.#'],
    '&': ['.#.', '#.#', '.#.', '#.#', '.##'],
    "'": ['#', '#'],
    '(': ['.#', '#.', '#.', '#.', '.#'],
    ')': ['#.', '.#', '.#', '.#', '#.'],
    '*': ['...', '#.#', '.#.', '#.#'],
    '+': ['...', '.#.', '###', '.#.'],
    ',': ['..', '..', '..', '.#', '#.'],
    '-': ['...', '...', '###'],
    '.': ['.', '.', '.', '.', '#'],
    '/': ['..#', '..#', '.#.', '#..', '#..'],
    ':': ['.', '#', '.', '#', '.'],
    ';': ['..', '.#', '..', '.#', '#.'],
    '<': ['..#', '.#.', '#..', '.#.', '..#'],
    '=': ['...', '###', '...', '###'],
    '>': ['#..', '.#.', '..#', '.#.', '#..'],
    '?': ['##.', '..#', '.#.', '...', '.#.'],
    '@': ['###', '#.#', '###', '#..', '.##'],
    '[': ['##', '#.', '#.', '#.', '##'],
    '\\': ['#..', '#..', '.#.', '..#', '..#'],
    ']': ['##', '.#', '.#', '.#', '##'],
    '^': ['.#.', '#.#'],
    _: ['...', '...', '...', '...', '###'],
    '`': ['#.', '.#'],
    '{': ['.##', '.#.', '#..', '.#.', '.##'],
    '|': ['#', '#', '#', '#', '#'],
    '}': ['##.', '.#.', '..#', '.#.', '##.'],
    '~': ['....', '.#.#', '#.#.'],
  },
});

// ---- Classic 5×7 (with lowercase, descenders and accents) ---------------------------------

export const CLASSIC = builtInFont({
  id: 'classic',
  name: 'Classic 5×7',
  lineHeight: 9,
  spaceWidth: 3,
  capitalsOnly: false,
  unknown: ['###', '#.#', '#.#', '#.#', '#.#', '#.#', '###'],
  glyphs: {
    '!': ['#', '#', '#', '#', '#', '.', '#'],
    '"': ['#.#', '#.#'],
    '#': ['.#.#.', '.#.#.', '#####', '.#.#.', '#####', '.#.#.', '.#.#.'],
    $: ['..#..', '.####', '#.#..', '.###.', '..#.#', '####.', '..#..'],
    '%': ['##...', '##..#', '...#.', '..#..', '.#...', '#..##', '...##'],
    '&': ['.##..', '#..#.', '#.#..', '.#...', '#.#.#', '#..#.', '.##.#'],
    "'": ['#', '#'],
    '(': ['..#', '.#.', '#..', '#..', '#..', '.#.', '..#'],
    ')': ['#..', '.#.', '..#', '..#', '..#', '.#.', '#..'],
    '*': ['.....', '..#..', '#.#.#', '.###.', '#.#.#', '..#..'],
    '+': ['.....', '..#..', '..#..', '#####', '..#..', '..#..'],
    ',': ['..', '..', '..', '..', '..', '.#', '.#', '#.'],
    '-': ['....', '....', '....', '####'],
    '.': ['.', '.', '.', '.', '.', '.', '#'],
    '/': ['....#', '...#.', '...#.', '..#..', '.#...', '.#...', '#....'],
    '0': ['.###.', '#...#', '#..##', '#.#.#', '##..#', '#...#', '.###.'],
    '1': ['.#.', '##.', '.#.', '.#.', '.#.', '.#.', '###'],
    '2': ['.###.', '#...#', '....#', '...#.', '..#..', '.#...', '#####'],
    '3': ['####.', '....#', '....#', '.###.', '....#', '....#', '####.'],
    '4': ['...#.', '..##.', '.#.#.', '#..#.', '#####', '...#.', '...#.'],
    '5': ['#####', '#....', '####.', '....#', '....#', '#...#', '.###.'],
    '6': ['..##.', '.#...', '#....', '####.', '#...#', '#...#', '.###.'],
    '7': ['#####', '....#', '...#.', '..#..', '.#...', '.#...', '.#...'],
    '8': ['.###.', '#...#', '#...#', '.###.', '#...#', '#...#', '.###.'],
    '9': ['.###.', '#...#', '#...#', '.####', '....#', '...#.', '.##..'],
    ':': ['.', '.', '#', '.', '.', '#', '.'],
    ';': ['..', '..', '.#', '..', '..', '.#', '.#', '#.'],
    '<': ['...#', '..#.', '.#..', '#...', '.#..', '..#.', '...#'],
    '=': ['....', '....', '####', '....', '####'],
    '>': ['#...', '.#..', '..#.', '...#', '..#.', '.#..', '#...'],
    '?': ['.###.', '#...#', '....#', '...#.', '..#..', '.....', '..#..'],
    '@': ['.###.', '#...#', '#.###', '#.#.#', '#.###', '#....', '.####'],
    A: ['.###.', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
    B: ['####.', '#...#', '#...#', '####.', '#...#', '#...#', '####.'],
    C: ['.###.', '#...#', '#....', '#....', '#....', '#...#', '.###.'],
    D: ['###..', '#..#.', '#...#', '#...#', '#...#', '#..#.', '###..'],
    E: ['#####', '#....', '#....', '####.', '#....', '#....', '#####'],
    F: ['#####', '#....', '#....', '####.', '#....', '#....', '#....'],
    G: ['.###.', '#...#', '#....', '#.###', '#...#', '#...#', '.####'],
    H: ['#...#', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
    I: ['###', '.#.', '.#.', '.#.', '.#.', '.#.', '###'],
    J: ['..###', '...#.', '...#.', '...#.', '...#.', '#..#.', '.##..'],
    K: ['#...#', '#..#.', '#.#..', '##...', '#.#..', '#..#.', '#...#'],
    L: ['#....', '#....', '#....', '#....', '#....', '#....', '#####'],
    M: ['#...#', '##.##', '#.#.#', '#.#.#', '#...#', '#...#', '#...#'],
    N: ['#...#', '#...#', '##..#', '#.#.#', '#..##', '#...#', '#...#'],
    O: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
    P: ['####.', '#...#', '#...#', '####.', '#....', '#....', '#....'],
    Q: ['.###.', '#...#', '#...#', '#...#', '#.#.#', '#..#.', '.##.#'],
    R: ['####.', '#...#', '#...#', '####.', '#.#..', '#..#.', '#...#'],
    S: ['.####', '#....', '#....', '.###.', '....#', '....#', '####.'],
    T: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '..#..'],
    U: ['#...#', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
    V: ['#...#', '#...#', '#...#', '#...#', '#...#', '.#.#.', '..#..'],
    W: ['#...#', '#...#', '#...#', '#.#.#', '#.#.#', '#.#.#', '.#.#.'],
    X: ['#...#', '#...#', '.#.#.', '..#..', '.#.#.', '#...#', '#...#'],
    Y: ['#...#', '#...#', '.#.#.', '..#..', '..#..', '..#..', '..#..'],
    Z: ['#####', '....#', '...#.', '..#..', '.#...', '#....', '#####'],
    '[': ['##', '#.', '#.', '#.', '#.', '#.', '##'],
    '\\': ['#....', '.#...', '.#...', '..#..', '...#.', '...#.', '....#'],
    ']': ['##', '.#', '.#', '.#', '.#', '.#', '##'],
    '^': ['..#..', '.#.#.', '#...#'],
    _: ['.....', '.....', '.....', '.....', '.....', '.....', '.....', '#####'],
    '`': ['#.', '.#'],
    a: ['....', '....', '.##.', '...#', '.###', '#..#', '.###'],
    b: ['#...', '#...', '###.', '#..#', '#..#', '#..#', '###.'],
    c: ['....', '....', '.###', '#...', '#...', '#...', '.###'],
    d: ['...#', '...#', '.###', '#..#', '#..#', '#..#', '.###'],
    e: ['....', '....', '.##.', '#..#', '####', '#...', '.###'],
    f: ['..##', '.#..', '####', '.#..', '.#..', '.#..', '.#..'],
    g: ['....', '....', '.###', '#..#', '#..#', '#..#', '.###', '...#', '###.'],
    h: ['#...', '#...', '###.', '#..#', '#..#', '#..#', '#..#'],
    i: ['#', '.', '#', '#', '#', '#', '#'],
    j: ['..#', '...', '..#', '..#', '..#', '..#', '..#', '#.#', '.#.'],
    k: ['#...', '#...', '#..#', '#.#.', '##..', '#.#.', '#..#'],
    l: ['#.', '#.', '#.', '#.', '#.', '#.', '.#'],
    m: ['.....', '.....', '##.#.', '#.#.#', '#.#.#', '#.#.#', '#.#.#'],
    n: ['....', '....', '###.', '#..#', '#..#', '#..#', '#..#'],
    o: ['....', '....', '.##.', '#..#', '#..#', '#..#', '.##.'],
    p: ['....', '....', '###.', '#..#', '#..#', '#..#', '###.', '#...', '#...'],
    q: ['....', '....', '.###', '#..#', '#..#', '#..#', '.###', '...#', '...#'],
    r: ['....', '....', '#.##', '##..', '#...', '#...', '#...'],
    s: ['....', '....', '.###', '#...', '.##.', '...#', '###.'],
    t: ['.#..', '.#..', '####', '.#..', '.#..', '.#..', '..##'],
    u: ['....', '....', '#..#', '#..#', '#..#', '#..#', '.###'],
    v: ['.....', '.....', '#...#', '#...#', '#...#', '.#.#.', '..#..'],
    w: ['.....', '.....', '#...#', '#...#', '#.#.#', '#.#.#', '.#.#.'],
    x: ['....', '....', '#..#', '#..#', '.##.', '#..#', '#..#'],
    y: ['....', '....', '#..#', '#..#', '#..#', '#..#', '.###', '...#', '###.'],
    z: ['....', '....', '####', '...#', '.##.', '#...', '####'],
    '{': ['..#', '.#.', '.#.', '#..', '.#.', '.#.', '..#'],
    '|': ['#', '#', '#', '#', '#', '#', '#'],
    '}': ['#..', '.#.', '.#.', '..#', '.#.', '.#.', '#..'],
    '~': ['.....', '.....', '.#...', '#.#.#', '...#.'],
    // Latin-1 letters that aren't a base letter with an accent.
    ß: ['.##.', '#..#', '#.#.', '#..#', '#..#', '#..#', '#.#.'],
    Æ: ['.####', '#.#..', '#.#..', '####.', '#.#..', '#.#..', '#.###'],
    æ: ['......', '......', '##.##.', '..#..#', '.#####', '#.#...', '.#.###'],
    Ø: ['.###.', '#..##', '#.#.#', '#.#.#', '#.#.#', '##..#', '.###.'],
    ø: ['....', '....', '.###', '#.##', '##.#', '#..#', '###.'],
    '¡': ['.', '.', '#', '.', '#', '#', '#', '#', '#'],
    '¿': ['..#..', '.....', '..#..', '.#...', '#....', '#...#', '.###.'],
  },
  // Accents: rows 0–1 sit above lowercase letters (whose tops are at row 2);
  // over capitals they go above the line (negative rows).
  marks: {
    '̀': { rows: ['#.', '.#'], lower: 0, upper: -2 }, // grave
    '́': { rows: ['.#', '#.'], lower: 0, upper: -2 }, // acute
    '̂': { rows: ['.#.', '#.#'], lower: 0, upper: -2 }, // circumflex
    '̃': { rows: ['.#.#', '#.#.'], lower: 0, upper: -2 }, // tilde
    '̈': { rows: ['#.#'], lower: 1, upper: -1 }, // diaeresis
    '̊': { rows: ['.#.', '#.#', '.#.'], lower: -1, upper: -3 }, // ring
    '̧': { rows: ['.#', '#.'], lower: 7, upper: 7 }, // cedilla, below
  },
  // A dotless i under accents.
  bases: { i: ['.', '.', '#', '#', '#', '#', '#'] },
});

export const BUILT_IN_FONTS: readonly PixelFont[] = [MINI, CLASSIC];

// ---- layout ----------------------------------------------------------------------------------

/**
 * Lays out text (lines split on \n) in `font`: letters `gap + spacing` apart,
 * lines `lineHeight + lineSpacing` apart, each line aligned within the
 * widest one. Everything is multiplied by `scale`.
 */
export function layoutText(text: string, font: PixelFont, options: TextOptions = {}): TextLayout {
  const spacing = options.spacing ?? 0;
  const lineSpacing = options.lineSpacing ?? 1;
  const align = options.align ?? 'left';
  const scale = Math.max(1, Math.min(16, Math.round(options.scale ?? 1)));
  const advance = font.gap + spacing;

  const lines = text.split('\n').map((line) => {
    const chars = [...line];
    const glyphs = chars.map((ch) => (ch === ' ' ? null : font.glyph(ch)));
    const carets = [0];
    let x = 0;
    glyphs.forEach((g, i) => {
      x += g ? g.width : font.spaceWidth;
      if (i < glyphs.length - 1) x += advance;
      carets.push(x);
    });
    return { glyphs, carets, width: Math.max(0, x) };
  });
  const width = Math.max(1, ...lines.map((l) => l.width));
  const pitch = font.lineHeight + lineSpacing;
  const height = Math.max(1, lines.length * font.lineHeight + (lines.length - 1) * lineSpacing);

  // Where each glyph lands, to size the mask (accents and descenders can reach outside the box).
  const placed: { g: Glyph; x: number; y: number }[] = [];
  const outLines: TextLayout['lines'] = [];
  lines.forEach((line, i) => {
    const offset =
      align === 'center'
        ? Math.floor((width - line.width) / 2)
        : align === 'right'
          ? width - line.width
          : 0;
    const y = i * pitch;
    // carets[k] is where character k starts (and the last one where the line ends).
    line.glyphs.forEach(
      (g, k) => g && placed.push({ g, x: offset + line.carets[k], y: y + g.top }),
    );
    outLines.push({
      y: y * scale,
      height: font.lineHeight * scale,
      carets: line.carets.map((c) => (offset + c) * scale),
    });
  });
  let top = 0;
  let bottom = height;
  let left = 0;
  let right = width;
  for (const p of placed) {
    top = Math.min(top, p.y);
    bottom = Math.max(bottom, p.y + p.g.rows);
    left = Math.min(left, p.x);
    right = Math.max(right, p.x + p.g.width);
  }
  const mw = right - left;
  const mh = bottom - top;
  const small = new Uint8Array(mw * mh);
  for (const { g, x, y } of placed) {
    for (let gy = 0; gy < g.rows; gy++) {
      for (let gx = 0; gx < g.width; gx++) {
        if (g.bits[gy * g.width + gx]) small[(y - top + gy) * mw + (x - left + gx)] = 1;
      }
    }
  }
  const mask = new Uint8Array(mw * scale * mh * scale);
  for (let y = 0; y < mh * scale; y++) {
    for (let x = 0; x < mw * scale; x++) {
      mask[y * mw * scale + x] = small[Math.floor(y / scale) * mw + Math.floor(x / scale)];
    }
  }
  return {
    width: width * scale,
    height: height * scale,
    mask,
    maskWidth: mw * scale,
    maskHeight: mh * scale,
    maskLeft: left * scale,
    maskTop: top * scale,
    lines: outLines,
  };
}
