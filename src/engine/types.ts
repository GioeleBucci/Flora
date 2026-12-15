import type * as THREE from 'three';

export type SpeciesId =
  | 'sunflower'
  | 'tulip'
  | 'rose'
  | 'orchid'
  | 'stargazer'
  | 'chrysanthemum';

export interface PaletteSwatch {
  id: number;
  name: string;
  primary: string;
  accent: string;
}

export interface RangeParamDef {
  kind: 'range';
  key: string;
  label: string;
  min: number;
  max: number;
  step: number;
  default: number;
  precision?: number;
  unit?: string;
}

export interface PaletteParamDef {
  kind: 'palette';
  key: string;
  label: string;
  default: number;
  swatches: readonly PaletteSwatch[];
}

export type ParameterDef = RangeParamDef | PaletteParamDef;

export type ParameterValues = Record<string, number>;

export interface CameraFraming {
  /** Camera distance from target */
  distance: number;
  /** Vertical elevation angle in radians */
  elevation: number;
  /** Horizontal azimuth offset in radians */
  azimuth: number;
  /** Target Y offset in Studio Mode (shifts flower cleanly above bottom dock) */
  studioTargetY: number;
  /** Target Y offset in Viewer Mode (dead-center framing) */
  viewerTargetY: number;
  minDistance: number;
  maxDistance: number;
}

export interface SpeciesInstance {
  readonly group: THREE.Group;
  /** Incrementally update geometry/materials in-place with minimal GPU work */
  update(params: ParameterValues, seed: number): void;
  /** Explicitly dispose all BufferGeometries, Materials, and owned Textures */
  dispose(): void;
}

export interface SpeciesDefinition {
  id: SpeciesId;
  /** Stable numeric ID (0..5) used in compact binary URL serialization */
  numericId: number;
  name: string;
  implemented: boolean;
  parameters: readonly ParameterDef[];
  camera: CameraFraming;
  /** Create a stateful live-updating 3D flower instance (zero shader recompile during slider edits) */
  createInstance: (params: ParameterValues, seed: number) => SpeciesInstance;
  /** Build a one-shot 3D flower group from deterministic seed and parameters */
  generate: (params: ParameterValues, seed: number) => THREE.Group;
  /** Produce a tasteful randomized parameter set for the Randomize button */
  randomizeParams?: (seed: number) => ParameterValues;
}

export interface FlowerState {
  species: SpeciesId;
  seed: number;
  params: ParameterValues;
}
