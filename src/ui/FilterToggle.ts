export interface FilterToggleCallbacks {
  onCycle: () => string;
}

/**
 * Minimal top-right visual filter cycle button.
 * Displays the active filter name ('normal', 'ascii', ...) and cycles through
 * all registered filters on each click.
 */
export class FilterToggle {
  readonly element: HTMLButtonElement;

  constructor(initialLabel: string, callbacks: FilterToggleCallbacks) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'filter-toggle';
    btn.title = 'Switch visual filter';
    btn.setAttribute('aria-label', `Visual filter: ${initialLabel}. Click to switch.`);

    const dot = document.createElement('span');
    dot.className = 'filter-dot';
    dot.setAttribute('aria-hidden', 'true');

    const text = document.createElement('span');
    text.className = 'filter-label';
    text.textContent = initialLabel;

    btn.append(dot, text);

    const updateState = (label: string) => {
      text.textContent = label;
      btn.classList.toggle('is-filtered', label !== 'normal');
      btn.setAttribute('aria-label', `Visual filter: ${label}. Click to switch.`);
    };

    updateState(initialLabel);

    btn.addEventListener('click', () => {
      const nextLabel = callbacks.onCycle();
      updateState(nextLabel);
    });

    this.element = btn;
  }

  dispose(): void {
    this.element.remove();
  }
}
