import { tweenPlacements } from '@core/easing';
import { gridOrigin, placeTile } from '@core/tilemap';
import { brushOrigin, brushPixelColor } from '@core/brush';
import { useEffect, useRef, type RefObject } from 'react';
import { selectionOutline, type Edge } from '@core/mask';
import { selectionContains, type Selection } from '@core/raster';
import {
  dragSlice,
  hitSlice,
  sliceRectFrom,
  type Slice,
  type SliceHit,
  type SlicePart,
  type SliceRect,
} from '@core/slices';
import { composite } from '@core/sprite';
import {
  boxCorners,
  dragAngle,
  handlePoint,
  HANDLES,
  hitTest,
  knobPoint,
  resizeCursor,
  scaleBox,
  type TransformBox,
  type TransformHit,
} from '@core/transformBox';
import { useEditor, useEditorState } from '../editorContext';
import { TOOL_BY_ID, type Tool } from '@editor/tools';
import { getSettings, subscribeSettings } from '@platform/settings';
import type { CheckerSize } from '@shared/settings';

/** Checker squares cover whole sprite pixels but never get smaller than this (CSS px), per Preferences. */
const CHECKER_MIN: Record<CheckerSize, number> = { small: 3, medium: 6, large: 12 };
/** Pixel grid line opacity, as a hex alpha suffix for the grid color setting. */
const GRID_ALPHA = '59';
const hexRgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/**
 * Writes a faded copy of `src` into `out` for onion skinning, mixed half way
 * toward `tint` (an RGB triple) unless it's null.
 */
function tintInto(
  src: Uint32Array,
  out: Uint32Array,
  tint: readonly number[] | null,
  opacity: number,
): void {
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    const a = c >>> 24;
    if (a === 0) {
      out[i] = 0;
      continue;
    }
    let r = c & 255;
    let g = (c >>> 8) & 255;
    let b = (c >>> 16) & 255;
    if (tint) {
      r = (r + tint[0]) >> 1;
      g = (g + tint[1]) >> 1;
      b = (b + tint[2]) >> 1;
    }
    out[i] = ((Math.round(a * opacity) << 24) | (b << 16) | (g << 8) | r) >>> 0;
  }
}
const WHEEL_STEP = 60;
/** Marching ants advance one device pixel per this many milliseconds. */
const ANTS_MS = 60;
const SELECTION_TOOLS = new Set(['select', 'lasso', 'wand']);

// Transform handles, in CSS pixels (Figma: "Main window — transforming").
const HANDLE_PX = 7;
/** How close the pointer must be to grab a handle or the knob. */
const HANDLE_HIT_PX = 6;
/** How far outside a corner dragging still rotates. */
const ROTATE_REACH_PX = 20;
/** The rotation knob's distance above the top edge. */
const KNOB_PX = 20;
const KNOB_RADIUS_PX = 4.5;

/** A clockwise arrow (Lucide's rotate-cw), white over a black outline so it shows on any art. */
const ROTATE_CURSOR = (() => {
  const paths =
    '<path d="M20 12a8 8 0 1 1-8-8c2.2 0 4.3.9 5.9 2.4L20 8.5"/><path d="M20 3.5v5h-5"/>';
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke-linecap="round" stroke-linejoin="round">' +
    `<g stroke="#000" stroke-width="4">${paths}</g><g stroke="#fff" stroke-width="2">${paths}</g></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") 12 12, crosshair`;
})();

const hitKey = (hit: TransformHit | null) =>
  !hit ? '' : hit.kind === 'scale' ? hit.handle : hit.kind;

const transformCursor = (hit: TransformHit | null, box: TransformBox): string =>
  !hit
    ? 'default'
    : hit.kind === 'move'
      ? 'move'
      : hit.kind === 'rotate'
        ? ROTATE_CURSOR
        : resizeCursor(box, hit.handle);

/**
 * A 2×2 checker tile in the --canvas-light / --canvas-dark tokens (the same
 * colors as `.canvas-bg` previews); `placeChecker` scales it so each square
 * covers whole sprite pixels.
 */
function makeChecker(ctx: CanvasRenderingContext2D): CanvasPattern {
  const css = getComputedStyle(document.documentElement);
  const light = css.getPropertyValue('--canvas-light').trim() || '#f4f4f8';
  const dark = css.getPropertyValue('--canvas-dark').trim() || '#e3e4ec';
  const tile = document.createElement('canvas');
  tile.width = 2;
  tile.height = 2;
  const t = tile.getContext('2d')!;
  t.fillStyle = light;
  t.fillRect(0, 0, 2, 2);
  t.fillStyle = dark;
  t.fillRect(1, 0, 1, 1);
  t.fillRect(0, 1, 1, 1);
  return ctx.createPattern(tile, 'repeat')!;
}

const modifiers = (e: PointerEvent) => ({
  shift: e.shiftKey,
  ctrl: e.ctrlKey || e.metaKey,
  alt: e.altKey,
});

/** A drag on the transform box. Points are in sprite pixels, fractions kept. */
interface TransformGesture {
  kind: 'transform';
  pointerId: number;
  hit: TransformHit;
  /** The box when the drag began. */
  start: TransformBox;
  x0: number;
  y0: number;
  x: number;
  y: number;
  shift: boolean;
  alt: boolean;
}

/** A drag with the slice tool on a slice's body, handle, 9-slice center or pivot. */
interface SliceGesture {
  kind: 'slice';
  pointerId: number;
  id: string;
  part: SlicePart;
  start: Slice;
  x0: number;
  y0: number;
  /** Merges the drag's edits into one undo step. */
  key: string;
}

