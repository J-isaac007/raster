import { DITHER_LEVELS, type BrushMode, type CustomBrush } from '@core/brush';
import { rgba, TRANSPARENT, type BlendMode, type Color } from '@core/color';
import type { GradientKind } from '@core/gradient';
import { DEFAULT_PALETTE } from '@core/palette';
import type { Selection } from '@core/raster';
import { DEFAULT_FRAME_MS, type Group, type Layer, type Sprite } from '@core/sprite';
import type { Slice } from '@core/slices';
import type { Easing } from '@core/easing';
import type { TextAlign } from '@core/fonts';
import type { Tag } from '@core/tags';
import type { Tileset } from '@core/tilemap';
import type { TransformBox } from '@core/transformBox';

export type ToolId =
  | 'select'
  | 'lasso'
  | 'wand'
  | 'pencil'
  | 'eraser'
  | 'shade'
  | 'fill'
  | 'line'
  | 'rect'
  | 'ellipse'
  | 'polygon'
  | 'gradient'
  | 'picker'
  | 'slice'
  | 'tile'
  | 'text';

/** Which axes the canvas repeats on, for drawing seamless tiles. */
export type TileMode = 'off' | 'x' | 'y' | 'both';

export interface ReferenceSettings {
  /** 0..1 */
  opacity: number;
  /** Draw above the art (for tracing) instead of below it. */
  above: boolean;
  visible: boolean;
}

export interface LayerInfo {
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
  opacity: number;
  blendMode: BlendMode;
  /** Shown while drawing, left out of exports. */
  reference: boolean;
  groupId: string | null;
  /** A tilemap layer's tileset, or null for a pixel layer. */
  tilesetId: string | null;
}

/** The text tool's settings. */
export interface TextOptionsState {
  /** A built-in font id ("mini", "classic") or "user:<library id>". */
  font: string;
  /** Pixel scale for the built-in fonts, 1–4. */
  scale: number;
  /** Pixel size for fonts loaded from files. */
  size: number;
  /** Extra pixels between letters (can be negative). */
  spacing: number;
  /** Extra pixels between lines. */
  lineSpacing: number;
  align: TextAlign;
}

/** The open text box (text tool), as the canvas and the hidden text field show it. */
export interface TextBoxInfo {
  /** Top-left corner, in sprite pixels. */
  x: number;
  y: number;
  value: string;
  /** Caret position, an index into `value`. */
  caret: number;
  /** The box and the caret, relative to (x, y). */
  width: number;
  height: number;
  caretX: number;
  caretY: number;
  caretHeight: number;
}

/** An open tween (Frame › Tween…): the free transform's box sets where it ends. */
export interface TweenInfo {
  /** The frame the selection starts on (left as it is). */
  start: number;
  /** The frame it ends on; frames past the last one are added. */
  end: number;
  easing: Easing;
  /** Clear the selection's original pixels on the frames drawn on. */
  clearOriginal: boolean;
  /** The selection's center and size on the start frame. */
  from: { cx: number; cy: number; width: number; height: number };
}

/** A tileset as the UI lists it (tile pixels: read `Editor.sprite.tilesets`). */
export interface TilesetInfo {
  id: string;
  name: string;
  tileWidth: number;
  tileHeight: number;
  /** Number of tiles. */
  count: number;
}

export interface TimelineSelection {
  layerIds: string[];
  /** First and last frame, inclusive. */
  frames: [number, number];
}

export interface GroupInfo {
  id: string;
  name: string;
  parentId: string | null;
  visible: boolean;
  opacity: number;
  blendMode: BlendMode;
  collapsed: boolean;
}

/** A free transform in progress (Edit › Transform), as the canvas and chrome show it. */
export interface FreeTransformInfo {
  /** Clockwise, in degrees. */
  angle: number;
  /** 1 = unchanged. */
  scaleX: number;
  scaleY: number;
  /** Size of the pixels being transformed, before any change. */
  sourceWidth: number;
  sourceHeight: number;
  /** The handles' box around the result, in sprite pixels. Its size is the scaled size. */
  box: TransformBox;
}

