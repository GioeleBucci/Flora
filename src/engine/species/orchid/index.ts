import * as THREE from 'three';
import { clamp } from '../../geometry/color';
import { disposeObject3D } from '../../geometry/dispose';
import { SeededRNG } from '../../prng';
import type {
  ParameterDef,
  ParameterValues,
  SpeciesDefinition,
  SpeciesInstance,
} from '../../types';
import {
  createCallusGeometry,
  createColumnGeometries,
  createLabellumCirriGeometries,
  createLabellumGeometry,
  createLateralPetalGeometry,
  createSepalGeometry,
  createStemGeometries,
} from './geometry';
import {
  createColumnMaterial,
  createOrchidBotanicalMaterial,
  createStemMaterial,
  updateOrchidBotanicalMaterial,
} from './material';
import { ORCHID_PALETTES, ORCHID_SWATCHES } from './palettes';

export const ORCHID_PARAMETERS: readonly ParameterDef[] = [
  {
    kind: 'range',
    key: 'lateralPetalWidth',
    label: 'Lateral Petal Width',
    min: 0.65,
    max: 1.55,
    step: 0.01,
    default: 1.12,
    precision: 2,
  },
  {
    kind: 'range',
    key: 'sepalLength',
    label: 'Sepal Length',
    min: 0.68,
    max: 1.50,
    step: 0.01,
    default: 1.06,
    precision: 2,
  },
  {
    kind: 'range',
    key: 'labellumSize',
    label: 'Labellum Size',
    min: 0.68,
    max: 1.48,
    step: 0.01,
    default: 1.06,
    precision: 2,
  },
  {
    kind: 'range',
    key: 'labellumCurvature',
    label: 'Labellum Curvature',
    min: 0.15,
    max: 1.35,
    step: 0.01,
    default: 0.72,
    precision: 2,
  },
  {
    kind: 'range',
    key: 'overallSymmetry',
    label: 'Overall Symmetry',
    min: 0.0,
    max: 1.0,
    step: 0.01,
    default: 0.94,
    precision: 2,
  },
  {
    kind: 'palette',
    key: 'colorPalette',
    label: 'Color Palette',
    default: 0,
    swatches: ORCHID_SWATCHES,
  },
] as const;

interface NormalizedOrchidState {
  seed: number;
  lateralPetalWidth: number;
  sepalLength: number;
  labellumSize: number;
  labellumCurvature: number;
  overallSymmetry: number;
  paletteIdx: number;
}

const DEFAULT_ORCHID_PATTERN_DENSITY = 0.56;

function normalizeOrchidState(params: ParameterValues, seed: number): NormalizedOrchidState {
  return {
    seed: seed >>> 0,
    lateralPetalWidth: clamp(params.lateralPetalWidth ?? 1.12, 0.65, 1.55),
    sepalLength: clamp(params.sepalLength ?? 1.06, 0.68, 1.50),
    labellumSize: clamp(params.labellumSize ?? 1.06, 0.68, 1.48),
    labellumCurvature: clamp(params.labellumCurvature ?? 0.72, 0.15, 1.35),
    overallSymmetry: clamp(params.overallSymmetry ?? 0.94, 0.0, 1.0),
    paletteIdx: clamp(Math.round(params.colorPalette ?? 0), 0, ORCHID_PALETTES.length - 1),
  };
}

/**
 * Stateful, zero-shader-recompile Orchid instance.
 * Retains compiled WebGL materials & BufferGeometries while editing and updates
 * only the dirty GPU uniforms or affected organ typed arrays in-place (< 1-2ms).
 */
