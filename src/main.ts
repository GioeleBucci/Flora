import './styles/main.css';
import { BouquetAssembly } from './engine/bouquet/BouquetAssembly';
import {
  DEFAULT_SPECIES_ID,
  getDefaultParams,
  getSpeciesById,
} from './engine/registry';
import type { FlowerState, SpeciesDefinition, SpeciesId } from './engine/types';
import { StudioScene } from './scene/StudioScene';
import { BouquetDock } from './ui/BouquetDock';
import { ControlDock } from './ui/ControlDock';
import { FilterToggle } from './ui/FilterToggle';
import { ModeToggle, type AppMode } from './ui/ModeToggle';
import {
  buildBouquetShareUrl,
  buildShareUrl,
  copyTextToClipboard,
  decodeBouquetPayloadFromSearch,
  decodeFlowerPayloadFromSearch,
} from './utils/share';

const DEFAULT_SEED = 4207;

function createRandomSeed(): number {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    return buf[0] || 1;
  }
  return Math.floor(Math.random() * 0xffffffff) >>> 0 || 1;
}

/**
 * Shared random flower generator used identically by BOTH Single Flower Studio's
 * Randomize action and Bouquet Mode's species icon buttons — guaranteeing exact
 * generation parity (no more and no fewer possibilities).
 */
export function generateRandomFlowerForSpecies(species: SpeciesDefinition): FlowerState {
  const seed = createRandomSeed();
  const params = species.randomizeParams
    ? species.randomizeParams(seed)
    : getDefaultParams(species);
  return {
    species: species.id,
    seed,
    params,
  };
}

