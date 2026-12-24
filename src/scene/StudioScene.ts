import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { BouquetAssembly } from '../engine/bouquet/BouquetAssembly';
import { disposeObject3D } from '../engine/geometry/dispose';
import type {
  CameraFraming,
  ParameterValues,
  SpeciesDefinition,
  SpeciesId,
  SpeciesInstance,
} from '../engine/types';
import { BouquetLetterExperience } from './BouquetLetterExperience';
import {
  createStudioFilters,
  getNextFilterIndex,
  type StudioFilter,
} from './filters';

export interface StudioSceneOptions {
  container: HTMLElement;
  viewerMode: boolean;
}

/**
 * Generates a lightweight procedural studio softbox environment map (PMREM)
 * with zero external HDR/image assets so MeshPhysicalMaterial sheen and
 * micro-roughness catch silky dark-studio reflections.
 */
function createProceduralStudioEnv(renderer: THREE.WebGLRenderer): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color('#0c0d11');

  const panelGeo = new THREE.PlaneGeometry(1, 1);

  const addSoftbox = (
    color: string,
    intensity: number,
    pos: [number, number, number],
    scale: [number, number, number]
  ) => {
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(color).multiplyScalar(intensity),
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(panelGeo, mat);
    mesh.position.set(pos[0], pos[1], pos[2]);
    mesh.scale.set(scale[0], scale[1], scale[2]);
    mesh.lookAt(0, 0, 0);
    envScene.add(mesh);
  };

  // Warm main studio overhead/left softbox
  addSoftbox('#fff3e4', 2.4, [-6, 7, 6], [8, 6, 1]);
  // Cool subtle fill card on right
  addSoftbox('#bcd4ff', 1.1, [8, 1, 5], [7, 8, 1]);
  // Crisp warm rim strip behind subject
  addSoftbox('#ffe2c6', 2.0, [0, 5, -8], [10, 4, 1]);
  // Soft dark bounce below
  addSoftbox('#24202b', 0.6, [0, -7, 2], [12, 12, 1]);

  const rt = pmrem.fromScene(envScene, 0.04);

  // Clean up temporary softbox scene & generator immediately
  disposeObject3D(envScene);
  pmrem.dispose();

  return rt.texture;
}

export class StudioScene {
  private readonly container: HTMLElement;
  private readonly viewerMode: boolean;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly controls: OrbitControls;
  private readonly envTexture: THREE.Texture;

  private activeInstance: SpeciesInstance | null = null;
  private activeSpeciesId: SpeciesId | null = null;
  private activeBouquet: BouquetAssembly | null = null;
  private activeLetter: BouquetLetterExperience | null = null;
  private readonly filters: StudioFilter[];
  private activeFilterIndex = 0;
  private viewportWidth = 1;
  private viewportHeight = 1;
  private dpr = 1;
  private animFrameId: number | null = null;
  private idleResumeTimer: number | null = null;
  private isDisposed = false;
  private readonly resizeObserver: ResizeObserver;

  constructor(options: StudioSceneOptions) {
    this.container = options.container;
    this.viewerMode = options.viewerMode;

    // Strictly WebGLRenderer — no WebGPU or experimental APIs
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.domElement.className = 'studio-canvas';
    this.container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.filters = createStudioFilters();

    // Procedural dark-studio softbox reflections
    this.envTexture = createProceduralStudioEnv(this.renderer);
    this.scene.environment = this.envTexture;

    // 85mm-equivalent botanical portrait focal length (34 deg FOV)
    const { width, height } = this.getViewportSize();
    this.camera = new THREE.PerspectiveCamera(34, width / Math.max(1, height), 0.05, 80);

    // Balanced 3-point botanical studio lighting
    this.setupLighting();

    // Smooth damped OrbitControls with gentle idle rotation
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.055;
    this.controls.enablePan = false;
    this.controls.rotateSpeed = 0.65;
    this.controls.zoomSpeed = 0.85;
    this.controls.minPolarAngle = Math.PI * 0.14;
    this.controls.maxPolarAngle = Math.PI * 0.86;
    this.controls.autoRotate = true;
    this.controls.autoRotateSpeed = 0.48;

    this.controls.addEventListener('start', this.handleInteractionStart);
    this.controls.addEventListener('end', this.handleInteractionEnd);

    this.handleResize();
    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.container);
    window.addEventListener('resize', this.handleResize);

