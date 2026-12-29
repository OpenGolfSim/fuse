import EventEmitter from 'eventemitter3';
import { type CameraSettingsValues } from '@/camera';
import { FlyoverReturnModes } from '@/flyover';
import { DefaultFlyoverPlayback, FlyoverDirectionChoices, FlyoverFrequencies, type FlyoverPlayback } from '@/flyoverRoutes';
import { DefaultFlightViewSettings, FlightViewCameras, FlightViewSizes, type FlightViewSettings } from '@/flightView';
import { isOneOf } from '@/utils/types';
import { DefaultTreeFadeSettings, TreeFadeModes, type TreeFadeSettings } from '@/treeFade';
import { DefaultGimmeDistances } from '@/utils/data';

/** The unit systems the UI can show. */
export const MeasurementUnitChoices: readonly OpenGolfSim.MeasurementUnits[] = ['metric', 'imperial'];

/** Every player-adjustable value. Units are noted per field; SI unless stated. */
export type GameSettingsValues =
  & CameraSettingsValues
  & FlyoverPlayback
  & TreeFadeSettings
  & FlightViewSettings
  & {
    /** Units shown in the UI; physics always stays in SI. */
    units: OpenGolfSim.MeasurementUnits;
    /** Green speed as a stimp reading in feet. */
    stimp: number;
    /** Radius around the cup in metres inside which a putt is conceded. */
    gimme: number;
    /** Altitude in metres; thinner air carries the ball further. */
    elevation: number;
    /** Auto-play: flies the hole preview when a hole starts. When off, a player can still play it on request. */
    isFlyoverEnabled: boolean;
    /** Master sound volume in percent. */
    volume: number;
  };

/** Values limited to a list; a value outside it is ignored. */
export const SETTING_CHOICES: Partial<Record<keyof GameSettingsValues, readonly string[]>> = {
  units: MeasurementUnitChoices,
  treeFadeMode: TreeFadeModes,
  flyoverReturn: FlyoverReturnModes,
  flyoverDirection: FlyoverDirectionChoices,
  flightViewCamera: FlightViewCameras,
  flightViewSize: FlightViewSizes,
  flyoverFrequency: FlyoverFrequencies,
};

/**
 * The values "Reset to defaults" returns to: the camera's own settings and the
 * standard game options, with `overrides` on top. Pass the host's defaults as
 * overrides; an override left undefined, such as one the host did not send,
 * keeps the standard value. The player's saved values go to `GameSettings` as `saved`.
 */
export function createDefaultSettings(
  camera: CameraSettingsValues,
  overrides: Partial<GameSettingsValues> = {},
): GameSettingsValues {
  const given = Object.fromEntries(Object.entries(overrides).filter(([, value]) => value !== undefined));
  return {
    ...camera,
    // The camera starts at the player's saved offset, so it can't serve as the default
    cameraOffset: 0,
    ...DefaultFlightViewSettings,
    units: 'metric',
    stimp: 8,
    gimme: 2,
    elevation: 0,
    isFlyoverEnabled: false,
    ...DefaultFlyoverPlayback,
    volume: 100,
    ...DefaultTreeFadeSettings,
    ...given,
  };
}

/**
 * Changed settings in the shape of `setupData`, for `app.savePreferences`.
 * Only the given values are included, so the host can merge them into what it has saved.
 */