/** Immutable UI state. A new object is created on every change. */
export interface EditorState {
  width: number;
  height: number;
  layers: LayerInfo[];
  groups: GroupInfo[];
  /** The layer drawing goes to. */
  activeLayerId: string;
  /** A group picked in the layer list (its properties show); null when a layer is. */
  activeGroupId: string | null;
  /**
   * Cels or frames picked in the timeline. `layerIds` lists layers top first;
   * empty means whole frames. Not undoable; null when nothing is picked.
   */
  timelineSelection: TimelineSelection | null;
  tool: ToolId;
  primary: Color;
  secondary: Color;
  palette: Color[];
  /** Indexed color mode: pixels and drawing colors always come from the palette. */
  indexed: boolean;
  /**
   * Colors recently committed as a drawing color, newest first, at most
   * `MAX_RECENT_COLORS`. Saved with the document; changing them alone doesn't
   * make it dirty.
   */
  recentColors: Color[];
  brushSize: number;
  /** A brush made from a selection; replaces the square brush while set. */
  customBrush: CustomBrush | null;
  /** How a custom brush paints: its own colors, or the current color in its shape. */
  brushMode: BrushMode;
  shapeFilled: boolean;
  /** Corner radius of the rectangle tool, 0..MAX_SHAPE_RADIUS. */
  shapeRadius: number;
  /** Sides of the polygon tool, MIN_POLYGON_SIDES..MAX_POLYGON_SIDES. */
  polygonSides: number;
  gradientKind: GradientKind;
  fillContiguous: boolean;
  /** The magic wand selects only pixels connected to the one clicked. */
  wandContiguous: boolean;
  mirrorX: boolean;
  mirrorY: boolean;
  /** Freehand strokes drop L-shaped corners (1px brush only). */
  pixelPerfect: boolean;
  /** Ordered-dither coverage, 1..DITHER_LEVELS. DITHER_LEVELS paints solid. */
  dither: number;
  tileMode: TileMode;
  /** Size of the tile grid in pixels (e.g. 16×16 for a tileset). */
  tileGrid: { width: number; height: number };
  showTileGrid: boolean;
  /** Reference image overlay settings; null when none is loaded. */
  reference: ReferenceSettings | null;
  zoom: number;
  panX: number;
  panY: number;
  showGrid: boolean;
  panning: boolean;
  cursor: { x: number; y: number } | null;
  /** Selected area in sprite pixels. Drawing tools only touch pixels inside it. */
  selection: Selection | null;
  /** The document's slices (a copy; edit through the editor). */
  slices: Slice[];
  /** The slice picked with the slice tool, or null. */
  activeSliceId: string | null;
  /** Draw slice outlines on the canvas. */
  showSlices: boolean;
  /** The sprite's tilesets. */
  tilesets: TilesetInfo[];
  /**
   * What the tile brush places: a tile index in the active layer's tileset
   * (-1 for none) and Tiled-style flip bits (see core/tilemap.ts).
   */
  tileBrush: { tile: number; flags: number };
  /** The open tween, or null. */
  tween: TweenInfo | null;
  /** The open text box, or null. */
  text: TextBoxInfo | null;
  textOptions: TextOptionsState;
  /** The free transform in progress, or null. */
  transform: FreeTransformInfo | null;
  /** The Adjust menu item being previewed (e.g. "Hue/Saturation"), or null. */
  adjusting: string | null;
  /** Transform handles and fields keep the width-to-height ratio (Shift flips it while dragging). */
  transformKeep: boolean;
  /** Index of the frame being viewed and edited. */
  frame: number;
  /** Frame durations in ms, one per frame. */
  frames: number[];
  /** Named frame ranges (animation loops). */
  tags: Tag[];
  playing: boolean;
  onionSkin: boolean;
  undoLabel?: string;
  redoLabel?: string;
  fileName: string;
  dirty: boolean;
  message: string | null;
  /** Bumps whenever pixel data changes. */
  revision: number;
  /** Bumps whenever the document is replaced (new sprite, file opened). */
  documentId: number;
}

