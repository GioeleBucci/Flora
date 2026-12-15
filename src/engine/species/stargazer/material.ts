import * as THREE from 'three';
import type { StargazerPalette } from './palettes';

export interface StargazerUniforms {
  uThroatColor: { value: THREE.Color };
  uCenterColor: { value: THREE.Color };
  uMidColor: { value: THREE.Color };
  uMarginColor: { value: THREE.Color };
  uSpotColor: { value: THREE.Color };
  uSubsurfaceColor: { value: THREE.Color };
  uSeed: { value: number };
}

export interface StargazerMaterial extends THREE.MeshPhysicalMaterial {
  userData: {
    stargazerUniforms: StargazerUniforms;
  };
}

/**
 * Persistent WebGL MeshPhysicalMaterial enhanced via onBeforeCompile for
 * unmistakable Stargazer Lily pigmentation:
 * - Luminous chartreuse-lime central nectar star furrow
 * - Deep crimson/magenta blush sweeping along the tepal center
 * - Crisp porcelain-white undulating outer margin ringing the entire blade
 * - Organic dark burgundy papillae freckles clustered along the lower-mid blade
 * - Velvety sheen + backlit thin-petal subsurface glow
 */
export function createStargazerMaterial(
  palette: StargazerPalette,
  seed: number
): StargazerMaterial {
  const material = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#ffffff'),
    vertexColors: false,
    side: THREE.DoubleSide,
    roughness: 0.58,
    metalness: 0.0,
    sheen: 0.62,
    sheenRoughness: 0.62,
    sheenColor: new THREE.Color(palette.margin),
    clearcoat: 0.02,
    clearcoatRoughness: 0.55,
    envMapIntensity: 0.28,
  }) as StargazerMaterial;

  const uniforms: StargazerUniforms = {
    uThroatColor: { value: new THREE.Color(palette.throat) },
    uCenterColor: { value: new THREE.Color(palette.center) },
    uMidColor: { value: new THREE.Color(palette.mid) },
    uMarginColor: { value: new THREE.Color(palette.margin) },
    uSpotColor: { value: new THREE.Color(palette.spot) },
    uSubsurfaceColor: { value: new THREE.Color(palette.subsurface) },
    uSeed: { value: (seed % 10000) * 0.0173 },
  };

  material.userData = { stargazerUniforms: uniforms };
  material.customProgramCacheKey = () => 'stargazer-lily-physical-v1';

  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec2 vLilyUv;`
      )
      .replace(
        '#include <uv_vertex>',
        `#include <uv_vertex>
        vLilyUv = uv;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec2 vLilyUv;
        uniform vec3 uThroatColor;
        uniform vec3 uCenterColor;
        uniform vec3 uMidColor;
        uniform vec3 uMarginColor;
        uniform vec3 uSpotColor;
        uniform vec3 uSubsurfaceColor;
        uniform float uSeed;

        float lilyHash21(vec2 p) {
          p = fract(p * vec2(127.1, 311.7) + uSeed);
          p += dot(p, p + 34.23);
          return fract(p.x * p.y);
        }

        float lilyNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          float a = lilyHash21(i);
          float b = lilyHash21(i + vec2(1.0, 0.0));
          float c = lilyHash21(i + vec2(0.0, 1.0));
          float d = lilyHash21(i + vec2(1.0, 1.0));
          return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
        }

        // Crisp rounded-teardrop Stargazer papillae freckles
        float lilySpots(vec2 p, float scale) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          float rx = lilyHash21(i);
          float ry = lilyHash21(i + vec2(19.31, 47.17));
          vec2 pt = vec2(0.24 + 0.52 * rx, 0.24 + 0.52 * ry);
          vec2 dVec = (f - pt) * vec2(1.05, 0.92);
          float d = length(dVec);
          float rnd = lilyHash21(i + vec2(73.1, 11.7));
          float r = mix(0.11, 0.24, rnd) * scale;
          return (1.0 - smoothstep(r * 0.42, r, d)) * step(0.42, rnd);
        }`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          vec2 uv = vLilyUv;
          float s = (uv.x - 0.5) * 2.0; // [-1, 1] across tepal width
          float absS = abs(s);
          float v = uv.y; // 0 (throat) -> 1 (pointed tip)

          // Organic brushstroke warp so pigment borders feel hand-painted & botanical
          float warp = (lilyNoise(vec2(absS * 4.5, v * 5.5)) - 0.5) * 0.075;

          // 1. Rich velvety crimson-to-mid blush along the tepal body
          vec3 col = mix(uCenterColor, uMidColor, smoothstep(0.18, 0.80, v));

          // 2. Crisp delicate porcelain-white Stargazer outer margin ringing the blade
          float sideRim = smoothstep(0.73 + warp, 0.90 + warp * 0.4, absS);
          float tipRim = smoothstep(0.86 + warp * 0.4, 0.985, v);
          float marginMask = clamp(max(sideRim, tipRim), 0.0, 1.0);
          marginMask *= smoothstep(0.08, 0.24, v);
          col = mix(col, uMarginColor, marginMask);

          // 3. Luminous chartreuse-lime central nectar furrow & throat star
          float furrow = exp(-absS * absS * mix(18.0, 48.0, v)) * (1.0 - smoothstep(0.10, 0.52, v));
          float throatBase = (1.0 - smoothstep(0.03, 0.20, v)) * (1.0 - smoothstep(0.38, 0.88, absS));
          float throatMask = clamp(furrow * 0.90 + throatBase * 0.82, 0.0, 1.0);
          col = mix(col, uThroatColor, throatMask);

          // 4. Delicate radiating longitudinal lily veins
          float veins = pow(0.5 + 0.5 * cos(s * 24.0 + warp * 4.0), 6.0);
          float veinFade = smoothstep(0.08, 0.28, v) * (1.0 - smoothstep(0.75, 0.98, v)) * (1.0 - marginMask * 0.75);
          col = mix(col, uCenterColor, veins * veinFade * 0.20);

          // 5. Crisp dark burgundy Stargazer freckles across lower-mid blade
          vec2 spotGrid = vec2(absS * 9.5, v * 16.0);
          float spotsMain = lilySpots(spotGrid + vec2(warp * 1.2, 0.0), 1.0);
          float spotsFine = lilySpots(spotGrid * 1.7 + vec2(3.7, 7.1), 0.82);
          float spotZone = smoothstep(0.12, 0.24, v) * (1.0 - smoothstep(0.52, 0.74, v));
          spotZone *= (1.0 - smoothstep(0.58, 0.74, absS)) * (1.0 - furrow * 0.6);
          float spotMask = clamp((spotsMain * 0.92 + spotsFine * 0.52) * spotZone, 0.0, 1.0);
          col = mix(col, uSpotColor, spotMask * 0.92);

          diffuseColor.rgb = col;
        }`
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        {
          // Silky backlit translucency especially luminous along the crisp white ruffled edges
          float thin = mix(0.45, 1.0, smoothstep(0.15, 0.88, vLilyUv.y));
          vec3 sss = vec3(0.0);
          #if NUM_DIR_LIGHTS > 0
            for (int i = 0; i < NUM_DIR_LIGHTS; i++) {
              vec3 lDir = directionalLights[i].direction;
              vec3 lCol = directionalLights[i].color;
              float back = pow(clamp(dot(geometryViewDir, -lDir + geometryNormal * 0.35), 0.0, 1.0), 2.4);
              float wrap = clamp((dot(-geometryNormal, lDir) + 0.45) / 1.45, 0.0, 1.0);
              sss += lCol * (back * 0.34 + wrap * 0.14);
            }
          #endif
          vec3 sssTint = mix(diffuseColor.rgb, uSubsurfaceColor, 0.30);
          reflectedLight.directDiffuse += sss * sssTint * thin * 0.38;
        }`
      );
  };

  return material;
}

export function updateStargazerMaterial(
  material: StargazerMaterial,
  updates: {
    palette?: StargazerPalette;
    seed?: number;
  }
): void {
  const { stargazerUniforms } = material.userData;
  if (updates.seed !== undefined) {
    stargazerUniforms.uSeed.value = (updates.seed % 10000) * 0.0173;
  }
  if (updates.palette !== undefined) {
    const p = updates.palette;
    stargazerUniforms.uThroatColor.value.set(p.throat);
    stargazerUniforms.uCenterColor.value.set(p.center);
    stargazerUniforms.uMidColor.value.set(p.mid);
    stargazerUniforms.uMarginColor.value.set(p.margin);
    stargazerUniforms.uSpotColor.value.set(p.spot);
    stargazerUniforms.uSubsurfaceColor.value.set(p.subsurface);
    material.sheenColor.set(p.margin);
  }
}
