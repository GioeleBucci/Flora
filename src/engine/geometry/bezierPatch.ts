import * as THREE from 'three';

/**
 * General M x N tensor-product Bézier surface patch evaluator & mesh builder.
 * Supports bicubic (4x4) and higher-order patches with analytical tangents,
 * cached Bernstein basis tables, zero-allocation in-place BufferGeometry updates,
 * normal-direction relief displacement, per-vertex color hooks, and winding-safe X mirroring.
 */

export type BezierControlGrid = THREE.Vector3[][];

const BINOMIAL_CACHE: number[][] = [
  [1],
  [1, 1],
  [1, 2, 1],
  [1, 3, 3, 1],
  [1, 4, 6, 4, 1],
  [1, 5, 10, 10, 5, 1],
  [1, 6, 15, 20, 15, 6, 1],
];

function binomial(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  if (n < BINOMIAL_CACHE.length) {
    return BINOMIAL_CACHE[n][k];
  }
  let res = 1;
  for (let i = 1; i <= k; i++) {
    res = (res * (n - i + 1)) / i;
  }
  return res;
}

function bernsteinBasis(n: number, t: number, out: Float64Array | number[]): void {
  const oneMinusT = 1 - t;
  for (let i = 0; i <= n; i++) {
    out[i] = binomial(n, i) * Math.pow(t, i) * Math.pow(oneMinusT, n - i);
  }
}

function bernsteinDerivative(n: number, t: number, out: Float64Array | number[]): void {
  if (n === 0) {
    out[0] = 0;
    return;
  }
  const lower = new Float64Array(n);
  bernsteinBasis(n - 1, t, lower);
  for (let i = 0; i <= n; i++) {
    const a = i > 0 ? lower[i - 1] : 0;
    const b = i < n ? lower[i] : 0;
    out[i] = n * (a - b);
  }
}

interface BasisTable {
  b: Float64Array[];
  db: Float64Array[];
}

const BASIS_TABLE_CACHE = new Map<string, BasisTable>();

function getBasisTable(degree: number, segments: number): BasisTable {
  const key = `${degree}:${segments}`;
  let cached = BASIS_TABLE_CACHE.get(key);
  if (cached) return cached;

  const count = degree + 1;
  const b: Float64Array[] = [];
  const db: Float64Array[] = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const bRow = new Float64Array(count);
    const dbRow = new Float64Array(count);
    bernsteinBasis(degree, t, bRow);
    bernsteinDerivative(degree, t, dbRow);
    b.push(bRow);
    db.push(dbRow);
  }

  cached = { b, db };
  BASIS_TABLE_CACHE.set(key, cached);
  return cached;
}

/**
 * Evaluate a single point on an M x N Bézier patch.
 * Grid indexing: controlPoints[vIndex][uIndex], where v runs base -> tip (0..1)
 * and u runs left edge -> right edge (0..1).
 */
export function evaluateBezierPatchPoint(
  controlPoints: BezierControlGrid,
  u: number,
  v: number,
  target = new THREE.Vector3()
): THREE.Vector3 {
  const rows = controlPoints.length;
  const cols = controlPoints[0].length;
  const nV = rows - 1;
  const nU = cols - 1;

  const bu = new Float64Array(cols);
  const bv = new Float64Array(rows);
  bernsteinBasis(nU, u, bu);
  bernsteinBasis(nV, v, bv);

  target.set(0, 0, 0);
  for (let j = 0; j < rows; j++) {
    const wv = bv[j];
    const row = controlPoints[j];
    for (let i = 0; i < cols; i++) {
      const w = wv * bu[i];
      const cp = row[i];
      target.x += cp.x * w;
      target.y += cp.y * w;
      target.z += cp.z * w;
    }
  }
  return target;
}

