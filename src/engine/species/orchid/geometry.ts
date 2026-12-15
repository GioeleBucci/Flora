import * as THREE from 'three';
import {
  buildBezierPatchGeometry,
  type BezierControlGrid,
} from '../../geometry/bezierPatch';
import { buildParametricSurface } from '../../geometry/parametricSurface';
import { buildTaperedStemGeometry } from '../../geometry/stem';
import {
  hexToColor,
  lerp,
  mixThreeColors,
  smoothstep,
} from '../../geometry/color';
import { fbm2D, type SeededRNG } from '../../prng';
import type { OrchidPalette } from './palettes';

export interface GeometryReuseOptions {
  targetGeometry?: THREE.BufferGeometry;
  updatePositions?: boolean;
  updateColors?: boolean;
}

export interface SepalBuildOptions extends GeometryReuseOptions {
  length: number;
  width: number;
  archBack: number;
  cupDepth: number;
  /** Slight curve along X for falcate lower lateral sepals */
  falcateBend: number;
  asymmetryAmount: number;
  mirrorX?: boolean;
  palette: OrchidPalette;
  rng: SeededRNG;
}

/**
 * Builds (or updates in-place) a dorsal or lateral orchid sepal from a 4x4 bicubic Bézier surface patch.
 * u runs left -> right (-X -> +X), v runs base -> tip (+Y), so du x dv faces +Z.
 */
export function createSepalGeometry(opts: SepalBuildOptions): THREE.BufferGeometry {
  const {
    length: L,
    width: W,
    archBack,
    cupDepth,
    falcateBend,
    asymmetryAmount,
    mirrorX = false,
    palette,
    rng,
    targetGeometry,
    updatePositions = true,
    updateColors = true,
  } = opts;

  const asymTipX = rng.signed() * 0.16 * asymmetryAmount;
  const asymTipZ = rng.signed() * 0.14 * asymmetryAmount;
  const asymEdgeTilt = rng.signed() * 0.09 * asymmetryAmount;
  const noiseSeed = rng.int(1, 99999);

  // 4x4 bicubic Bézier control grid (rows = v from base 0 -> tip 1, cols = u from left -> right)
  const grid: BezierControlGrid = [
    [
      new THREE.Vector3(-0.10 * W, 0.0, 0.0),
      new THREE.Vector3(-0.04 * W, 0.0, -0.01),
      new THREE.Vector3(0.04 * W, 0.0, -0.01),
      new THREE.Vector3(0.10 * W, 0.0, 0.0),
    ],
    [
      new THREE.Vector3(-0.62 * W + falcateBend * 0.25, 0.34 * L, cupDepth * 0.85),
      new THREE.Vector3(-0.22 * W + falcateBend * 0.25, 0.35 * L, 0.02),
      new THREE.Vector3(0.22 * W + falcateBend * 0.25, 0.35 * L, 0.02),
      new THREE.Vector3(0.62 * W + falcateBend * 0.25, 0.34 * L, cupDepth * 0.85 + asymEdgeTilt),
    ],
    [
      new THREE.Vector3(-0.56 * W + falcateBend * 0.75, 0.72 * L, cupDepth * 0.35 - archBack * 0.35),
      new THREE.Vector3(-0.20 * W + falcateBend * 0.75, 0.74 * L, 0.03 - archBack * 0.25),
      new THREE.Vector3(0.20 * W + falcateBend * 0.75, 0.74 * L, 0.03 - archBack * 0.25),
      new THREE.Vector3(0.56 * W + falcateBend * 0.75, 0.72 * L, cupDepth * 0.35 - archBack * 0.35 - asymEdgeTilt),
    ],
    [
      new THREE.Vector3(-0.07 * W + falcateBend + asymTipX, 0.98 * L, -archBack + asymTipZ),
      new THREE.Vector3(-0.02 * W + falcateBend + asymTipX, 1.02 * L, -archBack * 1.05 + asymTipZ),
      new THREE.Vector3(0.02 * W + falcateBend + asymTipX, 1.02 * L, -archBack * 1.05 + asymTipZ),
      new THREE.Vector3(0.07 * W + falcateBend + asymTipX, 0.98 * L, -archBack + asymTipZ),
    ],
  ];

  const cBase = hexToColor(palette.sepalBase);
  const cMid = hexToColor(palette.petalMid);
  const cEdge = hexToColor(palette.sepalEdge);
  const cThroat = hexToColor(palette.throat);

  return buildBezierPatchGeometry(grid, {
    uSegments: 16,
    vSegments: 20,
    mirrorX,
    targetGeometry,
    updatePositions,
    updateColors,
    displace: (u, v) => {
      const s = u * 2 - 1;
      const edgeMask = smoothstep(0.04, 0.25, v) * (1 - smoothstep(0.84, 1.0, v));
      const midrib = Math.exp(-s * s * 24) * 0.014 * edgeMask;
      const veins = Math.cos(s * Math.PI * 7) * 0.004 * (1 - s * s) * edgeMask;
      const organic = fbm2D(u * 3.5, v * 3.5, noiseSeed, 2) * 0.015 * smoothstep(0.15, 0.85, v);
      return midrib + veins + organic;
    },
    colorAt: (u, v, _pos, target) => {
      const s = Math.abs(u * 2 - 1);
      mixThreeColors(cBase, cMid, cEdge, v, 0.42, target);
      const throatBlend = (1 - smoothstep(0.0, 0.26, v)) * (1 - smoothstep(0.15, 0.78, s));
      target.lerp(cThroat, throatBlend * 0.35);
      const edgeRim = smoothstep(0.76, 1.0, Math.max(s, v));
      target.lerp(cBase, edgeRim * 0.14);
    },
  });
}

