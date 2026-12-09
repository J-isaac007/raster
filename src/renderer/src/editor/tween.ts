import { copyCelProps } from '@core/cels';
import { blend } from '@core/color';
import { tweenPlacements, type Placement } from '@core/easing';
import { MAX_FRAMES } from '@core/format';
import { tagsAfterInsert } from '@core/tags';
import { transformSurface } from '@core/transform';
import type { EditorCore } from './core';
import type { EditorFreeTransform } from './freeTransform';
import type { TweenInfo } from './state';

/**
 * In-betweening (Frame › Tween…). The selection (or the layer's content)
 * opens in a free transform, whose box sets where it ends up on the end
 * frame. Applying draws it on every frame after the start, up to the end, at
 * eased in-between placements (RotSprite keeps turns crisp), adding frames
 * past the last one. The start frame stays as it was. One undo step.
 */
export class EditorTween {
  constructor(
    private readonly core: EditorCore,
    private readonly transform: EditorFreeTransform,
  ) {}

  get active(): boolean {
    return this.core.getState().tween !== null;
  }

  /** Starts a tween from the current frame. False if there's nothing to tween. */
  begin(): boolean {
    if (this.active) return true;
    const { core } = this;
    core.set({ playing: false });
    if (!this.transform.begin()) return false;
    const snap = this.transform.snapshot()!;
    const { frame } = core.getState();
    const last = core.sprite.frames.length - 1;
    core.set({
      tween: {
        start: frame,
        end: frame < last ? last : frame + 4,
        easing: 'linear',
        clearOriginal: true,
        from: {
          cx: snap.params.cx,
          cy: snap.params.cy,
          width: snap.source.width,
          height: snap.source.height,
        },
      },
    });
    return true;
  }

  /** Changes the end frame, easing or clearing. The end frame is kept after the start. */
  setOptions(patch: Partial<Pick<TweenInfo, 'end' | 'easing' | 'clearOriginal'>>): void {
    const t = this.core.getState().tween;
    if (!t) return;
    const next = { ...t, ...patch };
    const maxEnd = t.start + (MAX_FRAMES - this.core.sprite.frames.length);
    next.end = Math.max(t.start + 1, Math.min(maxEnd, Math.round(next.end) || t.start + 1));
    this.core.set({ tween: next });
  }

  cancel(): void {
    if (!this.active) return;
    this.core.set({ tween: null });
    this.transform.cancel();
  }

  apply(): void {
    const { core } = this;
    const t = core.getState().tween;
    const snap = this.transform.snapshot();
    if (!t || !snap) return;
    // Put the start frame back as it was; the tween draws on the later frames.
    core.stage({ tween: null });
    this.transform.cancel();
    const sprite = core.sprite;
    const layer = core.activeLayer;
    if (!core.canEdit(layer)) return;

    const layers = [...sprite.layers];
    const snapshot = () => ({
      frames: [...sprite.frames],
      cels: layers.map((l) => [...l.cels]),
      tags: sprite.tags,
    });
    const restore = (state: ReturnType<typeof snapshot>) => {
      sprite.frames.splice(0, sprite.frames.length, ...state.frames);
      layers.forEach((l, i) => l.cels.splice(0, l.cels.length, ...state.cels[i]));
      sprite.tags = state.tags;
    };
    const before = snapshot();

    // Frames past the last one start as copies of the start frame.
    while (sprite.frames.length <= t.end) {
      const index = sprite.frames.length;
      sprite.frames.push({ duration: sprite.frames[t.start].duration });
      for (const l of layers) {
        const copy = l.cels[t.start].slice();
        copyCelProps(l.cels[t.start], copy);
        l.cels.push(copy);
      }
      sprite.tags = tagsAfterInsert(sprite.tags, index);
    }

    const { width: W, height: H } = sprite;
    const from: Placement = { ...t.from, angle: 0, scaleX: 1, scaleY: 1 };
    const { cx, cy, angle, scaleX, scaleY } = snap.params;
    const placements = tweenPlacements(
      from,
      { cx, cy, angle, scaleX, scaleY },
      t.end - t.start,
      t.easing,
    );
    placements.forEach((p, i) => {
      const f = t.start + 1 + i;
      // Every frame drawn on gets its own cel (linked cels are unlinked).
      const cel = layer.cels[f].slice();
      copyCelProps(layer.cels[f], cel);
      layer.cels[f] = cel;
      if (t.clearOriginal) {
        const { width: w, height: h, pixels: shape } = snap.shape;
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            const px = snap.x + x;
            const py = snap.y + y;
            if (shape[y * w + x] && px >= 0 && py >= 0 && px < W && py < H) cel[py * W + px] = 0;
          }
        }
      }
      const turn = { angle: p.angle, scaleX: p.scaleX, scaleY: p.scaleY };
      const out = transformSurface(snap.source, turn, 'best');
      const shape = transformSurface(snap.shape, turn, 'best').pixels;
      const x0 = Math.round(p.cx - out.width / 2);
      const y0 = Math.round(p.cy - out.height / 2);
      for (let y = 0; y < out.height; y++) {
        const py = y0 + y;
        if (py < 0 || py >= H) continue;
        for (let x = 0; x < out.width; x++) {
          const px = x0 + x;
          const c = out.pixels[y * out.width + x];
          if (px < 0 || px >= W || !shape[y * out.width + x] || c >>> 24 === 0) continue;
          cel[py * W + px] = blend(cel[py * W + px], c);
        }
      }
    });

    const after = snapshot();
    core.history.push({
      label: 'Tween',
      undo: () => restore(before),
      redo: () => restore(after),
    });
    core.commit({ dirty: true, frame: t.start });
  }

  /** Forgets the tween (the document is being replaced). */
  discard(): void {
    this.core.stage({ tween: null });
  }
}
