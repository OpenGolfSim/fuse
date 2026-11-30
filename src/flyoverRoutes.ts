import EventEmitter from 'eventemitter3';
import { DefaultFlyoverTuning, FlyoverDirections, type FlyoverReturnMode, type HoleFlyover, type HoleFlyoverTuning } from '@/flyover';
import { type NumericKeys } from '@/utils/types';

/** A named flight style: a complete set of flyover tuning that can be calibrated on its own. */
export type FlyoverRoute = {
  /** Stable key, saved in storage. */
  id: string;
  /** Name shown in menus. */
  label: string;
  /** One line on how the flight looks. */
  description: string;
  /** The route's starting values. Player edits are kept apart from these. */
  tuning: HoleFlyoverTuning;
};

/** Choice that picks a different route for every hole. */
export const RANDOM_ROUTE = 'random';
/** Course choice that follows the default route instead of overriding it. */
export const DEFAULT_ROUTE = 'default';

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

type StoredRoutes = {
  /** Route id or 'random'. */
  defaultRoute?: string;
  /** Course key to route id, 'random' or 'default'. */
  courses?: Record<string, string>;
  /** Per route, only the values the player changed. */
  tuning?: Record<string, Partial<HoleFlyoverTuning>>;
};

type FlyoverRoutesOptions = {
  /** Routes on offer; the first is the fallback. Defaults to `FlyoverPresets`. */
  routes?: FlyoverRoute[];
  /** localStorage key. Defaults to 'ogs-fuse-flyoverRoutes'. */
  storageKey?: string;
};

/**
 * The tuning values calibrated and saved per route: the numbers. Return style is
 * a player choice (`FlyoverPlayback`); direction and tour stops are fixed by
 * each route.
 */
export type FlyoverRouteTuningKey = NumericKeys<HoleFlyoverTuning>;

const TUNING_KEYS = (Object.keys(DefaultFlyoverTuning) as (keyof HoleFlyoverTuning)[])
  .filter((key): key is FlyoverRouteTuningKey => typeof DefaultFlyoverTuning[key] === 'number');

interface FlyoverRoutesEvents {
  /** A choice or a route's tuning changed, by an edit or a reset. */
  change: () => void;
}

/**
 * The routes a flyover can fly, which one plays on a course, and the
 * calibration saved for each. Tuning edits are stored per route, so changing
 * one route never disturbs another.
 *
 *   const routes = new FlyoverRoutes();
 *   routes.setCourse(courseKey, RANDOM_ROUTE);
 *   routes.applyTo(flyover, routes.resolve(courseKey), settings.values);
 */
export class FlyoverRoutes extends EventEmitter<FlyoverRoutesEvents> {
  /** Routes on offer; the first is the fallback. */
  readonly routes: readonly FlyoverRoute[];

  #storageKey: string;
  #defaultRoute: string;
  #courses: Record<string, string> = {};
  #edits: Record<string, Partial<HoleFlyoverTuning>> = {};
  #lastRandom?: string;

  constructor(options: FlyoverRoutesOptions = {}) {
    super();
    this.routes = options.routes ?? FlyoverPresets;
    if (this.routes.length === 0) throw new Error('FlyoverRoutes needs at least one route');
    this.#storageKey = options.storageKey ?? 'ogs-fuse-flyoverRoutes';
    this.#defaultRoute = this.routes[0].id;
    this.#load();
  }

  /** Route or 'random' that plays on courses without their own choice. */
  get defaultChoice() {
    return this.#defaultRoute;
  }

  /** True when a route with this id is on offer. */
  hasRoute(id: string) {
    return this.routes.some(route => route.id === id);
  }

  /** The route with this id, or the first route when there is none. */
  route(id: string): FlyoverRoute {
    return this.routes.find(route => route.id === id) ?? this.routes[0];
  }

