import { FlyoverReturnModes } from '@/flyover';
import { FlyoverDirectionChoices, FlyoverFrequencies, type FlyoverRoutes } from '@/flyoverRoutes';
import { MeasurementUnitChoices, type GameSettings, type GameSettingsValues } from '@/settings';
import { isOneOf, type NumericKeys } from '@/utils/types';
import golfIcon from '@phosphor-icons/core/assets/regular/golf.svg?raw';
import speakerIcon from '@phosphor-icons/core/assets/regular/speaker-high.svg?raw';
import cameraIcon from '@phosphor-icons/core/assets/regular/camera.svg?raw';
import videoCameraIcon from '@phosphor-icons/core/assets/regular/video-camera.svg?raw';
import flyoverIcon from '@phosphor-icons/core/assets/regular/airplane-tilt.svg?raw';
import { OnOffOptions, toDomId } from './controlElements';
import { courseRouteOptions, FlyoverReturnOptions, playableRouteOptions } from './flyoverOptions';
import { UISettings, type UISettingsEvents, type UISettingsRow } from './UISettings';
import { stepFormat } from './UISlider';

type UIGameSettingsOptions = {
  /** The settings this panel edits; changes are written straight to it. */
  settings: GameSettings;
  /** Settings the host does not support, e.g. 'elevation' on a course. They are left out of the panel. */
  omit?: (keyof GameSettingsValues)[];
  /** Flyover routes. Adds the route choice to the Flyover camera tab; without it the route rows are left out. */
  flyoverRoutes?: FlyoverRoutes;
  /** Key of the loaded course. Adds a row that picks the route for this course alone. */
  courseKey?: string;
  /** Adds a button to the Flyover camera tab that emits `configureFlyover`. Defaults to false. */
  hasFlyoverSetup?: boolean;
};

type NumericKey = NumericKeys<GameSettingsValues>;

type SliderSpec = { key: NumericKey, label: string, min: number, max: number, step: number, unit: string };

const ROUTE_ROW = 'flyoverRoute';
const COURSE_ROUTE_ROW = 'courseFlyoverRoute';
const CONFIGURE_ROW = 'configureFlyover';

const slider = (key: NumericKey, label: string, min: number, max: number, step: number, unit = ''): SliderSpec =>
  ({ key, label, min, max, step, unit });

