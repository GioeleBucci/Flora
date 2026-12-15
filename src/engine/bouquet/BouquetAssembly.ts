import * as THREE from 'three';
import { createSharedStemMaterial } from '../geometry/botanicalMaterial';
import { hexToColor, lerp, smoothstep } from '../geometry/color';
import { buildParametricSurface } from '../geometry/parametricSurface';
import { buildTaperedStemGeometry } from '../geometry/stem';
import { getSpeciesById } from '../registry';
import type { CameraFraming, FlowerState, SpeciesId, SpeciesInstance } from '../types';
import { computeAccurateWorldBox } from './bounds';
import {
  BOUQUET_PIVOT,
  BOUQUET_STEM_BOTTOM_Y,
  MAX_BOUQUET_FLOWERS,
  measureBloomMetrics,
  solveNextBloomPlacement,
  type PlacedBloom,
} from './layout';

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

interface BouquetFlowerEntry {
  state: FlowerState;
  instance: SpeciesInstance;
  headGroup: THREE.Object3D;
  placement: PlacedBloom;
  stemMesh: THREE.Mesh;
}

const SPECIES_STEM_COLORS: Record<SpeciesId, { top: string; bottom: string; radius: number }> = {
  sunflower: { top: '#4f7332', bottom: '#2f4b1f', radius: 0.068 },
  tulip: { top: '#5a8040', bottom: '#385828', radius: 0.052 },
  rose: { top: '#456834', bottom: '#2a4520', radius: 0.048 },
  orchid: { top: '#486c39', bottom: '#2b4623', radius: 0.044 },
  stargazer: { top: '#4c7538', bottom: '#2d4d22', radius: 0.056 },
  chrysanthemum: { top: '#4b7034', bottom: '#2d4920', radius: 0.056 },
};

/**
 * Hides standalone solo stem/leaf meshes on a species root so only the authentic
 * `<species>-head` bloom remains visible, ready to be mounted onto a clean
 * converging spiral bouquet stem.
 */
function isolateBloomHead(species: SpeciesId, root: THREE.Group): THREE.Object3D {
  const headName = `${species}-head`;
  let headObj: THREE.Object3D | null = null;

  for (const child of root.children) {
    if (child.name === headName) {
      child.visible = true;
      headObj = child;
    } else {
      child.visible = false;
    }
  }

  return headObj ?? root;
}

/**
 * Computes a dedicated, non-overlapping spiral slot at the hand-tied bouquet grip
 * and bottom flare for stem `slotIndex` so stems form a real French spiral bundle
 * with zero z-fighting or stem-on-stem interpenetration.
 */
function buildBouquetStemCurve(
  placement: PlacedBloom,
  slotIndex: number
): THREE.CatmullRomCurve3 {
  const attach = placement.stemAttachWorld;

  // Direction leaving the back of the bloom receptacle so the stem enters cleanly
  const backDir =
    placement.metrics.facingMode === 'forward'
      ? new THREE.Vector3(0, -0.35, -0.94).applyQuaternion(placement.headQuaternion).normalize()
      : new THREE.Vector3(0, -1, 0).applyQuaternion(placement.headQuaternion).normalize();

  const p0 = attach.clone();
  const p1 = attach.clone().addScaledVector(backDir, 0.34);

  // Dedicated golden-angle radial slot at the hand-tied grip (zero overlapping stems)
  const gripRadius = slotIndex === 0 ? 0.0 : 0.075 + Math.sqrt(slotIndex) * 0.068;
  const gripAngle = slotIndex * GOLDEN_ANGLE + placement.azimuth * 0.18;
  const pGrip = new THREE.Vector3(
    BOUQUET_PIVOT.x + Math.cos(gripAngle) * gripRadius,
    BOUQUET_PIVOT.y,
    BOUQUET_PIVOT.z + Math.sin(gripAngle) * gripRadius
  );

  // Midpoint smoothly arches inward from bloom back toward the spiral grip
  const midX = lerp(p1.x, pGrip.x, 0.56) * 0.88;
  const midY = lerp(p1.y, pGrip.y, 0.52);
  const midZ = lerp(p1.z, pGrip.z, 0.56) * 0.88;
  const pMid = new THREE.Vector3(midX, midY, midZ);

  // Gentle classic hand-tied flare below the binding point (twisted opposite the upper entry)
  const flareAngle = gripAngle + 0.52;
  const flareRadius = slotIndex === 0 ? 0.03 : gripRadius * 1.85 + 0.08;
  const bottomY = BOUQUET_STEM_BOTTOM_Y - (slotIndex % 3) * 0.06;
  const pEnd = new THREE.Vector3(
    BOUQUET_PIVOT.x + Math.cos(flareAngle) * flareRadius,
    bottomY,
    BOUQUET_PIVOT.z + Math.sin(flareAngle) * flareRadius
  );

  return new THREE.CatmullRomCurve3([p0, p1, pMid, pGrip, pEnd]);
}

