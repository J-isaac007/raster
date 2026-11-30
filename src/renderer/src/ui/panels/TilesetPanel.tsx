import { Copy, Plus, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { tileUses } from '@core/tilemap';
import { IconButton, PanelSection, TextInput } from '../components';
import { cx } from '../components/cx';
import { useEditor, useEditorState } from '../editorContext';

/** Tile previews fit this box (px). */
const THUMB = 32;

/** One tile, drawn at its own pixel size and scaled up crisply. */
function TileThumb({ tile, width, height }: { tile: Uint32Array; width: number; height: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const img = new ImageData(width, height);
    new Uint32Array(img.data.buffer).set(tile);
    canvas.getContext('2d')?.putImageData(img, 0, 0);
  }, [tile, width, height]);
  const k = THUMB / Math.max(width, height);
  return (
    <canvas
      ref={ref}
      width={width}
      height={height}
      style={{ width: Math.round(width * k), height: Math.round(height * k) }}
    />
  );
}

/** The tileset's name, edited in place; renames on Enter or leaving the field. */
function TilesetName({ name, onRename }: { name: string; onRename: (name: string) => void }) {
  const [draft, setDraft] = useState(name);
  return (
    <TextInput
      aria-label="Tileset name"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => (draft.trim() ? onRename(draft) : setDraft(name))}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') setDraft(name);
      }}
    />
  );
}

/**
 * The active tilemap layer's tileset: pick the tile the Tile brush places,
 * add, duplicate and delete tiles. Shown only while a tilemap layer is active.
 * Figma: Tilemaps — tileset panel (0.9).
 */
export function TilesetPanel({ onDeleteTile }: { onDeleteTile: () => void }) {
  const editor = useEditor();
  const s = useEditorState((s) => ({
    tilesetId: s.layers.find((l) => l.id === s.activeLayerId)?.tilesetId ?? null,
    info: s.tilesets,
    brush: s.tileBrush,
    revision: s.revision,
  }));
  const tileset = s.tilesetId
    ? editor.sprite.tilesets.find((t) => t.id === s.tilesetId)
    : undefined;
  const info = s.info.find((t) => t.id === s.tilesetId);
  const uses = useMemo(
    () => (tileset ? tileUses(editor.sprite, tileset) : []),
    // Tiles and cells change only through history steps, which bump the revision.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tileset, s.revision],
  );
  if (!tileset || !info) return null;

  const picked = s.brush.tile >= 0 && s.brush.tile < tileset.tiles.length ? s.brush.tile : -1;
  const remove = () => {
    if (picked < 0) return;
    if (uses[picked]) onDeleteTile();
    else editor.deleteTile(picked);
  };

  return (
    <PanelSection
      title="Tileset"
      actions={
        <>
          <IconButton icon={Plus} label="New tile" onClick={() => editor.addTile()} />
          <IconButton
            icon={Copy}
            label="Duplicate tile"
            disabled={picked < 0}
            onClick={() => editor.duplicateTile(picked)}
          />
          <IconButton icon={Trash2} label="Delete tile" disabled={picked < 0} onClick={remove} />
        </>
      }
    >
      <div className="tileset-head">
        <TilesetName
          key={info.id + info.name}
          name={info.name}
          onRename={(name) => editor.renameTileset(info.id, name)}
        />
        <span className="hint">
          {info.tileWidth} × {info.tileHeight}
        </span>
      </div>
      {tileset.tiles.length === 0 ? (
        <p className="hint tileset-empty">
          No tiles yet. Add one with +, or use Layer › Convert to Tilemap on a drawn layer.
        </p>
      ) : (
        <div className="tileset-grid" role="listbox" aria-label="Tiles">
          {tileset.tiles.map((tile, i) => (
            <button
              key={i}
              type="button"
              role="option"
              aria-selected={i === picked}
              aria-label={`Tile ${i + 1}, placed ${uses[i] ?? 0} times`}
              className={cx('tile-cell', i === picked && 'picked')}
              onClick={() => {
                editor.setBrushTile(i);
                editor.setTool('tile');
              }}
            >
              <TileThumb tile={tile} width={tileset.tileWidth} height={tileset.tileHeight} />
            </button>
          ))}
        </div>
      )}
      <div className="tileset-info">
        {picked >= 0 && <strong>Tile {picked + 1}</strong>}
        <span className="hint">
          {picked >= 0 && `placed ${uses[picked] ?? 0} ${uses[picked] === 1 ? 'time' : 'times'} · `}
          {tileset.tiles.length} {tileset.tiles.length === 1 ? 'tile' : 'tiles'}
        </span>
      </div>
      <p className="hint tileset-hint">
        Draw on a tilemap layer to edit its tiles: every placement updates. Click a tile to place it
        with the Tile brush (T).
      </p>
    </PanelSection>
  );
}
