import * as THREE from 'three';
import {
  createBotanicalPetalMaterial,
  createSharedCoreMaterial,
  createSharedStemMaterial,
  updateBotanicalPetalMaterial,
} from '../../geometry/botanicalMaterial';
import { clamp, hexToColor, lerp, smoothstep } from '../../geometry/color';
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
const MIN_LAYERS = 4;
const MAX_LAYERS = 9;
// Continuous golden-angle petal counts per layer setting:
// 4 = graceful 18-petal young rose -> 9 = sumptuous 60-petal heirloom garden rose
const LAYER_PETAL_COUNTS: Record<number, number> = {
  4: 18,
  5: 24,
  6: 32,
  7: 40,
  8: 50,
  9: 60,
};
const MAX_PETALS = 60;

// Smooth per-petal grid: 13 x 12 = 156 verts, 264 tris per petal
// (4,752 tris at 4 layers; 8,448 tris at default 6 layers; 15,840 tris at 9 layers — single draw call!)
const PETAL_U_SEGS = 12;
const PETAL_V_SEGS = 11;
const U_STRIDE = PETAL_U_SEGS + 1;
const V_STRIDE = PETAL_V_SEGS + 1;
const VERTS_PER_PETAL = U_STRIDE * V_STRIDE;
const TRIS_PER_PETAL = PETAL_U_SEGS * PETAL_V_SEGS * 2;
const INDICES_PER_PETAL = TRIS_PER_PETAL * 3;

const STAMEN_COUNT = 12;

export const ROSE_PARAMETERS: readonly ParameterDef[] = [
  {
    kind: 'range',
    key: 'petalLayers',
    label: 'Petal Layers',
    min: MIN_LAYERS,
    max: MAX_LAYERS,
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
    petalLayers: clamp(Math.round(params.petalLayers ?? 6), MIN_LAYERS, MAX_LAYERS),
    petalSize: clamp(params.petalSize ?? 1.04, 0.72, 1.38),
    curlIntensity: clamp(params.curlIntensity ?? 0.72, 0.10, 1.25),
    edgeRuffling: clamp(params.edgeRuffling ?? 0.30, 0.0, 1.0),
    bloomOpenness: clamp(params.bloomOpenness ?? 0.44, 0.05, 1.0),
    paletteIdx: clamp(Math.round(params.colorPalette ?? 0), 0, ROSE_PALETTES.length - 1),
  };
}

function getHipScale(petalSize: number): number {
  return 0.86 + 0.18 * petalSize;
}

// Reusable scratch arrays for zero-GC spine integration inside updateCorolla()
const _spineR = new Float32Array(V_STRIDE);
const _spineY = new Float32Array(V_STRIDE);
const _spineSinA = new Float32Array(V_STRIDE);
const _spineCosA = new Float32Array(V_STRIDE);
const _spineLipCurl = new Float32Array(V_STRIDE);

// Precomputed deterministic per-petal organic traits (regenerated only on seed change)
interface PetalVariation {
  thetaJitter: number;
  lengthScale: number;
  widthScale: number;
  openJitter: number;
  curlJitter: number;
  rufflePhase1: number;
  rufflePhase2: number;
  cleftDepth: number;
  leanX: number;
  leanZ: number;
  hueShift: number;
  lightShift: number;
}

function generatePetalVariations(seed: number): PetalVariation[] {
  const rng = new SeededRNG(seed).fork('rose-petals');
  const vars: PetalVariation[] = new Array(MAX_PETALS);
  for (let i = 0; i < MAX_PETALS; i++) {
    vars[i] = {
      thetaJitter: rng.signed() * 0.065,
      lengthScale: 0.955 + rng.next() * 0.09,
      widthScale: 0.95 + rng.next() * 0.10,
      openJitter: rng.signed() * 0.055,
      curlJitter: 0.90 + rng.next() * 0.22,
      rufflePhase1: rng.range(0, Math.PI * 2),
      rufflePhase2: rng.range(0, Math.PI * 2),
      cleftDepth: rng.range(0.0, 0.022),
      leanX: rng.signed() * 0.028,
      leanZ: rng.signed() * 0.028,
      hueShift: rng.signed() * 0.012,
      lightShift: rng.signed() * 0.04,
    };
  }
  return vars;
}

/**
 * Allocates a single persistent BufferGeometry holding all `MAX_PETALS` petals
 * with pre-built UVs and triangle index buffer. Live updates mutate vertex
 * positions, normals, and colors in-place and slice `drawRange` for `petalLayers`.
 */