export interface LateralPetalBuildOptions extends GeometryReuseOptions {
  length: number;
  width: number;
  asymmetryAmount: number;
  mirrorX?: boolean;
  palette: OrchidPalette;
  rng: SeededRNG;
}

/**
 * Builds (or updates in-place) a sweeping, butterfly-wing Phalaenopsis lateral petal
 * using an asymmetric 4x4 bicubic Bézier surface patch.
 * Extends along +X (mirrorX flips cleanly to -X).
 * u runs upper margin (+Y) -> lower margin (-Y), v runs base -> outer tip (+X),
 * ensuring du x dv naturally points +Z (front of flower).
 */
export function createLateralPetalGeometry(
  opts: LateralPetalBuildOptions
): THREE.BufferGeometry {
  const {
    length: L,
    width: W,
    asymmetryAmount,
    mirrorX = false,
    palette,
    rng,
    targetGeometry,
    updatePositions = true,
    updateColors = true,
  } = opts;

  const asymRoll = rng.signed() * 0.16 * asymmetryAmount;
  const asymTipY = rng.signed() * 0.14 * asymmetryAmount;
  const asymCup = rng.signed() * 0.10 * asymmetryAmount;
  const noiseSeed = rng.int(1, 99999);

  const topW = W * 0.84;
  const botW = W * 0.68;

  const grid: BezierControlGrid = [
    [
      new THREE.Vector3(0.01, 0.11 * topW, 0.01),
      new THREE.Vector3(0.0, 0.04 * topW, 0.0),
      new THREE.Vector3(0.0, -0.04 * botW, 0.0),
      new THREE.Vector3(0.01, -0.11 * botW, 0.01),
    ],
    [
      new THREE.Vector3(0.36 * L, 0.96 * topW, 0.11 + asymCup),
      new THREE.Vector3(0.40 * L, 0.34 * topW, 0.06),
      new THREE.Vector3(0.40 * L, -0.28 * botW, 0.05),
      new THREE.Vector3(0.36 * L, -0.90 * botW, 0.12 - asymCup),
    ],
    [
      new THREE.Vector3(0.92 * L, 0.92 * topW + asymTipY * 0.4, -0.06 + asymRoll),
      new THREE.Vector3(0.96 * L, 0.34 * topW + asymTipY * 0.3, 0.05),
      new THREE.Vector3(0.96 * L, -0.26 * botW + asymTipY * 0.3, 0.04),
      new THREE.Vector3(0.90 * L, -0.86 * botW + asymTipY * 0.4, -0.04 - asymRoll),
    ],
    [
      new THREE.Vector3(0.95 * L, 0.50 * topW + asymTipY, -0.18 + asymRoll * 1.2),
      new THREE.Vector3(1.13 * L, 0.22 * topW + asymTipY, -0.14),
      new THREE.Vector3(1.13 * L, -0.18 * botW + asymTipY, -0.15),
      new THREE.Vector3(0.94 * L, -0.44 * botW + asymTipY, -0.17 - asymRoll * 1.2),
    ],
  ];

  const cBase = hexToColor(palette.petalBase);
  const cMid = hexToColor(palette.petalMid);
  const cEdge = hexToColor(palette.petalEdge);
  const cThroat = hexToColor(palette.throat);

  return buildBezierPatchGeometry(grid, {
    uSegments: 20,
    vSegments: 22,
    mirrorX,
    targetGeometry,
    updatePositions,
    updateColors,
    displace: (u, v) => {
      const s = u * 2 - 1;
      const bladeMask = smoothstep(0.05, 0.28, v) * (1 - smoothstep(0.86, 1.0, v));
      const centerChannel = -Math.exp(-s * s * 18) * 0.012 * bladeMask;
      const veinFlutes = Math.sin(s * Math.PI * 9) * 0.0055 * (1 - s * s * 0.7) * bladeMask;
      const marginWave =
        Math.sin(u * Math.PI * 4 + v * 3.0) * 0.018 * smoothstep(0.55, 1.0, v) * (0.3 + 0.7 * s * s);
      const organic = fbm2D(u * 3.0, v * 3.2, noiseSeed, 2) * 0.02 * smoothstep(0.15, 0.9, v);
      return centerChannel + veinFlutes + marginWave + organic;
    },
    colorAt: (u, v, _pos, target) => {
      const s = Math.abs(u * 2 - 1);
      mixThreeColors(cBase, cMid, cEdge, v, 0.38, target);
      const clawBlush = (1 - smoothstep(0.0, 0.32, v)) * (1 - smoothstep(0.1, 0.85, s));
      target.lerp(cThroat, clawBlush * 0.48);
      const rimGlow = smoothstep(0.75, 1.0, Math.max(v, s * 0.92));
      target.lerp(cBase, rimGlow * 0.16);
    },
  });
}

