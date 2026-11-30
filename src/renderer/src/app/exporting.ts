import { encodeOutputs, ExportError, planExport, type ExportOutput } from '@core/exporter';
import type { ExportPreset } from '@core/exportPreset';
import { deflate } from '@platform/compress';
import { saveExportFiles } from '@platform/files';
import type { Doc } from './documents';

/** The files an export would write for this tab, or a message saying why it can't. */
export function previewExport(doc: Doc, preset: ExportPreset): ExportOutput[] | string {
  const { editor } = doc;
  try {
    return planExport({
      sprite: editor.sprite,
      preset,
      baseName: editor.getState().fileName,
      currentFrame: editor.getState().frame,
    });
  } catch (e) {
    return e instanceof ExportError || e instanceof RangeError ? e.message : 'Export failed';
  }
}

/**
 * Exports a tab with `preset`: renders, encodes and writes the files into
 * the tab's export folder (asking for one the first time, or always with
 * `askFolder`). With `remember`, the preset is saved in the document for
 * Export Again and the command line. Returns true if files were written.
 */
export async function exportDoc(
  doc: Doc,
  preset: ExportPreset,
  { remember = false, askFolder = false } = {},
): Promise<boolean> {
  const { editor } = doc;
  const outputs = previewExport(doc, preset);
  if (typeof outputs === 'string') {
    editor.notify(outputs);
    return false;
  }
  try {
    const files = await encodeOutputs(outputs, deflate);
    const result = await saveExportFiles(files, askFolder ? null : doc.file.exportFolder);
    if (!result) return false;
    if (result.folder) doc.file.exportFolder = result.folder;
    if (remember) editor.setExportPreset(preset);
    const n = result.written.length;
    editor.notify(n === 1 ? `Exported ${result.written[0]}` : `Exported ${n} files`);
    return true;
  } catch {
    editor.notify('Export failed');
    return false;
  }
}

/** File › Export Again: the remembered preset, into the same folder. False if there's none. */
export async function exportAgain(doc: Doc): Promise<boolean> {
  const preset = doc.editor.sprite.exportPreset;
  if (!preset) return false;
  await exportDoc(doc, preset);
  return true;
}