export function createOrchidInstance(
  initialParams: ParameterValues,
  initialSeed: number
): SpeciesInstance {
  let prev = normalizeOrchidState(initialParams, initialSeed);
  const initialPalette = ORCHID_PALETTES[prev.paletteIdx];

  const root = new THREE.Group();
  root.name = 'orchid-root';

  const head = new THREE.Group();
  head.name = 'orchid-head';
  head.position.set(0, 0.22, 0.05);
  head.rotation.x = -0.14;
  root.add(head);

  const stemGroup = new THREE.Group();
  stemGroup.name = 'orchid-stem-group';
  stemGroup.position.copy(head.position);
  root.add(stemGroup);

  // Persistent materials (compiled once on GPU; never destroyed while editing Orchid)
  const petalMat = createOrchidBotanicalMaterial({
    partType: 'petal',
    palette: initialPalette,
    patternDensity: DEFAULT_ORCHID_PATTERN_DENSITY,
    seed: prev.seed,
  });
  const sepalMat = createOrchidBotanicalMaterial({
    partType: 'sepal',
    palette: initialPalette,
    patternDensity: DEFAULT_ORCHID_PATTERN_DENSITY,
    seed: prev.seed + 31,
  });
  const labellumMat = createOrchidBotanicalMaterial({
    partType: 'labellum',
    palette: initialPalette,
    patternDensity: DEFAULT_ORCHID_PATTERN_DENSITY,
    seed: prev.seed + 73,
  });
  const callusMat = createOrchidBotanicalMaterial({
    partType: 'callus',
    palette: initialPalette,
    patternDensity: Math.min(1, DEFAULT_ORCHID_PATTERN_DENSITY * 1.15),
    seed: prev.seed + 113,
  });
  const columnMat = createColumnMaterial(initialPalette.column, false);
  const antherMat = createColumnMaterial(initialPalette.antherCap, true);
  const stemMat = createStemMaterial();

  // Persistent meshes (geometries mutated in-place on live updates)
  const dorsalMesh = new THREE.Mesh(undefined, sepalMat);
  dorsalMesh.name = 'orchid-dorsal-sepal';
  dorsalMesh.position.set(0, 0.04, -0.055);

  const latSepalRightMesh = new THREE.Mesh(undefined, sepalMat);
  latSepalRightMesh.name = 'orchid-lateral-sepal-right';
  latSepalRightMesh.position.set(0.04, -0.03, -0.07);

  const latSepalLeftMesh = new THREE.Mesh(undefined, sepalMat);
  latSepalLeftMesh.name = 'orchid-lateral-sepal-left';
  latSepalLeftMesh.position.set(-0.04, -0.03, -0.07);

  const latPetalRightMesh = new THREE.Mesh(undefined, petalMat);
  latPetalRightMesh.name = 'orchid-lateral-petal-right';
  latPetalRightMesh.position.set(0.03, 0.02, 0.01);

  const latPetalLeftMesh = new THREE.Mesh(undefined, petalMat);
  latPetalLeftMesh.name = 'orchid-lateral-petal-left';
  latPetalLeftMesh.position.set(-0.03, 0.02, 0.01);

  const labellumMesh = new THREE.Mesh(undefined, labellumMat);
  labellumMesh.name = 'orchid-labellum';

  const callusMesh = new THREE.Mesh(undefined, callusMat);
  callusMesh.name = 'orchid-callus';

  const cirrusLeftMesh = new THREE.Mesh(undefined, labellumMat);
  cirrusLeftMesh.name = 'orchid-cirrus-left';

  const cirrusRightMesh = new THREE.Mesh(undefined, labellumMat);
  cirrusRightMesh.name = 'orchid-cirrus-right';

  const columnMesh = new THREE.Mesh(undefined, columnMat);
  columnMesh.name = 'orchid-column';

  const antherMesh = new THREE.Mesh(undefined, antherMat);
  antherMesh.name = 'orchid-anther-cap';

  head.add(
    dorsalMesh,
    latSepalRightMesh,
    latSepalLeftMesh,
    latPetalRightMesh,
    latPetalLeftMesh,
    labellumMesh,
    callusMesh,
    cirrusLeftMesh,
    cirrusRightMesh,
    columnMesh,
    antherMesh
  );

  const pedicelMesh = new THREE.Mesh(undefined, stemMat);
  pedicelMesh.name = 'orchid-pedicel';
  const stemMesh = new THREE.Mesh(undefined, stemMat);
  stemMesh.name = 'orchid-stem';
  const bractMesh = new THREE.Mesh(undefined, stemMat);
  bractMesh.name = 'orchid-bract';
  stemGroup.add(pedicelMesh, stemMesh, bractMesh);

  let initialized = false;

  const updateSepals = (
    st: NormalizedOrchidState,
    rng: SeededRNG,
    updatePositions: boolean,
    updateColors: boolean
  ) => {
    const palette = ORCHID_PALETTES[st.paletteIdx];
    const asymmetry = 1.0 - st.overallSymmetry;

    const dorsalRng = rng.fork('dorsal-sepal');
    const dorsalGeo = createSepalGeometry({
      length: 1.12 * st.sepalLength,
      width: 0.72 * (0.72 + 0.28 * st.sepalLength),
      archBack: 0.22,
      cupDepth: 0.12,
      falcateBend: 0.0,
      asymmetryAmount: asymmetry,
      palette,
      rng: dorsalRng,
      targetGeometry: initialized ? dorsalMesh.geometry : undefined,
      updatePositions,
      updateColors,
    });
    if (!initialized) dorsalMesh.geometry = dorsalGeo;
    if (updatePositions) {
      dorsalMesh.rotation.set(
        -0.08 + dorsalRng.signed() * 0.14 * asymmetry,
        dorsalRng.signed() * 0.12 * asymmetry,
        dorsalRng.signed() * 0.14 * asymmetry
      );
    }

    const latSepalSharedRng = rng.fork('lateral-sepal-base');
    const latSepalLeftRng = rng.fork('lateral-sepal-left');
    const latSepalRightRng = rng.fork('lateral-sepal-right');

    const syncLowerSepal = (isLeft: boolean, mesh: THREE.Mesh) => {
      const side = isLeft ? -1 : 1;
      const asymRng = isLeft ? latSepalLeftRng : latSepalRightRng;
      const lenScale = 1 + asymRng.signed() * 0.14 * asymmetry;
      const widScale = 1 + asymRng.signed() * 0.12 * asymmetry;
      const patchRng = asymmetry > 1e-4 ? asymRng : latSepalSharedRng.fork('sym');

      const geo = createSepalGeometry({
        length: 1.02 * st.sepalLength * lenScale,
        width: 0.58 * (0.75 + 0.25 * st.sepalLength) * widScale,
        archBack: 0.20,
        cupDepth: 0.09,
        falcateBend: -0.14 * st.sepalLength,
        asymmetryAmount: asymmetry,
        mirrorX: isLeft,
        palette,
        rng: patchRng,
        targetGeometry: initialized ? mesh.geometry : undefined,
        updatePositions,
        updateColors,
      });
      if (!initialized) mesh.geometry = geo;
      if (updatePositions) {
        mesh.rotation.set(
          -0.12 + asymRng.signed() * 0.18 * asymmetry,
          side * 0.14 + asymRng.signed() * 0.14 * asymmetry,
          -side * 2.42 + asymRng.signed() * 0.18 * asymmetry
        );
      }
    };

    syncLowerSepal(false, latSepalRightMesh);
    syncLowerSepal(true, latSepalLeftMesh);
  };

  const updatePetals = (
    st: NormalizedOrchidState,
    rng: SeededRNG,
    updatePositions: boolean,
    updateColors: boolean
  ) => {
    const palette = ORCHID_PALETTES[st.paletteIdx];
    const asymmetry = 1.0 - st.overallSymmetry;

    const latPetalSharedRng = rng.fork('lateral-petal-base');
    const latPetalLeftRng = rng.fork('lateral-petal-left');
    const latPetalRightRng = rng.fork('lateral-petal-right');

    const syncWingPetal = (isLeft: boolean, mesh: THREE.Mesh) => {
      const side = isLeft ? -1 : 1;
      const asymRng = isLeft ? latPetalLeftRng : latPetalRightRng;
      const lenScale = 1 + asymRng.signed() * 0.16 * asymmetry;
      const widScale = 1 + asymRng.signed() * 0.15 * asymmetry;
      const patchRng = asymmetry > 1e-4 ? asymRng : latPetalSharedRng.fork('sym');

      const geo = createLateralPetalGeometry({
        length: 1.15 * (0.94 + 0.14 * st.lateralPetalWidth) * lenScale,
        width: 0.82 * st.lateralPetalWidth * widScale,
        asymmetryAmount: asymmetry,
        mirrorX: isLeft,
        palette,
        rng: patchRng,
        targetGeometry: initialized ? mesh.geometry : undefined,
        updatePositions,
        updateColors,
      });
      if (!initialized) mesh.geometry = geo;
      if (updatePositions) {
        mesh.rotation.set(
          0.04 + asymRng.signed() * 0.18 * asymmetry,
          -side * 0.16 + asymRng.signed() * 0.15 * asymmetry,
          side * 0.14 + asymRng.signed() * 0.22 * asymmetry
        );
      }
    };

    syncWingPetal(false, latPetalRightMesh);
    syncWingPetal(true, latPetalLeftMesh);
  };

  const updateLabellumAndCirri = (
    st: NormalizedOrchidState,
    rng: SeededRNG,
    updatePositions: boolean,
    updateColors: boolean
  ) => {
    const palette = ORCHID_PALETTES[st.paletteIdx];
    const asymmetry = 1.0 - st.overallSymmetry;
    const labellumRng = rng.fork('labellum');

    const labellumGeo = createLabellumGeometry({
      size: st.labellumSize,
      curvature: st.labellumCurvature,
      asymmetryAmount: asymmetry,
      palette,
      rng: labellumRng,
      targetGeometry: initialized ? labellumMesh.geometry : undefined,
      updatePositions,
      updateColors,
    });
    if (!initialized) labellumMesh.geometry = labellumGeo;

    const [cirrusLeftGeo, cirrusRightGeo] = createLabellumCirriGeometries(
      st.labellumSize,
      st.labellumCurvature,
      palette,
      initialized
        ? {
            left: cirrusLeftMesh.geometry,
            right: cirrusRightMesh.geometry,
            updatePositions,
            updateColors,
          }
        : undefined
    );
    if (!initialized) {
      cirrusLeftMesh.geometry = cirrusLeftGeo;
      cirrusRightMesh.geometry = cirrusRightGeo;
    }
  };

  const updateCallusAndColumn = (
    st: NormalizedOrchidState,
    updatePositions: boolean,
    updateColors: boolean
  ) => {
    const palette = ORCHID_PALETTES[st.paletteIdx];
    const callusGeo = createCallusGeometry(
      st.labellumSize,
      palette,
      initialized
        ? {
            targetGeometry: callusMesh.geometry,
            updatePositions,
            updateColors,
          }
        : undefined
    );
    if (!initialized) callusMesh.geometry = callusGeo;

    const { column: columnGeo, antherCap: antherGeo } = createColumnGeometries(
      st.labellumSize,
      palette,
      initialized
        ? {
            column: columnMesh.geometry,
            antherCap: antherMesh.geometry,
            updatePositions,
            updateColors,
          }
        : undefined
    );
    if (!initialized) {
      columnMesh.geometry = columnGeo;
      antherMesh.geometry = antherGeo;
    }
  };

  const updateStem = (
    st: NormalizedOrchidState,
    rng: SeededRNG,
    updatePositions: boolean,
    updateColors: boolean
  ) => {
    const palette = ORCHID_PALETTES[st.paletteIdx];
    const stemRng = rng.fork('stem');
    const { pedicel, stem, bract, bractPosition } = createStemGeometries(
      palette,
      stemRng,
      initialized
        ? {
            pedicel: pedicelMesh.geometry,
            stem: stemMesh.geometry,
            bract: bractMesh.geometry,
            updatePositions,
            updateColors,
          }
        : undefined
    );
    if (!initialized) {
      pedicelMesh.geometry = pedicel;
      stemMesh.geometry = stem;
      bractMesh.geometry = bract;
    }
    if (updatePositions) {
      bractMesh.position.copy(bractPosition);
    }
  };

  // Initial full population
  const initRng = new SeededRNG(prev.seed);
  updateSepals(prev, initRng, true, true);
  updatePetals(prev, initRng, true, true);
  updateLabellumAndCirri(prev, initRng, true, true);
  updateCallusAndColumn(prev, true, true);
  updateStem(prev, initRng, true, true);
  initialized = true;

  const update = (nextParams: ParameterValues, nextSeed: number): void => {
    const next = normalizeOrchidState(nextParams, nextSeed);

    const seedChanged = next.seed !== prev.seed;
    const paletteChanged = next.paletteIdx !== prev.paletteIdx;
    const petalWidthChanged = next.lateralPetalWidth !== prev.lateralPetalWidth;
    const sepalLengthChanged = next.sepalLength !== prev.sepalLength;
    const labellumSizeChanged = next.labellumSize !== prev.labellumSize;
    const labellumCurvatureChanged = next.labellumCurvature !== prev.labellumCurvature;
    const symmetryChanged = next.overallSymmetry !== prev.overallSymmetry;

    // 1. Update live GPU material uniforms (instant, 0 shader recompiles)
    if (paletteChanged || seedChanged) {
      const palette = paletteChanged ? ORCHID_PALETTES[next.paletteIdx] : undefined;
      updateOrchidBotanicalMaterial(petalMat, {
        palette,
        seed: seedChanged ? next.seed : undefined,
      });
      updateOrchidBotanicalMaterial(sepalMat, {
        palette,
        seed: seedChanged ? next.seed + 31 : undefined,
      });
      updateOrchidBotanicalMaterial(labellumMat, {
        palette,
        seed: seedChanged ? next.seed + 73 : undefined,
      });
      updateOrchidBotanicalMaterial(callusMat, {
        palette,
        seed: seedChanged ? next.seed + 113 : undefined,
      });

      if (palette) {
        columnMat.color.set(palette.column);
        antherMat.color.set(palette.antherCap);
      }
    }

    // 2. Surgically update ONLY dirty organ buffers in-place
    const sepalsPosDirty = seedChanged || sepalLengthChanged || symmetryChanged;
    const petalsPosDirty = seedChanged || petalWidthChanged || symmetryChanged;
    const labellumPosDirty =
      seedChanged || labellumSizeChanged || labellumCurvatureChanged || symmetryChanged;
    const callusColumnPosDirty = seedChanged || labellumSizeChanged;
    const stemPosDirty = seedChanged;

    const anyGeometryWork =
      paletteChanged ||
      sepalsPosDirty ||
      petalsPosDirty ||
      labellumPosDirty ||
      callusColumnPosDirty ||
      stemPosDirty;

    if (anyGeometryWork) {
      const rng = new SeededRNG(next.seed);

      if (sepalsPosDirty || paletteChanged) {
        updateSepals(next, rng, sepalsPosDirty, paletteChanged);
      }
      if (petalsPosDirty || paletteChanged) {
        updatePetals(next, rng, petalsPosDirty, paletteChanged);
      }
      if (labellumPosDirty || paletteChanged) {
        updateLabellumAndCirri(next, rng, labellumPosDirty, paletteChanged);
      }
      if (callusColumnPosDirty || paletteChanged) {
        updateCallusAndColumn(next, callusColumnPosDirty, paletteChanged);
      }
      if (stemPosDirty || paletteChanged) {
        updateStem(next, rng, stemPosDirty, paletteChanged);
      }
    }

    prev = next;
  };

  const dispose = (): void => {
    disposeObject3D(root);
  };

  return {
    group: root,
    update,
    dispose,
  };
}

