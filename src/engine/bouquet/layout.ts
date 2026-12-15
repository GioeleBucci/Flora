import * as THREE from 'three';
import type { SpeciesId } from '../types';
import {
  computeAccurateWorldBox,
  computeEllipsoidOverlap,
  computeObbPenetration,
  createOrientedBox,
  type OrientedBox3D,
} from './bounds';

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5)); // ~2.399963 rad

/**
 * Common hand-tied convergence point where all bouquet stems gather into a spiral grip.
 */
export const BOUQUET_PIVOT = new THREE.Vector3(0, -2.55, 0);
export const BOUQUET_STEM_BOTTOM_Y = -3.85;
export const MAX_BOUQUET_FLOWERS = 15;

/**
 * Species-specific geometric descriptors describing how each species' bloom head
 * is oriented in its own `<species>-head` local space and where the bouquet stem
 * attaches cleanly at the receptacle/calyx base.
 */
export interface SpeciesHeadProfile {
  /** 'up' = bloom opens along +Y (tulip, rose, chrysanthemum); 'forward' = opens along +Z */
  facingMode: 'up' | 'forward';
  /** Local attachment point on `<species>-head` where the bouquet stem enters the calyx */
  stemAttachLocal: THREE.Vector3;
  /** Subtle organic envelope tightness factor (0.86..0.98) for rounded petal tips */
  envelopeTightness: number;
}

const SPECIES_HEAD_PROFILES: Record<SpeciesId, SpeciesHeadProfile> = {
  sunflower: {
    facingMode: 'forward',
    stemAttachLocal: new THREE.Vector3(0, 0.0, -0.08),
    envelopeTightness: 0.92,
  },
  tulip: {
    facingMode: 'up',
    stemAttachLocal: new THREE.Vector3(0, 0.04, 0),
    envelopeTightness: 0.96,
  },
  rose: {
    facingMode: 'up',
    stemAttachLocal: new THREE.Vector3(0, -0.18, 0),
    envelopeTightness: 0.94,
  },
  orchid: {
    facingMode: 'forward',
    stemAttachLocal: new THREE.Vector3(0, 0.0, -0.02),
    envelopeTightness: 0.92,
  },
  stargazer: {
    facingMode: 'forward',
    stemAttachLocal: new THREE.Vector3(0, 0.0, 0.05),
    envelopeTightness: 0.90,
  },
  chrysanthemum: {
    facingMode: 'up',
    stemAttachLocal: new THREE.Vector3(0, -0.08, 0),
    envelopeTightness: 0.93,
  },
};

export interface MeasuredBloomMetrics {
  species: SpeciesId;
  /** Exact bounding box of the bloom head measured in head-local coordinates */
  localHeadBox: THREE.Box3;
  /** Local center of the bloom head */
  localCenter: THREE.Vector3;
  /** Half-extents of the bloom head */
  halfExtents: THREE.Vector3;
  /** Effective lateral radius across the bloom face */
  faceRadius: number;
  /** Axial thickness along the bloom facing direction */
  axialDepth: number;
  /** Stem attachment offset in head-local space */
  stemAttachLocal: THREE.Vector3;
  /** Species facing convention */
  facingMode: 'up' | 'forward';
  /** Tightness factor for rounded botanical contour */
  envelopeTightness: number;
}

export interface PlacedBloom {
  index: number;
  species: SpeciesId;
  /** World position of the `<species>-head` origin */
  headOrigin: THREE.Vector3;
  /** World orientation quaternion of the `<species>-head` group */
  headQuaternion: THREE.Quaternion;
  /** Outward radial direction from the bouquet pivot */
  outwardDir: THREE.Vector3;
  /** Polar angle from vertical +Y (radians) */
  polarAngle: number;
  /** Azimuth angle around +Y (radians) */
  azimuth: number;
  /** Distance from BOUQUET_PIVOT to bloom head center */
  domeRadius: number;
  /** World-space position where the stem connects into the bloom receptacle */
  stemAttachWorld: THREE.Vector3;
  /** World-space Oriented Bounding Box used for collision-free placement */
  obb: OrientedBox3D;
  /** Underlying measured metrics */
  metrics: MeasuredBloomMetrics;
}

/**
 * Extracts exact 3D bounding-box metrics from a generated flower's `<species>-head`
 * child group without modifying the flower's geometry.
 */
