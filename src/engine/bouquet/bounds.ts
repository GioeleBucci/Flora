import * as THREE from 'three';

/**
 * Oriented Bounding Box (OBB) in 3D space, used for exact non-overlapping
 * bouquet packing without petal clipping or z-fighting.
 */
export interface OrientedBox3D {
  center: THREE.Vector3;
  /** Orthonormal local basis vectors [ux, uy, uz] in world space */
  axes: [THREE.Vector3, THREE.Vector3, THREE.Vector3];
  /** Half-extents along [ux, uy, uz] */
  halfExtents: THREE.Vector3;
  /** Tight circumsphere radius for fast broad-phase rejection */
  boundingRadius: number;
}

const _corner = new THREE.Vector3();
const _instMat = new THREE.Matrix4();
const _worldInstMat = new THREE.Matrix4();

function expandBoxByLocalBox(
  target: THREE.Box3,
  localBox: THREE.Box3,
  matrix: THREE.Matrix4
): void {
  const minX = localBox.min.x;
  const minY = localBox.min.y;
  const minZ = localBox.min.z;
  const maxX = localBox.max.x;
  const maxY = localBox.max.y;
  const maxZ = localBox.max.z;

  for (let ix = 0; ix < 2; ix++) {
    const x = ix === 0 ? minX : maxX;
    for (let iy = 0; iy < 2; iy++) {
      const y = iy === 0 ? minY : maxY;
      for (let iz = 0; iz < 2; iz++) {
        const z = iz === 0 ? minZ : maxZ;
        _corner.set(x, y, z).applyMatrix4(matrix);
        target.expandByPoint(_corner);
      }
    }
  }
}

/**
 * Computes an exact world-space Box3 for an Object3D hierarchy, accurately
 * accounting for active InstancedMesh instance matrices (up to `mesh.count`),
 * which Three.js's built-in `Box3.setFromObject` does not always keep tight
 * after in-place BufferGeometry mutations.
 */
export function computeAccurateWorldBox(root: THREE.Object3D): THREE.Box3 {
  root.updateWorldMatrix(true, true);
  const box = new THREE.Box3();

  root.traverse((obj) => {
    if (!obj.visible) return;

    const instMesh = obj as THREE.InstancedMesh;
    if (instMesh.isInstancedMesh) {
      const geo = instMesh.geometry;
      if (!geo) return;
      geo.computeBoundingBox();
      const localBox = geo.boundingBox;
      if (!localBox || localBox.isEmpty()) return;

      const count = instMesh.count;
      for (let i = 0; i < count; i++) {
        instMesh.getMatrixAt(i, _instMat);
        _worldInstMat.multiplyMatrices(instMesh.matrixWorld, _instMat);
        expandBoxByLocalBox(box, localBox, _worldInstMat);
      }
      return;
    }

    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh) {
      const geo = mesh.geometry;
      if (!geo) return;
      geo.computeBoundingBox();
      const localBox = geo.boundingBox;
      if (!localBox || localBox.isEmpty()) return;
      expandBoxByLocalBox(box, localBox, mesh.matrixWorld);
    }
  });

  return box;
}

/**
 * Builds an OrientedBox3D from a local-space Box3 and a world placement transform
 * (translation + unit quaternion).
 */
export function createOrientedBox(
  localBox: THREE.Box3,
  worldPosition: THREE.Vector3,
  worldQuaternion: THREE.Quaternion,
  shrinkFactor = 1.0
): OrientedBox3D {
  const localCenter = localBox.getCenter(new THREE.Vector3());
  const halfExtents = localBox.getSize(new THREE.Vector3()).multiplyScalar(0.5 * shrinkFactor);

  // Transform local box center into world space
  const center = localCenter.clone().applyQuaternion(worldQuaternion).add(worldPosition);

  const ux = new THREE.Vector3(1, 0, 0).applyQuaternion(worldQuaternion).normalize();
  const uy = new THREE.Vector3(0, 1, 0).applyQuaternion(worldQuaternion).normalize();
  const uz = new THREE.Vector3(0, 0, 1).applyQuaternion(worldQuaternion).normalize();

  return {
    center,
    axes: [ux, uy, uz],
    halfExtents,
    boundingRadius: halfExtents.length(),
  };
}

// Reusable scratch vectors for zero-GC SAT queries
const _t = new THREE.Vector3();
const _axis = new THREE.Vector3();

/**
 * Exact 3D Separating Axis Theorem (SAT) overlap test between two OrientedBox3Ds
 * inflated by `margin * 0.5` on each side (total required clearance = `margin`).
 *
 * Returns:
 *   > 0  : minimum penetration depth (boxes overlap or violate clearance margin)
 *   <= 0 : boxes are separated with at least `margin` clearance (value is -extraGap)
 */