/**
 * Builds or updates a sleek, restrained dark-satin bouquet binding wrap around
 * the gathered stem grip at BOUQUET_PIVOT.
 */
function buildRibbonWrapGeometry(
  bundleRadius: number,
  targetGeometry?: THREE.BufferGeometry
): THREE.BufferGeometry {
  const height = 0.52;
  const cTop = new THREE.Color('#2c2832');
  const cMid = new THREE.Color('#3c3745');
  const cBot = new THREE.Color('#232028');

  return buildParametricSurface({
    uSegments: 28,
    vSegments: 10,
    closedU: true,
    targetGeometry,
    evaluate: (u, v, target) => {
      const a = u * Math.PI * 2;
      const y = BOUQUET_PIVOT.y + (v - 0.5) * height;
      // Subtle hourglass pinch at the center + delicate overlapping wrap bands
      const pinch = 1.0 + 0.09 * Math.pow((v - 0.5) * 2, 2);
      const bandFold = 0.012 * Math.sin(v * Math.PI * 5.0 + a * 0.5);
      const r = bundleRadius * pinch + bandFold;
      target.set(Math.cos(a) * r, y, Math.sin(a) * r);
    },
    colorAt: (_u, v, _pos, target) => {
      const edge = Math.abs(v - 0.5) * 2;
      target.copy(cMid).lerp(v > 0.5 ? cTop : cBot, smoothstep(0.15, 0.95, edge));
    },
  });
}

/**
 * Manages the full 3D procedural Bouquet scene graph:
 * - Committed flowers (permanent once added)
 * - Optional staged preview flower (in-place updates when re-rolling same species)
 * - Converging non-overlapping spiral bouquet stems & subtle matte ribbon tie
 * - Exact bounding-box camera framing and clean WebGL resource disposal
 */
export class BouquetAssembly {
  readonly group: THREE.Group;

  private readonly flowersGroup: THREE.Group;
  private readonly stemsGroup: THREE.Group;
  private readonly sharedStemMaterial: THREE.MeshStandardMaterial;
  private readonly ribbonMaterial: THREE.MeshPhysicalMaterial;
  private readonly ribbonMesh: THREE.Mesh;
  private readonly ribbonGeo: THREE.BufferGeometry;

  private committed: BouquetFlowerEntry[] = [];
  private staged: BouquetFlowerEntry | null = null;
  private previewBaseOrigin = new THREE.Vector3();
  private previewOutwardDir = new THREE.Vector3(0, 1, 0);
  private disposed = false;

  constructor() {
    this.group = new THREE.Group();
    this.group.name = 'bouquet-root';

    this.flowersGroup = new THREE.Group();
    this.flowersGroup.name = 'bouquet-flowers';
    this.group.add(this.flowersGroup);

    this.stemsGroup = new THREE.Group();
    this.stemsGroup.name = 'bouquet-stems';
    this.group.add(this.stemsGroup);

    this.sharedStemMaterial = createSharedStemMaterial(true);

    this.ribbonMaterial = new THREE.MeshPhysicalMaterial({
      vertexColors: true,
      roughness: 0.72,
      metalness: 0.04,
      sheen: 0.55,
      sheenRoughness: 0.62,
      sheenColor: new THREE.Color('#6b637a'),
      side: THREE.DoubleSide,
    });
    this.ribbonGeo = buildRibbonWrapGeometry(0.24);
    this.ribbonMesh = new THREE.Mesh(this.ribbonGeo, this.ribbonMaterial);
    this.ribbonMesh.name = 'bouquet-ribbon-wrap';
    this.ribbonMesh.visible = false;
    this.group.add(this.ribbonMesh);
  }

  getCommittedCount(): number {
    return this.committed.length;
  }

  getCommittedStates(): FlowerState[] {
    return this.committed.map((entry) => ({
      species: entry.state.species,
      seed: entry.state.seed,
      params: { ...entry.state.params },
    }));
  }

  getStagedState(): FlowerState | null {
    if (!this.staged) return null;
    return {
      species: this.staged.state.species,
      seed: this.staged.state.seed,
      params: { ...this.staged.state.params },
    };
  }

  hasAnyFlower(): boolean {
    return this.committed.length > 0 || this.staged !== null;
  }

  getPlacements(includeStaged = true): PlacedBloom[] {
    const list = this.committed.map((e) => e.placement);
    if (includeStaged && this.staged) {
      list.push(this.staged.placement);
    }
    return list;
  }

