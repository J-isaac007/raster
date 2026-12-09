import { describe, expect, it } from 'vitest';
import { CLASSIC, layoutText, MINI, type Glyph, type PixelFont } from './fonts';

const ascii = Array.from({ length: 126 - 33 + 1 }, (_, i) => String.fromCharCode(33 + i));
const same = (a: Glyph, b: Glyph) =>
  a.width === b.width && a.rows === b.rows && a.bits.every((v, i) => v === b.bits[i]);
const isUnknown = (font: PixelFont, ch: string) => same(font.glyph(ch), font.glyph('\u{1F600}'));

/** The layout as text rows: # for ink. */
function picture(text: string, font = CLASSIC, options = {}) {
  const l = layoutText(text, font, options);
  return Array.from({ length: l.maskHeight }, (_, y) =>
    Array.from({ length: l.maskWidth }, (_, x) => (l.mask[y * l.maskWidth + x] ? '#' : '.')).join(
      '',
    ),
  );
}

describe('built-in pixel fonts', () => {
  it('draw every printable ASCII character', () => {
    for (const ch of ascii) {
      expect(isUnknown(CLASSIC, ch), `Classic ${ch}`).toBe(false);
      expect(CLASSIC.glyph(ch).bits.some(Boolean), `Classic ${ch} has ink`).toBe(true);
    }
    for (const ch of ascii.filter((c) => !/[a-z]/.test(c))) {
      expect(isUnknown(MINI, ch), `Mini ${ch}`).toBe(false);
    }
  });

  it('print lowercase as capitals in Mini, and give unknown characters a box', () => {
    expect(same(MINI.glyph('q'), MINI.glyph('Q'))).toBe(true);
    expect(isUnknown(CLASSIC, '€')).toBe(true);
    expect(CLASSIC.glyph('€').width).toBeGreaterThan(1);
  });

  it('compose accents above, and the cedilla below', () => {
    const e = CLASSIC.glyph('e');
    const eAcute = CLASSIC.glyph('é');
    expect(eAcute.top).toBe(0);
    expect(eAcute.bits.slice(0, eAcute.width * 2).some(Boolean)).toBe(true); // accent in rows 0–1
    expect(same(eAcute, e)).toBe(false);
    expect(CLASSIC.glyph('É').top).toBe(-2); // above the capital
    expect(CLASSIC.glyph('ç').rows).toBe(9); // reaches into the descender rows
    // Accents on i sit on a dotless i.
    expect(
      CLASSIC.glyph('í')
        .bits.slice(0, CLASSIC.glyph('í').width * 2)
        .filter(Boolean).length,
    ).toBe(2);
    // Mini has no room for accents: the plain capital.
    expect(same(MINI.glyph('é'), MINI.glyph('E'))).toBe(true);
  });
});

describe('text layout', () => {
  it('spaces letters by the gap plus spacing and puts carets between them', () => {
    const l = layoutText('Hi', CLASSIC);
    // H is 5 wide, i is 1: 5 + 1 + 1.
    expect([l.width, l.height]).toEqual([7, 9]);
    expect(l.lines[0].carets).toEqual([0, 6, 7]);
    expect(layoutText('Hi', CLASSIC, { spacing: 2 }).width).toBe(9);
    expect(layoutText('H i', CLASSIC).lines[0].carets).toEqual([0, 6, 10, 11]);
  });

  it('stacks lines with line spacing and aligns them', () => {
    const l = layoutText('ab\nc', CLASSIC, { lineSpacing: 2, align: 'right' });
    expect(l.height).toBe(9 + 2 + 9);
    expect(l.lines.map((line) => line.y)).toEqual([0, 11]);
    // "ab" is 9 wide, "c" 4: right-aligned, c starts at 5.
    expect(l.lines[1].carets[0]).toBe(5);
    expect(layoutText('ab\nc', CLASSIC, { align: 'center' }).lines[1].carets[0]).toBe(2);
  });

  it('draws exactly the glyph pixels', () => {
    expect(picture('l.', CLASSIC)).toEqual([
      '#...',
      '#...',
      '#...',
      '#...',
      '#...',
      '#...',
      '.#.#',
      '....',
      '....',
    ]);
  });

  it('reaches above the box for accented capitals', () => {
    const l = layoutText('Ü', CLASSIC);
    expect(l.maskTop).toBe(-1);
    expect(l.maskHeight).toBe(10);
  });

  it('scales every pixel', () => {
    const one = layoutText('A', MINI);
    const two = layoutText('A', MINI, { scale: 2 });
    expect([two.width, two.height]).toEqual([one.width * 2, one.height * 2]);
    expect(two.mask.filter(Boolean).length).toBe(one.mask.filter(Boolean).length * 4);
    expect(two.lines[0].carets).toEqual(one.lines[0].carets.map((c) => c * 2));
  });

  it('keeps an empty box usable', () => {
    const l = layoutText('', CLASSIC);
    expect([l.width, l.height]).toEqual([1, 9]);
    expect(l.mask.some(Boolean)).toBe(false);
    expect(l.lines[0].carets).toEqual([0]);
  });
});
