import controls from '@/css/controls.module.css';
import styles from '@/css/ui.module.css';
import { type HoleFlyover, type HoleFlyoverWaypoints } from '@/flyover';
import { type FlyoverCalibration, type FlyoverRoutes } from '@/flyoverRoutes';
import { type GameSettings } from '@/settings';
import { createButton, createLabelRow, createText } from './controlElements';
import { playableRouteOptions } from './flyoverOptions';
import { UIElementBase } from './UIElementBase';
import { UISelect } from './UISelect';
import { stepFormat, UISlider } from './UISlider';

type UIFlyoverSettingsOptions = {
  /** The flyover this panel calibrates and drives. */
  flyover: HoleFlyover;
  /** The route choice, and the calibration every route shares. */
  routes: FlyoverRoutes;
  /** The player's speed, direction and return choices, which the preview flies with. */
  settings: GameSettings;
  /** The points of the current hole's flyover, or undefined when the game gives it none, as in mini golf. */
  getWaypoints: () => HoleFlyoverWaypoints | undefined;
  /** Start with only the header showing. Defaults to false. */
  collapsed?: boolean;
};

type CalibrationRow = {
  key: keyof FlyoverCalibration;
  label: string;
  min: number;
  max: number;
  step: number;
  unit: string;
};

const CALIBRATION_GROUPS: { title: string, rows: CalibrationRow[] }[] = [
  {
    title: 'Camera',
    rows: [
      { key: 'heightScale', label: 'Height', min: 0.5, max: 2, step: 0.05, unit: 'x' },
      { key: 'distanceScale', label: 'Distance', min: 0.5, max: 2, step: 0.05, unit: 'x' },
      { key: 'fovOffsetDeg', label: 'Field of view', min: -15, max: 20, step: 1, unit: '°' },
    ],
  },
  {
    title: 'Timing',
    rows: [
      { key: 'easeFraction', label: 'Ease in/out', min: 0, max: 0.5, step: 0.01, unit: '' },
    ],
  },
  {
    title: 'Hole rules',
    rows: [
      { key: 'shortHoleLength', label: 'Flat below', min: 0, max: 300, step: 10, unit: 'm' },
      { key: 'minHoleLength', label: 'Skip below', min: 0, max: 200, step: 10, unit: 'm' },
    ],
  },
];

const COPY_FEEDBACK_MS = 1500;

interface UIFlyoverSettingsEvents {
  /** The panel was shown. */
  open: () => void;
  /** The panel was hidden. */
  close: () => void;
}

/**
 * Calibration panel for the hole flyover, docked on the right while the HUD is
 * hidden. It has one route picker, the same choice as in the settings menu, and
 * one set of calibration sliders that every route shares, saved in
 * `FlyoverRoutes`. The player's other choices (auto-play, speed, direction and
 * how it ends) are only in the settings menu. Above the sliders sit the
 * transport controls: replay, pause, skip and a scrubber.
 *
 * Replay shrinks the panel to those transport controls along the bottom, so the
 * flight is seen as players see it; Edit brings the full panel back.
 *
 * Edits apply to the running flight at once. Call `update()` once per frame to
 * keep the status line and scrubber current.
 */
export class UIFlyoverSettings extends UIElementBase<UIFlyoverSettingsEvents> {
  /** The flyover being calibrated. */
  flyover: HoleFlyover;
  /** Where the route choice and the calibration are read and saved. */
  routes: FlyoverRoutes;
  /** The player's playback choices. */
  settings: GameSettings;
  /** True while the panel is showing. */
  isOpen = false;
  /** True while only the header shows. */
  isCollapsed: boolean;
  /** True while the panel is shrunk to the transport bar. */
  isPreviewing = false;

  #getWaypoints: () => HoleFlyoverWaypoints | undefined;
  #header: HTMLButtonElement;
  #status: HTMLElement;
  #scrub: UISlider;
  #pauseButton: HTMLButtonElement;
  #replayButton: HTMLButtonElement;
  #editButton: HTMLButtonElement;
  #copyButton: HTMLButtonElement;
  #routeSelect: UISelect;
  #sliders = new Map<keyof FlyoverCalibration, UISlider>();
  /** Id of the route in the preview. A random choice draws a new one on each replay. */
  #previewRoute: string;
  #lastStatus = '';
  #notice = '';

