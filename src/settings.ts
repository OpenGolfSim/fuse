import EventEmitter from 'eventemitter3';
import { type CameraSettingsValues } from '@/camera';
import { FlyoverReturnModes } from '@/flyover';
import { DefaultFlyoverPlayback, FlyoverDirectionChoices, FlyoverFrequencies, type FlyoverPlayback } from '@/flyoverRoutes';
import { isOneOf } from '@/utils/types';

/** The unit systems the UI can show. */
export const MeasurementUnitChoices: readonly OpenGolfSim.MeasurementUnits[] = ['metric', 'imperial'];

/** Every player-adjustable value. Units are noted per field; SI unless stated. */
export type GameSettingsValues = CameraSettingsValues & FlyoverPlayback & {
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

/** Values limited to a list; a saved value outside it is ignored. */
const SETTING_CHOICES: Partial<Record<keyof GameSettingsValues, readonly string[]>> = {
  units: MeasurementUnitChoices,
  flyoverReturn: FlyoverReturnModes,
  flyoverDirection: FlyoverDirectionChoices,
  flyoverFrequency: FlyoverFrequencies,
};

/**
 * Starting values for a game: the camera's own settings and the standard game
 * options, with the game's `overrides` on top. An override left undefined, such
 * as one the host did not send, keeps the standard value.
 */
export function createDefaultSettings(
  camera: CameraSettingsValues,
  overrides: Partial<GameSettingsValues> = {},
): GameSettingsValues {
  const given = Object.fromEntries(Object.entries(overrides).filter(([, value]) => value !== undefined));
  return {
    ...camera,
    units: 'metric',
    stimp: 8,
    gimme: 2,
    elevation: 0,
    isFlyoverEnabled: false,
    ...DefaultFlyoverPlayback,
    volume: 100,
    ...given,
  };
}

type GameSettingsOptions = {
  /** localStorage key edits are saved under. Defaults to 'ogs-fuse-settings'. */
  storageKey?: string;
};

interface GameSettingsEvents {
  /** A value changed by `set` or `reset`, or `applySaved` is announcing a saved one. */
  change: <K extends keyof GameSettingsValues>(key: K, value: GameSettingsValues[K]) => void;
}

/**
 * Player settings with persistence. Only values the player has edited are
 * saved, so a host that sends new defaults (units, stimp) is not overridden
 * until the player changes that value.
 *
 *   const settings = new GameSettings(createDefaultSettings(camera.getSettings(), { units }));
 *   settings.on('change', (key, value) => { … });
 *   settings.applySaved();
 */
export class GameSettings extends EventEmitter<GameSettingsEvents> {
  /** Current values. Change them through `set` so listeners and storage see it. */
  readonly values: GameSettingsValues;

  #defaults: GameSettingsValues;
  #storageKey: string;
  #edited: Partial<GameSettingsValues> = {};

  constructor(defaults: GameSettingsValues, options: GameSettingsOptions = {}) {
    super();
    this.#defaults = { ...defaults };
    this.#storageKey = options.storageKey ?? 'ogs-fuse-settings';
    this.#edited = this.#load();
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
    try {
      if (Object.keys(this.#edited).length === 0) {
        localStorage.removeItem(this.#storageKey);
      } else {
        localStorage.setItem(this.#storageKey, JSON.stringify(this.#edited));
      }
    } catch { /* non-fatal: private browsing or blocked storage */ }
  }

  /** Saved edits, keeping only known keys whose type matches the default. */
  #load(): Partial<GameSettingsValues> {
    const edited: Record<string, unknown> = {};
    try {
      const raw = localStorage.getItem(this.#storageKey);
      if (!raw) return {};
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      for (const [key, fallback] of Object.entries(this.#defaults)) {
        const value = parsed[key];
        if (typeof value !== typeof fallback) continue;
        if (typeof value === 'number' && !Number.isFinite(value)) continue;
        const choices = SETTING_CHOICES[key as keyof GameSettingsValues];
        if (choices && !isOneOf(choices, value)) continue;
        edited[key] = value;
      }
    } catch { /* non-fatal: unreadable or malformed storage */ }
    return edited as Partial<GameSettingsValues>;
  }
}
