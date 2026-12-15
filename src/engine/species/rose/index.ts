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
import { ROSE_PALETTES, ROSE_SWATCHES, type RosePalette } from './palettes';

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const MAX_TIERS = 7;
// Progressive golden-angle spiral tiers: tight 3-petal central heart scroll -> full outer guard petals
const TIER_PETAL_COUNTS = [3, 4, 5, 6, 7, 8, 9] as const;

export const ROSE_PARAMETERS: readonly ParameterDef[] = [
  {
    kind: 'range',
    key: 'petalLayers',
    label: 'Petal Layers',
    min: 4,
    max: 7,
    step: 1,
    default: 6,
    precision: 0,
  },
  {
    kind: 'range',
    key: 'petalSize',
    label: 'Petal Size',
    min: 0.72,
    max: 1.38,
    step: 0.01,
    default: 1.04,
    precision: 2,
  },
  {
    kind: 'range',
    key: 'curlIntensity',
    label: 'Curl Intensity',
    min: 0.10,
    max: 1.25,
    step: 0.01,
    default: 0.72,
    precision: 2,
  },
  {
    kind: 'range',
    key: 'edgeRuffling',
    label: 'Edge Ruffling',
    min: 0.0,
    max: 1.0,
    step: 0.01,
    default: 0.30,
    precision: 2,
  },
  {
    kind: 'range',
    key: 'bloomOpenness',
    label: 'Bloom Openness',
    min: 0.05,
    max: 1.0,
    step: 0.01,
    default: 0.44,
    precision: 2,
  },
  {
    kind: 'palette',
    key: 'colorPalette',
    label: 'Color Palette',
    default: 0,
    swatches: ROSE_SWATCHES,
  },
] as const;

interface NormalizedRoseState {
  seed: number;
  petalLayers: number;
  petalSize: number;
  curlIntensity: number;
  edgeRuffling: number;
  bloomOpenness: number;
  paletteIdx: number;
}

function normalizeState(params: ParameterValues, seed: number): NormalizedRoseState {
  return {
    seed: seed >>> 0,
    petalLayers: clamp(Math.round(params.petalLayers ?? 6), 4, MAX_TIERS),
    petalSize: clamp(params.petalSize ?? 1.04, 0.72, 1.38),
    curlIntensity: clamp(params.curlIntensity ?? 0.72, 0.1, 1.25),
    edgeRuffling: clamp(params.edgeRuffling ?? 0.30, 0.0, 1.0),
    bloomOpenness: clamp(params.bloomOpenness ?? 0.44, 0.05, 1.0),
    paletteIdx: clamp(Math.round(params.colorPalette ?? 0), 0, ROSE_PALETTES.length - 1),
  };
}

/**
 * Builds or updates a broad, rounded, velvety rose petal archetype (14x13 = 364 tris).
 *
 * Unlike a pointy leaf, a real rose petal has a broad semicircular/obovate upper rim
 * mapped smoothly in polar-fan coordinates, wrapped deeply around the rose center (-Z),
 * with its upper lip rolling smoothly outward (+Z) along a circular scroll arc!
 */
