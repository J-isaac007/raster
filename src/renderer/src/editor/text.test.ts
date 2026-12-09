import { describe, expect, it } from 'vitest';
import { rgba } from '@core/color';
import { RED, setup } from './testing';

const ink = (ed: ReturnType<typeof setup>['ed']) =>
  ed.activeLayer.pixels.filter((c) => c !== 0).length;

describe('Editor text', () => {
  it('draws text live and applies it as one undo step', () => {
    const { ed, px } = setup(32, 16);
    ed.setTool('text');
    expect(ed.beginText(1, 1)).toBe(true);
    ed.editText('Hi');
    expect(ed.getState().text).toMatchObject({ value: 'Hi', caret: 2, width: 7, height: 9 });
    expect(px(1, 1)).toBe(RED); // H's top-left
    const drawn = ink(ed);
    expect(drawn).toBeGreaterThan(0);
    expect(ed.getState().undoLabel).toBeUndefined();
    ed.commitText();
    expect(ed.getState().text).toBeNull();
    expect(ed.getState().undoLabel).toBe('Text');
    expect(ink(ed)).toBe(drawn);
    ed.undo();
    expect(ink(ed)).toBe(0);
  });

  it('moves the box, follows the caret and the primary color', () => {
    const { ed, px } = setup(32, 16);
    ed.beginText(0, 0);
    ed.editText('ab\nc', 4);
    expect(ed.getState().text).toMatchObject({ caretX: 4, caretY: 10 });
    ed.moveText(5, 2);
    expect(px(0, 0)).toBe(0);
    ed.setPrimary(rgba(0, 0, 255));
    expect(ed.activeLayer.pixels.some((c) => c === rgba(0, 0, 255))).toBe(true);
    expect(ed.activeLayer.pixels.some((c) => c === RED)).toBe(false);
  });

  it('cancels, and closes an empty box without an undo step', () => {
    const { ed } = setup(16, 16);
    ed.beginText(0, 0);
    ed.editText('X');
    ed.cancelText();
    expect(ink(ed)).toBe(0);
    ed.beginText(0, 0);
    ed.editText('   ');
    ed.commitText();
    expect(ed.getState().text).toBeNull();
    expect(ed.getState().undoLabel).toBeUndefined();
  });

  it('applies the text before other changes, like switching tools or frames', () => {
    const { ed } = setup(16, 16);
    ed.addFrame();
    ed.setFrame(0);
    ed.setTool('text');
    ed.beginText(0, 0);
    ed.editText('A');
    ed.setTool('pencil');
    expect(ed.getState().text).toBeNull();
    expect(ed.getState().undoLabel).toBe('Text');
    ed.setTool('text');
    ed.beginText(0, 0);
    ed.editText('B');
    ed.setFrame(1);
    expect(ed.getState().text).toBeNull();
    expect(ed.getState().frame).toBe(1);
  });

  it('stays inside the selection and changes font, size and alignment live', () => {
    const { ed } = setup(32, 16);
    ed.select({ x: 0, y: 0, width: 3, height: 16 });
    ed.beginText(0, 0);
    ed.editText('MM');
    expect(ed.activeLayer.pixels.some((c, i) => c !== 0 && i % 32 >= 3)).toBe(false);
    ed.deselect();
    ed.cancelText();

    ed.beginText(0, 0);
    ed.editText('A');
    const small = ink(ed);
    ed.setTextOptions({ scale: 2 });
    expect(ink(ed)).toBe(small * 4);
    ed.setTextFont('mini');
    expect(ed.getState().textOptions.font).toBe('mini');
    expect(ed.getState().text?.height).toBe(10); // 5 rows at 2×
  });

  it("won't open a box on a locked layer", () => {
    const { ed } = setup(8, 8);
    ed.updateLayer(ed.activeLayer.id, { locked: true });
    expect(ed.beginText(0, 0)).toBe(false);
    expect(ed.getState().text).toBeNull();
  });
});
