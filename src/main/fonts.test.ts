import { describe, expect, it } from 'vitest';
import { cleanFontName, fontKind } from './fonts';

const bytes = (...head: number[]) => Uint8Array.from([...head, ...new Array(20).fill(0)]);
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

describe('font library checks', () => {
  it('accepts TrueType and OpenType data only', () => {
    expect(fontKind(bytes(0, 1, 0, 0))).toBe('ttf');
    expect(fontKind(bytes(...ascii('true')))).toBe('ttf');
    expect(fontKind(bytes(...ascii('OTTO')))).toBe('otf');
    expect(fontKind(bytes(...ascii('wOF2')))).toBeNull();
    expect(fontKind(bytes(...ascii('PK')))).toBeNull();
    expect(fontKind(new Uint8Array(3))).toBeNull();
  });

  it('keeps names to plain file names', () => {
    expect(cleanFontName('C:\\fonts\\My Pixel.ttf')).toBe('My Pixel');
    expect(cleanFontName('../../evil.otf')).toBe('evil');
    expect(cleanFontName('a<b>:c?.ttf')).toBe('abc');
    expect(cleanFontName('...')).toBe('Font');
  });
});
