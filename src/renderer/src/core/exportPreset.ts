/**
 * Export settings a sprite remembers (File › Export Again, the command line).
 * Saved in the `.raster` file; everything read back is sanitized.
 */

export const EXPORT_FORMATS = ['png', 'gif', 'apng', 'webp', 'sheet', 'frames', 'tilemap'] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

/** Which frames: the shown one, all, one tag, or a separate export per tag. */
export const EXPORT_SCOPES = ['current', 'all', 'tag', 'eachTag'] as const;
export type ExportScope = (typeof EXPORT_SCOPES)[number];

export const SHEET_LAYOUTS = ['grid', 'packed'] as const;
export type SheetLayoutKind = (typeof SHEET_LAYOUTS)[number];

/** The data file written next to a sprite sheet. */
export const EXPORT_DATA = ['none', 'array', 'hash', 'godot'] as const;
export type ExportData = (typeof EXPORT_DATA)[number];

export const EXPORT_DATA_LABELS: Record<ExportData, string> = {
  none: 'None',
  array: 'JSON array (Phaser, TexturePacker)',
  hash: 'JSON hash (Phaser, PixiJS)',
  godot: 'Godot SpriteFrames (.tres)',
};

export const EXPORT_SCALES = [1, 2, 4, 8, 16] as const;

export interface ExportPreset {
  format: ExportFormat;
  scope: ExportScope;
  /** The tag's name when `scope` is `tag`. */
  tag: string | null;
  /** 1–16. */
  scale: number;
  /** Sprite sheet columns; 0 picks a roughly square grid. */
  columns: number;
  /** Transparent pixels between sheet frames. */
  padding: number;
  layout: SheetLayoutKind;
  data: ExportData;
  /** Base file name without extension; null uses the sprite's name. */
  fileName: string | null;
}

export const DEFAULT_EXPORT_PRESET: Readonly<ExportPreset> = {
  format: 'png',
  scope: 'all',
  tag: null,
  scale: 1,
  columns: 0,
  padding: 0,
  layout: 'grid',
  data: 'array',
  fileName: null,
};

const oneOf =
  <T extends string>(list: readonly T[]) =>
  (v: unknown): v is T =>
    typeof v === 'string' && (list as readonly string[]).includes(v);

const intIn = (v: unknown, lo: number, hi: number, fallback: number) =>
  Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi ? (v as number) : fallback;

/** A file name without characters Windows refuses, or null. */
export function cleanFileName(name: unknown): string | null {
  if (typeof name !== 'string') return null;
  const clean = [...name]
    .map((ch) => (ch.charCodeAt(0) < 32 || '<>:"/\\|?*'.includes(ch) ? '-' : ch))
    .join('')
    .trim()
    .replace(/[. ]+$/, '')
    .slice(0, 120);
  return clean || null;
}

/** Turns anything (a parsed file, CLI flags) into a valid preset, filling gaps from `base`. */
export function sanitizeExportPreset(
  input: unknown,
  base: Readonly<ExportPreset> = DEFAULT_EXPORT_PRESET,
): ExportPreset {
  const o = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  return {
    format: oneOf(EXPORT_FORMATS)(o.format) ? o.format : base.format,
    scope: oneOf(EXPORT_SCOPES)(o.scope) ? o.scope : base.scope,
    tag:
      typeof o.tag === 'string' && o.tag.trim()
        ? o.tag.trim().slice(0, 64)
        : o.tag === null
          ? null
          : base.tag,
    scale: intIn(o.scale, 1, 16, base.scale),
    columns: intIn(o.columns, 0, 1000, base.columns),
    padding: intIn(o.padding, 0, 64, base.padding),
    layout: oneOf(SHEET_LAYOUTS)(o.layout) ? o.layout : base.layout,
    data: oneOf(EXPORT_DATA)(o.data) ? o.data : base.data,
    fileName: o.fileName === null ? null : (cleanFileName(o.fileName) ?? base.fileName),
  };
}