  constructor(parent: string | Element, options: UIFlyoverSettingsOptions) {
    super(parent);
    this.flyover = options.flyover;
    this.routes = options.routes;
    this.settings = options.settings;
    this.isCollapsed = options.collapsed ?? false;
    this.#getWaypoints = options.getWaypoints;
    this.#previewRoute = this.routes.routes[0].id;

    this.element.className = `${controls.panel} ${controls.compact} ${styles.flyoverPanel}`;
    this.element.setAttribute('role', 'dialog');
    this.element.setAttribute('aria-label', 'Flyover camera');
    this.element.toggleAttribute('hidden', true);

    this.#header = document.createElement('button');
    this.#header.type = 'button';
    this.#header.className = controls.panelHeader;
    this.#header.textContent = 'Flyover camera';
    this.#header.addEventListener('click', () => this.toggle());

    // Transport stays put above the sliders so a preview is always one press away
    const transport = document.createElement('div');
    transport.className = controls.panelSection;

    this.#status = document.createElement('div');
    this.#status.className = controls.caption;
    transport.append(this.#status);

    this.#scrub = new UISlider(transport, { min: 0, max: 1, step: 0.001, showValue: false, label: 'Flight progress' });
    this.#scrub.on('change', (progress) => {
      // Scrubbing implies looking at one frame, so hold it there
      this.#setPaused(true);
      this.flyover.seek(progress);
    });