export function measureBloomMetrics(
  species: SpeciesId,
  flowerRoot: THREE.Group
): MeasuredBloomMetrics {
  const profile = SPECIES_HEAD_PROFILES[species];
  const headObj = flowerRoot.getObjectByName(`${species}-head`) ?? flowerRoot;

  // Temporarily isolate head transform so we measure its exact pure local bounding box
  const prevPos = headObj.position.clone();
  const prevQuat = headObj.quaternion.clone();
  const prevScale = headObj.scale.clone();
  const prevParent = headObj.parent;

  if (prevParent) {
    // Measure directly with identity transform relative to a clean temporary parent
    const measureGroup = new THREE.Group();
    prevParent.remove(headObj);
    headObj.position.set(0, 0, 0);
    headObj.quaternion.identity();
    headObj.scale.set(1, 1, 1);
    measureGroup.add(headObj);

    const localHeadBox = computeAccurateWorldBox(headObj);

    measureGroup.remove(headObj);
    headObj.position.copy(prevPos);
    headObj.quaternion.copy(prevQuat);
    headObj.scale.copy(prevScale);
    prevParent.add(headObj);
    flowerRoot.updateWorldMatrix(true, true);

    return buildMetricsFromBox(species, profile, localHeadBox);
  }

  const localHeadBox = computeAccurateWorldBox(headObj);
  return buildMetricsFromBox(species, profile, localHeadBox);
}

function buildMetricsFromBox(
  species: SpeciesId,
  profile: SpeciesHeadProfile,
  localHeadBox: THREE.Box3
): MeasuredBloomMetrics {
  const safeBox = localHeadBox.isEmpty()
    ? new THREE.Box3(new THREE.Vector3(-0.5, -0.5, -0.5), new THREE.Vector3(0.5, 0.5, 0.5))
    : localHeadBox;

  const localCenter = safeBox.getCenter(new THREE.Vector3());
  const halfExtents = safeBox.getSize(new THREE.Vector3()).multiplyScalar(0.5);

  const faceRadius =
    profile.facingMode === 'forward'
      ? Math.max(halfExtents.x, halfExtents.y)
      : Math.max(halfExtents.x, halfExtents.z);

  const axialDepth =
    profile.facingMode === 'forward' ? halfExtents.z * 2 : halfExtents.y * 2;

  return {
    species,
    localHeadBox: safeBox,
    localCenter,
    halfExtents,
    faceRadius,
    axialDepth,
    stemAttachLocal: profile.stemAttachLocal.clone(),
    facingMode: profile.facingMode,
    envelopeTightness: profile.envelopeTightness,
  };
}

/**
 * Computes a botanically natural world quaternion that points a bloom's floral face
 * outward along `outwardDir` while keeping bilateral flowers (Orchid, Sunflower,
 * Stargazer) gracefully upright with zero upside-down roll.
 */
export function computeBloomQuaternion(
  metrics: MeasuredBloomMetrics,
  outwardDir: THREE.Vector3,
  spinAngle: number
): THREE.Quaternion {
  const dir = outwardDir.clone().normalize();
  const worldUp = new THREE.Vector3(0, 1, 0);
  const mat = new THREE.Matrix4();

  if (metrics.facingMode === 'forward') {
    // Forward-facing species (+Z = face, +Y = dorsal up)
    // When near vertical zenith, bias the bloom face gently forward (+Z) so it greets the viewer
    const zAxis = dir.clone();
    if (zAxis.y > 0.92) {
      zAxis.set(zAxis.x, 0.55, zAxis.z + 0.835).normalize();
    }

    const refUp = Math.abs(zAxis.dot(worldUp)) > 0.96 ? new THREE.Vector3(0, 0, -1) : worldUp;
    const xAxis = new THREE.Vector3().crossVectors(refUp, zAxis).normalize();
    const yAxis = new THREE.Vector3().crossVectors(zAxis, xAxis).normalize();

    mat.makeBasis(xAxis, yAxis, zAxis);
    const q = new THREE.Quaternion().setFromRotationMatrix(mat);
    // Tiny organic tilt variation around facing axis (keep bilateral orchids nearly level)
    const maxRoll = metrics.species === 'orchid' ? 0.08 : 0.22;
    const roll = Math.sin(spinAngle * 2.3) * maxRoll;
    q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), roll));
    return q;
  }

  // Upward-facing species (+Y = bloom opening, -Y = stem base)
  const yAxis = dir.clone();
  const refForward =
    Math.abs(yAxis.dot(worldUp)) > 0.96 ? new THREE.Vector3(0, 0, 1) : worldUp;
  const xAxis = new THREE.Vector3().crossVectors(refForward, yAxis).normalize();
  const zAxis = new THREE.Vector3().crossVectors(xAxis, yAxis).normalize();

  mat.makeBasis(xAxis, yAxis, zAxis);
  const q = new THREE.Quaternion().setFromRotationMatrix(mat);
  // Deterministic natural spin around the bloom's vertical axis so adjacent blooms vary organically
  q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), spinAngle));
  return q;
}

