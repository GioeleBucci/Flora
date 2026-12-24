import * as THREE from 'three';
import type { BouquetAssembly } from '../engine/bouquet/BouquetAssembly';
import { computeAccurateWorldBox } from '../engine/bouquet/bounds';
import { clamp, lerp, smoothstep } from '../engine/geometry/color';
import { disposeObject3D } from '../engine/geometry/dispose';
import { SeededRNG } from '../engine/prng';
import type { FilterId } from './filters';

export type LetterPhase =
  | 'sealed'
  | 'opening'
  | 'typing'
  | 'reading'
  | 'dissolving'
  | 'complete';

export interface BouquetLetterOptions {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  overlayHost: HTMLElement;
  bouquet: BouquetAssembly;
  letterText: string;
  filterId: FilterId;
  /** Runs one render pass through the active post-process filter to prewarm GPU PSOs & VBOs */
  prewarmRender?: () => void;
  onComplete: () => void;
}

interface EnvelopeDissolveUniforms {
  uDissolve: { value: number };
}

interface SampledSurfacePoint {
  x: number;
  y: number;
  z: number;
  r: number;
  g: number;
  b: number;
}

// Classic refined stationery envelope dimensions in local units (1.44 : 1 aspect)
const ENV_W = 1.44;
const ENV_H = 1.0;
const CARD_WIDTH_RATIO = 0.87;
const CARD_HEIGHT_RATIO = 0.82;
const OPEN_SHIFT_Y = -0.32;

const OPENING_DURATION = 1.62;
const DISSOLVE_DURATION = 2.45;
const PARTICLE_COUNT = 5200;
const AMBIENT_MOTE_COUNT = 54;

function easeOutCubic(t: number): number {
  const u = 1 - clamp(t, 0, 1);
  return 1 - u * u * u;
}

