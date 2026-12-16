import * as THREE from 'three';
import type { FilterId, StudioFilter } from './types';

const FILM_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const FILM_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  uniform sampler2D tDiffuse;
  uniform vec2 uResolution;
  uniform float uDpr;
  uniform float uTime;

  varying vec2 vUv;

  vec3 acesFilmic(vec3 x) {
    return (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14);
  }

  vec3 linearToSrgb(vec3 c) {
    return pow(max(c, vec3(0.0)), vec3(1.0 / 2.2));
  }

  float hash11(float p) {
    p = fract(p * 0.1031);
    p *= p + 33.33;
    p *= p + p;
    return fract(p);
  }

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  float smoothNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x),
      mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  // Tone-mapped sample with clean straight alpha handling
  vec4 sampleFlowerSrgb(vec2 uv) {
    vec4 t = texture2D(tDiffuse, clamp(uv, 0.001, 0.999));
    if (t.a < 0.002) return vec4(0.0);
    vec3 rgb = t.rgb / max(t.a, 0.002);
    rgb = clamp(linearToSrgb(acesFilmic(rgb)), 0.0, 1.0);
    return vec4(rgb, t.a);
  }

  /**
   * Intermittent vertical celluloid scratch channel:
   * Appears sporadically for short bursts, drifts subtly across the gate,
   * and breaks organically along Y so it feels like real worn 16mm/35mm stock.
   */
  float filmScratch(vec2 cssPx, float cssW, float frameTick, float channelSeed) {
    // Group frames into smooth ~0.55-1.0s bursts so scratches fade in & out gently without strobing
    float burstLen = 10.0 + floor(hash11(channelSeed * 19.3) * 8.0);
    float burstId = floor(frameTick / burstLen);
    float burstLocal = fract(frameTick / burstLen);

    // Only active occasionally (~30% of bursts per channel)
    float activeRoll = hash11(burstId * 13.71 + channelSeed * 71.13);
    if (activeRoll > 0.30) return 0.0;

    // Fade softly in and out across the burst duration
    float burstEnv = smoothstep(0.0, 0.24, burstLocal) * (1.0 - smoothstep(0.72, 1.0, burstLocal));

    // Base horizontal position with gentle smooth drift (no harsh frame-to-frame jump)
    float baseX = (0.08 + 0.84 * hash11(burstId * 31.17 + channelSeed * 43.7)) * cssW;
    float weave = sin(uTime * 1.8 + channelSeed * 5.0) * 2.2;
    float slightCurve = sin(cssPx.y * 0.006 + burstId * 2.1) * 1.4;
    float dx = abs(cssPx.x - (baseX + weave + slightCurve));

    // Hairline width (0.75 - 1.55 CSS px)
    float halfWidth = 0.65 + 0.75 * hash11(burstId * 7.3 + channelSeed * 29.0);
    float lineMask = 1.0 - smoothstep(halfWidth * 0.25, halfWidth, dx);
    if (lineMask <= 0.001) return 0.0;

    // Organic vertical breaks along the scratch (drifting smoothly upward like moving film)
    float yBreaks = smoothNoise(vec2(channelSeed * 17.0 + burstId * 3.3, cssPx.y * 0.018 + uTime * 3.2));
    float segMask = smoothstep(0.32, 0.72, yBreaks);

    // Gentle steady scratch intensity
    float strength = 0.68 + 0.32 * hash11(burstId * 5.7 + channelSeed * 97.0);
    return lineMask * segMask * burstEnv * strength;
  }

  /**
   * Sparse analog dust specks & tiny hair flecks popping in occasionally.
   * Returns vec2(darkDirtMask, brightPinholeMask).
   */
  vec2 filmDirt(vec2 cssPx, float frameTick) {
    // Coarse irregular cell space (~145 CSS px) so dirt stays genuinely sparse
    float cellSize = 145.0;
    vec2 cellId = floor(cssPx / cellSize);
    vec2 cellUv = fract(cssPx / cellSize);

    // Sparse dust rolls (~1.8% of cells trigger per cadence step)
    float rTrigger = hash12(cellId + vec2(frameTick * 1.37, frameTick * 2.91));
    if (rTrigger > 0.018) return vec2(0.0);

    vec2 center = vec2(
      0.18 + 0.64 * hash12(cellId + vec2(frameTick * 3.1, 17.4)),
      0.18 + 0.64 * hash12(cellId + vec2(41.9, frameTick * 4.7))
    );

    vec2 deltaPx = (cellUv - center) * cellSize;
    float speckType = hash12(cellId + vec2(frameTick * 7.3, 93.1));

    float shapeMask = 0.0;
    if (speckType < 0.72) {
      // Irregular organic dust blob (1.4 - 4.2 CSS px)
      float baseR = 1.3 + 2.7 * hash12(cellId + vec2(11.3, frameTick * 2.3));
      float ang = atan(deltaPx.y, deltaPx.x);
      float wobble = 0.72 + 0.56 * smoothNoise(vec2(cos(ang) * 2.2 + speckType * 9.0, sin(ang) * 2.2 + frameTick * 0.3));
      float d = length(deltaPx);
      shapeMask = 1.0 - smoothstep(baseR * wobble * 0.55, baseR * wobble, d);
    } else {
      // Tiny curved fiber / lint hair wisp (~7 - 15 CSS px long)
      float rot = hash12(cellId + vec2(frameTick * 5.1, 61.7)) * 6.28318;
      float c = cos(rot);
      float s = sin(rot);
      vec2 p = vec2(c * deltaPx.x - s * deltaPx.y, s * deltaPx.x + c * deltaPx.y);
      float hairLen = 4.5 + 6.5 * hash12(cellId + vec2(23.1, frameTick * 1.9));
      float curveY = p.y - 0.08 * p.x * p.x;
      float along = 1.0 - smoothstep(hairLen * 0.7, hairLen, abs(p.x));
      float across = 1.0 - smoothstep(0.35, 1.05, abs(curveY));
      shapeMask = along * across;
    }

    float intensity = (0.45 + 0.55 * hash12(cellId + vec2(frameTick * 9.1, 5.7))) * shapeMask;
    // ~55% bright dust/emulsion pinhole flecks (very legible on dark studio), ~45% dark dust specks
    float isBright = step(0.45, hash12(cellId + vec2(77.3, frameTick * 6.1)));
    return vec2((1.0 - isBright) * intensity, isBright * intensity);
  }

  void main() {
    vec2 cssRes = uResolution / max(uDpr, 1.0);
    vec2 cssPx = vUv * cssRes;
    vec2 texel = uDpr / max(uResolution, vec2(1.0));
    vec2 centered = vUv - vec2(0.5, 0.46);
    float radialDist = length(centered * vec2(uResolution.x / max(uResolution.y, 1.0), 1.0));

    // Classic 18fps vintage cinema cadence (gentle, less buzzy than 24fps random jumps)
    float frameTick = floor(uTime * 18.0);
    vec2 sampleUv = vUv;

    // 1. Vintage 85mm optical chromatic dispersion (slightly stronger toward edges)
    vec2 caDir = centered * (0.0028 + 0.0048 * radialDist);
    vec4 sCenter = sampleFlowerSrgb(sampleUv);
    vec4 sRed    = sampleFlowerSrgb(sampleUv + caDir);
    vec4 sBlue   = sampleFlowerSrgb(sampleUv - caDir);

    vec3 flowerRgb = vec3(
      mix(sCenter.r, sRed.r, sRed.a * 0.78),
      sCenter.g,
      mix(sCenter.b, sBlue.b, sBlue.a * 0.78)
    );
    float flowerAlpha = max(sCenter.a, max(sRed.a, sBlue.a) * 0.45);

    // 2. Warm analog darkroom studio backdrop (rich warm umber-charcoal tone)
    float bgGrad = smoothstep(0.0, 0.96, radialDist);
    vec3 bgCenter = vec3(0.118, 0.100, 0.094);
    vec3 bgMid    = vec3(0.068, 0.056, 0.056);
    vec3 bgEdge   = vec3(0.030, 0.024, 0.026);
    vec3 backdrop = mix(bgCenter, bgMid, smoothstep(0.0, 0.56, bgGrad));
    backdrop = mix(backdrop, bgEdge, smoothstep(0.42, 1.0, bgGrad));

    vec3 col = mix(backdrop, flowerRgb, sCenter.a);

    // 3. Soft photochemical halation (warm amber-coral glow bleeding off bright petals)
    vec3 halationAccum = vec3(0.0);
    float halationRadius = 6.2;
    for (int i = 0; i < 8; i++) {
      float a = float(i) * 0.78539816 + 0.392699;
      vec2 off1 = vec2(cos(a), sin(a)) * texel * halationRadius;
      vec2 off2 = vec2(cos(a + 0.35), sin(a + 0.35)) * texel * (halationRadius * 2.2);
      vec4 tap1 = sampleFlowerSrgb(sampleUv + off1);
      vec4 tap2 = sampleFlowerSrgb(sampleUv + off2);
      float b1 = max(0.0, dot(tap1.rgb, vec3(0.3, 0.59, 0.11)) - 0.38) * tap1.a;
      float b2 = max(0.0, dot(tap2.rgb, vec3(0.3, 0.59, 0.11)) - 0.42) * tap2.a;
      halationAccum += tap1.rgb * b1 * 0.68 + tap2.rgb * b2 * 0.48;
    }
    halationAccum *= (1.0 / 8.0);
    vec3 halationTint = vec3(1.12, 0.76, 0.48);
    col += halationAccum * halationTint * 0.42;

    // 4. Evident warm vintage 35mm / Kodak Portra color grading & matte shadow toe
    col = col * 0.92 + vec3(0.034, 0.025, 0.017);

    float luma = dot(col, vec3(0.299, 0.587, 0.114));
    vec3 shadowTint    = vec3(1.06, 0.98, 0.89);
    vec3 midWarmTint   = vec3(1.12, 1.01, 0.84);
    vec3 highlightTint = vec3(1.14, 1.03, 0.82);
    vec3 gradeTint = mix(shadowTint, midWarmTint, smoothstep(0.06, 0.48, luma));
    gradeTint = mix(gradeTint, highlightTint, smoothstep(0.46, 0.90, luma));
    col *= gradeTint;

    // Nostalgic warm dye-coupler color shift & creamy film highlight rolloff
    vec3 warmMatrix = vec3(
      col.r * 1.05 + col.g * 0.04 - col.b * 0.03,
      col.r * 0.03 + col.g * 0.99 + col.b * 0.01,
      col.r * 0.01 + col.g * 0.04 + col.b * 0.84
    );
    col = mix(col, warmMatrix, 0.80);
    col = col / (1.0 + max(col - 0.76, vec3(0.0)) * 0.46);
    col = mix(col, smoothstep(vec3(0.0), vec3(1.0), col), 0.18);

    // Very gentle projector lamp breath (smooth ±0.7% wave + tiny micro variation, no harsh flicker)
    float flicker = 1.0 + sin(uTime * 2.8) * 0.007 + (hash11(frameTick * 17.31) - 0.5) * 0.012;
    col *= flicker;

    // 5. Tactile multi-scale organic silver-halide film grain
    vec2 grainSeed = vec2(
      fract(frameTick * 0.3173) * 197.0,
      fract(frameTick * 0.7519) * 263.0
    );

    float fineR = hash12(floor(cssPx * 1.02) + grainSeed) - 0.5;
    float fineG = hash12(floor(cssPx * 1.02) + grainSeed + vec2(37.1, 17.3)) - 0.5;
    float fineB = hash12(floor(cssPx * 1.02) + grainSeed + vec2(11.7, 83.9)) - 0.5;
    vec3 fineGrain = vec3(fineR, fineG, fineB);

    // Coarser organic emulsion clumps (~2.6 CSS px)
    float clumpL = smoothNoise(cssPx * 0.38 + grainSeed * 0.35) - 0.5;
    float clumpC = smoothNoise(cssPx * 0.30 + grainSeed * 0.51 + vec2(52.4, 29.1)) - 0.5;
    vec3 organicGrain = mix(vec3(clumpL), fineGrain, 0.54)
                      + vec3(clumpC * 0.24, clumpC * 0.08, -clumpC * 0.20);

    float grainMask = mix(0.74, 1.0, smoothstep(0.02, 0.32, luma))
                    * (1.0 - smoothstep(0.76, 1.0, luma) * 0.45);
    float grainStrength = mix(0.078, 0.098, flowerAlpha);
    col += organicGrain * grainStrength * grainMask;

    // 6. Intermittent vertical celluloid film scratches (3 independent channels)
    float scratch1 = filmScratch(cssPx, cssRes.x, frameTick, 1.0);
    float scratch2 = filmScratch(cssPx, cssRes.x, frameTick, 2.0);
    float scratch3 = filmScratch(cssPx, cssRes.x, frameTick, 3.0);

    // Channels 1 & 2: pale warm-amber emulsion scratches; Channel 3: subtle dark track
    float brightScratch = clamp(scratch1 + scratch2 * 0.8, 0.0, 1.0);
    vec3 scratchCol = vec3(0.86, 0.78, 0.64);
    col = mix(col, scratchCol, brightScratch * 0.42);
    col *= (1.0 - scratch3 * 0.48);

    // 7. Occasional analog film dust specks & tiny fiber flecks
    vec2 dirt = filmDirt(cssPx, frameTick);
    col *= (1.0 - dirt.x * 0.68);
    col = mix(col, vec3(0.84, 0.76, 0.62), dirt.y * 0.52);

    // 8. Soft vintage optical lens vignette + subtle warm amber light-leak kiss
    float vig = 1.0 - smoothstep(0.36, 1.18, radialDist) * 0.46;
    col *= vig;

    float cornerLeak = smoothstep(0.88, 0.0, length(vUv - vec2(0.06, 0.94)));
    float warmPulse = 0.85 + 0.15 * sin(uTime * 0.9);
    col += vec3(0.075, 0.036, 0.012) * cornerLeak * 0.62 * warmPulse;

    gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
  }
