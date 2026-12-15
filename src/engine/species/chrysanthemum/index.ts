import * as THREE from 'three';
import {
  createBotanicalPetalMaterial,
  createSharedStemMaterial,
  updateBotanicalPetalMaterial,
} from '../../geometry/botanicalMaterial';
import { clamp, hexToColor, lerp, mixThreeColors, smoothstep } from '../../geometry/color';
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
import {
  CHRYSANTHEMUM_PALETTES,
  CHRYSANTHEMUM_SWATCHES,
  type ChrysanthemumPalette,
} from './palettes';

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const MAX_TOTAL_PETALS = 320;
// Split capacity across 3 distinct narrow curled petal variants (inner, mid, outer)
const VARIANT_FRACS = [0.28, 0.36, 0.36] as const;
const VARIANT_CAPS = [100, 120, 120] as const;
const CALYX_BRACT_COUNT = 16;

export const CHRYSANTHEMUM_PARAMETERS: readonly ParameterDef[] = [
  {
    kind: 'range',
    key: 'petalCount',
    label: 'Petal Count',
    min: 110,
    max: 320,
    step: 10,
    default: 220,
    precision: 0,
  },
  {
    kind: 'range',
    key: 'petalLength',
    label: 'Petal Length',
    min: 0.70,
    max: 1.40,
    step: 0.01,
    default: 1.06,
    precision: 2,
  },
  {
    kind: 'range',
    key: 'petalWidth',
    label: 'Petal Width',
    min: 0.65,
    max: 1.45,
    step: 0.01,
    default: 1.00,
    precision: 2,
  },
  {
    kind: 'range',
    key: 'curlIntensity',
    label: 'Curl Intensity',
    min: -0.45,
    max: 1.25,
    step: 0.01,
    default: 0.72,
    precision: 2,
  },
  {
    kind: 'range',
    key: 'irregularity',
    label: 'Irregularity',
    min: 0.0,
    max: 1.0,
    step: 0.01,
    default: 0.36,
    precision: 2,
  },
  {
    kind: 'palette',
    key: 'colorPalette',
    label: 'Color Palette',
    default: 0,
    swatches: CHRYSANTHEMUM_SWATCHES,
  },
] as const;

interface NormalizedChrysanthemumState {
  seed: number;
  petalCount: number;
  petalLength: number;
  petalWidth: number;
  curlIntensity: number;
  irregularity: number;
  paletteIdx: number;
}

function normalizeState(params: ParameterValues, seed: number): NormalizedChrysanthemumState {
  return {
    seed: seed >>> 0,
    petalCount: clamp(Math.round(params.petalCount ?? 220), 110, MAX_TOTAL_PETALS),
    petalLength: clamp(params.petalLength ?? 1.06, 0.70, 1.40),
    petalWidth: clamp(params.petalWidth ?? 1.00, 0.65, 1.45),
    curlIntensity: clamp(params.curlIntensity ?? 0.72, -0.45, 1.25),
    irregularity: clamp(params.irregularity ?? 0.36, 0.0, 1.0),
    paletteIdx: clamp(
      Math.round(params.colorPalette ?? 0),
      0,
      CHRYSANTHEMUM_PALETTES.length - 1
    ),
  };
}

/**
 * Builds or updates one of 3 distinct narrow curled chrysanthemum petal variants:
 * - variant 0: short, tightly incurved tubular/quill inner core floret (4x7 = 56 tris)
 * - variant 1: medium spoon-channeled mid-layer petal (4x8 = 64 tris)
 * - variant 2: longer sweeping outer ray-ribbon petal (4x9 = 72 tris)
 *
 * Local space: extends outward along +Z and curves upward (+Y) and back inward (-Z)
 * for positive curlIntensity (exhibition incurved globe), or arches down/outward for negative curl.
 */
