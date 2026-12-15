import { SPECIES_LIST } from '../engine/registry';
import type {
  FlowerState,
  PaletteParamDef,
  RangeParamDef,
  SpeciesDefinition,
  SpeciesId,
} from '../engine/types';

export interface ControlDockCallbacks {
  onSelectSpecies: (speciesId: SpeciesId) => void;
  onChangeParam: (key: string, value: number) => void;
  onRandomize: () => void;
  onReset: () => void;
  onShare: () => Promise<boolean>;
}

/**
 * Minimal, dark-themed, typographic Studio Mode control dock anchored cleanly
 * beneath the 3D flower. Never mounted in Viewer Mode.
 */
export class ControlDock {
  readonly element: HTMLElement;
  private readonly speciesNav: HTMLElement;
  private readonly paramsGrid: HTMLElement;
  private readonly shareBtn: HTMLButtonElement;
  private readonly callbacks: ControlDockCallbacks;

  private speciesButtons = new Map<SpeciesId, HTMLButtonElement>();
  private rangeInputs = new Map<
    string,
    { input: HTMLInputElement; readout: HTMLElement; def: RangeParamDef }
  >();
  private paletteControls = new Map<
    string,
    { buttons: Map<number, HTMLButtonElement>; nameReadout: HTMLElement; def: PaletteParamDef }
  >();
  private shareFeedbackTimer: number | null = null;
  private activeSpeciesId: SpeciesId | null = null;

  constructor(callbacks: ControlDockCallbacks) {
    this.callbacks = callbacks;

    this.element = document.createElement('aside');
    this.element.className = 'studio-dock';
    this.element.setAttribute('aria-label', 'Flower generator controls');

    // Top bar: species tabs on left, subtle utility actions on right
    const header = document.createElement('div');
    header.className = 'dock-header';

    this.speciesNav = document.createElement('nav');
    this.speciesNav.className = 'species-selector';
    this.speciesNav.setAttribute('aria-label', 'Botanical species');

    SPECIES_LIST.forEach((species, index) => {
      if (index > 0) {
        const sep = document.createElement('span');
        sep.className = 'species-sep';
        sep.setAttribute('aria-hidden', 'true');
        sep.textContent = '·';
        this.speciesNav.appendChild(sep);
      }

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'species-tab';
      btn.textContent = species.name.toUpperCase();
      btn.dataset.species = species.id;

      if (!species.implemented) {
        btn.disabled = true;
        btn.classList.add('is-upcoming');
        btn.title = `${species.name} — coming in next milestone`;
      } else {
        btn.addEventListener('click', () => {
          this.callbacks.onSelectSpecies(species.id);
        });
      }

      this.speciesButtons.set(species.id, btn);
      this.speciesNav.appendChild(btn);
    });

    const actions = document.createElement('div');
    actions.className = 'dock-actions';

    const randomBtn = this.makeActionButton('Randomize', () => this.callbacks.onRandomize());
    const resetBtn = this.makeActionButton('Reset', () => this.callbacks.onReset());
    this.shareBtn = this.makeActionButton('Share', async () => {
      const ok = await this.callbacks.onShare();
      this.showShareFeedback(ok ? 'COPIED' : 'LINK READY');
    });
    this.shareBtn.classList.add('is-primary-action');

    actions.append(randomBtn, resetBtn, this.shareBtn);
    header.append(this.speciesNav, actions);

    // Parameter grid beneath header
    this.paramsGrid = document.createElement('div');
    this.paramsGrid.className = 'params-grid';

    this.element.append(header, this.paramsGrid);
  }

  private makeActionButton(label: string, onClick: () => void): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'action-btn';
    btn.textContent = label.toUpperCase();
    btn.addEventListener('click', onClick);
    return btn;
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

  /**
   * Synchronizes the dock controls to the current FlowerState.
   * Rebuilds the parameter grid only when switching species; updates values in place otherwise.
   */
  sync(species: SpeciesDefinition, state: FlowerState): void {
    // Update active species tab
    for (const [id, btn] of this.speciesButtons) {
      const active = id === species.id;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-current', active ? 'true' : 'false');
    }

    // Rebuild species-specific parameter controls when species changes
    if (this.activeSpeciesId !== species.id) {
      this.activeSpeciesId = species.id;
      this.buildParameterControls(species, state);
      return;
    }

    // Otherwise sync values smoothly in place
    for (const def of species.parameters) {
      const val = state.params[def.key] ?? def.default;
      if (def.kind === 'range') {
        const entry = this.rangeInputs.get(def.key);
        if (entry) {
          entry.input.value = String(val);
          entry.readout.textContent = this.formatRangeValue(val, def);
          this.updateRangeTrackFill(entry.input, val, def);
        }
      } else {
        const entry = this.paletteControls.get(def.key);
        if (entry) {
          const activeId = Math.round(val);
          const activeSwatch =
            entry.def.swatches.find((s) => s.id === activeId) ?? entry.def.swatches[0];
          entry.nameReadout.textContent = activeSwatch ? activeSwatch.name : '';
          for (const [swatchId, btn] of entry.buttons) {
            const isSelected = swatchId === activeId;
            btn.classList.toggle('is-selected', isSelected);
            btn.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
          }
        }
      }
    }
  }

