import type * as THREE from 'three';

export type FilterId = 'normal' | 'ascii' | 'etch' | 'film';

export interface StudioFilter {
  readonly id: FilterId;
  /** Short label displayed on the top-right filter button (e.g. 'normal', 'ascii') */
  readonly label: string;
  render(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    cssWidth: number,
    cssHeight: number,
    dpr: number,
    cameraDistance?: number
  ): void;
  dispose?(): void;
}
