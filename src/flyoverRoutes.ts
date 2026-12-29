import EventEmitter from 'eventemitter3';
import { DefaultFlyoverTuning, FlyoverDirections, type FlyoverReturnMode, type HoleFlyover, type HoleFlyoverTuning } from '@/flyover';

/** A named flight style: the fixed shape that makes one flight look unlike another. */
export type FlyoverRoute = {
  /** Stable key, saved in storage. */
  id: string;
  /** Name shown in menus. */
  label: string;
  /** One line on how the flight looks. */
  description: string;
  /** The route's fixed shape. `FlyoverCalibration` is applied on top of it, the same for every route. */
  tuning: HoleFlyoverTuning;
};

/** Choice that picks a different route for every flyover. */
export const RANDOM_ROUTE = 'random';

/** The built-in routes, in menu order. */
export const FlyoverPresets: FlyoverRoute[] = [
  {
    id: 'classic',
    label: 'Classic',
    description: 'Behind the tee, over the aim point, a sweep around the green.',
    tuning: DefaultFlyoverTuning,
  },
  {
    id: 'lowSweep',
    label: 'Low sweep',
    description: 'Close to the ground with a wide field of view and a long swing round the green.',
    tuning: {
      ...DefaultFlyoverTuning,
      baseDuration: 6,
      teeBack: 20,
      teeHeight: 9,
      midHeight: 22,
      endHeight: 9,
      endDistance: 30,
      orbitDeg: 60,
      clearanceStart: 10,
      clearanceEnd: 5,
      lookAhead: 70,
      fovDeg: 55,
      bankDeg: 6,
    },
  },
  {
    id: 'overview',
    label: 'High overview',
    description: 'High and steady, no sweep, so the whole hole layout reads at once.',
    tuning: {
      ...DefaultFlyoverTuning,
      baseDuration: 6,
      maxDuration: 14,
      teeBack: 50,
      teeHeight: 45,
      midHeight: 110,
      endHeight: 40,
      endDistance: 60,
      orbitDeg: 0,
      clearanceStart: 30,
      clearanceEnd: 15,
      lookAhead: 140,
      fovDeg: 40,
    },
  },
  {
    id: 'flyBy',
    label: 'Quick fly-by',
    description: 'Short and brisk for groups that want to get to the tee.',
    tuning: {
      ...DefaultFlyoverTuning,
      speed: 1.8,
      baseDuration: 3,
      maxDuration: 8,
      teeHeight: 25,
      midHeight: 40,
      endHeight: 18,
      orbitDeg: 0,
      bankDeg: 4,
      endHold: 0.2,
      blendTime: 0.35,
    },
  },
  {
    id: 'pinPull',
    label: 'Pin pull-back',
    description: 'Starts low beside the flag, then pulls back along the hole to the tee.',
    tuning: {
      ...DefaultFlyoverTuning,
      direction: 'reverse',
      baseDuration: 6,
      teeBack: 25,
      teeHeight: 28,
      midHeight: 55,
      endHeight: 7,
      endDistance: 22,
      orbitDeg: 70,
      clearanceStart: 25,
      clearanceEnd: 6,
      lookAhead: 80,
      fovDeg: 50,
      endHold: 0.3,
    },
  },
  {
    id: 'followLine',
    label: 'Follow the line',
    description: 'Low and close, tracking the line through the aim point as a player would walk it.',
    tuning: {
      ...DefaultFlyoverTuning,
      baseDuration: 7,
      durationPerMeter: 0.025,
      maxDuration: 16,
      teeBack: 12,
      teeHeight: 7,
      midHeight: 12,
      endHeight: 8,
      endDistance: 28,
      orbitDeg: 0,
      clearanceStart: 5,
      clearanceEnd: 4,
      lookAhead: 40,
      lookSmoothing: 3,
      fovDeg: 60,
      bankDeg: 8,
    },
  },
  {
    id: 'hazardTour',
    label: 'Hazard tour',
    description: 'Drifts past the water and sand along the hole before settling on the green.',
    tuning: {
      ...DefaultFlyoverTuning,
      tourSights: true,
      baseDuration: 8,
      durationPerMeter: 0.03,
      maxDuration: 20,
      teeHeight: 18,
      midHeight: 28,
      endHeight: 14,
      orbitDeg: 20,
      clearanceStart: 15,
      clearanceEnd: 6,
      lookAhead: 55,
      fovDeg: 52,
      bankDeg: 4,
    },
  },
  {
    id: 'roundTrip',
    label: 'There and back',
    description: 'Out to the green, then back over the hole to the tee.',
    tuning: {
      ...DefaultFlyoverTuning,
      direction: 'roundTrip',
      baseDuration: 5,
      maxDuration: 14,
      teeHeight: 22,
      midHeight: 50,
      endHeight: 18,
      orbitDeg: 40,
      endHold: 0.3,
    },
  },
];

