import { type FlyoverRoutes } from '@/flyoverRoutes';
import { SETTING_CHOICES, type GameSettings, type GameSettingsValues } from '@/settings';
import { isOneOf, type NumericKeys } from '@/utils/types';
import golfIcon from '@phosphor-icons/core/assets/regular/golf.svg?raw';
import graphicsIcon from '@phosphor-icons/core/assets/regular/monitor.svg?raw';
import speakerIcon from '@phosphor-icons/core/assets/regular/speaker-high.svg?raw';
import treeIcon from '@phosphor-icons/core/assets/regular/tree.svg?raw';
import cameraIcon from '@phosphor-icons/core/assets/regular/camera.svg?raw';
import videoCameraIcon from '@phosphor-icons/core/assets/regular/video-camera.svg?raw';
import flyoverIcon from '@phosphor-icons/core/assets/regular/airplane-tilt.svg?raw';
import { OnOffOptions, toDomId, type UIChoiceOption } from './controlElements';
import { FlyoverMenuOptions, playerRouteOptions } from './flyoverOptions';
import { UISettings, type UISettingsEvents, type UISettingsRow } from './UISettings';
import { TreeFadeMenuOptions } from './treeFadeOptions';
import { stepFormat } from './UISlider';
import { FlightViewMenuOptions } from './flightViewOptions';

type UIGameSettingsOptions = {
  /** The settings this panel edits; changes are written straight to it. */
  settings: GameSettings;
  /** Settings the host does not support, e.g. 'elevation' on a course. They are left out of the panel. */
  omit?: (keyof GameSettingsValues)[];
  /** Adds the Graphics tab with the flight view window. Defaults to false. */
  hasFlightView?: boolean;
  /** Flyover routes. Adds the route choice to the Flyover camera tab; without it the route rows are left out. */
  flyoverRoutes?: FlyoverRoutes;
  /** Adds a button to the Flyover camera tab that emits `configureFlyover`. Defaults to false. */
  hasFlyoverSetup?: boolean;
  /** Adds a Preview flyover button that emits `previewFlyover`. Defaults to false. */
  hasFlyoverPreview?: boolean;
  /** Adds the Trees tab, for games with planted trees. Defaults to false. */
  hasTrees?: boolean;
};

type NumericKey = NumericKeys<GameSettingsValues>;

type SliderSpec = { key: NumericKey, label: string, min: number, max: number, step: number, unit: string };

const ROUTE_ROW = 'flyoverRoute';
const CONFIGURE_ROW = 'configureFlyover';
const PREVIEW_ROW = 'previewFlyover';
const SHORTCUT_ROW = 'flyoverShortcut';
/** Rows that only show while the flight view is on. */
const FLIGHT_VIEW_ROWS = ['flightViewCamera', 'flightViewSize', 'flightViewFps', 'isFlightViewTrees', 'isFlightViewOcclusion'];

const slider = (key: NumericKey, label: string, min: number, max: number, step: number, unit = ''): SliderSpec =>
  ({ key, label, min, max, step, unit });

const CAMERA_GROUPS: { title: string, icon: string, sliders: SliderSpec[] }[] = [
  {
    title: 'Aim Camera',
    icon: cameraIcon,
    sliders: [
      slider('cameraOffset', 'Camera Offset', -100, 100, 5, '%'),
      slider('cameraHeight', 'Height', 1, 15, 0.5, 'm'),
      slider('cameraDistance', 'Distance', 6, 40, 1, 'm'),
      slider('cameraFov', 'Field of view', 10, 40, 1, '°'),
      slider('aimSpeed', 'Aim speed', 2, 20, 1, '°/s'),
    ],
  },
  {
    title: 'Follow Camera',
    icon: videoCameraIcon,
    sliders: [
      slider('followHeight', 'Height', 2, 20, 0.5, 'm'),
      slider('followDistance', 'Distance', 10, 60, 1, 'm'),
      slider('followFov', 'Field of view', 20, 60, 1, '°'),
      slider('followDelay', 'Start delay', 0, 6, 0.5, 's'),
      slider('followSmoothing', 'Tightness', 0.5, 8, 0.5, ''),
    ],
  },
];

interface UIGameSettingsEvents extends UISettingsEvents {
  /** The flyover setup button was pressed. The menu has closed; open the calibration panel. */
  configureFlyover: () => void;
  /** The preview button was pressed. The menu stays open: `suspend()` it while the flyover plays. */
  previewFlyover: () => void;
  /**
   * The panel closed with values that differ from when it opened. Gives only
   * the changed values. A cancel has already reverted them, so it sends nothing.
   */
  save: (changes: Partial<GameSettingsValues>, route?: string) => void;
}

