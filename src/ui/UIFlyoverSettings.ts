import controls from '@/css/controls.module.css';
import styles from '@/css/ui.module.css';
import { FlyoverReturnModes, type HoleFlyover, type HoleFlyoverTuning, type HoleFlyoverWaypoints } from '@/flyover';
import { type FlyoverRoutes, type FlyoverRouteTuningKey } from '@/flyoverRoutes';
import { type GameSettings } from '@/settings';
import { isOneOf } from '@/utils/types';
import routeIcon from '@phosphor-icons/core/assets/regular/path.svg?raw';
import timerIcon from '@phosphor-icons/core/assets/regular/timer.svg?raw';
import pathIcon from '@phosphor-icons/core/assets/regular/bezier-curve.svg?raw';
import cameraIcon from '@phosphor-icons/core/assets/regular/video-camera.svg?raw';
import rulesIcon from '@phosphor-icons/core/assets/regular/flag.svg?raw';
import { createButton, createLabelRow, createText, OnOffOptions, toDomId, type UIChoiceOption } from './controlElements';
import { courseRouteOptions, FlyoverReturnOptions, playableRouteOptions, routeOptions } from './flyoverOptions';
import { UIElementBase } from './UIElementBase';
import { UISegmentedControl } from './UISegmentedControl';
import { UISelect } from './UISelect';
import { stepFormat, UISlider } from './UISlider';
import { UITabs } from './UITabs';

type UIFlyoverSettingsOptions = {
  /** The flyover this panel calibrates and drives. */
  flyover: HoleFlyover;
  /** Routes to calibrate. Edits are saved per route. */
  routes: FlyoverRoutes;
  /** Where the on/off, playback speed and return choices live. */
  settings: GameSettings;
  /** Key of the loaded course, for the per-course route choice. Without it that row is left out. */
  courseKey?: string;
  /** The points of the current hole's flyover, or undefined when the game gives it none, as in mini golf. */
  getWaypoints: () => HoleFlyoverWaypoints | undefined;
  /** Start with only the header showing. Defaults to false. */
  collapsed?: boolean;
};

type TuningRow = {
  key: FlyoverRouteTuningKey;
  label: string;
  min: number;
  max: number;
  step: number;
  unit: string;
};

type TuningTab = {
  title: string;
  icon: string;
  rows: TuningRow[];
};

