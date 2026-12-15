import * as THREE from 'three';
import {
  createSharedCoreMaterial,
  createSharedStemMaterial,
} from '../../geometry/botanicalMaterial';
import { clamp, hexToColor, lerp, smoothstep } from '../../geometry/color';
import { disposeObject3D } from '../../geometry/dispose';
import { buildParametricSurface } from '../../geometry/parametricSurface';
import { buildTaperedStemGeometry } from '../../geometry/stem';
import { fbm2D, SeededRNG } from '../../prng';
import type {
  ParameterDef,
  ParameterValues,
  SpeciesDefinition,
  SpeciesInstance,
} from '../../types';
import { createStargazerMaterial, updateStargazerMaterial } from './material';
import {
  STARGAZER_PALETTES,
  STARGAZER_SWATCHES,
  type StargazerPalette,
} from './palettes';

export const STARGAZER_PARAMETERS: readonly ParameterDef[] = [
  {
    kind: 'range',
    key: 'tepalLength',
    label: 'Tepal Length',
    min: 0.75,
    max: 1.40,
    step: 0.01,
    default: 1.06,
    precision: 2,
  },
  {
    kind: 'range',
    key: 'tepalWidth',
    label: 'Tepal Width',
    min: 0.70,
    max: 1.40,
    step: 0.01,
    default: 1.04,
    precision: 2,
  },
  {
    kind: 'range',
    key: 'recurve',
    label: 'Recurve',
    min: 0.0,
    max: 1.0,
    step: 0.01,
    default: 0.32,
    precision: 2,
  },
  {
    kind: 'range',
    key: 'edgeRuffling',
    label: 'Edge Ruffling',
    min: 0.0,
    max: 1.0,
    step: 0.01,
    default: 0.42,
    precision: 2,
  },
  {
    kind: 'range',
    key: 'stamenSpread',
    label: 'Stamen Spread',
    min: 0.25,
    max: 1.25,
    step: 0.01,
    default: 0.68,
    precision: 2,
  },
  {
    kind: 'palette',
    key: 'colorPalette',
    label: 'Color Palette',
    default: 0,
    swatches: STARGAZER_SWATCHES,
  },
] as const;

interface NormalizedStargazerState {
  seed: number;
  tepalLength: number;
  tepalWidth: number;
  recurve: number;
  edgeRuffling: number;
  stamenSpread: number;
  paletteIdx: number;
}

function normalizeState(params: ParameterValues, seed: number): NormalizedStargazerState {
  return {
    seed: seed >>> 0,
    tepalLength: clamp(params.tepalLength ?? 1.06, 0.75, 1.40),
    tepalWidth: clamp(params.tepalWidth ?? 1.04, 0.70, 1.40),
    recurve: clamp(params.recurve ?? 0.32, 0.0, 1.0),
    edgeRuffling: clamp(params.edgeRuffling ?? 0.42, 0.0, 1.0),
    stamenSpread: clamp(params.stamenSpread ?? 0.68, 0.25, 1.25),
    paletteIdx: clamp(Math.round(params.colorPalette ?? 0), 0, STARGAZER_PALETTES.length - 1),
  };
}

/**
 * Builds or updates one of the 6 sweeping star-shaped Stargazer Lily tepals (16x22 = 704 tris).
 * Local space: rises forward out of a true trumpet throat (+Z) while sweeping proudly
 * outward along +Y into a wide, open 6-pointed star, with only the outer tips gently
 * arching back according to `recurve`.
 */