export interface LabellumBuildOptions extends GeometryReuseOptions {
  size: number;
  curvature: number;
  asymmetryAmount: number;
  palette: OrchidPalette;
  rng: SeededRNG;
}

/**
 * Shared spine trajectory for the labellum and apical cirri so tendrils
 * emerge seamlessly from the mid-lobe apex at every size and curvature.
 */
function evaluateLabellumSpine(
  v: number,
  size: number,
  curvature: number
): { y: number; z: number } {
  const forwardReach = v * 0.68 * size;
  const bendPhase = Math.max(0, v - 0.28) / 0.72;
  const bendAngle = Math.pow(bendPhase, 1.45) * (0.45 + curvature * 1.35);

  const z =
    0.03 +
    forwardReach * Math.cos(bendAngle * 0.48) -
    Math.pow(bendPhase, 2.2) * (0.06 + curvature * 0.18) * size;
  const y =
    -0.065 * size -
    v * 0.08 * size -
    Math.pow(bendPhase, 1.85) * (0.20 + curvature * 0.26) * size;
  return { y, z };
}

/**
 * Dedicated sculptural 3-lobed orchid labellum (lip) generator.
 * Distinct from petals/sepals: builds a deeply folded, concave cradle with:
 * - Two softly rounded, ear-like upright lateral wing-lobes embracing the column
 * - A sculpted organic waist sinus
 * - A protruding, gracefully arched keeled mid-lobe with organic margin ruffles
 */
