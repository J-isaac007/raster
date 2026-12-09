import { useMemo, useState } from 'react';
import { exportDoc, previewExport } from '@app/exporting';
import type { ExportOutput } from '@core/exporter';
import {
  DEFAULT_EXPORT_PRESET,
  EXPORT_DATA,
  EXPORT_DATA_LABELS,
  EXPORT_SCALES,
  type ExportFormat,
  type ExportPreset,
  type ExportScope,
} from '@core/exportPreset';
import { pixelsToCanvas } from '@platform/image';
import { Button, Checkbox, Chip, Chips, Select, TextInput } from '../components';
import { useDocuments } from '../documentsContext';
import { useEditor } from '../editorContext';
import { Dialog, DialogActions, DialogNote } from './Dialog';
import { Preview } from './Preview';

const FORMAT_LABELS: Record<ExportFormat, string> = {
  png: 'PNG',
  gif: 'Animated GIF',
  apng: 'APNG',
  webp: 'Animated WebP',
  sheet: 'Sprite sheet',
  frames: 'PNG frames',
  tilemap: 'Tilemap',
};

/** One scope chip: "All", "Each tag", or a single tag. */
type ScopeChoice = { scope: ExportScope; tag: string | null; label: string };

function previewUrl(output: ExportOutput | undefined): string | null {
  if (!output) return null;
  if (output.kind === 'png') {
    const { pixels, width, height } = output.image;
    return pixelsToCanvas(pixels, width, height, 1).toDataURL();
  }
  if (output.kind === 'animation') {
    // The preview shows the first frame; encoding happens on export.
    const { frames, width, height } = output;
    return pixelsToCanvas(frames[0].pixels, width, height, 1).toDataURL();
  }
  if (output.kind === 'bytes' && output.name.endsWith('.gif')) {
    let bin = '';
    for (let i = 0; i < output.bytes.length; i += 0x8000) {
      bin += String.fromCharCode(...output.bytes.subarray(i, i + 0x8000));
    }
    return `data:image/gif;base64,${btoa(bin)}`;
  }
  return null;
}

/** "a.png, a.json" or "a-walk.png, a-walk.tres + 4 more". */
function describe(outputs: ExportOutput[]): string {
  const names = outputs.map((o) => o.name);
  return names.length <= 3
    ? names.join(', ')
    : `${names.slice(0, 2).join(', ')} + ${names.length - 2} more`;
}

/**
 * Export (Figma: Dialog / Export (0.9)): PNG, GIF, sprite sheets (grid or
 * packed, with JSON or Godot data) and one PNG per frame, for all frames, a
 * tag or each tag. Files go into a folder; "Remember" saves the settings in
 * the sprite for Export Again and the command line.
 */