/**
 * Evaluates maximum overlap between a candidate OBB and all already-placed blooms.
 * Uses a combined 3D OBB SAT + inscribed rounded-ellipsoid check so blooms never
 * clip petals or z-fight while still nestling lushly like a real florist arrangement.
 */
export function evaluateMaxOverlap(
  candidateObb: OrientedBox3D,
  placed: readonly PlacedBloom[],
  clearanceMargin = 0.08
): number {
  let maxOverlap = -Infinity;
  for (let i = 0; i < placed.length; i++) {
    const other = placed[i].obb;
    // Both must be overlapping for a true organic collision:
    // min(satPenetration, ellipsoidOverlap) represents the exact rounded-box intersection!
    const sat = computeObbPenetration(candidateObb, other, clearanceMargin);
    if (sat <= 0) {
      if (sat > maxOverlap) maxOverlap = sat;
      continue;
    }
    const ellip = computeEllipsoidOverlap(candidateObb, other, clearanceMargin);
    const effective = Math.min(sat, ellip);
    if (effective > maxOverlap) {
      maxOverlap = effective;
    }
  }
  return maxOverlap;
}

/**
 * Computes the next optimal, collision-free 3D bouquet placement for `metrics`
 * given all previously placed blooms `existing`.
 *
 * Key properties:
 * - 100% deterministic (identical sequence of flowers -> bit-identical 3D bouquet).
 * - Strictly preserves positions of `existing` blooms so staging/re-rolling never
 *   causes already-added flowers to jump around.
 * - Uses each flower's actual measured 3D bounding box to minimize overlap, clipping,
 *   and z-fighting across heterogeneous species (giant Sunflowers next to slender Tulips).
 */