export function createLabellumGeometry(opts: LabellumBuildOptions): THREE.BufferGeometry {
  const {
    size,
    curvature,
    asymmetryAmount,
    palette,
    rng,
    targetGeometry,
    updatePositions = true,
    updateColors = true,
  } = opts;

  const noiseSeed = rng.int(1, 99999);
  const asymTwist = rng.signed() * 0.14 * asymmetryAmount;
  const asymTilt = rng.signed() * 0.10 * asymmetryAmount;

  const cThroat = hexToColor(palette.throat);
  const cMid = hexToColor(palette.labellumMid);
  const cEdge = hexToColor(palette.labellumEdge);
  const cCallus = hexToColor(palette.callus);

  return buildParametricSurface({
    uSegments: 28,
    vSegments: 30,
    targetGeometry,
    updatePositions,
    updateColors,
    evaluate: (u, v, target) => {
      const s = u * 2 - 1;
      const absS = Math.abs(s);

      const lateralLobe = Math.exp(-Math.pow((v - 0.27) / 0.17, 2)) * 0.42;
      const midLobe = Math.exp(-Math.pow((v - 0.70) / 0.22, 2)) * 0.29;
      const baseClaw = 0.08 * (1 - smoothstep(0.0, 0.20, v));
      const tipPinch = 1 - smoothstep(0.84, 1.0, v) * 0.91;
      const halfWidth = (baseClaw + lateralLobe + midLobe) * tipPinch * size;

      const lateralBell = Math.exp(-Math.pow((v - 0.26) / 0.145, 2));
      const lateralMask = lateralBell * smoothstep(0.0, 0.10, v);
      const midMask = smoothstep(0.42, 0.64, v);

      const { y: spineY, z: spineZ } = evaluateLabellumSpine(v, size, curvature);

      const cradleRise = Math.pow(absS, 1.35) * 0.34 * size * lateralMask;
      const cradleIncurl = Math.pow(absS, 2.3) * 0.11 * size * lateralMask;
      const crestFlareZ = Math.pow(absS, 1.5) * 0.085 * size * lateralMask;

      const centralKeel = Math.exp(-s * s * 16) * 0.022 * size * midMask * (1 - smoothstep(0.85, 1.0, v));
      const midSpoon = Math.pow(absS, 1.6) * 0.055 * size * midMask * (1 - smoothstep(0.85, 1.0, v));
      const midReflex = -Math.pow(absS, 2.6) * 0.065 * size * midMask * (0.45 + curvature * 0.45);

      const ruffle =
        Math.sin(v * Math.PI * 7.0 + absS * 4.0) *
        0.013 *
        size *
        Math.pow(absS, 1.5) *
        smoothstep(0.14, 0.72, v) *
        (1 - smoothstep(0.88, 1.0, v));
      const organic =
        fbm2D(u * 4.0, v * 4.5, noiseSeed, 2) *
        0.01 *
        size *
        smoothstep(0.1, 0.82, v) *
        (1 - smoothstep(0.9, 1.0, v));

      let x = s * halfWidth - Math.sign(s) * cradleIncurl;
      let y = spineY + cradleRise + centralKeel + midSpoon + midReflex + ruffle + organic;
      let z = spineZ + crestFlareZ - Math.pow(absS, 2.0) * 0.03 * size * midMask;

      const twist = asymTwist * v;
      const cosT = Math.cos(twist);
      const sinT = Math.sin(twist);
      const rx = x * cosT - (y - spineY) * sinT;
      const ry = x * sinT + (y - spineY) * cosT + spineY;
      x = rx + asymTilt * v * 0.16 * size;
      y = ry;

      target.set(x, y, z);
    },
    colorAt: (u, v, _pos, target) => {
      const absS = Math.abs(u * 2 - 1);
      mixThreeColors(cThroat, cMid, cEdge, v, 0.48, target);
      const throatGlow =
        (1 - smoothstep(0.12, 0.48, v)) * (1 - smoothstep(0.1, 0.62, absS));
      target.lerp(cCallus, throatGlow * 0.62);
      const wingMargin =
        smoothstep(0.55, 0.96, absS) * Math.exp(-Math.pow((v - 0.26) / 0.16, 2));
      target.lerp(cEdge, wingMargin * 0.55);
    },
  });
}

