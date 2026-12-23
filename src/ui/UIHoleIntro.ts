import styles from '@/css/ui.module.css';
import { UnitConversions, type UnitsAware } from '@/utils/units';
import { UIElementBase } from './UIElementBase';

type UIHoleIntroOptions = {
  /** Units for the hole length. Defaults to 'metric'. */
  units?: OpenGolfSim.MeasurementUnits;
  /** Line shown under the hole details. Defaults to 'Tap or press any key to skip'. */
  skipHint?: string;
};

/** What the title card says about a hole. */
export type UIHoleIntroDetails = {
  /** Hole number as shown on the card. */
  number: string;
  /** The hole's par. */
  par: number;
  /** Hole length in metres. */
  length: number;
};

const MODIFIER_KEYS = new Set(['Meta', 'Control', 'Alt', 'Shift']);

interface UIHoleIntroEvents {
  /** The player tapped the screen or pressed a key while the card was showing. */
  skip: () => void;
}

/**
 * Title card for a hole preview: hole number, par and length over the lower
 * left of the screen. While it shows, a tap anywhere on the game or any key
 * emits `skip`. Also owns the full-screen fade used by `HoleFlyover` in
 * 'fade' return mode.
 */
export class UIHoleIntro extends UIElementBase<UIHoleIntroEvents> implements UnitsAware {
  /** Units the hole length is shown in. */
  units: OpenGolfSim.MeasurementUnits;
  /** True while the card is showing. */
  isOpen = false;

  #details?: UIHoleIntroDetails;
  #title: HTMLElement;
  #meta: HTMLElement;
  #fade: HTMLElement;
  #fadeLevel = 0;
  #shownAt = 0;
  #handleKeyDown = (event: KeyboardEvent) => {
    // The key press that started the flyover is still being dispatched when the
    // card appears, and holding it down repeats; neither is a skip
    if (event.repeat || event.timeStamp <= this.#shownAt) return;
    if (MODIFIER_KEYS.has(event.key) || event.metaKey || event.ctrlKey || event.altKey) return;
    // Keys typed into a panel control (a tuning slider, a button) are not a skip
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLButtonElement) return;
    this.emit('skip');
  };

  constructor(parent: string | Element, options: UIHoleIntroOptions = {}) {
    super(parent);
    this.units = options.units ?? 'metric';
    this.element.className = styles.holeIntro;
    this.element.addEventListener('pointerdown', () => this.emit('skip'));

    const card = document.createElement('div');
    card.className = styles.holeIntroCard;

    this.#title = document.createElement('div');
    this.#title.className = styles.holeIntroTitle;

    this.#meta = document.createElement('div');
    this.#meta.className = styles.holeIntroMeta;

    const hint = document.createElement('div');
    hint.className = styles.holeIntroHint;
    hint.textContent = options.skipHint ?? 'Tap or press any key to skip';

    card.append(this.#title, this.#meta, hint);
    this.element.append(card);

    this.#fade = document.createElement('div');
    this.#fade.className = styles.holeIntroFade;
    this.parent.append(this.#fade);
  }

  update(details: UIHoleIntroDetails) {
    this.#details = details;
    const length = this.units === 'imperial'
      ? `${UnitConversions.metersToYards(details.length).toFixed(0)} yd`
      : `${details.length.toFixed(0)} m`;
    this.#title.textContent = `Hole ${details.number}`;
    this.#meta.textContent = `Par ${details.par} · ${length}`;
  }

  /** Switches units in place and refreshes the hole length. */
  setUnits(units: OpenGolfSim.MeasurementUnits) {
    if (!units || units === this.units) return;
    this.units = units;
    if (this.#details) this.update(this.#details);
  }

  show() {
    if (this.isOpen) return;
    this.isOpen = true;
    this.#shownAt = performance.now();
    this.element.classList.add(styles.holeIntroOpen);
    window.addEventListener('keydown', this.#handleKeyDown);
  }

  hide() {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.element.classList.remove(styles.holeIntroOpen);
    window.removeEventListener('keydown', this.#handleKeyDown);
  }

  /** Sets the full-screen fade, 0 (clear) to 1 (black). */
  setFade(level: number) {
    // Called every frame; only touch the DOM when the level actually moves
    const clamped = Math.min(1, Math.max(0, level));
    if (clamped === this.#fadeLevel) return;
    this.#fadeLevel = clamped;
    this.#fade.style.opacity = String(clamped);
  }
}
