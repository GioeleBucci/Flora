import { MAX_BOUQUET_FLOWERS } from '../engine/bouquet/layout';
import { getSpeciesById, SPECIES_LIST } from '../engine/registry';
import type { FlowerState, SpeciesId } from '../engine/types';
import {
  MAX_BOUQUET_LETTER_LENGTH,
  normalizeBouquetLetter,
  parseFlowerFromUserInput,
} from '../utils/share';
import { createSpeciesLineartIcon } from './speciesIcons';

export interface BouquetDockCallbacks {
  onPickSpecies: (speciesId: SpeciesId) => void;
  onPasteFlower: (state: FlowerState) => void;
  onClearStaged: () => void;
  onAdd: () => void;
  onFinish: () => void;
  onSaveLetter: (letter: string) => void;
  onShareBouquet: () => Promise<boolean>;
  onNewBouquet: () => void;
}

export interface BouquetDockViewState {
  committedCount: number;
  stagedSpecies: SpeciesId | null;
  stagedSource: 'species' | 'url' | null;
  isFinished: boolean;
  letter: string;
}

function createLetterIconSvg(): SVGSVGElement {
  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '16');
  svg.setAttribute('height', '16');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.5');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('bouquet-letter-svg');
  svg.innerHTML = `
    <rect x="2.75" y="5.25" width="18.5" height="13.5" rx="1.8" />
    <path d="M3.4 6.2 L12 12.6 L20.6 6.2" />
  `;
  return svg;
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
  /** Fullscreen modal mounted outside the transformed dock container */
  readonly modalElement: HTMLElement;

  private readonly builderView: HTMLElement;
  private readonly finishedView: HTMLElement;
  private readonly iconButtons = new Map<SpeciesId, HTMLButtonElement>();
  private readonly urlInput: HTMLInputElement;
  private readonly urlStatus: HTMLElement;
  private readonly addBtn: HTMLButtonElement;
  private readonly finishBtn: HTMLButtonElement;
  private readonly letterBtn: HTMLButtonElement;
  private readonly shareBtn: HTMLButtonElement;
  private readonly letterTextarea: HTMLTextAreaElement;
  private readonly letterCount: HTMLElement;

  private readonly callbacks: BouquetDockCallbacks;
  private shareFeedbackTimer: number | null = null;
  private viewState: BouquetDockViewState = {
    committedCount: 0,
    stagedSpecies: null,
    stagedSource: null,
    isFinished: false,
    letter: '',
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

    const finishedActions = document.createElement('div');
    finishedActions.className = 'bouquet-finished-actions';

    this.letterBtn = document.createElement('button');
    this.letterBtn.type = 'button';
    this.letterBtn.className = 'bouquet-letter-btn';
    this.letterBtn.title = 'Add a letter note';
    this.letterBtn.setAttribute('aria-label', 'Add a letter note');
    this.letterBtn.appendChild(createLetterIconSvg());

    const letterDot = document.createElement('span');
    letterDot.className = 'bouquet-letter-dot';
    letterDot.setAttribute('aria-hidden', 'true');
    this.letterBtn.appendChild(letterDot);

    this.letterBtn.addEventListener('click', () => {
      if (!this.viewState.isFinished) return;
      this.openLetterModal();
    });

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
      this.closeLetterModal();
      this.clearUrlField();
      this.callbacks.onNewBouquet();
    });

    finishedActions.append(this.letterBtn, this.shareBtn, newBtn);
    this.finishedView.append(finishedActions);

    this.element.append(this.builderView, this.finishedView);

    // === MINIMAL LETTER COMPOSER MODAL ===
    this.modalElement = document.createElement('div');
    this.modalElement.className = 'letter-modal';
    this.modalElement.hidden = true;
    this.modalElement.setAttribute('role', 'dialog');
    this.modalElement.setAttribute('aria-modal', 'true');
    this.modalElement.setAttribute('aria-label', 'Bouquet letter note');

    const modalCard = document.createElement('div');
    modalCard.className = 'letter-modal-card';

    const modalHeader = document.createElement('div');
    modalHeader.className = 'letter-modal-header';

    const modalTitle = document.createElement('span');
    modalTitle.className = 'letter-modal-title';
    modalTitle.textContent = 'LETTER';

    this.letterCount = document.createElement('span');
    this.letterCount.className = 'letter-modal-count';
    this.letterCount.textContent = `0 / ${MAX_BOUQUET_LETTER_LENGTH}`;

    modalHeader.append(modalTitle, this.letterCount);

    this.letterTextarea = document.createElement('textarea');
    this.letterTextarea.className = 'letter-modal-textarea';
    this.letterTextarea.rows = 5;
    this.letterTextarea.maxLength = MAX_BOUQUET_LETTER_LENGTH;
    this.letterTextarea.placeholder = 'Write a short note...';
    this.letterTextarea.setAttribute('aria-label', 'Letter message');
    this.letterTextarea.addEventListener('input', () => this.updateLetterCount());
    this.letterTextarea.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        this.closeLetterModal();
      } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        this.commitLetterModal();
      }
    });

    const modalActions = document.createElement('div');
    modalActions.className = 'letter-modal-actions';

    const discardBtn = document.createElement('button');
    discardBtn.type = 'button';
    discardBtn.className = 'bouquet-btn letter-modal-discard';
    discardBtn.textContent = 'DISCARD';
    discardBtn.addEventListener('click', () => this.closeLetterModal());

    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'bouquet-btn bouquet-btn-finish letter-modal-save';
    saveBtn.textContent = 'SAVE';
    saveBtn.addEventListener('click', () => this.commitLetterModal());

    modalActions.append(discardBtn, saveBtn);
    modalCard.append(modalHeader, this.letterTextarea, modalActions);
    this.modalElement.appendChild(modalCard);

    this.modalElement.addEventListener('click', (e) => {
      if (e.target === this.modalElement) {
        this.closeLetterModal();
      }
    });

    this.sync(this.viewState);
  }

  setVisible(visible: boolean): void {
    this.element.hidden = !visible;
    if (!visible) {
      this.closeLetterModal();
    }
  }

  openLetterModal(): void {
    this.letterTextarea.value = this.viewState.letter;
    this.updateLetterCount();
    this.modalElement.hidden = false;
    window.requestAnimationFrame(() => {
      this.letterTextarea.focus();
      const end = this.letterTextarea.value.length;
      this.letterTextarea.setSelectionRange(end, end);
    });
  }

  closeLetterModal(): void {
    this.modalElement.hidden = true;
  }

  private commitLetterModal(): void {
    const normalized = normalizeBouquetLetter(this.letterTextarea.value);
    this.closeLetterModal();
    this.callbacks.onSaveLetter(normalized);
  }

  private updateLetterCount(): void {
    const count = Array.from(this.letterTextarea.value).length;
    this.letterCount.textContent = `${count} / ${MAX_BOUQUET_LETTER_LENGTH}`;
    this.letterCount.classList.toggle('is-near-limit', count >= MAX_BOUQUET_LETTER_LENGTH - 20);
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
      const hasLetter = next.letter.length > 0;
      this.letterBtn.classList.toggle('is-has-letter', hasLetter);
      this.letterBtn.title = hasLetter ? 'Edit letter note' : 'Add a letter note';
      this.letterBtn.setAttribute(
        'aria-label',
        hasLetter ? 'Edit letter note' : 'Add a letter note'
      );
      return;
    }

    this.closeLetterModal();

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
    this.modalElement.remove();
    this.element.remove();
  }
}
