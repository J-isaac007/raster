import { useEffect } from 'react';
import { EASING_LABELS, EASINGS } from '@core/easing';
import { Button, Checkbox, Chip, Chips, TextInput } from '../components';
import { useEditor, useEditorState } from '../editorContext';
import { Dialog, DialogActions, DialogNote } from './Dialog';

/**
 * Frame › Tween… (Figma: Dialog / Tween (0.10)), docked beside the canvas.
 * The transform box on the canvas sets where the selection ends; this sets
 * the end frame, easing and clearing. Closing any other way than Apply
 * cancels the tween.
 */
export function TweenDialog({ onClose }: { onClose: () => void }) {
  const editor = useEditor();
  const s = useEditorState((s) => ({
    tween: s.tween,
    transform: s.transform,
    frames: s.frames.length,
  }));

  // Applied or cancelled elsewhere (Enter, the options bar): close.
  useEffect(() => {
    if (!s.tween) onClose();
  }, [s.tween, onClose]);
  // Cancel, Escape and clicking outside cancel the tween. (Not on unmount:
  // React may remount a dialog, and the tween must survive that.)
  const cancel = () => {
    editor.cancelTween();
    onClose();
  };

  const t = s.tween;
  if (!t) return null;
  const added = Math.max(0, t.end - (s.frames - 1));
  const box = s.transform?.box;
  const moved = box ? [Math.round(box.cx - t.from.cx), Math.round(box.cy - t.from.cy)] : [0, 0];
  const pct = (n: number) => `${Math.round(n * 100)}%`;
  const scale = s.transform
    ? s.transform.scaleX === s.transform.scaleY
      ? pct(s.transform.scaleX)
      : `${pct(s.transform.scaleX)} × ${pct(s.transform.scaleY)}`
    : '100%';

  return (
    <Dialog title="Tween" onClose={cancel} docked>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          editor.applyTween();
          onClose();
        }}
      >
        <div className="form-grid">
          <label htmlFor="tween-end">End frame</label>
          <div className="field-row">
            <TextInput
              id="tween-end"
              className="input-short"
              type="number"
              min={t.start + 2}
              value={t.end + 1}
              onChange={(e) => editor.setTweenOptions({ end: Math.round(+e.target.value) - 1 })}
            />
            <span className="hint">
              of {s.frames}
              {added ? ` · adds ${added} frame${added === 1 ? '' : 's'}` : ''}
            </span>
          </div>
          <span className="form-label">Easing</span>
          <Chips>
            {EASINGS.map((e) => (
              <Chip
                key={e}
                pressed={t.easing === e}
                onClick={() => editor.setTweenOptions({ easing: e })}
              >
                {EASING_LABELS[e]}
              </Chip>
            ))}
          </Chips>
        </div>
        <Checkbox
          label="Clear the original on later frames"
          checked={t.clearOriginal}
          onChange={(clearOriginal) => editor.setTweenOptions({ clearOriginal })}
        />
        <p className="mono hint tween-readout">
          {t.end - t.start} frame{t.end - t.start === 1 ? '' : 's'} · moves {moved[0]}, {moved[1]} ·
          turns {s.transform?.angle ?? 0}° · {scale}
        </p>
        <DialogNote>
          Drag the box on the canvas to where the selection ends: move, turn and scale it. The first
          frame stays as it is; Raster draws the frames up to the end frame.
        </DialogNote>
        <DialogActions>
          <Button onClick={cancel}>Cancel</Button>
          <Button type="submit" variant="primary">
            Apply
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
