import * as THREE from 'three';
import {
  createBotanicalPetalMaterial,
  createSharedCoreMaterial,
  createSharedStemMaterial,
  updateBotanicalPetalMaterial,
} from '../../geometry/botanicalMaterial';
import { clamp, hexToColor, lerp, mixThreeColors, smoothstep } from '../../geometry/color';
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
import { TULIP_PALETTES, TULIP_SWATCHES, type TulipPalette } from './palettes';

export const TULIP_PARAMETERS: readonly ParameterDef[] = [
  {
    kind: 'range',
    key: 'petalLength',
    label: 'Petal Length',
    min: 0.78,
    max: 1.42,
    step: 0.01,
    default: 1.12,
    precision: 2,
  },
  {
    kind: 'range',
    key: 'petalWidth',
    label: 'Petal Width',
    min: 0.72,
    max: 1.38,
    step: 0.01,
    default: 1.06,
    precision: 2,
  },
  {
    kind: 'range',
    key: 'cupDepth',
    label: 'Cup Depth',
    min: 0.28,
    max: 1.25,
    step: 0.01,
    default: 0.80,
    precision: 2,
  },
  {
    kind: 'range',
    key: 'bloomOpenness',
    label: 'Bloom Openness',
    min: 0.05,
    max: 0.95,
    step: 0.01,
    default: 0.30,
    precision: 2,
  },
  {
    kind: 'range',
    key: 'tipShape',
    label: 'Tip Shape',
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
    swatches: TULIP_SWATCHES,
  },
] as const;

interface NormalizedTulipState {
  seed: number;
  petalLength: number;
  petalWidth: number;
  cupDepth: number;
  bloomOpenness: number;
  tipShape: number;
  paletteIdx: number;
}

function normalizeState(params: ParameterValues, seed: number): NormalizedTulipState {
  return {
    seed: seed >>> 0,
    petalLength: clamp(params.petalLength ?? 1.12, 0.78, 1.42),
    petalWidth: clamp(params.petalWidth ?? 1.06, 0.72, 1.38),
    cupDepth: clamp(params.cupDepth ?? 0.80, 0.28, 1.25),
    bloomOpenness: clamp(params.bloomOpenness ?? 0.30, 0.05, 0.95),
    tipShape: clamp(params.tipShape ?? 0.36, 0.0, 1.0),
    paletteIdx: clamp(Math.round(params.colorPalette ?? 0), 0, TULIP_PALETTES.length - 1),
  };
}

/**
 * Builds or updates a single curved cup-shaped tulip tepal (16x20 = 640 tris).
 * Positioned around the vertical Y axis at `azimuthAngle`, with distinct inner/outer
 * whorl geometry so all 6 broad overlapping petals genuinely form a tulip goblet.
 */
