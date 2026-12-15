import * as THREE from 'three';
import type { OrchidPalette } from './palettes';

export type OrchidPartType = 'petal' | 'sepal' | 'labellum' | 'callus';

const PART_TYPE_INDEX: Record<OrchidPartType, number> = {
  petal: 0,
  sepal: 1,
  labellum: 2,
  callus: 3,
};

export interface OrchidMaterialParams {
  partType: OrchidPartType;
  palette: OrchidPalette;
  patternDensity: number;
  seed: number;
}

export interface OrchidBotanicalUniforms {
  uPatternDensity: { value: number };
  uPartType: { value: number };
  uSpotColor: { value: THREE.Color };
  uVeinColor: { value: THREE.Color };
  uThroatColor: { value: THREE.Color };
  uSubsurfaceColor: { value: THREE.Color };
  uSeed: { value: number };
}

export interface OrchidBotanicalMaterial extends THREE.MeshPhysicalMaterial {
  userData: {
    orchidUniforms: OrchidBotanicalUniforms;
    partType: OrchidPartType;
  };
}

/**
 * Creates a persistent botanical MeshPhysicalMaterial enhanced with custom WebGL
 * GLSL via onBeforeCompile. Uniforms are exposed on userData.orchidUniforms so
 * Pattern Density, Color Palette, and Seed update live on the GPU with zero
 * shader recompilation.
 */