function buildStargazerTepalGeometry(
  st: NormalizedStargazerState,
  whorl: 'inner' | 'outer',
  rng: SeededRNG,
  targetGeometry?: THREE.BufferGeometry,
  updatePositions = true
): THREE.BufferGeometry {
  const isInner = whorl === 'inner';
  const lenVar = 1 + rng.signed() * 0.028;
  const widVar = 1 + rng.signed() * 0.035;
  const curlVar = 1 + rng.signed() * 0.06;
  const phase = rng.range(0, Math.PI * 2);
  const noiseSeed = rng.int(1, 99999);

  // Inner petals are slightly broader & fuller than outer sepals
  const L = 1.60 * st.tepalLength * (isInner ? 1.0 : 0.98) * lenVar;
  const W = 0.44 * st.tepalWidth * (isInner ? 1.10 : 0.90) * widVar;
  const recurve = st.recurve * curlVar;
  const ruffle = st.edgeRuffling;

  return buildParametricSurface({
    uSegments: 16,
    vSegments: 22,
    targetGeometry,
    updatePositions,
    updateColors: false,
    evaluate: (u, v, target) => {
      const s = u * 2 - 1; // [-1, 1] left-to-right across tepal
      const absS = Math.abs(s);

      // Graceful lance-ovate Oriental lily outline: narrow funnel claw -> broad blade -> pointed apex
      const bladeEnv = Math.pow(Math.sin(Math.pow(v, 0.72) * Math.PI), 0.80);
      const baseNeck = 0.13 * (1 - smoothstep(0.0, 0.24, v));
      const tipPoint = 1 - smoothstep(0.74, 1.0, v) * 0.34;
      const halfW = (baseNeck + 0.94 * bladeEnv) * tipPoint * W;

      // Proud open Stargazer star-trumpet spine:
      // 1) Trumpet throat (v=0..0.35): projects smoothly forward (+Z) while flaring outward (+Y)
      // 2) Wide open star face (v=0.35..0.75): extends proudly outward radially (+Y)
      // 3) Soft graceful tip arch (v=0.65..1.0): outer tips relax & gently curve back by `recurve`
      const throatForward = Math.sin(Math.pow(v, 0.68) * Math.PI * 0.62) * 0.56 * L;
      const tipZone = smoothstep(0.42, 1.0, v);
      const tipArchZ = Math.pow(tipZone, 2.0) * (0.14 + recurve * 0.68) * L;
      // Subtle radial foreshortening only at high recurve so the star stays wide and proud
      const tipFoldY = Math.pow(smoothstep(0.68, 1.0, v), 2.1) * recurve * 0.16 * L;

      const spineY = 0.04 + Math.pow(v, 0.92) * 0.96 * L - tipFoldY;
      const spineZ = throatForward - tipArchZ;

      // Sculpted Stargazer cross-section:
      // Deep central nectar furrow down s=0, gently arched cheeks, cupped trumpet base
      const centralGroove =
        -Math.exp(-s * s * 15.0) * 0.072 * st.tepalWidth * Math.sin(v * Math.PI * 0.92);
      const cheekArch =
        Math.sin(absS * Math.PI) * 0.042 * st.tepalWidth * Math.sin(v * Math.PI * 0.94);
      const throatCup =
        (s * s) * 0.09 * st.tepalWidth * (1 - smoothstep(0.06, 0.38, v));

      // Delicate Stargazer undulating ruffled white margins
      const marginMask =
        Math.pow(absS, 1.75) * smoothstep(0.16, 0.36, v) * (1 - smoothstep(0.86, 1.0, v));
      const ruffleWave =
        Math.sin(v * Math.PI * 6.5 + phase + s * 1.2) * 0.058 * ruffle * marginMask;
      const organic =
        fbm2D(u * 2.8, v * 3.4, noiseSeed, 2) * 0.014 * smoothstep(0.18, 0.9, v);

      // Subtle micro-papillae relief in the spotted lower-mid throat
      const papillaZone =
        smoothstep(0.14, 0.24, v) *
        (1 - smoothstep(0.54, 0.70, v)) *
        (1 - smoothstep(0.45, 0.72, absS));
      const papillae =
        Math.pow(0.5 + 0.5 * Math.sin(u * 38.0 + v * 46.0), 4.0) * 0.008 * papillaZone;

      target.set(
        s * halfW,
        spineY,
        spineZ + centralGroove + cheekArch + throatCup + ruffleWave + organic + papillae
      );
    },
  });
}

/**
 * Sleek, narrow, tapered twin-lobed versatile lily anther (8x8 = 128 tris).
 * Replaces thick blunt capsules with an authentic almond-tapered pollen sac.
 */