/**
 * Builds (or updates in-place) the velvety bilobed central callus nestled inside the orchid throat.
 */
export function createCallusGeometry(
  size: number,
  palette: OrchidPalette,
  reuse: GeometryReuseOptions = {}
): THREE.BufferGeometry {
  const cCallus = hexToColor(palette.callus);
  const cThroat = hexToColor(palette.throat);

  return buildParametricSurface({
    uSegments: 16,
    vSegments: 12,
    closedU: true,
    targetGeometry: reuse.targetGeometry,
    updatePositions: reuse.updatePositions ?? true,
    updateColors: reuse.updateColors ?? true,
    evaluate: (u, v, target) => {
      const theta = u * Math.PI * 2;
      const phi = v * Math.PI;
      const sinPhi = Math.sin(phi);
      const cosPhi = Math.cos(phi);

      const twinLobe = 0.72 + 0.38 * Math.pow(Math.abs(Math.cos(theta)), 1.4);
      const rX = 0.125 * size * twinLobe;
      const rY = 0.085 * size * (0.85 + 0.35 * Math.pow(Math.abs(Math.cos(theta)), 2.0));
      const rZ = 0.11 * size;

      const x = rX * sinPhi * Math.cos(theta);
      const y = rY * (0.45 - 0.55 * cosPhi) - 0.085 * size;
      const z = rZ * sinPhi * Math.sin(theta) + 0.20 * size;
      target.set(x, y, z);
    },
    colorAt: (_u, v, _pos, target) => {
      target.copy(cThroat).lerp(cCallus, smoothstep(0.15, 0.85, v));
    },
  });
}

/**
 * Builds (or updates in-place) the twin delicate curling apical cirri (whiskers)
 * at the tip of the Phalaenopsis labellum mid-lobe.
 */
export function createLabellumCirriGeometries(
  size: number,
  curvature: number,
  palette: OrchidPalette,
  reuse?: {
    left?: THREE.BufferGeometry;
    right?: THREE.BufferGeometry;
    updatePositions?: boolean;
    updateColors?: boolean;
  }
): [THREE.BufferGeometry, THREE.BufferGeometry] {
  const tip = evaluateLabellumSpine(1.0, size, curvature);
  const prev = evaluateLabellumSpine(0.92, size, curvature);
  const tanY = tip.y - prev.y;
  const tanZ = tip.z - prev.z;
  const tanLen = Math.hypot(tanY, tanZ) || 1;
  const dirY = tanY / tanLen;
  const dirZ = tanZ / tanLen;

  const cEdge = hexToColor(palette.labellumEdge);
  const cCallus = hexToColor(palette.callus);

  const buildOne = (side: -1 | 1, targetGeometry?: THREE.BufferGeometry): THREE.BufferGeometry => {
    const curl = 0.55 + curvature * 0.65;
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 0.012 * size, tip.y - dirY * 0.01 * size, tip.z - dirZ * 0.01 * size),
      new THREE.Vector3(
        side * 0.075 * size,
        tip.y + dirY * 0.065 * size,
        tip.z + dirZ * 0.065 * size + 0.02 * size
      ),
      new THREE.Vector3(
        side * 0.155 * size,
        tip.y + 0.015 * curl * size,
        tip.z + 0.03 * size - 0.045 * curl * size
      ),
      new THREE.Vector3(
        side * 0.125 * size,
        tip.y + 0.085 * curl * size,
        tip.z - 0.055 * curl * size
      ),
    ]);

    return buildTaperedStemGeometry(curve, {
      tubularSegments: 12,
      radialSegments: 6,
      targetGeometry,
      updatePositions: reuse?.updatePositions ?? true,
      updateColors: reuse?.updateColors ?? true,
      radiusAt: (t) => lerp(0.013, 0.0025, Math.pow(t, 0.72)) * size,
      colorAt: (t, _angle, target) => {
        target.copy(cEdge).lerp(cCallus, smoothstep(0.25, 1.0, t));
      },
    });
  };

  return [buildOne(-1, reuse?.left), buildOne(1, reuse?.right)];
}