export interface BezierPatchOptions {
  uSegments?: number;
  vSegments?: number;
  /** Mirror geometry across X=0 while preserving front-facing winding order */
  mirrorX?: boolean;
  /** Flip triangle winding */
  flipWinding?: boolean;
  /** Optional normal-direction relief displacement (in world units) */
  displace?: (u: number, v: number, position: THREE.Vector3, normal: THREE.Vector3) => number;
  /** Optional vertex color writer */
  colorAt?: (u: number, v: number, position: THREE.Vector3, target: THREE.Color) => void;
  /** Reuse an existing BufferGeometry in-place (zero allocation / zero VBO churn) */
  targetGeometry?: THREE.BufferGeometry;
  /** Set false to skip recomputing positions & normals (e.g. palette-only updates) */
  updatePositions?: boolean;
  /** Set false to skip rewriting vertex colors (e.g. geometry-only updates) */
  updateColors?: boolean;
}

// Reusable scratch vectors to eliminate per-call garbage collection
const _pos = new THREE.Vector3();
const _du = new THREE.Vector3();
const _dv = new THREE.Vector3();
const _normal = new THREE.Vector3();
const _color = new THREE.Color();

/**
 * Tessellate (or update in-place) a Bézier patch into a Three.js BufferGeometry
 * with smooth normals, clean UVs, optional displacement, and optional vertex colors.
 */
