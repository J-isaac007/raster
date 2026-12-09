import type { Adjustment } from '@core/adjust';
import { makeCustomBrush } from '@core/brush';
import { blend, TRANSPARENT, type Color } from '@core/color';
import { celOpacity } from '@core/cels';
import { History, type Command } from '@core/history';
import type { SelectMode } from '@core/mask';
import { getPixel, inBounds, type Selection } from '@core/raster';
import {
  composite,
  createSprite,
  showFrame,
  type CompositeOptions,
  type Layer,
  type Sprite,
  type Surface,
} from '@core/sprite';
import type { ExportPreset } from '@core/exportPreset';
import type { Project } from '@core/format';
import { groupChain } from '@core/groups';
import type { PixelFont } from '@core/fonts';
import type { Tag } from '@core/tags';
import type { Transform, TransformQuality } from '@core/transform';
import { EditorAdjust } from './adjust';
import type { EditorCore } from './core';
import { EditorFrames } from './frames';
import { EditorFreeTransform, type FreeTransformParams } from './freeTransform';
import { EditorGeometry } from './geometry';
import { EditorLayers } from './layers';
import { EditorPalette } from './palette';
import { EditorSelection } from './selection';
import { EditorSlices } from './slices';
import {
  groupInfo,
  initialState,
  layerInfo,
  MAX_BRUSH,
  tilesetInfo,
  type EditorOptions,
  type EditorState,
  type ReferenceSettings,
  type TextOptionsState,
  type TimelineSelection,
  type ToolId,
} from './state';
import { EditorStrokes } from './strokes';
import { EditorText } from './text';
import { EditorTween } from './tween';
import { EditorTilemaps, type TilesetChoice } from './tilemaps';
import { EditorView } from './view';

export type {
  EditorState,
  FreeTransformInfo,
  GroupInfo,
  LayerInfo,
  ReferenceSettings,
  TileMode,
  TextBoxInfo,
  TextOptionsState,
  TweenInfo,
  TilesetInfo,
  TimelineSelection,
  ToolId,
} from './state';
export type { TilesetChoice } from './tilemaps';
export { MAX_BRUSH, ZOOM_STEPS } from './state';
export { MAX_POLYGON_SIDES, MAX_SHAPE_RADIUS, MIN_POLYGON_SIDES } from './state';
export { MAX_TRANSFORM_SCALE, MIN_TRANSFORM_SCALE } from './freeTransform';
export type { FreeTransformParams } from './freeTransform';

type Listener = () => void;

/**
 * Owns the document, history and UI state. React reads state through
 * `subscribe`/`getState`; the canvas reads `sprite` pixels directly.
 */
export class Editor {
  sprite: Sprite;
  readonly history = new History();

  private state: EditorState;
  private listeners = new Set<Listener>();
  private messageTimer: ReturnType<typeof setTimeout> | undefined;
  /** What the modules below see of the editor. */
  private readonly core: EditorCore = this.createCore();
  private readonly view = new EditorView(this.core);
  private readonly palette = new EditorPalette(this.core);
  private readonly strokes = new EditorStrokes(this.core, this.view, this.palette);
  private readonly layers = new EditorLayers(this.core, this.strokes);
  private readonly selection = new EditorSelection(this.core, this.strokes, this.layers);
  private readonly frames = new EditorFrames(this.core);
  private readonly slices = new EditorSlices(this.core);
  private readonly tilemaps = new EditorTilemaps(this.core);
  private readonly text = new EditorText(this.core, this.strokes);
  private readonly geometry = new EditorGeometry(this.core, this.view);
  private readonly freeTransform = new EditorFreeTransform(this.core, this.selection);
  private readonly tween = new EditorTween(this.core, this.freeTransform);
  private readonly adjustments = new EditorAdjust(
    this.core,
    this.strokes,
    this.selection,
    this.palette,
  );