function buildTulipPetalGeometry(
  st: NormalizedTulipState,
  whorl: 'inner' | 'outer',
  azimuthAngle: number,
  palette: TulipPalette,
  rng: SeededRNG,
  targetGeometry?: THREE.BufferGeometry,
  updatePositions = true,
  updateColors = true
): THREE.BufferGeometry {
  const isOuter = whorl === 'outer';
  const lengthVar = 1 + rng.signed() * 0.03;
  const widthVar = 1 + rng.signed() * 0.04;
  const tiltVar = rng.signed() * 0.035;
  const noiseSeed = rng.int(1, 99999);

  const L = 1.52 * st.petalLength * (isOuter ? 0.98 : 1.01) * lengthVar;
  const halfAngleMax = (0.56 + 0.30 * st.petalWidth) * (isOuter ? 1.02 : 0.96) * widthVar;
  const baseRadius = isOuter ? 0.14 : 0.095;
  const open = st.bloomOpenness;
  const cup = st.cupDepth;
  const tip = st.tipShape;

  const cBase = hexToColor(palette.base);
  const cBody = hexToColor(palette.body);
  const cEdge = hexToColor(palette.edge);
  const cFlame = hexToColor(palette.flame);

  return buildParametricSurface({
    uSegments: 16,
    vSegments: 20,
    targetGeometry,
    updatePositions,
    updateColors,
    evaluate: (u, v, target) => {
      const s = u * 2 - 1; // [-1, 1] across petal width

      // Tulip width distribution: broad plump belly around v=0.38..0.68, morphing tip by tipShape
      // tip=0 -> broad rounded Darwin tulip crown; tip=1 -> tapered pointed Lily-flowered apex
      const roundedEnv = Math.pow(Math.sin(Math.pow(v, 0.72) * Math.PI), 0.72);
      const pointedEnv = Math.sin(Math.pow(v, 0.85) * Math.PI) * (1 - smoothstep(0.58, 1.0, v) * 0.62);
      const widthEnv = lerp(roundedEnv, pointedEnv, tip);

      // Angular wrap around the flower's central axis (creates genuine overlapping cup!)
      const angularSpan = (0.14 + 0.86 * widthEnv) * halfAngleMax;
      const theta = azimuthAngle + s * angularSpan;

      // Goblet radial profile:
      // 1) Bulbous rounded chalice belly at bottom-mid (v=0.25..0.55) driven by cupDepth
      const belly = Math.sin(Math.pow(v, 0.78) * Math.PI) * (0.28 + 0.34 * cup);
      // 2) Top curves INWARD when closed (teardrop goblet!) and opens gracefully outward with bloomOpenness
      const topSpread = Math.pow(v, 1.55) * lerp(-0.18, 0.92, open) * (isOuter ? 1.08 : 0.94);
      // 3) Pointed Lily-tulip tip recurves gently outward right at the apex
      const tipRecurve = Math.pow(smoothstep(0.68, 1.0, v), 1.8) * tip * (0.12 + 0.24 * open);

      // Cross-sectional concavity (deep spoon-like inward bowl across s)
      const crossCup =
        (1 - s * s) * 0.14 * cup * Math.sin(v * Math.PI) * (1 - open * 0.35);
      // Subtle tulip central midrib crease & margin lift
      const midrib = -Math.exp(-s * s * 18) * 0.014 * Math.sin(v * Math.PI);
      const organic = fbm2D(u * 2.8, v * 3.0, noiseSeed, 2) * 0.014 * smoothstep(0.2, 0.9, v);

      const radius = Math.max(
        0.04,
        baseRadius + belly + topSpread + tipRecurve + crossCup + midrib + organic + v * tiltVar
      );

      // Vertical elevation with soft rounded/pointed top edge elevation
      const edgeDrop = (1 - Math.sqrt(Math.max(0, 1 - s * s * 0.55))) * lerp(0.06, 0.16, tip) * smoothstep(0.65, 1.0, v);
      const heightCompression = 1 - open * 0.26 * Math.pow(v, 1.6);
      const y = v * L * heightCompression - edgeDrop * L;

      target.set(Math.sin(theta) * radius, y, Math.cos(theta) * radius);
    },
    colorAt: (u, v, _pos, target) => {
      const s = Math.abs(u * 2 - 1);
      mixThreeColors(cBase, cBody, cEdge, v, 0.28, target);
      // Classic tulip vertical flame feathering rising along petal center & edges
      const feather =
        (0.5 + 0.5 * Math.cos(s * Math.PI * 5.0)) *
        smoothstep(0.18, 0.72, v) *
        (1 - smoothstep(0.72, 1.0, v) * 0.3);
      target.lerp(cFlame, feather * 0.24);
      // Deep saturated chalice base blotch (classic botanical tulip heart)
      const baseBlotch = 1 - smoothstep(0.04, 0.24, v);
      target.lerp(cBase, baseBlotch * 0.82);
    },
  });
}

/**
 * Tall clasping lance-shaped tulip leaf curving gracefully up alongside the stem.
 */
function buildTulipLeafGeometry(
  side: -1 | 1,
  palette: TulipPalette,
  targetGeometry?: THREE.BufferGeometry,
  updatePositions = true,
  updateColors = true
): THREE.BufferGeometry {
  const cTop = hexToColor(palette.stemTop);
  const cBot = hexToColor(palette.stemBottom);

  return buildParametricSurface({
    uSegments: 8,
    vSegments: 14,
    targetGeometry,
    updatePositions,
    updateColors,
    evaluate: (u, v, target) => {
      const s = u * 2 - 1;
      const w = 0.24 * Math.sin(Math.pow(v, 0.58) * Math.PI) * (1 - smoothstep(0.75, 1.0, v) * 0.35);
      // Clasps the stem at bottom, sweeps gracefully outward & arches at tip
      const curveOut = side * (0.06 + Math.pow(v, 1.45) * 0.62);
      const y = -1.68 + v * 1.56 - Math.pow(v, 2.8) * 0.22;
      const z = Math.sin(v * Math.PI * 0.8) * 0.14 * side;
      // Channelled V-cup cross-section typical of tulip foliage
      const vCup = (s * s) * 0.06 * Math.sin(v * Math.PI);
      target.set(curveOut + s * w * 0.45, y, z + s * w * 0.88 - vCup * side);
    },
    colorAt: (_u, v, _pos, target) => {
      target.copy(cBot).lerp(cTop, smoothstep(0.05, 0.9, v));
    },
  });
}

