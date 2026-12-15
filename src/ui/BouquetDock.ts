import { MAX_BOUQUET_FLOWERS } from '../engine/bouquet/layout';
import { getSpeciesById, SPECIES_LIST } from '../engine/registry';
import type { FlowerState, SpeciesId } from '../engine/types';
import { parseFlowerFromUserInput } from '../utils/share';
import { createSpeciesLineartIcon } from './speciesIcons';

export interface BouquetDockCallbacks {
  onPickSpecies: (speciesId: SpeciesId) => void;
  onPasteFlower: (state: FlowerState) => void;
  onClearStaged: () => void;
  onAdd: () => void;
  onFinish: () => void;
  onShareBouquet: () => Promise<boolean>;
  onNewBouquet: () => void;
}

export interface BouquetDockViewState {
  committedCount: number;
  stagedSpecies: SpeciesId | null;
  stagedSource: 'species' | 'url' | null;
  isFinished: boolean;
}

/**
 * Bottom-anchored Bouquet Builder & Showcase dock.
 *
 * Builder layout (strictly top-to-bottom per spec):
 * 1. Common horizontal container holding 6 round clear-background lineart species icon buttons
 * 2. Optional URL bar to paste a shared flower link (?f=...)
 * 3. Two buttons: Add (left) and Finish (right)
 *
 * Once Finish is clicked (irreversible), collapses cleanly into a minimal Share / New Bouquet bar.
 */
export class BouquetDock {
  readonly element: HTMLElement;

  private readonly builderView: HTMLElement;
  private readonly finishedView: HTMLElement;
  private readonly iconButtons = new Map<SpeciesId, HTMLButtonElement>();
  private readonly urlInput: HTMLInputElement;
  private readonly urlStatus: HTMLElement;
  private readonly addBtn: HTMLButtonElement;
  private readonly finishBtn: HTMLButtonElement;
  private readonly shareBtn: HTMLButtonElement;
  private readonly finishedMeta: HTMLElement;

  private readonly callbacks: BouquetDockCallbacks;
  private shareFeedbackTimer: number | null = null;
  private viewState: BouquetDockViewState = {
    committedCount: 0,
    stagedSpecies: null,
    stagedSource: null,
    isFinished: false,
  };

  constructor(callbacks: BouquetDockCallbacks) {
    this.callbacks = callbacks;

    this.element = document.createElement('aside');
    this.element.className = 'bouquet-dock';
    this.element.setAttribute('aria-label', 'Bouquet builder controls');

    // === BUILDER VIEW ===
    this.builderView = document.createElement('div');
    this.builderView.className = 'bouquet-builder';

    // 1. Common horizontal container with 6 round clear-background lineart species buttons
    const iconsContainer = document.createElement('div');
    iconsContainer.className = 'bouquet-icons-bar';
    iconsContainer.setAttribute('role', 'group');
    iconsContainer.setAttribute('aria-label', 'Generate a flower by species');

    for (const species of SPECIES_LIST) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'bouquet-icon-btn';
      btn.dataset.species = species.id;
      btn.title = `Generate ${species.name}`;
      btn.setAttribute('aria-label', `Generate ${species.name}`);
      btn.appendChild(createSpeciesLineartIcon(species.id));

      btn.addEventListener('click', () => {
        if (this.viewState.isFinished || this.viewState.committedCount >= MAX_BOUQUET_FLOWERS) {
          return;
        }
        this.clearUrlField();
        this.callbacks.onPickSpecies(species.id);
      });

      this.iconButtons.set(species.id, btn);
      iconsContainer.appendChild(btn);
    }

    // 2. URL bar beneath the icon container for pasting shared flower links
    const urlWrap = document.createElement('div');
    urlWrap.className = 'bouquet-url-wrap';

    this.urlInput = document.createElement('input');
    this.urlInput.type = 'text';
    this.urlInput.className = 'bouquet-url-input';
    this.urlInput.placeholder = 'Paste flower link (?f=...)';
    this.urlInput.autocomplete = 'off';
    this.urlInput.spellcheck = false;
    this.urlInput.setAttribute('aria-label', 'Paste a shared flower URL');

    this.urlStatus = document.createElement('span');
    this.urlStatus.className = 'bouquet-url-status';
    this.urlStatus.setAttribute('aria-live', 'polite');

