import { BUILT_IN_FONTS, CLASSIC, layoutText, type PixelFont } from '@core/fonts';
import type { EditorCore } from './core';
import type { TextOptionsState } from './state';
import type { EditorStrokes } from './strokes';

/**
 * The text tool's open text box. While it's open the text is drawn into the
 * active layer as an ordinary stroke (so the selection clips it, indexed mode
 * snaps it, and tilemap layers write it into their tiles); applying ends the
 * stroke as one undo step and cancelling throws it away. Anything else that
 * changes the document applies the text first (see `Editor.settle`).
 */
export class EditorText {
  private font: PixelFont = CLASSIC;

  constructor(
    private readonly core: EditorCore,
    private readonly strokes: EditorStrokes,
  ) {}

  get active(): boolean {
    return this.core.getState().text !== null;
  }

  /** The font text is set in (a built-in one, or one loaded from a file). */
  get currentFont(): PixelFont {
    return this.font;
  }

  /** Picks the font: a built-in by id, or `font` for one loaded from a file. */
  setFont(id: string, font?: PixelFont): void {
    const next = font ?? BUILT_IN_FONTS.find((f) => f.id === id);
    if (!next) return;
    this.font = next;
    this.setOptions({ font: id });
  }

  setOptions(patch: Partial<TextOptionsState>): void {
    this.core.set({ textOptions: { ...this.core.getState().textOptions, ...patch } });
    this.render();
  }

  /** Opens a text box with its top-left corner at (x, y). False if the layer can't be edited. */
  begin(x: number, y: number): boolean {
    this.core.settle();
    if (!this.strokes.beginStroke()) return false;
    this.core.set({
      text: {
        x,
        y,
        value: '',
        caret: 0,
        width: 1,
        height: 1,
        caretX: 0,
        caretY: 0,
        caretHeight: 1,
      },
    });
    this.render();
    return true;
  }

  /** Replaces the text and puts the caret at `caret` (an index into it). */
  edit(value: string, caret = value.length): void {
    const t = this.core.getState().text;
    if (!t) return;
    this.core.stage({ text: { ...t, value, caret: Math.max(0, Math.min(value.length, caret)) } });
    this.render();
  }

  moveTo(x: number, y: number): void {
    const t = this.core.getState().text;
    if (!t || (t.x === x && t.y === y)) return;
    this.core.stage({ text: { ...t, x, y } });
    this.render();
  }

  /** Draws the text into the layer (over the pixels from before the box opened). */
  render(): void {
    const s = this.core.getState();
    const t = s.text;
    if (!t) return;
    const o = s.textOptions;
    const builtIn = BUILT_IN_FONTS.includes(this.font);
    const layout = layoutText(t.value, this.font, {
      spacing: o.spacing,
      lineSpacing: o.lineSpacing,
      align: o.align,
      scale: builtIn ? o.scale : 1,
    });
    this.strokes.resetStroke();
    const { mask, maskWidth, maskHeight } = layout;
    const x0 = t.x + layout.maskLeft;
    const y0 = t.y + layout.maskTop;
    for (let y = 0; y < maskHeight; y++) {
      for (let x = 0; x < maskWidth; x++) {
        if (mask[y * maskWidth + x]) this.strokes.paint(x0 + x, y0 + y, s.primary);
      }
    }
    // The caret: the line it's on, and how many characters into that line.
    const before = t.value.slice(0, t.caret).split('\n');
    const line = layout.lines[before.length - 1] ?? layout.lines[0];
    const column = [...before[before.length - 1]].length;
    this.core.set({
      text: {
        ...t,
        width: layout.width,
        height: layout.height,
        caretX: line.carets[Math.min(column, line.carets.length - 1)],
        caretY: line.y,
        caretHeight: line.height,
      },
      revision: s.revision + 1,
    });
  }

  /** Applies the text as one undo step (an empty box just closes). */
  commit(): void {
    const t = this.core.getState().text;
    if (!t) return;
    if (!t.value.trim()) {
      this.cancel();
      return;
    }
    this.core.stage({ text: null });
    this.strokes.endStroke('Text');
    this.core.set({ text: null });
  }

  cancel(): void {
    if (!this.active) return;
    this.core.stage({ text: null });
    this.strokes.cancelStroke();
  }

  /** Forgets the box without touching the document (it's being replaced). */
  discard(): void {
    this.core.stage({ text: null });
  }
}