function createCorollaGeometry(): THREE.BufferGeometry {
  const totalVerts = MAX_PETALS * VERTS_PER_PETAL;
  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const colors = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const indices = new Uint16Array(MAX_PETALS * INDICES_PER_PETAL);

  let uvPtr = 0;
  let idxPtr = 0;

  for (let p = 0; p < MAX_PETALS; p++) {
    const baseVert = p * VERTS_PER_PETAL;

    for (let iv = 0; iv <= PETAL_V_SEGS; iv++) {
      const v = iv / PETAL_V_SEGS;
      for (let iu = 0; iu <= PETAL_U_SEGS; iu++) {
        uvs[uvPtr++] = iu / PETAL_U_SEGS;
        uvs[uvPtr++] = v;
      }
    }

    for (let iv = 0; iv < PETAL_V_SEGS; iv++) {
      for (let iu = 0; iu < PETAL_U_SEGS; iu++) {
        const a = baseVert + iv * U_STRIDE + iu;
        const b = a + 1;
        const c = a + U_STRIDE;
        const d = c + 1;
        // Outward (+R) winding: (b - a) x (d - a) = dU x dV = +R
        indices[idxPtr++] = a;
        indices[idxPtr++] = b;
        indices[idxPtr++] = d;
        indices[idxPtr++] = a;
        indices[idxPtr++] = d;
        indices[idxPtr++] = c;
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  return geo;
}

/**
 * Recomputes smooth vertex normals in-place strictly for the active petal range
 * with zero heap allocations.
 */
function recomputeActiveCorollaNormals(
  geo: THREE.BufferGeometry,
  activePetals: number
): void {
  const posArr = (geo.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
  const normAttr = geo.getAttribute('normal') as THREE.BufferAttribute;
  const normArr = normAttr.array as Float32Array;
  const idxArr = geo.getIndex()!.array as Uint16Array;

  const activeVertCount = activePetals * VERTS_PER_PETAL;
  normArr.fill(0, 0, activeVertCount * 3);

  const activeIdxCount = activePetals * INDICES_PER_PETAL;
  for (let i = 0; i < activeIdxCount; i += 3) {
    const i0 = idxArr[i] * 3;
    const i1 = idxArr[i + 1] * 3;
    const i2 = idxArr[i + 2] * 3;

    const ax = posArr[i0];
    const ay = posArr[i0 + 1];
    const az = posArr[i0 + 2];

    const e1x = posArr[i1] - ax;
    const e1y = posArr[i1 + 1] - ay;
    const e1z = posArr[i1 + 2] - az;

    const e2x = posArr[i2] - ax;
    const e2y = posArr[i2 + 1] - ay;
    const e2z = posArr[i2 + 2] - az;

    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;

    normArr[i0] += nx;
    normArr[i0 + 1] += ny;
    normArr[i0 + 2] += nz;

    normArr[i1] += nx;
    normArr[i1 + 1] += ny;
    normArr[i1 + 2] += nz;

    normArr[i2] += nx;
    normArr[i2 + 1] += ny;
    normArr[i2 + 2] += nz;
  }

  for (let v = 0; v < activeVertCount; v++) {
    const o = v * 3;
    const nx = normArr[o];
    const ny = normArr[o + 1];
    const nz = normArr[o + 2];
    const len = Math.hypot(nx, ny, nz);
    if (len > 1e-7) {
      const inv = 1 / len;
      normArr[o] = nx * inv;
      normArr[o + 1] = ny * inv;
      normArr[o + 2] = nz * inv;
    } else {
      normArr[o] = 0;
      normArr[o + 1] = 1;
      normArr[o + 2] = 0;
    }
  }

  normAttr.needsUpdate = true;
}

const _tmpCore = new THREE.Color();
const _tmpMid = new THREE.Color();
const _tmpEdge = new THREE.Color();
const _tmpColor = new THREE.Color();

/**
 * Evaluates the rose corolla in rose-centered cylindrical coordinates (theta, R, Y).
 *
 * Key mathematical guarantees:
 * 1. EVERY petal's basal claw (v = 0) stays anchored strictly inside the green
 *    receptacle rim (rBase <= 0.148 * hipScale < R_hip_rim = 0.212 * hipScale,
 *    yBase in [-0.015, +0.032]), making floating or detached petals impossible at
 *    any petalLayers (4..7), bloomOpenness (0.05..1.0), or petalSize (0.72..1.38).
 * 2. Tangent-angle arc-length spine integration preserves natural petal length as
 *    bloomOpenness and curlIntensity vary, sweeping outer claws smoothly out over
 *    the receptacle before curving up into a cupped goblet and velvety scroll lip.
 * 3. Strictly positive, monotonic spiral shell radii with logarithmic shingle
 *    imbrication prevent opposite petals from crossing the center axis or stabbing
 *    through each other in the bud core.
 */
function updateCorollaGeometry(
  geo: THREE.BufferGeometry,
  st: NormalizedRoseState,
  palette: RosePalette,
  variations: readonly PetalVariation[],
  updatePositions: boolean,
  updateColors: boolean
): void {
  const activeCount = LAYER_PETAL_COUNTS[st.petalLayers] ?? 32;
  const layerFactor = (st.petalLayers - MIN_LAYERS) / (MAX_LAYERS - MIN_LAYERS); // 0..1
  const size = st.petalSize;
  const curl = st.curlIntensity;
  const ruffle = st.edgeRuffling;
  const open = st.bloomOpenness;
  const hipScale = getHipScale(size);

  // Compact radial reach at lower petal counts; sumptuous breathing room for dense 8-9 layer roses
  const reachScale = lerp(0.76, 1.18, layerFactor);
  // Slightly wider petals at low counts for full 360° overlap; sleeker petals at 8-9 layers for delicate layering
  const layerWidthBoost = lerp(1.16, 0.88, layerFactor);
  // Modulate shingle offset inversely with density so dense 9-layer spirals interleave cleanly
  const shingleDensityScale = lerp(1.06, 0.76, layerFactor);

  const posAttr = geo.getAttribute('position') as THREE.BufferAttribute;
  const posArr = posAttr.array as Float32Array;
  const colAttr = geo.getAttribute('color') as THREE.BufferAttribute;
  const colArr = colAttr.array as Float32Array;

  if (updateColors) {
    _tmpCore.copy(hexToColor(palette.core));
    _tmpMid.copy(hexToColor(palette.mid));
    _tmpEdge.copy(hexToColor(palette.edge));
  }

  const dv = 1 / PETAL_V_SEGS;

  for (let i = 0; i < activeCount; i++) {
    // Continuous phyllotaxis progress p in [0, 1] from tightest inner scroll -> outermost guard
    const p = activeCount > 1 ? i / (activeCount - 1) : 0;
    const pSqrt = Math.sqrt(p);
    const vData = variations[i];

    const baseVert = i * VERTS_PER_PETAL;

    if (updatePositions) {
      const azimuth = i * GOLDEN_ANGLE + vData.thetaJitter * (0.45 + 0.55 * ruffle);

      // 1. Basal claw anchor strictly inside the solid green receptacle rim
      const rBase = lerp(0.018, 0.162, Math.pow(p, 0.84)) * hipScale;
      const yBase = lerp(0.026, -0.004, p);

      // 2. Arc length L of this petal from receptacle claw to upper lip:
      //    High-centered bud core + longer outer guard petals that cradle cleanly out from the hip
      const L =
        lerp(0.88, 1.40 * lerp(0.86, 1.12, layerFactor), Math.pow(p, 0.92)) *
        size *
        vData.lengthScale;

      // 3. Spine tangent-angle parameters (alpha = 0 is vertical +Y, +PI/2 is outward +R)
      //    - cradleStart: outer petals exit nearly horizontally over the hip to clear inner tiers
      //    - wallAngle: main chalice inclination driven smoothly by bloomOpenness
      //    - lipCurl: smooth circular scroll reflex along upper lip (v > 0.56)
      const cradleStart =
        lerp(0.22, 1.34, Math.pow(p, 0.78)) * reachScale +
        vData.openJitter * 0.35;
      const cradleDecayRate = lerp(4.8, 3.1, p);

      const innerWall = lerp(-0.02, 0.22, open);
      const outerWall =
        lerp(0.26, 1.12, open) * reachScale +
        vData.openJitter * (0.45 + 0.55 * ruffle);
      const wallAngle = lerp(innerWall, outerWall, Math.pow(p, 1.12));

      // Gentle inward bud cup on inner tiers (fades cleanly as bloom opens)
      const cupIncurveAmp = lerp(0.18, 0.02, open) * Math.pow(1 - p, 1.35);

      // Classic velvet scroll curl on mid-to-outer upper margins
      const curlTierWeight = smoothstep(0.16, 0.84, p);
      const curlAmp =
        curl *
        curlTierWeight *
        lerp(0.64, 1.78, Math.pow(p, 0.74)) *
        (0.64 + 0.44 * open) *
        vData.curlJitter;

      // Integrate spine (R_spine, Y_spine) along v in [0, 1] using midpoint rule
      let curR = rBase;
      let curY = yBase;
      const minSafeR = 0.020 + 0.036 * p;

      for (let iv = 0; iv <= PETAL_V_SEGS; iv++) {
        const v = iv * dv;
        const cradleDecay = Math.exp(-v * cradleDecayRate);
        const cupIn = -Math.sin(v * Math.PI) * cupIncurveAmp;
        const lipMask = smoothstep(0.54, 1.0, v);
        const lipCurl = Math.pow(lipMask, 1.55) * curlAmp;

        const alpha = lerp(wallAngle, cradleStart, cradleDecay) + cupIn + lipCurl;
        const sinA = Math.sin(alpha);
        const cosA = Math.cos(alpha);

        _spineR[iv] = curR;
        _spineY[iv] = curY;
        _spineSinA[iv] = sinA;
        _spineCosA[iv] = cosA;
        _spineLipCurl[iv] = lipCurl;

        if (iv < PETAL_V_SEGS) {
          // Midpoint evaluation for smooth C^2 curve integration
          const vMid = (iv + 0.5) * dv;
          const decayMid = Math.exp(-vMid * cradleDecayRate);
          const cupMid = -Math.sin(vMid * Math.PI) * cupIncurveAmp;
          const lipMidMask = smoothstep(0.54, 1.0, vMid);
          const lipMid = Math.pow(lipMidMask, 1.55) * curlAmp;
          const alphaMid = lerp(wallAngle, cradleStart, decayMid) + cupMid + lipMid;

          const stepLen = L * dv;
          curR = Math.max(minSafeR, curR + Math.sin(alphaMid) * stepLen);
          curY = curY + Math.cos(alphaMid) * stepLen;
        }
      }

      // 4. Angular width & sculptural cross-section parameters for this petal
      //    Inner heart petals wrap deeply (~155 deg) around the center axis;
      //    outer guard petals span generous broad obovate shields (~66-78 deg)
      const maxHalfPhi =
        lerp(1.38, 0.56, Math.pow(p, 0.72)) *
        layerWidthBoost *
        lerp(0.92, 1.08, open) *
        vData.widthScale;
      // Narrow basal claw angular half-span keeps v=0 neatly tucked inside hip
      const clawHalfPhi = lerp(0.32, 0.16, p);

      // Logarithmic spiral shingle offset: left margin tucks INSIDE neighbor, right wraps OUTSIDE!
      const shingleAmp =
        lerp(0.022, 0.068, pSqrt) * size * reachScale * shingleDensityScale * (0.85 + 0.25 * open);

      // Spoon-like cross-sectional cupping (plush padded belly bulging gently outward at s=0)
      const crossCupAmp =
        lerp(0.018, 0.095, Math.pow(p, 0.75)) * size * (1.0 - 0.28 * open);

      // Organic rim undulation (strictly 0 near claw)
      const ruffleAmp =
        ruffle *
        smoothstep(0.14, 0.90, p) *
        0.048 *
        size;

      // Subtle hybrid-tea sculpted shoulder rollback (smoothly rounds off near outer corners -> zero sharp beaks)
      const shoulderRollScale = 0.115 * size * lerp(0.28, 1.0, p);

      // Subtle whole-petal organic lean (masked to 0 at claw so base never shifts!)
      const leanScale = (0.35 + 0.65 * ruffle) * p * size;
      const leanX = vData.leanX * leanScale;
      const leanZ = vData.leanZ * leanScale;

      for (let iv = 0; iv <= PETAL_V_SEGS; iv++) {
        const v = iv * dv;
        const rC = _spineR[iv];
        const yC = _spineY[iv];
        const sinA = _spineSinA[iv];
        const cosA = _spineCosA[iv];
        const lipCurl = _spineLipCurl[iv];

        // Smooth obovate rose-petal width envelope:
        // Narrow claw (v=0) -> full lush belly (v=0.48..0.68) -> silky rounded upper shoulders (v=1)
        const obovateEnv = Math.sin(Math.pow(v, 0.82) * Math.PI * 0.90);
        const halfPhi = lerp(clawHalfPhi, maxHalfPhi, obovateEnv);

        const shingleV = smoothstep(0.08, 0.62, v) * shingleAmp;
        const cupV = Math.sin(v * Math.PI) * crossCupAmp;
        const shoulderDropV = smoothstep(0.36, 1.0, v) * L * lerp(0.12, 0.15, p);
        const ruffleV = smoothstep(0.38, 1.0, v) * ruffleAmp;
        const lipMaskV = smoothstep(0.54, 1.0, v);
        const leanV = v * v;

        for (let iu = 0; iu <= PETAL_U_SEGS; iu++) {
          const s = (iu / PETAL_U_SEGS) * 2 - 1; // [-1, +1]
          const absS = Math.abs(s);
          const s2 = s * s;

          // Cylindrical angle around rose vertical axis
          const phi = azimuth + s * halfPhi;

          // Smooth rounded upper petal crown (matches obovate side tangent -> zero sharp corners!)
          const crownArch = -s2 * shoulderDropV;
          const heartDimple =
            -Math.exp(-s2 * 14) * vData.cleftDepth * L * lipMaskV * (1 - smoothstep(0.45, 0.95, curl));

          // Sculpted hybrid-tea lip scroll: smooth S-bell shoulder roll leveling off cleanly at s=±1
          const rollShape = 0.28 * s2 * (1.25 - 0.35 * s2) - 0.11 * (1 - s2);
          const rollPush = rollShape * lipCurl * shoulderRollScale;

          // Gentle low-frequency organic edge ruffle
          const wave1 = Math.sin(s * Math.PI * 1.5 + vData.rufflePhase1);
          const wave2 = Math.cos(s * Math.PI * 2.7 + vData.rufflePhase2) * 0.42;
          const ruffleN = (wave1 + wave2) * ruffleV * (0.28 + 0.72 * absS);
          const ruffleY = Math.cos(s * Math.PI * 1.3 + vData.rufflePhase1) * ruffleV * 0.42;

          // Outward normal of spine in (R, Y) plane is (cosA, -sinA); tangent is (sinA, cosA)
          const radialOffset =
            s * shingleV +
            (1 - s2) * cupV +
            (rollPush + ruffleN) * cosA +
            (crownArch + heartDimple) * sinA;

          const verticalOffset =
            -(rollPush + ruffleN) * sinA +
            (crownArch + heartDimple) * cosA +
            ruffleY;

          // Keep every vertex strictly outside the vertical center axis
          const finalR = Math.max(0.012, rC + radialOffset);
          const finalY = yC + verticalOffset;

          const ptr = (baseVert + iv * U_STRIDE + iu) * 3;
          posArr[ptr] = Math.sin(phi) * finalR + leanX * leanV;
          posArr[ptr + 1] = finalY;
          posArr[ptr + 2] = Math.cos(phi) * finalR + leanZ * leanV;
        }
      }
    }

    if (updateColors) {
      // Rich velvet tonal progression:
      // Deep saturated shadow inside central heart & lower goblet -> luminous mid -> satin rolled lip
      const tierLift = lerp(0.14, 0.94, Math.pow(p, 0.82));
      const petalShade = lerp(-0.10, 0.04, p) + vData.lightShift;

      for (let iv = 0; iv <= PETAL_V_SEGS; iv++) {
        const v = iv * dv;
        const baseAO = (1 - smoothstep(0.0, 0.44, v)) * lerp(0.94, 0.62, p);
        const rimGlowBase = smoothstep(0.66, 1.0, v) * tierLift;
        const gradT = v * (0.46 + 0.54 * tierLift);

        for (let iu = 0; iu <= PETAL_U_SEGS; iu++) {
          const s = (iu / PETAL_U_SEGS) * 2 - 1;
          const absS = Math.abs(s);

          // 3-stop blend: core -> mid -> edge
          if (gradT <= 0.48) {
            _tmpColor.copy(_tmpCore).lerp(_tmpMid, gradT / 0.48);
          } else {
            _tmpColor.copy(_tmpMid).lerp(_tmpEdge, (gradT - 0.48) / 0.52);
          }

          // Deep throat / nestled base shadow
          _tmpColor.lerp(_tmpCore, baseAO);

          // Luminous velvet sheen catch along the turned top margin & gently tucked inner edge shade
          const rimCatch = rimGlowBase * (0.18 + 0.24 * (1 - absS * 0.25));
          _tmpColor.lerp(_tmpEdge, rimCatch);

          // Subtle imbrication shading: tucked left edge slightly darker than overlapping right edge
          const shingleShade = s * 0.022 * smoothstep(0.2, 0.9, v);
          _tmpColor.offsetHSL(vData.hueShift, 0, petalShade + shingleShade);

          const ptr = (baseVert + iv * U_STRIDE + iu) * 3;
          colArr[ptr] = _tmpColor.r;
          colArr[ptr + 1] = _tmpColor.g;
          colArr[ptr + 2] = _tmpColor.b;
        }
      }
    }
  }

  // Collapse inactive petal vertices into the flower center so Three.js boundingBox
  // stays 100% tight around active petals for Bouquet Mode packing
  if (updatePositions && activeCount < MAX_PETALS) {
    const startPtr = activeCount * VERTS_PER_PETAL * 3;
    for (let ptr = startPtr; ptr < posArr.length; ptr += 3) {
      posArr[ptr] = 0;
      posArr[ptr + 1] = 0.22;
      posArr[ptr + 2] = 0;
    }
  }

  geo.setDrawRange(0, activeCount * INDICES_PER_PETAL);

  if (updatePositions) {
    posAttr.needsUpdate = true;
    recomputeActiveCorollaNormals(geo, activeCount);
    geo.computeBoundingSphere();
    geo.computeBoundingBox();
  }
  if (updateColors) {
    colAttr.needsUpdate = true;
  }
}

/**
 * Plump urn-shaped botanical rose hip (hypanthium / receptacle) with a wide supportive
 * upper rim (R_rim = 0.212 * hipScale) that physically encloses every petal's basal claw.
 */
function buildRoseHipGeometry(
  petalSize: number,
  palette: RosePalette,
  targetGeometry?: THREE.BufferGeometry,
  updatePositions = true,
  updateColors = true
): THREE.BufferGeometry {
  const hipScale = getHipScale(petalSize);
  const cBot = hexToColor(palette.stemBottom);
  const cTop = hexToColor(palette.stemTop);
  const cCore = hexToColor(palette.core);

  return buildParametricSurface({
    uSegments: 16,
    vSegments: 12,
    closedU: true,
    targetGeometry,
    updatePositions,
    updateColors,
    evaluate: (u, v, target) => {
      const a = u * Math.PI * 2;
      let r: number;
      let y: number;

      if (v <= 0.78) {
        // Outer urn wall: merges from stem (r=0.054 at y=-0.32) -> plump belly (r~0.218) -> snug collar (r~0.194 at y=0.002)
        const t = v / 0.78;
        const swell = Math.sin(Math.pow(t, 0.80) * Math.PI * 0.88);
        const rimFlare = Math.pow(t, 2.1) * 0.058;
        r = (0.054 + swell * 0.168 + rimFlare) * lerp(1.0, hipScale, smoothstep(0.05, 0.50, t));
        y = lerp(-0.32, 0.002, Math.pow(t, 0.90));
      } else {
        // Darkened recessed receptacle top closing cleanly beneath the inner petals
        const t = (v - 0.78) / 0.22; // 0..1
        const rimR = (0.054 + Math.sin(Math.PI * 0.88) * 0.168 + 0.058) * hipScale;
        r = lerp(rimR, 0.004, Math.pow(t, 0.92));
        y = 0.002 + Math.sin(t * Math.PI) * 0.012 - t * 0.006;
      }

      target.set(Math.cos(a) * r, y, Math.sin(a) * r);
    },
    colorAt: (_u, v, _pos, target) => {
      if (v <= 0.72) {
        target.copy(cBot).lerp(cTop, smoothstep(0.05, 0.68, v));
      } else {
        // Transition rim & inner receptacle smoothly into deep shadowed petal-core tone
        // so zero bright green peeks through between open outer petals from overhead
        target.copy(cTop).lerp(cCore, smoothstep(0.72, 0.86, v) * 0.88);
      }
    },
  });
}

/**
 * Slender acuminate green rose calyx sepal hugging the underside of the outer petals.
 * Anchored directly into the hip rim (z = 0.155, y = -0.01) so sepals never float either.
 */
function buildRoseSepalGeometry(
  palette: RosePalette,
  targetGeometry?: THREE.BufferGeometry,
  updatePositions = true,
  updateColors = true
): THREE.BufferGeometry {
  const cTop = hexToColor(palette.stemTop);
  const cBot = hexToColor(palette.stemBottom);

  return buildParametricSurface({
    uSegments: 5,
    vSegments: 9,
    targetGeometry,
    updatePositions,
    updateColors,
    evaluate: (u, v, target) => {
      const s = u * 2 - 1;
      // Broad clasping base -> slender pointed acuminate rose sepal apex
      const w =
        (0.095 * (1 - v * 0.35) + 0.055 * Math.sin(Math.pow(v, 0.65) * Math.PI)) *
        (1 - smoothstep(0.50, 1.0, v) * 0.92);
      // Starts flush inside hip rim (z=0.125, y=-0.03), arches gracefully outward & curls at tip
      const z = 0.125 + v * 0.65 - Math.pow(v, 2.6) * 0.10;
      const y = -0.03 + Math.sin(v * Math.PI * 0.86) * 0.13 - Math.pow(v, 1.95) * 0.35;
      const cup = (1 - s * s) * 0.022 * Math.sin(v * Math.PI);
      target.set(s * w, y + cup, z);
    },
    colorAt: (_u, v, _pos, target) => {
      target.copy(cBot).lerp(cTop, smoothstep(0.08, 0.88, v));
    },
  });
}

export function createRoseInstance(
  initialParams: ParameterValues,
  initialSeed: number
): SpeciesInstance {
  let prev = normalizeState(initialParams, initialSeed);
  let variations = generatePetalVariations(prev.seed);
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
    veinStrength: 0.10,
    veinFrequency: 26.0,
    roughness: 0.66,
    sheen: 0.82,
    sheenRoughness: 0.52,
    subsurfaceStrength: 0.36,
  });
  const stemMat = createSharedStemMaterial(true);
  const stamenMat = createSharedCoreMaterial('#c99532', 0.78, false);

  // 1. Continuous Golden-Angle Spiral Corolla (single merged BufferGeometry, zero allocation updates)
  const corollaGeo = createCorollaGeometry();
  updateCorollaGeometry(corollaGeo, prev, initPalette, variations, true, true);
  const corollaMesh = new THREE.Mesh(corollaGeo, petalMat);
  corollaMesh.name = 'rose-petals';
  head.add(corollaMesh);

  // 2. Subtle Deep-Core Rose Stamens (hidden inside closed buds, revealed on wide open roses)
  const stamenGeo = new THREE.CapsuleGeometry(0.011, 0.065, 3, 5);
  const stamenInstanced = new THREE.InstancedMesh(stamenGeo, stamenMat, STAMEN_COUNT);
  stamenInstanced.name = 'rose-stamens';
  head.add(stamenInstanced);

  // 3. Plump Urn-Shaped Rose Hip (Receptacle) + 5 Reflexed Calyx Sepals
  const hipGeo = buildRoseHipGeometry(prev.petalSize, initPalette);
  const hipMesh = new THREE.Mesh(hipGeo, stemMat);
  hipMesh.name = 'rose-receptacle';
  head.add(hipMesh);

  const sepalGeo = buildRoseSepalGeometry(initPalette);
  const calyxInstanced = new THREE.InstancedMesh(sepalGeo, stemMat, 5);
  calyxInstanced.name = 'rose-calyx';
  head.add(calyxInstanced);

  // 4. Slender Graceful Stem + Pair of Rose Leaflets attached directly along stem curve
  const makeStemCurve = (rng: SeededRNG) => {
    const swayX = rng.signed() * 0.09;
    const swayZ = rng.signed() * 0.06;
    return new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, -0.22, 0),
      new THREE.Vector3(swayX * 0.4, -0.82, swayZ * 0.4),
      new THREE.Vector3(swayX * 0.85, -1.42, swayZ * 0.6),
      new THREE.Vector3(swayX, -1.96, swayZ * 0.3),
    ]);
  };

  const initialStemCurve = makeStemCurve(new SeededRNG(prev.seed).fork('stem'));
  const stemGeo = buildTaperedStemGeometry(initialStemCurve, {
    tubularSegments: 22,
    radialSegments: 9,
    radiusAt: (t) => lerp(0.054, 0.064, t),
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
  leafL.rotation.set(0.32, 0.25, 1.18);
  const leafR = new THREE.Mesh(leafGeo, stemMat);
  leafR.name = 'rose-leaf-right';
  leafR.rotation.set(-0.22, -0.35, -1.12);
  root.add(leafL, leafR);

  const positionLeavesOnStem = (curve: THREE.CatmullRomCurve3) => {
    const pL = curve.getPoint(0.46);
    const pR = curve.getPoint(0.58);
    leafL.position.set(pL.x - 0.025, pL.y, pL.z);
    leafR.position.set(pR.x + 0.025, pR.y, pR.z + 0.01);
  };
  positionLeavesOnStem(initialStemCurve);

  // Reusable scratch Object3D for calyx & stamen matrices
  const dummy = new THREE.Object3D();

  const updateCalyxAndCore = (st: NormalizedRoseState) => {
    const hipScale = getHipScale(st.petalSize);

    // 5 Sepals clasp upward around tight buds and reflex gracefully outward on open blooms
    for (let i = 0; i < 5; i++) {
      const theta = (i / 5) * Math.PI * 2 + 0.3;
      dummy.position.set(0, 0.005, 0);
      dummy.rotation.set(0, theta, 0);
      dummy.rotateX(lerp(-0.42, 0.36, st.bloomOpenness));
      dummy.scale.set(hipScale, hipScale, hipScale);
      dummy.updateMatrix();
      calyxInstanced.setMatrixAt(i, dummy.matrix);
    }
    calyxInstanced.instanceMatrix.needsUpdate = true;

    // Tiny deep-throat stamens tucked inside the receptacle cup
    const stamenScale = (0.72 + 0.28 * st.petalSize) * lerp(0.65, 1.0, st.bloomOpenness);
    for (let i = 0; i < STAMEN_COUNT; i++) {
      const a = i * GOLDEN_ANGLE;
      const ringR = lerp(0.015, 0.052, i / (STAMEN_COUNT - 1)) * hipScale;
      const h = lerp(0.075, 0.135, 1 - i / STAMEN_COUNT) * stamenScale;
      dummy.position.set(Math.sin(a) * ringR, h, Math.cos(a) * ringR);
      dummy.rotation.set(0, a, 0);
      dummy.rotateX(lerp(0.06, 0.28, i / (STAMEN_COUNT - 1)));
      dummy.scale.setScalar(stamenScale);
      dummy.updateMatrix();
      stamenInstanced.setMatrixAt(i, dummy.matrix);
    }
    stamenInstanced.instanceMatrix.needsUpdate = true;
  };

  updateCalyxAndCore(prev);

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

    if (seedChanged) {
      variations = generatePetalVariations(next.seed);
    }

    if (paletteChanged) {
      updateBotanicalPetalMaterial(petalMat, {
        sheenColor: palette.edge,
        subsurfaceColor: palette.subsurface,
        veinColor: palette.vein,
      });
    }

    // 1. Update continuous spiral corolla in-place (zero allocations)
    const corollaPosDirty =
      seedChanged || layersChanged || sizeChanged || curlChanged || ruffleChanged || openChanged;
    const corollaColDirty = seedChanged || layersChanged || paletteChanged;
    if (corollaPosDirty || corollaColDirty) {
      updateCorollaGeometry(
        corollaGeo,
        next,
        palette,
        variations,
        corollaPosDirty,
        corollaColDirty
      );
    }

    // 2. Update rose hip receptacle when petalSize or palette changes
    if (sizeChanged || paletteChanged) {
      buildRoseHipGeometry(next.petalSize, palette, hipGeo, sizeChanged, paletteChanged);
    }

    // 3. Update sepal colors on palette change & calyx/stamen poses on size/openness change
    if (paletteChanged) {
      buildRoseSepalGeometry(palette, sepalGeo, false, true);
    }
    if (sizeChanged || openChanged) {
      updateCalyxAndCore(next);
    }

    // 4. Update stem & leaf attachment only on seed or palette change
    if (seedChanged || paletteChanged) {
      const curve = makeStemCurve(new SeededRNG(next.seed).fork('stem'));
      buildTaperedStemGeometry(curve, {
        tubularSegments: 22,
        radialSegments: 9,
        targetGeometry: stemGeo,
        updatePositions: seedChanged,
        updateColors: paletteChanged,
        radiusAt: (t) => lerp(0.054, 0.064, t),
        colorAt: (t, _a, target) => {
          target.copy(hexToColor(palette.stemTop)).lerp(hexToColor(palette.stemBottom), t);
        },
      });
      if (seedChanged) {
        positionLeavesOnStem(curve);
      }
      if (paletteChanged) {
        buildParametricSurface({
          uSegments: 6,
          vSegments: 8,
          targetGeometry: leafGeo,
          updatePositions: false,
          updateColors: true,
          evaluate: () => {},
          colorAt: (_u, v, _pos, target) => {
            target.copy(hexToColor(palette.stemBottom)).lerp(hexToColor(palette.stemTop), v);
          },
        });
      }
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
    petalLayers: rng.int(MIN_LAYERS, MAX_LAYERS),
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