  /**
   * Stages a candidate flower live in the next collision-free bouquet slot.
   * Reuses the existing staged SpeciesInstance in-place when re-rolling the
   * same species (0 shader recompiles!).
   */
  setStagedFlower(state: FlowerState): boolean {
    if (this.disposed || this.committed.length >= MAX_BOUQUET_FLOWERS) {
      return false;
    }

    const species = getSpeciesById(state.species);
    if (!species || !species.implemented) return false;

    const existingPlacements = this.committed.map((e) => e.placement);
    const slotIndex = this.committed.length;

    if (this.staged && this.staged.state.species === state.species) {
      // Fast path: update staged instance in-place (zero WebGL shader recompiles)
      this.staged.instance.update(state.params, state.seed);
      const headGroup = isolateBloomHead(state.species, this.staged.instance.group);
      const metrics = measureBloomMetrics(state.species, this.staged.instance.group);
      const placement = solveNextBloomPlacement(metrics, existingPlacements);

      headGroup.position.copy(placement.headOrigin);
      headGroup.quaternion.copy(placement.headQuaternion);

      this.updateStemMesh(this.staged.stemMesh, state.species, placement, slotIndex);
      this.staged.state = {
        species: state.species,
        seed: state.seed,
        params: { ...state.params },
      };
      this.staged.headGroup = headGroup;
      this.staged.placement = placement;
      this.previewBaseOrigin.copy(placement.headOrigin);
      this.previewOutwardDir.copy(placement.outwardDir);
      this.updateRibbonWrap();
      return true;
    }

    // Species changed or first staged flower: dispose previous staged instance cleanly
    this.clearStagedFlower();

    const entry = this.createFlowerEntry(state, existingPlacements, slotIndex);
    if (!entry) return false;

    this.staged = entry;
    this.flowersGroup.add(entry.instance.group);
    this.stemsGroup.add(entry.stemMesh);
    this.previewBaseOrigin.copy(entry.placement.headOrigin);
    this.previewOutwardDir.copy(entry.placement.outwardDir);
    this.updateRibbonWrap();
    return true;
  }

  /**
   * Permanently commits the currently staged flower into the bouquet.
   * Once committed, it cannot be undone or removed.
   */
  commitStagedFlower(): boolean {
    if (this.disposed || !this.staged || this.committed.length >= MAX_BOUQUET_FLOWERS) {
      return false;
    }

    // Snap staged bloom cleanly back to its exact resting position (stop breathing offset)
    this.staged.headGroup.position.copy(this.staged.placement.headOrigin);

    this.committed.push(this.staged);
    this.staged = null;
    this.updateRibbonWrap();
    return true;
  }

  /**
   * Directly appends a flower into the committed bouquet (used for reconstructing
   * a shared `?b=` bouquet deterministically).
   */
  addCommittedFlower(state: FlowerState): boolean {
    if (this.disposed || this.committed.length >= MAX_BOUQUET_FLOWERS) {
      return false;
    }
    this.clearStagedFlower();

    const existingPlacements = this.committed.map((e) => e.placement);
    const entry = this.createFlowerEntry(state, existingPlacements, this.committed.length);
    if (!entry) return false;

    this.committed.push(entry);
    this.flowersGroup.add(entry.instance.group);
    this.stemsGroup.add(entry.stemMesh);
    this.updateRibbonWrap();
    return true;
  }

  /**
   * Discards the currently uncommitted staged flower (if any) and disposes its GPU resources.
   */
  clearStagedFlower(): void {
    if (!this.staged) return;
    this.disposeEntry(this.staged);
    this.staged = null;
    this.updateRibbonWrap();
  }

  /**
   * Subtle organic breathing float on the uncommitted staged flower so the user can
   * immediately tell which flower is live-staged before clicking Add.
   */
  updatePreviewAnimation(timeSeconds: number): void {
    if (!this.staged) return;
    const pulse = Math.sin(timeSeconds * 2.6) * 0.045;
    this.staged.headGroup.position
      .copy(this.previewBaseOrigin)
      .addScaledVector(this.previewOutwardDir, pulse);
  }

