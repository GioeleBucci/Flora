import * as THREE from 'three';

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function saturate(value: number): number {
  return clamp(value, 0, 1);
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = saturate((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function hexToColor(hex: string): THREE.Color {
  return new THREE.Color(hex);
}

/**
 * Blend across 3 color stops: c0 at t=0, c1 at t=mid, c2 at t=1.
 */
export function mixThreeColors(
  c0: THREE.Color,
  c1: THREE.Color,
  c2: THREE.Color,
  t: number,
  mid: number,
  target: THREE.Color
): THREE.Color {
  const clamped = saturate(t);
  if (clamped <= mid) {
    const k = mid > 0 ? clamped / mid : 0;
    return target.copy(c0).lerp(c1, k);
  }
  const k = mid < 1 ? (clamped - mid) / (1 - mid) : 1;
  return target.copy(c1).lerp(c2, k);
}

/**
 * Apply subtle botanical hue/saturation/lightness drift without mutating the source.
 */
export function shiftColorHSL(
  source: THREE.Color,
  dh: number,
  ds: number,
  dl: number,
  target = new THREE.Color()
): THREE.Color {
  target.copy(source);
  const hsl = { h: 0, s: 0, l: 0 };
  target.getHSL(hsl);
  target.setHSL(
    (hsl.h + dh + 1) % 1,
    clamp(hsl.s + ds, 0, 1),
    clamp(hsl.l + dl, 0, 1)
  );
  return target;
}
