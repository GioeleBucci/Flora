import * as THREE from 'three';
import {
  createBotanicalPetalMaterial,
  createSharedCoreMaterial,
  createSharedStemMaterial,
  updateBotanicalPetalMaterial,
} from '../../geometry/botanicalMaterial';
import { buildBezierPatchGeometry, type BezierControlGrid } from '../../geometry/bezierPatch';
import { clamp, hexToColor, lerp, mixThreeColors, shiftColorHSL, smoothstep } from '../../geometry/color';
import { disposeObject3D } from '../../geometry/dispose';
import { buildParametricSurface } from '../../geometry/parametricSurface';
import { buildTaperedStemGeometry } from '../../geometry/stem';
import { SeededRNG } from '../../prng';
import type {
  ParameterDef,
  ParameterValues,
  SpeciesDefinition,
  SpeciesInstance,
} from '../../types';
import { SUNFLOWER_PALETTES, SUNFLOWER_SWATCHES, type SunflowerPalette } from './palettes';

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5)); // ~137.507764 deg
const MAX_PETALS = 54;
const SEED_COUNT = 460;
const CALYX_COUNT = 22;

export const SUNFLOWER_PARAMETERS: readonly ParameterDef[] = [
  {
    kind: 'range',
    key: 'petalCount',
    label: 'Petal Count',
    min: 18,
    max: 52,
    step: 1,
    default: 34,
    precision: 0,
  },
  {
    kind: 'range',
    key: 'petalLength',
    label: 'Petal Length',
    min: 0.68,
    max: 1.42,
    step: 0.01,
    default: 1.06,
    precision: 2,
  },
  {
    kind: 'range',
    key: 'petalWidth',
    label: 'Petal Width',
    min: 0.68,
    max: 1.42,
    step: 0.01,
    default: 1.00,
    precision: 2,
  },
  {
    kind: 'range',
    key: 'petalCurvature',
    label: 'Petal Curvature',
    min: -0.30,
    max: 0.90,
    step: 0.01,
    default: 0.36,
    precision: 2,
  },
  {
    kind: 'range',
    key: 'centerRadius',
    label: 'Center Radius',
    min: 0.68,
    max: 1.32,
    step: 0.01,
    default: 0.98,
    precision: 2,
  },
  {
    kind: 'palette',
    key: 'colorPalette',
    label: 'Color Palette',
    default: 0,
    swatches: SUNFLOWER_SWATCHES,
  },
] as const;

interface NormalizedSunflowerState {
  seed: number;
  petalCount: number;
  petalLength: number;
  petalWidth: number;
  petalCurvature: number;
  centerRadius: number;
  paletteIdx: number;
}

function normalizeState(params: ParameterValues, seed: number): NormalizedSunflowerState {
  return {
    seed: seed >>> 0,
    petalCount: clamp(Math.round(params.petalCount ?? 34), 18, 52),
    petalLength: clamp(params.petalLength ?? 1.06, 0.68, 1.42),
    petalWidth: clamp(params.petalWidth ?? 1.0, 0.68, 1.42),
    petalCurvature: clamp(params.petalCurvature ?? 0.36, -0.3, 0.9),
    centerRadius: clamp(params.centerRadius ?? 0.98, 0.68, 1.32),
    paletteIdx: clamp(Math.round(params.colorPalette ?? 0), 0, SUNFLOWER_PALETTES.length - 1),
  };
}

/**
 * Builds or updates the shared parametric curved ray-petal geometry (8x11 = 176 tris).
 * Extends along +Y from base (0) to tip (+L), facing +Z.
 */