/**
 * Builds (or updates in-place) the central reproductive column (gynostemium) and pearlescent anther cap.
 */
export function createColumnGeometries(
  size: number,
  palette: OrchidPalette,
  reuse?: {
    column?: THREE.BufferGeometry;
    antherCap?: THREE.BufferGeometry;
    updatePositions?: boolean;
    updateColors?: boolean;
  }
): { column: THREE.BufferGeometry; antherCap: THREE.BufferGeometry } {
  const cCol = hexToColor(palette.column);
  const cThroat = hexToColor(palette.throat);
  const cAnther = hexToColor(palette.antherCap);

  const column = buildParametricSurface({
    uSegments: 14,
    vSegments: 14,
    closedU: true,
    targetGeometry: reuse?.column,
    updatePositions: reuse?.updatePositions ?? true,
    updateColors: reuse?.updateColors ?? true,
    evaluate: (u, v, target) => {
      const theta = u * Math.PI * 2;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);

      const length = 0.30 * size;
      const profile = Math.sin(Math.pow(v, 0.72) * Math.PI * 0.94);
      const widthScale = (0.045 + 0.055 * profile) * size;
      const heightScale = (0.042 + 0.045 * profile) * size;

      const undersideScoop = sinT < 0 ? 0.65 : 1.0;

      const x = cosT * widthScale;
      const y =
        0.065 * size +
        Math.sin(v * Math.PI * 0.85) * 0.032 * size -
        v * v * 0.048 * size +
        sinT * heightScale * undersideScoop;
      const z = -0.01 + v * length;

      target.set(x, y, z);
    },
    colorAt: (_u, v, _pos, target) => {
      target.copy(cThroat).lerp(cCol, smoothstep(0.0, 0.45, v));
    },
  });

  const antherCap = buildParametricSurface({
    uSegments: 10,
    vSegments: 8,
    closedU: true,
    targetGeometry: reuse?.antherCap,
    updatePositions: reuse?.updatePositions ?? true,
    updateColors: reuse?.updateColors ?? true,
    evaluate: (u, v, target) => {
      const theta = u * Math.PI * 2;
      const phi = v * Math.PI;
      const sinPhi = Math.sin(phi);
      const cosPhi = Math.cos(phi);

      const x = 0.042 * size * sinPhi * Math.cos(theta);
      const y = 0.036 * size * cosPhi + 0.035 * size;
      const z = 0.045 * size * sinPhi * Math.sin(theta) + 0.285 * size;
      target.set(x, y, z);
    },
    colorAt: (_u, v, _pos, target) => {
      target.copy(cCol).lerp(cAnther, smoothstep(0.1, 0.85, v));
    },
  });

  return { column, antherCap };
}

/**
 * Builds (or updates in-place) the curved ribbed pedicel/ovary, slender arching stem,
 * and subtle floral bract sheath so the orchid feels grounded as a sculptural specimen.
 */