export function createTulipInstance(
  initialParams: ParameterValues,
  initialSeed: number
): SpeciesInstance {
  let prev = normalizeState(initialParams, initialSeed);
  const initPalette = TULIP_PALETTES[prev.paletteIdx];

  const root = new THREE.Group();
  root.name = 'tulip-root';

  const head = new THREE.Group();
  head.name = 'tulip-head';
  head.position.set(0, -0.04, 0);
  root.add(head);

  // Persistent velvety tulip material (0 shader recompiles)
  const petalMat = createBotanicalPetalMaterial({
    sheenColor: initPalette.edge,
    subsurfaceColor: initPalette.subsurface,
    veinColor: initPalette.flame,
    veinStrength: 0.16,
    veinFrequency: 24.0,
    roughness: 0.50,
    sheen: 0.62,
    sheenRoughness: 0.55,
    subsurfaceStrength: 0.42,
  });
  const stemMat = createSharedStemMaterial(true);
  const coreMat = createSharedCoreMaterial('#ffffff', 0.65, true);
  const antherMat = createSharedCoreMaterial(initPalette.stamen, 0.85, false);

  // 1. Six Individual Parametric Curved Cup Petals (3 inner + 3 outer)
  const petalEntries: Array<{
    mesh: THREE.Mesh;
    whorl: 'inner' | 'outer';
    azimuth: number;
    key: string;
  }> = [];

  for (let i = 0; i < 6; i++) {
    const isOuter = i < 3;
    const idx = i % 3;
    const azimuth = (idx / 3) * Math.PI * 2 + (isOuter ? 0 : Math.PI / 3);
    const key = isOuter ? `outer-${idx}` : `inner-${idx}`;
    const geo = buildTulipPetalGeometry(
      prev,
      isOuter ? 'outer' : 'inner',
      azimuth,
      initPalette,
      new SeededRNG(prev.seed).fork(key)
    );
    const mesh = new THREE.Mesh(geo, petalMat);
    mesh.name = `tulip-petal-${key}`;
    head.add(mesh);
    petalEntries.push({ mesh, whorl: isOuter ? 'outer' : 'inner', azimuth, key });
  }

  // 2. Central Pistil + 6 Stamens nestled inside the chalice
  const pistilGeo = buildParametricSurface({
    uSegments: 10,
    vSegments: 8,
    closedU: true,
    evaluate: (u, v, target) => {
      const a = u * Math.PI * 2;
      const r = (0.045 + 0.02 * Math.sin(v * Math.PI) + 0.015 * Math.cos(a * 3) * smoothstep(0.7, 1, v)) * (1 - smoothstep(0.95, 1, v));
      target.set(Math.cos(a) * r, v * 0.52, Math.sin(a) * r);
    },
    colorAt: (_u, v, _pos, target) => {
      target.set('#89a85d').lerp(new THREE.Color('#ede8b2'), smoothstep(0.5, 1.0, v));
    },
  });
  const pistilMesh = new THREE.Mesh(pistilGeo, coreMat);
  pistilMesh.name = 'tulip-pistil';
  head.add(pistilMesh);

  const antherGeo = new THREE.CapsuleGeometry(0.022, 0.14, 4, 6);
  const stamenInstanced = new THREE.InstancedMesh(antherGeo, antherMat, 6);
  stamenInstanced.name = 'tulip-stamens';
  const dummy = new THREE.Object3D();
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.25;
    dummy.position.set(Math.cos(a) * 0.12, 0.34, Math.sin(a) * 0.12);
    dummy.rotation.set(Math.sin(a) * 0.18, 0, -Math.cos(a) * 0.18);
    dummy.updateMatrix();
    stamenInstanced.setMatrixAt(i, dummy.matrix);
  }
  stamenInstanced.instanceMatrix.needsUpdate = true;
  head.add(stamenInstanced);

  // 3. Tall Slender Stem + 2 Clasping Leaves
  const makeStemCurve = (rng: SeededRNG) => {
    const swayX = rng.signed() * 0.08;
    const swayZ = rng.signed() * 0.06;
    return new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0.02, 0),
      new THREE.Vector3(swayX * 0.3, -0.58, swayZ * 0.3),
      new THREE.Vector3(swayX * 0.8, -1.24, swayZ * 0.6),
      new THREE.Vector3(swayX, -1.88, swayZ * 0.5),
    ]);
  };

  const stemGeo = buildTaperedStemGeometry(makeStemCurve(new SeededRNG(prev.seed).fork('stem')), {
    tubularSegments: 22,
    radialSegments: 10,
    radiusAt: (t) => lerp(0.062, 0.072, t),
    colorAt: (t, _a, target) => {
      target.copy(hexToColor(initPalette.stemTop)).lerp(hexToColor(initPalette.stemBottom), t);
    },
  });
  const stemMesh = new THREE.Mesh(stemGeo, stemMat);
  stemMesh.name = 'tulip-stem';
  root.add(stemMesh);

  const leafLeftGeo = buildTulipLeafGeometry(-1, initPalette);
  const leafLeft = new THREE.Mesh(leafLeftGeo, stemMat);
  leafLeft.name = 'tulip-leaf-left';
  const leafRightGeo = buildTulipLeafGeometry(1, initPalette);
  const leafRight = new THREE.Mesh(leafRightGeo, stemMat);
  leafRight.name = 'tulip-leaf-right';
  leafRight.position.y = -0.14;
  root.add(leafLeft, leafRight);

  const update = (nextParams: ParameterValues, nextSeed: number): void => {
    const next = normalizeState(nextParams, nextSeed);

    const seedChanged = next.seed !== prev.seed;
    const paletteChanged = next.paletteIdx !== prev.paletteIdx;
    const geomDirty =
      seedChanged ||
      next.petalLength !== prev.petalLength ||
      next.petalWidth !== prev.petalWidth ||
      next.cupDepth !== prev.cupDepth ||
      next.bloomOpenness !== prev.bloomOpenness ||
      next.tipShape !== prev.tipShape;

    const palette = TULIP_PALETTES[next.paletteIdx];

    if (paletteChanged) {
      updateBotanicalPetalMaterial(petalMat, {
        sheenColor: palette.edge,
        subsurfaceColor: palette.subsurface,
        veinColor: palette.flame,
      });
      antherMat.color.set(palette.stamen);
    }

    if (geomDirty || paletteChanged) {
      const rng = new SeededRNG(next.seed);
      for (const entry of petalEntries) {
        buildTulipPetalGeometry(
          next,
          entry.whorl,
          entry.azimuth,
          palette,
          rng.fork(entry.key),
          entry.mesh.geometry,
          geomDirty,
          paletteChanged
        );
      }
      // Gently scale pistil & stamens with petalLength so core stays proportional
      if (next.petalLength !== prev.petalLength) {
        const s = 0.85 + 0.15 * next.petalLength;
        pistilMesh.scale.setScalar(s);
        stamenInstanced.scale.setScalar(s);
      }
    }

    if (seedChanged || paletteChanged) {
      const curve = makeStemCurve(new SeededRNG(next.seed).fork('stem'));
      buildTaperedStemGeometry(curve, {
        tubularSegments: 22,
        radialSegments: 10,
        targetGeometry: stemGeo,
        updatePositions: seedChanged,
        updateColors: paletteChanged,
        radiusAt: (t) => lerp(0.062, 0.072, t),
        colorAt: (t, _a, target) => {
          target.copy(hexToColor(palette.stemTop)).lerp(hexToColor(palette.stemBottom), t);
        },
      });
      buildTulipLeafGeometry(-1, palette, leafLeftGeo, false, paletteChanged);
      buildTulipLeafGeometry(1, palette, leafRightGeo, false, paletteChanged);
    }

    prev = next;
  };

  return {
    group: root,
    update,
    dispose: () => disposeObject3D(root),
  };
}

export function randomizeTulipParams(seed: number): ParameterValues {
  const rng = new SeededRNG(seed ^ 0x91e10da5);
  const round2 = (v: number) => Math.round(v * 100) / 100;
  return {
    petalLength: round2(rng.range(0.88, 1.34)),
    petalWidth: round2(rng.range(0.84, 1.30)),
    cupDepth: round2(rng.range(0.42, 1.15)),
    bloomOpenness: round2(rng.range(0.10, 0.78)),
    tipShape: round2(rng.range(0.05, 0.92)),
    colorPalette: rng.int(0, TULIP_PALETTES.length - 1),
  };
}

export const tulipSpecies: SpeciesDefinition = {
  id: 'tulip',
  numericId: 1,
  name: 'Tulip',
  implemented: true,
  parameters: TULIP_PARAMETERS,
  camera: {
    distance: 7.1,
    elevation: 0.24,
    azimuth: 0.28,
    studioTargetY: -0.14,
    viewerTargetY: 0.16,
    minDistance: 2.5,
    maxDistance: 11.5,
  },
  createInstance: createTulipInstance,
  generate: (params, seed) => createTulipInstance(params, seed).group,
  randomizeParams: randomizeTulipParams,
};