export function computeObbPenetration(
  a: OrientedBox3D,
  b: OrientedBox3D,
  margin = 0.08
): number {
  _t.subVectors(b.center, a.center);
  const distSq = _t.lengthSq();
  const maxR = a.boundingRadius + b.boundingRadius + margin;
  if (distSq > maxR * maxR) {
    return maxR - Math.sqrt(distSq); // negative -> well separated
  }

  const aAxes = a.axes;
  const bAxes = b.axes;
  const ahx = a.halfExtents.x + margin * 0.5;
  const ahy = a.halfExtents.y + margin * 0.5;
  const ahz = a.halfExtents.z + margin * 0.5;
  const bhx = b.halfExtents.x + margin * 0.5;
  const bhy = b.halfExtents.y + margin * 0.5;
  const bhz = b.halfExtents.z + margin * 0.5;

  let minOverlap = Infinity;

  const testAxis = (axis: THREE.Vector3): boolean => {
    const lenSq = axis.lengthSq();
    if (lenSq < 1e-8) return true; // parallel axes -> skip
    const invLen = 1 / Math.sqrt(lenSq);
    const nx = axis.x * invLen;
    const ny = axis.y * invLen;
    const nz = axis.z * invLen;

    const projT = Math.abs(_t.x * nx + _t.y * ny + _t.z * nz);
    const rA =
      Math.abs(aAxes[0].x * nx + aAxes[0].y * ny + aAxes[0].z * nz) * ahx +
      Math.abs(aAxes[1].x * nx + aAxes[1].y * ny + aAxes[1].z * nz) * ahy +
      Math.abs(aAxes[2].x * nx + aAxes[2].y * ny + aAxes[2].z * nz) * ahz;
    const rB =
      Math.abs(bAxes[0].x * nx + bAxes[0].y * ny + bAxes[0].z * nz) * bhx +
      Math.abs(bAxes[1].x * nx + bAxes[1].y * ny + bAxes[1].z * nz) * bhy +
      Math.abs(bAxes[2].x * nx + bAxes[2].y * ny + bAxes[2].z * nz) * bhz;

    const overlap = rA + rB - projT;
    if (overlap < minOverlap) {
      minOverlap = overlap;
    }
    return overlap > 0;
  };

  // 6 face normals (3 from A, 3 from B)
  if (!testAxis(aAxes[0])) return minOverlap;
  if (!testAxis(aAxes[1])) return minOverlap;
  if (!testAxis(aAxes[2])) return minOverlap;
  if (!testAxis(bAxes[0])) return minOverlap;
  if (!testAxis(bAxes[1])) return minOverlap;
  if (!testAxis(bAxes[2])) return minOverlap;

  // 9 edge-edge cross products
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      _axis.crossVectors(aAxes[i], bAxes[j]);
      if (!testAxis(_axis)) return minOverlap;
    }
  }

  return minOverlap;
}

/**
 * Smooth oriented ellipsoid overlap test (inscribed in the OBB with slight organic
 * fullness). Combined with OBB SAT, this allows rounded botanical blooms (roses,
 * chrysanthemums, sunflowers) to nestle naturally without empty square corner gaps
 * while still preventing petals from intersecting or z-fighting.
 */
export function computeEllipsoidOverlap(
  a: OrientedBox3D,
  b: OrientedBox3D,
  margin = 0.08
): number {
  _t.subVectors(b.center, a.center);
  const dist = _t.length();
  if (dist < 1e-6) {
    return a.boundingRadius + b.boundingRadius + margin;
  }

  // Unit direction from A to B
  const dx = _t.x / dist;
  const dy = _t.y / dist;
  const dz = _t.z / dist;

  // Support radius of ellipsoid A along direction d:
  // r_A(d) = sqrt( (hx * (d·ux))^2 + (hy * (d·uy))^2 + (hz * (d·uz))^2 )
  const a0 = (dx * a.axes[0].x + dy * a.axes[0].y + dz * a.axes[0].z) * a.halfExtents.x;
  const a1 = (dx * a.axes[1].x + dy * a.axes[1].y + dz * a.axes[1].z) * a.halfExtents.y;
  const a2 = (dx * a.axes[2].x + dy * a.axes[2].y + dz * a.axes[2].z) * a.halfExtents.z;
  const rA = Math.sqrt(a0 * a0 + a1 * a1 + a2 * a2);

  const b0 = (dx * b.axes[0].x + dy * b.axes[0].y + dz * b.axes[0].z) * b.halfExtents.x;
  const b1 = (dx * b.axes[1].x + dy * b.axes[1].y + dz * b.axes[1].z) * b.halfExtents.y;
  const b2 = (dx * b.axes[2].x + dy * b.axes[2].y + dz * b.axes[2].z) * b.halfExtents.z;
  const rB = Math.sqrt(b0 * b0 + b1 * b1 + b2 * b2);

  return rA + rB + margin - dist;
}
