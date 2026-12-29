import controls from '@/css/controls.module.css';
import { type UIChoiceOption } from './controlElements';
import { UIElementBase } from './UIElementBase';

/** Setup of a drop-down. */
export type UISelectOptions = {
  /** Choices, top to bottom. */
  options: UIChoiceOption[];
  /** Initially chosen value. Defaults to the first option. */
  value?: string;
  /** Id of the visible element that labels the control. */
  labelledBy?: string;
  /** DOM id for the select element. */
  id?: string;
};

interface UISelectEvents {
  /** The user chose an option. */
  change: (value: string) => void;
}

/**
 * Drop-down from the shared controls, for choices that are too many or too
 * long for a segmented control. Setting `value` updates it without emitting.
 */
export class UISelect extends UIElementBase<UISelectEvents> {
  /** The underlying select element, e.g. to check focus. */
  input: HTMLSelectElement;

  constructor(parent: string | Element, options: UISelectOptions) {
    super(parent);
    this.element.className = controls.selectControl;

    this.input = document.createElement('select');
    this.input.className = controls.select;
    if (options.id) this.input.id = options.id;
    if (options.labelledBy) this.input.setAttribute('aria-labelledby', options.labelledBy);
    for (const option of options.options) {
      this.input.append(new Option(option.label, option.value));
    }
    this.input.addEventListener('change', () => this.emit('change', this.input.value));
    this.element.append(this.input);

    if (options.value !== undefined) this.value = options.value;
  }

  /** The chosen option's value. */
  get value(): string {
    return this.input.value;
  }

  set value(value: string) {
    // A value that is not in the list would blank the select; keep what is shown
    if (Array.from(this.input.options).some(option => option.value === value)) {
      this.input.value = value;
    }
  }
}