function bootstrap(): void {
  const appRoot = document.getElementById('app');
  const stageEl = document.getElementById('canvas-stage');
  if (!appRoot || !stageEl) {
    throw new Error('Missing required #app or #canvas-stage mount elements');
  }

  // Detect shared ?b= (Bouquet Viewer Mode) or ?f= (Single Flower Viewer Mode);
  // gracefully fall back to Studio Mode if missing or corrupted.
  const sharedBouquet = decodeBouquetPayloadFromSearch(window.location.search);
  const sharedFlower = sharedBouquet
    ? null
    : decodeFlowerPayloadFromSearch(window.location.search);
  const viewerMode = sharedBouquet !== null || sharedFlower !== null;

  if (viewerMode) {
    document.body.classList.add('viewer-mode');
  }

  const studio = new StudioScene({
    container: stageEl,
    viewerMode,
  });

  // === BOUQUET VIEWER MODE (?b=...) ===
  if (sharedBouquet) {
    studio.setFilterById(sharedBouquet.filterId);
    const bouquet = new BouquetAssembly();
    for (const flowerState of sharedBouquet.flowers) {
      bouquet.addCommittedFlower(flowerState);
    }
    if (sharedBouquet.letter) {
      studio.mountBouquetWithLetter(bouquet, sharedBouquet.letter, appRoot);
    } else {
      studio.mountBouquet(bouquet, true);
    }
    return;
  }

  // === SINGLE FLOWER VIEWER MODE (?f=...) OR STUDIO MODE ===
  if (sharedFlower) {
    studio.setFilterById(sharedFlower.filterId);
  }

  const initialSpecies = getSpeciesById(
    sharedFlower?.flower.species ?? DEFAULT_SPECIES_ID
  ) as SpeciesDefinition;

  let singleState: FlowerState = sharedFlower?.flower ?? {
    species: initialSpecies.id,
    seed: DEFAULT_SEED,
    params: getDefaultParams(initialSpecies),
  };

  // Coalesce rapid slider updates to at most one in-place update per animation frame
  let pendingUpdateFrame: number | null = null;

  const syncFlowerNow = (reframeCamera = false): void => {
    const species = getSpeciesById(singleState.species);
    if (!species || !species.implemented) return;
    studio.syncFlower(species, singleState.params, singleState.seed, reframeCamera);
  };

  const scheduleUpdate = (): void => {
    if (pendingUpdateFrame !== null) return;
    pendingUpdateFrame = window.requestAnimationFrame(() => {
      pendingUpdateFrame = null;
      syncFlowerNow(false);
    });
  };

  // Render initial single flower and frame camera
  syncFlowerNow(true);

  // Viewer Mode hides all chrome completely
  if (viewerMode) {
    return;
  }

  // === INTERACTIVE STUDIO + BOUQUET MODE STATE ===
  let activeMode: AppMode = 'single';
  let bouquetAssembly: BouquetAssembly | null = null;
  let savedBouquetFlowers: FlowerState[] = [];
  let bouquetFinished = false;
  let bouquetLetter = '';
  let stagedSource: 'species' | 'url' | null = null;

  const syncBouquetDock = (): void => {
    const committedCount = bouquetAssembly
      ? bouquetAssembly.getCommittedCount()
      : savedBouquetFlowers.length;
    const staged = bouquetAssembly ? bouquetAssembly.getStagedState() : null;
    bouquetDock.sync({
      committedCount,
      stagedSpecies: staged ? staged.species : null,
      stagedSource: staged ? stagedSource : null,
      isFinished: bouquetFinished,
      letter: bouquetLetter,
    });
  };

  const enterSingleMode = (): void => {
    if (activeMode === 'single') return;
    activeMode = 'single';

    // Preserve committed bouquet recipe in memory (so users can craft a custom flower
    // in Single Mode and bring its link back), while freeing bouquet WebGL buffers cleanly.
    if (bouquetAssembly) {
      savedBouquetFlowers = bouquetAssembly.getCommittedStates();
      studio.clearBouquet();
      bouquetAssembly = null;
    }
    stagedSource = null;

    modeToggle.setActiveMode('single');
    bouquetDock.setVisible(false);
    controlDock.element.hidden = false;
    syncFlowerNow(true);
  };

  const enterBouquetMode = (): void => {
    if (activeMode === 'bouquet') return;
    activeMode = 'bouquet';

    if (pendingUpdateFrame !== null) {
      window.cancelAnimationFrame(pendingUpdateFrame);
      pendingUpdateFrame = null;
    }

    modeToggle.setActiveMode('bouquet');
    controlDock.element.hidden = true;
    bouquetDock.setVisible(true);
    bouquetDock.clearUrlField();
    stagedSource = null;

    // Build bouquet from saved committed flowers (starts 100% empty on first entry)
    bouquetAssembly = new BouquetAssembly();
    for (const flowerState of savedBouquetFlowers) {
      bouquetAssembly.addCommittedFlower(flowerState);
    }
    studio.mountBouquet(bouquetAssembly, bouquetFinished);
    syncBouquetDock();
  };

  const controlDock = new ControlDock({
    onSelectSpecies: (speciesId: SpeciesId) => {
      const nextSpecies = getSpeciesById(speciesId);
      if (!nextSpecies || !nextSpecies.implemented) return;
      singleState = {
        species: nextSpecies.id,
        seed: DEFAULT_SEED,
        params: getDefaultParams(nextSpecies),
      };
      controlDock.sync(nextSpecies, singleState);
      syncFlowerNow(true);
    },
    onChangeParam: (key: string, value: number) => {
      singleState = {
        ...singleState,
        params: {
          ...singleState.params,
          [key]: value,
        },
      };
      scheduleUpdate();
    },
    onRandomize: () => {
      const species = getSpeciesById(singleState.species);
      if (!species || !species.implemented) return;
      singleState = generateRandomFlowerForSpecies(species);
      controlDock.sync(species, singleState);
      syncFlowerNow(false);
    },
    onReset: () => {
      const species = getSpeciesById(singleState.species);
      if (!species || !species.implemented) return;
      singleState = {
        species: species.id,
        seed: DEFAULT_SEED,
        params: getDefaultParams(species),
      };
      controlDock.sync(species, singleState);
      syncFlowerNow(false);
    },
    onShare: async () => {
      const url = buildShareUrl(
        singleState,
        window.location.href,
        studio.getActiveFilter().id
      );
      return copyTextToClipboard(url);
    },
  });

  controlDock.sync(initialSpecies, singleState);
  appRoot.appendChild(controlDock.element);

  const bouquetDock = new BouquetDock({
    onPickSpecies: (speciesId: SpeciesId) => {
      if (!bouquetAssembly || bouquetFinished) return;
      const species = getSpeciesById(speciesId);
      if (!species || !species.implemented) return;

      const candidate = generateRandomFlowerForSpecies(species);
      if (bouquetAssembly.setStagedFlower(candidate)) {
        stagedSource = 'species';
        syncBouquetDock();
      }
    },
    onPasteFlower: (flowerState: FlowerState) => {
      if (!bouquetAssembly || bouquetFinished) return;
      if (bouquetAssembly.setStagedFlower(flowerState)) {
        stagedSource = 'url';
        syncBouquetDock();
      }
    },
    onClearStaged: () => {
      if (!bouquetAssembly || bouquetFinished) return;
      bouquetAssembly.clearStagedFlower();
      stagedSource = null;
      syncBouquetDock();
    },
    onAdd: () => {
      if (!bouquetAssembly || bouquetFinished) return;
      if (bouquetAssembly.commitStagedFlower()) {
        savedBouquetFlowers = bouquetAssembly.getCommittedStates();
        stagedSource = null;
        bouquetDock.clearUrlField();
        syncBouquetDock();
      }
    },
    onFinish: () => {
      if (!bouquetAssembly || bouquetFinished) return;
      if (bouquetAssembly.getCommittedCount() === 0) return;

      // Discard any uncommitted staged preview and lock the bouquet permanently
      bouquetAssembly.clearStagedFlower();
      stagedSource = null;
      bouquetDock.clearUrlField();
      savedBouquetFlowers = bouquetAssembly.getCommittedStates();
      bouquetFinished = true;

      syncBouquetDock();
    },
    onSaveLetter: (letter: string) => {
      bouquetLetter = letter;
      syncBouquetDock();
    },
    onShareBouquet: async () => {
      const flowers = bouquetAssembly
        ? bouquetAssembly.getCommittedStates()
        : savedBouquetFlowers;
      if (flowers.length === 0) return false;
      const url = buildBouquetShareUrl(
        flowers,
        window.location.href,
        studio.getActiveFilter().id,
        bouquetLetter
      );
      return copyTextToClipboard(url);
    },
    onNewBouquet: () => {
      if (!bouquetAssembly) return;
      bouquetAssembly.clearAll();
      savedBouquetFlowers = [];
      bouquetFinished = false;
      bouquetLetter = '';
      stagedSource = null;
      bouquetDock.clearUrlField();
      studio.frameBouquet(false, false);
      syncBouquetDock();
    },
  });

  bouquetDock.setVisible(false);
  appRoot.appendChild(bouquetDock.element);
  appRoot.appendChild(bouquetDock.modalElement);

  const modeToggle = new ModeToggle(activeMode, {
    onSelectMode: (mode: AppMode) => {
      if (mode === 'single') {
        enterSingleMode();
      } else {
        enterBouquetMode();
      }
    },
  });
  appRoot.appendChild(modeToggle.element);

  const filterToggle = new FilterToggle(studio.getActiveFilter().label, {
    onCycle: () => studio.cycleFilter().label,
  });
  appRoot.appendChild(filterToggle.element);
}

bootstrap();