export function createOrchidBotanicalMaterial(
  options: OrchidMaterialParams
): OrchidBotanicalMaterial {
  const { partType, palette, patternDensity, seed } = options;
  const isLip = partType === 'labellum' || partType === 'callus';

  const material = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#ffffff'),
    vertexColors: true,
    side: THREE.DoubleSide,
    roughness: partType === 'labellum' ? 0.64 : partType === 'callus' ? 0.44 : 0.58,
    metalness: 0.0,
    sheen: isLip ? 0.72 : 0.45,
    sheenRoughness: isLip ? 0.62 : 0.7,
    sheenColor: new THREE.Color(isLip ? palette.labellumEdge : palette.petalEdge),
    clearcoat: partType === 'callus' ? 0.18 : 0.02,
    clearcoatRoughness: 0.55,
    envMapIntensity: 0.3,
  }) as OrchidBotanicalMaterial;

  const uniforms: OrchidBotanicalUniforms = {
    uPatternDensity: { value: patternDensity },
    uPartType: { value: PART_TYPE_INDEX[partType] },
    uSpotColor: { value: new THREE.Color(palette.spot) },
    uVeinColor: { value: new THREE.Color(palette.vein) },
    uThroatColor: { value: new THREE.Color(palette.throat) },
    uSubsurfaceColor: { value: new THREE.Color(palette.subsurface) },
    uSeed: { value: (seed % 10000) * 0.0137 },
  };

  material.userData = {
    orchidUniforms: uniforms,
    partType,
  };

  material.customProgramCacheKey = () => 'orchid-botanical-physical-v1';

  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec2 vOrchidUv;
        varying vec3 vOrchidNormalView;`
      )
      .replace(
        '#include <uv_vertex>',
        `#include <uv_vertex>
        vOrchidUv = uv;`
      )
      .replace(
        '#include <normal_vertex>',
        `#include <normal_vertex>
        vOrchidNormalView = normalize(transformedNormal);`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec2 vOrchidUv;
        varying vec3 vOrchidNormalView;
        uniform float uPatternDensity;
        uniform float uPartType;
        uniform vec3 uSpotColor;
        uniform vec3 uVeinColor;
        uniform vec3 uThroatColor;
        uniform vec3 uSubsurfaceColor;
        uniform float uSeed;

        float orchidHash21(vec2 p) {
          p = fract(p * vec2(234.34, 435.345) + uSeed);
          p += dot(p, p + 34.23);
          return fract(p.x * p.y);
        }

        float orchidNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          float a = orchidHash21(i);
          float b = orchidHash21(i + vec2(1.0, 0.0));
          float c = orchidHash21(i + vec2(0.0, 1.0));
          float d = orchidHash21(i + vec2(1.0, 1.0));
          return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
        }

        // Fast 1-tap jittered cellular spot field (4x faster per pixel than 3x3 Worley)
        float orchidSpots(vec2 p, float radiusScale) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          float rx = orchidHash21(i);
          float ry = orchidHash21(i + vec2(17.13, 53.71));
          vec2 pt = vec2(0.24 + 0.52 * rx, 0.24 + 0.52 * ry);
          float d = length(pt - f);
          float cellRand = orchidHash21(i + vec2(91.7, 13.3));
          float r = mix(0.14, 0.34, cellRand) * radiusScale;
          return (1.0 - smoothstep(r * 0.5, r, d)) * step(0.32, cellRand);
        }`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          vec2 uv = vOrchidUv;
          float centeredU = (uv.x - 0.5) * 2.0;
          float absU = abs(centeredU);
          float v = uv.y;

          // Organic warp for natural pigment bleed
          float warp = (orchidNoise(uv * 5.0 + vec2(uSeed, uSeed * 0.7)) - 0.5) * 0.08;
          float uSym = absU + warp * 0.45;

          // Radiating botanical venation fanning outward from throat (v=0)
          float fanAngle = centeredU / (0.28 + v * 1.15);
          float veinPrimary = pow(0.5 + 0.5 * cos(fanAngle * 22.0 + warp * 5.0), 8.0);
          float veinFine = pow(0.5 + 0.5 * cos(fanAngle * 52.0 + warp * 8.0), 6.0);
          float veinFade = smoothstep(0.02, 0.18, v) * (1.0 - smoothstep(0.72, 0.99, v));
          float veinMask = (veinPrimary * 0.65 + veinFine * 0.35) * veinFade;

          // Keep subtle natural venation even at low pattern density, amplify with slider
          float veinStrength = mix(0.08, 0.42, uPatternDensity);
          if (uPartType > 1.5 && uPartType < 2.5) {
            // Labellum throat stripes (classic orchid nectar guides)
            float stripeFreq = 26.0;
            float stripes = pow(0.5 + 0.5 * cos(centeredU * stripeFreq + warp * 3.0), 5.0);
            float stripeZone = (1.0 - smoothstep(0.15, 0.62, v)) * smoothstep(0.02, 0.12, v);
            diffuseColor.rgb = mix(diffuseColor.rgb, uSpotColor, stripes * stripeZone * mix(0.25, 0.78, uPatternDensity));
            veinStrength *= 0.7;
          } else {
            diffuseColor.rgb = mix(diffuseColor.rgb, uVeinColor, veinMask * veinStrength);
          }

          // Organic spotting & freckling concentrated around throat / inner blade
          if (uPatternDensity > 0.01) {
            vec2 spotCoord = vec2(absU * 6.5, v * 9.0);
            float spotLarge = orchidSpots(spotCoord + vec2(warp * 2.0), mix(0.55, 1.12, uPatternDensity));
            float spotFine = orchidSpots(spotCoord * 2.15 + vec2(4.2, 1.9), mix(0.45, 0.95, uPatternDensity));

            float radialDist = length(vec2(uSym * 0.92, v * 1.05));
            float reach = mix(0.24, 0.92, uPatternDensity);
            float throatZone = 1.0 - smoothstep(reach * 0.35, reach, radialDist);

            // Slightly stronger & richer spotting on sepals and labellum, delicate on petals
            float partFactor = uPartType < 0.5 ? 0.72 : (uPartType < 1.5 ? 0.90 : 1.05);
            float spotMask = clamp((spotLarge * 0.85 + spotFine * 0.55) * throatZone * partFactor, 0.0, 1.0);
            spotMask *= smoothstep(0.0, 0.16, uPatternDensity);

            diffuseColor.rgb = mix(diffuseColor.rgb, uSpotColor, spotMask * 0.86);
          }

          // Soft velvety micro-grain so petals never read as synthetic plastic
          float velvet = (orchidNoise(uv * 38.0) - 0.5) * 0.035;
          diffuseColor.rgb = clamp(diffuseColor.rgb + velvet, 0.0, 1.0);
        }`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        {
          float microTex = orchidNoise(vOrchidUv * 28.0);
          float edgeSheen = smoothstep(0.65, 1.0, vOrchidUv.y);
          roughnessFactor = clamp(roughnessFactor + (microTex - 0.5) * 0.14 - edgeSheen * 0.08, 0.28, 0.88);
        }`
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        {
          // Soft botanical backlit subsurface translucency on thin petal margins
          float thickness = mix(0.55, 1.0, smoothstep(0.15, 0.92, vOrchidUv.y));
          if (uPartType > 2.5) thickness *= 0.35;
          vec3 sssAccum = vec3(0.0);
          #if NUM_DIR_LIGHTS > 0
            for (int i = 0; i < NUM_DIR_LIGHTS; i++) {
              vec3 lDir = directionalLights[i].direction;
              vec3 lCol = directionalLights[i].color;
              float backScatter = pow(clamp(dot(geometryViewDir, -lDir + geometryNormal * 0.35), 0.0, 1.0), 2.5);
              float wrapN = clamp((dot(-geometryNormal, lDir) + 0.5) / 1.5, 0.0, 1.0);
              sssAccum += lCol * (backScatter * 0.32 + wrapN * 0.14);
            }
          #endif
          vec3 sssTint = mix(diffuseColor.rgb, uSubsurfaceColor, 0.35);
          reflectedLight.directDiffuse += sssAccum * sssTint * thickness * 0.34;
        }`
      );
  };

  return material;
}

/**
 * Updates live GPU uniforms and sheen color on an existing OrchidBotanicalMaterial
 * with zero material reallocation and zero shader recompilation.
 */
export function updateOrchidBotanicalMaterial(
  material: OrchidBotanicalMaterial,
  updates: {
    palette?: OrchidPalette;
    patternDensity?: number;
    seed?: number;
  }
): void {
  const { orchidUniforms, partType } = material.userData;
  if (updates.patternDensity !== undefined) {
    orchidUniforms.uPatternDensity.value = updates.patternDensity;
  }
  if (updates.seed !== undefined) {
    orchidUniforms.uSeed.value = (updates.seed % 10000) * 0.0137;
  }
  if (updates.palette !== undefined) {
    const p = updates.palette;
    const isLip = partType === 'labellum' || partType === 'callus';
    orchidUniforms.uSpotColor.value.set(p.spot);
    orchidUniforms.uVeinColor.value.set(p.vein);
    orchidUniforms.uThroatColor.value.set(p.throat);
    orchidUniforms.uSubsurfaceColor.value.set(p.subsurface);
    material.sheenColor.set(isLip ? p.labellumEdge : p.petalEdge);
  }
}

/**
 * Smooth waxy-porcelain material for the orchid column & anther cap.
 */
export function createColumnMaterial(hexColor: string, glossy = false): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(hexColor),
    vertexColors: true,
    roughness: glossy ? 0.26 : 0.42,
    metalness: 0.0,
    clearcoat: glossy ? 0.35 : 0.12,
    clearcoatRoughness: 0.35,
    sheen: 0.2,
    envMapIntensity: 0.4,
  });
}

/**
 * Satin organic botanical material for the stem, pedicel, and floral bract.
 */
export function createStemMaterial(): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#ffffff'),
    vertexColors: true,
    roughness: 0.62,
    metalness: 0.0,
    clearcoat: 0.08,
    clearcoatRoughness: 0.6,
    sheen: 0.18,
    sheenColor: new THREE.Color('#8da874'),
    envMapIntensity: 0.28,
  });
}
