import moveIcon from '@phosphor-icons/core/assets/regular/arrows-out-cardinal.svg?raw';
import resizeIcon from '@phosphor-icons/core/assets/regular/arrows-out-simple.svg?raw';
import eyeIcon from '@phosphor-icons/core/assets/regular/eye.svg?raw';
import eyeClosedIcon from '@phosphor-icons/core/assets/regular/eye-closed.svg?raw';
import treeIcon from '@phosphor-icons/core/assets/regular/tree.svg?raw';
import controls from '@/css/controls.module.css';
import styles from '@/css/ui.module.css';
import type { FlightViewSettings } from '@/flightView';
import { UIElementBase } from './UIElementBase';

const STORAGE_KEY = 'ogs-fuse-flightView';

type Position = { x: number, y: number };
/** The saved spot, and the width once the player has resized the window. */
type Layout = Position & { width?: number };

const MIN_WIDTH = 140;

/**
 * The floating window the flight view draws into. Drag from the move button in
 * its top right corner to put it anywhere on screen, and from the bottom right
 * to resize it; both are remembered. The eye switches tree fading for this view,
 * and the tree button beside it switches the trees themselves.
 */
export class UIFlightView extends UIElementBase {
  canvas: HTMLCanvasElement;
  #grip: HTMLButtonElement;
  /** Set once the player has moved the window; until then the stylesheet places it. */
  #position?: Position;
  #dragOffset?: Position;
  #width?: number;
  #size?: string;
  #eye: HTMLButtonElement;
  #isOccluding = true;
  onToggleOcclusion?: (isOn: boolean) => void;
  #treeButton: HTMLButtonElement;
  #isShowingTrees = false;
  onToggleTrees?: (isOn: boolean) => void;
  #handleResize = () => this.#place();

