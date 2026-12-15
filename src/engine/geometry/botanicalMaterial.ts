import * as THREE from 'three';

export interface BotanicalPetalMaterialOptions {
  sheenColor: string;
  subsurfaceColor: string;
  roughness?: number;
  sheen?: number;
  sheenRoughness?: number;
  doubleSide?: boolean;
  /** Strength of subtle UV radiating micro-venation (0 = off, 0.25 = pronounced) */
  veinStrength?: number;
  veinFrequency?: number;
  veinColor?: string;
  /** Optional subtle translucent backlit subsurface glow strength */
  subsurfaceStrength?: number;
}

export interface BotanicalPetalUniforms {
  uSubsurfaceColor: { value: THREE.Color };
  uVeinColor: { value: THREE.Color };
  uVeinStrength: { value: number };
  uVeinFrequency: { value: number };
  uSubsurfaceStrength: { value: number };
}

export interface BotanicalPetalMaterial extends THREE.MeshPhysicalMaterial {
  userData: {
    botanicalUniforms: BotanicalPetalUniforms;
  };
}

/**
 * Shared persistent velvety botanical petal material with lightweight WebGL GLSL
 * enhancements (subtle radiating micro-veins, organic velvety micro-grain, and
 * thin-petal backlit subsurface wrap glow). Shares a single compiled WebGL
 * program key across species and supports instant live uniform updates.
 */
export function createBotanicalPetalMaterial(
  options: BotanicalPetalMaterialOptions
): BotanicalPetalMaterial {
  const material = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#ffffff'),
    vertexColors: true,
    side: options.doubleSide === false ? THREE.FrontSide : THREE.DoubleSide,
    roughness: options.roughness ?? 0.62,
    metalness: 0.0,
    sheen: options.sheen ?? 0.55,
    sheenRoughness: options.sheenRoughness ?? 0.68,
    sheenColor: new THREE.Color(options.sheenColor),
    clearcoat: 0.0,
    envMapIntensity: 0.28,
  }) as BotanicalPetalMaterial;

  const uniforms: BotanicalPetalUniforms = {
    uSubsurfaceColor: { value: new THREE.Color(options.subsurfaceColor) },
    uVeinColor: { value: new THREE.Color(options.veinColor ?? options.sheenColor) },
    uVeinStrength: { value: options.veinStrength ?? 0.14 },
    uVeinFrequency: { value: options.veinFrequency ?? 26.0 },
    uSubsurfaceStrength: { value: options.subsurfaceStrength ?? 0.34 },
  };

  material.userData = { botanicalUniforms: uniforms };
  material.customProgramCacheKey = () => 'flora-botanical-petal-v1';

  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec2 vFloraUv;`
      )
      .replace(
        '#include <uv_vertex>',
        `#include <uv_vertex>
        vFloraUv = uv;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec2 vFloraUv;
        uniform vec3 uSubsurfaceColor;
        uniform vec3 uVeinColor;
        uniform float uVeinStrength;
        uniform float uVeinFrequency;
        uniform float uSubsurfaceStrength;`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        if (uVeinStrength > 0.005) {
          float s = (vFloraUv.x - 0.5) * 2.0;
          float v = vFloraUv.y;
          float fan = s / (0.35 + v * 0.9);
          float vein = pow(0.5 + 0.5 * cos(fan * uVeinFrequency), 6.0);
          float fade = smoothstep(0.03, 0.22, v) * (1.0 - smoothstep(0.78, 1.0, v));
          diffuseColor.rgb = mix(diffuseColor.rgb, uVeinColor, vein * fade * uVeinStrength);
        }`
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        {
          float thin = mix(0.45, 1.0, smoothstep(0.15, 0.9, vFloraUv.y));
          vec3 sss = vec3(0.0);
          #if NUM_DIR_LIGHTS > 0
            for (int i = 0; i < NUM_DIR_LIGHTS; i++) {
              vec3 lDir = directionalLights[i].direction;
              vec3 lCol = directionalLights[i].color;
              float back = pow(clamp(dot(geometryViewDir, -lDir + geometryNormal * 0.35), 0.0, 1.0), 2.4);
              float wrap = clamp((dot(-geometryNormal, lDir) + 0.45) / 1.45, 0.0, 1.0);
              sss += lCol * (back * 0.32 + wrap * 0.14);
            }
          #endif
          vec3 sssTint = mix(diffuseColor.rgb, uSubsurfaceColor, 0.32);
          reflectedLight.directDiffuse += sss * sssTint * thin * uSubsurfaceStrength;
        }`
      );
  };

  return material;
}

export function updateBotanicalPetalMaterial(
  material: BotanicalPetalMaterial,
  updates: {
    sheenColor?: string;
    subsurfaceColor?: string;
    veinColor?: string;
    veinStrength?: number;
  }
): void {
  const { botanicalUniforms } = material.userData;
  if (updates.sheenColor !== undefined) {
    material.sheenColor.set(updates.sheenColor);
  }
  if (updates.subsurfaceColor !== undefined) {
    botanicalUniforms.uSubsurfaceColor.value.set(updates.subsurfaceColor);
  }
  if (updates.veinColor !== undefined) {
    botanicalUniforms.uVeinColor.value.set(updates.veinColor);
  }
  if (updates.veinStrength !== undefined) {
    botanicalUniforms.uVeinStrength.value = updates.veinStrength;
  }
}

/**
 * Shared satin botanical stem/calyx/leaf material (MeshStandardMaterial for
 * crisp, lightweight shading across all six species).
 */
export function createSharedStemMaterial(doubleSide = false): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: new THREE.Color('#ffffff'),
    vertexColors: true,
    side: doubleSide ? THREE.DoubleSide : THREE.FrontSide,
    roughness: 0.66,
    metalness: 0.0,
    envMapIntensity: 0.26,
  });
}

/**
 * Shared matte/waxy material for reproductive cores, stamens, and disks.
 */
export function createSharedCoreMaterial(
  hexColor = '#ffffff',
  roughness = 0.72,
  vertexColors = true
): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: new THREE.Color(hexColor),
    vertexColors,
    roughness,
    metalness: 0.0,
    envMapIntensity: 0.25,
  });
}