function buildRayPetalGeometry(
  length: number,
  width: number,
  curvature: number,
  palette: SunflowerPalette,
  targetGeometry?: THREE.BufferGeometry,
  updatePositions = true,
  updateColors = true
): THREE.BufferGeometry {
  const cBase = hexToColor(palette.petalBase);
  const cMid = hexToColor(palette.petalMid);
  const cTip = hexToColor(palette.petalTip);

  const L = 1.05 * length;
  const W = 0.23 * width;

  return buildParametricSurface({
    uSegments: 8,
    vSegments: 11,
    targetGeometry,
    updatePositions,
    updateColors,
    evaluate: (u, v, target) => {
      const s = u * 2 - 1; // [-1, 1]
      const absS = Math.abs(s);

      // Classic sunflower ray-petal silhouette: narrow base, broad elliptical blade, tapered tip
      const widthEnv = Math.sin(Math.pow(v, 0.72) * Math.PI);
      const pinchTip = 1 - smoothstep(0.84, 1.0, v) * 0.28;
      const halfW = (0.14 + 0.86 * widthEnv) * pinchTip * W;

      // Longitudinal arch: curves forward slightly near base then sweeps back/forward by curvature
      const bend = curvature * 0.92;
      const y = v * L - Math.pow(v, 2.5) * Math.abs(bend) * 0.18 * L;
      const z =
        Math.sin(v * Math.PI * 0.65) * 0.06 * L -
        Math.pow(v, 1.95) * bend * 0.44 * L;

      // Characteristic dual-creased sunflower longitudinal folds (gives crisp light catch!)
      const cup = (1 - absS * absS) * 0.032 * width * Math.sin(v * Math.PI);
      const twinPleat = Math.cos(s * Math.PI * 2.0) * 0.011 * width * Math.sin(v * Math.PI);

      target.set(s * halfW, y, z + cup + twinPleat);
    },
    colorAt: (u, v, _pos, target) => {
      const s = Math.abs(u * 2 - 1);
      mixThreeColors(cBase, cMid, cTip, v, 0.42, target);
      // Warm darker tone tucked into the narrow petal throat
      target.lerp(cBase, (1 - smoothstep(0.0, 0.25, v)) * 0.45);
      // Subtle light catch along edges
      target.lerp(cTip, smoothstep(0.65, 1.0, s) * 0.12);
    },
  });
}

/**
 * Builds or updates the convex central seed-head receptacle disk (facing +Z).
 */
function buildDiskGeometry(
  radius: number,
  palette: SunflowerPalette,
  targetGeometry?: THREE.BufferGeometry,
  updatePositions = true,
  updateColors = true
): THREE.BufferGeometry {
  const cCenter = hexToColor(palette.diskCenter);
  const cMid = hexToColor(palette.diskMid);
  const cPollen = hexToColor(palette.diskPollen);

  const R = 0.66 * radius;

  return buildParametricSurface({
    uSegments: 24,
    vSegments: 10,
    closedU: true,
    flipWinding: true,
    targetGeometry,
    updatePositions,
    updateColors,
    evaluate: (u, v, target) => {
      const theta = u * Math.PI * 2;
      // v=0 center -> v=0.72 front rim -> v=1.0 tapered rear receptacle cup
      let r: number;
      let z: number;
      if (v <= 0.72) {
        const t = v / 0.72;
        r = t * R;
        // Softly domed convex front face
        z = Math.cos(t * Math.PI * 0.5) * 0.22 * radius;
      } else {
        const t = (v - 0.72) / 0.28;
        r = lerp(R, R * 0.22, smoothstep(0, 1, t));
        z = -Math.sin(t * Math.PI * 0.5) * 0.24 * radius;
      }
      target.set(Math.cos(theta) * r, Math.sin(theta) * r, z);
    },
    colorAt: (_u, v, _pos, target) => {
      if (v <= 0.72) {
        const t = v / 0.72;
        mixThreeColors(cCenter, cMid, cPollen, t, 0.68, target);
      } else {
        target.copy(hexToColor(palette.stemTop));
      }
    },
  });
}

/**
 * Compact faceted diamond-floret seed bud geometry for phyllotaxis InstancedMesh (24 tris).
 */
function buildSeedFloretGeometry(): THREE.BufferGeometry {
  const geo = new THREE.ConeGeometry(0.029, 0.088, 5, 1);
  // Orient cone tip along +Z so instance look/normals point outward from convex disk
  geo.rotateX(Math.PI * 0.5);
  geo.translate(0, 0, 0.025);
  return geo;
}

/**
 * Pointed overlapping green involucre bract (calyx sepal) geometry for InstancedMesh (64 tris).
 */