/** The player's say on direction: 'route' keeps whatever the route itself does. */
export const FlyoverDirectionChoices = ['route', ...FlyoverDirections] as const;
/** Which holes get a flyover: every hole, the first visit only, or only par 4s and 5s. */
export const FlyoverFrequencies = ['every', 'first', 'long'] as const;

/** Player-level flyover choices that apply on top of whichever route plays. */
export type FlyoverPlayback = {
  /** Multiplier on the route's own speed. */
  flyoverSpeed: number;
  /** How the camera returns to the tee. */
  flyoverReturn: FlyoverReturnMode;
  /** Which way the camera travels. */
  flyoverDirection: typeof FlyoverDirectionChoices[number];
  /** Which holes get a flyover. */
  flyoverFrequency: typeof FlyoverFrequencies[number];
};

/** Playback choices before the player changes any. */
export const DefaultFlyoverPlayback: FlyoverPlayback = {
  flyoverSpeed: 1,
  flyoverReturn: 'blend',
  flyoverDirection: 'route',
  flyoverFrequency: 'every',
};

/** The one set of calibration values, used by whichever route plays. */
export type FlyoverCalibration = Pick<HoleFlyoverTuning, 'easeFraction' | 'shortHoleLength' | 'minHoleLength'> & {
  /** Multiplier on a route's camera heights and terrain clearance. */
  heightScale: number;
  /** Multiplier on how far a route starts behind the tee and stops short of the pin. */
  distanceScale: number;
  /** Degrees added to a route's vertical field of view. */
  fovOffsetDeg: number;
};

/** The calibration that flies every route exactly as it is defined. */
export const DefaultFlyoverCalibration: FlyoverCalibration = {
  heightScale: 1,
  distanceScale: 1,
  fovOffsetDeg: 0,
  easeFraction: DefaultFlyoverTuning.easeFraction,
  shortHoleLength: DefaultFlyoverTuning.shortHoleLength,
  minHoleLength: DefaultFlyoverTuning.minHoleLength,
};

const CALIBRATION_KEYS = Object.keys(DefaultFlyoverCalibration) as (keyof FlyoverCalibration)[];

// Limits on the field of view in degrees after the offset, so no route turns into a fisheye or a telescope
const MIN_FOV_DEG = 15;
const MAX_FOV_DEG = 90;

type StoredRoutes = {
  /** Route id or 'random'. */
  defaultRoute?: string;
  /** Only the calibration values that were changed. */
  calibration?: Partial<FlyoverCalibration>;
};

type FlyoverRoutesOptions = {
  /** Routes on offer; the first is the fallback. Defaults to `FlyoverPresets`. */
  routes?: FlyoverRoute[];
  /** localStorage key for the calibration, and the route choice with `isChoiceStored`. Defaults to 'ogs-fuse-flyoverRoutes'. */
  storageKey?: string;
  /** The route choice the player saved: a route id or 'random'. An unknown id is ignored. */
  choice?: string;
  /** The choice a reset returns to. Defaults to the first route. */
  defaultChoice?: string;
  /** Also keep the route choice in localStorage, for play without a host app. Defaults to false. */
  isChoiceStored?: boolean;
};

interface FlyoverRoutesEvents {
  /** The route choice or the calibration changed, by an edit or a reset. */
  change: () => void;
}

/**
 * The routes a flyover can fly, which one is chosen, and the calibration they
 * share. The choice and the calibration both apply to every course.
 *
 *   const routes = new FlyoverRoutes();
 *   routes.setChoice(RANDOM_ROUTE);
 *   routes.applyTo(flyover, routes.resolve(), settings.values);
 */
export class FlyoverRoutes extends EventEmitter<FlyoverRoutesEvents> {
  /** Routes on offer; the first is the fallback. */
  readonly routes: readonly FlyoverRoute[];

  #storageKey: string;
  #isChoiceStored: boolean;
  #defaultChoice: string;
  #choice: string;
  #edits: Partial<FlyoverCalibration> = {};
  #lastRandom?: string;

  constructor(options: FlyoverRoutesOptions = {}) {
    super();
    this.routes = options.routes ?? FlyoverPresets;
    if (this.routes.length === 0) throw new Error('FlyoverRoutes needs at least one route');
    this.#storageKey = options.storageKey ?? 'ogs-fuse-flyoverRoutes';
    this.#isChoiceStored = options.isChoiceStored ?? false;
    this.#defaultChoice = options.defaultChoice && this.#isChoice(options.defaultChoice)
      ? options.defaultChoice
      : this.routes[0].id;
    this.#choice = options.choice && this.#isChoice(options.choice) ? options.choice : this.#defaultChoice;
    this.#load();
  }

  /** The route that plays, as its id, or 'random'. */
  get choice() {
    return this.#choice;
  }

