import { newId } from '@core/sprite';
import { MAX_SLICES, SLICE_COLORS, type Slice, type SliceRect } from '@core/slices';
import type { EditorCore } from './core';

/** Slices: adding, changing and removing them, all undoable. */
export class EditorSlices {
  constructor(private readonly core: EditorCore) {}

  setActiveSlice(id: string | null): void {
    if (id === this.core.getState().activeSliceId) return;
    this.core.set({ activeSliceId: id });
  }

  /** Adds a slice and picks it. Returns its id, or null if there are too many. */
  addSlice(bounds: SliceRect, name?: string): string | null {
    const { core } = this;
    const slices = core.sprite.slices;
    if (slices.length >= MAX_SLICES) {
      core.notify(`A sprite can have up to ${MAX_SLICES} slices`);
      return null;
    }
    core.settle();
    const slice: Slice = {
      id: newId(),
      name: name ?? `Slice ${slices.length + 1}`,
      color: SLICE_COLORS[slices.length % SLICE_COLORS.length],
      bounds: { ...bounds },
      center: null,
      pivot: null,
    };
    const prev = core.getState().activeSliceId;
    slices.push(slice);
    core.history.push({
      label: 'New Slice',
      undo: () => {
        slices.splice(slices.indexOf(slice), 1);
        core.stage({ activeSliceId: prev });
      },
      redo: () => {
        slices.push(slice);
        core.stage({ activeSliceId: slice.id });
      },
    });
    core.commit({ activeSliceId: slice.id, dirty: true }, false);
    return slice.id;
  }

  /**
   * Replaces a slice with an edited copy. Calls with the same `mergeKey`
   * (one drag) merge into one undo step.
   */
  updateSlice(id: string, next: Omit<Slice, 'id'>, mergeKey?: string): void {
    const { core } = this;
    const slices = core.sprite.slices;
    const i = slices.findIndex((s) => s.id === id);
    if (i < 0) return;
    const before = slices[i];
    const after: Slice = { ...next, id };
    if (JSON.stringify(before) === JSON.stringify(after)) return;
    const swap = (to: Slice) => {
      const at = slices.findIndex((s) => s.id === id);
      if (at >= 0) slices[at] = to;
    };
    swap(after);
    core.record({
      label: 'Edit Slice',
      mergeKey,
      undo: () => swap(before),
      redo: () => swap(after),
    });
  }

  deleteSlice(id: string): void {
    const { core } = this;
    const slices = core.sprite.slices;
    const i = slices.findIndex((s) => s.id === id);
    if (i < 0) return;
    core.settle();
    const [slice] = slices.splice(i, 1);
    core.history.push({
      label: 'Delete Slice',
      undo: () => {
        slices.splice(i, 0, slice);
        core.stage({ activeSliceId: slice.id });
      },
      redo: () => {
        slices.splice(slices.indexOf(slice), 1);
        core.stage({ activeSliceId: null });
      },
    });
    core.commit({ activeSliceId: null, dirty: true }, false);
  }
}