  private buildParameterControls(species: SpeciesDefinition, state: FlowerState): void {
    this.paramsGrid.innerHTML = '';
    this.rangeInputs.clear();
    this.paletteControls.clear();

    for (const def of species.parameters) {
      const val = state.params[def.key] ?? def.default;
      if (def.kind === 'range') {
        this.paramsGrid.appendChild(this.createRangeControl(def, val));
      } else {
        this.paramsGrid.appendChild(this.createPaletteControl(def, val));
      }
    }
  }

  private createRangeControl(def: RangeParamDef, initialValue: number): HTMLElement {
    const cell = document.createElement('div');
    cell.className = 'param-cell';

    const labelRow = document.createElement('div');
    labelRow.className = 'param-label-row';

    const label = document.createElement('label');
    label.className = 'param-label';
    const inputId = `param-${def.key}`;
    label.htmlFor = inputId;
    label.textContent = def.label;

    const readout = document.createElement('span');
    readout.className = 'param-value';
    readout.textContent = this.formatRangeValue(initialValue, def);

    labelRow.append(label, readout);

    const input = document.createElement('input');
    input.type = 'range';
    input.id = inputId;
    input.className = 'studio-slider';
    input.min = String(def.min);
    input.max = String(def.max);
    input.step = String(def.step);
    input.value = String(initialValue);
    this.updateRangeTrackFill(input, initialValue, def);

    input.addEventListener('input', () => {
      const next = parseFloat(input.value);
      readout.textContent = this.formatRangeValue(next, def);
      this.updateRangeTrackFill(input, next, def);
      this.callbacks.onChangeParam(def.key, next);
    });

    this.rangeInputs.set(def.key, { input, readout, def });
    cell.append(labelRow, input);
    return cell;
  }

  private createPaletteControl(def: PaletteParamDef, initialValue: number): HTMLElement {
    const cell = document.createElement('div');
    cell.className = 'param-cell param-cell-palette';

    const labelRow = document.createElement('div');
    labelRow.className = 'param-label-row';

    const label = document.createElement('span');
    label.className = 'param-label';
    label.textContent = def.label;

    const activeIdx = Math.round(initialValue);
    const activeSwatch = def.swatches.find((s) => s.id === activeIdx) ?? def.swatches[0];
    const nameReadout = document.createElement('span');
    nameReadout.className = 'param-value param-palette-name';
    nameReadout.textContent = activeSwatch ? activeSwatch.name : '';

    labelRow.append(label, nameReadout);

    const row = document.createElement('div');
    row.className = 'palette-swatches';
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', def.label);

    const swatchMap = new Map<number, HTMLButtonElement>();
    for (const swatch of def.swatches) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'palette-swatch';
      btn.title = swatch.name;
      btn.setAttribute('aria-label', swatch.name);
      btn.style.setProperty('--swatch-primary', swatch.primary);
      btn.style.setProperty('--swatch-accent', swatch.accent);

      const selected = swatch.id === activeIdx;
      btn.classList.toggle('is-selected', selected);
      btn.setAttribute('aria-pressed', selected ? 'true' : 'false');

      btn.addEventListener('click', () => {
        nameReadout.textContent = swatch.name;
        for (const [id, other] of swatchMap) {
          const isSel = id === swatch.id;
          other.classList.toggle('is-selected', isSel);
          other.setAttribute('aria-pressed', isSel ? 'true' : 'false');
        }
        this.callbacks.onChangeParam(def.key, swatch.id);
      });

      swatchMap.set(swatch.id, btn);
      row.appendChild(btn);
    }

    this.paletteControls.set(def.key, { buttons: swatchMap, nameReadout, def });
    cell.append(labelRow, row);
    return cell;
  }

  private formatRangeValue(value: number, def: RangeParamDef): string {
    const precision = def.precision ?? 2;
    const formatted = value.toFixed(precision);
    return def.unit ? `${formatted}${def.unit}` : formatted;
  }

  private updateRangeTrackFill(input: HTMLInputElement, value: number, def: RangeParamDef): void {
    const span = def.max - def.min;
    const pct = span > 0 ? ((value - def.min) / span) * 100 : 0;
    input.style.setProperty('--fill-pct', `${Math.max(0, Math.min(100, pct)).toFixed(2)}%`);
  }

  dispose(): void {
    if (this.shareFeedbackTimer !== null) {
      window.clearTimeout(this.shareFeedbackTimer);
    }
    this.element.remove();
  }
}