function buildChrysanthemumVariantGeometry(
  variant: 0 | 1 | 2,
  st: NormalizedChrysanthemumState,
  palette: ChrysanthemumPalette,
  targetGeometry?: THREE.BufferGeometry,
  updatePositions = true,
  updateColors = true
): THREE.BufferGeometry {
  const vSegs = variant === 0 ? 8 : variant === 1 ? 10 : 12;
  const baseLen = (variant === 0 ? 0.56 : variant === 1 ? 0.96 : 1.28) * st.petalLength;
  const baseWidth = (variant === 0 ? 0.052 : variant === 1 ? 0.072 : 0.088) * st.petalWidth;

  // Inner florets always curl more tightly inward to form an intricate woven heart
  const effectiveCurl =
    variant === 0
      ? 0.65 + Math.max(-0.2, st.curlIntensity) * 0.95
      : variant === 1
        ? 0.25 + st.curlIntensity * 1.05
        : st.curlIntensity * 1.15;

  const cCore = hexToColor(palette.core);
  const cMid = hexToColor(palette.mid);
  const cTip = hexToColor(palette.tip);

  return buildParametricSurface({
    uSegments: 4,
    vSegments: vSegs,
    targetGeometry,
    updatePositions,
    updateColors,
    evaluate: (u, v, target) => {
      const s = u * 2 - 1; // [-1, 1] across narrow quill width
      const absS = Math.abs(s);

      // Narrow tubular quill base expanding subtly into a spooned/pointed tip
      const widthEnv = 0.34 + 0.66 * Math.sin(Math.pow(v, 0.68) * Math.PI * 0.92);
      const tipTaper = 1 - smoothstep(0.82, 1.0, v) * 0.58;
      const halfW = baseWidth * widthEnv * tipTaper;

      // Progressive parametric arc along the petal length driven by effectiveCurl
      // Integrates smoothly into an incurved hook (curl > 0) or reflexed cascade (curl < 0)
      const bend = effectiveCurl * 1.42;
      const angle = v * v * bend;

      const reachZ =
        v * baseLen * Math.cos(angle * 0.62) -
        Math.pow(v, 2.6) * Math.max(0, effectiveCurl) * 0.34 * baseLen;
      const riseY =
        Math.sin(v * Math.PI * 0.5) * 0.16 * baseLen +
        Math.pow(v, 1.65) * effectiveCurl * 0.62 * baseLen;

      // Signature chrysanthemum deeply U-channeled / spooned cross-section
      const troughDepth = (variant === 0 ? 0.044 : 0.036) * st.petalWidth * Math.sin(v * Math.PI * 0.9 + 0.15);
      const spoonY = (s * s) * troughDepth;
      const edgePinchX = s * halfW * (1 - absS * 0.18 * (1 - v * 0.5));

      target.set(edgePinchX, riseY + spoonY, reachZ);
    },
    colorAt: (_u, v, _pos, target) => {
      const variantBright = variant === 0 ? 0.25 : variant === 1 ? 0.65 : 1.0;
      mixThreeColors(cCore, cMid, cTip, v * (0.45 + 0.55 * variantBright), 0.44, target);
      if (variant === 0) {
        target.lerp(cCore, (1 - v) * 0.65);
      } else {
        target.lerp(cCore, (1 - smoothstep(0.0, 0.3, v)) * 0.48);
      }
    },
  });
}

function buildCalyxBractGeometry(palette: ChrysanthemumPalette): THREE.BufferGeometry {
  const cTop = hexToColor(palette.stemTop);
  const cBot = hexToColor(palette.stemBottom);
  return buildParametricSurface({
    uSegments: 4,
    vSegments: 6,
    evaluate: (u, v, target) => {
      const s = u * 2 - 1;
      const w = 0.11 * Math.sin(Math.pow(v, 0.65) * Math.PI);
      const y = -0.18 + v * 0.36;
      const z = 0.22 + v * 0.26 - Math.pow(v, 2.0) * 0.08;
      target.set(s * w, y, z);
    },
    colorAt: (_u, v, _pos, target) => {
      target.copy(cBot).lerp(cTop, v);
    },
  });
}

