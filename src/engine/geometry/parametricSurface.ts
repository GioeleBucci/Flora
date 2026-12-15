import * as THREE from 'three';

export interface ParametricSurfaceOptions {
  uSegments: number;
  vSegments: number;
  evaluate: (u: number, v: number, target: THREE.Vector3) => void;
  colorAt?: (u: number, v: number, position: THREE.Vector3, target: THREE.Color) => void;
  flipWinding?: boolean;
  /** Wrap U smoothly (e.g. closed tubes/funnels) */
  closedU?: boolean;
  /** Reuse an existing BufferGeometry in-place (zero allocation / zero VBO churn) */
  targetGeometry?: THREE.BufferGeometry;
  /** Set false to skip recomputing positions & normals (e.g. palette-only updates) */
  updatePositions?: boolean;
  /** Set false to skip rewriting vertex colors */
  updateColors?: boolean;
}

const _pos = new THREE.Vector3();
const _color = new THREE.Color();

function smoothClosedUSeamNormals(
  geometry: THREE.BufferGeometry,
  uSegments: number,
  vSegments: number
): void {
  const normalAttr = geometry.getAttribute('normal') as THREE.BufferAttribute | undefined;
  if (!normalAttr) return;
  const arr = normalAttr.array as Float32Array;
  const stride = uSegments + 1;

  for (let iv = 0; iv <= vSegments; iv++) {
    const i0 = (iv * stride) * 3;
    const i1 = (iv * stride + uSegments) * 3;
    const nx = arr[i0] + arr[i1];
    const ny = arr[i0 + 1] + arr[i1 + 1];
    const nz = arr[i0 + 2] + arr[i1 + 2];
    const len = Math.hypot(nx, ny, nz);
    if (len > 1e-6) {
      const inv = 1 / len;
      arr[i0] = arr[i1] = nx * inv;
      arr[i0 + 1] = arr[i1 + 1] = ny * inv;
      arr[i0 + 2] = arr[i1 + 2] = nz * inv;
    }
  }
  normalAttr.needsUpdate = true;
}

/**
 * Reusable parametric surface mesh generator for arbitrary (u, v) -> R^3 forms.
 * Supports zero-allocation in-place updates on an existing BufferGeometry.
 */
export function buildParametricSurface(
  options: ParametricSurfaceOptions
): THREE.BufferGeometry {
  const { uSegments, vSegments, evaluate, colorAt, flipWinding = false } = options;

  const vertexCount = (uSegments + 1) * (vSegments + 1);
  const targetGeo = options.targetGeometry;
  const canReuse =
    targetGeo !== undefined &&
    targetGeo.getAttribute('position')?.count === vertexCount;

  const updatePositions = canReuse ? (options.updatePositions ?? true) : true;
  const updateColors =
    colorAt !== undefined && (canReuse ? (options.updateColors ?? true) : true);

  // Fast path: color-only update skips surface evaluation & normal recomputation
  if (canReuse && !updatePositions && updateColors && colorAt) {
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
        const uNorm = iu / uSegments;
        _pos.set(posArr[ptr3], posArr[ptr3 + 1], posArr[ptr3 + 2]);
        colorAt(uNorm, v, _pos, _color);
        colorArr[ptr3] = _color.r;
        colorArr[ptr3 + 1] = _color.g;
        colorArr[ptr3 + 2] = _color.b;
        ptr3 += 3;
      }
    }
    colorAttr.needsUpdate = true;
    return targetGeo;
  }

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
    if (colorAt) {
      colors = new Float32Array(vertexCount * 3);
      colorAttr = new THREE.BufferAttribute(colors, 3);
    }
  }

  let ptr3 = 0;
  let ptr2 = 0;

  for (let iv = 0; iv <= vSegments; iv++) {
    const v = iv / vSegments;
    for (let iu = 0; iu <= uSegments; iu++) {
      const uNorm = iu / uSegments;
      const uEval = options.closedU && iu === uSegments ? 0 : uNorm;
      evaluate(uEval, v, _pos);

      positions[ptr3] = _pos.x;
      positions[ptr3 + 1] = _pos.y;
      positions[ptr3 + 2] = _pos.z;

      if (uvs) {
        uvs[ptr2] = uNorm;
        uvs[ptr2 + 1] = v;
      }

      if (colors && colorAt) {
        colorAt(uNorm, v, _pos, _color);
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
    if (options.closedU) {
      smoothClosedUSeamNormals(geometry, uSegments, vSegments);
    }
    geometry.computeBoundingSphere();
    return geometry;
  }

  const indexCount = uSegments * vSegments * 6;
  const indices =
    vertexCount > 65535 ? new Uint32Array(indexCount) : new Uint16Array(indexCount);
  const stride = uSegments + 1;

  let idxPtr = 0;
  for (let iv = 0; iv < vSegments; iv++) {
    for (let iu = 0; iu < uSegments; iu++) {
      const a = iv * stride + iu;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;

      if (!flipWinding) {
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
  if (options.closedU) {
    smoothClosedUSeamNormals(geometry, uSegments, vSegments);
  }
  return geometry;
}