  constructor(parent: string | Element) {
    super(parent);
    this.element.className = styles.flightView;
    this.canvas = document.createElement('canvas');
    this.canvas.className = styles.flightViewCanvas;

    this.#grip = document.createElement('button');
    this.#grip.type = 'button';
    this.#grip.className = `${controls.button} ${styles.flightViewMove}`;
    this.#grip.innerHTML = moveIcon;
    this.#grip.title = 'Move view';
    this.#grip.setAttribute('aria-label', 'Move flight view (drag, or use the arrow keys)');
    this.#eye = this.#button(styles.flightViewEye, eyeIcon, 'Fade trees blocking this view');
    this.#eye.addEventListener('click', () => this.onToggleOcclusion?.(!this.#isOccluding));
    this.#treeButton = this.#button(styles.flightViewTrees, treeIcon, 'Show trees in this view');
    this.#treeButton.addEventListener('click', () => this.onToggleTrees?.(!this.#isShowingTrees));
    const resize = this.#button(styles.flightViewResize, resizeIcon, 'Resize flight view (drag, or use the arrow keys)');
    this.element.append(this.canvas, this.#grip, this.#eye, this.#treeButton, resize);

    let start: { x: number, width: number } | undefined;
    resize.addEventListener('pointerdown', event => {
      this.#pin();
      start = { x: event.clientX, width: this.element.getBoundingClientRect().width };
      resize.setPointerCapture(event.pointerId);
      event.preventDefault();
    });
    resize.addEventListener('pointermove', event => {
      if (!start) return;
      this.#width = start.width + event.clientX - start.x;
      this.#place();
    });
    const endResize = () => {
      if (!start) return;
      start = undefined;
      this.#save();
    };
    resize.addEventListener('pointerup', endResize);
    resize.addEventListener('pointercancel', endResize);
    resize.addEventListener('keydown', event => {
      const step = { ArrowLeft: -20, ArrowRight: 20, ArrowUp: -20, ArrowDown: 20 }[event.key];
      if (!step) return;
      event.preventDefault();
      event.stopPropagation();
      this.#pin();
      this.#width = this.element.getBoundingClientRect().width + step;
      this.#place();
      this.#save();
    });

    this.#grip.addEventListener('pointerdown', event => {
      const box = this.element.getBoundingClientRect();
      this.#dragOffset = { x: event.clientX - box.left, y: event.clientY - box.top };
      this.#grip.setPointerCapture(event.pointerId);
      event.preventDefault();
    });
    this.#grip.addEventListener('pointermove', event => {
      if (!this.#dragOffset) return;
      this.#position = { x: event.clientX - this.#dragOffset.x, y: event.clientY - this.#dragOffset.y };
      this.#place();
    });
    const release = () => {
      if (!this.#dragOffset) return;
      this.#dragOffset = undefined;
      this.#save();
    };
    this.#grip.addEventListener('pointerup', release);
    this.#grip.addEventListener('pointercancel', release);
    this.#grip.addEventListener('keydown', event => {
      const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
      if (!step) return;
      // The arrows aim the shot otherwise
      event.preventDefault();
      event.stopPropagation();
      const box = this.element.getBoundingClientRect();
      this.#position = { x: box.left + step[0] * 20, y: box.top + step[1] * 20 };
      this.#place();
      this.#save();
    });

    const layout = this.#load();
    this.#position = layout && { x: layout.x, y: layout.y };
    this.#width = layout?.width;
    window.addEventListener('resize', this.#handleResize);
    this.#place();
  }

  setSize(size: FlightViewSettings['flightViewSize']) {
    // Picking a size in the menu replaces a dragged width
    if (this.#size && this.#size !== size) {
      this.#width = undefined;
      (this.element as HTMLElement).style.width = '';
      this.#save();
    }
    this.#size = size;
    this.element.setAttribute('data-size', size);
    this.#place();
  }

  setOcclusion(isOn: boolean) {
    this.#isOccluding = isOn;
    this.#eye.innerHTML = isOn ? eyeIcon : eyeClosedIcon;
    this.#eye.setAttribute('aria-pressed', String(isOn));
  }

  setTrees(isOn: boolean) {
    this.#isShowingTrees = isOn;
    this.#treeButton.setAttribute('aria-pressed', String(isOn));
  }

  /** Hides the tree and eye buttons where the course has no trees. */
  setTreesAvailable(isAvailable: boolean) {
    for (const button of [this.#eye, this.#treeButton]) {
      if (button.hidden === isAvailable) button.hidden = !isAvailable;
    }
  }

  setVisible(isVisible: boolean) {
    const element = this.element as HTMLElement;
    if (element.hidden === !isVisible) return;
    element.hidden = !isVisible;
    if (isVisible) this.#place();
  }

  getCanvasSize() {
    return { width: this.canvas.clientWidth, height: this.canvas.clientHeight };
  }

  destroy() {
    window.removeEventListener('resize', this.#handleResize);
    this.element.remove();
  }

  /** Applies the chosen spot, pulled back inside the screen if it no longer fits. */
  #place() {
    const element = this.element as HTMLElement;
    if (element.hidden) return;
    if (this.#width !== undefined) {
      // The height follows at 16:9, so the width is limited by both sides of the screen
      const widest = Math.min(window.innerWidth, window.innerHeight * 16 / 9);
      this.#width = Math.min(widest, Math.max(MIN_WIDTH, this.#width));
      element.style.width = `${this.#width}px`;
    }
    if (!this.#position) return;
    const maxX = Math.max(0, window.innerWidth - element.offsetWidth);
    const maxY = Math.max(0, window.innerHeight - element.offsetHeight);
    element.style.left = `${Math.min(maxX, Math.max(0, this.#position.x))}px`;
    element.style.top = `${Math.min(maxY, Math.max(0, this.#position.y))}px`;
    element.style.right = 'auto';
    element.style.bottom = 'auto';
  }

  /** Holds the window by its top left corner, so resizing grows it down and right. */
  #pin() {
    const box = this.element.getBoundingClientRect();
    this.#position = { x: box.left, y: box.top };
  }

  #button(className: string, icon: string, label: string) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `${controls.button} ${className}`;
    button.innerHTML = icon;
    button.title = label;
    button.setAttribute('aria-label', label);
    return button;
  }

  #save() {
    try {
      if (!this.#position) {
        localStorage.removeItem(STORAGE_KEY);
        return;
      }
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...this.#position, width: this.#width }));
    } catch { /* non-fatal: private browsing or blocked storage */ }
  }

  #load(): Layout | undefined {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Layout | null;
      if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)) return saved;
    } catch { /* non-fatal: unreadable or malformed storage */ }
    return undefined;
  }
}