`;

/**
 * Pure WebGL GPU vintage analog 35mm/16mm film post-processing filter.
 * Features warm Kodak-inspired grading, lifted matte shadows, optical halation,
 * 24fps projector flicker, organic multi-scale grain, intermittent vertical
 * emulsion scratches, and sparse single-frame dust/fiber flecks.
 */
export class FilmStudioFilter implements StudioFilter {
  readonly id: FilterId = 'film';
  readonly label = 'film';

  private renderTarget: THREE.WebGLRenderTarget | null = null;
  private postScene: THREE.Scene | null = null;
  private postCamera: THREE.OrthographicCamera | null = null;
  private postGeo: THREE.PlaneGeometry | null = null;
  private postMat: THREE.ShaderMaterial | null = null;
  private rtWidth = 0;
  private rtHeight = 0;
  private readonly startTimeMs = typeof performance !== 'undefined' ? performance.now() : 0;

  private ensureInitialized(): boolean {
    if (this.postScene && this.postMat) return true;

    this.postGeo = new THREE.PlaneGeometry(2, 2);
    this.postMat = new THREE.ShaderMaterial({
      vertexShader: FILM_VERTEX_SHADER,
      fragmentShader: FILM_FRAGMENT_SHADER,
      transparent: false,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      uniforms: {
        tDiffuse: { value: null },
        uResolution: { value: new THREE.Vector2(1, 1) },
        uDpr: { value: 1 },
        uTime: { value: 0 },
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

    // Pass 2: Fullscreen GPU vintage analog film pass
    const elapsedSec =
      typeof performance !== 'undefined' ? (performance.now() - this.startTimeMs) * 0.001 : 0;
    this.postMat.uniforms.tDiffuse.value = rt.texture;
    this.postMat.uniforms.uResolution.value.set(pixelW, pixelH);
    this.postMat.uniforms.uDpr.value = dpr;
    this.postMat.uniforms.uTime.value = elapsedSec;

    renderer.setRenderTarget(null);
    renderer.setClearColor(0x000000, 1);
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