const TUNING_TABS: TuningTab[] = [
  {
    title: 'Timing',
    icon: timerIcon,
    rows: [
      { key: 'speed', label: 'Route pace', min: 0.25, max: 3, step: 0.05, unit: 'x' },
      { key: 'baseDuration', label: 'Base duration', min: 1, max: 12, step: 0.5, unit: 's' },
      { key: 'durationPerMeter', label: 'Per metre', min: 0, max: 0.06, step: 0.002, unit: 's/m' },
      { key: 'maxDuration', label: 'Max duration', min: 4, max: 30, step: 0.5, unit: 's' },
      { key: 'easeFraction', label: 'Ease in/out', min: 0, max: 0.5, step: 0.01, unit: '' },
      { key: 'endHold', label: 'Hold on green', min: 0, max: 4, step: 0.1, unit: 's' },
      { key: 'blendTime', label: 'Return time', min: 0, max: 3, step: 0.05, unit: 's' },
    ],
  },
  {
    title: 'Path',
    icon: pathIcon,
    rows: [
      { key: 'teeBack', label: 'Start behind tee', min: 0, max: 80, step: 1, unit: 'm' },
      { key: 'teeHeight', label: 'Tee height', min: 3, max: 80, step: 1, unit: 'm' },
      { key: 'midHeight', label: 'Mid height', min: 5, max: 150, step: 1, unit: 'm' },
      { key: 'endHeight', label: 'Green height', min: 2, max: 60, step: 1, unit: 'm' },
      { key: 'endDistance', label: 'Stop short of pin', min: 10, max: 120, step: 1, unit: 'm' },
      { key: 'orbitDeg', label: 'Green sweep', min: -120, max: 120, step: 5, unit: '°' },
      { key: 'clearanceStart', label: 'Clearance at tee', min: 0, max: 60, step: 1, unit: 'm' },
      { key: 'clearanceEnd', label: 'Clearance at green', min: 0, max: 40, step: 1, unit: 'm' },
    ],
  },
  {
    title: 'Camera',
    icon: cameraIcon,
    rows: [
      { key: 'lookAhead', label: 'Look ahead', min: 10, max: 250, step: 5, unit: 'm' },
      { key: 'lookSmoothing', label: 'Look damping', min: 0.5, max: 12, step: 0.5, unit: '/s' },
      { key: 'fovDeg', label: 'Field of view', min: 15, max: 80, step: 1, unit: '°' },
      { key: 'bankDeg', label: 'Bank into turns', min: 0, max: 20, step: 0.5, unit: '°' },
    ],
  },
  {
    title: 'Hole rules',
    icon: rulesIcon,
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
 * Settings panel for the hole flyover, docked on the right while the HUD is
 * hidden. The Route tab holds the same choices as the settings menu (on or
 * off, route, playback speed, return style) plus which route the other tabs
 * calibrate and preview. Those tabs carry a slider for every tuning value;
 * each route keeps its own, saved in `FlyoverRoutes`. Above the tabs sit the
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
  /** Where each route's calibration is read and saved. */
  routes: FlyoverRoutes;
  /** The player's playback choices. */
  settings: GameSettings;
  /** Key of the loaded course, for the per-course route row. */
  courseKey?: string;
  /** True while the panel is showing. */
  isOpen = false;
  /** True while only the header shows. */
  isCollapsed: boolean;
  /** True while the panel is shrunk to the transport bar. */
  isPreviewing = false;
  /** Id of the route the tuning tabs edit and the preview plays. */
  editingRoute: string;

  #getWaypoints: () => HoleFlyoverWaypoints | undefined;
  #header: HTMLButtonElement;
  #status: HTMLElement;
  #scrub: UISlider;
  #pauseButton: HTMLButtonElement;
  #replayButton: HTMLButtonElement;
  #editButton: HTMLButtonElement;
  #copyButton: HTMLButtonElement;
  #editSelect: UISelect;
  #defaultSelect: UISelect;
  #courseSelect?: UISelect;
  #enabled: UISegmentedControl;
  #speed: UISlider;
  #returnMode: UISegmentedControl;
  #sliders = new Map<FlyoverRouteTuningKey, UISlider>();
  #lastStatus = '';
  #notice = '';

  constructor(parent: string | Element, options: UIFlyoverSettingsOptions) {
    super(parent);
    this.flyover = options.flyover;
    this.routes = options.routes;
    this.settings = options.settings;
    this.courseKey = options.courseKey;
    this.isCollapsed = options.collapsed ?? false;
    this.#getWaypoints = options.getWaypoints;

    // Calibrate whichever route would play here; a random choice starts on the first
    const choice = this.routes.effectiveChoice(this.courseKey);
    this.editingRoute = this.routes.hasRoute(choice) ? choice : this.routes.routes[0].id;

    this.element.className = `${controls.panel} ${controls.compact} ${styles.flyoverPanel}`;
    this.element.setAttribute('role', 'dialog');
    this.element.setAttribute('aria-label', 'Flyover camera');
    this.element.toggleAttribute('hidden', true);

    this.#header = document.createElement('button');
    this.#header.type = 'button';
    this.#header.className = controls.panelHeader;
    this.#header.textContent = 'Flyover camera';
    this.#header.addEventListener('click', () => this.toggle());

    // Transport stays put above the tabs so a preview is always one press away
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

    const tabs = new UITabs(this.element, { idPrefix: 'ui-flyover' });

    // Route tab: choices that also live in the settings menu, then the route being calibrated
    const routePane = tabs.add('Route', routeIcon, 'route');

    this.#editSelect = this.#addSelect(routePane, 'Calibrate', routeOptions(this.routes), 'editing');
    this.#editSelect.on('change', (value) => this.#edit(value));
    routePane.append(
      createText(controls.caption, 'The Timing, Path, Camera and Hole rules tabs change this route. Replay previews it.'),
      createText(controls.sectionHeading, 'Which route plays'),
    );

    this.#defaultSelect = this.#addSelect(routePane, 'Route', playableRouteOptions(this.routes), 'default');
    this.#defaultSelect.on('change', (value) => this.routes.setDefault(value));
    if (this.courseKey) {
      this.#courseSelect = this.#addSelect(routePane, 'This course', courseRouteOptions(this.routes), 'course');
      this.#courseSelect.on('change', (value) => {
        if (this.courseKey) this.routes.setCourse(this.courseKey, value);
      });
    }

    routePane.append(createText(controls.sectionHeading, 'Playback'));

    this.#enabled = this.#addSegments(routePane, 'Hole flyover', OnOffOptions, 'enabled');
    this.#enabled.on('change', (value) => this.settings.set('isFlyoverEnabled', value === 'on'));
    this.#speed = this.#addSlider(routePane, { label: 'Playback speed', min: 0.5, max: 2, step: 0.25, unit: 'x' }, 'playback-speed');
    this.#speed.on('change', (value) => this.settings.set('flyoverSpeed', value));
    this.#returnMode = this.#addSegments(routePane, 'When it ends', FlyoverReturnOptions, 'return');
    this.#returnMode.on('change', (value) => {
      if (isOneOf(FlyoverReturnModes, value)) this.settings.set('flyoverReturn', value);
    });

    for (const tab of TUNING_TABS) {
      const pane = tabs.add(tab.title, tab.icon, toDomId(tab.title));
      for (const row of tab.rows) {
        const slider = this.#addSlider(pane, row, row.key);
        slider.on('change', (value) => this.#tune({ [row.key]: value }));
        this.#sliders.set(row.key, slider);
      }
    }

    const footer = document.createElement('div');
    footer.className = controls.footer;
    this.#copyButton = createButton('Copy JSON', () => this.#copy());
    footer.append(
      createButton('Reset route', () => {
        this.routes.resetTuning(this.editingRoute);
        this.#applyTuning();
      }),
      this.#copyButton,
      createButton('Done', () => this.close(), `${controls.button} ${controls.buttonPrimary}`),
    );

    this.element.prepend(this.#header, transport);
    this.element.append(footer);

    // Choices made in the settings menu, or by a reset, repaint here and
    // reach the flyover on its next start
    this.settings.on('change', () => this.#render());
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

  /** Plays the flyover again on the route being calibrated. Returns false when the hole has none. */
  replay() {
    this.#setPaused(false);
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
      || `${this.routes.route(this.editingRoute).label} · ${flyover.phase} · ${elapsed.toFixed(1)} / ${flyover.duration.toFixed(1)} s · ${flyover.holeLength.toFixed(0)} m`;
    if (status !== this.#lastStatus) {
      this.#lastStatus = status;
      this.#status.textContent = status;
    }
    if (flyover.isActive && document.activeElement !== this.#scrub.input) {
      this.#scrub.value = flyover.progress;
    }
  }

  #edit(id: string) {
    if (!this.routes.hasRoute(id)) return;
    this.editingRoute = id;
    this.#render();
    this.replay();
  }

  #tune(values: Partial<HoleFlyoverTuning>) {
    this.routes.setTuning(this.editingRoute, values);
    this.#applyTuning();
  }

  /** Gives the flyover the route being calibrated with the player's playback choices. */
  #applyTuning() {
    this.routes.applyTo(this.flyover, this.editingRoute, this.settings.values);
  }

  #addRow(pane: HTMLElement, label: string, id: string): HTMLElement {
    const row = createLabelRow(label, `ui-flyover-label-${id}`);
    pane.append(row);
    return row;
  }

  #addSelect(pane: HTMLElement, label: string, options: UIChoiceOption[], id: string) {
    const row = this.#addRow(pane, label, id);
    return new UISelect(row, { options, labelledBy: `ui-flyover-label-${id}`, id: `ui-flyover-input-${id}` });
  }

  #addSegments(pane: HTMLElement, label: string, options: UIChoiceOption[], id: string) {
    const row = this.#addRow(pane, label, id);
    return new UISegmentedControl(row, { options, labelledBy: `ui-flyover-label-${id}` });
  }

  #addSlider(pane: HTMLElement, { label, min, max, step, unit }: Omit<TuningRow, 'key'>, id: string) {
    const row = this.#addRow(pane, label, id);
    return new UISlider(row, {
      min,
      max,
      step,
      labelledBy: `ui-flyover-label-${id}`,
      id: `ui-flyover-input-${id}`,
      format: stepFormat(step, unit),
    });
  }

  #renderCollapsed() {
    this.element.classList.toggle(controls.panelCollapsed, this.isCollapsed);
    this.element.classList.toggle(styles.flyoverPanelCollapsed, this.isCollapsed);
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

  /** Paints every control from the saved choices and the route being calibrated. */
  #render() {
    const tuning = this.routes.tuning(this.editingRoute);
    for (const [key, slider] of this.#sliders) slider.value = tuning[key];
    this.#editSelect.value = this.editingRoute;
    this.#defaultSelect.value = this.routes.defaultChoice;
    if (this.#courseSelect) this.#courseSelect.value = this.routes.courseChoice(this.courseKey);
    this.#enabled.value = this.settings.values.isFlyoverEnabled ? 'on' : 'off';
    this.#speed.value = this.settings.values.flyoverSpeed;
    this.#returnMode.value = this.settings.values.flyoverReturn;
  }

  async #copy() {
    const json = JSON.stringify({ route: this.editingRoute, ...this.routes.tuning(this.editingRoute) }, null, 2);
    const button = this.#copyButton;
    try {
      await navigator.clipboard.writeText(json);
      button.textContent = 'Copied';
    } catch {
      // Clipboard needs a secure context and focus; the console always works
      console.warn('[flyover] Clipboard unavailable. Route tuning:', json);
      button.textContent = 'See console';
    }
    setTimeout(() => { button.textContent = 'Copy JSON'; }, COPY_FEEDBACK_MS);
  }
}
