import * as THREE from 'three';
import EventEmitter from 'eventemitter3';
import { type ShotPerspectiveCamera } from '@/camera';
import { GroundUtils } from '@/physics/groundPhysics';

/** Which way the camera travels: tee to green, green to tee, or out to the green and back. */
export const FlyoverDirections = ['forward', 'reverse', 'roundTrip'] as const;
/** One of `FlyoverDirections`. */
export type FlyoverDirection = typeof FlyoverDirections[number];

/** How the camera gets back to the tee: moving there, or fading out and cutting. */
export const FlyoverReturnModes = ['blend', 'fade'] as const;
/** One of `FlyoverReturnModes`. */
export type FlyoverReturnMode = typeof FlyoverReturnModes[number];

/** The points a flyover is flown between. */
export type HoleFlyoverWaypoints = {
  /** Where the hole starts; the camera begins behind it. */
  tee: THREE.Vector3;
  /** The cup; the flight ends short of it. */
  pin: THREE.Vector3;
  /** Point the hole line bends through, e.g. the middle of the fairway. */
  aim?: THREE.Vector3;
  /** Hazard centres the path bends through when `tourSights` is on. */
  sights?: THREE.Vector3[];
};

/** Every knob of the flyover. All distances in metres, times in seconds. */
export type HoleFlyoverTuning = {
  /** Playback speed multiplier; 2 halves the computed duration. */
  speed: number;
  /** Seconds every flyover takes before hole length is added. */
  baseDuration: number;
  /** Extra seconds per metre of hole length (0.02 = 1 s per 50 m). */
  durationPerMeter: number;
  /** Upper limit for the computed duration, before `speed` is applied. */
  maxDuration: number;
  /** Share of the flight spent accelerating, and again decelerating (0–0.5). */
  easeFraction: number;
  /** How far behind the tee the camera starts. */
  teeBack: number;
  /** Camera height above the tee at the start. */
  teeHeight: number;
  /** Camera height above the hole line at mid-flight. Dropped on short holes. */
  midHeight: number;
  /** Camera height above the green at the end. */
  endHeight: number;
  /** Horizontal distance from the pin where the camera comes to rest. */
  endDistance: number;
  /** Degrees the camera sweeps around the green on arrival; negative sweeps the other way. */
  orbitDeg: number;
  /** Minimum height above terrain at the start of the flight. */
  clearanceStart: number;
  /** Minimum height above terrain at the end of the flight. */
  clearanceEnd: number;
  /** How far down the hole the camera looks, measured along the hole line. */
  lookAhead: number;
  /** Look-at damping in 1/s; lower is floatier, higher follows the path more tightly. */
  lookSmoothing: number;
  /** Vertical field of view in degrees while flying. */
  fovDeg: number;
  /** Maximum roll into turns in degrees; 0 keeps the horizon level. */
  bankDeg: number;
  /** Seconds the camera rests on the green before returning to the tee. */
  endHold: number;
  /** Seconds taken to hand the camera back to the tee view. */
  blendTime: number;
  /** 'blend' moves the camera back to the tee; 'fade' dips through `fadeLevel` and cuts. */
  returnMode: FlyoverReturnMode;
  /** Holes shorter than this fly without the mid-flight lift. */
  shortHoleLength: number;
  /** Holes shorter than this get no flyover at all. */
  minHoleLength: number;
  /** Which way the camera travels along the hole. */
  direction: FlyoverDirection;
  /** Bends the path through the hazards beside the hole line, when the host supplies them. */
  tourSights: boolean;
};

/** The Classic flight, and the base every other route starts from. */
export const DefaultFlyoverTuning: HoleFlyoverTuning = {
  speed: 1,
  baseDuration: 5,
  durationPerMeter: 0.02,
  maxDuration: 12,
  easeFraction: 0.3,
  teeBack: 30,
  teeHeight: 20,
  midHeight: 45,
  endHeight: 16,
  endDistance: 40,
  orbitDeg: 35,
  clearanceStart: 25,
  clearanceEnd: 8,
  lookAhead: 90,
  lookSmoothing: 4,
  fovDeg: 45,
  bankDeg: 0,
  endHold: 0.6,
  blendTime: 0.5,
  returnMode: 'blend',
  shortHoleLength: 150,
  minHoleLength: 60,
  direction: 'forward',
  tourSights: false,
};

