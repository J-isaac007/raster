// Command-line arguments for `Raster.exe --export`. Pure, so it's unit tested.
import {
  EXPORT_DATA,
  EXPORT_FORMATS,
  EXPORT_SCALES,
  SHEET_LAYOUTS,
  type ExportPreset,
} from '@core/exportPreset';

export const CLI_USAGE = `Usage: Raster.exe --export <file.raster | file.aseprite> [options]

Exports a sprite without opening a window. With no options, uses the export
settings saved in the file (File > Export > Remember), else a PNG of frame 1.

Options:
  --format <png|gif|apng|webp|sheet|frames|tilemap>
                                    What to write
  --tilemap                         Tileset PNGs and a .tilemap.json (--format tilemap)
  --tag <name>                      Only the frames of this tag
  --each-tag                        One export per tag (name-tag.png, ...)
  --all                             Every frame (the default for gif/sheet/frames)
  --frame <n>                       The frame a PNG export uses (from 1)
  --scale <1|2|4|8|16>              Pixel scale
  --layout <grid|packed>            Sprite sheet layout (--packed for short)
  --columns <n>                     Grid columns (0: automatic)
  --padding <n>                     Pixels between sheet frames
  --data <none|array|hash|godot>    Data file next to a sheet
  --name <name>                     Base file name (default: the file's name)
  --out <folder>                    Where to write (default: next to the file)
  --quiet                           Print nothing on success
  --help                            Show this help

Exit codes: 0 done, 1 bad arguments, 2 could not read or write.`;

export interface CliExport {
  kind: 'export';
  file: string;
  /** Preset fields given on the command line; the rest come from the file. */
  overrides: Partial<ExportPreset>;
  /** 0-based frame for PNG exports. */
  frame: number;
  out: string | null;
  quiet: boolean;
}

export type CliCommand = CliExport | { kind: 'help' } | { kind: 'error'; message: string };

/** True if the arguments ask for the command line rather than the app. */
export const isCliInvocation = (args: readonly string[]) =>
  args.includes('--export') || (args.includes('--help') && args.length <= 2);

const VALUE_FLAGS = new Set([
  '--export',
  '--format',
  '--tag',
  '--frame',
  '--scale',
  '--layout',
  '--columns',
  '--padding',
  '--data',
  '--name',
  '--out',
]);

/** Parses `--flag value` and `--flag=value` pairs. Unknown flags are errors. */
export function parseCliArgs(args: readonly string[]): CliCommand {
  const values = new Map<string, string>();
  const flags = new Set<string>();
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (!arg.startsWith('--')) {
      // Electron and Chromium may add their own arguments; ignore anything that isn't ours.
      continue;
    }
    const eq = arg.indexOf('=');
    const name = eq > 0 ? arg.slice(0, eq) : arg;
    if (VALUE_FLAGS.has(name)) {
      const value = eq > 0 ? arg.slice(eq + 1) : args[++i];
      if (value === undefined || value.startsWith('--')) {
        return { kind: 'error', message: `${name} needs a value.` };
      }
      values.set(name, value);
    } else if (
      ['--each-tag', '--all', '--packed', '--tilemap', '--quiet', '--help'].includes(name)
    ) {
      flags.add(name);
    } else if (!name.startsWith('--inspect') && !name.startsWith('--remote-debugging')) {
      return { kind: 'error', message: `Unknown option ${name}. Run with --help for the list.` };
    }
  }
  if (flags.has('--help') && !values.has('--export')) return { kind: 'help' };
  const file = values.get('--export');
  if (!file) return { kind: 'error', message: '--export needs a .raster or Aseprite file.' };

  const o: Partial<ExportPreset> = {};
  const pick = <T extends string>(flag: string, list: readonly T[]): T | undefined | Error => {
    const v = values.get(flag);
    if (v === undefined) return undefined;
    return (list as readonly string[]).includes(v)
      ? (v as T)
      : new Error(`${flag} must be one of: ${list.join(', ')}.`);
  };
  const format = pick('--format', EXPORT_FORMATS);
  const layout = pick('--layout', SHEET_LAYOUTS);
  const data = pick('--data', EXPORT_DATA);
  for (const v of [format, layout, data])
    if (v instanceof Error) return { kind: 'error', message: v.message };
  if (format) o.format = format as ExportPreset['format'];
  if (flags.has('--tilemap')) o.format = 'tilemap';
  if (layout) o.layout = layout as ExportPreset['layout'];
  if (flags.has('--packed')) o.layout = 'packed';
  if (data) o.data = data as ExportPreset['data'];

  const int = (flag: string, lo: number, hi: number): number | undefined | Error => {
    const v = values.get(flag);
    if (v === undefined) return undefined;
    const n = Number(v);
    return Number.isInteger(n) && n >= lo && n <= hi
      ? n
      : new Error(`${flag} must be a whole number from ${lo} to ${hi}.`);
  };
  const scale = int('--scale', 1, 16);
  const columns = int('--columns', 0, 1000);
  const padding = int('--padding', 0, 64);
  const frame = int('--frame', 1, 100000);
  for (const v of [scale, columns, padding, frame])
    if (v instanceof Error) return { kind: 'error', message: v.message };
  if (scale !== undefined && !(EXPORT_SCALES as readonly number[]).includes(scale as number)) {
    return { kind: 'error', message: `--scale must be one of: ${EXPORT_SCALES.join(', ')}.` };
  }
  if (scale !== undefined) o.scale = scale as number;
  if (columns !== undefined) o.columns = columns as number;
  if (padding !== undefined) o.padding = padding as number;

  const tag = values.get('--tag');
  const scopes = [tag !== undefined, flags.has('--each-tag'), flags.has('--all')].filter(
    Boolean,
  ).length;
  if (scopes > 1) return { kind: 'error', message: 'Use only one of --tag, --each-tag and --all.' };
  if (tag !== undefined) {
    o.scope = 'tag';
    o.tag = tag;
  } else if (flags.has('--each-tag')) {
    o.scope = 'eachTag';
  } else if (flags.has('--all')) {
    o.scope = 'all';
  }
  const name = values.get('--name');
  if (name !== undefined) o.fileName = name;

  return {
    kind: 'export',
    file,
    overrides: o,
    frame: frame === undefined ? 0 : (frame as number) - 1,
    out: values.get('--out') ?? null,
    quiet: flags.has('--quiet'),
  };
}