/**
 * The standard settings menu: game options, audio and camera tuning, bound to
 * a `GameSettings`. Listen to `settings.on('change')` to apply the values.
 *
 * The Flyover Camera tab holds the player's flyover choices, which apply to
 * every hole: auto-play, route, speed, direction and how it ends. Calibrating
 * the flight itself needs seeing it, so the tab can hand over to the host's own
 * panel through `configureFlyover`.
 *
 *   const menu = new UIGameSettings(document.body, { settings });
 *   mainMenu.on('settings', () => menu.open());
 */
export class UIGameSettings extends UISettings<UIGameSettingsEvents> {
  /** The settings the controls read and write. */
  settings: GameSettings;
  /** Routes behind the route row. */
  flyoverRoutes?: FlyoverRoutes;

  #editsOnOpen: Partial<GameSettingsValues> = {};
  #valuesOnOpen?: GameSettingsValues;
  #routeOnOpen?: string;

  constructor(parent: string | Element, options: UIGameSettingsOptions) {
    const { settings, flyoverRoutes } = options;
    const omit = options.omit ?? [];
    const values = settings.values;
    const toRow = ({ key, label, min, max, step, unit }: SliderSpec): UISettingsRow => ({
      kind: 'slider',
      id: key,
      label,
      min,
      max,
      step,
      value: values[key],
      format: stepFormat(step, unit),
    });

    /** A row of buttons for a setting with a fixed list of values. */
    const choice = (id: keyof GameSettingsValues, label: string, choices: UIChoiceOption[]): UISettingsRow =>
      ({ kind: 'segments', id, label, options: choices, value: String(values[id]) });
    /** An On/Off row for a boolean setting. */
    const toggle = (id: keyof GameSettingsValues, label: string): UISettingsRow =>
      ({ kind: 'segments', id, label, options: OnOffOptions, value: values[id] ? 'on' : 'off' });

    const flyoverRows: UISettingsRow[] = [];
    if (options.hasFlyoverPreview) flyoverRows.push({ kind: 'button', id: PREVIEW_ROW, text: 'Preview flyover' });
    flyoverRows.push(
      toggle('isFlyoverEnabled', 'Auto-play flyover'),
      choice('flyoverFrequency', 'Which holes', FlyoverMenuOptions.frequency),
    );
    if (flyoverRoutes) {
      flyoverRows.push({
        kind: 'segments',
        id: ROUTE_ROW,
        label: 'Route',
        options: playerRouteOptions(flyoverRoutes),
        value: flyoverRoutes.choice,
      });
    }
    flyoverRows.push(
      toRow(slider('flyoverSpeed', 'Playback speed', 0.5, 2, 0.25, 'x')),
      choice('flyoverDirection', 'Direction', FlyoverMenuOptions.direction),
      choice('flyoverReturn', 'When it ends', FlyoverMenuOptions.ending),
    );
    if (flyoverRoutes) {
      flyoverRows.push({ kind: 'caption', id: SHORTCUT_ROW, text: 'Press P to play the hole flyover, with auto-play on or off.' });
    }
    if (options.hasFlyoverSetup) {
      flyoverRows.push({ kind: 'button', id: CONFIGURE_ROW, text: 'Configure flyover camera' });
    }

    const groups: { title: string, icon: string, rows: UISettingsRow[] }[] = [
      {
        title: 'General',
        icon: golfIcon,
        rows: [
          {
            kind: 'segments',
            id: 'units',
            label: 'Units',
            options: [{ label: 'Metric', value: 'metric' }, { label: 'Imperial', value: 'imperial' }],
            value: values.units,
          },
          toRow(slider('stimp', 'Stimp Level', 6, 14, 1)),
          toRow(slider('gimme', 'Gimme radius', 1, 6, 0.5, 'm')),
          toRow(slider('elevation', 'Elevation', 0, 3000, 100, 'm')),
        ],
      },
      { title: 'Audio', icon: speakerIcon, rows: [toRow(slider('volume', 'Volume', 0, 100, 5, '%'))] },
      ...(options.hasFlightView ? [{
        title: 'Graphics',
        icon: graphicsIcon,
        rows: [
          toggle('isFlightViewEnabled', 'Flight view window'),
          choice('flightViewCamera', 'View from', FlightViewMenuOptions.camera),
          choice('flightViewSize', 'Window size', FlightViewMenuOptions.size),
          toRow(slider('flightViewFps', 'Frame rate', 10, 60, 5, 'fps')),
          toggle('isFlightViewTrees', 'Show trees'),
          toggle('isFlightViewOcclusion', 'Fade trees blocking it'),
        ],
      }] : []),
      ...CAMERA_GROUPS.map(group => ({
        title: group.title,
        icon: group.icon,
        rows: group.sliders.map(toRow),
      })),
      { title: 'Flyover Camera', icon: flyoverIcon, rows: flyoverRows },
      ...(options.hasTrees ? [{
        title: 'Trees',
        icon: treeIcon,
        rows: [
          choice('treeFadeMode', 'Trees blocking the ball', TreeFadeMenuOptions.mode),
          toRow(slider('treeFadeAmount', 'See-through', 20, 95, 5, '%')),
          toRow(slider('treeFadeTime', 'Fade time', 0, 2, 0.1, 's')),
          toRow(slider('treeFadeWidth', 'Width around the view', 0, 10, 0.5, 'm')),
          toggle('isTreeFadeNearCamera', 'Also fade near camera'),
        ],
      }] : []),
    ];

    const rows: UISettingsRow[] = [];
    for (const group of groups) {
      const shown = group.rows.filter(row => !omit.includes(row.id as keyof GameSettingsValues));
      if (shown.length === 0) continue;
      rows.push({ kind: 'heading', id: toDomId(group.title), label: group.title, icon: group.icon }, ...shown);
    }

    super(parent, { title: 'Settings', rows, confirmLabel: 'Done', resetLabel: 'Reset to defaults' });
    this.settings = settings;
    this.flyoverRoutes = flyoverRoutes;

    this.on('change', (id, value) => this.#handleChange(id, value));
    this.on('action', (id) => {
      if (id === PREVIEW_ROW) this.emit('previewFlyover');
      if (id !== CONFIGURE_ROW) return;
      // The calibration panel needs the screen to itself
      this.close();
      this.emit('configureFlyover');
    });
    this.on('reset', () => {
      this.settings.reset();
      this.flyoverRoutes?.resetChoice();
    });
    this.on('open', () => {
      this.#editsOnOpen = this.settings.getEdits();
      this.#valuesOnOpen = { ...this.settings.values };
      this.#routeOnOpen = this.flyoverRoutes?.choice;
    });
    // Fires after the controls have reverted, which saved the old values as edits
    this.on('cancel', () => this.settings.restoreEdits(this.#editsOnOpen));
    this.on('close', () => this.#emitChanges());
    // Resets and outside edits repaint the controls; setValues does not emit
    this.settings.on('change', () => this.setValues(this.#toControlValues()));
    this.flyoverRoutes?.on('change', () => this.setValues(this.#toControlValues()));
    const revealFlightView = () => this.setRowsVisible(FLIGHT_VIEW_ROWS, this.settings.values.isFlightViewEnabled);
    this.settings.on('change', revealFlightView);
    revealFlightView();
  }

  #emitChanges() {
    const before = this.#valuesOnOpen;
    if (!before) return;
    const changes: Record<string, unknown> = {};
    for (const key of Object.keys(before) as (keyof GameSettingsValues)[]) {
      if (this.settings.values[key] !== before[key]) changes[key] = this.settings.values[key];
    }
    const route = this.flyoverRoutes?.choice;
    const isRouteChanged = route !== this.#routeOnOpen;
    if (Object.keys(changes).length === 0 && !isRouteChanged) return;
    this.emit('save', changes as Partial<GameSettingsValues>, isRouteChanged ? route : undefined);
  }

  /** Writes one edited control back to the settings, as the type that setting has. */
  #handleChange(id: string, value: string | number) {
    if (id === ROUTE_ROW) {
      this.flyoverRoutes?.setChoice(String(value));
      return;
    }
    if (!(id in this.settings.values)) return;
    const key = id as keyof GameSettingsValues;
    const choices = SETTING_CHOICES[key];
    if (choices) {
      if (isOneOf(choices, value)) this.settings.set(key, value as GameSettingsValues[typeof key]);
    } else if (typeof this.settings.values[key] === 'boolean') {
      this.settings.set(key, value === 'on');
    } else {
      this.settings.set(key, Number(value));
    }
  }

  #toControlValues(): Record<string, string | number> {
    const values: Record<string, string | number> = {};
    for (const [key, value] of Object.entries(this.settings.values)) {
      values[key] = typeof value === 'boolean' ? (value ? 'on' : 'off') : value;
    }
    if (this.flyoverRoutes) values[ROUTE_ROW] = this.flyoverRoutes.choice;
    return values;
  }
}
