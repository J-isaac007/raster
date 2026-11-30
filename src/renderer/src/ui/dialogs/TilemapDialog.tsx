import { useState } from 'react';
import { MAX_TILE_SIZE, tileUses } from '@core/tilemap';
import { Button, Select, TextInput } from '../components';
import { useEditor, useEditorState } from '../editorContext';
import { Dialog, DialogActions, DialogNote } from './Dialog';

/**
 * Layer › New Tilemap Layer… and Layer › Convert to Tilemap…: pick a tileset
 * (or make one with a tile size). Figma: Dialog / New Tilemap Layer (0.9),
 * Dialog / Convert to Tilemap (0.9).
 */
export function TilemapDialog({ mode, onClose }: { mode: 'new' | 'convert'; onClose: () => void }) {
  const editor = useEditor();
  const s = useEditorState((s) => ({
    tilesets: s.tilesets,
    layerName: s.layers.find((l) => l.id === s.activeLayerId)?.name ?? '',
    count: s.layers.filter((l) => l.tilesetId).length,
  }));
  const [name, setName] = useState(`Tilemap ${s.count + 1}`);
  const [tilesetId, setTilesetId] = useState<string>(s.tilesets[0]?.id ?? '');
  const [tileWidth, setTileWidth] = useState(16);
  const [tileHeight, setTileHeight] = useState(16);
  const existing = s.tilesets.find((t) => t.id === tilesetId);
  const tw = existing?.tileWidth ?? tileWidth;
  const th = existing?.tileHeight ?? tileHeight;

  const submit = () => {
    const choice = { tilesetId: existing?.id ?? null, tileWidth: tw, tileHeight: th };
    if (mode === 'new') editor.newTilemapLayer(name, choice);
    else editor.convertToTilemap(choice);
    onClose();
  };

  const size = (id: string, value: number, set: (n: number) => void) => (
    <TextInput
      id={id}
      className="input-short"
      type="number"
      min={1}
      max={MAX_TILE_SIZE}
      value={value}
      disabled={!!existing}
      onChange={(e) => set(+e.target.value)}
    />
  );

  return (
    <Dialog title={mode === 'new' ? 'New Tilemap Layer' : 'Convert to Tilemap'} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <div className="form-grid">
          {mode === 'new' && (
            <>
              <label htmlFor="tilemap-name">Name</label>
              <TextInput
                id="tilemap-name"
                value={name}
                autoFocus
                onChange={(e) => setName(e.target.value)}
              />
            </>
          )}
          <label htmlFor="tilemap-tileset">Tileset</label>
          <Select
            id="tilemap-tileset"
            value={tilesetId}
            onChange={(e) => setTilesetId(e.target.value)}
          >
            <option value="">New tileset</option>
            {s.tilesets.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} · {t.tileWidth} × {t.tileHeight}
              </option>
            ))}
          </Select>
          <label htmlFor="tilemap-tw">Tile size</label>
          <div className="field-row">
            {size('tilemap-tw', tw, setTileWidth)}
            <span className="hint">×</span>
            {size('tilemap-th', th, setTileHeight)}
            <span className="hint">px</span>
          </div>
        </div>
        <DialogNote>
          {mode === 'new'
            ? 'Tiles sit on a grid from the sprite’s top-left corner. Picking an existing tileset uses its tile size.'
            : `Cuts “${s.layerName}” into ${tw} × ${th} tiles on every frame. Matching tiles, flipped or turned, become one tile.`}
        </DialogNote>
        <DialogActions>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary">
            {mode === 'new' ? 'Create' : 'Convert'}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

/** Asks before deleting a tile that's placed somewhere. Figma: Dialog / Delete Tile (0.9). */
export function DeleteTileDialog({ onClose }: { onClose: () => void }) {
  const editor = useEditor();
  const tile = useEditorState((s) => s.tileBrush.tile);
  const tileset = editor.activeTileset;
  const uses = tileset ? (tileUses(editor.sprite, tileset)[tile] ?? 0) : 0;
  return (
    <Dialog title={`Delete Tile ${tile + 1}?`} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          editor.deleteTile(tile);
          onClose();
        }}
      >
        <DialogNote>
          Tile {tile + 1} is placed {uses} {uses === 1 ? 'time' : 'times'}. Deleting it clears those
          cells on every frame. You can undo this.
        </DialogNote>
        <DialogActions>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" autoFocus>
            Delete Tile
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
