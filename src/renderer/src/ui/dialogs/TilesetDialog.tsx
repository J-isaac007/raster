import { useState } from 'react';
import { Button, TextInput } from '../components';
import { useEditor } from '../editorContext';
import { Dialog, DialogActions, DialogNote } from './Dialog';

/**
 * Sprite › Tileset… (Figma: Dialog / Tileset (0.10)): the active tilemap
 * layer's tileset name and grid offset.
 */
export function TilesetDialog({ onClose }: { onClose: () => void }) {
  const editor = useEditor();
  const tileset = editor.activeTileset;
  const [name, setName] = useState(tileset?.name ?? '');
  const [offsetX, setOffsetX] = useState(tileset?.offsetX ?? 0);
  const [offsetY, setOffsetY] = useState(tileset?.offsetY ?? 0);
  if (!tileset) return null;
  const { tileWidth: tw, tileHeight: th } = tileset;

  return (
    <Dialog title="Tileset" onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          editor.renameTileset(tileset.id, name);
          editor.setTilesetOffset(tileset.id, offsetX, offsetY);
          onClose();
        }}
      >
        <div className="form-grid">
          <label htmlFor="tileset-name">Name</label>
          <TextInput
            id="tileset-name"
            value={name}
            autoFocus
            onChange={(e) => setName(e.target.value)}
          />
          <span className="form-label">Tile size</span>
          <span>
            {tw} × {th} px · {tileset.tiles.length} {tileset.tiles.length === 1 ? 'tile' : 'tiles'}
          </span>
          <label htmlFor="tileset-ox">Grid offset</label>
          <div className="field-row">
            <TextInput
              id="tileset-ox"
              className="input-short"
              type="number"
              min={0}
              max={tw - 1}
              value={offsetX}
              onChange={(e) =>
                setOffsetX(Math.max(0, Math.min(tw - 1, Math.round(+e.target.value) || 0)))
              }
            />
            <span className="hint">×</span>
            <TextInput
              id="tileset-oy"
              aria-label="Grid offset Y"
              className="input-short"
              type="number"
              min={0}
              max={th - 1}
              value={offsetY}
              onChange={(e) =>
                setOffsetY(Math.max(0, Math.min(th - 1, Math.round(+e.target.value) || 0)))
              }
            />
            <span className="hint">px</span>
          </div>
        </div>
        <DialogNote>
          The grid starts this far from the sprite’s top-left corner. Moving it cuts every frame of
          its tilemap layers into tiles again; matching tiles are reused. You can undo it.
        </DialogNote>
        <DialogActions>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary">
            Save
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