function buildLilyAntherGeometry(): THREE.BufferGeometry {
  return buildParametricSurface({
    uSegments: 8,
    vSegments: 8,
    closedU: true,
    evaluate: (u, v, target) => {
      const a = u * Math.PI * 2;
      const y = (v - 0.5) * 0.175; // slender ~0.175 length
      const profile = Math.sin(v * Math.PI);
      // Slight central pollen cleft (twin-lobed cross section)
      const cleft = 1.0 - 0.22 * Math.pow(Math.abs(Math.sin(a)), 2.5);
      const rX = 0.022 * profile * cleft;
      const rZ = 0.015 * profile;
      // Subtle botanical crescent bend along length
      const bowZ = Math.sin(v * Math.PI) * 0.014;
      target.set(Math.cos(a) * rX, y, Math.sin(a) * rZ + bowZ);
    },
  });
}

/**
 * Slender whorled lanceolate lily leaf curving gracefully outward from the stem (6x10 = 120 tris).
 */
function buildLilyLeafGeometry(
  palette: StargazerPalette,
  targetGeometry?: THREE.BufferGeometry,
  updatePositions = true,
  updateColors = true
): THREE.BufferGeometry {
  const cTop = hexToColor(palette.stemTop);
  const cBot = hexToColor(palette.stemBottom);

  return buildParametricSurface({
    uSegments: 6,
    vSegments: 10,
    targetGeometry,
    updatePositions,
    updateColors,
    evaluate: (u, v, target) => {
      const s = u * 2 - 1;
      const w = 0.14 * Math.sin(Math.pow(v, 0.65) * Math.PI) * (1 - smoothstep(0.75, 1.0, v) * 0.4);
      const y = v * 0.88 - Math.pow(v, 2.3) * 0.28;
      const z = Math.sin(v * Math.PI * 0.55) * 0.24 - Math.pow(v, 2.1) * 0.34;
      const groove = -Math.exp(-s * s * 12) * 0.018 * Math.sin(v * Math.PI);
      target.set(s * w, y, z + groove);
    },
    colorAt: (_u, v, _pos, target) => {
      target.copy(cBot).lerp(cTop, smoothstep(0.05, 0.85, v));
    },
  });
}