export function ExportDialog({ onClose }: { onClose: () => void }) {
  const editor = useEditor();
  const doc = useDocuments().active();
  const s = editor.getState();
  const [preset, setPreset] = useState<ExportPreset>(
    () =>
      editor.sprite.exportPreset ?? {
        ...DEFAULT_EXPORT_PRESET,
        format: s.frames.length > 1 ? 'gif' : 'png',
        scale: Math.max(
          1,
          Math.min(16, 2 ** Math.floor(Math.log2(512 / Math.max(s.width, s.height)))),
        ),
      },
  );
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<ExportPreset>) => setPreset((p) => ({ ...p, ...patch }));
  const multi = preset.format !== 'png' && preset.format !== 'tilemap';
  // Tilemap export is offered only when there's something to export.
  const hasTilemaps = s.layers.some((l) => l.tilesetId);
  const formats = (Object.keys(FORMAT_LABELS) as ExportFormat[]).filter(
    (f) => f !== 'tilemap' || hasTilemaps || preset.format === 'tilemap',
  );

  const scopes: ScopeChoice[] = [
    { scope: 'all', tag: null, label: 'All' },
    ...(s.tags.length ? [{ scope: 'eachTag' as const, tag: null, label: 'Each tag' }] : []),
    ...s.tags.map((t) => ({ scope: 'tag' as const, tag: t.name, label: t.name })),
  ];
  const scopeOn = (c: ScopeChoice) =>
    preset.scope === c.scope && (c.scope !== 'tag' || preset.tag === c.tag);

  // The real export plan drives the preview and the output line (at 1× for speed).
  const outputs = useMemo(() => previewExport(doc, preset), [doc, preset]);
  const previewOutputs = useMemo(
    () => (typeof outputs === 'string' ? outputs : previewExport(doc, { ...preset, scale: 1 })),
    [doc, preset, outputs],
  );
  const preview =
    typeof previewOutputs === 'string'
      ? null
      : previewUrl(previewOutputs.find((o) => o.kind !== 'text'));
  const firstImage =
    typeof outputs === 'string'
      ? null
      : outputs.find((o) => o.kind === 'png' || o.kind === 'animation');
  const imageSize =
    firstImage?.kind === 'png'
      ? ` · ${firstImage.image.width} × ${firstImage.image.height} px`
      : firstImage?.kind === 'animation'
        ? ` · ${firstImage.width} × ${firstImage.height} px, ${firstImage.frames.length} frames`
        : '';

  const run = async () => {
    setBusy(true);
    if (await exportDoc(doc, preset, { remember })) onClose();
    else setBusy(false);
  };

  return (
    <Dialog title="Export" onClose={onClose} wide className="dialog-export">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void run();
        }}
      >
        {preview ? (
          <Preview src={preview} alt="Export preview" minWidth={Math.min(130, s.width * 4)} />
        ) : (
          <div className="preview canvas-bg" />
        )}
        <div className="form-grid">
          <span className="form-label">Format</span>
          <Chips>
            {formats.map((f) => (
              <Chip key={f} pressed={preset.format === f} onClick={() => set({ format: f })}>
                {FORMAT_LABELS[f]}
              </Chip>
            ))}
          </Chips>
          {multi && (
            <>
              <span className="form-label">Frames</span>
              <Chips>
                {scopes.map((c) => (
                  <Chip
                    key={`${c.scope}:${c.tag ?? ''}`}
                    pressed={scopeOn(c)}
                    onClick={() => set({ scope: c.scope, tag: c.tag })}
                  >
                    {c.label}
                  </Chip>
                ))}
              </Chips>
            </>
          )}
          {preset.format === 'sheet' && (
            <>
              <span className="form-label">Layout</span>
              <Chips>
                <Chip pressed={preset.layout === 'grid'} onClick={() => set({ layout: 'grid' })}>
                  Grid
                </Chip>
                <Chip
                  pressed={preset.layout === 'packed'}
                  onClick={() => set({ layout: 'packed' })}
                >
                  Packed
                </Chip>
              </Chips>
              {preset.layout === 'grid' && (
                <>
                  <label htmlFor="export-cols">Columns</label>
                  <TextInput
                    id="export-cols"
                    className="input-short"
                    type="number"
                    min={0}
                    max={s.frames.length}
                    placeholder="Auto"
                    value={preset.columns || ''}
                    onChange={(e) =>
                      set({ columns: Math.max(0, Math.round(+e.target.value) || 0) })
                    }
                  />
                </>
              )}
              <span className="form-label">Padding</span>
              <Chips>
                {[0, 1, 2, 4].map((n) => (
                  <Chip key={n} pressed={preset.padding === n} onClick={() => set({ padding: n })}>
                    {n} px
                  </Chip>
                ))}
              </Chips>
              <label htmlFor="export-data">Data</label>
              <Select
                id="export-data"
                value={preset.data}
                onChange={(e) => set({ data: e.target.value as ExportPreset['data'] })}
              >
                {EXPORT_DATA.map((d) => (
                  <option key={d} value={d}>
                    {EXPORT_DATA_LABELS[d]}
                  </option>
                ))}
              </Select>
            </>
          )}
          <label htmlFor="export-name">File name</label>
          <TextInput
            id="export-name"
            value={preset.fileName ?? s.fileName}
            onChange={(e) => set({ fileName: e.target.value.trim() ? e.target.value : null })}
          />
          <span className="form-label">Scale</span>
          <Chips>
            {EXPORT_SCALES.map((n) => (
              <Chip key={n} pressed={preset.scale === n} onClick={() => set({ scale: n })}>
                {n}×
              </Chip>
            ))}
          </Chips>
          <span className="form-label">Output</span>
          <span className="mono export-output">
            {typeof outputs === 'string' ? outputs : `${describe(outputs)}${imageSize}`}
          </span>
        </div>
        <Checkbox
          className="export-remember"
          label="Remember for Export Again (Ctrl+Alt+E)"
          checked={remember}
          onChange={setRemember}
        />
        {preset.format === 'tilemap' && (
          <DialogNote>
            Writes each tileset as a PNG and the tilemap layers as a .tilemap.json. Cell values work
            like Tiled: 0 is empty, then tile numbers from 1 with the top bits for flips.
          </DialogNote>
        )}
        {(preset.format === 'apng' || preset.format === 'webp') && (
          <DialogNote>
            APNG and animated WebP keep every color and full transparency, unlike GIF. A tag plays
            in its direction and repeat count. WebP is lossless.
          </DialogNote>
        )}
        {preset.format === 'gif' && (
          <DialogNote>
            GIF supports 256 colors and on/off transparency. Partly transparent pixels become fully
            opaque or fully clear.
          </DialogNote>
        )}
        {preset.format === 'sheet' && preset.layout === 'packed' && (
          <DialogNote>
            Packed sheets trim each frame and drop duplicates; the data file keeps the offsets so
            frames line up.
          </DialogNote>
        )}
        {preset.format === 'sheet' && preset.data === 'godot' && (
          <DialogNote>
            Keep the .tres next to its PNG in your Godot project, then assign it to an
            AnimatedSprite2D. Each tag becomes an animation.
          </DialogNote>
        )}
        <DialogActions>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={busy || typeof outputs === 'string'}>
            Export
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