  /** A copy of the calibration: the defaults with the edits on top. */
  get calibration(): FlyoverCalibration {
    return { ...DefaultFlyoverCalibration, ...this.#edits };
  }

  /** True when a route with this id is on offer. */
  hasRoute(id: string) {
    return this.routes.some(route => route.id === id);
  }

  /** The route with this id, or the first route when there is none. */
  route(id: string): FlyoverRoute {
    return this.routes.find(route => route.id === id) ?? this.routes[0];
  }

  /** Chooses a route, or 'random'. */
  setChoice(choice: string) {
    if (!this.#isChoice(choice)) return;
    if (choice === this.#choice) return;
    this.#choice = choice;
    this.#save();
    this.emit('change');
  }

  /** Goes back to the default choice. Calibration is kept. */
  resetChoice() {
    this.setChoice(this.#defaultChoice);
  }

  /**
   * The id of the route to fly. A random choice picks afresh on every call,
   * never the same route twice running when there is another to pick.
   */
  resolve(): string {
    if (this.#choice !== RANDOM_ROUTE) return this.route(this.#choice).id;

    const pool = this.routes.filter(route => route.id !== this.#lastRandom);
    const candidates = pool.length > 0 ? pool : this.routes;
    this.#lastRandom = candidates[Math.floor(Math.random() * candidates.length)].id;
    return this.#lastRandom;
  }

  /** A route's tuning as it flies: its fixed shape with the calibration applied. */
  tuning(id: string): HoleFlyoverTuning {
    const shape = this.route(id).tuning;
    const { heightScale, distanceScale, fovOffsetDeg, ...shared } = this.calibration;
    return {
      ...shape,
      ...shared,
      teeHeight: shape.teeHeight * heightScale,
      midHeight: shape.midHeight * heightScale,
      endHeight: shape.endHeight * heightScale,
      clearanceStart: shape.clearanceStart * heightScale,
      clearanceEnd: shape.clearanceEnd * heightScale,
      teeBack: shape.teeBack * distanceScale,
      endDistance: shape.endDistance * distanceScale,
      fovDeg: Math.min(MAX_FOV_DEG, Math.max(MIN_FOV_DEG, shape.fovDeg + fovOffsetDeg)),
    };
  }

  /** Saves calibration edits. Values equal to the default drop their edit. */
  setCalibration(values: Partial<FlyoverCalibration>) {
    let hasChanged = false;
    for (const key of CALIBRATION_KEYS) {
      const value = values[key];
      if (typeof value !== 'number' || !Number.isFinite(value)) continue;
      const before = this.#edits[key];
      if (value === DefaultFlyoverCalibration[key]) {
        delete this.#edits[key];
      } else {
        this.#edits[key] = value;
      }
      hasChanged ||= before !== this.#edits[key];
    }
    if (!hasChanged) return;
    this.#save();
    this.emit('change');
  }

  /** Drops the calibration edits. */
  resetCalibration() {
    if (Object.keys(this.#edits).length === 0) return;
    this.#edits = {};
    this.#save();
    this.emit('change');
  }

  /** Gives the flyover a route's calibrated tuning with the player's playback choices on top. */
  applyTo(flyover: HoleFlyover, id: string, playback: FlyoverPlayback = DefaultFlyoverPlayback) {
    const tuning = this.tuning(id);
    flyover.setTuning({
      ...tuning,
      speed: tuning.speed * playback.flyoverSpeed,
      returnMode: playback.flyoverReturn,
      direction: playback.flyoverDirection === 'route' ? tuning.direction : playback.flyoverDirection,
    });
  }

  /** True for 'random' or the id of a route on offer. */
  #isChoice(choice: string) {
    return choice === RANDOM_ROUTE || this.hasRoute(choice);
  }

  #save() {
    try {
      const stored: StoredRoutes = {};
      if (this.#isChoiceStored && this.#choice !== this.#defaultChoice) stored.defaultRoute = this.#choice;
      if (Object.keys(this.#edits).length > 0) stored.calibration = this.#edits;
      if (Object.keys(stored).length === 0) {
        localStorage.removeItem(this.#storageKey);
      } else {
        localStorage.setItem(this.#storageKey, JSON.stringify(stored));
      }
    } catch { /* non-fatal: private browsing or blocked storage */ }
  }

  /** Reads the saved choice and calibration, keeping only a known route, known keys and numbers. */
  #load() {
    try {
      const raw = localStorage.getItem(this.#storageKey);
      if (!raw) return;
      const stored = JSON.parse(raw) as StoredRoutes;
      if (this.#isChoiceStored && typeof stored.defaultRoute === 'string' && this.#isChoice(stored.defaultRoute)) {
        this.#choice = stored.defaultRoute;
      }
      for (const key of CALIBRATION_KEYS) {
        const value: unknown = stored.calibration?.[key];
        if (typeof value === 'number' && Number.isFinite(value) && value !== DefaultFlyoverCalibration[key]) {
          this.#edits[key] = value;
        }
      }
    } catch { /* non-fatal: unreadable or malformed storage */ }
  }
}