const CAMERA_GROUPS: { title: string, icon: string, sliders: SliderSpec[] }[] = [
  {
    title: 'Aiming camera',
    icon: cameraIcon,
    sliders: [
      slider('cameraOffset', 'Sideways shift', -100, 100, 5, '%'),
      slider('cameraHeight', 'Height', 1, 15, 0.5, 'm'),
      slider('cameraDistance', 'Distance', 6, 40, 1, 'm'),
      slider('cameraFov', 'Field of view', 10, 40, 1, '°'),
      slider('aimSpeed', 'Aim speed', 2, 20, 1, '°/s'),
    ],
  },
  {
    title: 'Follow camera',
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
}

/**
 * The standard settings menu: game options, audio and camera tuning, bound to
 * a `GameSettings`. Listen to `settings.on('change')` to apply the values.
 *
 * The Flyover camera tab holds the choices that need no preview: on or off,
 * route, speed and how it ends. Calibrating the flight itself needs seeing it,
 * so the tab can hand over to the host's own panel through `configureFlyover`.
 *
 *   const menu = new UIGameSettings(document.body, { settings });
 *   mainMenu.on('settings', () => menu.open());
 */
export class UIGameSettings extends UISettings<UIGameSettingsEvents> {
  /** The settings the controls read and write. */
  settings: GameSettings;
  /** Routes behind the route rows. */
  flyoverRoutes?: FlyoverRoutes;
  /** Key of the loaded course, for the per-course route row. */
  courseKey?: string;

  #editsOnOpen: Partial<GameSettingsValues> = {};

  constructor(parent: string | Element, options: UIGameSettingsOptions) {
    const { settings, flyoverRoutes, courseKey } = options;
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

    const flyoverRows: UISettingsRow[] = [
      { kind: 'segments', id: 'isFlyoverEnabled', label: 'Hole flyover', options: OnOffOptions, value: values.isFlyoverEnabled ? 'on' : 'off' },
    ];
    if (flyoverRoutes) {
      flyoverRows.push({
        kind: 'select',
        id: ROUTE_ROW,
        label: 'Route',
        options: playableRouteOptions(flyoverRoutes),
        value: flyoverRoutes.defaultChoice,
      });
      if (courseKey) {
        flyoverRows.push({
          kind: 'select',
          id: COURSE_ROUTE_ROW,
          label: 'Route for this course',
          options: courseRouteOptions(flyoverRoutes),
          value: flyoverRoutes.courseChoice(courseKey),
        });
      }
    }
    flyoverRows.push(
      toRow(slider('flyoverSpeed', 'Playback speed', 0.5, 2, 0.25, 'x')),
      {
        kind: 'segments',
        id: 'flyoverReturn',
        label: 'When it ends',
        options: FlyoverReturnOptions,
        value: values.flyoverReturn,
      },
      {
        kind: 'select',
        id: 'flyoverDirection',
        label: 'Direction',
        options: [
          { label: 'Route default', value: 'route' },
          { label: 'Tee to green', value: 'forward' },
          { label: 'Green to tee', value: 'reverse' },
          { label: 'There and back', value: 'roundTrip' },
        ],
        value: values.flyoverDirection,
      },
      {
        kind: 'select',
        id: 'flyoverFrequency',
        label: 'Play on',
        options: [
          { label: 'Every hole', value: 'every' },
          { label: 'First visit only', value: 'first' },
          { label: 'Par 4 and 5 only', value: 'long' },
        ],
        value: values.flyoverFrequency,
      },
    );
    if (options.hasFlyoverSetup) {
      flyoverRows.push({ kind: 'button', id: CONFIGURE_ROW, text: 'Configure flyover camera' });
    }

    const groups: { title: string, icon: string, rows: UISettingsRow[] }[] = [
      {
        title: 'Game',
        icon: golfIcon,
        rows: [
          {
            kind: 'segments',
            id: 'units',
            label: 'Units',
            options: [{ label: 'Metric', value: 'metric' }, { label: 'Imperial', value: 'imperial' }],
            value: values.units,
          },
          toRow(slider('stimp', 'Green speed', 6, 14, 1)),
          toRow(slider('gimme', 'Gimme radius', 1, 6, 0.5, 'm')),
          toRow(slider('elevation', 'Elevation', 0, 3000, 100, 'm')),
        ],
      },
      { title: 'Audio', icon: speakerIcon, rows: [toRow(slider('volume', 'Volume', 0, 100, 5, '%'))] },
      ...CAMERA_GROUPS.map(group => ({ title: group.title, icon: group.icon, rows: group.sliders.map(toRow) })),
      { title: 'Flyover camera', icon: flyoverIcon, rows: flyoverRows },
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
    this.courseKey = courseKey;

    this.on('change', (id, value) => this.#handleChange(id, value));
    this.on('action', (id) => {
      if (id !== CONFIGURE_ROW) return;
      // The calibration panel needs the screen to itself
      this.close();
      this.emit('configureFlyover');
    });
    this.on('reset', () => {
      this.settings.reset();
      this.flyoverRoutes?.resetChoices();
    });
    this.on('open', () => {
      this.#editsOnOpen = this.settings.getEdits();
    });
    // Fires after the controls have reverted, which saved the old values as edits
    this.on('cancel', () => this.settings.restoreEdits(this.#editsOnOpen));
    // Resets and outside edits repaint the controls; setValues does not emit
    this.settings.on('change', () => this.setValues(this.#toControlValues()));
    this.flyoverRoutes?.on('change', () => this.setValues(this.#toControlValues()));
  }

  #handleChange(id: string, value: string | number) {
    if (id === 'isFlyoverEnabled') {
      this.settings.set('isFlyoverEnabled', value === 'on');
    } else if (id === 'flyoverReturn') {
      if (isOneOf(FlyoverReturnModes, value)) this.settings.set('flyoverReturn', value);
    } else if (id === 'flyoverDirection') {
      if (isOneOf(FlyoverDirectionChoices, value)) this.settings.set('flyoverDirection', value);
    } else if (id === 'flyoverFrequency') {
      if (isOneOf(FlyoverFrequencies, value)) this.settings.set('flyoverFrequency', value);
    } else if (id === 'units') {
      if (isOneOf(MeasurementUnitChoices, value)) this.settings.set('units', value);
    } else if (id === ROUTE_ROW) {
      this.flyoverRoutes?.setDefault(String(value));
    } else if (id === COURSE_ROUTE_ROW) {
      if (this.courseKey) this.flyoverRoutes?.setCourse(this.courseKey, String(value));
    } else if (id in this.settings.values) {
      this.settings.set(id as NumericKey, Number(value));
    }
  }

  #toControlValues(): Record<string, string | number> {
    const values: Record<string, string | number> = {
      ...this.settings.values,
      isFlyoverEnabled: this.settings.values.isFlyoverEnabled ? 'on' : 'off',
    };
    if (this.flyoverRoutes) {
      values[ROUTE_ROW] = this.flyoverRoutes.defaultChoice;
      values[COURSE_ROUTE_ROW] = this.flyoverRoutes.courseChoice(this.courseKey);
    }
    return values;
  }
}