    this.urlInput.addEventListener('input', () => this.handleUrlInput());
    this.urlInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !this.addBtn.disabled) {
        e.preventDefault();
        this.callbacks.onAdd();
      }
    });

    urlWrap.append(this.urlInput, this.urlStatus);

    // 3. Action row beneath URL bar: Add (left) and Finish (right)
    const actionsRow = document.createElement('div');
    actionsRow.className = 'bouquet-actions';

    this.addBtn = document.createElement('button');
    this.addBtn.type = 'button';
    this.addBtn.className = 'bouquet-btn bouquet-btn-add';
    this.addBtn.textContent = 'ADD';
    this.addBtn.addEventListener('click', () => {
      if (!this.addBtn.disabled) {
        this.callbacks.onAdd();
      }
    });

    this.finishBtn = document.createElement('button');
    this.finishBtn.type = 'button';
    this.finishBtn.className = 'bouquet-btn bouquet-btn-finish';
    this.finishBtn.textContent = 'FINISH';
    this.finishBtn.addEventListener('click', () => {
      if (!this.finishBtn.disabled) {
        this.callbacks.onFinish();
      }
    });

    actionsRow.append(this.addBtn, this.finishBtn);
    this.builderView.append(iconsContainer, urlWrap, actionsRow);

    // === FINISHED SHOWCASE VIEW ===
    this.finishedView = document.createElement('div');
    this.finishedView.className = 'bouquet-finished';
    this.finishedView.hidden = true;

    this.finishedMeta = document.createElement('span');
    this.finishedMeta.className = 'bouquet-finished-meta';

    const finishedActions = document.createElement('div');
    finishedActions.className = 'bouquet-finished-actions';

    this.shareBtn = document.createElement('button');
    this.shareBtn.type = 'button';
    this.shareBtn.className = 'action-btn is-primary-action';
    this.shareBtn.textContent = 'SHARE';
    this.shareBtn.addEventListener('click', async () => {
      const ok = await this.callbacks.onShareBouquet();
      this.showShareFeedback(ok ? 'COPIED' : 'LINK READY');
    });

    const newBtn = document.createElement('button');
    newBtn.type = 'button';
    newBtn.className = 'action-btn';
    newBtn.textContent = 'NEW BOUQUET';
    newBtn.addEventListener('click', () => {
      this.clearUrlField();
      this.callbacks.onNewBouquet();
    });

    finishedActions.append(this.shareBtn, newBtn);
    this.finishedView.append(this.finishedMeta, finishedActions);

    this.element.append(this.builderView, this.finishedView);
    this.sync(this.viewState);
  }

  setVisible(visible: boolean): void {
    this.element.hidden = !visible;
  }

  clearUrlField(): void {
    this.urlInput.value = '';
    this.urlInput.classList.remove('is-valid', 'is-invalid');
    this.urlStatus.textContent = '';
    this.urlStatus.classList.remove('is-valid', 'is-invalid');
  }

  sync(next: BouquetDockViewState): void {
    this.viewState = next;
    const isFull = next.committedCount >= MAX_BOUQUET_FLOWERS;

    this.builderView.hidden = next.isFinished;
    this.finishedView.hidden = !next.isFinished;
    this.element.classList.toggle('is-finished', next.isFinished);

    if (next.isFinished) {
      const noun = next.committedCount === 1 ? 'flower' : 'flowers';
      this.finishedMeta.textContent = `${next.committedCount} ${noun}`;
      return;
    }

    // Highlight active staged species icon & lock when bouquet hits capacity
    for (const [speciesId, btn] of this.iconButtons) {
      const isActive = next.stagedSpecies === speciesId;
      btn.classList.toggle('is-active', isActive);
      btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
      btn.disabled = isFull;
    }

    this.urlInput.disabled = isFull;
    if (isFull) {
      this.urlInput.placeholder = `Bouquet full (${MAX_BOUQUET_FLOWERS}/${MAX_BOUQUET_FLOWERS})`;
    } else {
      this.urlInput.placeholder = 'Paste flower link (?f=...)';
    }

    // Add is enabled strictly when a flower is currently staged and bouquet isn't full
    this.addBtn.disabled = next.stagedSpecies === null || isFull;

    // Finish is enabled once at least 1 flower has been permanently added
    this.finishBtn.disabled = next.committedCount === 0;
    this.finishBtn.textContent =
      next.committedCount > 0 ? `FINISH (${next.committedCount})` : 'FINISH';
  }

  private handleUrlInput(): void {
    const raw = this.urlInput.value.trim();

    if (!raw) {
      this.urlInput.classList.remove('is-valid', 'is-invalid');
      this.urlStatus.textContent = '';
      this.urlStatus.classList.remove('is-valid', 'is-invalid');
      if (this.viewState.stagedSource === 'url') {
        this.callbacks.onClearStaged();
      }
      return;
    }

    const decoded = parseFlowerFromUserInput(raw);
    if (!decoded) {
      this.urlInput.classList.remove('is-valid');
      this.urlInput.classList.add('is-invalid');
      this.urlStatus.textContent = 'Invalid link';
      this.urlStatus.classList.remove('is-valid');
      this.urlStatus.classList.add('is-invalid');
      if (this.viewState.stagedSource === 'url') {
        this.callbacks.onClearStaged();
      }
      return;
    }

    const species = getSpeciesById(decoded.species);
    this.urlInput.classList.remove('is-invalid');
    this.urlInput.classList.add('is-valid');
    this.urlStatus.textContent = species ? species.name : 'Loaded';
    this.urlStatus.classList.remove('is-invalid');
    this.urlStatus.classList.add('is-valid');

    this.callbacks.onPasteFlower(decoded);
  }

  private showShareFeedback(label: string): void {
    if (this.shareFeedbackTimer !== null) {
      window.clearTimeout(this.shareFeedbackTimer);
    }
    this.shareBtn.textContent = label;
    this.shareBtn.classList.add('is-copied');
    this.shareFeedbackTimer = window.setTimeout(() => {
      this.shareBtn.textContent = 'SHARE';
      this.shareBtn.classList.remove('is-copied');
      this.shareFeedbackTimer = null;
    }, 1800);
  }

  dispose(): void {
    if (this.shareFeedbackTimer !== null) {
      window.clearTimeout(this.shareFeedbackTimer);
    }
    this.element.remove();
  }
}
