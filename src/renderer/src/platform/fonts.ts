import type { Glyph, PixelFont } from '@core/fonts';
import type { UserFont } from '@shared/api';
import { desktop } from './desktop';

export type { UserFont } from '@shared/api';

/**
 * Fonts loaded for the text tool (File › Load Font…), as the main process
 * keeps them, and turning them into pixel fonts: each character is drawn on
 * a canvas at the chosen pixel size and every pixel at least half covered is
 * inked, so pixel fonts come out crisp. Outside Electron the library lives in
 * memory only.
 */

let fonts: UserFont[] = [];
const listeners = new Set<() => void>();
const set = (list: UserFont[]) => {
  fonts = list;
  listeners.forEach((fn) => fn());
};

export const getUserFonts = (): UserFont[] => fonts;

export function subscribeUserFonts(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Re-reads the library; call before the font list is first shown. */
export async function refreshUserFonts(): Promise<void> {
  if (!desktop) return;
  try {
    set(await desktop.getFonts());
  } catch {
    // Keep the last list.
  }
}

/** Adds a .ttf/.otf file to the library; resolves to the new font. Throws if it isn't one. */
export async function addUserFont(file: File): Promise<UserFont> {
  const data = new Uint8Array(await file.arrayBuffer());
  const before = new Set(fonts.map((f) => f.id));
  if (desktop) {
    set(await desktop.addFont(file.name, data));
  } else {
    set([
      ...fonts,
      { id: `${file.name}#${fonts.length}`, name: file.name.replace(/\.[^.]+$/, ''), data },
    ]);
  }
  const added = fonts.find((f) => !before.has(f.id));
  if (!added) throw new Error(`Couldn't load ${file.name}`);
  return added;
}

export async function removeUserFont(id: string): Promise<void> {
  if (desktop) set(await desktop.removeFont(id));
  else set(fonts.filter((f) => f.id !== id));
}

// ---- rasterizing ------------------------------------------------------------------------

/** CSS font families already registered, by library id. */
const families = new Map<string, Promise<string>>();

function family(font: UserFont): Promise<string> {
  let fam = families.get(font.id);
  if (!fam) {
    const name = `raster-font-${families.size + 1}`;
    fam = (async () => {
      const face = new FontFace(name, font.data.slice().buffer as ArrayBuffer);
      await face.load();
      document.fonts.add(face);
      return name;
    })();
    families.set(font.id, fam);
    // A bad file shouldn't stay cached as a failure.
    fam.catch(() => families.delete(font.id));
  }
  return fam;
}

/** Pixels at least this opaque are inked. */
const INK = 128;

/** A pixel font from a loaded font file, drawn at `size` pixels. */
export async function rasterizeFont(font: UserFont, size: number): Promise<PixelFont> {
  const px = Math.max(4, Math.min(256, Math.round(size)));
  const fam = await family(font);
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const setFont = () => {
    ctx.font = `${px}px "${fam}"`;
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#000';
  };
  setFont();
  const m = ctx.measureText('ÉHg|y');
  const ascent = Math.ceil(m.fontBoundingBoxAscent || m.actualBoundingBoxAscent || px);
  const descent = Math.ceil(m.fontBoundingBoxDescent || m.actualBoundingBoxDescent || 0);
  const lineHeight = Math.max(1, ascent + descent);
  const pad = Math.ceil(px / 2);
  const cache = new Map<string, Glyph>();
  const glyph = (ch: string): Glyph => {
    let g = cache.get(ch);
    if (g) return g;
    const width = Math.max(1, Math.round(ctx.measureText(ch).width));
    canvas.width = width + pad * 2;
    canvas.height = lineHeight;
    setFont(); // resizing resets the context
    ctx.fillText(ch, pad, ascent);
    const data = ctx.getImageData(pad, 0, width, lineHeight).data;
    const bits = new Uint8Array(width * lineHeight);
    for (let i = 0; i < bits.length; i++) bits[i] = data[i * 4 + 3] >= INK ? 1 : 0;
    cache.set(ch, (g = { width, rows: lineHeight, top: 0, bits }));
    return g;
  };
  return {
    id: `user:${font.id}`,
    name: font.name,
    lineHeight,
    gap: 0,
    spaceWidth: Math.max(1, Math.round(ctx.measureText(' ').width)),
    glyph,
  };
}