function buildRoseTierPetalGeometry(
  tierIndex: number,
  st: NormalizedRoseState,
  palette: RosePalette,
  targetGeometry?: THREE.BufferGeometry,
  updatePositions = true,
  updateColors = true
): THREE.BufferGeometry {
  const t = tierIndex / (MAX_TIERS - 1); // 0 = tight central heart scroll -> 1 = wide outer guard petal
  const size = st.petalSize;
  const curl = st.curlIntensity;
  const ruffle = st.edgeRuffling;
  const open = st.bloomOpenness;

  // High-centered classic hybrid-tea rose proportions:
  // Inner petals are tall & tightly furled; outer petals grow much wider & rounder
  const height = lerp(0.82, 1.18, Math.pow(t, 0.82)) * size;
  const halfWidth = lerp(0.42, 0.94, Math.pow(t, 0.72)) * size;

  // Cylindrical cup wrap radius: tight inner bud wraps ~160 deg around center like a scroll!
  const cupRadius = lerp(0.24, 0.96, Math.pow(t, 1.12)) * size * (0.88 + 0.28 * open);

  // Inner heart stays furled inward; mid & outer tiers roll smoothly outward along upper rim
  const tierCurl = curl * smoothstep(0.08, 0.92, t) * (0.58 + 0.52 * open);
  const tierRuffle = ruffle * smoothstep(0.18, 0.95, t);
  const fanMaxAngle = lerp(0.95, 1.24, t); // broad rounded top arc

  const cCore = hexToColor(palette.core);
  const cMid = hexToColor(palette.mid);
  const cEdge = hexToColor(palette.edge);

  return buildParametricSurface({
    uSegments: 14,
    vSegments: 13,
    targetGeometry,
    updatePositions,
    updateColors,
    evaluate: (u, v, target) => {
      const s = u * 2 - 1; // [-1, 1] left -> right across broad rounded petal
      const absS = Math.abs(s);

      // 1. Broad, rounded obovate / seashell rose-petal silhouette in flat (xFlat, yFlat):
      // Smooth polar-fan mapping guarantees a lush semicircular upper edge (never a sharp point!)
      const phi = s * fanMaxAngle;
      const radialGrow = Math.pow(v, 0.68);
      const baseHalfW = 0.13 * halfWidth;
      const xFlat = lerp(s * baseHalfW, Math.sin(phi) * halfWidth, radialGrow);

      // Broad rounded dome across top edge (subtle soft dimple/heart shape at very center on outer petals)
      const topArc = 0.38 + 0.62 * Math.cos(phi * 0.78);
      const yFlat = height * Math.pow(v, 0.90) * lerp(1.0, topArc, smoothstep(0.12, 0.95, v));

      // 2. Wrap petal horizontally around rose center (-Z) into a deep overlapping cup/scroll
      const wrapTheta = xFlat / Math.max(0.14, cupRadius);
      // Taper wrap gently near bottom claw so base attaches cleanly into the receptacle
      const wrapStrength = 0.45 + 0.55 * smoothstep(0.0, 0.45, v);
      const effTheta = wrapTheta * wrapStrength;
      const x = Math.sin(effTheta) * cupRadius;
      const zWrap = -(1 - Math.cos(effTheta)) * cupRadius;

      // 3. Longitudinal vertical chalice profile:
      // Curves smoothly outward at mid-belly (+Z) and gently INWARD at top for tight inner bud tiers
      const bellyOut = Math.sin(v * Math.PI * 0.92) * lerp(0.12, 0.24, t) * size;
      const innerIncurl =
        -Math.pow(smoothstep(0.35, 1.0, v), 1.8) * (1 - t) * (1 - t) * lerp(0.24, 0.08, open) * size;

      // 4. Smooth circular-arc scroll rollback along the upper rim (true velvet rose lip!)
      const lip = smoothstep(0.52, 1.0, v);
      const lipSmooth = lip * lip * (3 - 2 * lip);
      // Classic rose reflex: curls slightly stronger on upper lateral shoulders than dead center,
      // creating the natural sculpted rose-lip silhouette without any jagged points
      const rollFactor = 0.45 + 0.55 * Math.pow(absS, 1.35);
      const rollAngle = lipSmooth * tierCurl * 1.48 * rollFactor;
      const rollRadius = 0.30 * size * (0.65 + 0.35 * t);

      const zCurl = Math.sin(rollAngle) * rollRadius;
      const yCurl = -(1 - Math.cos(rollAngle)) * rollRadius * 0.78;

      // 5. Gentle, broad organic margin wave (strictly smooth low-frequency undulation)
      const phase = tierIndex * 1.7;
      const wave = Math.sin(s * Math.PI * 1.6 + phase);
      const ruffleZ = wave * 0.036 * size * tierRuffle * lipSmooth * (0.3 + 0.7 * absS);
      const ruffleY = Math.cos(s * Math.PI * 1.2 + phase) * 0.016 * size * tierRuffle * lipSmooth;

      target.set(
        x,
        yFlat + yCurl + ruffleY,
        zWrap + bellyOut + innerIncurl + zCurl + ruffleZ
      );
    },
    colorAt: (u, v, _pos, target) => {
      const absS = Math.abs(u * 2 - 1);
      // Rich dark velvet shadows nestled inside the inner bud; warm luminous highlights on outer rolled lips
      const tierLift = lerp(0.15, 0.88, t);
      mixThreeColors(cCore, cMid, cEdge, v * (0.48 + 0.52 * tierLift), 0.48, target);
      // Deep saturated throat/base shadow inside the goblet
      target.lerp(cCore, (1 - smoothstep(0.0, 0.42, v)) * lerp(0.92, 0.56, t));
      // Soft satin rim highlight along the rolled top margin
      target.lerp(cEdge, smoothstep(0.70, 1.0, v) * (0.18 + 0.22 * (1 - absS * 0.3)) * tierLift);
    },
  });
}