export function createStemGeometries(
  palette: OrchidPalette,
  rng: SeededRNG,
  reuse?: {
    pedicel?: THREE.BufferGeometry;
    stem?: THREE.BufferGeometry;
    bract?: THREE.BufferGeometry;
    updatePositions?: boolean;
    updateColors?: boolean;
  }
): {
  pedicel: THREE.BufferGeometry;
  stem: THREE.BufferGeometry;
  bract: THREE.BufferGeometry;
  bractPosition: THREE.Vector3;
} {
  const cTop = hexToColor(palette.stemTop);
  const cBot = hexToColor(palette.stemBottom);
  const cPetal = hexToColor(palette.petalBase);

  const swayX = rng.signed() * 0.09;
  const swayZ = rng.signed() * 0.06;

  const nodePos = new THREE.Vector3(0.04 + swayX * 0.4, -0.22, -0.52 + swayZ * 0.4);
  const pedicelCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, -0.01, -0.06),
    new THREE.Vector3(0.01, -0.02, -0.26),
    new THREE.Vector3(0.03 + swayX * 0.2, -0.09, -0.44),
    nodePos,
  ]);

  const pedicel = buildTaperedStemGeometry(pedicelCurve, {
    tubularSegments: 16,
    radialSegments: 8,
    targetGeometry: reuse?.pedicel,
    updatePositions: reuse?.updatePositions ?? true,
    updateColors: reuse?.updateColors ?? true,
    radiusAt: (t) => lerp(0.052, 0.030, smoothstep(0.0, 1.0, t)),
    fluteAmplitude: 0.06,
    fluteCount: 6,
    colorAt: (t, _angle, target) => {
      target.copy(cTop).lerp(cPetal, (1 - smoothstep(0.0, 0.28, t)) * 0.25);
    },
  });

  const stemCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(nodePos.x + 0.04, nodePos.y + 0.16, nodePos.z - 0.10),
    nodePos.clone(),
    new THREE.Vector3(nodePos.x - 0.02 + swayX * 0.5, -0.78, nodePos.z - 0.08),
    new THREE.Vector3(nodePos.x - 0.14 + swayX, -1.42, nodePos.z - 0.02),
    new THREE.Vector3(nodePos.x - 0.22 + swayX * 1.1, -2.05, nodePos.z + 0.06),
  ]);

  const stem = buildTaperedStemGeometry(stemCurve, {
    tubularSegments: 28,
    radialSegments: 9,
    targetGeometry: reuse?.stem,
    updatePositions: reuse?.updatePositions ?? true,
    updateColors: reuse?.updateColors ?? true,
    radiusAt: (t) => {
      if (t < 0.12) return lerp(0.012, 0.036, smoothstep(0.0, 0.12, t));
      return lerp(0.036, 0.054, smoothstep(0.12, 1.0, t));
    },
    fluteAmplitude: 0.02,
    fluteCount: 5,
    colorAt: (t, _angle, target) => {
      target.copy(cTop).lerp(cBot, smoothstep(0.1, 1.0, t));
    },
  });

  const bractGrid: BezierControlGrid = [
    [
      new THREE.Vector3(-0.042, 0.0, -0.01),
      new THREE.Vector3(-0.015, 0.0, 0.02),
      new THREE.Vector3(0.015, 0.0, 0.02),
      new THREE.Vector3(0.042, 0.0, -0.01),
    ],
    [
      new THREE.Vector3(-0.035, 0.06, 0.01),
      new THREE.Vector3(-0.012, 0.06, 0.035),
      new THREE.Vector3(0.012, 0.06, 0.035),
      new THREE.Vector3(0.035, 0.06, 0.01),
    ],
    [
      new THREE.Vector3(-0.018, 0.12, 0.025),
      new THREE.Vector3(-0.006, 0.125, 0.042),
      new THREE.Vector3(0.006, 0.125, 0.042),
      new THREE.Vector3(0.018, 0.12, 0.025),
    ],
    [
      new THREE.Vector3(-0.003, 0.175, 0.048),
      new THREE.Vector3(0.0, 0.18, 0.052),
      new THREE.Vector3(0.0, 0.18, 0.052),
      new THREE.Vector3(0.003, 0.175, 0.048),
    ],
  ];

  const bract = buildBezierPatchGeometry(bractGrid, {
    uSegments: 8,
    vSegments: 8,
    targetGeometry: reuse?.bract,
    updatePositions: reuse?.updatePositions ?? true,
    updateColors: reuse?.updateColors ?? true,
    colorAt: (_u, v, _pos, target) => {
      target.copy(cBot).lerp(cTop, smoothstep(0.0, 0.8, v));
    },
  });

  return {
    pedicel,
    stem,
    bract,
    bractPosition: new THREE.Vector3(nodePos.x, nodePos.y - 0.05, nodePos.z + 0.01),
  };
}