    const buttons = document.createElement('div');
    buttons.className = controls.buttonRow;
    this.#pauseButton = createButton('Pause', () => this.#setPaused(!this.flyover.isPaused));
    this.#replayButton = createButton('Replay', () => {
      if (this.replay()) this.#setPreviewing(true);
    });
    // Only in the preview bar: the way back to the full panel
    this.#editButton = createButton('Edit', () => {
      this.#setPreviewing(false);
      this.#replayButton.focus();
    });
    this.#editButton.hidden = true;
    buttons.append(
      this.#replayButton,
      this.#pauseButton,
      createButton('Skip', () => {
        this.#setPaused(false);
        this.flyover.skip();
      }),
      this.#editButton,
    );
    transport.append(buttons);

    const body = document.createElement('div');
    body.className = `${controls.panelBody} ${controls.scrollArea}`;

    this.#routeSelect = new UISelect(this.#addRow(body, 'Route', 'route'), {
      options: playableRouteOptions(this.routes),
      labelledBy: 'ui-flyover-label-route',
      id: 'ui-flyover-input-route',
    });
    this.#routeSelect.on('change', (value) => {
      this.routes.setChoice(value);
      this.replay();
    });
    body.append(createText(
      controls.caption,
      'The sliders apply to every route. Auto-play, speed, direction and ending are in Settings, Flyover Camera.',
    ));

    for (const group of CALIBRATION_GROUPS) {
      body.append(createText(controls.sectionHeading, group.title));
      for (const row of group.rows) this.#addSlider(body, row);
    }

    const footer = document.createElement('div');
    footer.className = controls.footer;
    this.#copyButton = createButton('Copy JSON', () => this.#copy());
    footer.append(
      createButton('Reset calibration', () => {
        this.routes.resetCalibration();
        this.#applyTuning();
      }),
      this.#copyButton,
      createButton('Done', () => this.close(), `${controls.button} ${controls.buttonPrimary}`),
    );

    this.element.append(this.#header, transport, body, footer);

    // A choice made in the settings menu, or a reset, repaints here
    this.routes.on('change', () => this.#render());

    this.#renderCollapsed();
    this.#render();
  }

  /** Shows the panel and plays the flyover so there is something to look at. */
  open() {
    if (this.isOpen) return;
    this.isOpen = true;
    this.element.toggleAttribute('hidden', false);
    this.#setPaused(false);
    this.replay();
    this.emit('open');
  }

  /** Hides the panel and hands the camera back to the tee view. */
  close() {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.element.toggleAttribute('hidden', true);
    this.#setPreviewing(false);
    this.#setPaused(false);
    this.flyover.skip();
    this.emit('close');
  }

  toggle() {
    this.isCollapsed = !this.isCollapsed;
    this.#renderCollapsed();
  }

  /** Plays the flyover again on the chosen route. Returns false when the hole has none. */
  replay() {
    this.#setPaused(false);
    this.#previewRoute = this.routes.resolve();
    this.#applyTuning();
    const waypoints = this.#getWaypoints();
    const hasFlyover = !!waypoints && this.flyover.start(waypoints);
    this.#notice = hasFlyover ? '' : 'No flyover on this hole: it is shorter than "Skip below", or it is mini golf.';
    return hasFlyover;
  }

  /** Refreshes the status line and scrubber. Call once per frame. */
  update() {
    if (!this.isOpen || this.isCollapsed) return;
    const flyover = this.flyover;
    const elapsed = flyover.progress * flyover.duration;
    const status = this.#notice
      || `${this.routes.route(this.#previewRoute).label} · ${flyover.phase} · ${elapsed.toFixed(1)} / ${flyover.duration.toFixed(1)} s · ${flyover.holeLength.toFixed(0)} m`;
    if (status !== this.#lastStatus) {
      this.#lastStatus = status;
      this.#status.textContent = status;
    }
    if (flyover.isActive && document.activeElement !== this.#scrub.input) {
      this.#scrub.value = flyover.progress;
    }
  }

  #tune(values: Partial<FlyoverCalibration>) {
    this.routes.setCalibration(values);
    this.#applyTuning();
  }

  /** Gives the flyover the previewed route with the calibration and the player's playback choices. */
  #applyTuning() {
    this.routes.applyTo(this.flyover, this.#previewRoute, this.settings.values);
  }

  #addRow(body: HTMLElement, label: string, id: string): HTMLElement {
    const row = createLabelRow(label, `ui-flyover-label-${id}`);
    body.append(row);
    return row;
  }

  #addSlider(body: HTMLElement, { key, label, min, max, step, unit }: CalibrationRow) {
    const slider = new UISlider(this.#addRow(body, label, key), {
      min,
      max,
      step,
      labelledBy: `ui-flyover-label-${key}`,
      id: `ui-flyover-input-${key}`,
      format: stepFormat(step, unit),
    });
    slider.on('change', (value) => this.#tune({ [key]: value }));
    this.#sliders.set(key, slider);
  }

  #renderCollapsed() {
    this.element.classList.toggle(controls.panelCollapsed, this.isCollapsed);
    this.#header.setAttribute('aria-expanded', String(!this.isCollapsed));
  }

  #setPreviewing(isPreviewing: boolean) {
    this.isPreviewing = isPreviewing;
    this.element.classList.toggle(controls.panelBar, isPreviewing);
    this.element.classList.toggle(styles.flyoverPanelBar, isPreviewing);
    this.#editButton.hidden = !isPreviewing;
  }

  #setPaused(isPaused: boolean) {
    this.flyover.isPaused = isPaused;
    this.#pauseButton.textContent = isPaused ? 'Resume' : 'Pause';
    this.#pauseButton.setAttribute('aria-pressed', String(isPaused));
  }

  /** Paints the controls from the saved route choice and calibration. */
  #render() {
    const calibration = this.routes.calibration;
    for (const [key, slider] of this.#sliders) slider.value = calibration[key];
    this.#routeSelect.value = this.routes.choice;
  }

  async #copy() {
    const json = JSON.stringify(this.routes.calibration, null, 2);
    const button = this.#copyButton;
    try {
      await navigator.clipboard.writeText(json);
      button.textContent = 'Copied';
    } catch {
      // Clipboard needs a secure context and focus; the console always works
      console.warn('[flyover] Clipboard unavailable. Calibration:', json);
      button.textContent = 'See console';
    }
    setTimeout(() => { button.textContent = 'Copy JSON'; }, COPY_FEEDBACK_MS);
  }
}