export function createChrysanthemumInstance(
  initialParams: ParameterValues,
  initialSeed: number
): SpeciesInstance {
  let prev = normalizeState(initialParams, initialSeed);
  const initPalette = CHRYSANTHEMUM_PALETTES[prev.paletteIdx];

  const root = new THREE.Group();
  root.name = 'chrysanthemum-root';

  const head = new THREE.Group();
  head.name = 'chrysanthemum-head';
  head.position.set(0, 0.14, 0);
  root.add(head);

  // Persistent satin-velvet botanical petal material (0 shader recompiles)
  const petalMat = createBotanicalPetalMaterial({
    sheenColor: initPalette.tip,
    subsurfaceColor: initPalette.subsurface,
    veinColor: initPalette.vein,
    veinStrength: 0.10,
    veinFrequency: 14.0,
    roughness: 0.58,
    sheen: 0.56,
    sheenRoughness: 0.6,
    subsurfaceStrength: 0.35,
  });
  const stemMat = createSharedStemMaterial(true);

  // 1. Three InstancedMesh Variants (Inner, Mid, Outer curled narrow petals)
  const variantGeos: [THREE.BufferGeometry, THREE.BufferGeometry, THREE.BufferGeometry] = [
    buildChrysanthemumVariantGeometry(0, prev, initPalette),
    buildChrysanthemumVariantGeometry(1, prev, initPalette),
    buildChrysanthemumVariantGeometry(2, prev, initPalette),
  ];

  const variantMeshes: [THREE.InstancedMesh, THREE.InstancedMesh, THREE.InstancedMesh] = [
    new THREE.InstancedMesh(variantGeos[0], petalMat, VARIANT_CAPS[0]),
    new THREE.InstancedMesh(variantGeos[1], petalMat, VARIANT_CAPS[1]),
    new THREE.InstancedMesh(variantGeos[2], petalMat, VARIANT_CAPS[2]),
  ];
  variantMeshes[0].name = 'chrysanthemum-petals-inner';
  variantMeshes[1].name = 'chrysanthemum-petals-mid';
  variantMeshes[2].name = 'chrysanthemum-petals-outer';
  head.add(variantMeshes[0], variantMeshes[1], variantMeshes[2]);

  // 2. Shingled Green Involucre Calyx Cup
  const calyxGeo = buildCalyxBractGeometry(initPalette);
  const calyxInstanced = new THREE.InstancedMesh(calyxGeo, stemMat, CALYX_BRACT_COUNT);
  calyxInstanced.name = 'chrysanthemum-calyx';
  const dummy = new THREE.Object3D();
  for (let i = 0; i < CALYX_BRACT_COUNT; i++) {
    const ring = i % 2;
    const a = (i / CALYX_BRACT_COUNT) * Math.PI * 2;
    dummy.position.set(0, ring === 0 ? -0.06 : -0.14, 0);
    dummy.rotation.set(0, a, 0);
    dummy.rotateX(ring === 0 ? 0.25 : 0.55);
    dummy.scale.setScalar(ring === 0 ? 1.0 : 0.85);
    dummy.updateMatrix();
    calyxInstanced.setMatrixAt(i, dummy.matrix);
  }
  calyxInstanced.instanceMatrix.needsUpdate = true;
  head.add(calyxInstanced);

  // 3. Sturdy Curved Botanical Stem
  const makeStemCurve = (rng: SeededRNG) => {
    const swayX = rng.signed() * 0.09;
    const swayZ = rng.signed() * 0.06;
    return new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0.08, 0),
      new THREE.Vector3(swayX * 0.3, -0.52, swayZ * 0.3),
      new THREE.Vector3(swayX * 0.8, -1.26, swayZ * 0.6),
      new THREE.Vector3(swayX, -1.96, swayZ * 0.4),
    ]);
  };

  const stemGeo = buildTaperedStemGeometry(makeStemCurve(new SeededRNG(prev.seed).fork('stem')), {
    tubularSegments: 22,
    radialSegments: 9,
    radiusAt: (t) => lerp(0.085, 0.065, smoothstep(0.0, 0.2, t)),
    fluteAmplitude: 0.03,
    fluteCount: 6,
    colorAt: (t, _a, target) => {
      target.copy(hexToColor(initPalette.stemTop)).lerp(hexToColor(initPalette.stemBottom), t);
    },
  });
  const stemMesh = new THREE.Mesh(stemGeo, stemMat);
  stemMesh.name = 'chrysanthemum-stem';
  root.add(stemMesh);

  const tmpColor = new THREE.Color();
  const cWhite = new THREE.Color('#ffffff');

  const updatePetalInstances = (
    st: NormalizedChrysanthemumState,
    updateTransforms: boolean,
    updateColors: boolean
  ) => {
    const rng = new SeededRNG(st.seed).fork('mum-phyllotaxis');
    const total = st.petalCount;

    const innerCount = Math.min(VARIANT_CAPS[0], Math.round(total * VARIANT_FRACS[0]));
    const midCount = Math.min(VARIANT_CAPS[1], Math.round(total * VARIANT_FRACS[1]));
    const outerCount = Math.min(VARIANT_CAPS[2], Math.max(1, total - innerCount - midCount));

    variantMeshes[0].count = innerCount;
    variantMeshes[1].count = midCount;
    variantMeshes[2].count = outerCount;

    const counts = [innerCount, midCount, outerCount];
    let globalIdx = 0;

    for (let vIdx = 0; vIdx < 3; vIdx++) {
      const mesh = variantMeshes[vIdx];
      const count = counts[vIdx];

      for (let i = 0; i < count; i++) {
        const frac = (globalIdx + 0.5) / total; // 0 (center) -> 1 (outermost skirt)
        const radialT = Math.sqrt(frac);
        const theta = globalIdx * GOLDEN_ANGLE + rng.signed() * 0.14 * st.irregularity;

        const pitchNoise = rng.signed() * 0.22 * st.irregularity;
        const rollNoise = rng.signed() * 0.26 * st.irregularity;
        const lenNoise = 1 + rng.signed() * 0.18 * st.irregularity;
        const widNoise = 1 + rng.signed() * 0.14 * st.irregularity;
        const hueNoise = rng.signed() * 0.022;
        const lightNoise = rng.signed() * 0.06;
        globalIdx++;

        if (updateTransforms) {
          // Concentric domed receptacle placement: inner petals sit high & tight, outer lower & wider
          const r = radialT * 0.40;
          const yDome = Math.cos(radialT * Math.PI * 0.5) * 0.24 - radialT * 0.08;

          // Elevation pitch: inner petals shoot steep upward (~65 deg), outer layers fan progressively downward
          const basePitch = lerp(-1.12, 0.34, Math.pow(radialT, 0.92));

          dummy.position.set(Math.sin(theta) * r, yDome, Math.cos(theta) * r);
          // Local petal extends along +Z -> rotateY(theta) aims radially outward
          dummy.rotation.set(0, theta, 0);
          dummy.rotateX(basePitch + pitchNoise);
          dummy.rotateZ(rollNoise);
          const progressiveScale = lerp(0.76, 1.08, radialT);
          dummy.scale.set(
            widNoise * progressiveScale,
            lenNoise * progressiveScale,
            lenNoise * progressiveScale
          );
          dummy.updateMatrix();
          mesh.setMatrixAt(i, dummy.matrix);
        }

        if (updateColors) {
          tmpColor.copy(cWhite);
          tmpColor.offsetHSL(hueNoise, 0, lerp(-0.10, 0.04, radialT) + lightNoise);
          mesh.setColorAt(i, tmpColor);
        }
      }

      if (updateTransforms) mesh.instanceMatrix.needsUpdate = true;
      if (updateColors && mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  };

  updatePetalInstances(prev, true, true);

  const update = (nextParams: ParameterValues, nextSeed: number): void => {
    const next = normalizeState(nextParams, nextSeed);

    const seedChanged = next.seed !== prev.seed;
    const paletteChanged = next.paletteIdx !== prev.paletteIdx;
    const countChanged = next.petalCount !== prev.petalCount;
    const lengthChanged = next.petalLength !== prev.petalLength;
    const widthChanged = next.petalWidth !== prev.petalWidth;
    const curlChanged = next.curlIntensity !== prev.curlIntensity;
    const irregChanged = next.irregularity !== prev.irregularity;

    const palette = CHRYSANTHEMUM_PALETTES[next.paletteIdx];

    if (paletteChanged) {
      updateBotanicalPetalMaterial(petalMat, {
        sheenColor: palette.tip,
        subsurfaceColor: palette.subsurface,
        veinColor: palette.vein,
      });
    }

    // 1. Update only the 3 tiny variant geometries in-place
    const variantShapeDirty = lengthChanged || widthChanged || curlChanged;
    if (variantShapeDirty || paletteChanged) {
      buildChrysanthemumVariantGeometry(0, next, palette, variantGeos[0], variantShapeDirty, paletteChanged);
      buildChrysanthemumVariantGeometry(1, next, palette, variantGeos[1], variantShapeDirty, paletteChanged);
      buildChrysanthemumVariantGeometry(2, next, palette, variantGeos[2], variantShapeDirty, paletteChanged);
    }

    // 2. Update instanced matrices / counts / colors
    const instancesDirty = seedChanged || countChanged || irregChanged;
    if (instancesDirty || paletteChanged) {
      updatePetalInstances(next, instancesDirty, seedChanged || countChanged || paletteChanged);
    }

    // 3. Update stem only on seed or palette change
    if (seedChanged || paletteChanged) {
      const curve = makeStemCurve(new SeededRNG(next.seed).fork('stem'));
      buildTaperedStemGeometry(curve, {
        tubularSegments: 22,
        radialSegments: 9,
        targetGeometry: stemGeo,
        updatePositions: seedChanged,
        updateColors: paletteChanged,
        radiusAt: (t) => lerp(0.085, 0.065, smoothstep(0.0, 0.2, t)),
        fluteAmplitude: 0.03,
        fluteCount: 6,
        colorAt: (t, _a, target) => {
          target.copy(hexToColor(palette.stemTop)).lerp(hexToColor(palette.stemBottom), t);
        },
      });
    }

    prev = next;
  };

  return {
    group: root,
    update,
    dispose: () => disposeObject3D(root),
  };
}

export function randomizeChrysanthemumParams(seed: number): ParameterValues {
  const rng = new SeededRNG(seed ^ 0x7f4a7c15);
  const round2 = (v: number) => Math.round(v * 100) / 100;
  return {
    petalCount: Math.round(rng.range(140, 310) / 10) * 10,
    petalLength: round2(rng.range(0.82, 1.32)),
    petalWidth: round2(rng.range(0.76, 1.32)),
    curlIntensity: round2(rng.range(-0.25, 1.12)),
    irregularity: round2(rng.range(0.12, 0.78)),
    colorPalette: rng.int(0, CHRYSANTHEMUM_PALETTES.length - 1),
  };
}

export const chrysanthemumSpecies: SpeciesDefinition = {
  id: 'chrysanthemum',
  numericId: 5,
  name: 'Chrysanthemum',
  implemented: true,
  parameters: CHRYSANTHEMUM_PARAMETERS,
  camera: {
    distance: 6.0,
    elevation: 0.46,
    azimuth: 0.28,
    studioTargetY: -0.26,
    viewerTargetY: 0.12,
    minDistance: 2.4,
    maxDistance: 11.0,
  },
  createInstance: createChrysanthemumInstance,
  generate: (params, seed) => createChrysanthemumInstance(params, seed).group,
  randomizeParams: randomizeChrysanthemumParams,
};
