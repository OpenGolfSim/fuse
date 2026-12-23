import controls from '@/css/controls.module.css';
import { createText } from './controlElements';
import { UIElementBase } from './UIElementBase';

/** Setup of a tab strip. */
export type UITabsOptions = {
  /** Prefix for the tab and pane DOM ids; keep it unique on the page. */
  idPrefix: string;
};

interface UITabsEvents {
  /** A different tab was chosen, by click or arrow key. */
  change: (index: number) => void;
}

/**
 * Sidebar tabs from the shared controls: a left column of icon-only buttons
 * beside a scrolling body that shows one pane at a time, headed by the tab's
 * name. Add the layout to a `.panel` between its header and footer, then fill
 * the panes from `add`.
 */
export class UITabs extends UIElementBase<UITabsEvents> {
  /** Scrolling area that holds the panes. */
  body: HTMLElement;

  #list: HTMLElement;
  #idPrefix: string;
  #tabs: { tab: HTMLButtonElement, pane: HTMLElement }[] = [];
  #selected = 0;

  constructor(parent: string | Element, options: UITabsOptions) {
    super(parent);
    this.#idPrefix = options.idPrefix;
    this.element.className = controls.tabLayout;

    this.#list = document.createElement('div');
    this.#list.className = controls.tabs;
    this.#list.setAttribute('role', 'tablist');
    this.#list.setAttribute('aria-orientation', 'vertical');

    this.body = document.createElement('div');
    this.body.className = `${controls.panelBody} ${controls.scrollArea}`;

    this.element.append(this.#list, this.body);
  }

  /** Number of tabs added. */
  get count() {
    return this.#tabs.length;
  }

  /** Position of the tab whose pane shows. */
  get selected() {
    return this.#selected;
  }

  /**
   * Adds a tab and returns the pane it shows.
   * @param label Pane title, and the tab's tooltip and accessible name; the tab itself shows only the icon.
   * @param icon Inline SVG markup, e.g. a Phosphor icon imported with `?raw`.
   * @param id Unique key that forms the tab's DOM id. Defaults to the position.
   */
  add(label: string, icon?: string, id: string = String(this.#tabs.length)): HTMLElement {
    const index = this.#tabs.length;

    const tab = document.createElement('button');
    tab.type = 'button';
    tab.className = controls.tab;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-label', label);
    tab.title = label;
    tab.id = `${this.#idPrefix}-tab-${id}`;
    if (icon) {
      const iconElement = document.createElement('span');
      iconElement.className = controls.tabIcon;
      iconElement.innerHTML = icon;
      tab.append(iconElement);
    }
    tab.addEventListener('click', () => this.#choose(index));
    tab.addEventListener('keydown', (event) => {
      const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
      if (!step) return;
      event.preventDefault();
      const next = (index + step + this.#tabs.length) % this.#tabs.length;
      this.#choose(next);
      this.#tabs[next].tab.focus();
    });
    this.#list.append(tab);

    const pane = document.createElement('div');
    pane.className = controls.tabPane;
    pane.setAttribute('role', 'tabpanel');
    pane.setAttribute('aria-labelledby', tab.id);
    pane.append(createText(controls.tabTitle, label, 'h3'));
    this.body.append(pane);

    this.#tabs.push({ tab, pane });
    this.#paint();
    return pane;
  }

  /** Shows a tab's pane. Does not emit `change`. */
  select(index: number) {
    if (index < 0 || index >= this.#tabs.length) return;
    this.#selected = index;
    this.#paint();
  }

  #choose(index: number) {
    if (index === this.#selected) return;
    this.select(index);
    this.emit('change', index);
  }

  #paint() {
    this.#tabs.forEach(({ tab, pane }, i) => {
      tab.setAttribute('aria-selected', String(i === this.#selected));
      tab.tabIndex = i === this.#selected ? 0 : -1;
      pane.hidden = i !== this.#selected;
    });
  }
}