export function buildBezierPatchGeometry(
  controlPoints: BezierControlGrid,
  options: BezierPatchOptions = {}
): THREE.BufferGeometry {
  const uSegments = options.uSegments ?? 28;
  const vSegments = options.vSegments ?? 32;
  const mirrorX = options.mirrorX ?? false;
  const flipWinding = options.flipWinding ?? false;

  const vertexCount = (uSegments + 1) * (vSegments + 1);
  const targetGeo = options.targetGeometry;
  const canReuse =
    targetGeo !== undefined &&
    targetGeo.getAttribute('position')?.count === vertexCount;

  const updatePositions = canReuse ? (options.updatePositions ?? true) : true;
  const updateColors =
    options.colorAt !== undefined && (canReuse ? (options.updateColors ?? true) : true);

  // Fast path: color-only update on an existing geometry skips Bézier math & normal recomputation
  if (canReuse && !updatePositions && updateColors && options.colorAt) {
    const posAttr = targetGeo.getAttribute('position') as THREE.BufferAttribute;
    const posArr = posAttr.array as Float32Array;
    let colorAttr = targetGeo.getAttribute('color') as THREE.BufferAttribute | undefined;
    if (!colorAttr || colorAttr.count !== vertexCount) {
      colorAttr = new THREE.BufferAttribute(new Float32Array(vertexCount * 3), 3);
      targetGeo.setAttribute('color', colorAttr);
    }
    const colorArr = colorAttr.array as Float32Array;
    let ptr3 = 0;
    for (let iv = 0; iv <= vSegments; iv++) {
      const v = iv / vSegments;
      for (let iu = 0; iu <= uSegments; iu++) {
        const u = iu / uSegments;
        _pos.set(posArr[ptr3], posArr[ptr3 + 1], posArr[ptr3 + 2]);
        options.colorAt(u, v, _pos, _color);
        colorArr[ptr3] = _color.r;
        colorArr[ptr3 + 1] = _color.g;
        colorArr[ptr3 + 2] = _color.b;
        ptr3 += 3;
      }
    }
    colorAttr.needsUpdate = true;
    return targetGeo;
  }

  const rows = controlPoints.length;
  const cols = controlPoints[0].length;
  const nV = rows - 1;
  const nU = cols - 1;

  const uTable = getBasisTable(nU, uSegments);
  const vTable = getBasisTable(nV, vSegments);

  let geometry: THREE.BufferGeometry;
  let posAttr: THREE.BufferAttribute;
  let positions: Float32Array;
  let uvs: Float32Array | null = null;
  let colorAttr: THREE.BufferAttribute | null = null;
  let colors: Float32Array | null = null;

  if (canReuse) {
    geometry = targetGeo;
    posAttr = geometry.getAttribute('position') as THREE.BufferAttribute;
    positions = posAttr.array as Float32Array;
    if (updateColors) {
      let existingColor = geometry.getAttribute('color') as THREE.BufferAttribute | undefined;
      if (!existingColor || existingColor.count !== vertexCount) {
        existingColor = new THREE.BufferAttribute(new Float32Array(vertexCount * 3), 3);
        geometry.setAttribute('color', existingColor);
      }
      colorAttr = existingColor;
      colors = existingColor.array as Float32Array;
    }
  } else {
    geometry = new THREE.BufferGeometry();
    positions = new Float32Array(vertexCount * 3);
    posAttr = new THREE.BufferAttribute(positions, 3);
    uvs = new Float32Array(vertexCount * 2);
    if (options.colorAt) {
      colors = new Float32Array(vertexCount * 3);
      colorAttr = new THREE.BufferAttribute(colors, 3);
    }
  }

  const hasDisplace = options.displace !== undefined;
  let ptr3 = 0;
  let ptr2 = 0;

  for (let iv = 0; iv <= vSegments; iv++) {
    const v = iv / vSegments;
    const bv = vTable.b[iv];
    const dbv = vTable.db[iv];

    for (let iu = 0; iu <= uSegments; iu++) {
      const u = iu / uSegments;
      const bu = uTable.b[iu];
      const dbu = uTable.db[iu];

      let px = 0;
      let py = 0;
      let pz = 0;
      let dux = 0;
      let duy = 0;
      let duz = 0;
      let dvx = 0;
      let dvy = 0;
      let dvz = 0;

      for (let j = 0; j < rows; j++) {
        const wv = bv[j];
        const dwv = dbv[j];
        const row = controlPoints[j];
        for (let i = 0; i < cols; i++) {
          const cp = row[i];
          const bui = bu[i];
          const w = wv * bui;
          px += cp.x * w;
          py += cp.y * w;
          pz += cp.z * w;

          if (hasDisplace) {
            const wdu = wv * dbu[i];
            const wdv = dwv * bui;
            dux += cp.x * wdu;
            duy += cp.y * wdu;
            duz += cp.z * wdu;
            dvx += cp.x * wdv;
            dvy += cp.y * wdv;
            dvz += cp.z * wdv;
          }
        }
      }

      _pos.set(px, py, pz);

      if (options.displace) {
        _du.set(dux, duy, duz);
        _dv.set(dvx, dvy, dvz);
        _normal.crossVectors(_du, _dv);
        if (_normal.lengthSq() > 1e-10) {
          _normal.normalize();
        } else {
          _normal.set(0, 0, 1);
        }
        const offset = options.displace(u, v, _pos, _normal);
        _pos.addScaledVector(_normal, offset);
      }

      if (mirrorX) {
        _pos.x = -_pos.x;
      }

      positions[ptr3] = _pos.x;
      positions[ptr3 + 1] = _pos.y;
      positions[ptr3 + 2] = _pos.z;

      if (uvs) {
        uvs[ptr2] = u;
        uvs[ptr2 + 1] = v;
      }

      if (colors && options.colorAt) {
        options.colorAt(u, v, _pos, _color);
        colors[ptr3] = _color.r;
        colors[ptr3 + 1] = _color.g;
        colors[ptr3 + 2] = _color.b;
      }

      ptr3 += 3;
      ptr2 += 2;
    }
  }

  if (canReuse) {
    posAttr.needsUpdate = true;
    if (colorAttr) {
      colorAttr.needsUpdate = true;
    }
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    return geometry;
  }

  const indexCount = uSegments * vSegments * 6;
  const indices =
    vertexCount > 65535 ? new Uint32Array(indexCount) : new Uint16Array(indexCount);
  const stride = uSegments + 1;
  const reverse = mirrorX !== flipWinding;

  let idxPtr = 0;
  for (let iv = 0; iv < vSegments; iv++) {
    for (let iu = 0; iu < uSegments; iu++) {
      const a = iv * stride + iu;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;

      if (!reverse) {
        indices[idxPtr++] = a;
        indices[idxPtr++] = b;
        indices[idxPtr++] = d;
        indices[idxPtr++] = a;
        indices[idxPtr++] = d;
        indices[idxPtr++] = c;
      } else {
        indices[idxPtr++] = a;
        indices[idxPtr++] = d;
        indices[idxPtr++] = b;
        indices[idxPtr++] = a;
        indices[idxPtr++] = c;
        indices[idxPtr++] = d;
      }
    }
  }

  geometry.setAttribute('position', posAttr);
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs!, 2));
  if (colorAttr) {
    geometry.setAttribute('color', colorAttr);
  }
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeVertexNormals();
  return geometry;
}
