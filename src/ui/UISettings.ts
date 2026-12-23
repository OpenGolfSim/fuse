import type EventEmitter from 'eventemitter3';
import controls from '@/css/controls.module.css';
import styles from '@/css/ui.module.css';
import { createButton, createLabelRow, createText, type UIChoiceOption } from './controlElements';
import { UIElementBase } from './UIElementBase';
import { UISegmentedControl } from './UISegmentedControl';
import { UISelect } from './UISelect';
import { UISlider } from './UISlider';
import { UITabs } from './UITabs';

/** One row of a settings panel; `kind` says what it is. */
export type UISettingsRow =
  | {
    /**
     * Starts a group of rows. With headings present the panel shows one group
     * at a time behind a tab in a left sidebar. Carries no value.
     */
    kind: 'heading';
    /** Unique key; also forms the tab's DOM id. */
    id: string;
    /** Group name: the pane's title, and the tab's tooltip and accessible name. */
    label: string;
    /** Inline SVG markup for the tab, e.g. a Phosphor icon imported with `?raw`. */
    icon?: string;
  }
  | {
    /** One-of-many choice shown as a segmented control. */
    kind: 'segments';
    /** Key reported in `change` and used by `setValues`. */
    id: string;
    /** Text beside the control. */
    label: string;
    /** Buttons, left to right. */
    options: UIChoiceOption[];
    /** Initially chosen option value. */
    value: string;
  }
  | {
    /** One-of-many choice shown as a drop-down; use it when the options are many or long. */
    kind: 'select';
    /** Key reported in `change` and used by `setValues`. */
    id: string;
    /** Text beside the control. */
    label: string;
    /** Choices, top to bottom. */
    options: UIChoiceOption[];
    /** Initially chosen option value. */
    value: string;
  }
  | {
    /** Number picked on a slider with a value readout. */
    kind: 'slider';
    /** Key reported in `change` and used by `setValues`. */
    id: string;
    /** Text beside the control. */
    label: string;
    /** Lowest selectable value. */
    min: number;
    /** Highest selectable value. */
    max: number;
    /** Increment between selectable values. Defaults to 1. */
    step?: number;
    /** Starting value. */
    value: number;
    /** Formats the value shown next to the slider, e.g. `(v) => `${v} m``. */
    format?: (value: number) => string;
  }
  | {
    /** Button that runs an action instead of holding a value; reports `action`. */
    kind: 'button';
    /** Key reported in `action`. */
    id: string;
    /** Text on the button. */
    text: string;
    /** Text beside the button. Without it the button fills the row. */
    label?: string;
  }
  | {
    /** Line of secondary text, e.g. a hint about the rows around it. Carries no value. */
    kind: 'caption';
    /** Unique key. */
    id: string;
    /** The text shown. */
    text: string;
  };

/** Rows that hold a value, as opposed to headings, buttons and captions. */
type UISettingsValueRow = Exclude<UISettingsRow, { kind: 'heading' | 'button' | 'caption' }>;

const hasValue = (row: UISettingsRow): row is UISettingsValueRow =>
  row.kind !== 'heading' && row.kind !== 'button' && row.kind !== 'caption';

/** What a settings panel shows. */
export type UISettingsOptions = {
  /** Panel heading. Defaults to 'Settings'. */
  title?: string;
  /** Rows top to bottom; heading rows split them into tabs. */
  rows: UISettingsRow[];
  /** Text on the button that keeps the edits. Defaults to 'Done'. */
  confirmLabel?: string;
  /** Text on the button that reverts the edits. Defaults to 'Cancel'. */
  cancelLabel?: string;
  /** Adds a button with this label that emits `reset`. Omit for no reset button. */
  resetLabel?: string;
};

type SettingsValue = string | number;

let settingsId = 0;

/** Events the settings panel emits. */
export interface UISettingsEvents {
  /** Fires on every user edit so changes can be applied live. */
  change: (id: string, value: SettingsValue) => void;
  /** A button row was pressed. */
  action: (id: string) => void;
  /** The edits were kept and the panel closed. */
  confirm: () => void;
  /** Fires after the values have been reverted to their state on open. */
  cancel: () => void;
  /** The reset button was pressed; restore defaults and call `setValues`. */
  reset: () => void;
  /** The panel was shown. */
  open: () => void;
  /** The panel was hidden, whether confirmed or cancelled. */
  close: () => void;
}

