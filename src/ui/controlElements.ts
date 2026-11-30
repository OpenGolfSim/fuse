import controls from '@/css/controls.module.css';

/** One choice in a segmented control or drop-down. */
export type UIChoiceOption = {
  /** Text shown for the choice. */
  label: string;
  /** Value reported when it is chosen. */
  value: string;
};

/** The two choices of an on/off segmented control. */
export const OnOffOptions: UIChoiceOption[] = [{ label: 'On', value: 'on' }, { label: 'Off', value: 'off' }];

/** A push button from the shared controls. */
export function createButton(label: string, action: () => void, className: string = controls.button): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  button.textContent = label;
  button.addEventListener('click', action);
  return button;
}

/** A block of text styled by one shared class, e.g. `controls.caption`. */
export function createText(className: string, text: string, tag: keyof HTMLElementTagNameMap = 'div'): HTMLElement {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = text;
  return element;
}

/** A label row. Append the control to it and point the control's `labelledBy` at `labelId`. */
export function createLabelRow(label: string, labelId: string): HTMLElement {
  const row = document.createElement('div');
  row.className = controls.row;
  const text = createText(controls.label, label, 'span');
  text.id = labelId;
  row.append(text);
  return row;
}

/** Turns a title into the kebab-case part of a DOM id. */
export function toDomId(title: string): string {
  return title.toLowerCase().replace(/\W+/g, '-');
}