  /**
   * Computes balanced camera framing from the exact current 3D bounding box of the bouquet.
   * Uses generous vertical-FOV headroom so even the very first flower (bloom + full stem)
   * sits comfortably above the bottom dock and subsequent flowers fit without zoom resets.
   */
  computeCameraFraming(centeredShowcase: boolean): CameraFraming {
    if (!this.hasAnyFlower()) {
      return {
        distance: 13.6,
        elevation: 0.24,
        azimuth: 0.26,
        studioTargetY: -1.65,
        viewerTargetY: -1.15,
        minDistance: 3.2,
        maxDistance: 28.0,
      };
    }

    const box = computeAccurateWorldBox(this.group);
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const horizSpan = Math.max(size.x, size.z);

    // 34 deg vertical FOV (H_vis ≈ 0.611 * d): keep generous dark studio margin around full stem + dome
    const distance = centeredShowcase
      ? Math.max(11.4, size.y * 2.35, horizSpan * 2.25)
      : Math.max(13.6, size.y * 2.65, horizSpan * 2.4);

    // Shift camera target slightly downward in builder mode so bouquet floats cleanly above the dock
    const builderOffsetY = -size.y * 0.1 - 0.15;

    return {
      distance,
      elevation: 0.24,
      azimuth: 0.26,
      studioTargetY: centeredShowcase ? center.y : center.y + builderOffsetY,
      viewerTargetY: center.y,
      minDistance: 3.2,
      maxDistance: Math.max(28.0, distance * 2.0),
    };
  }

  /**
   * Clears all flowers (committed + staged) and explicitly disposes every geometry/material.
   */
  clearAll(): void {
    this.clearStagedFlower();
    for (const entry of this.committed) {
      this.disposeEntry(entry);
    }
    this.committed = [];
    this.updateRibbonWrap();
  }

  dispose(): void {
    if (this.disposed) return;
    this.clearAll();
    this.disposed = true;
    this.ribbonGeo.dispose();
    this.ribbonMaterial.dispose();
    this.sharedStemMaterial.dispose();
    this.group.removeFromParent();
  }

  private createFlowerEntry(
    state: FlowerState,
    existingPlacements: readonly PlacedBloom[],
    slotIndex: number
  ): BouquetFlowerEntry | null {
    const species = getSpeciesById(state.species);
    if (!species || !species.implemented) return null;

    const instance = species.createInstance(state.params, state.seed);
    const headGroup = isolateBloomHead(state.species, instance.group);
    const metrics = measureBloomMetrics(state.species, instance.group);
    const placement = solveNextBloomPlacement(metrics, existingPlacements);

    headGroup.position.copy(placement.headOrigin);
    headGroup.quaternion.copy(placement.headQuaternion);

    const stemStyle = SPECIES_STEM_COLORS[state.species];
    const stemCurve = buildBouquetStemCurve(placement, slotIndex);
    const cTop = hexToColor(stemStyle.top);
    const cBot = hexToColor(stemStyle.bottom);

    const stemGeo = buildTaperedStemGeometry(stemCurve, {
      tubularSegments: 22,
      radialSegments: 8,
      radiusAt: (t) => lerp(stemStyle.radius * 0.92, stemStyle.radius * 1.12, t),
      colorAt: (t, _a, target) => {
        target.copy(cTop).lerp(cBot, t);
      },
    });
    const stemMesh = new THREE.Mesh(stemGeo, this.sharedStemMaterial);
    stemMesh.name = `bouquet-stem-${slotIndex}`;

    return {
      state: {
        species: state.species,
        seed: state.seed,
        params: { ...state.params },
      },
      instance,
      headGroup,
      placement,
      stemMesh,
    };
  }

  private updateStemMesh(
    stemMesh: THREE.Mesh,
    species: SpeciesId,
    placement: PlacedBloom,
    slotIndex: number
  ): void {
    const stemStyle = SPECIES_STEM_COLORS[species];
    const stemCurve = buildBouquetStemCurve(placement, slotIndex);
    const cTop = hexToColor(stemStyle.top);
    const cBot = hexToColor(stemStyle.bottom);

    buildTaperedStemGeometry(stemCurve, {
      tubularSegments: 22,
      radialSegments: 8,
      targetGeometry: stemMesh.geometry,
      updatePositions: true,
      updateColors: true,
      radiusAt: (t) => lerp(stemStyle.radius * 0.92, stemStyle.radius * 1.12, t),
      colorAt: (t, _a, target) => {
        target.copy(cTop).lerp(cBot, t);
      },
    });
  }

  private updateRibbonWrap(): void {
    const totalCount = this.committed.length + (this.staged ? 1 : 0);
    if (totalCount < 2) {
      this.ribbonMesh.visible = false;
      return;
    }

    const maxSlot = totalCount - 1;
    const outerStemRadius = 0.075 + Math.sqrt(maxSlot) * 0.068 + 0.072;
    buildRibbonWrapGeometry(outerStemRadius, this.ribbonGeo);
    this.ribbonMesh.visible = true;
  }

  private disposeEntry(entry: BouquetFlowerEntry): void {
    entry.instance.group.removeFromParent();
    entry.instance.dispose();
    entry.stemMesh.removeFromParent();
    entry.stemMesh.geometry.dispose();
  }
}