/** 'fly' along the hole, 'hold' on the green, 'return' to the tee view; 'idle' when not running. */
export type HoleFlyoverPhase = 'idle' | 'fly' | 'hold' | 'return';

type HoleFlyoverOptions = {
  /** Terrain meshes the path is lifted clear of. Without them only the waypoint heights are used. */
  groundMeshes?: THREE.Object3D | THREE.Object3D[];
  /** Overrides for `DefaultFlyoverTuning`. */
  tuning?: Partial<HoleFlyoverTuning>;
};

// Control points along the tee-to-green path. Terrain is sampled once per
// point when the path is built, so nothing raycasts while the camera flies.
const PATH_SAMPLES = 40;
// Path samples either side over which a terrain lift is spread. Higher glides
// over hills in one long arc; lower follows the ground more closely.
const TERRAIN_SPREAD = 6;
// The arrival sweep starts this many end-distances short of the pin
const ORBIT_LEAD_IN = 3;
// Waypoints closer together than this are treated as the same point
const MIN_WAYPOINT_GAP = 20;
// Seconds of roll per rad/s of turn rate
const BANK_GAIN = 0.35;
// Roll damping in 1/s
const BANK_SMOOTHING = 3;
// Share of the path either side of the camera used to measure its heading
const BANK_WINDOW = 0.05;
// A stalled tab must not jump the camera down the hole on the next frame
const MAX_DT = 0.1;
// A reverse flight looks back down the hole, then turns to face it over the last stretch of the path
const TURN_START = 0.65;
// Hazards beyond this many on one hole make the path wander rather than tour
const MAX_SIGHTS = 4;
// A round trip is a flight out and a flight back, with this much extra time over one leg
const ROUND_TRIP_TIME = 1.8;

const _position = new THREE.Vector3();
const _look = new THREE.Vector3();
const _tangent = new THREE.Vector3();
const _chordStart = new THREE.Vector3();
const _matrix = new THREE.Matrix4();
const _quaternion = new THREE.Quaternion();
const _up = new THREE.Vector3(0, 1, 0);

/** The same angle in radians, brought into -π to π. */
const wrapAngle = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));

interface HoleFlyoverEvents {
  /** The camera has been taken over; disable shot input until `done`. */
  start: () => void;
  /** The camera is back at the tee view. `skipped` is true when it was cut short. */
  done: (skipped: boolean) => void;
}

/**
 * Hole preview: flies the camera from behind the tee, over the aim point, to
 * the green, then hands it back to the tee view.
 *
 * Call `start()` once the shot camera has been positioned for the tee
 * (`camera.setPositions`), then drive `update(dt)` instead of the normal camera
 * update while `isActive` is true.
 */
export class HoleFlyover extends EventEmitter<HoleFlyoverEvents> {
  /** Live tuning values. Change them through `setTuning` so the path is rebuilt. */
  readonly tuning: HoleFlyoverTuning;
  /** When true the flight holds its position; `seek` still works. */
  isPaused = false;

  #camera: ShotPerspectiveCamera;
  #groundMeshes?: THREE.Object3D | THREE.Object3D[];
  #phase: HoleFlyoverPhase = 'idle';
  #waypoints?: HoleFlyoverWaypoints;
  #camPath?: THREE.CatmullRomCurve3;
  #lookPath?: THREE.CatmullRomCurve3;
  #holeLength = 0;
  #duration = 0;
  #t = 0;
  #holdTime = 0;
  #returnT = 0;
  #wasSkipped = false;
  #fadeLevel = 0;
  #returnFov = 0;
  #roll = 0;
  #lastYaw?: number;
  #currentLook = new THREE.Vector3();
  #fromPosition = new THREE.Vector3();
  #fromQuaternion = new THREE.Quaternion();
  #fromFov = 0;

