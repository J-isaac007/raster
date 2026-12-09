// The user's font library: .ttf/.otf files copied into the user-data "fonts"
// folder by File › Load Font…, for the text tool. The page sends font bytes
// and names, so both are checked: plain file names only, real font data only.
import { app } from 'electron';
import { mkdir, readdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import type { UserFont } from '@shared/api';
import { handle } from './ipc';

export const MAX_FONTS = 64;
export const MAX_FONT_BYTES = 8 * 1024 * 1024;

const folder = () => join(app.getPath('userData'), 'fonts');
const FONT_FILE = /\.(ttf|otf)$/i;

/** TrueType (0x00010000 or "true") or OpenType/CFF ("OTTO") data. */
export function fontKind(data: Uint8Array): 'ttf' | 'otf' | null {
  if (data.length < 12) return null;
  const tag = String.fromCharCode(data[0], data[1], data[2], data[3]);
  if (tag === 'OTTO') return 'otf';
  if (tag === 'true' || (data[0] === 0 && data[1] === 1 && data[2] === 0 && data[3] === 0)) {
    return 'ttf';
  }
  return null;
}

/** A display name made safe as a file name: no folders, nothing Windows refuses. */
export function cleanFontName(name: string): string {
  const base = basename(String(name ?? '')).replace(/\.(ttf|otf)$/i, '');
  const clean = [...base]
    .filter((ch) => ch.charCodeAt(0) >= 32 && !'<>:"/\\|?*'.includes(ch))
    .join('')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, 80);
  return clean || 'Font';
}

async function listFonts(): Promise<UserFont[]> {
  let names: string[];
  try {
    names = await readdir(folder());
  } catch {
    return [];
  }
  const fonts: UserFont[] = [];
  for (const id of names
    .filter((n) => FONT_FILE.test(n))
    .sort()
    .slice(0, MAX_FONTS)) {
    try {
      const data = new Uint8Array(await readFile(join(folder(), id)));
      if (data.length <= MAX_FONT_BYTES && fontKind(data)) {
        fonts.push({ id, name: id.slice(0, -extname(id).length), data });
      }
    } catch {
      // Skip unreadable files.
    }
  }
  return fonts;
}

async function addFont(name: unknown, data: unknown): Promise<UserFont[]> {
  if (!(data instanceof Uint8Array) || data.length > MAX_FONT_BYTES) {
    throw new Error('Font files can be up to 8 MB.');
  }
  const kind = fontKind(data);
  if (!kind) throw new Error('Not a TrueType or OpenType font.');
  const existing = await listFonts();
  if (existing.length >= MAX_FONTS) throw new Error(`The font library holds ${MAX_FONTS} fonts.`);
  const base = cleanFontName(String(name ?? ''));
  const taken = new Set(existing.map((f) => f.id.toLowerCase()));
  let id = `${base}.${kind}`;
  for (let n = 2; taken.has(id.toLowerCase()); n++) id = `${base} ${n}.${kind}`;
  await mkdir(folder(), { recursive: true });
  await writeFile(join(folder(), id), data);
  return listFonts();
}

async function removeFont(id: unknown): Promise<UserFont[]> {
  const fonts = await listFonts();
  // Only names from the library itself: never a path from the page.
  const font = fonts.find((f) => f.id === id);
  if (font) await unlink(join(folder(), font.id));
  return listFonts();
}

export function registerFontHandlers(): void {
  handle('fonts:list', () => listFonts());
  handle('fonts:add', (_event, name, data) => addFont(name, data));
  handle('fonts:remove', (_event, id) => removeFont(id));
}