  /** The course's own choice: a route id, 'random', or 'default' when it follows the default route. */
  courseChoice(courseKey?: string) {
    return (courseKey && this.#courses[courseKey]) || DEFAULT_ROUTE;
  }

  /** What applies on a course: its own choice, else the default. Can be 'random'. */
  effectiveChoice(courseKey?: string) {
    const course = this.courseChoice(courseKey);
    return course === DEFAULT_ROUTE ? this.#defaultRoute : course;
  }

  /** Chooses the default route, or 'random'. */
  setDefault(choice: string) {
    if (choice !== RANDOM_ROUTE && !this.hasRoute(choice)) return;
    if (choice === this.#defaultRoute) return;
    this.#defaultRoute = choice;
    this.#save();
    this.emit('change');
  }

  /** Chooses a route, 'random' or 'default' for one course. */
  setCourse(courseKey: string, choice: string) {
    if (choice !== RANDOM_ROUTE && choice !== DEFAULT_ROUTE && !this.hasRoute(choice)) return;
    if (this.courseChoice(courseKey) === choice) return;
    if (choice === DEFAULT_ROUTE) {
      delete this.#courses[courseKey];
    } else {
      this.#courses[courseKey] = choice;
    }
    this.#save();
    this.emit('change');
  }

  /** Forgets the default and every per-course choice. Calibration is kept. */
  resetChoices() {
    if (this.#defaultRoute === this.routes[0].id && Object.keys(this.#courses).length === 0) return;
    this.#defaultRoute = this.routes[0].id;
    this.#courses = {};
    this.#save();
    this.emit('change');
  }

  /**
   * The route to fly on a course. A random choice picks afresh on every call,
   * never the same route twice running when there is another to pick.
   */
  resolve(courseKey?: string): string {
    const choice = this.effectiveChoice(courseKey);
    if (choice !== RANDOM_ROUTE) return this.route(choice).id;

    const pool = this.routes.filter(route => route.id !== this.#lastRandom);
    const candidates = pool.length > 0 ? pool : this.routes;
    this.#lastRandom = candidates[Math.floor(Math.random() * candidates.length)].id;
    return this.#lastRandom;
  }

  /** A route's tuning: its starting values with the player's edits on top. */
  tuning(id: string): HoleFlyoverTuning {
    const route = this.route(id);
    return { ...route.tuning, ...this.#edits[route.id] };
  }

  /** True when the route differs from its starting values. */
  isEdited(id: string) {
    return Object.keys(this.#edits[this.route(id).id] ?? {}).length > 0;
  }

  /** Saves tuning edits for one route. Values equal to the route's own drop their edit. */
  setTuning(id: string, values: Partial<HoleFlyoverTuning>) {
    const route = this.route(id);
    const edits = { ...this.#edits[route.id] };
    let hasChanged = false;
    for (const key of TUNING_KEYS) {
      const value = values[key];
      if (typeof value !== 'number' || !Number.isFinite(value)) continue;
      const before = edits[key];
      if (value === route.tuning[key]) {
        delete edits[key];
      } else {
        edits[key] = value;
      }
      hasChanged ||= before !== edits[key];
    }
    if (!hasChanged) return;
    this.#setEdits(route.id, edits);
    this.#save();
    this.emit('change');
  }

  /** Drops a route's edits, back to its starting values. */
  resetTuning(id: string) {
    const route = this.route(id);
    if (!this.isEdited(route.id)) return;
    this.#setEdits(route.id, {});
    this.#save();
    this.emit('change');
  }

  /** Gives the flyover a route's tuning with the player's playback choices on top. */
  applyTo(flyover: HoleFlyover, id: string, playback: FlyoverPlayback = DefaultFlyoverPlayback) {
    const tuning = this.tuning(id);
    flyover.setTuning({
      ...tuning,
      speed: tuning.speed * playback.flyoverSpeed,
      returnMode: playback.flyoverReturn,
      direction: playback.flyoverDirection === 'route' ? tuning.direction : playback.flyoverDirection,
    });
  }

  #setEdits(id: string, edits: Partial<HoleFlyoverTuning>) {
    if (Object.keys(edits).length === 0) {
      delete this.#edits[id];
    } else {
      this.#edits[id] = edits;
    }
  }

  #save() {
    try {
      const stored: StoredRoutes = {};
      if (this.#defaultRoute !== this.routes[0].id) stored.defaultRoute = this.#defaultRoute;
      if (Object.keys(this.#courses).length > 0) stored.courses = this.#courses;
      if (Object.keys(this.#edits).length > 0) stored.tuning = this.#edits;
      if (Object.keys(stored).length === 0) {
        localStorage.removeItem(this.#storageKey);
      } else {
        localStorage.setItem(this.#storageKey, JSON.stringify(stored));
      }
    } catch { /* non-fatal: private browsing or blocked storage */ }
  }

  /** Reads saved choices and edits, keeping only known routes, known keys and numbers. */
  #load() {
    try {
      const raw = localStorage.getItem(this.#storageKey);
      if (!raw) return;
      const stored = JSON.parse(raw) as StoredRoutes;
      if (typeof stored.defaultRoute === 'string'
        && (stored.defaultRoute === RANDOM_ROUTE || this.hasRoute(stored.defaultRoute))) {
        this.#defaultRoute = stored.defaultRoute;
      }
      for (const [course, choice] of Object.entries(stored.courses ?? {})) {
        if (typeof choice === 'string' && choice !== DEFAULT_ROUTE
          && (choice === RANDOM_ROUTE || this.hasRoute(choice))) {
          this.#courses[course] = choice;
        }
      }
      for (const route of this.routes) {
        this.#setEdits(route.id, this.#cleanEdits(route, stored.tuning?.[route.id]));
      }
    } catch { /* non-fatal: unreadable or malformed storage */ }
  }

  #cleanEdits(route: FlyoverRoute, values: unknown): Partial<HoleFlyoverTuning> {
    const edits: Partial<HoleFlyoverTuning> = {};
    if (typeof values !== 'object' || values === null) return edits;
    const source = values as Record<string, unknown>;
    for (const key of TUNING_KEYS) {
      const value = source[key];
      if (typeof value === 'number' && Number.isFinite(value) && value !== route.tuning[key]) {
        edits[key] = value;
      }
    }
    return edits;
  }
}