/**
 * Modal settings panel: labelled rows of segmented controls, drop-downs,
 * sliders and buttons, with optional lines of text.
 *
 * Edits emit `change` immediately (apply them live), `confirm` keeps them and
 * `cancel` reverts every row to the value it had when the panel was opened.
 *
 *   const settings = new UISettings(document.body, {
 *     title: 'Settings',
 *     rows: [{ kind: 'slider', id: 'stimp', label: 'Stimp Level', min: 6, max: 14, value: 9 }],
 *   });
 *   settings.on('change', (id, value) => { … });
 *   settings.open();
 */
export class UISettings<Events extends UISettingsEvents = UISettingsEvents> extends UIElementBase<Events> {
  /** Panel heading. */
  title: string;
  /** Rows top to bottom, as given. */
  rows: UISettingsRow[];
  /** True while the panel is showing. */
  isOpen = false;
  /** True while open but taken off screen by `suspend()`. */
  isSuspended = false;

  #values = new Map<string, SettingsValue>();
  #initial = new Map<string, SettingsValue>();
  #controls = new Map<string, UISlider | UISegmentedControl | UISelect>();
  #rowElements = new Map<string, HTMLElement>();
  #lastFocused: Element | null = null;
  #suspendedFocus: Element | null = null;
  #handleKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && this.isOpen) {
      event.preventDefault();
      this.cancel();
    }
  };

  constructor(parent: string | Element, options: UISettingsOptions) {
    super(parent);
    this.title = options.title ?? 'Settings';
    this.rows = options.rows;
    this.element.className = controls.overlay;
    this.element.setAttribute('role', 'dialog');
    this.element.setAttribute('aria-modal', 'true');

    const panel = document.createElement('div');
    panel.className = `${controls.panel} ${styles.settingsPanel}`;

    const title = createText(controls.panelHeader, this.title, 'h2');
    title.id = `ui-settings-title-${++settingsId}`;
    this.element.setAttribute('aria-labelledby', title.id);
    panel.append(title);

    // With headings the rows sit in tab panes; without, in one scrolling body
    const hasTabs = this.rows.some(row => row.kind === 'heading');
    let tabs: UITabs | undefined;
    let pane: HTMLElement;
    if (hasTabs) {
      tabs = new UITabs(panel, { idPrefix: 'ui-settings' });
      pane = tabs.body;
    } else {
      const body = document.createElement('div');
      body.className = `${controls.panelBody} ${controls.scrollArea}`;
      panel.append(body);
      pane = body;
    }

    for (const row of this.rows) {
      if (row.kind === 'heading') {
        pane = tabs!.add(row.label, row.icon, row.id);
        continue;
      }
      if (hasValue(row)) {
        this.#values.set(row.id, row.value);
        this.#initial.set(row.id, row.value);
      }
      const element = this.#buildRow(row);
      this.#rowElements.set(row.id, element);
      pane.append(element);
    }

    // Pinned under the scrolling rows, bottom right: reset, cancel, then confirm
    const footer = document.createElement('div');
    footer.className = controls.footer;

    if (options.resetLabel) {
      footer.append(createButton(options.resetLabel, () => this.#base.emit('reset')));
    }
    footer.append(
      createButton(options.cancelLabel ?? 'Cancel', () => this.cancel()),
      createButton(options.confirmLabel ?? 'Done', () => {
        this.#base.emit('confirm');
        this.close();
      }, `${controls.button} ${controls.buttonPrimary}`),
    );
    panel.append(footer);
    this.element.append(panel);
  }

  open() {
    if (this.isOpen) return;
    this.isOpen = true;
    for (const row of this.rows) {
      if (hasValue(row)) this.#initial.set(row.id, this.#values.get(row.id) ?? row.value);
    }
    this.#lastFocused = document.activeElement;
    this.element.classList.add(controls.overlayOpen);
    document.addEventListener('keydown', this.#handleKeyDown);
    const first = this.element.querySelector<HTMLElement>('button, input');
    first?.focus();
    this.#base.emit('open');
  }

  close() {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.element.classList.remove(controls.overlayOpen);
    document.removeEventListener('keydown', this.#handleKeyDown);
    if (this.#lastFocused instanceof HTMLElement) this.#lastFocused.focus();
    this.#lastFocused = null;
    this.#base.emit('close');
  }

  /**
   * Takes the panel off screen while something behind it is shown, without
   * closing it: Cancel still reverts to the values at open time.
   */
  suspend() {
    if (!this.isOpen || this.isSuspended) return;
    this.isSuspended = true;
    this.#suspendedFocus = document.activeElement;
    if (this.#suspendedFocus instanceof HTMLElement) this.#suspendedFocus.blur();
    this.element.classList.remove(controls.overlayOpen);
    document.removeEventListener('keydown', this.#handleKeyDown);
  }

  /** Brings a suspended panel back, on the same tab. */
  resume() {
    if (!this.isSuspended) return;
    this.isSuspended = false;
    this.element.classList.add(controls.overlayOpen);
    document.addEventListener('keydown', this.#handleKeyDown);
    if (this.#suspendedFocus instanceof HTMLElement) this.#suspendedFocus.focus();
    this.#suspendedFocus = null;
  }

  /** Reverts every row to its value at open time, emitting change for each. */
  cancel() {
    for (const row of this.rows) {
      if (!hasValue(row)) continue;
      const initial = this.#initial.get(row.id);
      if (initial === undefined || initial === this.#values.get(row.id)) continue;
      this.#applyValue(row, initial);
    }
    this.#base.emit('cancel');
    this.close();
  }

  /** Shows or hides rows, e.g. options that only matter while another is on. */
  setRowsVisible(ids: readonly string[], isVisible: boolean) {
    for (const id of ids) {
      const element = this.#rowElements.get(id);
      if (element) element.hidden = !isVisible;
    }
  }

  /** Updates controls from outside without emitting (e.g. a keyboard club change). */
  setValues(values: Record<string, SettingsValue>) {
    for (const row of this.rows) {
      if (!hasValue(row) || !(row.id in values)) continue;
      const value = values[row.id];
      this.#values.set(row.id, value);
      this.#renderValue(row, value);
    }
  }

  /** Every value row's current value, by row id. */
  getValues(): Record<string, SettingsValue> {
    return Object.fromEntries(this.#values);
  }

  // Emits the events every settings panel has. TypeScript cannot resolve them
  // against the generic event map a subclass may extend.
  get #base() {
    return this as unknown as EventEmitter<UISettingsEvents>;
  }

  #buildRow(row: Exclude<UISettingsRow, { kind: 'heading' }>): HTMLElement {
    const labelId = `ui-settings-label-${row.id}`;

    if (row.kind === 'caption') return createText(controls.caption, row.text);

    if (row.kind === 'button') {
      const button = createButton(
        row.text,
        () => this.#base.emit('action', row.id),
        row.label ? controls.button : `${controls.button} ${controls.buttonBlock}`,
      );
      if (row.label) {
        const labelled = createLabelRow(row.label, labelId);
        labelled.append(button);
        return labelled;
      }
      // A lone button takes the whole row, not the label column
      const full = document.createElement('div');
      full.className = `${controls.row} ${controls.rowFull}`;
      full.append(button);
      return full;
    }

    const wrapper = createLabelRow(row.label, labelId);

    if (row.kind === 'segments' || row.kind === 'select') {
      const control = row.kind === 'segments'
        ? new UISegmentedControl(wrapper, { options: row.options, value: row.value, labelledBy: labelId })
        : new UISelect(wrapper, {
          options: row.options,
          value: row.value,
          labelledBy: labelId,
          id: `ui-settings-input-${row.id}`,
        });
      control.on('change', (value) => this.#applyValue(row, value));
      this.#controls.set(row.id, control);
      return wrapper;
    }

    const slider = new UISlider(wrapper, {
      min: row.min,
      max: row.max,
      step: row.step,
      value: row.value,
      format: row.format,
      labelledBy: labelId,
      id: `ui-settings-input-${row.id}`,
    });
    slider.on('change', (value) => {
      this.#values.set(row.id, value);
      this.#base.emit('change', row.id, value);
    });
    this.#controls.set(row.id, slider);
    return wrapper;
  }

  #applyValue(row: UISettingsValueRow, value: SettingsValue) {
    this.#values.set(row.id, value);
    this.#renderValue(row, value);
    this.#base.emit('change', row.id, value);
  }

  #renderValue(row: UISettingsValueRow, value: SettingsValue) {
    const control = this.#controls.get(row.id);
    if (control instanceof UISlider) {
      control.value = Number(value);
    } else if (control) {
      control.value = String(value);
    }
  }
}