function buildCalyxBractGeometry(palette: SunflowerPalette): THREE.BufferGeometry {
  const cTop = hexToColor(palette.stemTop);
  const cBot = hexToColor(palette.stemBottom);
  return buildParametricSurface({
    uSegments: 4,
    vSegments: 6,
    evaluate: (u, v, target) => {
      const s = u * 2 - 1;
      const w = 0.14 * Math.sin(Math.pow(v, 0.65) * Math.PI) * (1 - smoothstep(0.75, 1.0, v) * 0.4);
      const y = v * 0.44;
      const z = -Math.pow(v, 1.8) * 0.14 + (1 - s * s) * 0.02 * Math.sin(v * Math.PI);
      target.set(s * w, y, z);
    },
    colorAt: (_u, v, _pos, target) => {
      target.copy(cBot).lerp(cTop, smoothstep(0.1, 0.9, v));
    },
  });
}

/**
 * Broad heart-ovate sunflower leaf using a 4x4 Bézier patch (128 tris).
 */
function buildSunflowerLeafGeometry(
  palette: SunflowerPalette,
  targetGeometry?: THREE.BufferGeometry,
  updatePositions = true,
  updateColors = true
): THREE.BufferGeometry {
  const cTop = hexToColor(palette.stemTop);
  const cBot = hexToColor(palette.stemBottom);

  const grid: BezierControlGrid = [
    [
      new THREE.Vector3(-0.04, 0.0, 0.0),
      new THREE.Vector3(-0.015, 0.0, -0.01),
      new THREE.Vector3(0.015, 0.0, -0.01),
      new THREE.Vector3(0.04, 0.0, 0.0),
    ],
    [
      new THREE.Vector3(-0.42, 0.24, 0.09),
      new THREE.Vector3(-0.14, 0.26, 0.01),
      new THREE.Vector3(0.14, 0.26, 0.01),
      new THREE.Vector3(0.42, 0.24, 0.09),
    ],
    [
      new THREE.Vector3(-0.34, 0.62, -0.04),
      new THREE.Vector3(-0.11, 0.65, -0.09),
      new THREE.Vector3(0.11, 0.65, -0.09),
      new THREE.Vector3(0.34, 0.62, -0.04),
    ],
    [
      new THREE.Vector3(-0.03, 0.94, -0.26),
      new THREE.Vector3(0.0, 0.98, -0.28),
      new THREE.Vector3(0.0, 0.98, -0.28),
      new THREE.Vector3(0.03, 0.94, -0.26),
    ],
  ];

  return buildBezierPatchGeometry(grid, {
    uSegments: 8,
    vSegments: 10,
    targetGeometry,
    updatePositions,
    updateColors,
    colorAt: (u, v, _pos, target) => {
      const s = Math.abs(u * 2 - 1);
      target.copy(cBot).lerp(cTop, smoothstep(0.05, 0.85, v) * 0.75 + s * 0.15);
    },
  });
}