  constructor(camera: ShotPerspectiveCamera, options: HoleFlyoverOptions = {}) {
    super();
    this.#camera = camera;
    this.#groundMeshes = options.groundMeshes;
    this.tuning = { ...DefaultFlyoverTuning, ...options.tuning };
  }

  /** True from `start()` until the camera is back at the tee view. */
  get isActive() {
    return this.#phase !== 'idle';
  }

  /** The part of the flyover being flown. */
  get phase() {
    return this.#phase;
  }

  /** Flight progress from 0 (behind the tee) to 1 (at the green). */
  get progress() {
    return this.#t;
  }

  /** Flight time in seconds for the current hole, excluding the hold and the return. */
  get duration() {
    return this.#duration;
  }

  /** Length of the current hole in metres, measured tee to aim point to pin. */
  get holeLength() {
    return this.#holeLength;
  }

  /** 0–1 opacity for a full-screen fade overlay; only non-zero in 'fade' return mode. */
  get fadeLevel() {
    return this.#fadeLevel;
  }

  /**
   * Starts the flyover for a hole. Returns false, without touching the camera,
   * when the hole is shorter than `minHoleLength`.
   */
  start({ tee, pin, aim, sights = [] }: HoleFlyoverWaypoints) {
    this.#waypoints = { tee: tee.clone(), pin: pin.clone(), aim: aim?.clone(), sights: sights.map(sight => sight.clone()) };
    if (!this.#build()) {
      this.#waypoints = undefined;
      return false;
    }

    // The fov the tee view expects; only readable while the shot camera owns it
    if (!this.isActive) this.#returnFov = this.#camera.fov;
    this.#begin();
    return true;
  }

