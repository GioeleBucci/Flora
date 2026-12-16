import * as THREE from 'three';
import type { FilterId, StudioFilter } from './types';

const ETCH_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const ETCH_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  uniform sampler2D tDiffuse;
  uniform vec2 uResolution;
  uniform float uDpr;

  varying vec2 vUv;

  vec3 acesFilmic(vec3 x) {
    return (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14);
  }

  vec3 linearToSrgb(vec3 c) {
    return pow(max(c, vec3(0.0)), vec3(1.0 / 2.2));
  }

  vec4 sampleToneMapped(vec2 uv) {
    vec4 tex = texture2D(tDiffuse, uv);
    if (tex.a < 0.004) return vec4(0.0);
    vec3 rgb = tex.rgb / max(tex.a, 0.004);
    rgb = clamp(linearToSrgb(acesFilmic(rgb)), 0.0, 1.0);
    return vec4(rgb, tex.a);
  }

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float valueNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  // Hand-engraved line wave with subtle nib wobble and drypoint pressure variation
  float hatchWave(vec2 cssPx, float angle, float spacing, float thickness, float wobble) {
    float c = cos(angle);
    float s = sin(angle);
    vec2 rot = vec2(c * cssPx.x - s * cssPx.y, s * cssPx.x + c * cssPx.y);

    // Gentle organic burin drift along the stroke direction
    float drift = (valueNoise(vec2(rot.x * 0.035, rot.y * 0.018)) - 0.5) * wobble;
    float coord = (rot.x + drift) / spacing;
    float distToLine = abs(fract(coord) - 0.5) * 2.0;

    // Slight nib pressure breaks along each stroke for tactile copperplate character
    float pressure = 0.72 + 0.28 * valueNoise(vec2(floor(coord) * 3.7, rot.y * 0.055));
    float aa = max(0.08, 1.15 / spacing);
    return (1.0 - smoothstep(thickness - aa, thickness + aa, distToLine)) * pressure;
  }

  void main() {
    // Resolution-independent CSS pixel coordinates so hatching density is crisp on 1x & 2x DPR
    vec2 cssPx = vUv * (uResolution / max(uDpr, 1.0));
    vec2 texel = (1.15 * uDpr) / max(uResolution, vec2(1.0));

    // Subtle organic paper/nib micro-jitter on contour sampling
    float edgeJitter = (valueNoise(cssPx * 0.09) - 0.5) * 0.45;
    vec2 uvJ = vUv + texel * edgeJitter;

    // 3x3 Sobel neighborhood (alpha + luminance + chroma for sharp petal-over-petal creases)
    vec4 cTL = sampleToneMapped(uvJ + vec2(-texel.x,  texel.y));
    vec4 cTC = sampleToneMapped(uvJ + vec2(     0.0,  texel.y));
    vec4 cTR = sampleToneMapped(uvJ + vec2( texel.x,  texel.y));
    vec4 cML = sampleToneMapped(uvJ + vec2(-texel.x,      0.0));
    vec4 cMC = sampleToneMapped(vUv);
    vec4 cMR = sampleToneMapped(uvJ + vec2( texel.x,      0.0));
    vec4 cBL = sampleToneMapped(uvJ + vec2(-texel.x, -texel.y));
    vec4 cBC = sampleToneMapped(uvJ + vec2(     0.0, -texel.y));
    vec4 cBR = sampleToneMapped(uvJ + vec2( texel.x, -texel.y));

    float maxAlpha = max(
      max(max(cTL.a, cTC.a), max(cTR.a, cML.a)),
      max(max(cMC.a, cMR.a), max(max(cBL.a, cBC.a), cBR.a))
    );
    if (maxAlpha < 0.02) {
      discard;
    }

    // Sobel on RGB (captures both tonal folds and overlapping petal color boundaries)
    vec3 gxRgb = -cTL.rgb - 2.0 * cML.rgb - cBL.rgb + cTR.rgb + 2.0 * cMR.rgb + cBR.rgb;
    vec3 gyRgb = -cTL.rgb - 2.0 * cTC.rgb - cTR.rgb + cBL.rgb + 2.0 * cBC.rgb + cBR.rgb;
    float edgeColor = length(vec2(length(gxRgb), length(gyRgb))) * 0.62;

    // Sobel on Alpha (crisp outer botanical silhouette)
    float gxA = -cTL.a - 2.0 * cML.a - cBL.a + cTR.a + 2.0 * cMR.a + cBR.a;
    float gyA = -cTL.a - 2.0 * cTC.a - cTR.a + cBL.a + 2.0 * cBC.a + cBR.a;
    float edgeAlpha = length(vec2(gxA, gyA)) * 0.82;

    // Combine into crisp hand-drawn botanical outline
    float edgeRaw = max(edgeAlpha, edgeColor * 0.96);
    float contour = smoothstep(0.16, 0.54, edgeRaw);
    float fineCrease = smoothstep(0.055, 0.24, edgeColor) * 0.68;

    // Perceptual luminance of the flower surface for engraving density
    float luma = dot(cMC.rgb, vec3(0.299, 0.587, 0.114));
    float maxCh = max(cMC.r, max(cMC.g, cMC.b));
    float tone = clamp(mix(luma, maxCh, 0.32), 0.0, 1.0);

    // Slightly warp hatching coordinates using local surface gradient so lines follow petal form
    float gxL = dot(gxRgb, vec3(0.299, 0.587, 0.114));
    float gyL = dot(gyRgb, vec3(0.299, 0.587, 0.114));
    vec2 formPx = cssPx + vec2(gxL, gyL) * 4.5;

    // Dark-ground silverpoint / copperplate engraving:
    // Brighter lit petals receive denser fine luminous burin strokes; deeper folds stay velvety dark.
    float hPrimary = hatchWave(formPx, 0.56, 4.6, mix(0.16, 0.34, tone), 2.4);
    float hCross   = hatchWave(formPx, -0.68, 5.2, mix(0.14, 0.30, tone), 2.2);
    float hFine    = hatchWave(formPx, 1.38, 3.8, 0.24, 1.8);

    // Fine botanical stipple dots for velvety highlights & pollen centers
    float stippleNoise = hash21(floor(cssPx * 0.72));
    float stipple = step(0.84 - tone * 0.24, stippleNoise) * smoothstep(0.28, 0.85, tone) * 0.35;

    // Progressive engraving tonal layers
    float layer1 = hPrimary * smoothstep(0.08, 0.38, tone) * 0.52;
    float layer2 = hCross   * smoothstep(0.32, 0.68, tone) * 0.42;
    float layer3 = hFine    * smoothstep(0.62, 0.94, tone) * 0.34;
    float hatchInk = clamp(layer1 + layer2 + layer3 + stipple, 0.0, 0.88);

    // Subtle dark slate plate fill inside the silhouette so overlapping petals occlude cleanly
    float paperGrain = (valueNoise(cssPx * 0.28) - 0.5) * 0.035;
    vec3 plateDark = vec3(0.068, 0.070, 0.084) + paperGrain;

    // Warm ivory-silverpoint ink tinted with just a whisper (22%) of the flower's natural pigment
    vec3 ivoryInk = vec3(0.93, 0.89, 0.82);
    vec3 subtlePigment = mix(ivoryInk, clamp(cMC.rgb * 1.15 + 0.16, 0.0, 1.0), 0.24);

    // Compose etched interior + luminous crisp contour ink
    float inkAmount = clamp(max(hatchInk * 0.78, max(contour * 0.96, fineCrease)), 0.0, 1.0);
    vec3 inkColor = mix(subtlePigment, ivoryInk, contour * 0.65);

    // Soft highlight lift on the brightest engraved tips so forms feel sculptural
    vec3 finalRgb = mix(plateDark, inkColor, inkAmount);
    finalRgb += ivoryInk * smoothstep(0.78, 1.0, tone) * 0.12 * cMC.a;

    // Clean alpha covering both the occluded dark plate and outer contour strokes
    float outAlpha = clamp(max(cMC.a, contour * 0.95), 0.0, 1.0);
    gl_FragColor = vec4(finalRgb, outAlpha);
  }