const SLICE_CURSORS: Record<SlicePart, string> = {
  move: 'move',
  n: 'ns-resize',
  s: 'ns-resize',
  e: 'ew-resize',
  w: 'ew-resize',
  ne: 'nesw-resize',
  sw: 'nesw-resize',
  nw: 'nwse-resize',
  se: 'nwse-resize',
  'center-n': 'row-resize',
  'center-s': 'row-resize',
  'center-e': 'col-resize',
  'center-w': 'col-resize',
  pivot: 'grab',
};

type Gesture =
  | { kind: 'pan'; pointerId: number; lastX: number; lastY: number }
  | SliceGesture
  /** Dragging out a new slice; `rect` is null until the pointer moves. */
  | { kind: 'sliceNew'; pointerId: number; ax: number; ay: number; rect: SliceRect | null }
  | { kind: 'tool'; pointerId: number; tool: Tool; button: number }
  /** Dragging the open text box; (dx, dy) is the pointer's offset from its corner. */
  | { kind: 'textMove'; pointerId: number; dx: number; dy: number }
  | TransformGesture;

/**
 * The drawing surface. Rendering runs outside React: it subscribes to the
 * editor directly and repaints on the next animation frame after any change.
 */
export function CanvasView() {
  const editor = useEditor();
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const host = hostRef.current!;
    const canvas = canvasRef.current!;
    const ctx = canvas.getContext('2d')!;
    const buffer = document.createElement('canvas');
    const bctx = buffer.getContext('2d')!;
    let image: ImageData | null = null;
    let image32 = new Uint32Array(0);
    let lastRevision = -1;
    const onion = document.createElement('canvas');
    const octx = onion.getContext('2d')!;
    let onionKey = '';
    const reference = document.createElement('canvas');
    let referenceSource: unknown = null;
    let dpr = window.devicePixelRatio || 1;
    const checker = makeChecker(ctx);
    let frame = 0;
    let gesture: Gesture | null = null;
    let wheelAccum = 0;
    let fitted = false;
    let antsTimer = 0;
    /** What the pointer is over on the transform box, while no button is held. */
    let hover: TransformHit | null = null;
    /** What the pointer is over with the slice tool, while no button is held. */
    let sliceHover: SliceHit | null = null;
    let sliceDrags = 0;
    /** Outline of the last drawn selection; recomputed when it changes. */
    let outline: { selection: Selection | null; edges: Edge[] } = { selection: null, edges: [] };

    // Cached rendering of the custom brush for the cursor preview.
    const brushCanvas = document.createElement('canvas');
    let brushSource: unknown = null;
    let brushModeShown = '';
    let brushColorShown = -1;

    // The tile brush's ghost: the picked tile with its flips, redrawn when it changes.
    const ghost = document.createElement('canvas');
    let ghostKey = '';

    const draw = () => {
      frame = 0;
      const s = editor.getState();
      const { width: vw, height: vh } = editor.viewport;

      if (buffer.width !== s.width || buffer.height !== s.height || !image) {
        buffer.width = s.width;
        buffer.height = s.height;
        image = bctx.createImageData(s.width, s.height);
        image32 = new Uint32Array(image.data.buffer);
        lastRevision = -1;
      }
      if (lastRevision !== s.revision) {
        composite(editor.sprite, image32);
        bctx.putImageData(image, 0, 0);
        lastRevision = s.revision;
      }

      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      // Work in device pixels so lines stay crisp at any zoom.
      const z = s.zoom * dpr;
      const ox = Math.round(s.panX * dpr);
      const oy = Math.round(s.panY * dpr);
      const w = Math.round(s.width * z);
      const h = Math.round(s.height * z);

      // Checker squares line up with sprite pixels: one square per pixel when
      // zoomed in, 2, 4, 8… pixels per square when zoomed out.
      const step =
        2 ** Math.max(0, Math.ceil(Math.log2((CHECKER_MIN[getSettings().checkerSize] * dpr) / z)));
      const placeChecker = (x: number, y: number) => {
        checker.setTransform(new DOMMatrix([z * step, 0, 0, z * step, x, y]));
        return checker;
      };

      ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
      ctx.fillRect(ox + 3 * dpr, oy + 3 * dpr, w, h);
      ctx.imageSmoothingEnabled = false;
      ctx.fillStyle = placeChecker(ox, oy);
      ctx.fillRect(ox, oy, w, h);

      // Reference image, fitted inside the canvas and kept to its aspect ratio.
      const ref = editor.referenceImage;
      const refOn = ref && s.reference?.visible;
      if (ref && ref !== referenceSource) {
        referenceSource = ref;
        reference.width = ref.width;
        reference.height = ref.height;
        const img = new ImageData(ref.width, ref.height);
        img.data.set(
          new Uint8ClampedArray(ref.pixels.buffer, ref.pixels.byteOffset, ref.pixels.byteLength),
        );
        reference.getContext('2d')!.putImageData(img, 0, 0);
      }
      const drawReference = () => {
        if (!ref || !refOn) return;
        const k = Math.min(w / ref.width, h / ref.height);
        const rw = ref.width * k;
        const rh = ref.height * k;
        ctx.save();
        ctx.globalAlpha = s.reference!.opacity;
        ctx.imageSmoothingEnabled = k < 1;
        ctx.drawImage(reference, ox + (w - rw) / 2, oy + (h - rh) / 2, rw, rh);
        ctx.restore();
      };
      if (!s.reference?.above) drawReference();

      // Onion skin: up to MAX_ONION_FRAMES neighbors each way, behind the
      // current frame; the nearest at full onion opacity, farther ones fainter.
      const showOnion = s.onionSkin && !s.playing && s.frames.length > 1;
      if (showOnion) {
        const o = getSettings();
        // Farthest first, so nearer frames draw on top.
        const frames: { frame: number; tint: string; opacity: number }[] = [];
        for (let d = o.onionBefore; d >= 1; d--) {
          const fade = (o.onionBefore - d + 1) / o.onionBefore;
          frames.push({
            frame: s.frame - d,
            tint: o.onionBeforeColor,
            opacity: o.onionOpacity * fade,
          });
        }
        for (let d = o.onionAfter; d >= 1; d--) {
          const fade = (o.onionAfter - d + 1) / o.onionAfter;
          frames.push({
            frame: s.frame + d,
            tint: o.onionAfterColor,
            opacity: o.onionOpacity * fade,
          });
        }
        const shown = frames.filter((f) => f.frame >= 0 && f.frame < s.frames.length);
        const key = [
          s.revision,
          s.frame,
          `${s.width}x${s.height}`,
          s.frames.length,
          o.onionBefore,
          o.onionAfter,
          o.onionOpacity,
          o.onionTint,
          o.onionBeforeColor,
          o.onionAfterColor,
        ].join(':');
        if (key !== onionKey) {
          onionKey = key;
          const rows = Math.max(1, shown.length);
          onion.width = s.width;
          onion.height = s.height * rows;
          const img = octx.createImageData(s.width, s.height * rows);
          const out = new Uint32Array(img.data.buffer);
          const size = s.width * s.height;
          shown.forEach((f, i) => {
            const tint = o.onionTint ? hexRgb(f.tint) : null;
            tintInto(
              editor.flattenFrame(f.frame),
              out.subarray(i * size, (i + 1) * size),
              tint,
              f.opacity,
            );
          });
          octx.putImageData(img, 0, 0);
        }
        shown.forEach((_, i) => {
          ctx.drawImage(onion, 0, i * s.height, s.width, s.height, ox, oy, w, h);
        });
      }
      ctx.drawImage(buffer, ox, oy, w, h);
      if (s.reference?.above) drawReference();

      // Tile mode: repeat the art around the canvas, dimmed, to check seams.
      if (s.tileMode !== 'off') {
        const xs = s.tileMode === 'y' ? [0] : [-1, 0, 1];
        const ys = s.tileMode === 'x' ? [0] : [-1, 0, 1];
        for (const dy of ys) {
          for (const dx of xs) {
            if (!dx && !dy) continue;
            const tx = ox + dx * w;
            const ty = oy + dy * h;
            ctx.fillStyle = placeChecker(tx, ty);
            ctx.fillRect(tx, ty, w, h);
            ctx.drawImage(buffer, tx, ty, w, h);
            ctx.fillStyle = 'rgba(16, 17, 21, 0.4)';
            ctx.fillRect(tx, ty, w, h);
          }
        }
      }

      const x0 = Math.max(0, Math.floor(-ox / z));
      const x1 = Math.min(s.width, Math.ceil((vw * dpr - ox) / z));
      const y0 = Math.max(0, Math.floor(-oy / z));
      const y1 = Math.min(s.height, Math.ceil((vh * dpr - oy) / z));

      if (s.showGrid && s.zoom >= 6) {
        ctx.beginPath();
        for (let x = x0; x <= x1; x++) {
          const px = Math.round(ox + x * z) + 0.5;
          ctx.moveTo(px, oy + y0 * z);
          ctx.lineTo(px, oy + y1 * z);
        }
        for (let y = y0; y <= y1; y++) {
          const py = Math.round(oy + y * z) + 0.5;
          ctx.moveTo(ox + x0 * z, py);
          ctx.lineTo(ox + x1 * z, py);
        }
        ctx.lineWidth = 1;
        ctx.strokeStyle = getSettings().gridColor + GRID_ALPHA;
        ctx.stroke();
      }

      if (s.showTileGrid) {
        const { width: tw, height: th } = s.tileGrid;
        ctx.beginPath();
        for (let x = 0; x <= s.width; x += tw) {
          const px = Math.round(ox + x * z) + 0.5;
          ctx.moveTo(px, oy);
          ctx.lineTo(px, oy + h);
        }
        for (let y = 0; y <= s.height; y += th) {
          const py = Math.round(oy + y * z) + 0.5;
          ctx.moveTo(ox, py);
          ctx.lineTo(ox + w, py);
        }
        ctx.lineWidth = Math.max(1, Math.floor(dpr));
        ctx.strokeStyle = 'rgba(91, 140, 255, 0.55)';
        ctx.stroke();
      }

      // A tilemap layer shows its tile grid; with the tile brush, the tile it would place.
      const tileset = editor.activeTileset;
      if (tileset) {
        const { tileWidth: tw, tileHeight: th } = tileset;
        const grid = gridOrigin(tileset);
        const offset = grid.x !== 0 || grid.y !== 0;
        if (offset || !s.showTileGrid || s.tileGrid.width !== tw || s.tileGrid.height !== th) {
          ctx.beginPath();
          for (let x = grid.x === 0 ? 0 : grid.x + tw; x <= s.width; x += tw) {
            const px = Math.round(ox + x * z) + 0.5;
            ctx.moveTo(px, oy);
            ctx.lineTo(px, oy + h);
          }
          for (let y = grid.y === 0 ? 0 : grid.y + th; y <= s.height; y += th) {
            const py = Math.round(oy + y * z) + 0.5;
            ctx.moveTo(ox, py);
            ctx.lineTo(ox + w, py);
          }
          ctx.lineWidth = 1;
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
          ctx.stroke();
        }
        const c = s.cursor;
        if (s.tool === 'tile' && c && c.x >= 0 && c.y >= 0 && c.x < s.width && c.y < s.height) {
          const cx = grid.x + Math.floor((c.x - grid.x) / tw) * tw;
          const cy = grid.y + Math.floor((c.y - grid.y) / th) * th;
          const tile = tileset.tiles[s.tileBrush.tile];
          if (tile) {
            const key = [tileset.id, s.tileBrush.tile, s.tileBrush.flags, s.revision].join(':');
            if (key !== ghostKey) {
              ghostKey = key;
              ghost.width = tw;
              ghost.height = th;
              const img = new ImageData(tw, th);
              new Uint32Array(img.data.buffer).set(placeTile(tile, s.tileBrush.flags, tw, th));
              ghost.getContext('2d')!.putImageData(img, 0, 0);
            }
            ctx.save();
            ctx.globalAlpha = 0.6;
            ctx.drawImage(ghost, ox + cx * z, oy + cy * z, tw * z, th * z);
            ctx.restore();
          }
          ctx.save();
          ctx.setLineDash([4 * dpr, 3 * dpr]);
          ctx.lineWidth = Math.max(1, dpr);
          ctx.strokeStyle = 'rgba(91, 140, 255, 0.95)';
          ctx.strokeRect(
            Math.round(ox + cx * z) + 0.5,
            Math.round(oy + cy * z) + 0.5,
            Math.round(tw * z),
            Math.round(th * z),
          );
          ctx.restore();
        }
      }

      if (s.mirrorX || s.mirrorY) {
        ctx.save();
        ctx.setLineDash([6 * dpr, 4 * dpr]);
        ctx.strokeStyle = 'rgba(91, 140, 255, 0.85)';
        ctx.lineWidth = Math.max(1, dpr);
        ctx.beginPath();
        if (s.mirrorX) {
          const px = Math.round(ox + (s.width / 2) * z) + 0.5;
          ctx.moveTo(px, oy);
          ctx.lineTo(px, oy + h);
        }
        if (s.mirrorY) {
          const py = Math.round(oy + (s.height / 2) * z) + 0.5;
          ctx.moveTo(ox, py);
          ctx.lineTo(ox + w, py);
        }
        ctx.stroke();
        ctx.restore();
      }

      // Marching ants around the selection (the transform box replaces them).
      if (s.selection && !s.transform) {
        if (outline.selection !== s.selection) {
          outline = { selection: s.selection, edges: selectionOutline(s.selection) };
        }
        // Edges sit on pixel boundaries; nudge the far ones inside so the
        // outline lines up with the art at every zoom.
        const ex = (x: number) => Math.round(ox + x * z) + (x === s.selection!.x ? 0.5 : -0.5);
        const ey = (y: number) => Math.round(oy + y * z) + (y === s.selection!.y ? 0.5 : -0.5);
        ctx.beginPath();
        for (const [x0, y0, x1, y1] of outline.edges) {
          ctx.moveTo(ex(x0), ey(y0));
          ctx.lineTo(ex(x1), ey(y1));
        }
        const dash = 4 * dpr;
        ctx.save();
        ctx.lineWidth = Math.max(1, Math.floor(dpr));
        ctx.strokeStyle = '#fff';
        ctx.stroke();
        ctx.setLineDash([dash, dash]);
        ctx.lineDashOffset = -((performance.now() / ANTS_MS) % (dash * 2));
        ctx.strokeStyle = '#000';
        ctx.stroke();
        ctx.restore();
        if (!antsTimer) {
          antsTimer = window.setTimeout(() => {
            antsTimer = 0;
            schedule();
          }, ANTS_MS * 2);
        }
      }

      // Transform box: a solid outline, eight handles and a rotation knob.
      if (s.transform) {
        const b = s.transform.box;
        const accent =
          getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() ||
          '#5b8cff';
        const toScreen = ([x, y]: [number, number]): [number, number] => [ox + x * z, oy + y * z];
        // Straight boxes sit on pixel boundaries: snap to the device pixel grid.
        const crisp = b.angle % 90 === 0;
        const snap = (v: number) => (crisp ? Math.round(v) + 0.5 : v);
        ctx.save();
        ctx.lineWidth = Math.max(1, Math.floor(dpr));
        ctx.strokeStyle = accent;
        ctx.beginPath();
        for (const [x, y] of boxCorners(b).map(toScreen)) ctx.lineTo(snap(x), snap(y));
        ctx.closePath();
        ctx.stroke();

        const [nx, ny] = toScreen(handlePoint(b, 'n'));
        const [kx, ky] = toScreen(knobPoint(b, KNOB_PX / s.zoom));
        ctx.beginPath();
        ctx.moveTo(nx, ny);
        ctx.lineTo(kx, ky);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(kx, ky, KNOB_RADIUS_PX * dpr, 0, Math.PI * 2);
        ctx.fillStyle = '#fff';
        ctx.fill();
        ctx.lineWidth = 1.5 * dpr;
        ctx.stroke();

        const size = Math.round(HANDLE_PX * dpr);
        ctx.lineWidth = Math.max(1, Math.floor(dpr));
        for (const h of HANDLES) {
          const [x, y] = toScreen(handlePoint(b, h));
          const left = Math.round(x - size / 2) + 0.5;
          const top = Math.round(y - size / 2) + 0.5;
          ctx.fillRect(left, top, size - 1, size - 1);
          ctx.strokeRect(left, top, size - 1, size - 1);
        }
        ctx.restore();
      }

      // Slices: outlines and name tags; the picked one gets handles, its
      // 9-slice center (dashed) and pivot (crosshair) while the slice tool is on.
      const draft = gesture?.kind === 'sliceNew' ? gesture.rect : null;
      if ((s.showSlices || s.tool === 'slice') && (s.slices.length || draft)) {
        const line = Math.max(1, Math.floor(dpr));
        const px = (v: number) => Math.round(v) + 0.5;
        const box = (r: SliceRect, ox2 = 0, oy2 = 0) => ({
          x: px(ox + (r.x + ox2) * z),
          y: px(oy + (r.y + oy2) * z),
          w: Math.round(r.w * z) - 1,
          h: Math.round(r.h * z) - 1,
        });
        ctx.save();
        ctx.font = `500 ${Math.round(10 * dpr)}px Inter, system-ui, sans-serif`;
        ctx.textBaseline = 'middle';
        for (const slice of s.slices) {
          const active = s.tool === 'slice' && slice.id === s.activeSliceId;
          const r = box(slice.bounds);
          ctx.lineWidth = active ? 2 * line : line;
          ctx.strokeStyle = slice.color;
          ctx.strokeRect(r.x, r.y, r.w, r.h);
          // Name tag above the top-left corner.
          const tagH = Math.round(16 * dpr);
          const tagW = Math.ceil(ctx.measureText(slice.name).width) + Math.round(8 * dpr);
          ctx.fillStyle = slice.color;
          ctx.fillRect(r.x - 0.5, r.y - 0.5 - tagH - Math.round(2 * dpr), tagW, tagH);
          ctx.fillStyle = '#141419';
          ctx.fillText(
            slice.name,
            r.x - 0.5 + Math.round(4 * dpr),
            r.y - 0.5 - tagH / 2 - Math.round(2 * dpr),
          );
          if (!active) continue;
          if (slice.center) {
            const c = box(slice.center, slice.bounds.x, slice.bounds.y);
            ctx.setLineDash([6 * dpr, 4 * dpr]);
            ctx.lineWidth = line;
            ctx.strokeRect(c.x, c.y, c.w, c.h);
            ctx.setLineDash([]);
          }
          const size = Math.round(HANDLE_PX * dpr);
          ctx.lineWidth = line;
          for (const [hx, hy] of [
            [0, 0],
            [0.5, 0],
            [1, 0],
            [0, 0.5],
            [1, 0.5],
            [0, 1],
            [0.5, 1],
            [1, 1],
          ]) {
            const x = Math.round(ox + (slice.bounds.x + hx * slice.bounds.w) * z - size / 2) + 0.5;
            const y = Math.round(oy + (slice.bounds.y + hy * slice.bounds.h) * z - size / 2) + 0.5;
            ctx.fillStyle = '#fff';
            ctx.fillRect(x, y, size - 1, size - 1);
            ctx.strokeRect(x, y, size - 1, size - 1);
          }
          if (slice.pivot) {
            const cx = ox + (slice.bounds.x + slice.pivot.x) * z;
            const cy = oy + (slice.bounds.y + slice.pivot.y) * z;
            const arm = 9 * dpr;
            ctx.lineWidth = 2 * line;
            ctx.beginPath();
            ctx.moveTo(cx - arm, cy);
            ctx.lineTo(cx + arm, cy);
            ctx.moveTo(cx, cy - arm);
            ctx.lineTo(cx, cy + arm);
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(cx, cy, 4 * dpr, 0, Math.PI * 2);
            ctx.fillStyle = '#fff';
            ctx.fill();
            ctx.stroke();
          }
        }
        if (draft) {
          const r = box(draft);
          ctx.setLineDash([4 * dpr, 3 * dpr]);
          ctx.lineWidth = line;
          ctx.strokeStyle =
            getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() ||
            '#5b8cff';
          ctx.strokeRect(r.x, r.y, r.w, r.h);
        }
        ctx.restore();
      }

      const hoverSelection =
        SELECTION_TOOLS.has(s.tool) &&
        s.cursor &&
        s.selection &&
        selectionContains(s.selection, s.cursor.x, s.cursor.y);

      // Brush footprint under the cursor.
      if (
        s.cursor &&
        !s.panning &&
        !s.transform &&
        gesture?.kind !== 'pan' &&
        !SELECTION_TOOLS.has(s.tool)
      ) {
        const pointTool = s.tool === 'fill' || s.tool === 'picker';
        const custom = pointTool ? null : s.customBrush;
        const bw = custom ? custom.width : pointTool ? 1 : s.brushSize;
        const bh = custom ? custom.height : bw;
        const [sx, sy] = custom
          ? brushOrigin(custom)
          : [Math.floor((bw - 1) / 2), Math.floor((bh - 1) / 2)];
        const left = ox + (s.cursor.x - sx) * z;
        const top = oy + (s.cursor.y - sy) * z;
        if (custom && s.tool !== 'eraser' && s.tool !== 'shade') {
          // Ghost of the brush, in its own colors or in the current color.
          if (
            custom !== brushSource ||
            s.brushMode !== brushModeShown ||
            s.primary !== brushColorShown
          ) {
            brushSource = custom;
            brushModeShown = s.brushMode;
            brushColorShown = s.primary;
            brushCanvas.width = custom.width;
            brushCanvas.height = custom.height;
            const img = new ImageData(custom.width, custom.height);
            const out = new Uint32Array(img.data.buffer);
            custom.pixels.forEach((c, i) => {
              out[i] = c >>> 24 === 0 ? 0 : brushPixelColor(s.brushMode, c, s.primary);
            });
            brushCanvas.getContext('2d')!.putImageData(img, 0, 0);
          }
          ctx.save();
          ctx.globalAlpha = 0.6;
          ctx.drawImage(brushCanvas, left, top, custom.width * z, custom.height * z);
          ctx.restore();
        }
        const bx = Math.round(left) + 0.5;
        const by = Math.round(top) + 0.5;
        const bws = Math.round(bw * z) - 1;
        const bhs = Math.round(bh * z) - 1;
        ctx.lineWidth = 1;
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.75)';
        ctx.strokeRect(bx - 1, by - 1, bws + 2, bhs + 2);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
        ctx.strokeRect(bx, by, bws, bhs);
      }

      // An open tween: the start box, each in-between's outline and the path
      // between them (the end box is the transform box itself).
      if (s.tween && s.transform) {
        const tw = s.tween;
        const tr = s.transform;
        const from = { cx: tw.from.cx, cy: tw.from.cy, angle: 0, scaleX: 1, scaleY: 1 };
        const to = {
          cx: tr.box.cx,
          cy: tr.box.cy,
          angle: tr.angle,
          scaleX: tr.scaleX,
          scaleY: tr.scaleY,
        };
        const steps = tweenPlacements(from, to, tw.end - tw.start, tw.easing);
        const outline = (p: typeof from) => {
          const w = tw.from.width * p.scaleX;
          const h = tw.from.height * p.scaleY;
          const a = (p.angle * Math.PI) / 180;
          const cos = Math.cos(a);
          const sin = Math.sin(a);
          ctx.beginPath();
          [
            [-1, -1],
            [1, -1],
            [1, 1],
            [-1, 1],
          ].forEach(([sx, sy], i) => {
            const lx = (sx * w) / 2;
            const ly = (sy * h) / 2;
            const x = ox + (p.cx + lx * cos - ly * sin) * z;
            const y = oy + (p.cy + lx * sin + ly * cos) * z;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          });
          ctx.closePath();
          ctx.stroke();
        };
        ctx.save();
        ctx.lineWidth = Math.max(1, Math.floor(dpr));
        ctx.strokeStyle = 'rgba(140, 142, 160, 0.9)';
        outline(from);
        ctx.setLineDash([4 * dpr, 3 * dpr]);
        ctx.strokeStyle = 'rgba(91, 140, 255, 0.5)';
        steps.slice(0, -1).forEach(outline);
        ctx.beginPath();
        [from, ...steps].forEach((p, i) => {
          const x = ox + p.cx * z;
          const y = oy + p.cy * z;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = 'rgba(91, 140, 255, 0.95)';
        for (const p of steps.slice(0, -1)) {
          ctx.beginPath();
          ctx.arc(ox + p.cx * z, oy + p.cy * z, 2.5 * dpr, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      // The open text box (text tool): its outline and the caret.
      if (s.text) {
        const t = s.text;
        const line = Math.max(1, Math.floor(dpr));
        ctx.save();
        ctx.setLineDash([4 * dpr, 3 * dpr]);
        ctx.lineWidth = line;
        ctx.strokeStyle = 'rgba(91, 140, 255, 0.95)';
        ctx.strokeRect(
          Math.round(ox + (t.x - 1) * z) + 0.5,
          Math.round(oy + (t.y - 1) * z) + 0.5,
          Math.round((t.width + 2) * z) - 1,
          Math.round((t.height + 2) * z) - 1,
        );
        ctx.setLineDash([]);
        ctx.fillStyle = 'rgba(91, 140, 255, 0.95)';
        ctx.fillRect(
          Math.round(ox + (t.x + t.caretX) * z - line),
          Math.round(oy + (t.y + t.caretY) * z),
          Math.max(2, Math.round(1.5 * dpr)),
          Math.round(t.caretHeight * z),
        );
        ctx.restore();
      }

      const overText =
        s.text &&
        s.cursor &&
        s.cursor.x >= s.text.x - 1 &&
        s.cursor.x <= s.text.x + s.text.width &&
        s.cursor.y >= s.text.y - 1 &&
        s.cursor.y <= s.text.y + s.text.height;
      canvas.style.cursor =
        gesture?.kind === 'textMove' || (s.tool === 'text' && overText)
          ? 'move'
          : s.tool === 'text'
            ? 'text'
            : gesture?.kind === 'pan'
              ? 'grabbing'
              : s.panning
                ? 'grab'
                : gesture?.kind === 'transform'
                  ? transformCursor(gesture.hit, gesture.start)
                  : s.transform
                    ? transformCursor(hover, s.transform.box)
                    : gesture?.kind === 'slice'
                      ? gesture.part === 'pivot'
                        ? 'grabbing'
                        : SLICE_CURSORS[gesture.part]
                      : s.tool === 'slice' && sliceHover
                        ? SLICE_CURSORS[sliceHover.part]
                        : hoverSelection
                          ? 'move'
                          : 'crosshair';
    };

    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(draw);
    };

    const resize = () => {
      const rect = host.getBoundingClientRect();
      const nextDpr = window.devicePixelRatio || 1;
      dpr = nextDpr;
      canvas.width = Math.round(rect.width * dpr);
      canvas.height = Math.round(rect.height * dpr);
      editor.setViewport(rect.width, rect.height);
      if (!fitted && rect.width > 0) {
        fitted = true;
        editor.zoomToFit();
      }
      schedule();
    };

    const locate = (e: PointerEvent | WheelEvent) => {
      const rect = canvas.getBoundingClientRect();
      const s = editor.getState();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      return {
        sx,
        sy,
        x: Math.floor((sx - s.panX) / s.zoom),
        y: Math.floor((sy - s.panY) / s.zoom),
      };
    };

    /** The pointer in sprite pixels, fractions kept (for the transform handles). */
    const spritePoint = (e: PointerEvent) => {
      const { sx, sy } = locate(e);
      const s = editor.getState();
      return { x: (sx - s.panX) / s.zoom, y: (sy - s.panY) / s.zoom };
    };

    const hitTransform = (e: PointerEvent): TransformHit | null => {
      const s = editor.getState();
      if (!s.transform) return null;
      const p = spritePoint(e);
      return hitTest(s.transform.box, p.x, p.y, {
        handle: HANDLE_HIT_PX / s.zoom,
        rotate: ROTATE_REACH_PX / s.zoom,
        knob: KNOB_PX / s.zoom,
      });
    };

    const hitSliceAt = (e: PointerEvent): SliceHit | null => {
      const s = editor.getState();
      if (s.tool !== 'slice' || s.transform) return null;
      const p = spritePoint(e);
      return hitSlice(s.slices, s.activeSliceId, p.x, p.y, HANDLE_HIT_PX / s.zoom);
    };

    /** Previews the transform drag so far: nearest neighbor while dragging, RotSprite on release. */
    const dragTransform = (g: TransformGesture, quality: 'fast' | 'best') => {
      const s = editor.getState();
      const t = s.transform;
      if (!t) return;
      const { hit, start } = g;
      if (hit.kind === 'move') {
        // Whole pixels, so the art never lands between them.
        const cx = start.cx + Math.round(g.x - g.x0);
        const cy = start.cy + Math.round(g.y - g.y0);
        editor.setTransform({ cx, cy }, quality);
      } else if (hit.kind === 'rotate') {
        editor.setTransform({ angle: dragAngle(start, g.x0, g.y0, g.x, g.y, g.shift) }, quality);
      } else {
        // Corners follow Keep proportions, which Shift flips while held. Edges
        // scale one side unless Shift is held.
        const corner = hit.handle.length === 2;
        const keep = corner ? s.transformKeep !== g.shift : g.shift;
        const b = scaleBox(start, hit.handle, g.x, g.y, { keep, fromCenter: g.alt });
        editor.setTransform(
          {
            cx: b.cx,
            cy: b.cy,
            scaleX: b.width / t.sourceWidth,
            scaleY: b.height / t.sourceHeight,
          },
          quality,
        );
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      if (gesture) return;
      const p = locate(e);
      canvas.setPointerCapture(e.pointerId);
      if (e.button === 1 || (e.button === 0 && editor.getState().panning)) {
        gesture = { kind: 'pan', pointerId: e.pointerId, lastX: e.clientX, lastY: e.clientY };
        schedule();
        return;
      }
      const transform = editor.getState().transform;
      if (transform) {
        if (e.button !== 0) return;
        const hit = hitTransform(e);
        // A click away from the box applies the transform.
        if (!hit) {
          editor.applyTransform();
          return;
        }
        const { x, y } = spritePoint(e);
        gesture = {
          kind: 'transform',
          pointerId: e.pointerId,
          hit,
          start: transform.box,
          x0: x,
          y0: y,
          x,
          y,
          shift: e.shiftKey,
          alt: e.altKey,
        };
        schedule();
        return;
      }
      if (editor.getState().tool === 'slice' && !e.altKey) {
        if (e.button !== 0) return;
        const s = editor.getState();
        const hit = hitSliceAt(e);
        const start = hit && s.slices.find((sl) => sl.id === hit.id);
        if (hit && start) {
          editor.setActiveSlice(hit.id);
          const { x, y } = spritePoint(e);
          gesture = {
            kind: 'slice',
            pointerId: e.pointerId,
            id: hit.id,
            part: hit.part,
            start,
            x0: x,
            y0: y,
            key: `slice-drag-${++sliceDrags}`,
          };
        } else {
          gesture = { kind: 'sliceNew', pointerId: e.pointerId, ax: p.x, ay: p.y, rect: null };
        }
        schedule();
        return;
      }
      if (editor.getState().tool === 'text') {
        if (e.button !== 0) return;
        const t = editor.getState().text;
        const focus = () => setTimeout(() => textRef.current?.focus());
        if (t) {
          // Drag the box from inside it; a click outside applies the text.
          const inside =
            p.x >= t.x - 1 && p.x <= t.x + t.width && p.y >= t.y - 1 && p.y <= t.y + t.height;
          if (inside) {
            gesture = { kind: 'textMove', pointerId: e.pointerId, dx: p.x - t.x, dy: p.y - t.y };
            focus();
          } else {
            editor.commitText();
          }
          return;
        }
        if (editor.beginText(p.x, p.y)) focus();
        return;
      }
      if (e.button !== 0 && e.button !== 2) return;
      const current = editor.getState().tool;
      // Alt picks a color, except with the tile brush (where it picks a tile).
      const tool = e.altKey && current !== 'tile' ? TOOL_BY_ID.picker : TOOL_BY_ID[current];
      gesture = { kind: 'tool', pointerId: e.pointerId, tool, button: e.button };
      tool.down(editor, { x: p.x, y: p.y, button: e.button, ...modifiers(e) });
    };

    const onPointerMove = (e: PointerEvent) => {
      const p = locate(e);
      editor.setCursor({ x: p.x, y: p.y });
      if (!gesture) {
        const next = hitTransform(e);
        if (hitKey(next) !== hitKey(hover)) schedule();
        hover = next;
        const sliceNext = hitSliceAt(e);
        if (sliceNext?.part !== sliceHover?.part || sliceNext?.id !== sliceHover?.id) schedule();
        sliceHover = sliceNext;
      }
      if (!gesture || gesture.pointerId !== e.pointerId) return;
      if (gesture.kind === 'transform') {
        Object.assign(gesture, spritePoint(e), { shift: e.shiftKey, alt: e.altKey });
        dragTransform(gesture, 'fast');
      } else if (gesture.kind === 'slice') {
        const { x, y } = spritePoint(e);
        const { id: _id, ...next } = dragSlice(
          gesture.start,
          gesture.part,
          Math.round(x - gesture.x0),
          Math.round(y - gesture.y0),
        );
        void _id;
        editor.updateSlice(gesture.id, next, gesture.key);
      } else if (gesture.kind === 'sliceNew') {
        if (gesture.rect || p.x !== gesture.ax || p.y !== gesture.ay) {
          gesture.rect = sliceRectFrom(gesture.ax, gesture.ay, p.x, p.y);
          schedule();
        }
      } else if (gesture.kind === 'textMove') {
        editor.moveText(p.x - gesture.dx, p.y - gesture.dy);
      } else if (gesture.kind === 'pan') {
        const s = editor.getState();
        editor.setPan(s.panX + e.clientX - gesture.lastX, s.panY + e.clientY - gesture.lastY);
        gesture.lastX = e.clientX;
        gesture.lastY = e.clientY;
      } else {
        gesture.tool.move(editor, { x: p.x, y: p.y, button: gesture.button, ...modifiers(e) });
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (!gesture || gesture.pointerId !== e.pointerId) return;
      if (gesture.kind === 'tool') {
        const p = locate(e);
        gesture.tool.up(editor, { x: p.x, y: p.y, button: gesture.button, ...modifiers(e) });
      } else if (gesture.kind === 'transform') {
        const g = gesture;
        if (g.x !== g.x0 || g.y !== g.y0) dragTransform(g, 'best');
      } else if (gesture.kind === 'slice') {
        editor.sealHistory();
      } else if (gesture.kind === 'sliceNew') {
        // A plain click on empty canvas picks nothing.
        if (gesture.rect) editor.addSlice(gesture.rect);
        else editor.setActiveSlice(null);
      }
      gesture = null;
      schedule();
    };

    // Shift and Alt change a transform drag even while the pointer stands still.
    const onModifierKey = (e: KeyboardEvent) => {
      if (gesture?.kind !== 'transform' || (e.key !== 'Shift' && e.key !== 'Alt')) return;
      e.preventDefault();
      gesture.shift = e.shiftKey;
      gesture.alt = e.altKey;
      dragTransform(gesture, 'fast');
    };

    const onPointerLeave = () => {
      if (!gesture) editor.setCursor(null);
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.shiftKey && !e.ctrlKey) {
        const s = editor.getState();
        editor.setPan(s.panX - (e.deltaY || e.deltaX), s.panY);
        return;
      }
      const delta = e.deltaMode === 1 ? e.deltaY * 20 : e.deltaY;
      wheelAccum += delta;
      if (Math.abs(wheelAccum) < WHEEL_STEP) return;
      const p = locate(e);
      editor.zoomStep(wheelAccum < 0 ? 1 : -1, p.sx, p.sy);
      wheelAccum = 0;
    };

    const onContextMenu = (e: Event) => e.preventDefault();

    const observer = new ResizeObserver(resize);
    observer.observe(host);
    const unsubscribe = editor.subscribe(schedule);
    const unsubscribeSettings = subscribeSettings(schedule);
    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointercancel', onPointerUp);
    canvas.addEventListener('pointerleave', onPointerLeave);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('contextmenu', onContextMenu);
    window.addEventListener('keydown', onModifierKey);
    window.addEventListener('keyup', onModifierKey);
    resize();

    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(antsTimer);
      observer.disconnect();
      unsubscribe();
      unsubscribeSettings();
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerUp);
      canvas.removeEventListener('pointerleave', onPointerLeave);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('contextmenu', onContextMenu);
      window.removeEventListener('keydown', onModifierKey);
      window.removeEventListener('keyup', onModifierKey);
    };
  }, [editor]);

  return (
    <div className="viewport" ref={hostRef}>
      <canvas ref={canvasRef} aria-label="Sprite canvas" />
      <TextField inputRef={textRef} />
    </div>
  );
}

/**
 * The text tool's hidden text field: it takes the typing (with the system's
 * keyboard handling, IME and undo) while the canvas shows the text. It sits
 * at the caret so input method popups appear there.
 */
function TextField({ inputRef }: { inputRef: RefObject<HTMLTextAreaElement | null> }) {
  const editor = useEditor();
  const s = useEditorState((s) => ({ text: s.text, zoom: s.zoom, panX: s.panX, panY: s.panY }));
  const t = s.text;
  if (!t) return null;
  const sync = (el: HTMLTextAreaElement) => editor.editText(el.value, el.selectionStart);
  return (
    <textarea
      ref={inputRef}
      className="text-sink"
      aria-label="Text"
      spellCheck={false}
      autoFocus
      value={t.value}
      style={{
        left: s.panX + (t.x + t.caretX) * s.zoom,
        top: s.panY + (t.y + t.caretY) * s.zoom,
      }}
      onChange={(e) => sync(e.currentTarget)}
      onSelect={(e) => sync(e.currentTarget)}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          editor.cancelText();
        } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          editor.commitText();
        }
      }}
    />
  );
}
