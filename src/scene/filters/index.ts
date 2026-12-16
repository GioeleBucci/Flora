import * as THREE from 'three';
import { AsciiStudioFilter } from './asciiFilter';
import { EtchStudioFilter } from './etchFilter';
import { FilmStudioFilter } from './filmFilter';
import type { FilterId, StudioFilter } from './types';

export type { FilterId, StudioFilter } from './types';

export const DEFAULT_FILTER_ID: FilterId = 'normal';

/**
 * Stable ordered registry of visual filter IDs used for compact binary URL serialization.
 * Index 0 = 'normal', 1 = 'ascii', 2 = 'etch', 3 = 'film'
 * (append new filters at the end to preserve link compatibility).
 */
export const FILTER_IDS: readonly FilterId[] = ['normal', 'ascii', 'etch', 'film'] as const;

export function getFilterNumericId(filterId: FilterId | string): number {
  const idx = FILTER_IDS.indexOf(filterId as FilterId);
  return idx >= 0 ? idx : 0;
}

export function getFilterIdByNumericId(numericId: number): FilterId | null {
  if (!Number.isInteger(numericId) || numericId < 0 || numericId >= FILTER_IDS.length) {
    return null;
  }
  return FILTER_IDS[numericId];
}

export class NormalStudioFilter implements StudioFilter {
  readonly id: FilterId = 'normal';
  readonly label = 'normal';

  render(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera
  ): void {
    renderer.setRenderTarget(null);
    renderer.render(scene, camera);
  }
}

/**
 * Ordered list of visual studio filters.
 * Adding new filters here automatically wires them into the top-right cycle button.
 */
export function createStudioFilters(): StudioFilter[] {
  return [
    new NormalStudioFilter(),
    new AsciiStudioFilter(),
    new EtchStudioFilter(),
    new FilmStudioFilter(),
  ];
}

export function getNextFilterIndex(currentIndex: number, totalFilters: number): number {
  if (totalFilters <= 0) return 0;
  return (currentIndex + 1) % totalFilters;
}