`;

/**
 * Pure WebGL GPU botanical etching / silverpoint engraving post-processing filter.
 * Combines multi-cue Sobel contours (alpha + luminance + chroma) with form-warped
 * directional cross-hatching and fine drypoint stippling at 60fps.
 */
export class EtchStudioFilter implements StudioFilter {
  readonly id: FilterId = 'etch';
  readonly label = 'etch';

  private renderTarget: THREE.WebGLRenderTarget | null = null;
  private postScene: THREE.Scene | null = null;
  private postCamera: THREE.OrthographicCamera | null = null;
  private postGeo: THREE.PlaneGeometry | null = null;
  private postMat: THREE.ShaderMaterial | null = null;
  private rtWidth = 0;
  private rtHeight = 0;

  private ensureInitialized(): boolean {
    if (this.postScene && this.postMat) return true;

    this.postGeo = new THREE.PlaneGeometry(2, 2);
    this.postMat = new THREE.ShaderMaterial({
      vertexShader: ETCH_VERTEX_SHADER,
      fragmentShader: ETCH_FRAGMENT_SHADER,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      uniforms: {
        tDiffuse: { value: null },
        uResolution: { value: new THREE.Vector2(1, 1) },
        uDpr: { value: 1 },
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
    dpr: number
  ): void {
    if (!this.ensureInitialized() || !this.postMat || !this.postScene || !this.postCamera) {
      renderer.setRenderTarget(null);
      renderer.render(scene, camera);
      return;
    }

    const pixelW = Math.max(1, Math.floor(cssWidth * dpr));
    const pixelH = Math.max(1, Math.floor(cssHeight * dpr));
    const rt = this.ensureRenderTarget(pixelW, pixelH);

    // Pass 1: Render 3D scene cleanly into offscreen RGBA target
    renderer.setRenderTarget(rt);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, true, false);
    renderer.render(scene, camera);

    // Pass 2: Fullscreen GPU etching shader
    this.postMat.uniforms.tDiffuse.value = rt.texture;
    this.postMat.uniforms.uResolution.value.set(pixelW, pixelH);
    this.postMat.uniforms.uDpr.value = dpr;

    renderer.setRenderTarget(null);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, true, false);
    renderer.render(this.postScene, this.postCamera);
  }

  dispose(): void {
    this.renderTarget?.dispose();
    this.renderTarget = null;
    this.postGeo?.dispose();
    this.postGeo = null;
    this.postMat?.dispose();
    this.postMat = null;
    this.postScene = null;
    this.postCamera = null;
  }
}