/** The on/off and mode settings `Editor.setOption` changes. */
export type EditorOptions = Pick<
  EditorState,
  | 'shapeFilled'
  | 'shapeRadius'
  | 'polygonSides'
  | 'gradientKind'
  | 'fillContiguous'
  | 'wandContiguous'
  | 'mirrorX'
  | 'mirrorY'
  | 'showGrid'
  | 'showSlices'
  | 'pixelPerfect'
  | 'dither'
  | 'brushMode'
  | 'tileMode'
  | 'showTileGrid'
  | 'transformKeep'
>;

export const ZOOM_STEPS = [0.25, 0.5, 1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64];
export const MAX_BRUSH = 32;
export const MAX_SHAPE_RADIUS = 16;
export const MIN_POLYGON_SIDES = 3;
export const MAX_POLYGON_SIDES = 12;

export const clampDuration = (ms: number) =>
  Math.min(60000, Math.max(10, Math.round(ms) || DEFAULT_FRAME_MS));

export const layerInfo = (l: Layer): LayerInfo => ({
  id: l.id,
  name: l.name,
  visible: l.visible,
  locked: l.locked,
  opacity: l.opacity,
  blendMode: l.blendMode,
  reference: l.reference,
  groupId: l.groupId,
  tilesetId: l.tilesetId ?? null,
});

export const tilesetInfo = (t: Tileset): TilesetInfo => ({
  id: t.id,
  name: t.name,
  tileWidth: t.tileWidth,
  tileHeight: t.tileHeight,
  count: t.tiles.length,
});

export const groupInfo = (g: Group): GroupInfo => ({ ...g });

/** The state of a freshly opened editor showing `sprite`. */
export function initialState(sprite: Sprite): EditorState {
  return {
    width: sprite.width,
    height: sprite.height,
    layers: sprite.layers.map(layerInfo),
    groups: sprite.groups.map(groupInfo),
    activeLayerId: sprite.layers[sprite.layers.length - 1].id,
    activeGroupId: null,
    timelineSelection: null,
    tool: 'pencil',
    primary: rgba(0, 0, 0),
    secondary: TRANSPARENT,
    palette: [...DEFAULT_PALETTE],
    indexed: false,
    recentColors: [],
    brushSize: 1,
    customBrush: null,
    brushMode: 'image',
    shapeFilled: false,
    shapeRadius: 0,
    polygonSides: 5,
    gradientKind: 'linear',
    fillContiguous: true,
    wandContiguous: true,
    mirrorX: false,
    mirrorY: false,
    pixelPerfect: false,
    dither: DITHER_LEVELS,
    tileMode: 'off',
    tileGrid: { width: 16, height: 16 },
    showTileGrid: false,
    reference: null,
    zoom: 8,
    panX: 0,
    panY: 0,
    showGrid: false,
    showSlices: true,
    slices: [...sprite.slices],
    tilesets: sprite.tilesets.map(tilesetInfo),
    tileBrush: { tile: 0, flags: 0 },
    text: null,
    tween: null,
    textOptions: { font: 'classic', scale: 1, size: 16, spacing: 0, lineSpacing: 1, align: 'left' },
    activeSliceId: null,
    panning: false,
    cursor: null,
    selection: null,
    transform: null,
    adjusting: null,
    transformKeep: true,
    frame: 0,
    frames: sprite.frames.map((f) => f.duration),
    tags: sprite.tags,
    playing: false,
    onionSkin: false,
    fileName: 'untitled',
    dirty: false,
    message: null,
    documentId: 0,
    revision: 0,
  };
}