/**
 * Slender pointed reflexed green rose calyx sepal geometry (4x8 = 64 tris).
 */
function buildRoseSepalGeometry(palette: RosePalette): THREE.BufferGeometry {
  const cTop = hexToColor(palette.stemTop);
  const cBot = hexToColor(palette.stemBottom);

  return buildParametricSurface({
    uSegments: 4,
    vSegments: 8,
    evaluate: (u, v, target) => {
      const s = u * 2 - 1;
      const w = 0.13 * Math.sin(Math.pow(v, 0.55) * Math.PI) * (1 - smoothstep(0.55, 1.0, v) * 0.7);
      const y = -Math.pow(v, 1.75) * 0.44 + Math.sin(v * Math.PI) * 0.10;
      const z = 0.14 + v * 0.58 - Math.pow(v, 2.3) * 0.10;
      target.set(s * w, y, z);
    },
    colorAt: (_u, v, _pos, target) => {
      target.copy(cBot).lerp(cTop, smoothstep(0.1, 0.9, v));
    },
  });
}

export function createRoseInstance(
  initialParams: ParameterValues,
  initialSeed: number
): SpeciesInstance {
  let prev = normalizeState(initialParams, initialSeed);
  const initPalette = ROSE_PALETTES[prev.paletteIdx];

  const root = new THREE.Group();
  root.name = 'rose-root';

  const head = new THREE.Group();
  head.name = 'rose-head';
  head.position.set(0, 0.08, 0);
  root.add(head);

  // Persistent velvety rose petal material (0 shader recompiles)
  const petalMat = createBotanicalPetalMaterial({
    sheenColor: initPalette.edge,
    subsurfaceColor: initPalette.subsurface,
    veinColor: initPalette.vein,
    veinStrength: 0.09,
    veinFrequency: 24.0,
    roughness: 0.68,
    sheen: 0.78,
    sheenRoughness: 0.55,
    subsurfaceStrength: 0.34,
  });
  const stemMat = createSharedStemMaterial(true);

  // 1. Seven Progressive Spiral Petal Tiers (InstancedMesh per tier)
  const tierMeshes: THREE.InstancedMesh[] = [];
  const tierGeos: THREE.BufferGeometry[] = [];

  for (let tier = 0; tier < MAX_TIERS; tier++) {
    const geo = buildRoseTierPetalGeometry(tier, prev, initPalette);
    const mesh = new THREE.InstancedMesh(geo, petalMat, TIER_PETAL_COUNTS[tier]);
    mesh.name = `rose-tier-${tier}`;
    head.add(mesh);
    tierGeos.push(geo);
    tierMeshes.push(mesh);
  }

  // 2. Plump Green Rose Hip (Receptacle) + 5 Reflexed Calyx Sepals
  const hipGeo = buildParametricSurface({
    uSegments: 14,
    vSegments: 10,
    closedU: true,
    evaluate: (u, v, target) => {
      const a = u * Math.PI * 2;
      const r = 0.055 + Math.sin(v * Math.PI) * 0.16;
      const y = -0.34 + v * 0.38;
      target.set(Math.cos(a) * r, y, Math.sin(a) * r);
    },
    colorAt: (_u, v, _pos, target) => {
      target.copy(hexToColor(initPalette.stemBottom)).lerp(hexToColor(initPalette.stemTop), v);
    },
  });
  const hipMesh = new THREE.Mesh(hipGeo, stemMat);
  hipMesh.name = 'rose-receptacle';
  head.add(hipMesh);

  const sepalGeo = buildRoseSepalGeometry(initPalette);
  const calyxInstanced = new THREE.InstancedMesh(sepalGeo, stemMat, 5);
  calyxInstanced.name = 'rose-calyx';
  head.add(calyxInstanced);

  // 3. Slender Graceful Stem + Pair of Rose Leaflets
  const makeStemCurve = (rng: SeededRNG) => {
    const swayX = rng.signed() * 0.09;
    const swayZ = rng.signed() * 0.06;
    return new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, -0.24, 0),
      new THREE.Vector3(swayX * 0.4, -0.82, swayZ * 0.4),
      new THREE.Vector3(swayX * 0.85, -1.42, swayZ * 0.6),
      new THREE.Vector3(swayX, -1.96, swayZ * 0.3),
    ]);
  };

  const stemGeo = buildTaperedStemGeometry(makeStemCurve(new SeededRNG(prev.seed).fork('stem')), {
    tubularSegments: 22,
    radialSegments: 9,
    radiusAt: (t) => lerp(0.052, 0.062, t),
    colorAt: (t, _a, target) => {
      target.copy(hexToColor(initPalette.stemTop)).lerp(hexToColor(initPalette.stemBottom), t);
    },
  });
  const stemMesh = new THREE.Mesh(stemGeo, stemMat);
  stemMesh.name = 'rose-stem';
  root.add(stemMesh);

  const leafGeo = buildParametricSurface({
    uSegments: 6,
    vSegments: 8,
    evaluate: (u, v, target) => {
      const s = u * 2 - 1;
      const w = 0.22 * Math.sin(Math.pow(v, 0.68) * Math.PI);
      const y = v * 0.58;
      const z = -Math.pow(v, 1.8) * 0.12 + (1 - s * s) * 0.025 * Math.sin(v * Math.PI);
      target.set(s * w, y, z);
    },
    colorAt: (_u, v, _pos, target) => {
      target.copy(hexToColor(initPalette.stemBottom)).lerp(hexToColor(initPalette.stemTop), v);
    },
  });
  const leafL = new THREE.Mesh(leafGeo, stemMat);
  leafL.name = 'rose-leaf-left';
  leafL.position.set(-0.04, -1.04, 0.0);
  leafL.rotation.set(0.32, 0.25, 1.18);
  const leafR = new THREE.Mesh(leafGeo, stemMat);
  leafR.name = 'rose-leaf-right';
  leafR.position.set(0.04, -1.24, 0.02);
  leafR.rotation.set(-0.22, -0.35, -1.12);
  root.add(leafL, leafR);

  // Reusable scratch objects
  const dummy = new THREE.Object3D();
  const tmpColor = new THREE.Color();
  const cWhite = new THREE.Color('#ffffff');

  const updateInstances = (
    st: NormalizedRoseState,
    updateTransforms: boolean,
    updateColors: boolean
  ) => {
    const rng = new SeededRNG(st.seed).fork('rose-spiral');
    const activeTiers = st.petalLayers;

    // Count total active petals so radius and angle progress continuously along ONE spiral!
    let totalActive = 0;
    for (let t = 0; t < activeTiers; t++) {
      totalActive += TIER_PETAL_COUNTS[t];
    }

    let globalIndex = 0;
    for (let tier = 0; tier < MAX_TIERS; tier++) {
      const mesh = tierMeshes[tier];
      const count = TIER_PETAL_COUNTS[tier];
      const isVisible = tier < activeTiers;
      mesh.visible = isVisible;

      for (let i = 0; i < count; i++) {
        // Continuous spiral progress p in [0, 1] from tightest inner petal to outermost guard petal
        const p = totalActive > 1 ? globalIndex / (totalActive - 1) : 0;
        const theta = globalIndex * GOLDEN_ANGLE + rng.signed() * 0.06;
        const jitterTilt = rng.signed() * 0.045 * (0.4 + 0.6 * st.edgeRuffling);
        const jitterRoll = rng.signed() * 0.065 * (0.3 + 0.7 * st.edgeRuffling);
        const scaleRand = 0.96 + rng.next() * 0.08;
        const hueRand = rng.signed() * 0.01;
        const lightRand = rng.signed() * 0.035;
        globalIndex++;

        if (!isVisible) continue;

        if (updateTransforms) {
          // Tight overlapping spiral expansion from heart (r ~ 0.04) out to outer cup (r ~ 0.42)
          const r = lerp(0.042, 0.42, Math.pow(p, 1.18)) * (0.86 + 0.24 * st.bloomOpenness) * st.petalSize;
          // High-centered bud: inner petals sit slightly elevated, outer layers nestle cleanly beneath
          const yOff = lerp(0.18, -0.04, Math.pow(p, 0.9)) * st.petalSize;

          // Inner scroll stands upright/slightly inward; mid & outer petals open smoothly into a deep rose cup
          const baseTilt = lerp(
            lerp(-0.14, 0.10, st.bloomOpenness),
            lerp(0.36, 0.96, st.bloomOpenness),
            Math.pow(p, 1.05)
          );

          dummy.position.set(Math.sin(theta) * r, yOff, Math.cos(theta) * r);
          // Rotate Y by theta so cupped face (-Z) embraces center, +Z faces radially outward
          dummy.rotation.set(0, theta, 0);
          // Subtle imbricated spiral shingle twist (one side tucks under neighbor!)
          dummy.rotateY(lerp(0.24, 0.08, p));
          dummy.rotateX(baseTilt + jitterTilt);
          dummy.rotateZ(jitterRoll);
          const progressiveScale = lerp(0.86, 1.06, p) * scaleRand;
          dummy.scale.set(progressiveScale, progressiveScale, progressiveScale);
          dummy.updateMatrix();
          mesh.setMatrixAt(i, dummy.matrix);
        }

        if (updateColors) {
          tmpColor.copy(cWhite);
          tmpColor.offsetHSL(hueRand, 0, lerp(-0.12, 0.04, p) + lightRand);
          mesh.setColorAt(i, tmpColor);
        }
      }

      if (isVisible) {
        if (updateTransforms) mesh.instanceMatrix.needsUpdate = true;
        if (updateColors && mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      }
    }

    if (updateTransforms) {
      for (let i = 0; i < 5; i++) {
        const theta = (i / 5) * Math.PI * 2 + 0.3;
        dummy.position.set(0, -0.04, 0);
        dummy.rotation.set(0, theta, 0);
        dummy.rotateX(lerp(-0.05, 0.28, st.bloomOpenness));
        const s = 0.85 + 0.18 * st.petalSize;
        dummy.scale.set(s, s, s);
        dummy.updateMatrix();
        calyxInstanced.setMatrixAt(i, dummy.matrix);
      }
      calyxInstanced.instanceMatrix.needsUpdate = true;
    }
  };

  updateInstances(prev, true, true);

  const update = (nextParams: ParameterValues, nextSeed: number): void => {
    const next = normalizeState(nextParams, nextSeed);

    const seedChanged = next.seed !== prev.seed;
    const paletteChanged = next.paletteIdx !== prev.paletteIdx;
    const layersChanged = next.petalLayers !== prev.petalLayers;
    const sizeChanged = next.petalSize !== prev.petalSize;
    const curlChanged = next.curlIntensity !== prev.curlIntensity;
    const ruffleChanged = next.edgeRuffling !== prev.edgeRuffling;
    const openChanged = next.bloomOpenness !== prev.bloomOpenness;

    const palette = ROSE_PALETTES[next.paletteIdx];

    if (paletteChanged) {
      updateBotanicalPetalMaterial(petalMat, {
        sheenColor: palette.edge,
        subsurfaceColor: palette.subsurface,
        veinColor: palette.vein,
      });
    }

    // 1. Update only the 7 tier archetype geometries in-place
    const tierGeomDirty = sizeChanged || curlChanged || ruffleChanged || openChanged;
    if (tierGeomDirty || paletteChanged) {
      for (let tier = 0; tier < MAX_TIERS; tier++) {
        buildRoseTierPetalGeometry(
          tier,
          next,
          palette,
          tierGeos[tier],
          tierGeomDirty,
          paletteChanged
        );
      }
    }

    // 2. Update continuous spiral phyllotaxis instance transforms/visibility/colors
    const transformsDirty =
      seedChanged || layersChanged || sizeChanged || ruffleChanged || openChanged;
    if (transformsDirty || seedChanged || paletteChanged) {
      updateInstances(next, transformsDirty, seedChanged || layersChanged || paletteChanged);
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
        radiusAt: (t) => lerp(0.052, 0.062, t),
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

export function randomizeRoseParams(seed: number): ParameterValues {
  const rng = new SeededRNG(seed ^ 0x6c8e9cf5);
  const round2 = (v: number) => Math.round(v * 100) / 100;
  return {
    petalLayers: rng.int(4, 7),
    petalSize: round2(rng.range(0.84, 1.28)),
    curlIntensity: round2(rng.range(0.30, 1.15)),
    edgeRuffling: round2(rng.range(0.08, 0.72)),
    bloomOpenness: round2(rng.range(0.16, 0.84)),
    colorPalette: rng.int(0, ROSE_PALETTES.length - 1),
  };
}

export const roseSpecies: SpeciesDefinition = {
  id: 'rose',
  numericId: 2,
  name: 'Rose',
  implemented: true,
  parameters: ROSE_PARAMETERS,
  camera: {
    distance: 6.1,
    elevation: 0.62,
    azimuth: 0.34,
    studioTargetY: -0.14,
    viewerTargetY: 0.18,
    minDistance: 2.3,
    maxDistance: 11.0,
  },
  createInstance: createRoseInstance,
  generate: (params, seed) => createRoseInstance(params, seed).group,
  randomizeParams: randomizeRoseParams,
};