export function createStargazerInstance(
  initialParams: ParameterValues,
  initialSeed: number
): SpeciesInstance {
  let prev = normalizeState(initialParams, initialSeed);
  const initPalette = STARGAZER_PALETTES[prev.paletteIdx];

  const root = new THREE.Group();
  root.name = 'stargazer-root';

  // Blossom head gazes proudly slightly upward toward the studio light
  const head = new THREE.Group();
  head.name = 'stargazer-head';
  head.position.set(0, 0.26, -0.08);
  head.rotation.x = -0.20;
  root.add(head);

  // Persistent materials (0 shader recompiles while editing)
  const tepalMat = createStargazerMaterial(initPalette, prev.seed);
  const filamentMat = createSharedCoreMaterial(initPalette.filament, 0.48, true);
  const antherMat = createSharedCoreMaterial(initPalette.anther, 0.92, false);
  const stigmaMat = createSharedCoreMaterial(initPalette.throat, 0.42, false);
  const stemMat = createSharedStemMaterial(true);

  // 1. Six Dramatic Open Star-Arranged Tepals (3 outer + 3 inner)
  const tepalEntries: Array<{
    mesh: THREE.Mesh;
    whorl: 'inner' | 'outer';
    angle: number;
    key: string;
  }> = [];

  for (let i = 0; i < 6; i++) {
    const isOuter = i < 3;
    const idx = i % 3;
    // Outer sepals at 0°, 120°, 240°; inner broader petals interleaved at 60°, 180°, 300°
    const angle = (idx / 3) * Math.PI * 2 + (isOuter ? 0 : Math.PI / 3);
    const key = isOuter ? `outer-${idx}` : `inner-${idx}`;
    const geo = buildStargazerTepalGeometry(
      prev,
      isOuter ? 'outer' : 'inner',
      new SeededRNG(prev.seed).fork(key)
    );
    const mesh = new THREE.Mesh(geo, tepalMat);
    mesh.name = `stargazer-tepal-${key}`;
    mesh.position.set(0, 0, isOuter ? -0.025 : 0.015);
    mesh.rotation.set(0, 0, angle);
    // Outer whorl opens slightly flatter behind inner whorl so all 6 points read clearly
    mesh.rotateX(isOuter ? -0.05 : 0.05);
    head.add(mesh);
    tepalEntries.push({ mesh, whorl: isOuter ? 'outer' : 'inner', angle, key });
  }

  // 2. Six Delicate Arching Stamens + Tapered Matte Cinnamon Anthers
  const filamentGeos: THREE.BufferGeometry[] = [];
  const filamentMeshes: THREE.Mesh[] = [];
  const antherGeo = buildLilyAntherGeometry();
  const antherInstanced = new THREE.InstancedMesh(antherGeo, antherMat, 6);
  antherInstanced.name = 'stargazer-anthers';
  head.add(antherInstanced);

  const makeFilamentCurve = (
    index: number,
    spread: number,
    tepalLen: number,
    rng: SeededRNG
  ): { curve: THREE.CatmullRomCurve3; tip: THREE.Vector3; angle: number } => {
    const angle = (index / 6) * Math.PI * 2 + Math.PI / 6 + rng.signed() * 0.05;
    const lenScale = (0.68 + 0.30 * tepalLen) * (0.95 + rng.next() * 0.10);
    const rMid = (0.10 + 0.18 * spread) * lenScale;
    const rTip = (0.16 + 0.34 * spread) * lenScale;
    const zMid = 0.56 * lenScale;
    const zTip = 0.90 * lenScale;

    const c = Math.cos(angle);
    const s = Math.sin(angle);
    // Graceful upward calligraphic lift at the stamen tips
    const liftY = 0.07 * lenScale;
    const tip = new THREE.Vector3(c * rTip, s * rTip + liftY, zTip);

    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(c * 0.028, s * 0.028, 0.0),
      new THREE.Vector3(c * (rMid * 0.45), s * (rMid * 0.45) - 0.02, zMid * 0.52),
      new THREE.Vector3(c * rMid, s * rMid + liftY * 0.25, zMid * 0.94),
      tip,
    ]);
    return { curve, tip, angle };
  };

  const dummy = new THREE.Object3D();

  const syncStamensAndPistil = (
    st: NormalizedStargazerState,
    init: boolean,
    updatePositions: boolean,
    updateColors: boolean
  ) => {
    const palette = STARGAZER_PALETTES[st.paletteIdx];
    const cThroat = hexToColor(palette.throat);
    const cFil = hexToColor(palette.filament);
    const rng = new SeededRNG(st.seed).fork('stamens');

    for (let i = 0; i < 6; i++) {
      const { curve, tip, angle } = makeFilamentCurve(i, st.stamenSpread, st.tepalLength, rng);
      const geo = buildTaperedStemGeometry(curve, {
        tubularSegments: 14,
        radialSegments: 6,
        targetGeometry: init ? undefined : filamentGeos[i],
        updatePositions,
        updateColors,
        radiusAt: (t) => lerp(0.016, 0.0065, t),
        colorAt: (t, _a, target) => {
          target.copy(cThroat).lerp(cFil, smoothstep(0.06, 0.72, t));
        },
      });
      if (init) {
        filamentGeos.push(geo);
        const mesh = new THREE.Mesh(geo, filamentMat);
        mesh.name = `stargazer-filament-${i}`;
        head.add(mesh);
        filamentMeshes.push(mesh);
      }

      if (updatePositions) {
        dummy.position.copy(tip);
        dummy.rotation.set(0, 0, angle + Math.PI * 0.5);
        dummy.rotateX(0.36 + rng.signed() * 0.14);
        dummy.rotateZ(rng.signed() * 0.18);
        const s = 0.88 + 0.14 * st.tepalLength;
        dummy.scale.set(s, s, s);
        dummy.updateMatrix();
        antherInstanced.setMatrixAt(i, dummy.matrix);
      }
    }
    if (updatePositions) {
      antherInstanced.instanceMatrix.needsUpdate = true;
    }

    // Central tall arching pistil (style) + 3-lobed stigma reaching gracefully past the stamens
    const pistilLen = 0.82 + 0.32 * st.tepalLength;
    const pistilTip = new THREE.Vector3(0.01, 0.14 * st.stamenSpread + 0.04, 1.04 * pistilLen);
    const pistilCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0, -0.02),
      new THREE.Vector3(0, -0.02, 0.42 * pistilLen),
      new THREE.Vector3(0.005, 0.05 * st.stamenSpread, 0.80 * pistilLen),
      pistilTip,
    ]);

    const pGeo = buildTaperedStemGeometry(pistilCurve, {
      tubularSegments: 14,
      radialSegments: 7,
      targetGeometry: init ? undefined : pistilMesh.geometry,
      updatePositions,
      updateColors,
      radiusAt: (t) => lerp(0.026, 0.014, smoothstep(0.0, 0.85, t)),
      colorAt: (t, _a, target) => {
        target.copy(cThroat).lerp(cFil, smoothstep(0.35, 0.95, t));
      },
    });
    if (init) {
      pistilMesh.geometry = pGeo;
    }
    if (updatePositions) {
      stigmaMesh.position.copy(pistilTip);
      stigmaMesh.scale.setScalar(0.82 + 0.14 * st.tepalLength);
    }
  };

  const pistilMesh = new THREE.Mesh(undefined, filamentMat);
  pistilMesh.name = 'stargazer-pistil';
  head.add(pistilMesh);

  const stigmaGeo = buildParametricSurface({
    uSegments: 12,
    vSegments: 8,
    closedU: true,
    evaluate: (u, v, target) => {
      const a = u * Math.PI * 2;
      const phi = v * Math.PI;
      const lobes = 1.0 + 0.28 * Math.cos(a * 3.0);
      const r = 0.042 * Math.sin(phi) * lobes;
      target.set(Math.cos(a) * r, Math.sin(a) * r, Math.cos(phi) * 0.032);
    },
  });
  const stigmaMesh = new THREE.Mesh(stigmaGeo, stigmaMat);
  stigmaMesh.name = 'stargazer-stigma';
  head.add(stigmaMesh);

  syncStamensAndPistil(prev, true, true, true);

  // 3. Sturdy Curved Stem + Whorled Lanceolate Lily Leaves
  const makeStemCurve = (rng: SeededRNG) => {
    const swayX = rng.signed() * 0.09;
    const swayZ = rng.signed() * 0.07;
    return new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0.24, -0.10),
      new THREE.Vector3(0.02 + swayX * 0.2, 0.04, -0.44),
      new THREE.Vector3(-0.04 + swayX * 0.6, -0.68, -0.54 + swayZ * 0.4),
      new THREE.Vector3(-0.10 + swayX, -1.52, -0.46 + swayZ * 0.6),
      new THREE.Vector3(-0.14 + swayX * 1.1, -2.08, -0.36 + swayZ * 0.5),
    ]);
  };

  const stemGeo = buildTaperedStemGeometry(makeStemCurve(new SeededRNG(prev.seed).fork('stem')), {
    tubularSegments: 24,
    radialSegments: 9,
    radiusAt: (t) => lerp(0.066, 0.060, t),
    colorAt: (t, _a, target) => {
      target.copy(hexToColor(initPalette.stemTop)).lerp(hexToColor(initPalette.stemBottom), t);
    },
  });
  const stemMesh = new THREE.Mesh(stemGeo, stemMat);
  stemMesh.name = 'stargazer-stem';
  root.add(stemMesh);

  const leafGeo = buildLilyLeafGeometry(initPalette);
  const leafInstanced = new THREE.InstancedMesh(leafGeo, stemMat, 4);
  leafInstanced.name = 'stargazer-leaves';
  const leafHeights = [-0.78, -0.96, -1.24, -1.44];
  const leafAngles = [-0.85, 1.35, -2.15, 0.45];
  for (let i = 0; i < 4; i++) {
    dummy.position.set(-0.06, leafHeights[i], -0.50);
    dummy.rotation.set(0, leafAngles[i], 0);
    dummy.rotateX(0.68 + (i % 2) * 0.14);
    const s = 0.86 + (i % 2) * 0.16;
    dummy.scale.set(s, s, s);
    dummy.updateMatrix();
    leafInstanced.setMatrixAt(i, dummy.matrix);
  }
  leafInstanced.instanceMatrix.needsUpdate = true;
  root.add(leafInstanced);

  const update = (nextParams: ParameterValues, nextSeed: number): void => {
    const next = normalizeState(nextParams, nextSeed);

    const seedChanged = next.seed !== prev.seed;
    const paletteChanged = next.paletteIdx !== prev.paletteIdx;
    const tepalsDirty =
      seedChanged ||
      next.tepalLength !== prev.tepalLength ||
      next.tepalWidth !== prev.tepalWidth ||
      next.recurve !== prev.recurve ||
      next.edgeRuffling !== prev.edgeRuffling;
    const stamensDirty =
      seedChanged ||
      next.stamenSpread !== prev.stamenSpread ||
      next.tepalLength !== prev.tepalLength;

    const palette = STARGAZER_PALETTES[next.paletteIdx];

    if (paletteChanged || seedChanged) {
      updateStargazerMaterial(tepalMat, {
        palette: paletteChanged ? palette : undefined,
        seed: seedChanged ? next.seed : undefined,
      });
      if (paletteChanged) {
        filamentMat.color.set(palette.filament);
        antherMat.color.set(palette.anther);
        stigmaMat.color.set(palette.throat);
      }
    }

    if (tepalsDirty) {
      const rng = new SeededRNG(next.seed);
      for (const entry of tepalEntries) {
        buildStargazerTepalGeometry(
          next,
          entry.whorl,
          rng.fork(entry.key),
          entry.mesh.geometry,
          true
        );
      }
    }

    if (stamensDirty || paletteChanged) {
      syncStamensAndPistil(next, false, stamensDirty, paletteChanged);
    }

    if (seedChanged || paletteChanged) {
      const curve = makeStemCurve(new SeededRNG(next.seed).fork('stem'));
      buildTaperedStemGeometry(curve, {
        tubularSegments: 24,
        radialSegments: 9,
        targetGeometry: stemGeo,
        updatePositions: seedChanged,
        updateColors: paletteChanged,
        radiusAt: (t) => lerp(0.066, 0.060, t),
        colorAt: (t, _a, target) => {
          target.copy(hexToColor(palette.stemTop)).lerp(hexToColor(palette.stemBottom), t);
        },
      });
      buildLilyLeafGeometry(palette, leafGeo, false, paletteChanged);
    }

    prev = next;
  };

  return {
    group: root,
    update,
    dispose: () => disposeObject3D(root),
  };
}

export function randomizeStargazerParams(seed: number): ParameterValues {
  const rng = new SeededRNG(seed ^ 0x3b9aca07);
  const round2 = (v: number) => Math.round(v * 100) / 100;
  return {
    tepalLength: round2(rng.range(0.86, 1.32)),
    tepalWidth: round2(rng.range(0.82, 1.28)),
    recurve: round2(rng.range(0.14, 0.72)),
    edgeRuffling: round2(rng.range(0.16, 0.80)),
    stamenSpread: round2(rng.range(0.40, 1.05)),
    colorPalette: rng.int(0, STARGAZER_PALETTES.length - 1),
  };
}

export const stargazerSpecies: SpeciesDefinition = {
  id: 'stargazer',
  numericId: 4,
  name: 'Stargazer',
  implemented: true,
  parameters: STARGAZER_PARAMETERS,
  camera: {
    distance: 7.6,
    elevation: 0.18,
    azimuth: 0.22,
    studioTargetY: -0.22,
    viewerTargetY: 0.06,
    minDistance: 2.6,
    maxDistance: 12.5,
  },
  createInstance: createStargazerInstance,
  generate: (params, seed) => createStargazerInstance(params, seed).group,
  randomizeParams: randomizeStargazerParams,
};