  /** Plays the last hole again from the top. Returns false if nothing has played yet. */
  replay() {
    if (!this.#waypoints || !this.#camPath) return false;
    if (!this.isActive) this.#returnFov = this.#camera.fov;
    this.#begin();
    return true;
  }

  /** Cuts the flight short and returns to the tee view over `blendTime`. */
  skip() {
    if (this.#phase === 'fly' || this.#phase === 'hold') this.#beginReturn(true);
  }

  /** Jumps to a point in the flight (0–1). Handy with `isPaused` to check framing. */
  seek(progress: number) {
    if (!this.#camPath) return;
    if (!this.isActive) {
      this.#returnFov = this.#camera.fov;
      this.emit('start');
    }
    this.#phase = 'fly';
    this.#fadeLevel = 0;
    this.#t = THREE.MathUtils.clamp(progress, 0, 1);
    this.#lastYaw = undefined;
    this.#applyPose(0, true);
  }

  /** Merges new tuning values and rebuilds the path, keeping the current progress. */
  setTuning(tuning: Partial<HoleFlyoverTuning>) {
    Object.assign(this.tuning, tuning);
    if (!this.#waypoints) return;
    if (!this.#build()) {
      // The hole no longer qualifies (minHoleLength was raised past it)
      if (this.isActive) this.#beginReturn(true);
      return;
    }
    if (this.#phase === 'fly' || this.#phase === 'hold') this.#applyPose(0, true);
  }

  /** Advances the flight by `dt` seconds and poses the camera. Call once per frame while `isActive`. */
  update(dt: number) {
    if (this.#phase === 'idle') return;
    const step = Math.min(dt, MAX_DT);

    if (this.#phase === 'fly') {
      if (!this.isPaused) this.#t = Math.min(1, this.#t + step / this.#duration);
      this.#applyPose(step, false);
      if (this.#t >= 1 && !this.isPaused) {
        this.#phase = 'hold';
        this.#holdTime = 0;
      }
      return;
    }

    if (this.#phase === 'hold') {
      if (!this.isPaused) this.#holdTime += step;
      this.#applyPose(step, false);
      if (this.#holdTime >= this.tuning.endHold) this.#beginReturn(false);
      return;
    }

    this.#updateReturn(step);
  }

  #begin() {
    const wasActive = this.isActive;
    this.#phase = 'fly';
    this.#t = 0;
    this.#holdTime = 0;
    this.#fadeLevel = 0;
    this.#roll = 0;
    this.#lastYaw = undefined;
    this.#applyPose(0, true);
    if (!wasActive) this.emit('start');
  }

  /** Builds the camera and look-at curves. Returns false when the hole is too short. */
  #build() {
    if (!this.#waypoints) return false;
    const { tee, pin, aim, sights = [] } = this.#waypoints;
    const tuning = this.tuning;

    // Hole line: tee, optional aim point and sights, pin. A waypoint sitting on
    // the tee, the pin or another waypoint adds nothing and would kink the curve.
    const between: THREE.Vector3[] = [];
    const accept = (point: THREE.Vector3) => {
      const isClear = [tee, pin, ...between].every(other => point.distanceTo(other) > MIN_WAYPOINT_GAP);
      if (isClear) between.push(point);
    };
    if (aim) accept(aim);
    if (tuning.tourSights) sights.slice(0, MAX_SIGHTS).forEach(accept);
    const span = pin.clone().sub(tee).setY(0);
    const along = (point: THREE.Vector3) => point.clone().sub(tee).setY(0).dot(span) / Math.max(span.lengthSq(), 1);
    between.sort((a, b) => along(a) - along(b));

    const line = new THREE.CatmullRomCurve3([tee, ...between, pin], false, 'centripetal');
    const holeLength = line.getLength();
    if (holeLength < tuning.minHoleLength) return false;

    const endDistance = Math.min(tuning.endDistance, holeLength * 0.4);
    const startTangent = line.getTangentAt(0).setY(0).normalize();
    const orbit = THREE.MathUtils.degToRad(tuning.orbitDeg);
    const orbitStart = Math.min(endDistance * ORBIT_LEAD_IN, holeLength * 0.6);

    // Mid-flight lift on top of the straight tee-height to end-height ramp.
    // Short holes fly flat, fading the lift in over the next half length.
    const liftScale = THREE.MathUtils.smoothstep(holeLength, tuning.shortHoleLength, tuning.shortHoleLength * 1.5);
    const lift = Math.max(0, tuning.midHeight - (tuning.teeHeight + tuning.endHeight) / 2) * liftScale;

    const camPoints: THREE.Vector3[] = [];
    const lookPoints: THREE.Vector3[] = [];
    const floors: number[] = [];

    // A point on the hole line; before the tee it runs straight on back
    const onLine = (distance: number) => distance < 0
      ? tee.clone().addScaledVector(startTangent, distance)
      : line.getPointAt(Math.min(distance / holeLength, 1));

    // One leg of the flight. `s` runs 0 to 1 in flight order; a reverse leg
    // starts at the green end and finishes behind the tee.
    const addLeg = (isReverse: boolean) => {
      let turnAngle: number | undefined;
      for (let i = 0; i < PATH_SAMPLES; i++) {
        const s = i / (PATH_SAMPLES - 1);
        const distance = isReverse
          ? THREE.MathUtils.lerp(holeLength - endDistance, -tuning.teeBack, s)
          : THREE.MathUtils.lerp(-tuning.teeBack, holeLength - endDistance, s);

        const point = onLine(distance);

        // Arrival sweep: spiral in around the pin instead of flying straight at it
        const remaining = holeLength - distance;
        if (orbit !== 0 && remaining < orbitStart) {
          const sweep = 1 - (remaining - endDistance) / Math.max(orbitStart - endDistance, 1);
          point.sub(pin).applyAxisAngle(_up, orbit * sweep * sweep).add(pin);
        }

        // Heights and clearance ramp from the tee end to the green end of the hole
        const fromTee = isReverse ? 1 - s : s;
        const lineY = point.y;
        const groundY = this.#groundY(point.x, point.z) ?? lineY;
        floors.push(groundY + THREE.MathUtils.lerp(tuning.clearanceStart, tuning.clearanceEnd, fromTee));
        point.y = lineY + THREE.MathUtils.lerp(tuning.teeHeight, tuning.endHeight, fromTee) + lift * Math.sin(Math.PI * fromTee);
        camPoints.push(point);

        // Look target runs ahead on the hole line and settles on the pin. It
        // keeps the line's own height: following the ground would nod the
        // camera at every rise.
        const ahead = onLine(THREE.MathUtils.clamp(distance + tuning.lookAhead, 0, holeLength));
        if (!isReverse) {
          lookPoints.push(ahead);
          continue;
        }

        // A reverse leg looks the way it travels, then turns to face the hole
        // so the tee view does not have to spin round. The target swings round
        // the camera: slid along the line it would pass underneath, tipping the
        // view straight down and flipping it in a single frame.
        const behind = onLine(distance - tuning.lookAhead);
        const turned = THREE.MathUtils.smoothstep(s, TURN_START, 1);
        if (turned === 0) {
          lookPoints.push(behind);
          continue;
        }
        const fromYaw = Math.atan2(behind.x - point.x, behind.z - point.z);
        let angle = wrapAngle(Math.atan2(ahead.x - point.x, ahead.z - point.z) - fromYaw);
        // Keep turning the same way: near a half turn the shorter way changes
        // sides from one sample to the next
        if (turnAngle !== undefined) angle = turnAngle + wrapAngle(angle - turnAngle);
        turnAngle = angle;
        const yaw = fromYaw + angle * turned;
        const reach = THREE.MathUtils.lerp(
          Math.hypot(behind.x - point.x, behind.z - point.z),
          Math.hypot(ahead.x - point.x, ahead.z - point.z),
          turned,
        );
        lookPoints.push(new THREE.Vector3(
          point.x + Math.sin(yaw) * reach,
          THREE.MathUtils.lerp(behind.y, ahead.y, turned),
          point.z + Math.cos(yaw) * reach,
        ));
      }
    };

    const legs = tuning.direction === 'roundTrip' ? [false, true] : [tuning.direction === 'reverse'];
    legs.forEach(addLeg);
    const count = camPoints.length;

    // Terrain clearance is added as one broad swell rather than by clamping
    // each point to the ground below it, which would trace every bump.
    // Spreading each point's shortfall to its neighbours first means the
    // averaging that follows can never bring the path back under the floor.
    const last = count - 1;
    const shortfall = camPoints.map((point, i) => Math.max(0, floors[i] - point.y));
    let lifts = shortfall.map((_, i) => {
      let highest = 0;
      for (let j = Math.max(0, i - TERRAIN_SPREAD); j <= Math.min(last, i + TERRAIN_SPREAD); j++) {
        highest = Math.max(highest, shortfall[j]);
      }
      return highest;
    });
    for (let pass = 0; pass < TERRAIN_SPREAD; pass++) {
      lifts = lifts.map((value, i) => (lifts[Math.max(0, i - 1)] + value * 2 + lifts[Math.min(last, i + 1)]) / 4);
    }
    camPoints.forEach((point, i) => { point.y += lifts[i]; });

    this.#camPath = new THREE.CatmullRomCurve3(camPoints, false, 'centripetal');
    // Many control points need a finer arc-length table than the default 200
    this.#camPath.arcLengthDivisions = count * 10;
    this.#lookPath = new THREE.CatmullRomCurve3(lookPoints, false, 'centripetal');
    this.#holeLength = holeLength;

    const legTime = tuning.direction === 'roundTrip' ? ROUND_TRIP_TIME : 1;
    const seconds = Math.min(tuning.maxDuration, tuning.baseDuration + holeLength * tuning.durationPerMeter) * legTime;
    this.#duration = Math.max(seconds / Math.max(tuning.speed, 0.05), 0.5);
    return true;
  }

  #groundY(x: number, z: number) {
    if (!this.#groundMeshes) return undefined;
    return GroundUtils.getGroundYFromScene(this.#groundMeshes, x, z)?.y;
  }

  /** Constant cruise speed with a quadratic ramp at each end. */
  #ease(t: number) {
    const ramp = THREE.MathUtils.clamp(this.tuning.easeFraction, 0.001, 0.5);
    const cruise = 1 / (1 - ramp);
    if (t < ramp) return cruise * t * t / (2 * ramp);
    if (t > 1 - ramp) return 1 - cruise * (1 - t) * (1 - t) / (2 * ramp);
    return cruise * (t - ramp / 2);
  }

  #applyPose(dt: number, snap: boolean) {
    if (!this.#camPath || !this.#lookPath) return;
    const camera = this.#camera;

    // Arc-length parameter gives even ground speed; the same curve parameter
    // then indexes the look path, which has matching control points.
    const eased = this.#ease(this.#t);
    const u = this.#camPath.getUtoTmapping(eased, eased * this.#camPath.getLength());
    this.#camPath.getPoint(u, _position);
    this.#lookPath.getPoint(u, _look);

    if (snap) {
      this.#currentLook.copy(_look);
    } else {
      this.#currentLook.lerp(_look, 1 - Math.exp(-dt * this.tuning.lookSmoothing));
    }

    camera.position.copy(_position);
    camera.lookAt(this.#currentLook);

    // Roll into turns, driven by how fast the flight path is changing heading.
    // Heading is taken across a long chord of the path: the exact tangent
    // wobbles between control points and would rock the horizon.
    this.#camPath.getPointAt(Math.min(1, eased + BANK_WINDOW), _tangent);
    this.#camPath.getPointAt(Math.max(0, eased - BANK_WINDOW), _chordStart);
    _tangent.sub(_chordStart);
    const yaw = Math.atan2(_tangent.x, _tangent.z);
    const maxRoll = THREE.MathUtils.degToRad(this.tuning.bankDeg);
    if (snap || this.#lastYaw === undefined || dt <= 0) {
      if (snap) this.#roll = 0;
    } else {
      const turn = wrapAngle(yaw - this.#lastYaw);
      const target = THREE.MathUtils.clamp((turn / dt) * BANK_GAIN, -maxRoll, maxRoll);
      this.#roll += (target - this.#roll) * (1 - Math.exp(-dt * BANK_SMOOTHING));
    }
    this.#lastYaw = yaw;
    this.#roll = THREE.MathUtils.clamp(this.#roll, -maxRoll, maxRoll);
    if (this.#roll !== 0) camera.rotateZ(this.#roll);

    // The tee view shifts the frustum sideways for off-centre screens; fly centred
    camera.applyFrustumOffset(dt, 0, false);
    this.#setFov(this.tuning.fovDeg);
  }

  #setFov(fov: number) {
    if (this.#camera.fov === fov) return;
    this.#camera.fov = fov;
    this.#camera.updateProjectionMatrix();
  }

  #beginReturn(skipped: boolean) {
    this.#phase = 'return';
    this.#returnT = 0;
    this.#wasSkipped = skipped;
    this.#fromPosition.copy(this.#camera.position);
    this.#fromQuaternion.copy(this.#camera.quaternion);
    this.#fromFov = this.#camera.fov;
  }

  #updateReturn(dt: number) {
    const camera = this.#camera;
    const blendTime = Math.max(this.tuning.blendTime, 0.001);
    this.#returnT = Math.min(1, this.#returnT + dt / blendTime);

    // Tee pose as the shot camera will set it on the frame after `done`
    _matrix.lookAt(camera.staticCamPos, camera.staticLookAt, _up);
    _quaternion.setFromRotationMatrix(_matrix);

    if (this.tuning.returnMode === 'fade') {
      // Fade out on the green, cut at full black, fade in on the tee
      const isOnTee = this.#returnT >= 0.5;
      this.#fadeLevel = isOnTee ? (1 - this.#returnT) * 2 : this.#returnT * 2;
      if (isOnTee) {
        camera.position.copy(camera.staticCamPos);
        camera.quaternion.copy(_quaternion);
        this.#setFov(this.#returnFov);
      }
    } else {
      const k = THREE.MathUtils.smootherstep(this.#returnT, 0, 1);
      camera.position.lerpVectors(this.#fromPosition, camera.staticCamPos, k);
      camera.quaternion.slerpQuaternions(this.#fromQuaternion, _quaternion, k);
      this.#setFov(THREE.MathUtils.lerp(this.#fromFov, this.#returnFov, k));
    }

    if (this.#returnT >= 1) {
      this.#phase = 'idle';
      this.#fadeLevel = 0;
      this.#setFov(this.#returnFov);
      this.emit('done', this.#wasSkipped);
    }
  }
}