function easeInOutCubic(t: number): number {
  const x = clamp(t, 0, 1);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

/**
 * Generates a lightweight procedural linen/cotton paper texture on an offscreen
 * 2D canvas (zero external assets). The woven micro-contrast gives tactile paper
 * depth in Normal/Film and rich tonal character gradation in ASCII/Etch filters.
 */
function createPaperLinenTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const img = ctx.createImageData(size, size);
  const data = img.data;
  const rng = new SeededRNG(918273);

  for (let y = 0; y < size; y++) {
    const weft = Math.sin(y * 1.55) * 7;
    for (let x = 0; x < size; x++) {
      const warp = Math.sin(x * 1.55 + (y & 1) * 1.4) * 7;
      const grain = (rng.next() - 0.5) * 20;
      const fiber = Math.sin((x * 0.21 + y * 0.08) * 1.7) * 4;
      const v = clamp(Math.round(236 + weft + warp + grain + fiber), 202, 255);
      const idx = (y * size + x) * 4;
      data[idx] = v;
      data[idx + 1] = clamp(v - 2, 198, 254);
      data[idx + 2] = clamp(v - 5, 194, 251);
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2.2, 1.6);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Attaches an organic paper-grain erosion dissolve hook to an envelope material
 * so clicking the open letter crumbles the 3D envelope seamlessly into sparks.
 */
function applyEnvelopeDissolveHook(
  mat: THREE.Material,
  cacheKey: string,
  sharedUniforms: EnvelopeDissolveUniforms
): void {
  mat.customProgramCacheKey = () => cacheKey;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, sharedUniforms);

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vEnvLocalPos;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vEnvLocalPos = position;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vEnvLocalPos;
        uniform float uDissolve;

        float envHash(vec2 p) {
          vec3 p3 = fract(vec3(p.xyx) * 0.1031);
          p3 += dot(p3, p3.yzx + 33.33);
          return fract((p3.x + p3.y) * p3.z);
        }

        float envNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(envHash(i), envHash(i + vec2(1.0, 0.0)), u.x),
            mix(envHash(i + vec2(0.0, 1.0)), envHash(i + vec2(1.0, 1.0)), u.x),
            u.y
          );
        }`
      )
      .replace(
        '#include <dithering_fragment>',
        `#include <dithering_fragment>
        if (uDissolve > 0.001) {
          vec2 p = vEnvLocalPos.xy * 11.5;
          float n = envNoise(p) * 0.55 + envNoise(p * 2.7 + 13.4) * 0.30 + envHash(floor(p * 4.5)) * 0.15;
          // Sweep erosion upward and outward from the center seam
          float heightNorm = clamp((vEnvLocalPos.y + 0.56) / 1.15, 0.0, 1.0);
          float centerBias = clamp(length(vEnvLocalPos.xy * vec2(0.75, 1.0)), 0.0, 1.0) * 0.24;
          float thresholdField = n * 0.56 + (1.0 - heightNorm) * 0.24 + centerBias;
          float cutoff = uDissolve * 1.16;
          if (thresholdField < cutoff) {
            discard;
          }
          float ember = 1.0 - smoothstep(0.0, 0.11, thresholdField - cutoff);
          gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(1.0, 0.88, 0.90), ember * 0.82);
        }`
      );
  };
}

function createDissolvablePaperMaterial(
  options: {
    map: THREE.Texture | null;
    roughness?: number;
    doubleSide?: boolean;
    emissive?: string;
    emissiveIntensity?: number;
  },
  sharedUniforms: EnvelopeDissolveUniforms
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#ffffff'),
    vertexColors: true,
    map: options.map,
    emissive: new THREE.Color(options.emissive ?? '#262320'),
    emissiveIntensity: options.emissiveIntensity ?? 0.24,
    roughness: options.roughness ?? 0.78,
    metalness: 0.01,
    envMapIntensity: 0.36,
    side: options.doubleSide ? THREE.DoubleSide : THREE.FrontSide,
  });

  applyEnvelopeDissolveHook(mat, 'flora-envelope-dissolve-v1', sharedUniforms);
  return mat;
}

/**
 * Builds a subdivided quad or triangle panel with smooth vertex-color shading
 * so diagonal envelope folds and seams read cleanly across all 4 studio filters.
 */
function buildSubdividedEnvelopePatch(
  uSegs: number,
  vSegs: number,
  evalPos: (u: number, v: number, target: THREE.Vector3) => void,
  evalColor: (u: number, v: number, target: THREE.Color) => void
): THREE.BufferGeometry {
  const cols = uSegs + 1;
  const rows = vSegs + 1;
  const count = cols * rows;
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const uvs = new Float32Array(count * 2);
  const indices: number[] = [];

  const tmpPos = new THREE.Vector3();
  const tmpCol = new THREE.Color();

  for (let iv = 0; iv <= vSegs; iv++) {
    const v = iv / vSegs;
    for (let iu = 0; iu <= uSegs; iu++) {
      const u = iu / uSegs;
      const idx = iv * cols + iu;
      evalPos(u, v, tmpPos);
      evalColor(u, v, tmpCol);

      positions[idx * 3] = tmpPos.x;
      positions[idx * 3 + 1] = tmpPos.y;
      positions[idx * 3 + 2] = tmpPos.z;

      colors[idx * 3] = tmpCol.r;
      colors[idx * 3 + 1] = tmpCol.g;
      colors[idx * 3 + 2] = tmpCol.b;

      uvs[idx * 2] = (tmpPos.x / ENV_W) + 0.5;
      uvs[idx * 2 + 1] = (tmpPos.y / ENV_H) + 0.5;
    }
  }

  for (let iv = 0; iv < vSegs; iv++) {
    for (let iu = 0; iu < uSegs; iu++) {
      const a = iv * cols + iu;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      indices.push(a, b, d, a, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Procedurally constructs either the left (`side = -1`) or right (`side = 1`)
 * sculpted 3D crimson wax half-heart mesh. When both halves sit at x = 0 they
 * form one seamless, plump glossy crimson wax seal; on Click 1 they fracture
 * cleanly along the central seam and drop away.
 */
function buildHeartHalfGeometry(side: -1 | 1): THREE.BufferGeometry {
  const radialSegs = 12;
  const arcSegs = 28;
  const scale = 0.0094;
  const domeHeight = 0.044;

  const cols = radialSegs + 1;
  const rows = arcSegs + 1;
  const count = cols * rows;
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const indices: number[] = [];

  const cCore = new THREE.Color('#e23244');
  const cMid = new THREE.Color('#b0192b');
  const cEdge = new THREE.Color('#5a0b15');
  const tmpCol = new THREE.Color();

  // Classic heart curve t in [0, PI] gives right half (x >= 0); mirror x for left half
  for (let ia = 0; ia <= arcSegs; ia++) {
    const aFrac = ia / arcSegs;
    const t = aFrac * Math.PI;
    const sinT = Math.sin(t);
    const edgeX = side * 16 * sinT * sinT * sinT * scale;
    const edgeY =
      (13 * Math.cos(t) -
        5 * Math.cos(2 * t) -
        2 * Math.cos(3 * t) -
        Math.cos(4 * t)) *
        scale +
      0.015;

    for (let ir = 0; ir <= radialSegs; ir++) {
      const r = ir / radialSegs;
      const idx = ia * cols + ir;

      // Center anchor sits right on x = 0 so left and right halves meet seamlessly when sealed
      const centerX = 0;
      const centerY = 0.018;

      const x = lerp(centerX, edgeX, r);
      const y = lerp(centerY, edgeY, r);

      // Plump domed wax surface with a soft rolled edge bevel
      const dome = Math.pow(Math.max(0, 1 - r * r), 0.52);
      const lip = Math.sin(r * Math.PI) * 0.005;
      const z = dome * domeHeight + lip;

      positions[idx * 3] = x;
      positions[idx * 3 + 1] = y;
      positions[idx * 3 + 2] = z;

      // Rich ruby-to-deep-garnet shading across the curved wax profile
      if (r < 0.62) {
        tmpCol.copy(cCore).lerp(cMid, r / 0.62);
      } else {
        tmpCol.copy(cMid).lerp(cEdge, (r - 0.62) / 0.38);
      }
      // Subtle specular warmth on upper lobes so heart pops crisply in ASCII & Normal
      const highlight = clamp((y + 0.14) * 1.45, 0, 1) * (1 - r * 0.55);
      tmpCol.offsetHSL(0, 0.02, highlight * 0.085);

      colors[idx * 3] = tmpCol.r;
      colors[idx * 3 + 1] = tmpCol.g;
      colors[idx * 3 + 2] = tmpCol.b;
    }
  }

  for (let ia = 0; ia < arcSegs; ia++) {
    for (let ir = 0; ir < radialSegs; ir++) {
      const a = ia * cols + ir;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      if (side === 1) {
        indices.push(a, c, d, a, d, b);
      } else {
        indices.push(a, d, c, a, b, d);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  // Mirror-weld seam normals (ir === 0 and arc endpoints ia === 0 / arcSegs) so the intact
  // two-half heart shades as one seamless sculpted wax dome with zero visible center crease.
  const normAttr = geo.getAttribute('normal') as THREE.BufferAttribute;
  for (let ia = 0; ia <= arcSegs; ia++) {
    const seamIdx = ia * cols;
    const ny = normAttr.getY(seamIdx);
    const nz = Math.max(0.25, normAttr.getZ(seamIdx));
    const len = Math.hypot(ny, nz) || 1;
    normAttr.setXYZ(seamIdx, 0, ny / len, nz / len);

    if (ia === 0 || ia === arcSegs) {
      for (let ir = 1; ir <= radialSegs; ir++) {
        const idx = ia * cols + ir;
        const nny = normAttr.getY(idx);
        const nnz = Math.max(0.2, normAttr.getZ(idx));
        const nlen = Math.hypot(nny, nnz) || 1;
        normAttr.setXYZ(idx, 0, nny / nlen, nnz / nlen);
      }
    }
  }
  normAttr.needsUpdate = true;
  return geo;
}

/**
 * Samples world-space positions and exact petal/stem colors uniformly across
 * all visible Mesh and InstancedMesh surfaces of a mounted BouquetAssembly.
 */
function sampleBouquetSurfacePoints(
  bouquetRoot: THREE.Object3D,
  sampleCount: number,
  seed: number
): SampledSurfacePoint[] {
  bouquetRoot.updateMatrixWorld(true);

  interface SourceMesh {
    mesh: THREE.Mesh;
    isInstanced: boolean;
    instanceCount: number;
    vertexCount: number;
    weight: number;
    isBloom: boolean;
  }

  const sources: SourceMesh[] = [];
  let totalWeight = 0;

  const walk = (node: THREE.Object3D, isRoot: boolean, insideStems: boolean): void => {
    if (!isRoot && !node.visible) return;
    const nextInsideStems = insideStems || node.name === 'bouquet-stems';

    if ((node as THREE.Mesh).isMesh) {
      const mesh = node as THREE.Mesh;
      const posAttr = mesh.geometry.getAttribute('position');
      if (posAttr && posAttr.count > 0) {
        const isInstanced = (mesh as THREE.InstancedMesh).isInstancedMesh === true;
        const instCount = isInstanced ? (mesh as THREE.InstancedMesh).count : 1;
        if (instCount > 0) {
          // Give blooms generous sparkle weight while keeping stems crisp & recognizable
          const isBloom = !nextInsideStems && node.name !== 'bouquet-ribbon-wrap';
          const effectiveCount = Math.min(posAttr.count * instCount, isBloom ? 14000 : 3200);
          const weight = Math.max(120, effectiveCount * (isBloom ? 1.5 : 0.72));
          sources.push({
            mesh,
            isInstanced,
            instanceCount: instCount,
            vertexCount: posAttr.count,
            weight,
            isBloom,
          });
          totalWeight += weight;
        }
      }
    }

    for (const child of node.children) {
      walk(child, false, nextInsideStems);
    }
  };

  walk(bouquetRoot, true, false);

  const rng = new SeededRNG(seed);
  const out: SampledSurfacePoint[] = [];

  if (sources.length === 0 || totalWeight <= 0) {
    for (let i = 0; i < sampleCount; i++) {
      out.push({ x: 0, y: 0, z: 0, r: 0.9, g: 0.55, b: 0.65 });
    }
    return out;
  }

  // Precompute cumulative weights for O(log N) weighted mesh selection
  const cdf = new Float64Array(sources.length);
  let acc = 0;
  for (let i = 0; i < sources.length; i++) {
    acc += sources[i].weight / totalWeight;
    cdf[i] = acc;
  }
  cdf[sources.length - 1] = 1.0;

  const pos = new THREE.Vector3();
  const instMat = new THREE.Matrix4();
  const col = new THREE.Color();
  const instCol = new THREE.Color();
  const matCol = new THREE.Color();

  for (let i = 0; i < sampleCount; i++) {
    const rPick = rng.next();
    let lo = 0;
    let hi = sources.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cdf[mid] < rPick) lo = mid + 1;
      else hi = mid;
    }

    const src = sources[lo];
    const geo = src.mesh.geometry;
    const posAttr = geo.getAttribute('position');
    const colAttr = geo.getAttribute('color');
    const vIdx = Math.floor(rng.next() * src.vertexCount);

    pos.fromBufferAttribute(posAttr, vIdx);

    const material = Array.isArray(src.mesh.material)
      ? src.mesh.material[0]
      : src.mesh.material;
    if (material && 'color' in material && (material as THREE.MeshStandardMaterial).color) {
      matCol.copy((material as THREE.MeshStandardMaterial).color);
    } else {
      matCol.set('#e8a0b0');
    }

    if (colAttr) {
      col.fromBufferAttribute(colAttr, vIdx);
      col.multiply(matCol);
    } else {
      col.copy(matCol);
    }

    if (src.isInstanced) {
      const im = src.mesh as THREE.InstancedMesh;
      const instIdx = Math.floor(rng.next() * src.instanceCount);
      im.getMatrixAt(instIdx, instMat);
      pos.applyMatrix4(instMat);
      if (im.instanceColor) {
        im.getColorAt(instIdx, instCol);
        col.multiply(instCol);
      }
    }

    pos.applyMatrix4(src.mesh.matrixWorld);

    // Subtle organic jitter so flat triangles dissolve into plush sparkle dust
    const jitter = src.isBloom ? 0.045 : 0.025;
    out.push({
      x: pos.x + (rng.next() - 0.5) * jitter,
      y: pos.y + (rng.next() - 0.5) * jitter,
      z: pos.z + (rng.next() - 0.5) * jitter,
      r: clamp(col.r, 0.08, 1.0),
      g: clamp(col.g, 0.08, 1.0),
      b: clamp(col.b, 0.08, 1.0),
    });
  }

  return out;
}

const DISSOLVE_POINTS_VERTEX_SHADER = /* glsl */ `
  attribute vec3 aTargetPos;
  attribute vec3 aStartColor;
  attribute vec3 aTargetColor;
  attribute vec4 aParams; // x: delay, y: swirlDir, z: liftScale, w: pointSize

  uniform mat4 uEnvelopeMatrix;
  uniform float uProgress;
  uniform float uPixelRatio;
  uniform float uPointScale;
  uniform vec3 uCamRight;
  uniform vec3 uCamUp;
  uniform vec3 uCamForward;

  varying vec3 vColor;
  varying float vAlpha;

  float easeInOut(float t) {
    return t * t * (3.0 - 2.0 * t);
  }

  void main() {
    float delay = aParams.x;
    float swirlSign = aParams.y;
    float liftScale = aParams.z;
    float baseSize = aParams.w;

    // Transform pre-built envelope-local start position cleanly into live world space (0 CPU rebuild!)
    vec3 startWorld = (uEnvelopeMatrix * vec4(position, 1.0)).xyz;

    // Each particle wakes cleanly along the upward/outward erosion wave
    float localT = clamp((uProgress - delay) / max(0.28, 0.80 - delay * 0.45), 0.0, 1.0);
    float moveT = easeInOut(localT);

    // Smooth path from envelope/card -> swirling luminous ribbon -> exact 3D bouquet surface
    vec3 p = mix(startWorld, aTargetPos, moveT);

    // Mid-flight organic vortex & upward plume matching the reference dissolve curtains
    float arc = sin(localT * 3.14159265);
    float swirlAngle = swirlSign * localT * 2.15;
    vec3 delta = aTargetPos - startWorld;
    float radialSpread = (0.28 + 0.55 * liftScale) * arc;
    vec3 swirlOffset =
      uCamRight * (cos(swirlAngle) * radialSpread * 0.55) +
      uCamUp * (sin(localT * 3.14159265) * 0.34 * liftScale - 0.08 * arc) +
      uCamForward * (sin(swirlAngle) * radialSpread * 0.65);

    // Slight gentle horizontal pinch halfway through so particles converge into vertical curtains
    float curtainPinch = sin(localT * 3.14159265) * 0.16;
    p += swirlOffset - uCamRight * (delta.x * curtainPinch * 0.15);

    // Color transitions from cream/linen stationery -> warm luminous blossom glow -> true petal/stem hue
    vec3 midGlow = mix(aTargetColor, vec3(1.0, 0.86, 0.90), 0.36);
    vec3 col = mix(aStartColor, midGlow, smoothstep(0.05, 0.42, localT));
    col = mix(col, aTargetColor * 1.18 + vec3(0.04), smoothstep(0.45, 0.92, localT));

    // Subtle sparkle brightness lift during peak dispersion
    float sparkle = 1.0 + arc * (0.45 + 0.35 * sin(uProgress * 19.0 + delay * 47.0));
    vColor = col * sparkle;

    // Fade in right as the erosion wave hits this particle; fade out cleanly as bouquet solidifies
    float fadeIn = smoothstep(0.0, 0.08, localT);
    float fadeOut = 1.0 - smoothstep(0.76, 1.0, uProgress);
    float settleFade = 1.0 - smoothstep(0.88, 1.0, localT) * 0.45;
    vAlpha = fadeIn * fadeOut * settleFade;

    vec4 mvPos = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mvPos;

    float depthScale = 12.0 / max(1.5, -mvPos.z);
    float sizePulse = mix(0.85, 1.35, arc);
    gl_PointSize = clamp(baseSize * uPointScale * uPixelRatio * depthScale * sizePulse, 2.0, 17.0);
  }
