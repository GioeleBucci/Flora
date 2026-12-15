import * as THREE from 'three';

export interface StemOptions {
  tubularSegments?: number;
  radialSegments?: number;
  /** Radius at normalized parameter t in [0, 1] */
  radiusAt: (t: number) => number;
  /** Optional subtle longitudinal botanical ribbing */
  fluteAmplitude?: number;
  fluteCount?: number;
  /** Optional per-vertex color writer along t in [0, 1] */
  colorAt?: (t: number, angle: number, target: THREE.Color) => void;
  /** Reuse an existing BufferGeometry in-place (zero allocation / zero VBO churn) */
  targetGeometry?: THREE.BufferGeometry;
  /** Set false to skip recomputing positions & normals (e.g. palette-only updates) */
  updatePositions?: boolean;
  /** Set false to skip rewriting vertex colors */
  updateColors?: boolean;
}

const _color = new THREE.Color();

/**
 * Extrudes (or updates in-place) a twist-free botanical stem/pedicel along a 3D curve
 * using parallel-transport (Bishop) frames to avoid Frenet flip artifacts.
 */
export function buildTaperedStemGeometry(
  curve: THREE.Curve<THREE.Vector3>,
  options: StemOptions
): THREE.BufferGeometry {
  const tubularSegments = options.tubularSegments ?? 36;
  const radialSegments = options.radialSegments ?? 12;
  const fluteAmp = options.fluteAmplitude ?? 0;
  const fluteCount = options.fluteCount ?? 6;

  const ringCount = tubularSegments + 1;
  const ringVerts = radialSegments + 1;
  const totalVerts = ringCount * ringVerts;

  const targetGeo = options.targetGeometry;
  const canReuse =
    targetGeo !== undefined &&
    targetGeo.getAttribute('position')?.count === totalVerts;

  const updatePositions = canReuse ? (options.updatePositions ?? true) : true;
  const updateColors =
    options.colorAt !== undefined && (canReuse ? (options.updateColors ?? true) : true);

  // Fast path: color-only update skips curve evaluation & frame transport
  if (canReuse && !updatePositions && updateColors && options.colorAt) {
    let colorAttr = targetGeo.getAttribute('color') as THREE.BufferAttribute | undefined;
    if (!colorAttr || colorAttr.count !== totalVerts) {
      colorAttr = new THREE.BufferAttribute(new Float32Array(totalVerts * 3), 3);
      targetGeo.setAttribute('color', colorAttr);
    }
    const colorArr = colorAttr.array as Float32Array;
    let p3 = 0;
    for (let i = 0; i <= tubularSegments; i++) {
      const t = i / tubularSegments;
      for (let j = 0; j <= radialSegments; j++) {
        const theta = (j / radialSegments) * Math.PI * 2;
        options.colorAt(t, theta, _color);
        colorArr[p3] = _color.r;
        colorArr[p3 + 1] = _color.g;
        colorArr[p3 + 2] = _color.b;
        p3 += 3;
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
      if (!existingColor || existingColor.count !== totalVerts) {
        existingColor = new THREE.BufferAttribute(new Float32Array(totalVerts * 3), 3);
        geometry.setAttribute('color', existingColor);
      }
      colorAttr = existingColor;
      colors = existingColor.array as Float32Array;
    }
  } else {
    geometry = new THREE.BufferGeometry();
    positions = new Float32Array(totalVerts * 3);
    posAttr = new THREE.BufferAttribute(positions, 3);
    uvs = new Float32Array(totalVerts * 2);
    if (options.colorAt) {
      colors = new Float32Array(totalVerts * 3);
      colorAttr = new THREE.BufferAttribute(colors, 3);
    }
  }

  // Build twist-free parallel transport frames
  const tangents: THREE.Vector3[] = [];
  const points: THREE.Vector3[] = [];
  for (let i = 0; i <= tubularSegments; i++) {
    const t = i / tubularSegments;
    points.push(curve.getPoint(t));
    tangents.push(curve.getTangent(t).normalize());
  }

  const normals: THREE.Vector3[] = [];
  const binormals: THREE.Vector3[] = [];

  const firstNormal = new THREE.Vector3();
  const refAxis =
    Math.abs(tangents[0].x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
  firstNormal.crossVectors(tangents[0], refAxis).normalize();
  normals.push(firstNormal);
  binormals.push(new THREE.Vector3().crossVectors(tangents[0], firstNormal).normalize());

  const rotAxis = new THREE.Vector3();
  const quat = new THREE.Quaternion();

  for (let i = 1; i <= tubularSegments; i++) {
    const prevT = tangents[i - 1];
    const currT = tangents[i];
    const nextN = normals[i - 1].clone();

    rotAxis.crossVectors(prevT, currT);
    const sinA = rotAxis.length();
    if (sinA > 1e-6) {
      rotAxis.normalize();
      const angle = Math.acos(Math.max(-1, Math.min(1, prevT.dot(currT))));
      quat.setFromAxisAngle(rotAxis, angle);
      nextN.applyQuaternion(quat).normalize();
    }
    normals.push(nextN);
    binormals.push(new THREE.Vector3().crossVectors(currT, nextN).normalize());
  }

  let p3 = 0;
  let p2 = 0;

  for (let i = 0; i <= tubularSegments; i++) {
    const t = i / tubularSegments;
    const center = points[i];
    const N = normals[i];
    const B = binormals[i];
    const baseRadius = options.radiusAt(t);

    for (let j = 0; j <= radialSegments; j++) {
      const u = j / radialSegments;
      const theta = u * Math.PI * 2;
      const flute = fluteAmp > 0 ? 1 + fluteAmp * Math.cos(theta * fluteCount) : 1;
      const r = baseRadius * flute;

      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);

      positions[p3] = center.x + r * (cosT * N.x + sinT * B.x);
      positions[p3 + 1] = center.y + r * (cosT * N.y + sinT * B.y);
      positions[p3 + 2] = center.z + r * (cosT * N.z + sinT * B.z);

      if (uvs) {
        uvs[p2] = u;
        uvs[p2 + 1] = t;
      }

      if (colors && options.colorAt) {
        options.colorAt(t, theta, _color);
        colors[p3] = _color.r;
        colors[p3 + 1] = _color.g;
        colors[p3 + 2] = _color.b;
      }

      p3 += 3;
      p2 += 2;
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

  const indexCount = tubularSegments * radialSegments * 6;
  const indices =
    totalVerts > 65535 ? new Uint32Array(indexCount) : new Uint16Array(indexCount);
  let idxPtr = 0;
  for (let i = 0; i < tubularSegments; i++) {
    for (let j = 0; j < radialSegments; j++) {
      const a = i * ringVerts + j;
      const b = a + 1;
      const c = a + ringVerts;
      const d = c + 1;
      indices[idxPtr++] = a;
      indices[idxPtr++] = c;
      indices[idxPtr++] = b;
      indices[idxPtr++] = b;
      indices[idxPtr++] = c;
      indices[idxPtr++] = d;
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