export function toSetupPreferences(
  changes: Partial<GameSettingsValues>,
  options: {
    /** The flyover route choice, when it changed. */
    route?: string;
    /** The game's current gimme distances; `gimme` replaces the first. */
    gimmeDistances?: number[];
  } = {},
): Partial<OpenGolfSim.SetupData> {
  const { route, gimmeDistances = DefaultGimmeDistances } = options;
  return compact({
    units: changes.units,
    stimpLevel: changes.stimp,
    elevation: changes.elevation,
    cameraOffset: changes.cameraOffset,
    volume: changes.volume,
    isFlyoverEnabled: changes.isFlyoverEnabled,
    gimmeDistances: changes.gimme === undefined ? undefined : [changes.gimme, ...gimmeDistances.slice(1)],
    aimCamera: {
      height: changes.cameraHeight,
      distance: changes.cameraDistance,
      fov: changes.cameraFov,
      aimSpeed: changes.aimSpeed,
    },
    treeFade: {
      mode: changes.treeFadeMode,
      amount: changes.treeFadeAmount,
      time: changes.treeFadeTime,
      width: changes.treeFadeWidth,
      isNearCamera: changes.isTreeFadeNearCamera,
    },
    followCamera: {
      height: changes.followHeight,
      distance: changes.followDistance,
      fov: changes.followFov,
      delay: changes.followDelay,
      smoothing: changes.followSmoothing,
    },
    flightView: {
      isEnabled: changes.isFlightViewEnabled,
      camera: changes.flightViewCamera,
      size: changes.flightViewSize,
      fps: changes.flightViewFps,
      isShowingTrees: changes.isFlightViewTrees,
      isFadingTrees: changes.isFlightViewOcclusion,
    },
    flyover: {
      route,
      speed: changes.flyoverSpeed,
      returnMode: changes.flyoverReturn,
      direction: changes.flyoverDirection,
      frequency: changes.flyoverFrequency,
    },
  });
}

/**
 * Settings from `setupData`, or from the host's defaults, by their names in
 * `GameSettingsValues`. Units are left out: they are the host's own setting.
 */
export function fromSetupPreferences(setupData: Partial<OpenGolfSim.SetupData> = {}): Partial<GameSettingsValues> {
  const { aimCamera = {}, followCamera = {}, flyover = {} } = setupData;
  return compact({
    stimp: setupData.stimpLevel,
    gimme: setupData.gimmeDistances?.[0],
    elevation: setupData.elevation,
    cameraOffset: setupData.cameraOffset,
    volume: setupData.volume,
    isFlyoverEnabled: setupData.isFlyoverEnabled,
    cameraHeight: aimCamera.height,
    cameraDistance: aimCamera.distance,
    cameraFov: aimCamera.fov,
    aimSpeed: aimCamera.aimSpeed,
    treeFadeMode: setupData.treeFade?.mode,
    treeFadeAmount: setupData.treeFade?.amount,
    treeFadeTime: setupData.treeFade?.time,
    treeFadeWidth: setupData.treeFade?.width,
    isTreeFadeNearCamera: setupData.treeFade?.isNearCamera,
    followHeight: followCamera.height,
    followDistance: followCamera.distance,
    followFov: followCamera.fov,
    followDelay: followCamera.delay,
    followSmoothing: followCamera.smoothing,
    isFlightViewEnabled: setupData.flightView?.isEnabled,
    flightViewCamera: setupData.flightView?.camera,
    flightViewSize: setupData.flightView?.size,
    flightViewFps: setupData.flightView?.fps,
    isFlightViewTrees: setupData.flightView?.isShowingTrees,
    isFlightViewOcclusion: setupData.flightView?.isFadingTrees,
    flyoverSpeed: flyover.speed,
    flyoverReturn: flyover.returnMode,
    flyoverDirection: flyover.direction,
    flyoverFrequency: flyover.frequency,
  });
}

/** Drops undefined values, and groups left empty by that, so only real changes are sent. */
function compact<T extends object>(value: T): T {
  const result: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if (item === undefined) continue;
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      const inner = compact(item);
      if (Object.keys(inner).length > 0) result[key] = inner;
      continue;
    }
    result[key] = item;
  }
  return result as T;
}

type GameSettingsOptions = {
  /** Values the player saved earlier, from `fromSetupPreferences`. */
  saved?: Partial<GameSettingsValues>;
  /** Also keep edits in localStorage under this key, over `saved`. For play without a host app. */
  storageKey?: string;
};

interface GameSettingsEvents {
  /** A value changed by `set` or `reset`, or `applySaved` is announcing a saved one. */
  change: <K extends keyof GameSettingsValues>(key: K, value: GameSettingsValues[K]) => void;
}

