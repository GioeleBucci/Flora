import * as THREE from 'three';
import type { FilterId, StudioFilter } from './types';

// Rich 44-character ASCII palette (auto-sorted by exact rendered ink density per OS font)
const ASCII_CANDIDATES =
  " .',:`\";~-_!^/\\|()il1<>?+*=rcvzunxjftLCJUYXO0QoakbdpqwmZ#%&8WMB@$";

const GLYPH_TEX_CELL_W = 22;
const GLYPH_TEX_CELL_H = 34;

// Base high-detail character grid at reference single-flower camera distance (~6.2)
const BASE_CELL_W = 5.0;
const BASE_CELL_H = 7.8;
const CELL_ASPECT = BASE_CELL_H / BASE_CELL_W;
const REF_CAMERA_DISTANCE = 6.2;

// Minimum cell width in physical device pixels so zoomed-out glyphs remain crisp & legible
const MIN_PHYS_CELL_W = 2.9;
// Maximum CSS scale when zoomed closely in so glyphs stay refined
const MAX_ZOOM_SCALE = 1.24;
// Minimum CSS scale on high-DPI displays when zoomed far out (e.g. wide bouquets)
const MIN_CSS_ZOOM_SCALE = 0.44;

/**
 * Computes zoom-adaptive ASCII character cell size in physical pixels.
 * As the camera zooms out (distance increases), cell size shrinks smoothly so
 * character density increases and fine floral silhouettes/details stay sharp.
 */
export function computeAsciiCellSize(
  cameraDistance: number,
  dpr: number
): { width: number; height: number } {
  const safeDist = Math.max(1.5, Number.isFinite(cameraDistance) ? cameraDistance : REF_CAMERA_DISTANCE);
  const safeDpr = Math.max(1, dpr);

  // Smooth inverse-distance curve: zooming out increases character count noticeably
  const rawScale = Math.pow(REF_CAMERA_DISTANCE / safeDist, 0.78);
  const cssScale = Math.max(MIN_CSS_ZOOM_SCALE, Math.min(MAX_ZOOM_SCALE, rawScale));

  const physW = Math.max(MIN_PHYS_CELL_W, BASE_CELL_W * cssScale * safeDpr);
  const physH = physW * CELL_ASPECT;
  return { width: physW, height: physH };
}

interface BakedAsciiAtlas {
  texture: THREE.CanvasTexture;
  glyphCount: number;
}

/**
 * Procedurally bakes a crisp high-resolution monospace glyph atlas onto an
 * offscreen 2D canvas, measuring each glyph's exact alpha ink density once at
 * startup and sorting strictly from lightest to densest for smooth shading.
 */
