export type AppMode = 'single' | 'bouquet';

export interface ModeToggleCallbacks {
  onSelectMode: (mode: AppMode) => void;
}

/**
 * Minimal top-left segmented pill (`single` · `bouquet`) mirroring the top-right
 * filter pill. Hidden automatically in Viewer Mode.
 */
export class ModeToggle {
  readonly element: HTMLDivElement;
  private readonly singleBtn: HTMLButtonElement;
  private readonly bouquetBtn: HTMLButtonElement;

  constructor(initialMode: AppMode, callbacks: ModeToggleCallbacks) {
    const container = document.createElement('div');
    container.className = 'mode-toggle';
    container.setAttribute('role', 'tablist');
    container.setAttribute('aria-label', 'Workspace mode');

    this.singleBtn = document.createElement('button');
    this.singleBtn.type = 'button';
    this.singleBtn.className = 'mode-toggle-btn';
    this.singleBtn.textContent = 'single';
    this.singleBtn.setAttribute('role', 'tab');
    this.singleBtn.addEventListener('click', () => callbacks.onSelectMode('single'));

    this.bouquetBtn = document.createElement('button');
    this.bouquetBtn.type = 'button';
    this.bouquetBtn.className = 'mode-toggle-btn';
    this.bouquetBtn.textContent = 'bouquet';
    this.bouquetBtn.setAttribute('role', 'tab');
    this.bouquetBtn.addEventListener('click', () => callbacks.onSelectMode('bouquet'));

    container.append(this.singleBtn, this.bouquetBtn);
    this.element = container;
    this.setActiveMode(initialMode);
  }

  setActiveMode(mode: AppMode): void {
    const isSingle = mode === 'single';
    this.singleBtn.classList.toggle('is-active', isSingle);
    this.singleBtn.setAttribute('aria-selected', isSingle ? 'true' : 'false');
    this.bouquetBtn.classList.toggle('is-active', !isSingle);
    this.bouquetBtn.setAttribute('aria-selected', !isSingle ? 'true' : 'false');
  }

  dispose(): void {
    this.element.remove();
  }
}