`;

const DISSOLVE_POINTS_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    if (vAlpha <= 0.005) discard;
    vec2 c = gl_PointCoord - vec2(0.5);
    float r2 = dot(c, c);
    if (r2 > 0.25) discard;

    // Soft glowing dust core with luminous halo
    float core = exp(-r2 * 14.0);
    float edge = smoothstep(0.25, 0.05, r2);
    float alpha = vAlpha * mix(edge * 0.72, 1.0, core);
    vec3 rgb = vColor + vec3(0.22) * core;
    gl_FragColor = vec4(rgb, alpha);
  }
`;

const AMBIENT_MOTES_VERTEX_SHADER = /* glsl */ `
  attribute vec3 aPhase; // x: speed, y: offset, z: size
  attribute vec3 aColor;

  uniform float uTime;
  uniform float uFade;
  uniform float uPixelRatio;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec3 p = position;
    float t = uTime * aPhase.x + aPhase.y;
    p.x += sin(t * 0.7) * 0.22;
    p.y += mod(uTime * 0.14 * aPhase.x + aPhase.y, 4.6) - 2.3;
    p.z += cos(t * 0.55) * 0.16;

    // Gentle fade near top/bottom vertical wrap limits
    float yEnv = 1.0 - smoothstep(1.5, 2.3, abs(p.y));
    vColor = aColor;
    vAlpha = uFade * yEnv * (0.38 + 0.24 * sin(t * 1.4));

    vec4 mvPos = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mvPos;
    gl_PointSize = clamp(aPhase.z * uPixelRatio * (11.0 / max(2.0, -mvPos.z)), 2.0, 9.5);
  }
`;

const AMBIENT_MOTES_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    if (vAlpha <= 0.004) discard;
    vec2 c = gl_PointCoord - vec2(0.5);
    // Slightly elliptical drifting micro-petal silhouette
    vec2 e = vec2(c.x * 1.35, c.y * 0.92);
    float d = dot(e, e);
    if (d > 0.24) discard;
    float a = smoothstep(0.24, 0.03, d) * vAlpha;
    gl_FragColor = vec4(vColor, a);
  }