export function generateOrchid(params: ParameterValues, seed: number): THREE.Group {
  return createOrchidInstance(params, seed).group;
}

export function randomizeOrchidParams(seed: number): ParameterValues {
  const rng = new SeededRNG(seed ^ 0x51a7f3c1);
  const round2 = (v: number) => Math.round(v * 100) / 100;
  return {
    lateralPetalWidth: round2(rng.range(0.82, 1.42)),
    sepalLength: round2(rng.range(0.84, 1.35)),
    labellumSize: round2(rng.range(0.84, 1.32)),
    labellumCurvature: round2(rng.range(0.32, 1.18)),
    overallSymmetry: round2(rng.range(0.58, 1.0)),
    colorPalette: rng.int(0, ORCHID_PALETTES.length - 1),
  };
}

export const orchidSpecies: SpeciesDefinition = {
  id: 'orchid',
  numericId: 3, // Flower 04 (0-indexed: sunflower=0, tulip=1, rose=2, orchid=3, morning-glory=4, chrysanthemum=5)
  name: 'Orchid',
  implemented: true,
  parameters: ORCHID_PARAMETERS,
  camera: {
    distance: 6.65,
    elevation: 0.14,
    azimuth: 0.22,
    studioTargetY: -0.42,
    viewerTargetY: -0.10,
    minDistance: 2.4,
    maxDistance: 11.0,
  },
  createInstance: createOrchidInstance,
  generate: generateOrchid,
  randomizeParams: randomizeOrchidParams,
};