/**
 * Player settings: defaults with the player's saved values on top. The host
 * app stores the values (see `toSetupPreferences`); without one, a
 * `storageKey` keeps them in localStorage.
 *
 *   const defaults = createDefaultSettings(camera.getSettings(), { ...fromSetupPreferences(hostDefaults), units });
 *   const settings = new GameSettings(defaults, { saved: fromSetupPreferences(setupData) });
 *   settings.on('change', (key, value) => { … });
 *   settings.applySaved();
 */
export class GameSettings extends EventEmitter<GameSettingsEvents> {
  /** Current values. Change them through `set` so listeners and storage see it. */
  readonly values: GameSettingsValues;

  #defaults: GameSettingsValues;
  #storageKey?: string;
  #edited: Partial<GameSettingsValues> = {};

  constructor(defaults: GameSettingsValues, options: GameSettingsOptions = {}) {
    super();
    this.#defaults = { ...defaults };
    this.#storageKey = options.storageKey;
    this.#edited = this.#validate({ ...options.saved, ...this.#readStorage() });
    this.values = { ...defaults, ...this.#edited };
  }

  set<K extends keyof GameSettingsValues>(key: K, value: GameSettingsValues[K]) {
    if (this.values[key] === value) return;
    this.values[key] = value;
    this.#edited[key] = value;
    this.#save();
    this.emit('change', key, value);
  }

  /** Restores every value to its default and forgets the saved edits. */
  reset() {
    this.#edited = {};
    this.#save();
    for (const key of Object.keys(this.#defaults) as (keyof GameSettingsValues)[]) {
      this.#restore(key);
    }
  }

  /** A copy of the values the player has edited, for `restoreEdits` to return to. */
  getEdits(): Partial<GameSettingsValues> {
    return { ...this.#edited };
  }

  /**
   * Returns to an earlier set of edits, as when a settings menu is cancelled.
   * Setting the old values back would count them as the player's own choices.
   */
  restoreEdits(edits: Partial<GameSettingsValues>) {
    this.#edited = { ...edits };
    this.#save();
    for (const key of Object.keys(this.#defaults) as (keyof GameSettingsValues)[]) {
      this.#restore(key);
    }
  }

  /**
   * Emits `change` for every value that differs from its default, so a game that
   * has just subscribed applies what the player saved earlier.
   */
  applySaved() {
    for (const key of Object.keys(this.#defaults) as (keyof GameSettingsValues)[]) {
      if (this.values[key] !== this.#defaults[key]) this.#announce(key);
    }
  }

  #announce<K extends keyof GameSettingsValues>(key: K) {
    this.emit('change', key, this.values[key]);
  }

  #restore<K extends keyof GameSettingsValues>(key: K) {
    const value = this.#edited[key] ?? this.#defaults[key];
    if (this.values[key] === value) return;
    this.values[key] = value;
    this.#announce(key);
  }

  #save() {
    if (!this.#storageKey) return;
    try {
      if (Object.keys(this.#edited).length === 0) {
        localStorage.removeItem(this.#storageKey);
      } else {
        localStorage.setItem(this.#storageKey, JSON.stringify(this.#edited));
      }
    } catch { /* non-fatal: private browsing or blocked storage */ }
  }

  /** Edits kept in localStorage, when there is a storage key. */
  #readStorage(): Record<string, unknown> {
    if (!this.#storageKey) return {};
    try {
      const raw = localStorage.getItem(this.#storageKey);
      const parsed: unknown = raw ? JSON.parse(raw) : null;
      return parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : {};
    } catch {
      return {}; // non-fatal: blocked, unreadable or malformed storage
    }
  }

  /** Keeps only known keys whose type matches the default, and values on their list of choices. */
  #validate(source: Record<string, unknown>): Partial<GameSettingsValues> {
    const edited: Record<string, unknown> = {};
    for (const [key, fallback] of Object.entries(this.#defaults)) {
      const value = source[key];
      if (typeof value !== typeof fallback) continue;
      if (typeof value === 'number' && !Number.isFinite(value)) continue;
      const choices = SETTING_CHOICES[key as keyof GameSettingsValues];
      if (choices && !isOneOf(choices, value)) continue;
      edited[key] = value;
    }
    return edited as Partial<GameSettingsValues>;
  }
}