export function createSunflowerInstance(
  initialParams: ParameterValues,
  initialSeed: number
): SpeciesInstance {
  let prev = normalizeState(initialParams, initialSeed);
  const initPalette = SUNFLOWER_PALETTES[prev.paletteIdx];

  const root = new THREE.Group();
  root.name = 'sunflower-root';

  const head = new THREE.Group();
  head.name = 'sunflower-head';
  head.position.set(0, 0.34, 0.08);
  head.rotation.x = -0.14;
  root.add(head);

  // Persistent materials (0 shader recompiles while editing)
  const petalMat = createBotanicalPetalMaterial({
    sheenColor: initPalette.petalTip,
    subsurfaceColor: initPalette.subsurface,
    veinColor: initPalette.petalVein,
    veinStrength: 0.28,
    veinFrequency: 18.0,
    roughness: 0.58,
    sheen: 0.48,
    subsurfaceStrength: 0.32,
  });
  const diskMat = createSharedCoreMaterial('#ffffff', 0.86, true);
  const seedMat = createSharedCoreMaterial('#ffffff', 0.78, false);
  const stemMat = createSharedStemMaterial(true);

  // 1. Convex Central Disk
  const diskGeo = buildDiskGeometry(prev.centerRadius, initPalette);
  const diskMesh = new THREE.Mesh(diskGeo, diskMat);
  diskMesh.name = 'sunflower-disk';
  head.add(diskMesh);

  // 2. Dense Golden-Angle Phyllotaxis Seed Spiral (InstancedMesh)
  const seedGeo = buildSeedFloretGeometry();
  const seedInstanced = new THREE.InstancedMesh(seedGeo, seedMat, SEED_COUNT);
  seedInstanced.name = 'sunflower-seeds';
  head.add(seedInstanced);

  // 3. Double-Ring Radial Parametric Ray Petals (InstancedMesh)
  const petalGeo = buildRayPetalGeometry(
    prev.petalLength,
    prev.petalWidth,
    prev.petalCurvature,
    initPalette
  );
  const petalInstanced = new THREE.InstancedMesh(petalGeo, petalMat, MAX_PETALS);
  petalInstanced.name = 'sunflower-petals';
  head.add(petalInstanced);

  // 4. Overlapping Green Involucre Calyx Bracts (InstancedMesh)
  const calyxGeo = buildCalyxBractGeometry(initPalette);
  const calyxInstanced = new THREE.InstancedMesh(calyxGeo, stemMat, CALYX_COUNT);
  calyxInstanced.name = 'sunflower-calyx';
  head.add(calyxInstanced);

  // 5. Sturdy Curved Stem + Broad Sunflower Leaf
  const buildStemCurve = (rng: SeededRNG) => {
    const sway = rng.signed() * 0.10;
    return new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0.30, -0.06),
      new THREE.Vector3(sway * 0.3, -0.10, -0.22),
      new THREE.Vector3(-0.06 + sway * 0.7, -0.92, -0.24),
      new THREE.Vector3(-0.14 + sway, -1.92, -0.18),
    ]);
  };

  const stemGeo = buildTaperedStemGeometry(buildStemCurve(new SeededRNG(prev.seed).fork('stem')), {
    tubularSegments: 24,
    radialSegments: 10,
    radiusAt: (t) => lerp(0.11, 0.072, smoothstep(0.0, 0.25, t)) + t * 0.015,
    fluteAmplitude: 0.04,
    fluteCount: 7,
    colorAt: (t, _a, target) => {
      target.copy(hexToColor(initPalette.stemTop)).lerp(hexToColor(initPalette.stemBottom), t);
    },
  });
  const stemMesh = new THREE.Mesh(stemGeo, stemMat);
  stemMesh.name = 'sunflower-stem';
  root.add(stemMesh);

  const leafGeo = buildSunflowerLeafGeometry(initPalette);
  const leafMesh = new THREE.Mesh(leafGeo, stemMat);
  leafMesh.name = 'sunflower-leaf';
  leafMesh.position.set(-0.04, -0.96, -0.22);
  leafMesh.rotation.set(0.95, 0.25, -0.92);
  leafMesh.scale.setScalar(0.92);
  root.add(leafMesh);

  // Reusable scratch objects for zero-GC matrix & color updates
  const dummy = new THREE.Object3D();
  const tmpColor = new THREE.Color();
  const cWhite = new THREE.Color('#ffffff');

  const updateSeeds = (
    st: NormalizedSunflowerState,
    updateTransforms: boolean,
    updateColors: boolean
  ) => {
    const palette = SUNFLOWER_PALETTES[st.paletteIdx];
    const cCenter = hexToColor(palette.diskCenter);
    const cMid = hexToColor(palette.diskMid);
    const cPollen = hexToColor(palette.diskPollen);
    const rng = new SeededRNG(st.seed).fork('seeds');
    const maxR = 0.62 * st.centerRadius;

    for (let i = 0; i < SEED_COUNT; i++) {
      const frac = (i + 0.5) / SEED_COUNT;
      const radialT = Math.sqrt(frac);
      const jitterR = rng.signed() * 0.014;
      const jitterA = rng.signed() * 0.04;
      const scaleRand = 0.85 + rng.next() * 0.30;

      if (updateTransforms) {
        const r = Math.max(0, radialT + jitterR) * maxR;
        const theta = i * GOLDEN_ANGLE + jitterA;
        const x = Math.cos(theta) * r;
        const y = Math.sin(theta) * r;
        const z = Math.cos(radialT * Math.PI * 0.5) * 0.22 * st.centerRadius;

        dummy.position.set(x, y, z);
        // Align outward along convex dome normal
        const tilt = radialT * 0.55;
        dummy.rotation.set(0, 0, theta);
        dummy.rotateY(tilt);
        const s = (0.72 + radialT * 0.52) * scaleRand * (0.78 + 0.22 * st.centerRadius);
        dummy.scale.set(s, s, s * (0.9 + radialT * 0.4));
        dummy.updateMatrix();
        seedInstanced.setMatrixAt(i, dummy.matrix);
      }

      if (updateColors) {
        mixThreeColors(cCenter, cMid, cPollen, radialT, 0.72, tmpColor);
        shiftColorHSL(tmpColor, 0, rng.signed() * 0.04, rng.signed() * 0.05, tmpColor);
        seedInstanced.setColorAt(i, tmpColor);
      }
    }

    if (updateTransforms) seedInstanced.instanceMatrix.needsUpdate = true;
    if (updateColors && seedInstanced.instanceColor) seedInstanced.instanceColor.needsUpdate = true;
  };

  const updatePetalInstances = (
    st: NormalizedSunflowerState,
    updateTransforms: boolean,
    updateColors: boolean
  ) => {
    const rng = new SeededRNG(st.seed).fork('petals');
    const count = st.petalCount;
    petalInstanced.count = count;

    const ringRadius = 0.60 * st.centerRadius;
    const frontCount = Math.ceil(count * 0.5);
    const backCount = count - frontCount;

    for (let i = 0; i < count; i++) {
      const isBack = i >= frontCount;
      const ringIdx = isBack ? i - frontCount : i;
      const ringTotal = isBack ? backCount : frontCount;
      const baseAngle =
        ((ringIdx + (isBack ? 0.5 : 0)) / Math.max(1, ringTotal)) * Math.PI * 2;

      const jitterAngle = rng.signed() * 0.055;
      const jitterPitch = rng.signed() * 0.08;
      const jitterRoll = rng.signed() * 0.14;
      const lenJitter = 0.92 + rng.next() * 0.16;
      const widJitter = 0.93 + rng.next() * 0.14;
      const tintShift = rng.signed() * 0.035;
      const lightShift = rng.signed() * 0.06;

      if (updateTransforms) {
        const theta = baseAngle + jitterAngle;
        const r = ringRadius * (isBack ? 0.96 : 1.0);
        const zOff = isBack ? -0.045 : 0.01;

        dummy.position.set(Math.cos(theta) * r, Math.sin(theta) * r, zOff);
        // Petal geometry extends along +Y, so rotate Z by theta - PI/2 to point radially outward
        dummy.rotation.set(0, 0, theta - Math.PI * 0.5);
        // Back ring sits slightly reflexed behind front ring
        dummy.rotateX((isBack ? -0.18 : 0.04) + jitterPitch);
        dummy.rotateY(jitterRoll);
        dummy.scale.set(widJitter, lenJitter * (isBack ? 1.04 : 0.96), 1.0);
        dummy.updateMatrix();
        petalInstanced.setMatrixAt(i, dummy.matrix);
      }

      if (updateColors) {
        // Richer rear-ring shading so overlapping ray petals read with crisp depth
        tmpColor.copy(cWhite);
        tmpColor.offsetHSL(
          tintShift,
          0,
          isBack ? -0.14 + lightShift * 0.5 : -0.02 + lightShift * 0.4
        );
        petalInstanced.setColorAt(i, tmpColor);
      }
    }

    if (updateTransforms) petalInstanced.instanceMatrix.needsUpdate = true;
    if (updateColors && petalInstanced.instanceColor) petalInstanced.instanceColor.needsUpdate = true;
  };

  const updateCalyx = (st: NormalizedSunflowerState) => {
    const rng = new SeededRNG(st.seed).fork('calyx');
    const r = 0.56 * st.centerRadius;
    for (let i = 0; i < CALYX_COUNT; i++) {
      const layer = i % 2;
      const theta = (i / CALYX_COUNT) * Math.PI * 2 + rng.signed() * 0.05;
      dummy.position.set(
        Math.cos(theta) * r * (layer === 0 ? 0.96 : 0.80),
        Math.sin(theta) * r * (layer === 0 ? 0.96 : 0.80),
        layer === 0 ? -0.09 : -0.16
      );
      dummy.rotation.set(0, 0, theta - Math.PI * 0.5);
      dummy.rotateX(layer === 0 ? -0.52 : -0.82);
      const s = (0.85 + 0.15 * st.centerRadius) * (0.9 + rng.next() * 0.22);
      dummy.scale.set(s, s, s);
      dummy.updateMatrix();
      calyxInstanced.setMatrixAt(i, dummy.matrix);
    }
    calyxInstanced.instanceMatrix.needsUpdate = true;
  };

  // Populate initial instances
  updateSeeds(prev, true, true);
  updatePetalInstances(prev, true, true);
  updateCalyx(prev);

  const update = (nextParams: ParameterValues, nextSeed: number): void => {
    const next = normalizeState(nextParams, nextSeed);

    const seedChanged = next.seed !== prev.seed;
    const paletteChanged = next.paletteIdx !== prev.paletteIdx;
    const countChanged = next.petalCount !== prev.petalCount;
    const lengthChanged = next.petalLength !== prev.petalLength;
    const widthChanged = next.petalWidth !== prev.petalWidth;
    const curveChanged = next.petalCurvature !== prev.petalCurvature;
    const radiusChanged = next.centerRadius !== prev.centerRadius;

    const palette = SUNFLOWER_PALETTES[next.paletteIdx];

    if (paletteChanged) {
      updateBotanicalPetalMaterial(petalMat, {
        sheenColor: palette.petalTip,
        subsurfaceColor: palette.subsurface,
        veinColor: palette.petalVein,
      });
    }

    // 1. Update shared ray-petal geometry in-place when shape or palette changes
    const petalShapeDirty = lengthChanged || widthChanged || curveChanged;
    if (petalShapeDirty || paletteChanged) {
      buildRayPetalGeometry(
        next.petalLength,
        next.petalWidth,
        next.petalCurvature,
        palette,
        petalGeo,
        petalShapeDirty,
        paletteChanged
      );
    }

    // 2. Update petal instance transforms / counts / colors
    if (seedChanged || countChanged || radiusChanged || paletteChanged) {
      updatePetalInstances(
        next,
        seedChanged || countChanged || radiusChanged,
        seedChanged || countChanged || paletteChanged
      );
    }

    // 3. Update convex central disk & golden-angle seeds & calyx
    if (radiusChanged || paletteChanged) {
      buildDiskGeometry(next.centerRadius, palette, diskGeo, radiusChanged, paletteChanged);
    }
    if (seedChanged || radiusChanged || paletteChanged) {
      updateSeeds(next, seedChanged || radiusChanged, seedChanged || paletteChanged);
    }
    if (seedChanged || radiusChanged) {
      updateCalyx(next);
    }

    // 4. Update stem & leaf only when seed or palette changes
    if (seedChanged || paletteChanged) {
      const stemCurve = buildStemCurve(new SeededRNG(next.seed).fork('stem'));
      buildTaperedStemGeometry(stemCurve, {
        tubularSegments: 24,
        radialSegments: 10,
        targetGeometry: stemGeo,
        updatePositions: seedChanged,
        updateColors: paletteChanged,
        radiusAt: (t) => lerp(0.11, 0.072, smoothstep(0.0, 0.25, t)) + t * 0.015,
        fluteAmplitude: 0.04,
        fluteCount: 7,
        colorAt: (t, _a, target) => {
          target.copy(hexToColor(palette.stemTop)).lerp(hexToColor(palette.stemBottom), t);
        },
      });
      buildSunflowerLeafGeometry(palette, leafGeo, false, paletteChanged);
    }

    prev = next;
  };

  return {
    group: root,
    update,
    dispose: () => disposeObject3D(root),
  };
}

export function randomizeSunflowerParams(seed: number): ParameterValues {
  const rng = new SeededRNG(seed ^ 0x2f6e2b1);
  const round2 = (v: number) => Math.round(v * 100) / 100;
  return {
    petalCount: rng.int(22, 48),
    petalLength: round2(rng.range(0.80, 1.32)),
    petalWidth: round2(rng.range(0.78, 1.30)),
    petalCurvature: round2(rng.range(-0.12, 0.72)),
    centerRadius: round2(rng.range(0.78, 1.22)),
    colorPalette: rng.int(0, SUNFLOWER_PALETTES.length - 1),
  };
}

export const sunflowerSpecies: SpeciesDefinition = {
  id: 'sunflower',
  numericId: 0,
  name: 'Sunflower',
  implemented: true,
  parameters: SUNFLOWER_PARAMETERS,
  camera: {
    distance: 7.4,
    elevation: 0.14,
    azimuth: 0.24,
    studioTargetY: -0.22,
    viewerTargetY: 0.05,
    minDistance: 2.6,
    maxDistance: 12.0,
  },
  createInstance: createSunflowerInstance,
  generate: (params, seed) => createSunflowerInstance(params, seed).group,
  randomizeParams: randomizeSunflowerParams,
};
