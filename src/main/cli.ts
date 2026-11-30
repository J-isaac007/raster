// `Raster.exe --export …`: renders a sprite to files in Node, without a
// window, using the same pure engine as the app (src/renderer/src/core).
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { deflateSync, inflateSync } from 'node:zlib';
import { isAsepriteFile, parseAseprite } from '@core/aseprite';
import { encodeOutputs, planExport } from '@core/exporter';
import { DEFAULT_EXPORT_PRESET, sanitizeExportPreset } from '@core/exportPreset';
import { parseProject } from '@core/format';
import { CLI_USAGE, parseCliArgs } from './cliArgs';

export interface CliIO {
  out(line: string): void;
  err(line: string): void;
}

const consoleIO: CliIO = {
  out: (line) => process.stdout.write(`${line}\n`),
  err: (line) => process.stderr.write(`${line}\n`),
};

/** Runs the command line; resolves to the exit code (0 ok, 1 bad arguments, 2 read/write error). */
export async function runCli(args: readonly string[], io: CliIO = consoleIO): Promise<number> {
  const cmd = parseCliArgs(args);
  if (cmd.kind === 'help') {
    io.out(CLI_USAGE);
    return 0;
  }
  if (cmd.kind === 'error') {
    io.err(`Raster: ${cmd.message}`);
    return 1;
  }
  const file = resolve(cmd.file);
  const aseprite = isAsepriteFile(file);
  if (extname(file).toLowerCase() !== '.raster' && !aseprite) {
    io.err(`Raster: ${basename(file)} is not a .raster or Aseprite file.`);
    return 1;
  }
  try {
    const { sprite } = aseprite
      ? (await parseAseprite(new Uint8Array(await readFile(file)), (d) => inflateSync(d))).project
      : parseProject(await readFile(file, 'utf8'));
    const base = sprite.exportPreset ?? DEFAULT_EXPORT_PRESET;
    // Options on the command line win over the saved preset. A plain
    // `--export file` with no saved preset writes frame 1 as a PNG.
    const preset = sanitizeExportPreset(cmd.overrides, base);
    const outputs = planExport({
      sprite,
      preset,
      baseName: basename(file, extname(file)),
      currentFrame: Math.min(cmd.frame, sprite.frames.length - 1),
    });
    const files = await encodeOutputs(outputs, (data) => deflateSync(data));
    const folder = resolve(cmd.out ?? dirname(file));
    await mkdir(folder, { recursive: true });
    for (const f of files) {
      const path = join(folder, f.name);
      await writeFile(path, f.bytes);
      if (!cmd.quiet) io.out(path);
    }
    return 0;
  } catch (e) {
    // Node's file errors already start with their code ("ENOENT: no such file…").
    const message = e instanceof Error ? e.message : String(e);
    io.err(`Raster: ${message}`);
    return 2;
  }
}
