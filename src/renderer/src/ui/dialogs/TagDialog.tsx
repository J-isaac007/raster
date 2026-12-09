import { useState } from 'react';
import {
  MAX_TAG_NAME,
  MAX_TAG_REPEAT,
  TAG_DIRECTION_LABELS,
  TAG_DIRECTIONS,
  tagDirection,
  tagRepeat,
  type TagDirection,
} from '@core/tags';
import { Button, Chip, Chips, TextInput } from '../components';
import { useEditor } from '../editorContext';
import { Dialog, DialogActions, DialogNote } from './Dialog';

/**
 * Creates a tag (`index` null) or edits one: name, frames (1-based),
 * direction and repeat. Figma: Dialog / Tag (0.10).
 */
export function TagDialog({ index, onClose }: { index: number | null; onClose: () => void }) {
  const editor = useEditor();
  const s = editor.getState();
  const existing = index === null ? null : s.tags[index];
  const [name, setName] = useState(existing?.name ?? `Tag ${s.tags.length + 1}`);
  const [from, setFrom] = useState((existing?.from ?? s.frame) + 1);
  const [to, setTo] = useState((existing?.to ?? s.frame) + 1);
  const [direction, setDirection] = useState<TagDirection>(
    existing ? tagDirection(existing) : 'forward',
  );
  const [repeat, setRepeat] = useState(existing ? tagRepeat(existing) : 0);
  const count = s.frames.length;

  const save = () => {
    const tag = { name, from: from - 1, to: to - 1, direction, repeat };
    if (index === null) editor.addTag(tag);
    else editor.updateTag(index, tag);
    onClose();
  };

  return (
    <Dialog title={index === null ? 'New Tag' : 'Edit Tag'} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <div className="form-grid">
          <label htmlFor="tag-name">Name</label>
          <TextInput
            id="tag-name"
            maxLength={MAX_TAG_NAME}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <label htmlFor="tag-from">Frames</label>
          <div className="field-row">
            <TextInput
              id="tag-from"
              className="input-short"
              type="number"
              min={1}
              max={count}
              value={from}
              onChange={(e) => setFrom(+e.target.value)}
            />
            <span className="hint">to</span>
            <TextInput
              id="tag-to"
              aria-label="To frame"
              className="input-short"
              type="number"
              min={1}
              max={count}
              value={to}
              onChange={(e) => setTo(+e.target.value)}
            />
          </div>
          <span className="form-label">Direction</span>
          <Chips>
            {TAG_DIRECTIONS.map((d) => (
              <Chip key={d} pressed={direction === d} onClick={() => setDirection(d)}>
                {TAG_DIRECTION_LABELS[d]}
              </Chip>
            ))}
          </Chips>
          <label htmlFor="tag-repeat">Repeat</label>
          <div className="field-row">
            <TextInput
              id="tag-repeat"
              className="input-short"
              type="number"
              min={0}
              max={MAX_TAG_REPEAT}
              value={repeat}
              onChange={(e) => setRepeat(Math.max(0, Math.round(+e.target.value) || 0))}
            />
            <span className="hint">times · 0 plays forever</span>
          </div>
        </div>
        <DialogNote>
          Playback follows the tag of the frame it starts on. Ping-pong runs to the end and back
          without repeating the end frames. GIF exports of a tag use its direction and repeat;
          sprite sheet data carries them.
        </DialogNote>
        <DialogActions>
          {index !== null && (
            <>
              <Button
                variant="danger"
                onClick={() => {
                  editor.deleteTag(index);
                  onClose();
                }}
              >
                Delete
              </Button>
              <span className="spacer" />
            </>
          )}
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary">
            {index === null ? 'Add' : 'Save'}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