function createAsciiAtlasTexture(): BakedAsciiAtlas | null {
  if (typeof document === 'undefined') return null;

  const fontSpec = `500 ${Math.round(GLYPH_TEX_CELL_H * 0.82)}px "JetBrains Mono", "SF Mono", ui-monospace, SFMono-Regular, Menlo, monospace`;

  // Measure exact rendered ink coverage for each unique non-space character
  const probeCanvas = document.createElement('canvas');
  probeCanvas.width = GLYPH_TEX_CELL_W;
  probeCanvas.height = GLYPH_TEX_CELL_H;
  const probeCtx = probeCanvas.getContext('2d', { willReadFrequently: true });
  if (!probeCtx) return null;

  const uniqueChars = Array.from(new Set(ASCII_CANDIDATES.split(''))).filter((c) => c !== ' ');
  const measured: Array<{ ch: string; ink: number }> = [];

  probeCtx.fillStyle = '#ffffff';
  probeCtx.textAlign = 'center';
  probeCtx.textBaseline = 'middle';
  probeCtx.font = fontSpec;

  for (const ch of uniqueChars) {
    probeCtx.clearRect(0, 0, GLYPH_TEX_CELL_W, GLYPH_TEX_CELL_H);
    probeCtx.fillText(ch, GLYPH_TEX_CELL_W * 0.5, GLYPH_TEX_CELL_H * 0.53);
    const data = probeCtx.getImageData(0, 0, GLYPH_TEX_CELL_W, GLYPH_TEX_CELL_H).data;
    let alphaSum = 0;
    for (let i = 3; i < data.length; i += 4) {
      alphaSum += data[i];
    }
    measured.push({ ch, ink: alphaSum });
  }

  measured.sort((a, b) => a.ink - b.ink);

  // Deduplicate near-identical density steps so the ramp distributes smoothly (~42-48 glyphs)
  const sortedRamp: string[] = [' '];
  const targetSteps = 44;
  if (measured.length <= targetSteps) {
    for (const item of measured) sortedRamp.push(item.ch);
  } else {
    for (let i = 0; i < targetSteps; i++) {
      const idx = Math.round((i / (targetSteps - 1)) * (measured.length - 1));
      sortedRamp.push(measured[idx].ch);
    }
  }

  // Bake final monotonic horizontal glyph strip onto a single GPU texture
  const canvas = document.createElement('canvas');
  canvas.width = GLYPH_TEX_CELL_W * sortedRamp.length;
  canvas.height = GLYPH_TEX_CELL_H;

  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = fontSpec;

  for (let i = 1; i < sortedRamp.length; i++) {
    ctx.fillText(
      sortedRamp[i],
      i * GLYPH_TEX_CELL_W + GLYPH_TEX_CELL_W * 0.5,
      GLYPH_TEX_CELL_H * 0.53
    );
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;

  return { texture, glyphCount: sortedRamp.length };
}

const ASCII_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const ASCII_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  uniform sampler2D tDiffuse;
  uniform sampler2D tGlyphs;
  uniform vec2 uResolution;
  uniform vec2 uCellSize;
  uniform float uGlyphCount;

  varying vec2 vUv;

  vec3 linearToSrgb(vec3 c) {
    return pow(max(c, vec3(0.0)), vec3(1.0 / 2.2));
  }

  void main() {
    // Center-anchored continuous grid so zooming radiates smoothly around the subject
    vec2 gridCount = max(vec2(1.0), uResolution / uCellSize);
    vec2 centeredCoord = (vUv - 0.5) * gridCount;
    vec2 cellIndex = floor(centeredCoord);
    vec2 cellLocalUv = fract(centeredCoord);

    // Tight 4-tap sample preserves crisp petal veins, curls, and fine edges without flicker
    vec2 cellStep = 1.0 / gridCount;
    vec2 cellMin = 0.5 + cellIndex * cellStep;
    vec4 s0 = texture2D(tDiffuse, cellMin + cellStep * vec2(0.32, 0.32));
    vec4 s1 = texture2D(tDiffuse, cellMin + cellStep * vec2(0.68, 0.32));
    vec4 s2 = texture2D(tDiffuse, cellMin + cellStep * vec2(0.32, 0.68));
    vec4 s3 = texture2D(tDiffuse, cellMin + cellStep * vec2(0.68, 0.68));
    vec4 sampleCol = (s0 + s1 + s2 + s3) * 0.25;

    // Keep dark obsidian studio vignette completely clean outside the flower
    if (sampleCol.a < 0.05) {
      discard;
    }

    vec3 rgb = sampleCol.rgb / max(sampleCol.a, 0.001);
    // Filmic ACES curve to preserve subtle highlight & shadow gradation
    rgb = (rgb * (2.51 * rgb + 0.03)) / (rgb * (2.43 * rgb + 0.59) + 0.14);
    vec3 srgb = clamp(linearToSrgb(rgb), 0.0, 1.0);

    float luma = dot(srgb, vec3(0.299, 0.587, 0.114));
    float maxCh = max(srgb.r, max(srgb.g, srgb.b));
    float perceptual = mix(luma, maxCh, 0.42);
    // Expand contrast slightly across the rich 44-glyph ramp so internal folds pop cleanly
    float shaped = mix(0.05, 1.0, pow(clamp(perceptual, 0.0, 1.0), 0.88));

    float glyphIdx = floor(clamp(shaped, 0.0, 0.9999) * uGlyphCount);
    glyphIdx = max(1.0, glyphIdx);

    vec2 atlasUv = vec2(
      (glyphIdx + cellLocalUv.x) / uGlyphCount,
      cellLocalUv.y
    );
    float glyphMask = texture2D(tGlyphs, atlasUv).a;
    // Compensate for bilinear stroke attenuation when cells shrink at wide zoom distances
    float smallCell = 1.0 - smoothstep(2.9, 6.8, uCellSize.x);
    glyphMask = clamp(pow(max(glyphMask, 0.0), mix(1.0, 0.72, smallCell)) * mix(1.0, 1.38, smallCell), 0.0, 1.0);
    if (glyphMask < 0.04) {
      discard;
    }

    // Crisp luminous botanical color tinting
    vec3 glyphColor = clamp(srgb * (1.18 + 0.08 * smallCell) + vec3(0.025), 0.0, 1.0);
    gl_FragColor = vec4(glyphColor, glyphMask * smoothstep(0.05, 0.22, sampleCol.a));
  }
`;

/**
 * Pure WebGL GPU ASCII post-processing filter (zero CPU readback, 60fps).
 * Uses a fine 5.0x7.8px character grid and an auto-sorted ~45-glyph ramp
 * for high-detail botanical ASCII rendering.
 */
export class AsciiStudioFilter implements StudioFilter {
  readonly id: FilterId = 'ascii';
  readonly label = 'ascii';

  private renderTarget: THREE.WebGLRenderTarget | null = null;
  private glyphTexture: THREE.CanvasTexture | null = null;
  private postScene: THREE.Scene | null = null;
  private postCamera: THREE.OrthographicCamera | null = null;
  private postGeo: THREE.PlaneGeometry | null = null;
  private postMat: THREE.ShaderMaterial | null = null;
  private rtWidth = 0;
  private rtHeight = 0;

  private ensureInitialized(): boolean {
    if (this.postScene && this.postMat && this.glyphTexture) return true;

    const baked = createAsciiAtlasTexture();
    if (!baked) return false;
    this.glyphTexture = baked.texture;

    this.postGeo = new THREE.PlaneGeometry(2, 2);
    this.postMat = new THREE.ShaderMaterial({
      vertexShader: ASCII_VERTEX_SHADER,
      fragmentShader: ASCII_FRAGMENT_SHADER,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      uniforms: {
        tDiffuse: { value: null },
        tGlyphs: { value: baked.texture },
        uResolution: { value: new THREE.Vector2(1, 1) },
        uCellSize: { value: new THREE.Vector2(BASE_CELL_W, BASE_CELL_H) },
        uGlyphCount: { value: baked.glyphCount },
      },
    });

    this.postScene = new THREE.Scene();
    this.postScene.add(new THREE.Mesh(this.postGeo, this.postMat));
    this.postCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    return true;
  }

  private ensureRenderTarget(pixelW: number, pixelH: number): THREE.WebGLRenderTarget {
    const w = Math.max(1, Math.floor(pixelW));
    const h = Math.max(1, Math.floor(pixelH));
    if (!this.renderTarget) {
      this.renderTarget = new THREE.WebGLRenderTarget(w, h, {
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        format: THREE.RGBAFormat,
        type: THREE.UnsignedByteType,
        depthBuffer: true,
        stencilBuffer: false,
      });
      this.rtWidth = w;
      this.rtHeight = h;
    } else if (this.rtWidth !== w || this.rtHeight !== h) {
      this.renderTarget.setSize(w, h);
      this.rtWidth = w;
      this.rtHeight = h;
    }
    return this.renderTarget;
  }

  render(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    cssWidth: number,
    cssHeight: number,
    dpr: number,
    cameraDistance?: number
  ): void {
    if (!this.ensureInitialized() || !this.postMat || !this.postScene || !this.postCamera) {
      renderer.setRenderTarget(null);
      renderer.render(scene, camera);
      return;
    }

    const pixelW = Math.max(1, Math.floor(cssWidth * dpr));
    const pixelH = Math.max(1, Math.floor(cssHeight * dpr));
    const rt = this.ensureRenderTarget(pixelW, pixelH);

    // Pass 1: Render 3D flower cleanly into offscreen RGBA RenderTarget
    renderer.setRenderTarget(rt);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, true, false);
    renderer.render(scene, camera);

    // Pass 2: Render zoom-adaptive GPU ASCII character grid straight to screen
    const dist = cameraDistance ?? camera.position.length();
    const cell = computeAsciiCellSize(dist, dpr);
    this.postMat.uniforms.tDiffuse.value = rt.texture;
    this.postMat.uniforms.uResolution.value.set(pixelW, pixelH);
    this.postMat.uniforms.uCellSize.value.set(cell.width, cell.height);

    renderer.setRenderTarget(null);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, true, false);
    renderer.render(this.postScene, this.postCamera);
  }

  dispose(): void {
    this.renderTarget?.dispose();
    this.renderTarget = null;
    this.glyphTexture?.dispose();
    this.glyphTexture = null;
    this.postGeo?.dispose();
    this.postGeo = null;
    this.postMat?.dispose();
    this.postMat = null;
    this.postScene = null;
    this.postCamera = null;
  }
}
