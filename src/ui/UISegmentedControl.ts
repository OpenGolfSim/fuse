import controls from '@/css/controls.module.css';
import { createButton, type UIChoiceOption } from './controlElements';
import { UIElementBase } from './UIElementBase';

/** Setup of a segmented control. */
export type UISegmentedControlOptions = {
  /** Buttons, left to right. */
  options: UIChoiceOption[];
  /** Initially chosen value. Defaults to none. */
  value?: string;
  /** Id of the visible element that labels the group. */
  labelledBy?: string;
};

interface UISegmentedControlEvents {
  /** The user pressed an option. */
  change: (value: string) => void;
}

/**
 * One-of-many choice from the shared controls: a row of buttons with the
 * chosen one pressed. Setting `value` updates the buttons without emitting.
 */
export class UISegmentedControl extends UIElementBase<UISegmentedControlEvents> {
  #value?: string;
  #buttons: HTMLButtonElement[] = [];

  constructor(parent: string | Element, options: UISegmentedControlOptions) {
    super(parent);
    this.element.className = controls.segments;
    this.element.setAttribute('role', 'group');
    if (options.labelledBy) this.element.setAttribute('aria-labelledby', options.labelledBy);

    for (const option of options.options) {
      const button = createButton(option.label, () => {
        this.value = option.value;
        this.emit('change', option.value);
      }, `${controls.button} ${controls.segment}`);
      button.dataset.value = option.value;
      if (option.icon) {
        const icon = document.createElement('span');
        icon.className = controls.segmentIcon;
        icon.setAttribute('aria-hidden', 'true');
        icon.innerHTML = option.icon;
        if (option.iconColor) icon.style.color = option.iconColor;
        button.classList.add(controls.segmentStacked);
        button.prepend(icon);
      }
      this.#buttons.push(button);
    }
    this.element.append(...this.#buttons);
    this.value = options.value;
  }

  /** The pressed option's value, if any. */
  get value(): string | undefined {
    return this.#value;
  }

  set value(value: string | undefined) {
    this.#value = value;
    for (const button of this.#buttons) {
      button.setAttribute('aria-pressed', String(button.dataset.value === value));
    }
  }
}
