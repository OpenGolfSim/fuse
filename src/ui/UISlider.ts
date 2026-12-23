import controls from '@/css/controls.module.css';
import { UIElementBase } from './UIElementBase';

/** Range, readout and naming of a slider. */
export type UISliderOptions = {
  /** Lowest selectable value. */
  min: number;
  /** Highest selectable value. */
  max: number;
  /** Increment between selectable values. Defaults to 1. */
  step?: number;
  /** Starting value, clamped to min..max. Defaults to min. */
  value?: number;
  /** Formats the readout beside the track, e.g. `(v) => `${v} m``. Defaults to the plain number. */
  format?: (value: number) => string;
  /** Shows the value readout beside the track. Defaults to true. */
  showValue?: boolean;
  /** Accessible name when there is no visible label to point at with `labelledBy`. */
  label?: string;
  /** Id of the visible element that labels the slider. */
  labelledBy?: string;
  /** DOM id for the range input. */
  id?: string;
};

/** A readout with as many decimals as the slider's step, followed by the unit. */
export function stepFormat(step: number, unit = ''): (value: number) => string {
  const decimals = (String(step).split('.')[1] ?? '').length;
  return (value) => `${value.toFixed(decimals)}${unit ? ` ${unit}` : ''}`;
}

interface UISliderEvents {
  /** The user moved the slider to a new value. */
  change: (value: number) => void;
}

/**
 * Range slider from the shared controls: a primary-filled track with an
 * optional value readout. Setting `value` repaints without emitting `change`.
 */
export class UISlider extends UIElementBase<UISliderEvents> {
  /** The underlying range input, e.g. to check focus. */
  input: HTMLInputElement;

  #readout?: HTMLElement;
  #format: (value: number) => string;

  constructor(parent: string | Element, options: UISliderOptions) {
    super(parent);
    this.element.className = controls.sliderControl;
    this.#format = options.format ?? String;

    this.input = document.createElement('input');
    this.input.type = 'range';
    this.input.className = controls.slider;
    this.input.min = String(options.min);
    this.input.max = String(options.max);
    this.input.step = String(options.step ?? 1);
    if (options.id) this.input.id = options.id;
    if (options.labelledBy) {
      this.input.setAttribute('aria-labelledby', options.labelledBy);
    } else if (options.label) {
      this.input.setAttribute('aria-label', options.label);
    }
    this.input.addEventListener('input', () => {
      this.#paint(this.value);
      this.emit('change', this.value);
    });
    this.element.append(this.input);

    if (options.showValue ?? true) {
      this.#readout = document.createElement('span');
      this.#readout.className = controls.sliderValue;
      this.element.append(this.#readout);
    }

    this.value = options.value ?? options.min;
  }

  /** The chosen number. */
  get value(): number {
    return Number(this.input.value);
  }

  set value(value: number) {
    const clamped = Math.min(Number(this.input.max), Math.max(Number(this.input.min), value));
    this.input.value = String(clamped);
    // The readout shows the exact value; the thumb snaps to the nearest step
    this.#paint(clamped);
  }

  #paint(display: number) {
    const min = Number(this.input.min);
    const max = Number(this.input.max);
    const ratio = max === min ? 0 : (this.value - min) / (max - min);
    this.input.style.setProperty('--fill', `${(ratio * 100).toFixed(2)}%`);
    if (this.#readout) this.#readout.textContent = this.#format(display);
  }
}