export function solveNextBloomPlacement(
  metrics: MeasuredBloomMetrics,
  existing: readonly PlacedBloom[]
): PlacedBloom {
  const index = existing.length;
  const clearanceMargin = 0.09;

  // Base stem reach from pivot to bloom head center
  const baseDomeRadius = 2.75 + Math.min(0.45, metrics.faceRadius * 0.25);

  // First flower sits proudly at the crown of the bouquet
  if (index === 0) {
    const polar = metrics.facingMode === 'forward' ? 0.16 : 0.03;
    const azimuth = 0;
    const outwardDir = new THREE.Vector3(
      Math.sin(polar) * Math.sin(azimuth),
      Math.cos(polar),
      Math.sin(polar) * Math.cos(azimuth)
    ).normalize();

    const headQuat = computeBloomQuaternion(metrics, outwardDir, 0.35);
    const desiredCenter = BOUQUET_PIVOT.clone().addScaledVector(outwardDir, baseDomeRadius);
    const localCenterWorld = metrics.localCenter.clone().applyQuaternion(headQuat);
    const headOrigin = desiredCenter.clone().sub(localCenterWorld);

    const obb = createOrientedBox(
      metrics.localHeadBox,
      headOrigin,
      headQuat,
      metrics.envelopeTightness
    );
    const stemAttachWorld = metrics.stemAttachLocal
      .clone()
      .applyQuaternion(headQuat)
      .add(headOrigin);

    return {
      index,
      species: metrics.species,
      headOrigin,
      headQuaternion: headQuat,
      outwardDir,
      polarAngle: polar,
      azimuth,
      domeRadius: baseDomeRadius,
      stemAttachWorld,
      obb,
      metrics,
    };
  }

  // Compute current horizontal center-of-mass so new flowers naturally balance the bouquet silhouette
  let comX = 0;
  let comZ = 0;
  for (let i = 0; i < existing.length; i++) {
    comX += existing[i].obb.center.x;
    comZ += existing[i].obb.center.z;
  }
  comX /= existing.length;
  comZ /= existing.length;

  // Search a golden-angle-seeded dome grid for the lowest-energy zero-overlap pocket
  const azimuthSteps = 32;
  const polarSteps = 16;
  const reachOffsets = [-0.26, -0.10, 0.06, 0.24, 0.44, 0.68, 0.94, 1.24];

  const baseAzimuth = index * GOLDEN_ANGLE + 0.42;

  interface PlacementCandidate {
    polar: number;
    azimuth: number;
    domeRadius: number;
    outwardDir: THREE.Vector3;
    headOrigin: THREE.Vector3;
    headQuat: THREE.Quaternion;
    obb: OrientedBox3D;
    overlap: number;
  }

  let bestScore = Infinity;
  let bestCandidate: PlacementCandidate | null = null;

  // Fallback tracker in case extreme slider combinations require extra radial reach
  let leastOverlap = Infinity;
  let fallbackCandidate: PlacementCandidate | null = null;

  const outwardDir = new THREE.Vector3();
  const desiredCenter = new THREE.Vector3();
  const localCenterWorld = new THREE.Vector3();
  const headOrigin = new THREE.Vector3();

  for (let pStep = 0; pStep < polarSteps; pStep++) {
    // Polar angle from 0.22 rad (inner crown ring) to 1.08 rad (outer lush skirt)
    const tPolar = pStep / (polarSteps - 1);
    const polar = 0.22 + tPolar * 0.86;
    const sinP = Math.sin(polar);
    const cosP = Math.cos(polar);

    // Classic florist dome contour: slightly shorter outer stems form a rounded dome
    const idealRadius = baseDomeRadius * (1.0 - 0.085 * polar * polar);

    for (let aStep = 0; aStep < azimuthSteps; aStep++) {
      const azimuth = baseAzimuth + (aStep / azimuthSteps) * Math.PI * 2;
      outwardDir.set(sinP * Math.sin(azimuth), cosP, sinP * Math.cos(azimuth)).normalize();

      const headQuat = computeBloomQuaternion(
        metrics,
        outwardDir,
        azimuth + index * 1.17
      );
      localCenterWorld.copy(metrics.localCenter).applyQuaternion(headQuat);

      for (let rStep = 0; rStep < reachOffsets.length; rStep++) {
        const domeRadius = Math.max(2.15, idealRadius + reachOffsets[rStep]);
        desiredCenter.copy(BOUQUET_PIVOT).addScaledVector(outwardDir, domeRadius);
        headOrigin.copy(desiredCenter).sub(localCenterWorld);

        const obb = createOrientedBox(
          metrics.localHeadBox,
          headOrigin,
          headQuat,
          metrics.envelopeTightness
        );

        const overlap = evaluateMaxOverlap(obb, existing, clearanceMargin);

        if (overlap < leastOverlap) {
          leastOverlap = overlap;
          fallbackCandidate = {
            polar,
            azimuth,
            domeRadius,
            outwardDir: outwardDir.clone(),
            headOrigin: headOrigin.clone(),
            headQuat: headQuat.clone(),
            obb,
            overlap,
          };
        }

        if (overlap <= 0) {
          // Collision-free! Score this pocket by bouquet compactness, dome harmony, and balance
          const newComX = (comX * existing.length + obb.center.x) / (existing.length + 1);
          const newComZ = (comZ * existing.length + obb.center.z) / (existing.length + 1);
          const comPenalty = Math.hypot(newComX, newComZ);

          // Prefer snug proximity to existing blooms (negative overlap = gap; small gap is lush!)
          const gapToNearest = Math.max(0, -overlap);
          const reachDeviation = Math.abs(domeRadius - idealRadius);
          const radialDist = Math.hypot(obb.center.x, obb.center.z);

          // Tiny golden-angle preference keeps multi-flower rings artistically spiraled
          const goldenBias = aStep === 0 ? -0.06 : 0;

          const score =
            polar * 1.65 +
            radialDist * 0.42 +
            reachDeviation * 1.15 +
            gapToNearest * 0.48 +
            comPenalty * 0.85 +
            goldenBias;

          if (score < bestScore) {
            bestScore = score;
            bestCandidate = {
              polar,
              azimuth,
              domeRadius,
              outwardDir: outwardDir.clone(),
              headOrigin: headOrigin.clone(),
              headQuat: headQuat.clone(),
              obb,
              overlap,
            };
          }

          // Since reachOffsets are sorted ascending, the first non-overlapping reach at
          // this (polar, azimuth) is the tightest along this ray; no need to test farther out.
          break;
        }
      }
    }
  }

  let chosen = bestCandidate ?? fallbackCandidate!;

  // Guarantee strict non-overlap even if every grid point was crowded (push cleanly along ray)
  if (chosen.overlap > 0) {
    let pushedRadius = chosen.domeRadius;
    for (let iter = 0; iter < 12 && chosen.overlap > 0; iter++) {
      pushedRadius += chosen.overlap + 0.08;
      const nextCenter = BOUQUET_PIVOT.clone().addScaledVector(chosen.outwardDir, pushedRadius);
      const nextOrigin = nextCenter
        .clone()
        .sub(metrics.localCenter.clone().applyQuaternion(chosen.headQuat));
      const nextObb = createOrientedBox(
        metrics.localHeadBox,
        nextOrigin,
        chosen.headQuat,
        metrics.envelopeTightness
      );
      const nextOverlap = evaluateMaxOverlap(nextObb, existing, clearanceMargin);
      chosen = {
        ...chosen,
        domeRadius: pushedRadius,
        headOrigin: nextOrigin,
        obb: nextObb,
        overlap: nextOverlap,
      };
    }
  }

  // Stage 2: Fine local polish on the newly placed bloom (nudges polar/reach tighter while
  // strictly preserving zero overlap so the bouquet looks hand-crafted and cohesive)
  const localStepPolar = 0.025;
  const localStepReach = 0.04;
  for (let pass = 0; pass < 4; pass++) {
    const scale = 1 / (pass + 1);
    const candidates: Array<[number, number]> = [
      [chosen.polar - localStepPolar * scale, chosen.domeRadius],
      [chosen.polar, chosen.domeRadius - localStepReach * scale],
      [chosen.polar - localStepPolar * scale * 0.7, chosen.domeRadius - localStepReach * scale * 0.7],
    ];
    for (const [tryPolar, tryReach] of candidates) {
      if (tryPolar < 0.16 || tryReach < 2.1) continue;
      const tryDir = new THREE.Vector3(
        Math.sin(tryPolar) * Math.sin(chosen.azimuth),
        Math.cos(tryPolar),
        Math.sin(tryPolar) * Math.cos(chosen.azimuth)
      ).normalize();
      const tryQuat = computeBloomQuaternion(metrics, tryDir, chosen.azimuth + index * 1.17);
      const tryCenter = BOUQUET_PIVOT.clone().addScaledVector(tryDir, tryReach);
      const tryOrigin = tryCenter
        .clone()
        .sub(metrics.localCenter.clone().applyQuaternion(tryQuat));
      const tryObb = createOrientedBox(
        metrics.localHeadBox,
        tryOrigin,
        tryQuat,
        metrics.envelopeTightness
      );
      const tryOverlap = evaluateMaxOverlap(tryObb, existing, clearanceMargin);
      if (tryOverlap <= 0) {
        chosen = {
          ...chosen,
          polar: tryPolar,
          domeRadius: tryReach,
          outwardDir: tryDir,
          headOrigin: tryOrigin,
          headQuat: tryQuat,
          obb: tryObb,
          overlap: tryOverlap,
        };
      }
    }
  }

  const stemAttachWorld = metrics.stemAttachLocal
    .clone()
    .applyQuaternion(chosen.headQuat)
    .add(chosen.headOrigin);

  return {
    index,
    species: metrics.species,
    headOrigin: chosen.headOrigin,
    headQuaternion: chosen.headQuat,
    outwardDir: chosen.outwardDir,
    polarAngle: chosen.polar,
    azimuth: chosen.azimuth,
    domeRadius: chosen.domeRadius,
    stemAttachWorld,
    obb: chosen.obb,
    metrics,
  };
}