`;

/**
 * Interactive Viewer Mode Bouquet Letter Experience:
 *
 * 1. Renders a procedural 3D textured linen envelope + glossy 2-half crimson wax
 *    heart seal directly inside the Three.js scene so it naturally adopts the
 *    bouquet's active style (Normal, ASCII, Etch, Film).
 * 2. Click 1: Fractures the heart seal into two tumbling halves, pivots open the
 *    top triangular flap, rises a crisp warm-cream stationery note card aligned
 *    pixel-for-pixel to the envelope slot, and types out the sender's message.
 * 3. Click while typing: immediately reveals the full message.
 * 4. Click 2: Erodes the envelope & note card into ~8,200 luminous 3D particles
 *    that swirl inward and coalesce directly onto the live 3D bouquet while the
 *    bouquet materializes bottom-to-top inside the particle cloud.
 * 5. On completion, explicitly disposes all GPU & DOM resources and hands control
 *    cleanly over to Viewer Mode OrbitControls.
 */
export class BouquetLetterExperience {
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly bouquet: BouquetAssembly;
  private readonly letterChars: string[];
  private readonly filterId: FilterId;
  private readonly onComplete: () => void;

  private readonly rootGroup: THREE.Group;
  private readonly envelopeGroup: THREE.Group;
  private readonly topFlapPivot: THREE.Group;
  private readonly heartLeft: THREE.Mesh;
  private readonly heartRight: THREE.Mesh;
  private readonly heartMaterial: THREE.MeshPhysicalMaterial;
  private readonly paperTexture: THREE.CanvasTexture | null;
  private readonly dissolveUniforms: EnvelopeDissolveUniforms = {
    uDissolve: { value: 0 },
  };

  private readonly ambientMotes: THREE.Points;
  private readonly ambientMotesMat: THREE.ShaderMaterial;

  private readonly dissolvePoints: THREE.Points;
  private readonly dissolvePointsMat: THREE.ShaderMaterial;

  // Bouquet materialization clipping plane (pre-attached and pre-compiled at boot for zero stutter)
  private readonly revealClipPlane: THREE.Plane;
  private readonly bouquetMaterials: THREE.Material[] = [];
  private readonly bouquetWorldBox: THREE.Box3;

  // Synced DOM overlay for crisp uniform stationery card + click hit-target
  private readonly overlayRoot: HTMLElement;
  private readonly hitTarget: HTMLButtonElement;
  private readonly cardClip: HTMLElement;
  private readonly cardSurface: HTMLElement;
  private readonly cardInnerEl: HTMLElement;
  private readonly cardTextEl: HTMLElement;
  private readonly cardCursorEl: HTMLElement;

  private phase: LetterPhase = 'sealed';
  private phaseElapsed = 0;
  private totalTime = 0;
  private lastTickSec: number | null = null;
  private typedCount = 0;
  private readonly charIntervalSec: number;
  private baseCenter = new THREE.Vector3();
  private envelopeScale = 1;
  private currentShiftY = 0;
  private disposed = false;

  // Reusable projection scratch vectors (zero per-frame heap allocations)
  private readonly projA = new THREE.Vector3();
  private readonly projB = new THREE.Vector3();
  private readonly projC = new THREE.Vector3();
  private readonly projD = new THREE.Vector3();
  private readonly projE = new THREE.Vector3();
  private readonly projF = new THREE.Vector3();
  private readonly camRight = new THREE.Vector3();
  private readonly camUp = new THREE.Vector3();
  private readonly camForward = new THREE.Vector3();

  constructor(options: BouquetLetterOptions) {
    this.scene = options.scene;
    this.camera = options.camera;
    this.renderer = options.renderer;
    this.bouquet = options.bouquet;
    this.letterChars = Array.from(options.letterText);
    this.filterId = options.filterId;
    this.onComplete = options.onComplete;

    // Adaptive typewriter pacing: poetic for short notes, brisk enough for 160-char notes
    const n = Math.max(1, this.letterChars.length);
    this.charIntervalSec = clamp(2.85 / n, 0.022, 0.048);

    // 1. Sample exact 3D vertices & colors from the mounted bouquet before hiding it
    this.bouquet.group.visible = true;
    this.bouquet.group.updateMatrixWorld(true);
    this.bouquetWorldBox = computeAccurateWorldBox(this.bouquet.group);
    const sampledBouquetPoints = sampleBouquetSurfacePoints(
      this.bouquet.group,
      PARTICLE_COUNT,
      7319 + this.letterChars.length * 131
    );

    // Collect unique bouquet materials and attach horizontal reveal clipping plane
    this.revealClipPlane = new THREE.Plane(
      new THREE.Vector3(0, -1, 0),
      this.bouquetWorldBox.min.y - 0.5
    );
    const seenMats = new Set<THREE.Material>();
    this.bouquet.group.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mat = (obj as THREE.Mesh).material;
        const list = Array.isArray(mat) ? mat : [mat];
        for (const m of list) {
          if (m && !seenMats.has(m)) {
            seenMats.add(m);
            this.bouquetMaterials.push(m);
          }
        }
      }
    });
    for (const mat of this.bouquetMaterials) {
      mat.clippingPlanes = [this.revealClipPlane];
    }
    this.renderer.localClippingEnabled = true;

    // 2. Build 3D procedural envelope + splitting crimson wax heart seal
    this.rootGroup = new THREE.Group();
    this.rootGroup.name = 'bouquet-letter-root';

    this.envelopeGroup = new THREE.Group();
    this.envelopeGroup.name = 'bouquet-letter-envelope';
    this.rootGroup.add(this.envelopeGroup);

    this.paperTexture = createPaperLinenTexture();
    const outerPaperMat = createDissolvablePaperMaterial(
      {
        map: this.paperTexture,
        roughness: 0.76,
        doubleSide: true,
        emissive: '#2e2a26',
        emissiveIntensity: 0.28,
      },
      this.dissolveUniforms
    );
    const innerPaperMat = createDissolvablePaperMaterial(
      {
        map: this.paperTexture,
        roughness: 0.88,
        doubleSide: true,
        emissive: '#181513',
        emissiveIntensity: 0.16,
      },
      this.dissolveUniforms
    );

    // Bright, luminous warm pearl-linen stationery palette so Normal, ASCII, Etch, and Film
    // all pop clearly against the dark studio backdrop with crisp diagonal fold contrast
    const cBackInnerTop = new THREE.Color('#5a534c');
    const cBackInnerBot = new THREE.Color('#3b3632');
    const cFlapLight = new THREE.Color('#ece5da');
    const cFlapMid = new THREE.Color('#d8d0c4');
    const cFlapShadow = new THREE.Color('#b6ada0');
    const cEdgeHighlight = new THREE.Color('#fbf7f1');

    const hw = ENV_W * 0.5;
    const hh = ENV_H * 0.5;

    // Back interior pocket panel
    const backGeo = buildSubdividedEnvelopePatch(
      10,
      8,
      (u, v, out) => {
        out.set(lerp(-hw, hw, u), lerp(-hh, hh, v), -0.015);
      },
      (_u, v, col) => {
        col.copy(cBackInnerBot).lerp(cBackInnerTop, v);
      }
    );
    this.envelopeGroup.add(new THREE.Mesh(backGeo, innerPaperMat));

    // Left triangular side fold
    const leftFlapGeo = buildSubdividedEnvelopePatch(
      10,
      10,
      (u, v, out) => {
        const ySpan = lerp(hh, 0.0, u);
        out.set(lerp(-hw, 0.06, u), lerp(-ySpan, ySpan, v) - 0.02 * u, 0.004 + u * 0.002);
      },
      (u, v, col) => {
        const seam = Math.abs(v - 0.5) * 2;
        col.copy(cFlapMid).lerp(cFlapShadow, u * 0.36).lerp(cEdgeHighlight, Math.pow(seam, 3.2) * 0.32);
      }
    );
    this.envelopeGroup.add(new THREE.Mesh(leftFlapGeo, outerPaperMat));

    // Right triangular side fold
    const rightFlapGeo = buildSubdividedEnvelopePatch(
      10,
      10,
      (u, v, out) => {
        const ySpan = lerp(hh, 0.0, u);
        out.set(lerp(hw, -0.06, u), lerp(-ySpan, ySpan, v) - 0.02 * u, 0.008 + u * 0.002);
      },
      (u, v, col) => {
        const seam = Math.abs(v - 0.5) * 2;
        col.copy(cFlapMid).lerp(cFlapLight, 0.16).lerp(cFlapShadow, u * 0.3).lerp(cEdgeHighlight, Math.pow(seam, 3.2) * 0.28);
      }
    );
    this.envelopeGroup.add(new THREE.Mesh(rightFlapGeo, outerPaperMat));

    const cFlapCreaseDark = new THREE.Color('#746c63');
    // Bottom front fold flap (slightly truncated apex so fold seams meet gracefully)
    const bottomFlapGeo = buildSubdividedEnvelopePatch(
      12,
      10,
      (u, v, out) => {
        const halfWidth = lerp(hw, 0.1, v);
        const y = lerp(-hh, 0.04, v);
        // Subtle gentle bevel along diagonal edges
        const z = 0.015 + (1 - v) * 0.002;
        out.set(lerp(-halfWidth, halfWidth, u), y, z);
      },
      (u, v, col) => {
        const edgeX = Math.abs(u - 0.5) * 2;
        const edgeCoord = Math.max(edgeX, v);
        const seamGroove = smoothstep(0.9, 1.0, edgeCoord);
        const seamRim = smoothstep(0.76, 0.9, edgeCoord) * (1 - seamGroove);
        col
          .copy(cFlapShadow)
          .lerp(cFlapMid, smoothstep(0.0, 0.72, v) * 0.75 + 0.25)
          .lerp(cEdgeHighlight, seamRim * 0.42)
          .lerp(cFlapCreaseDark, seamGroove * 0.55);
      }
    );
    this.envelopeGroup.add(new THREE.Mesh(bottomFlapGeo, outerPaperMat));

    // Top triangular hinged flap (pivots upward around y = +hh)
    this.topFlapPivot = new THREE.Group();
    this.topFlapPivot.position.set(0, hh, 0.021);
    this.envelopeGroup.add(this.topFlapPivot);

    const topFlapGeo = buildSubdividedEnvelopePatch(
      14,
      12,
      (u, v, out) => {
        // v=0 along top hinge, v=1 at rounded triangular point
        const halfWidth = lerp(hw, 0.045, v);
        const y = lerp(0, -ENV_H * 0.565, v);
        const archZ = Math.sin(v * Math.PI) * 0.008;
        out.set(lerp(-halfWidth, halfWidth, u), y, archZ);
      },
      (u, v, col) => {
        const edgeX = Math.abs(u - 0.5) * 2;
        // Keep crease shading along the two diagonal V edges only (not the straight top hinge v = 0)
        const vMask = smoothstep(0.04, 0.16, v);
        const edgeCoord = Math.max(edgeX * vMask, v);
        const seamGroove = smoothstep(0.9, 1.0, edgeCoord);
        const rim = smoothstep(0.76, 0.9, edgeCoord) * (1 - seamGroove);
        col
          .copy(cFlapLight)
          .lerp(cFlapMid, v * 0.42)
          .lerp(cEdgeHighlight, rim * 0.42)
          .lerp(cFlapCreaseDark, seamGroove * 0.62);
      }
    );
    this.topFlapPivot.add(new THREE.Mesh(topFlapGeo, outerPaperMat));

    // Sculpted 3D crimson wax heart seal (left & right matching halves)
    this.heartMaterial = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color('#ffffff'),
      vertexColors: true,
      emissive: new THREE.Color('#3b060d'),
      emissiveIntensity: 0.75,
      roughness: 0.3,
      metalness: 0.04,
      clearcoat: 0.52,
      clearcoatRoughness: 0.24,
      sheen: 0.36,
      sheenColor: new THREE.Color('#ff8a96'),
      envMapIntensity: 0.58,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 1.0,
    });

    this.heartLeft = new THREE.Mesh(buildHeartHalfGeometry(-1), this.heartMaterial);
    this.heartRight = new THREE.Mesh(buildHeartHalfGeometry(1), this.heartMaterial);
    this.heartLeft.position.set(0, -0.05, 0.029);
    this.heartRight.position.set(0, -0.05, 0.029);
    this.envelopeGroup.add(this.heartLeft, this.heartRight);

    // 3. Subtle drifting studio motes / tiny crimson petals in background depth
    const motePos = new Float32Array(AMBIENT_MOTE_COUNT * 3);
    const motePhase = new Float32Array(AMBIENT_MOTE_COUNT * 3);
    const moteColor = new Float32Array(AMBIENT_MOTE_COUNT * 3);
    const moteRng = new SeededRNG(4117);
    const cPetal = new THREE.Color('#9e2538');
    const cSpeck = new THREE.Color('#c8bec4');

    for (let i = 0; i < AMBIENT_MOTE_COUNT; i++) {
      motePos[i * 3] = (moteRng.next() - 0.5) * 4.4;
      motePos[i * 3 + 1] = (moteRng.next() - 0.5) * 4.2;
      motePos[i * 3 + 2] = -0.35 - moteRng.next() * 1.4;

      motePhase[i * 3] = 0.55 + moteRng.next() * 0.9;
      motePhase[i * 3 + 1] = moteRng.next() * 20.0;
      motePhase[i * 3 + 2] =
        moteRng.next() < 0.42 ? 4.8 + moteRng.next() * 3.4 : 2.1 + moteRng.next() * 1.8;

      const c = moteRng.next() < 0.48 ? cPetal : cSpeck;
      moteColor[i * 3] = c.r;
      moteColor[i * 3 + 1] = c.g;
      moteColor[i * 3 + 2] = c.b;
    }

    const moteGeo = new THREE.BufferGeometry();
    moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3));
    moteGeo.setAttribute('aPhase', new THREE.BufferAttribute(motePhase, 3));
    moteGeo.setAttribute('aColor', new THREE.BufferAttribute(moteColor, 3));

    this.ambientMotesMat = new THREE.ShaderMaterial({
      vertexShader: AMBIENT_MOTES_VERTEX_SHADER,
      fragmentShader: AMBIENT_MOTES_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uFade: { value: 1 },
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
      },
    });
    this.ambientMotes = new THREE.Points(moteGeo, this.ambientMotesMat);
    this.rootGroup.add(this.ambientMotes);

    this.scene.add(this.rootGroup);

    // 4. Pre-build the dissolve particle cloud ONCE at startup (envelope-local start
    //    positions transformed via uEnvelopeMatrix) and pre-compile all WebGL shaders
    //    now so Click 2 and the bouquet materialization run with zero frame stutter.
    const builtDissolve = this.buildDissolveParticles(sampledBouquetPoints);
    this.dissolvePoints = builtDissolve.points;
    this.dissolvePointsMat = builtDissolve.material;
    this.scene.add(this.dissolvePoints);

    // 5. Crisp DOM Stationery Card + Hit Area overlay (stays sharp across all 4 filters)
    this.overlayRoot = document.createElement('div');
    this.overlayRoot.className = `letter-viewer-overlay is-filter-${this.filterId}`;

    this.cardClip = document.createElement('div');
    this.cardClip.className = 'letter-card-clip';

    this.cardSurface = document.createElement('div');
    this.cardSurface.className = 'letter-note-card';
    // Choose a comfortable font size tier based on note length so mobile never clips or scrolls
    if (this.letterChars.length > 115) {
      this.cardSurface.classList.add('is-long-note');
    } else if (this.letterChars.length > 65) {
      this.cardSurface.classList.add('is-medium-note');
    }

    const cardInner = document.createElement('div');
    cardInner.className = 'letter-note-inner';
    this.cardInnerEl = cardInner;

    const cardBody = document.createElement('p');
    cardBody.className = 'letter-note-body';

    this.cardTextEl = document.createElement('span');
    this.cardTextEl.className = 'letter-note-text';

    this.cardCursorEl = document.createElement('span');
    this.cardCursorEl.className = 'letter-note-cursor';
    this.cardCursorEl.setAttribute('aria-hidden', 'true');

    cardBody.append(this.cardTextEl, this.cardCursorEl);
    cardInner.appendChild(cardBody);
    this.cardSurface.appendChild(cardInner);
    this.cardClip.appendChild(this.cardSurface);

    this.hitTarget = document.createElement('button');
    this.hitTarget.type = 'button';
    this.hitTarget.className = 'letter-hit-target';
    this.hitTarget.setAttribute('aria-label', 'Open letter');
    this.hitTarget.addEventListener('click', this.handleLetterClick);

    this.overlayRoot.append(this.cardClip, this.hitTarget);
    options.overlayHost.appendChild(this.overlayRoot);

    const initW = Math.max(1, options.overlayHost.clientWidth || window.innerWidth || 1);
    const initH = Math.max(1, options.overlayHost.clientHeight || window.innerHeight || 1);
    this.alignToCamera(initW, initH);
    this.syncDomProjection(initW, initH);

    // Execute one real invisible GPU prewarm draw through the active post-process filter!
    // Unlike renderer.compile() alone, this compiles every RenderTarget shader variant
    // (ASCII/Etch/Film offscreen target + clipping plane) AND uploads all bouquet VBOs,
    // IBOs, instanced matrices, particle VBOs, and driver PSOs upfront so the dissolve
    // transition runs with zero mid-animation stutter spike.
    this.rootGroup.updateMatrixWorld(true);
    this.dissolvePointsMat.uniforms.uEnvelopeMatrix.value.copy(
      this.envelopeGroup.matrixWorld
    );
    this.revealClipPlane.constant = this.bouquetWorldBox.min.y - 20.0;
    this.bouquet.group.visible = true;
    this.dissolvePointsMat.uniforms.uProgress.value = -1.0;
    this.dissolvePoints.visible = true;
    if (options.prewarmRender) {
      options.prewarmRender();
    } else if (typeof this.renderer.compile === 'function') {
      this.renderer.compile(this.scene, this.camera);
    }
    this.bouquet.group.visible = false;
    this.dissolvePoints.visible = false;
    this.dissolvePointsMat.uniforms.uProgress.value = 0.0;
    this.revealClipPlane.constant = this.bouquetWorldBox.min.y - 0.5;
  }

  getPhase(): LetterPhase {
    return this.phase;
  }

  private readonly handleLetterClick = (): void => {
    if (this.disposed) return;

    if (this.phase === 'sealed') {
      this.phase = 'opening';
      this.phaseElapsed = 0;
      this.hitTarget.setAttribute('aria-label', 'Reveal bouquet');
      return;
    }

    if (this.phase === 'typing') {
      // Finish typing immediately so a second click cleanly dissolves into the bouquet
      this.typedCount = this.letterChars.length;
      this.cardTextEl.textContent = this.letterChars.join('');
      this.phase = 'reading';
      this.phaseElapsed = 0;
      this.cardCursorEl.classList.add('is-idle');
      return;
    }

    if (this.phase === 'reading') {
      this.startDissolve();
    }
  };

  /**
   * Aligns the 3D envelope assembly dead-center on the camera's optical axis so it
   * stays symmetrically centered horizontally & vertically on narrow mobile phones
   * and desktop monitors regardless of asymmetric bouquet bounding boxes.
   */
  private alignToCamera(viewportWidth: number, viewportHeight: number): void {
    this.camera.updateMatrixWorld();

    const boxCenter = this.bouquetWorldBox.getCenter(this.baseCenter);
    const dist = Math.max(2.0, this.camera.position.distanceTo(boxCenter));
    const vFovRad = THREE.MathUtils.degToRad(this.camera.fov);
    const visH = 2 * dist * Math.tan(vFovRad * 0.5);
    const aspect = viewportWidth / Math.max(1, viewportHeight);
    const visW = visH * aspect;

    // Fit generously on portrait phones (~72% width, symmetric 14% margins) and poised on desktop
    const maxW = aspect < 0.85 ? visW * 0.72 : Math.min(visW * 0.36, visH * 0.52);
    const maxH = visH * 0.34;
    this.envelopeScale = Math.min(maxW / ENV_W, maxH / ENV_H);

    this.camForward.set(0, 0, -1).applyQuaternion(this.camera.quaternion);
    this.rootGroup.position
      .copy(this.camera.position)
      .addScaledVector(this.camForward, dist);
    this.rootGroup.quaternion.copy(this.camera.quaternion);
    this.rootGroup.scale.setScalar(this.envelopeScale);
  }

  /**
   * Projects the live 3D envelope V-pocket bounds to exact CSS viewport pixels so
   * the single uniform DOM stationery sheet rises cleanly out of the V-pocket with
   * zero filter effects applied to its lower half in Normal, ASCII, Etch, or Film.
   */
  private syncDomProjection(viewportWidth: number, viewportHeight: number): void {
    this.rootGroup.updateMatrixWorld(true);

    const hw = ENV_W * 0.5;
    const hh = ENV_H * 0.5;
    const cardHw = hw * CARD_WIDTH_RATIO;
    const cardTopY = hh + ENV_H * CARD_HEIGHT_RATIO;
    // Exact Y where left/right diagonal flap top edge meets x = ±cardHw
    const sideMeetY = 0.437;
    // Exact Y of bottom front flap flat top rim (x in [-0.030, +0.030])
    const bottomLipY = 0.04;

    this.projA.set(-hw, hh, 0.02);
    this.projB.set(hw, hh, 0.02);
    this.projC.set(0, -hh, 0.02);
    this.projD.set(-cardHw, cardTopY, 0.015);
    this.projE.set(-cardHw, sideMeetY, 0.008);
    this.projF.set(0, bottomLipY, 0.015);

    this.envelopeGroup.localToWorld(this.projA);
    this.envelopeGroup.localToWorld(this.projB);
    this.envelopeGroup.localToWorld(this.projC);
    this.envelopeGroup.localToWorld(this.projD);
    this.envelopeGroup.localToWorld(this.projE);
    this.envelopeGroup.localToWorld(this.projF);

    this.projA.project(this.camera);
    this.projB.project(this.camera);
    this.projC.project(this.camera);
    this.projD.project(this.camera);
    this.projE.project(this.camera);
    this.projF.project(this.camera);

    const envLeftPx = (this.projA.x * 0.5 + 0.5) * viewportWidth;
    const envRightPx = (this.projB.x * 0.5 + 0.5) * viewportWidth;
    const envTopPx = (-this.projA.y * 0.5 + 0.5) * viewportHeight;
    const envBottomPx = (-this.projC.y * 0.5 + 0.5) * viewportHeight;

    const cardTopPx = (-this.projD.y * 0.5 + 0.5) * viewportHeight;
    const sideMeetPx = (-this.projE.y * 0.5 + 0.5) * viewportHeight;
    const lipBottomPx = (-this.projF.y * 0.5 + 0.5) * viewportHeight;

    const envPxW = Math.max(120, Math.abs(envRightPx - envLeftPx));
    const centerPxX = (envLeftPx + envRightPx) * 0.5;

    const cardPxW = envPxW * CARD_WIDTH_RATIO;
    const clipHeightPx = Math.max(60, lipBottomPx - cardTopPx);
    const pocketDepthPx = Math.max(0, lipBottomPx - envTopPx);

    // Exact V-pocket polygon: card edges descend straight to the side flaps, then taper
    // down along the diagonal front pocket edges to the flat center lip at 100% height.
    const sidePct = clamp(((sideMeetPx - cardTopPx) / clipHeightPx) * 100, 10, 98);
    const clipPoly = `polygon(0% 0%, 100% 0%, 100% ${sidePct.toFixed(2)}%, 52.4% 100%, 47.6% 100%, 0% ${sidePct.toFixed(2)}%)`;

    this.cardClip.style.width = `${cardPxW.toFixed(1)}px`;
    this.cardClip.style.height = `${clipHeightPx.toFixed(1)}px`;
    this.cardClip.style.left = `${(centerPxX - cardPxW * 0.5).toFixed(1)}px`;
    this.cardClip.style.top = `${cardTopPx.toFixed(1)}px`;
    this.cardClip.style.clipPath = clipPoly;

    this.cardSurface.style.height = `${clipHeightPx.toFixed(1)}px`;
    this.cardInnerEl.style.height = '100%';
    this.cardInnerEl.style.paddingBottom = `${(pocketDepthPx + 10).toFixed(1)}px`;

    // Interactive click target covers the entire envelope (plus risen note card when open)
    const isCardVisible =
      this.phase === 'opening' || this.phase === 'typing' || this.phase === 'reading';
    const hitTop = isCardVisible ? cardTopPx - 8 : envTopPx - 12;
    const hitBottom = envBottomPx + 12;
    const hitW = envPxW + 24;

    this.hitTarget.style.left = `${(centerPxX - hitW * 0.5).toFixed(1)}px`;
    this.hitTarget.style.top = `${hitTop.toFixed(1)}px`;
    this.hitTarget.style.width = `${hitW.toFixed(1)}px`;
    this.hitTarget.style.height = `${Math.max(80, hitBottom - hitTop).toFixed(1)}px`;
  }

  /**
   * Pre-builds the GPU particle dissolve system once at construction time so
   * clicking to dissolve has zero buffer allocations, zero sorting, and zero
   * WebGL shader compilation hitch.
   */
  private buildDissolveParticles(
    sampledBouquetPoints: readonly SampledSurfacePoint[]
  ): { points: THREE.Points; material: THREE.ShaderMaterial } {
    const positions = new Float32Array(PARTICLE_COUNT * 3);
    const targetPositions = new Float32Array(PARTICLE_COUNT * 3);
    const startColors = new Float32Array(PARTICLE_COUNT * 3);
    const targetColors = new Float32Array(PARTICLE_COUNT * 3);
    const params = new Float32Array(PARTICLE_COUNT * 4);

    const rng = new SeededRNG(55219);
    const hw = ENV_W * 0.5;
    const hh = ENV_H * 0.5;
    const cardHw = hw * CARD_WIDTH_RATIO;
    const cardH = ENV_H * CARD_HEIGHT_RATIO;

    const cPaperCream = new THREE.Color('#f5eee0');
    const cInkCharcoal = new THREE.Color('#3c342f');
    const cEnvLight = new THREE.Color('#dfd7cb');
    const cEnvDark = new THREE.Color('#a49b8f');
    const tmpCol = new THREE.Color();

    // Sort sampled bouquet targets strictly by Y so lower envelope particles flow
    // naturally into stems while upper card particles burst upward into blooms.
    const sortedTargets = [...sampledBouquetPoints].sort((a, b) => a.y - b.y);

    // Pre-generate envelope-local start samples with deterministic transitive sortKey
    const startSamples: Array<{
      x: number;
      y: number;
      z: number;
      r: number;
      g: number;
      b: number;
      normY: number;
      sortKey: number;
    }> = [];

    for (let i = 0; i < PARTICLE_COUNT; i++) {
      const fromCard = rng.next() < 0.44;
      let lx: number;
      let ly: number;
      let lz: number;

      if (fromCard) {
        lx = (rng.next() * 2 - 1) * cardHw;
        ly = hh + rng.next() * cardH;
        lz = 0.03 + (rng.next() - 0.5) * 0.02;
        const inTextBand =
          Math.abs(lx) < cardHw * 0.78 &&
          ly > hh + cardH * 0.2 &&
          ly < hh + cardH * 0.82;
        if (inTextBand && rng.next() < 0.14) {
          tmpCol.copy(cInkCharcoal);
        } else {
          tmpCol.copy(cPaperCream).offsetHSL(0, 0, (rng.next() - 0.5) * 0.04);
        }
      } else {
        lx = (rng.next() * 2 - 1) * hw;
        ly = (rng.next() * 2 - 1) * hh;
        lz = 0.015 + (rng.next() - 0.5) * 0.03;
        tmpCol.copy(cEnvDark).lerp(cEnvLight, rng.next());
      }

      const normY = clamp((ly + hh) / (ENV_H + cardH), 0, 1);
      startSamples.push({
        x: lx,
        y: ly,
        z: lz,
        r: tmpCol.r,
        g: tmpCol.g,
        b: tmpCol.b,
        normY,
        sortKey: normY + (rng.next() - 0.5) * 0.16,
      });
    }

    startSamples.sort((a, b) => a.sortKey - b.sortKey);

    for (let i = 0; i < PARTICLE_COUNT; i++) {
      const s = startSamples[i];
      const t = sortedTargets[i];

      positions[i * 3] = s.x;
      positions[i * 3 + 1] = s.y;
      positions[i * 3 + 2] = s.z;

      targetPositions[i * 3] = t.x;
      targetPositions[i * 3 + 1] = t.y;
      targetPositions[i * 3 + 2] = t.z;

      startColors[i * 3] = s.r;
      startColors[i * 3 + 1] = s.g;
      startColors[i * 3 + 2] = s.b;

      targetColors[i * 3] = t.r;
      targetColors[i * 3 + 1] = t.g;
      targetColors[i * 3 + 2] = t.b;

      const delay = clamp(s.normY * 0.17 + rng.next() * 0.13, 0.0, 0.32);
      const swirlDir = (rng.next() < 0.5 ? -1 : 1) * (0.45 + rng.next() * 0.95);
      const liftScale = 0.45 + rng.next() * 1.1;
      const pointSize = 3.0 + Math.pow(rng.next(), 1.5) * 4.2;

      params[i * 4] = delay;
      params[i * 4 + 1] = swirlDir;
      params[i * 4 + 2] = liftScale;
      params[i * 4 + 3] = pointSize;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aTargetPos', new THREE.BufferAttribute(targetPositions, 3));
    geo.setAttribute('aStartColor', new THREE.BufferAttribute(startColors, 3));
    geo.setAttribute('aTargetColor', new THREE.BufferAttribute(targetColors, 3));
    geo.setAttribute('aParams', new THREE.BufferAttribute(params, 4));

    this.camRight.set(1, 0, 0).applyQuaternion(this.camera.quaternion);
    this.camUp.set(0, 1, 0).applyQuaternion(this.camera.quaternion);
    this.camForward.set(0, 0, -1).applyQuaternion(this.camera.quaternion);

    const pointScale = this.filterId === 'ascii' ? 1.52 : 1.14;

    const material = new THREE.ShaderMaterial({
      vertexShader: DISSOLVE_POINTS_VERTEX_SHADER,
      fragmentShader: DISSOLVE_POINTS_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uEnvelopeMatrix: { value: new THREE.Matrix4() },
        uProgress: { value: 0 },
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
        uPointScale: { value: pointScale },
        uCamRight: { value: this.camRight.clone() },
        uCamUp: { value: this.camUp.clone() },
        uCamForward: { value: this.camForward.clone() },
      },
    });

    const points = new THREE.Points(geo, material);
    points.frustumCulled = false;
    points.visible = false;
    return { points, material };
  }

  /**
   * Starts the pre-built GPU particle dissolve instantaneously (<0.1ms CPU).
   */
  private startDissolve(): void {
    this.phase = 'dissolving';
    this.phaseElapsed = 0;
    this.hitTarget.hidden = true;
    this.overlayRoot.classList.add('is-dissolving');

    this.rootGroup.updateMatrixWorld(true);
    this.dissolvePointsMat.uniforms.uEnvelopeMatrix.value.copy(
      this.envelopeGroup.matrixWorld
    );
    this.camRight.set(1, 0, 0).applyQuaternion(this.camera.quaternion);
    this.camUp.set(0, 1, 0).applyQuaternion(this.camera.quaternion);
    this.camForward.set(0, 0, -1).applyQuaternion(this.camera.quaternion);
    this.dissolvePointsMat.uniforms.uCamRight.value.copy(this.camRight);
    this.dissolvePointsMat.uniforms.uCamUp.value.copy(this.camUp);
    this.dissolvePointsMat.uniforms.uCamForward.value.copy(this.camForward);
    this.dissolvePointsMat.uniforms.uProgress.value = 0;
    this.dissolvePoints.visible = true;
  }

  /**
   * Advances animations each render frame. Called from StudioScene's main RAF loop.
   */
  update(nowSec: number, viewportWidth: number, viewportHeight: number, dpr: number): void {
    if (this.disposed || this.phase === 'complete') return;

    const dt =
      this.lastTickSec === null ? 0.016 : clamp(nowSec - this.lastTickSec, 0, 0.05);
    this.lastTickSec = nowSec;
    this.totalTime += dt;
    this.phaseElapsed += dt;

    this.alignToCamera(viewportWidth, viewportHeight);
    this.ambientMotesMat.uniforms.uTime.value = this.totalTime;
    this.ambientMotesMat.uniforms.uPixelRatio.value = dpr;

    if (this.phase === 'sealed') {
      // Gentle living poise while waiting for the recipient's tap
      const breatheY = Math.sin(this.totalTime * 1.65) * 0.016;
      const tiltZ = Math.sin(this.totalTime * 0.95) * 0.009;
      this.envelopeGroup.position.set(0, breatheY, 0);
      this.envelopeGroup.rotation.set(0, Math.sin(this.totalTime * 0.72) * 0.03, tiltZ);
      this.cardSurface.style.transform = 'translateY(104%)';
      this.syncDomProjection(viewportWidth, viewportHeight);
      return;
    }

    if (this.phase === 'opening') {
      const t = this.phaseElapsed;

      // 1. Heart seal fractures cleanly down center seam (0.00s - 0.24s) then splits & drops (0.20s - 0.98s)
      const crackT = clamp(t / 0.22, 0, 1);
      const fallT = clamp((t - 0.18) / 0.82, 0, 1);
      const shudder = t < 0.2 ? Math.sin(t * 95) * 0.006 * (1 - crackT) : 0;

      const splitX = crackT * 0.022 + easeOutCubic(fallT) * 0.42;
      const dropY = fallT * fallT * 1.48;
      const tumble = easeOutCubic(fallT) * 0.62;

      this.heartLeft.position.set(-splitX + shudder, -0.05 - dropY, 0.03 + fallT * 0.04);
      this.heartRight.position.set(splitX - shudder, -0.05 - dropY, 0.03 + fallT * 0.04);
      this.heartLeft.rotation.set(fallT * 0.25, -fallT * 0.3, tumble);
      this.heartRight.rotation.set(fallT * 0.25, fallT * 0.3, -tumble);

      const heartOpacity = 1 - smoothstep(0.42, 0.96, fallT);
      this.heartMaterial.opacity = heartOpacity;
      this.heartLeft.visible = heartOpacity > 0.01;
      this.heartRight.visible = heartOpacity > 0.01;

      // 2. Top triangular flap swings open upward around top edge (0.50s - 1.12s)
      const flapT = easeInOutCubic(clamp((t - 0.5) / 0.62, 0, 1));
      this.topFlapPivot.rotation.x = -flapT * Math.PI * 0.99;
      // Tuck behind back lining once rotated past 90 degrees so card slides cleanly in front
      this.topFlapPivot.position.z = lerp(0.021, -0.022, smoothstep(0.45, 0.72, flapT));

      // 3. Glide envelope slightly downward as the uniform paper sheet rises cleanly out of the V-pocket
      const cardT = easeOutCubic(clamp((t - 0.94) / 0.64, 0, 1));
      this.currentShiftY = lerp(0, OPEN_SHIFT_Y, cardT);
      this.envelopeGroup.position.set(0, this.currentShiftY, 0);
      this.envelopeGroup.rotation.set(0, 0, 0);

      if (cardT > 0.004) {
        this.cardClip.classList.add('is-active');
      }
      this.cardSurface.style.transform = `translate3d(0, ${((1 - cardT) * 102).toFixed(2)}%, 0)`;

      this.syncDomProjection(viewportWidth, viewportHeight);

      if (t >= OPENING_DURATION) {
        this.phase = 'typing';
        this.phaseElapsed = 0;
        this.typedCount = 0;
        this.cardClip.classList.add('is-active');
        this.cardSurface.style.transform = 'translate3d(0, 0, 0)';
      }
      return;
    }

    if (this.phase === 'typing') {
      const targetChars = Math.min(
        this.letterChars.length,
        Math.floor(this.phaseElapsed / this.charIntervalSec) + 1
      );
      if (targetChars !== this.typedCount) {
        this.typedCount = targetChars;
        this.cardTextEl.textContent = this.letterChars.slice(0, this.typedCount).join('');
      }

      const gentleSway = Math.sin(this.totalTime * 1.35) * 0.008;
      this.envelopeGroup.position.set(0, this.currentShiftY + gentleSway, 0);
      this.syncDomProjection(viewportWidth, viewportHeight);

      if (this.typedCount >= this.letterChars.length) {
        this.phase = 'reading';
        this.phaseElapsed = 0;
        this.cardCursorEl.classList.add('is-idle');
      }
      return;
    }

    if (this.phase === 'reading') {
      const gentleSway = Math.sin(this.totalTime * 1.35) * 0.008;
      this.envelopeGroup.position.set(0, this.currentShiftY + gentleSway, 0);
      this.syncDomProjection(viewportWidth, viewportHeight);
      return;
    }

    if (this.phase === 'dissolving') {
      const p = clamp(this.phaseElapsed / DISSOLVE_DURATION, 0, 1);

      // 1. Erode 3D envelope paper mesh cleanly across 0.00 -> 0.24
      const envDissolve = clamp(p / 0.24, 0, 1);
      this.dissolveUniforms.uDissolve.value = envDissolve;
      this.envelopeGroup.visible = envDissolve < 0.99;

      // 2. Compositor-only GPU fade on the HTML note card (zero per-frame CSS mask repaints!)
      const cardDissolve = clamp(p / 0.18, 0, 1);
      if (cardDissolve < 1) {
        const eased = easeOutCubic(cardDissolve);
        this.cardSurface.style.opacity = `${(1 - eased).toFixed(3)}`;
        this.cardSurface.style.transform = `translate3d(0, ${(-eased * 12).toFixed(2)}px, 0)`;
      } else if (!this.cardClip.hidden) {
        this.cardClip.hidden = true;
      }

      // 3. Drive pre-compiled swirling luminous particles onto the exact 3D bouquet vertices
      this.dissolvePointsMat.uniforms.uProgress.value = p;
      this.dissolvePointsMat.uniforms.uPixelRatio.value = dpr;

      // 4. Fade background motes out cleanly so the finished bouquet stage is spotless
      this.ambientMotesMat.uniforms.uFade.value = 1 - smoothstep(0.45, 0.92, p);

      // 5. Materialize the pre-compiled 3D bouquet bottom-to-top inside the particle cloud (0.28 -> 0.85)
      if (p >= 0.28) {
        this.bouquet.group.visible = true;
        const revT = easeInOutCubic(clamp((p - 0.28) / 0.57, 0, 1));
        const minY = this.bouquetWorldBox.min.y - 0.15;
        const maxY = this.bouquetWorldBox.max.y + 0.35;
        this.revealClipPlane.constant = lerp(minY, maxY, revT);
      }

      if (p >= 1) {
        this.finish();
      }
    }
  }

  private finish(): void {
    if (this.phase === 'complete') return;
    this.phase = 'complete';

    // Park the clipping plane far above the bouquet instead of detaching clippingPlanes,
    // keeping all compiled bouquet shaders hot with zero end-of-dissolve frame hitch.
    this.revealClipPlane.constant = 1e6;
    this.bouquet.group.visible = true;

    this.dispose(true);
    this.onComplete();
  }

  dispose(preserveHotClipPlane = false): void {
    if (this.disposed) return;
    this.disposed = true;

    if (preserveHotClipPlane) {
      this.revealClipPlane.constant = 1e6;
    } else {
      for (const mat of this.bouquetMaterials) {
        mat.clippingPlanes = null;
      }
      this.renderer.localClippingEnabled = false;
    }
    this.bouquet.group.visible = true;

    this.hitTarget.removeEventListener('click', this.handleLetterClick);
    this.overlayRoot.remove();

    this.rootGroup.removeFromParent();
    disposeObject3D(this.rootGroup);
    this.paperTexture?.dispose();

    this.dissolvePoints.removeFromParent();
    this.dissolvePoints.geometry.dispose();
    this.dissolvePointsMat.dispose();
  }
}