    this.startLoop();
  }

  private setupLighting(): void {
    // 1. Warm Key Light (sculpts petal curves & folded labellum)
    const keyLight = new THREE.DirectionalLight('#fff2e0', 2.15);
    keyLight.position.set(-3.4, 4.2, 4.8);
    this.scene.add(keyLight);

    // 2. Cool Subtle Fill Light (keeps shadows luminous & botanical)
    const fillLight = new THREE.DirectionalLight('#c4daff', 0.78);
    fillLight.position.set(4.5, 0.8, 3.2);
    this.scene.add(fillLight);

    // 3. Gentle Warm Rim / Backlight (catches curled edges & subsurface translucency)
    const rimLight = new THREE.DirectionalLight('#ffe4c9', 1.55);
    rimLight.position.set(1.2, 3.0, -4.6);
    this.scene.add(rimLight);

    // Soft atmospheric studio bounce
    const hemiLight = new THREE.HemisphereLight('#dce4f7', '#1a1721', 0.52);
    this.scene.add(hemiLight);
  }

  private getViewportSize(): { width: number; height: number } {
    const rect = this.container.getBoundingClientRect();
    return {
      width: Math.max(1, rect.width || window.innerWidth),
      height: Math.max(1, rect.height || window.innerHeight),
    };
  }

  private isNarrowViewport(width: number, height: number): boolean {
    return width < 720 || width / Math.max(1, height) < 0.85;
  }

  /**
   * Shifts the perspective camera's projection window on narrow/mobile Studio viewports
   * so the flower or bouquet sits centered in the open canvas space above the bottom
   * control dock — staying centered even as the user zooms far in or out.
   */
  private applyViewportOffset(): void {
    const width = Math.max(1, this.viewportWidth);
    const height = Math.max(1, this.viewportHeight);

    if (this.viewerMode || !this.isNarrowViewport(width, height)) {
      this.camera.clearViewOffset();
      return;
    }

    let bottomOccupied = this.activeBouquet
      ? Math.min(200, height * 0.22)
      : Math.min(300, height * 0.34);

    if (typeof document !== 'undefined') {
      const dock = document.querySelector<HTMLElement>(
        '.studio-dock:not([hidden]), .bouquet-dock:not([hidden])'
      );
      if (dock) {
        const rect = dock.getBoundingClientRect();
        if (rect.height > 0 && rect.top < height) {
          bottomOccupied = Math.max(0, height - rect.top);
        }
      }
    }

    const topHeaderReserve = 52;
    // Open stage spans [topHeaderReserve .. height - bottomOccupied]; shift projection
    // center upward from height/2 to the midpoint of that open area.
    const shiftY = Math.max(0, Math.round((bottomOccupied - topHeaderReserve) * 0.5));
    if (shiftY > 2) {
      this.camera.setViewOffset(width, height, 0, shiftY, width, height);
    } else {
      this.camera.clearViewOffset();
    }
  }

  private readonly handleResize = (): void => {
    if (this.isDisposed) return;
    const { width, height } = this.getViewportSize();
    this.viewportWidth = width;
    this.viewportHeight = height;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.camera.aspect = width / height;
    this.applyViewportOffset();
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(this.dpr);
    this.renderer.setSize(width, height, false);
  };

  private readonly handleInteractionStart = (): void => {
    if (this.idleResumeTimer !== null) {
      window.clearTimeout(this.idleResumeTimer);
      this.idleResumeTimer = null;
    }
    this.controls.autoRotate = false;
  };

  private readonly handleInteractionEnd = (): void => {
    if (this.idleResumeTimer !== null) {
      window.clearTimeout(this.idleResumeTimer);
    }
    this.idleResumeTimer = window.setTimeout(() => {
      if (!this.isDisposed) {
        this.controls.autoRotate = true;
      }
      this.idleResumeTimer = null;
    }, 2600);
  };

  /**
   * Automatically frames the camera for a given species or bouquet, accounting for
   * Studio Mode bottom dock offset vs centered Viewer Mode.
   */
  frameSpecies(
    framing: CameraFraming,
    options: { preserveOrbitAngle?: boolean; preserveDistance?: boolean } = {}
  ): void {
    const { preserveOrbitAngle = false, preserveDistance = false } = options;
    const { width, height } = this.getViewportSize();
    const aspect = width / Math.max(1, height);
    const isNarrow = this.isNarrowViewport(width, height);
    // Scale distance smoothly with portrait aspect ratio so wide blooms (Sunflower,
    // Stargazer) keep clean left/right margins on narrow phones without clipping
    const distScale = isNarrow
      ? Math.min(1.62, Math.max(1.24, 0.78 / Math.max(0.42, aspect)))
      : 1.0;

    const minDistance = Math.min(2.2, framing.minDistance);
    const maxDistance = Math.max(14.5, framing.maxDistance) * distScale;

    const offset = this.camera.position.clone().sub(this.controls.target);
    const currentLen = offset.length();

    let distance = framing.distance * distScale;
    if (preserveDistance && currentLen > 1e-4) {
      distance = Math.max(minDistance, Math.min(maxDistance, currentLen));
    }

    // On narrow/mobile Studio viewports, camera.setViewOffset() centers the bloom
    // zoom-invariantly in the open space above the bottom dock, so target the true
    // bloom center (viewerTargetY) for balanced orbit and zoom behavior.
    const targetY =
      this.viewerMode || isNarrow ? framing.viewerTargetY : framing.studioTargetY;

    let azimuth = framing.azimuth;
    let elevation = framing.elevation;
    if (preserveOrbitAngle && currentLen > 1e-4) {
      azimuth = Math.atan2(offset.x, offset.z);
      elevation = Math.asin(Math.max(-0.85, Math.min(0.85, offset.y / currentLen)));
    }

    this.controls.minDistance = minDistance;
    this.controls.maxDistance = maxDistance;
    this.controls.target.set(0, targetY, 0);

    const cosElev = Math.cos(elevation);
    const x = Math.sin(azimuth) * cosElev * distance;
    const y = targetY + Math.sin(elevation) * distance;
    const z = Math.cos(azimuth) * cosElev * distance;

    this.camera.position.set(x, y, z);
    this.applyViewportOffset();
    this.controls.update();

    // Re-measure dock height on the next frame in case the dock just toggled visibility
    if (isNarrow && !this.viewerMode && typeof window !== 'undefined') {
      window.requestAnimationFrame(() => {
        if (!this.isDisposed) {
          this.applyViewportOffset();
        }
      });
    }
  }

  /**
   * Disposes any active BouquetAssembly (and attached letter sequence) currently mounted.
   */
  clearBouquet(): void {
    if (this.activeLetter) {
      this.activeLetter.dispose();
      this.activeLetter = null;
      this.controls.enabled = true;
    }
    if (this.activeBouquet) {
      this.activeBouquet.dispose();
      this.activeBouquet = null;
    }
  }

  /**
   * Disposes any active single-flower SpeciesInstance currently mounted on the stage.
   */
  clearSingleFlower(): void {
    if (this.activeInstance) {
      this.activeInstance.dispose();
      this.activeInstance = null;
      this.activeSpeciesId = null;
    }
  }

  /**
   * Synchronizes the active flower to the given species, parameters, and seed.
   * - Same species: updates the live SpeciesInstance in-place (zero shader recompiles,
   *   zero material/VBO teardown).
   * - Species switch: explicitly disposes the previous SpeciesInstance before mounting the new one,
   *   preserving the user's current zoom level and orbit angle across species switches.
   */
  syncFlower(
    species: SpeciesDefinition,
    params: ParameterValues,
    seed: number,
    reframeCamera = false
  ): void {
    this.clearBouquet();

    const wasSingleFlower = this.activeInstance !== null;

    if (this.activeInstance && this.activeSpeciesId === species.id) {
      this.activeInstance.update(params, seed);
      if (reframeCamera) {
        this.frameSpecies(species.camera, {
          preserveOrbitAngle: false,
          preserveDistance: wasSingleFlower,
        });
      }
      return;
    }

    this.clearSingleFlower();

    const nextInstance = species.createInstance(params, seed);
    this.activeInstance = nextInstance;
    this.activeSpeciesId = species.id;
    this.scene.add(nextInstance.group);
    this.frameSpecies(species.camera, {
      preserveOrbitAngle: false,
      preserveDistance: wasSingleFlower,
    });
  }

  /**
   * Mounts a BouquetAssembly onto the stage, disposing any single flower or previous
   * bouquet first so WebGL memory never leaks.
   */
  mountBouquet(bouquet: BouquetAssembly, centeredShowcase = false): void {
    this.clearSingleFlower();
    if (this.activeLetter) {
      this.activeLetter.dispose();
      this.activeLetter = null;
      this.controls.enabled = true;
    }
    if (this.activeBouquet && this.activeBouquet !== bouquet) {
      this.activeBouquet.dispose();
    }
    this.activeBouquet = bouquet;
    if (bouquet.group.parent !== this.scene) {
      this.scene.add(bouquet.group);
    }
    this.frameBouquet(centeredShowcase, false);
  }

  /**
   * Mounts a shared Viewer Mode bouquet fronted by the interactive sealed letter
   * -> wax heart break -> stationery typewriter -> particle dissolve reveal.
   */
  mountBouquetWithLetter(
    bouquet: BouquetAssembly,
    letterText: string,
    overlayHost: HTMLElement
  ): void {
    this.mountBouquet(bouquet, true);
    this.controls.enabled = false;
    this.controls.autoRotate = false;

    this.activeLetter = new BouquetLetterExperience({
      scene: this.scene,
      camera: this.camera,
      renderer: this.renderer,
      overlayHost,
      bouquet,
      letterText,
      filterId: this.getActiveFilter().id,
      prewarmRender: () => {
        const activeFilter = this.filters[this.activeFilterIndex];
        const cameraDistance = this.camera.position.distanceTo(this.controls.target);
        activeFilter.render(
          this.renderer,
          this.scene,
          this.camera,
          this.viewportWidth,
          this.viewportHeight,
          this.dpr,
          cameraDistance
        );
      },
      onComplete: () => {
        this.activeLetter = null;
        if (!this.isDisposed) {
          this.controls.enabled = true;
          this.controls.autoRotate = true;
        }
      },
    });
  }

  /**
   * Updates camera framing to keep the active bouquet cleanly balanced on screen.
   */
  frameBouquet(centeredShowcase = false, preserveOrbitAngle = true): void {
    if (!this.activeBouquet) return;
    const framing = this.activeBouquet.computeCameraFraming(
      this.viewerMode || centeredShowcase
    );
    this.frameSpecies(framing, { preserveOrbitAngle });
  }

  getActiveFilter(): StudioFilter {
    return this.filters[this.activeFilterIndex];
  }

  /**
   * Activates a registered visual filter by its stable ID (e.g. 'normal', 'ascii').
   * Falls back cleanly to 'normal' (index 0) if the ID is unknown.
   */
  setFilterById(filterId: string): StudioFilter {
    const idx = this.filters.findIndex((f) => f.id === filterId);
    this.activeFilterIndex = idx >= 0 ? idx : 0;
    return this.filters[this.activeFilterIndex];
  }

  /**
   * Advances to the next registered visual filter, wrapping back to 'normal'
   * after the last filter.
   */
  cycleFilter(): StudioFilter {
    this.activeFilterIndex = getNextFilterIndex(
      this.activeFilterIndex,
      this.filters.length
    );
    return this.filters[this.activeFilterIndex];
  }

  private startLoop(): void {
    const tick = (nowMs: number) => {
      if (this.isDisposed) return;
      this.animFrameId = window.requestAnimationFrame(tick);
      const nowSec = nowMs * 0.001;
      if (this.activeLetter) {
        this.activeLetter.update(nowSec, this.viewportWidth, this.viewportHeight, this.dpr);
      } else {
        if (this.activeBouquet) {
          this.activeBouquet.updatePreviewAnimation(nowSec);
        }
        this.controls.update();
      }
      const activeFilter = this.filters[this.activeFilterIndex];
      const cameraDistance = this.camera.position.distanceTo(this.controls.target);
      activeFilter.render(
        this.renderer,
        this.scene,
        this.camera,
        this.viewportWidth,
        this.viewportHeight,
        this.dpr,
        cameraDistance
      );
    };
    this.animFrameId = window.requestAnimationFrame(tick);
  }

  getRendererMemoryInfo(): { geometries: number; textures: number; programs: number } {
    return {
      geometries: this.renderer.info.memory.geometries,
      textures: this.renderer.info.memory.textures,
      programs: this.renderer.info.programs?.length ?? 0,
    };
  }

  dispose(): void {
    this.isDisposed = true;
    if (this.animFrameId !== null) {
      window.cancelAnimationFrame(this.animFrameId);
      this.animFrameId = null;
    }
    if (this.idleResumeTimer !== null) {
      window.clearTimeout(this.idleResumeTimer);
      this.idleResumeTimer = null;
    }
    this.resizeObserver.disconnect();
    window.removeEventListener('resize', this.handleResize);
    this.controls.removeEventListener('start', this.handleInteractionStart);
    this.controls.removeEventListener('end', this.handleInteractionEnd);
    this.controls.dispose();

    this.clearSingleFlower();
    this.clearBouquet();

    for (const filter of this.filters) {
      filter.dispose?.();
    }

    this.scene.environment = null;
    this.envTexture.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