  constructor(sprite: Sprite = createSprite(32, 32)) {
    this.sprite = sprite;
    this.state = initialState(sprite);
    // Anything that touches the floating pixels applies an open transform first.
    // (An open tween applies as a tween.)
    this.selection.beforeEdit = () =>
      this.tween.active ? this.tween.apply() : this.freeTransform.apply();
    // Strokes on a tilemap layer show in every placement of their tiles as they go.
    this.strokes.afterTouch = (stroke) => this.tilemaps.previewStroke(stroke);
    // Every recorded change keeps tilemap pixels, cells and tiles in line.
    this.history.onPush = (cmd) => this.tilemaps.reconcile(cmd);
  }

  // ---- store plumbing -----------------------------------------------------

  subscribe = (fn: Listener): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getState = (): EditorState => this.state;

  private set(patch: Partial<EditorState>): void {
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) fn();
  }

  /** Re-syncs derived document state after any change to `sprite`. */
  private commit(patch: Partial<EditorState> = {}, pixelsChanged = true): void {
    const frameCount = this.sprite.frames.length;
    const frame = Math.min(frameCount - 1, Math.max(0, patch.frame ?? this.state.frame));
    showFrame(this.sprite, frame);
    const layers = this.sprite.layers;
    const activeLayerId = layers.some(
      (l) => l.id === (patch.activeLayerId ?? this.state.activeLayerId),
    )
      ? (patch.activeLayerId ?? this.state.activeLayerId)
      : layers[layers.length - 1].id;
    this.set({
      ...patch,
      width: this.sprite.width,
      height: this.sprite.height,
      layers: layers.map(layerInfo),
      groups: this.sprite.groups.map(groupInfo),
      slices: [...this.sprite.slices],
      tilesets: this.sprite.tilesets.map(tilesetInfo),
      activeSliceId: this.sprite.slices.some(
        (s) =>
          s.id ===
          (patch.activeSliceId !== undefined ? patch.activeSliceId : this.state.activeSliceId),
      )
        ? patch.activeSliceId !== undefined
          ? patch.activeSliceId
          : this.state.activeSliceId
        : null,
      activeLayerId,
      activeGroupId: this.sprite.groups.some(
        (g) =>
          g.id ===
          (patch.activeGroupId !== undefined ? patch.activeGroupId : this.state.activeGroupId),
      )
        ? patch.activeGroupId !== undefined
          ? patch.activeGroupId
          : this.state.activeGroupId
        : null,
      frame,
      frames: this.sprite.frames.map((f) => f.duration),
      tags: this.sprite.tags,
      undoLabel: this.history.undoLabel,
      redoLabel: this.history.redoLabel,
      revision: pixelsChanged ? this.state.revision + 1 : this.state.revision,
    });
  }

  private record(cmd: Command): void {
    this.history.push(cmd);
    this.commit({ dirty: true });
  }

  private createCore(): EditorCore {
    const sprite = () => this.sprite;
    const activeLayer = () => this.activeLayer;
    // An open adjustment preview counts as a stroke, so other edits wait for it.
    const stroking = () => this.stroking || this.adjustments.active;
    return {
      get sprite() {
        return sprite();
      },
      history: this.history,
      get activeLayer() {
        return activeLayer();
      },
      get stroking() {
        return stroking();
      },
      getState: () => this.state,
      set: (patch) => this.set(patch),
      stage: (patch) => {
        this.state = { ...this.state, ...patch };
      },
      commit: (patch, pixelsChanged) => this.commit(patch, pixelsChanged),
      record: (cmd) => this.record(cmd),
      settle: () => this.settle(),
      notify: (message) => this.notify(message),
      canEdit: (layer) => this.canEdit(layer),
    };
  }

  notify(message: string): void {
    clearTimeout(this.messageTimer);
    this.set({ message });
    this.messageTimer = setTimeout(() => this.set({ message: null }), 2500);
  }

  private canEdit(layer: Layer): boolean {
    if (!layer.visible) {
      this.notify('Layer is hidden');
      return false;
    }
    if (groupChain(this.sprite.groups, layer.groupId).some((g) => !g.visible)) {
      this.notify('Layer is in a hidden group');
      return false;
    }
    if (layer.locked) {
      this.notify('Layer is locked');
      return false;
    }
    return true;
  }

  // ---- document -----------------------------------------------------------

  get activeLayer(): Layer {
    const id = this.state.activeLayerId;
    return this.sprite.layers.find((l) => l.id === id) ?? this.sprite.layers[0];
  }

  /** Replaces the whole document. Clears history. */
  load(
    sprite: Sprite,
    options: {
      palette?: Color[];
      indexed?: boolean;
      recentColors?: Color[];
      fileName?: string;
      dirty?: boolean;
    } = {},
  ): void {
    this.text.discard();
    this.tween.discard();
    this.strokes.discard();
    this.tilemaps.discard();
    this.freeTransform.discard();
    this.adjustments.discard();
    this.selection.discard();
    this.sprite = sprite;
    this.history.clear();
    this.commit({
      selection: null,
      transform: null,
      frame: 0,
      playing: false,
      activeLayerId: sprite.layers[sprite.layers.length - 1].id,
      palette: options.palette?.length ? options.palette : this.state.palette,
      indexed: options.indexed ?? false,
      recentColors: options.recentColors ?? [],
      fileName: options.fileName ?? 'untitled',
      dirty: options.dirty ?? false,
      documentId: this.state.documentId + 1,
      cursor: null,
    });
    this.zoomToFit();
  }

  newSprite(width: number, height: number): void {
    this.load(createSprite(width, height));
  }

  /** The document as saved to a `.raster` file. */
  get project(): Project {
    return {
      sprite: this.sprite,
      palette: this.state.palette,
      indexed: this.state.indexed,
      recentColors: this.state.recentColors,
    };
  }

  /** Remembers export settings in the document (saved with it; not undoable). */
  setExportPreset(preset: ExportPreset): void {
    this.sprite.exportPreset = { ...preset };
    this.commit({ dirty: true }, false);
  }

  markSaved(fileName: string): void {
    this.set({ fileName, dirty: false });
  }

  // ---- sprite geometry (geometry.ts) ----------------------------------------

  resizeCanvas = (width: number, height: number, anchorX: number, anchorY: number) =>
    this.geometry.resizeCanvas(width, height, anchorX, anchorY);
  scaleSprite = (width: number, height: number) => this.geometry.scaleSprite(width, height);
  rotateSprite = (turns: 1 | 2 | -1) => this.geometry.rotateSprite(turns);
  cropToSelection = () => this.geometry.cropToSelection();
  trim = () => this.geometry.trim();

  // ---- strokes (strokes.ts; used by tools) ---------------------------------

  /**
   * True while a tool stroke is in progress. An open text box is a stroke
   * underneath, but doesn't count: anything that settles applies it.
   */
  get stroking(): boolean {
    return (this.strokes.stroking && !this.text.active) || this.tilemaps.stroking;
  }
  beginStroke = () => this.strokes.beginStroke();
  resetStroke = () => this.strokes.resetStroke();
  dab = (x: number, y: number, color: Color | null) => this.strokes.dab(x, y, color);
  undab = (x: number, y: number) => this.strokes.undab(x, y);
  shadeDab = (x: number, y: number, dir: 1 | -1) => this.strokes.shadeDab(x, y, dir);
  paint = (x: number, y: number, color: Color) => this.strokes.paint(x, y, color);
  fill = (x: number, y: number, color: Color | null) => this.strokes.fill(x, y, color);
  touch = () => this.strokes.touch();
  endStroke = (label: string) => this.strokes.endStroke(label);
  cancelStroke = () => this.strokes.cancelStroke();

  // ---- tilemaps (tilemaps.ts) -------------------------------------------------

  /** The active layer's tileset, if it's a tilemap layer. */
  get activeTileset() {
    return this.tilemaps.activeTileset;
  }
  beginTiles = () => this.tilemaps.beginTiles();
  stampTile = (x: number, y: number, clear?: boolean) => this.tilemaps.stampTile(x, y, clear);
  endTiles = (label: string) => this.tilemaps.endTiles(label);
  pickTile = (x: number, y: number) => this.tilemaps.pickTile(x, y);
  setBrushTile = (tile: number) => this.tilemaps.setBrushTile(tile);
  transformBrush = (kind: 'flipX' | 'flipY' | 'rotate') => this.tilemaps.transformBrush(kind);
  resetBrushFlags = () => this.tilemaps.resetBrushFlags();
  addTile = () => this.tilemaps.addTile();
  duplicateTile = (index?: number) => this.tilemaps.duplicateTile(index);
  deleteTile = (index?: number) => this.tilemaps.deleteTile(index);
  renameTileset = (id: string, name: string) => this.tilemaps.renameTileset(id, name);
  setTilesetOffset = (id: string, x: number, y: number) => this.tilemaps.setTilesetOffset(id, x, y);
  newTilemapLayer = (name: string, choice: TilesetChoice) =>
    this.tilemaps.newTilemapLayer(name, choice);
  convertToTilemap = (choice: TilesetChoice) => this.tilemaps.convertToTilemap(choice);
  convertToPixels = () => this.tilemaps.convertToPixels();

  // ---- text (text.ts) -----------------------------------------------------------

  get textActive(): boolean {
    return this.text.active;
  }
  get textFont() {
    return this.text.currentFont;
  }
  beginText = (x: number, y: number) => this.text.begin(x, y);
  editText = (value: string, caret?: number) => this.text.edit(value, caret);
  moveText = (x: number, y: number) => this.text.moveTo(x, y);
  commitText = () => this.text.commit();
  cancelText = () => this.text.cancel();
  setTextFont = (id: string, font?: PixelFont) => this.text.setFont(id, font);
  setTextOptions = (patch: Partial<TextOptionsState>) => this.text.setOptions(patch);

  // ---- history --------------------------------------------------------------

  undo(): void {
    // Undo while an adjustment previews backs out of the adjustment itself.
    if (this.adjustments.active) {
      this.adjustments.cancel();
      return;
    }
    if (this.stroking) return;
    // Undo during a transform backs out of the transform itself.
    if (this.freeTransform.active) {
      this.freeTransform.cancel();
      return;
    }
    this.settle();
    const cmd = this.history.undo();
    if (cmd) {
      this.commit({ dirty: true, frame: cmd.frame });
      this.notify(`Undo ${cmd.label}`);
    }
  }

  redo(): void {
    this.adjustments.cancel();
    if (this.stroking) return;
    this.settle();
    const cmd = this.history.redo();
    if (cmd) {
      this.commit({ dirty: true, frame: cmd.frame });
      this.notify(`Redo ${cmd.label}`);
    }
  }

  // ---- colors & tools -------------------------------------------------------

  setTool(tool: ToolId): void {
    if (this.stroking || tool === this.state.tool) return;
    this.settle();
    this.set({ tool });
  }

  /** Sets the left-click color, snapped to the palette in indexed mode. */
  setPrimary(primary: Color): void {
    this.set({ primary: this.palette.snap(primary) });
    this.text.render();
  }

  setSecondary(secondary: Color): void {
    this.set({ secondary: this.palette.snap(secondary) });
  }

  swapColors(): void {
    this.set({ primary: this.state.secondary, secondary: this.state.primary });
  }

  /** Sets the square brush size. Picking a size also drops any custom brush. */
  setBrushSize(size: number): void {
    this.set({
      brushSize: Math.min(MAX_BRUSH, Math.max(1, Math.round(size))),
      customBrush: null,
    });
  }

  /**
   * Turns the selected pixels into the brush, then deselects so strokes
   * aren't clipped to the old selection. Switches to the pencil if the
   * current tool doesn't paint with a brush.
   */
  brushFromSelection(): void {
    if (this.strokes.stroking) return;
    const pixels = this.selection.selectedPixels();
    if (!pixels) {
      this.notify('Select an area to make a brush from');
      return;
    }
    const brush = makeCustomBrush(pixels);
    if (!brush) {
      this.notify('The selection is empty');
      return;
    }
    this.selection.deselect();
    const paints = ['pencil', 'eraser', 'shade', 'line', 'rect', 'ellipse', 'polygon'];
    this.set({
      customBrush: brush,
      tool: paints.includes(this.state.tool) ? this.state.tool : 'pencil',
    });
    this.notify(`Brush set: ${brush.width}×${brush.height}`);
  }

  /** Goes back to the square brush. */
  clearCustomBrush(): void {
    if (this.state.customBrush) this.set({ customBrush: null });
  }

  setOption(patch: Partial<EditorOptions>): void {
    this.set(patch);
  }

  /**
   * Picks the visible (flattened) color under (x, y) and remembers it in the
   * recent colors. Pass `remember: false` while a pick is still being dragged.
   */
  pickColor(x: number, y: number, target: 'primary' | 'secondary', remember = true): void {
    [x, y] = this.wrap(x, y);
    if (!inBounds(this.sprite, x, y)) return;
    let color: Color = TRANSPARENT;
    for (const layer of this.sprite.layers) {
      if (layer.visible) color = blend(color, getPixel(layer, x, y), layer.opacity);
    }
    color = this.palette.snap(color);
    if (color !== this.state[target]) {
      this.set(target === 'primary' ? { primary: color } : { secondary: color });
    }
    if (remember) this.rememberColor(color);
  }

  /**
   * Adds a committed drawing color to the recent colors (newest first, no
   * repeats, at most 16). Call it when a pick or edit is finished, not on every
   * drag move. Doesn't make the document dirty.
   */
  rememberColor = (c: Color) => this.palette.rememberColor(c);

  // ---- palette & indexed color (palette.ts) ---------------------------------

  setPalette = (palette: Color[]) => this.palette.setPalette(palette);
  setPaletteColor = (index: number, color: Color) => this.palette.setPaletteColor(index, color);
  setIndexed = (indexed: boolean) => this.palette.setIndexed(indexed);
  /** Puts a ramp from `makeRamp` into the palette around `base`, as one undo step. */
  addRamp = (base: Color, ramp: Color[]) => this.palette.addRamp(base, ramp);

  // ---- layers (layers.ts) ---------------------------------------------------

  setActiveLayer = (id: string) => this.layers.setActiveLayer(id);
  addLayer = () => this.layers.addLayer();
  duplicateLayer = (id?: string) => this.layers.duplicateLayer(id);
  deleteLayer = (id?: string) => this.layers.deleteLayer(id);
  /** Moves a layer, or with `null` the picked layer or group. */
  moveLayer = (id: string | null, delta: 1 | -1) => this.layers.moveLayer(id, delta);
  mergeDown = (id?: string) => this.layers.mergeDown(id);
  updateLayer = (...args: Parameters<EditorLayers['updateLayer']>) =>
    this.layers.updateLayer(...args);
  setActiveGroup = (id: string) => this.layers.setActiveGroup(id);
  groupLayers = () => this.layers.groupLayers();
  ungroup = () => this.layers.ungroup();
  updateGroup = (...args: Parameters<EditorLayers['updateGroup']>) =>
    this.layers.updateGroup(...args);
  setCelOpacity = (layerIds: string | string[], frames: number[], opacity: number) =>
    this.layers.setCelOpacity(layerIds, frames, opacity);
  /** Opacity (0..1) of a layer's cel in `frame`. */
  celOpacity = (layerId: string, frame: number) => {
    const cel = this.sprite.layers.find((l) => l.id === layerId)?.cels[frame];
    return cel ? celOpacity(cel) : 1;
  };
  clearLayer = () => this.layers.clearLayer();
  flip = (axis: 'horizontal' | 'vertical', scope: 'layer' | 'sprite') =>
    this.layers.flip(axis, scope);

  /** Ends an in-progress merge (e.g. when an opacity drag finishes). */
  sealHistory(): void {
    this.history.seal();
  }

  // ---- selection & clipboard (selection.ts) ---------------------------------

  /** Pixels from the last copy or cut. */
  get clipboard(): Surface | null {
    return this.selection.clipboard;
  }
  set clipboard(pixels: Surface | null) {
    this.selection.clipboard = pixels;
  }
  get hasFloating(): boolean {
    return this.selection.hasFloating;
  }
  select = (sel: Selection | null, mode?: SelectMode) => this.selection.select(sel, mode);
  selectColor = (x: number, y: number, mode?: SelectMode) => {
    [x, y] = this.wrap(x, y);
    this.selection.selectColor(x, y, mode);
  };
  selectAll = () => this.selection.selectAll();
  invertSelection = () => this.selection.invert();
  deselect = () => this.selection.deselect();
  /** Applies an open text box and commits floating pixels. Runs before other document changes. */
  settle = () => {
    this.text.commit();
    this.selection.settle();
  };
  liftSelection = () => this.selection.liftSelection();
  moveFloating = (x: number, y: number) => this.selection.moveFloating(x, y);
  copy = () => this.selection.copy();
  cut = () => this.selection.cut();
  paste = (pixels: Surface | null = this.clipboard) =>
    this.selection.paste(pixels && this.palette.snapSurface(pixels));
  deleteSelection = (label?: string) => this.selection.deleteSelection(label);
  /** The selected pixels (floating ones included), or null with nothing selected. */
  selectedPixels = () => this.selection.selectedPixels();
  flipSelection = (axis: 'horizontal' | 'vertical') => this.selection.flip(axis);
  rotateSelection = (turns: 1 | 2 | -1) => this.selection.rotate(turns);
  transformSelection = (t: Transform) => this.selection.transform(t);

  // ---- free transform with handles (freeTransform.ts) -----------------------

  get transforming(): boolean {
    return this.freeTransform.active;
  }
  /**
   * Puts handles around the selection, or the active layer's content with
   * nothing selected. Switches to the Select tool, which can move the result.
   */
  beginTransform = (): boolean => {
    if (!this.freeTransform.begin()) return false;
    if (!['select', 'lasso', 'wand'].includes(this.state.tool)) this.set({ tool: 'select' });
    return true;
  };
  setTransform = (patch: Partial<FreeTransformParams>, quality?: TransformQuality) =>
    this.freeTransform.set(patch, quality);
  /** Applies the open transform (or the open tween, which uses the transform's box). */
  applyTransform = () => (this.tween.active ? this.tween.apply() : this.freeTransform.apply());
  cancelTransform = () => (this.tween.active ? this.tween.cancel() : this.freeTransform.cancel());

  // ---- tween (tween.ts) -----------------------------------------------------------

  beginTween = () => this.tween.begin();
  applyTween = () => this.tween.apply();
  cancelTween = () => this.tween.cancel();
  setTweenOptions = (patch: Parameters<EditorTween['setOptions']>[0]) =>
    this.tween.setOptions(patch);

  // ---- Adjust menu (adjust.ts) ---------------------------------------------

  /** True while an adjustment previews on the canvas. */
  get adjusting(): boolean {
    return this.adjustments.active;
  }
  /**
   * Starts previewing an adjustment on the selection, or the active layer's
   * current cel with nothing selected. False if the layer can't be edited.
   */
  beginAdjust = (kind: Adjustment['kind']) => this.adjustments.begin(kind);
  /** Shows `a` on the canvas, or the original pixels when null. */
  previewAdjust = (a: Adjustment | null) => this.adjustments.preview(a);
  /** Commits `a` as one undo step and ends the preview. */
  applyAdjust = (a: Adjustment) => this.adjustments.apply(a);
  /** Ends the preview, putting the pixels back. Leaves no undo step. */
  cancelAdjust = () => this.adjustments.cancel();
  /** Applies an adjustment at once, without a preview (Invert, Desaturate). */
  adjust = (a: Adjustment) => {
    if (this.adjustments.begin(a.kind)) this.adjustments.apply(a);
  };

  // ---- frames (frames.ts) ---------------------------------------------------

  get frameCount(): number {
    return this.frames.frameCount;
  }
  setFrame = (frame: number) => this.frames.setFrame(frame);
  nextFrame = () => this.frames.nextFrame();
  prevFrame = () => this.frames.prevFrame();
  addFrame = () => this.frames.addFrame();
  duplicateFrame = () => this.frames.duplicateFrame();
  duplicateLinkedFrame = () => this.frames.duplicateLinkedFrame();
  /** True if the active layer's current cel is shared with another frame. */
  get celLinked(): boolean {
    return this.frames.celLinked;
  }
  unlinkCel = () => this.frames.unlinkCel();
  addTag = (tag?: Partial<Tag>) => this.frames.addTag(tag);
  updateTag = (index: number, patch: Partial<Tag>) => this.frames.updateTag(index, patch);
  deleteTag = (index: number) => this.frames.deleteTag(index);
  advancePlayback = () => this.frames.advancePlayback();
  deleteFrame = () => this.frames.deleteFrame();
  moveFrame = (delta: 1 | -1) => this.frames.moveFrame(delta);
  moveFrameTo = (from: number, to: number) => this.frames.moveFrameTo(from, to);
  moveFrames = (lo: number, hi: number, slot: number, copy?: boolean) =>
    this.frames.moveFrames(lo, hi, slot, copy);
  deleteFrames = (lo: number, hi: number) => this.frames.deleteFrames(lo, hi);
  moveCels = (...args: Parameters<EditorFrames['moveCels']>) => this.frames.moveCels(...args);
  /** Picks cels or frames in the timeline (not undoable). */
  setActiveSlice = (id: string | null) => this.slices.setActiveSlice(id);
  addSlice = (...args: Parameters<EditorSlices['addSlice']>) => this.slices.addSlice(...args);
  updateSlice = (...args: Parameters<EditorSlices['updateSlice']>) =>
    this.slices.updateSlice(...args);
  deleteSlice = (id: string) => this.slices.deleteSlice(id);
  setTimelineSelection = (timelineSelection: TimelineSelection | null) =>
    this.set({ timelineSelection });
  setFrameDuration = (frame: number, ms: number) => this.frames.setFrameDuration(frame, ms);
  setAllFrameDurations = (ms: number) => this.frames.setAllFrameDurations(ms);
  setPlaying = (playing: boolean) => this.frames.setPlaying(playing);
  setOnionSkin = (onionSkin: boolean) => this.frames.setOnionSkin(onionSkin);
  flattenFrame = (frame: number, options?: CompositeOptions) =>
    this.frames.flattenFrame(frame, options);

  // ---- view & tiles (view.ts) ----------------------------------------------

  /** Screen size of the canvas viewport, in CSS pixels. */
  get viewport(): { width: number; height: number } {
    return this.view.viewport;
  }
  set viewport(viewport: { width: number; height: number }) {
    this.view.viewport = viewport;
  }
  /** A picture shown over or under the canvas to trace or compare. Not saved. */
  get referenceImage(): Surface | null {
    return this.view.referenceImage;
  }
  set referenceImage(image: Surface | null) {
    this.view.referenceImage = image;
  }
  wrap = (x: number, y: number) => this.view.wrap(x, y);
  setTileGrid = (width: number, height: number) => this.view.setTileGrid(width, height);
  setReference = (image: Surface | null) => this.view.setReference(image);
  updateReference = (patch: Partial<ReferenceSettings>) => this.view.updateReference(patch);
  setViewport = (width: number, height: number) => this.view.setViewport(width, height);
  setCursor = (cursor: { x: number; y: number } | null) => this.view.setCursor(cursor);
  setPanning = (panning: boolean) => this.view.setPanning(panning);
  setPan = (panX: number, panY: number) => this.view.setPan(panX, panY);
  setZoom = (zoom: number, sx?: number, sy?: number) => this.view.setZoom(zoom, sx, sy);
  zoomStep = (dir: 1 | -1, sx?: number, sy?: number) => this.view.zoomStep(dir, sx, sy);
  zoomToFit = () => this.view.zoomToFit();

  /** Flattened image as exported (reference layers left out). */
  flatten(): Uint32Array {
    return composite(this.sprite, undefined, { forExport: true });
  }
}
