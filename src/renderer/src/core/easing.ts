/**
 * In-betweening (Frame › Tween…): easing curves, and where a tweened
 * selection is on each frame between its start and end placements.
 */

export const EASINGS = ['linear', 'easeIn', 'easeOut', 'easeInOut'] as const;
export type Easing = (typeof EASINGS)[number];

export const EASING_LABELS: Record<Easing, string> = {
  linear: 'Linear',
  easeIn: 'Ease in',
  easeOut: 'Ease out',
  easeInOut: 'Ease in-out',
};

/** Progress `t` (0..1) through a cubic easing curve. */
export function ease(easing: Easing, t: number): number {
  const x = Math.min(1, Math.max(0, t));
  switch (easing) {
    case 'linear':
      return x;
    case 'easeIn':
      return x * x * x;
    case 'easeOut':
      return 1 - (1 - x) ** 3;
    case 'easeInOut':
      return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2;
  }
}

/** A placement: center in sprite pixels, clockwise angle in degrees, and scale. */
export interface Placement {
  cx: number;
  cy: number;
  angle: number;
  scaleX: number;
  scaleY: number;
}

/**
 * The placement `t` of the way from `from` to `to`. Position and angle move
 * evenly; scale grows by the same factor each step (so 1× → 4× passes 2×
 * halfway), which reads as even growth.
 */
export function placementAt(from: Placement, to: Placement, t: number): Placement {
  const lerp = (a: number, b: number) => a + (b - a) * t;
  const grow = (a: number, b: number) => a * (b / a) ** t;
  return {
    cx: lerp(from.cx, to.cx),
    cy: lerp(from.cy, to.cy),
    angle: lerp(from.angle, to.angle),
    scaleX: grow(from.scaleX, to.scaleX),
    scaleY: grow(from.scaleY, to.scaleY),
  };
}

/**
 * Every frame's placement from the start frame (excluded) to the end frame
 * (included): `steps` placements, eased.
 */
export function tweenPlacements(
  from: Placement,
  to: Placement,
  steps: number,
  easing: Easing,
): Placement[] {
  return Array.from({ length: Math.max(0, steps) }, (_, i) =>
    placementAt(from, to, ease(easing, (i + 1) / steps)),
  );
}
