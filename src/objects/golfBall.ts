import * as THREE from 'three';
import EventEmitter from 'eventemitter3';
import { BallPhysics, ShotEndEvent } from '@/physics/ballPhysics';
import { BallTrail } from '@/objects/ballTrail';
import { CourseColliderType, CourseSurfaceProperties, CourseSurfaceType } from '@/courses/surfaces';
import { QualityMode } from '@/utils/quality';
import { ballShadowUniforms } from '@/shaders/lightmap';

const FIXED_DT = 1 / 60;
const SAMPLE_EVERY_N_STEPS = 4;

export interface GolfBallEvents {
  beforeShotEnd: (event: ShotEndEvent) => void,
  shotEnded: (event: ShotEndEvent) => void,
  holedOut: () => void,
  landed: (velocity: number) => void
}

type BallTrailClearMode = 'start' | 'end' | 'never';

type GolfBallOptions = {
  waitTime?: number;
  setupData: Partial<OpenGolfSim.SetupData>;
  /** Clear ball trail before the shot. Default is to clear when the shot ends. */
  clearTrail?: BallTrailClearMode;
  groundMeshes: THREE.Mesh[];
  stimpLevel?: number;
  qualityLevel?: QualityMode
}

export type ShotStats = {
  apex: number;
  lateral: number;
  carry: number;
  total: number;
  roll: number;
  surface: CourseColliderType;
  startPosition?: THREE.Vector3;
  landPosition?: THREE.Vector3;
  endPosition?: THREE.Vector3;
  targetPosition?: THREE.Vector3;
  landLateral?: number;
  landSampleIndex?: number;
  heightSamples: number[];
  distanceSamples: number[];
  lateralSamples: number[];
}

const createDefaultStats = (): ShotStats => ({
  apex: 0, lateral: 0, carry: 0, total: 0, roll: 0,
  surface: CourseSurfaceType.Base,
  heightSamples: [],
  distanceSamples: [],
  lateralSamples: [],
});

export class GolfBall extends EventEmitter<GolfBallEvents> {
  radius: number;
  stats: ShotStats;
  isShotActive: boolean;
  isShotWaiting: boolean;
  startPoint: THREE.Vector3;
  aimPoint: THREE.Vector3;
  object: THREE.Object3D;
  trail?: BallTrail;
  physics: BallPhysics;
  clearTrail: BallTrailClearMode;
  qualityLevel: QualityMode;
  #setupData: Partial<OpenGolfSim.SetupData>;
  #waitTime: number;
  #timeout?: number;
  #scene: THREE.Scene;
  #accumulator: 0;
  #physicsStep: number;
  #isBallAtRest: boolean;
  lastShot?: OpenGolfSim.Shot;
  ballMaterial: THREE.MeshBasicMaterial;
  groundMeshes: THREE.Mesh[];

  constructor(scene: THREE.Scene, options: GolfBallOptions) {
    super();
    this.radius = 0.0213;
    this.stats = createDefaultStats();
    
    const opts = options || {};
    this.groundMeshes = options.groundMeshes;
    this.clearTrail = options.clearTrail ?? 'end';
    this.#setupData = options.setupData;
    this.#waitTime = options.waitTime ?? 3000;
    this.qualityLevel = options.qualityLevel ?? QualityMode.Low;
    this.#scene = scene;
    this.#accumulator = 0;
    this.#physicsStep = 0;
    this.#isBallAtRest = false;
    this.startPoint = new THREE.Vector3(0, 0, 0);
    this.aimPoint = new THREE.Vector3(0, 0, 0);
    this.isShotActive = false;
    this.isShotWaiting = false;

    this.ballMaterial = new THREE.MeshBasicMaterial( { color: 0xeeeeee } );

    // Create ball mesh once
    const geometry = new THREE.IcosahedronGeometry(this.radius, 5);
    this.object = new THREE.Mesh(geometry, this.ballMaterial);
    this.object.castShadow = false;
    this.object.frustumCulled = false;
    this.#scene.add(this.object);

    // Create physics once — reused across all shots
    this.physics = new BallPhysics(this.object, this.radius, this.groundMeshes, options.setupData?.stimpLevel);
    this.physics.on('shotEnded', event => this._onShotEnded(event));
    this.physics.on('holedOut', () => this.emit('holedOut'));
    this.physics.on('landed', (v) => this.emit('landed', v));
    this.physics.setElevation(this.#setupData?.elevation);

  }

  reset(aimPoint: THREE.Vector3, startPoint: THREE.Vector3, holePoint?: THREE.Vector3) {
    this.isShotWaiting = false;

    this.object.visible = true;
    this.startPoint.copy(startPoint);
    this.object.position.copy(startPoint);
    this.object.position.y += this.radius;

    if (this.clearTrail === 'end') {
      this.#resetBallTrail();
    }
    
    this.aimAt(aimPoint)
  
    this.#physicsStep = 0;
    
    this.physics.reset(this.object.position, holePoint);
  }

  #resetBallTrail() {
    if (!this.object) {
      console.warn('No ball object to add trail to');
      return;
    }
    if (this.trail) {
      this.trail.reset(this.object);  // reuse existing instance
    } else {
      this.trail = new BallTrail(this.#scene, this.object, {
        qualityLevel: this.qualityLevel,
      });
    }
  }

  getPosition() {
    return this.physics.mesh.position;
  }
  
  isOnGreen(preShot = false) {
    return (preShot || this.physics?.isGrounded) && this.physics?.currentSurface?.type === 'green';
  }


  _onShotEnded(event: ShotEndEvent) {
    if (!this.stats.endPosition) {
      this.stats.endPosition = this.object?.position.clone();
    }
    if (event.surface) {
      this.stats.surface = event.surface;
    }
    // Capture the exact rest position as the final sample, then stop sampling
    this.#updateStats(true);
    this.#isBallAtRest = true;

    // if (event.isInWater) {
    //   this.isShotActive = false;
    //   this.emit('shotEnded', event);
    //   return;
    // }
    // let waitTime = event.isInWater ? 500 : this.#waitTime;
    this.emit('beforeShotEnd', event);
    clearTimeout(this.#timeout);
    this.#timeout = setTimeout(() => {
      this.isShotActive = !this.#setupData.practiceMode && !!event.isInWater;
      console.log(`[golfBall.shotEnded] isShotActive: ${this.isShotActive}`);
      this.emit('shotEnded', event);
    }, this.#waitTime);
  }

  aimAt(aimPoint: THREE.Vector3) {
    this.aimPoint = aimPoint;
    if (!this.object) {
      console.error('No ball object created yet');
      return;
    }
    const direction = new THREE.Vector3().subVectors(aimPoint, this.object.position);
    direction.y = 0; // flatten to horizontal — we only want the yaw
    direction.normalize();
    // Extract yaw angle from direction
    const yaw = Math.atan2(direction.x, direction.z);
    // Set a clean rotation (only yaw, no pitch/roll)
    this.object.rotation.set(0, yaw, 0);  
  }

  getTrailPoints() {
    return this.trail?.points.map(point => point.toArray())
  }

  launchShot(shot: OpenGolfSim.Shot, player?: OpenGolfSim.Player) {
    if (this.isShotActive) {
      return;
    }
    if (this.clearTrail === 'start') {
      this.#resetBallTrail();
    }
    this.isShotActive = true;
    this.lastShot = shot;
    const isPutt = shot.verticalLaunchAngle < 1;
    this.stats = createDefaultStats();

    this.#accumulator = 0;
    this.#physicsStep = 0;
    this.#isBallAtRest = false;

    console.log('Shot launched, accumulator reset');

    if (this.trail) {
      // add first point
      this.trail.addPoint();
    }
    this.stats.startPosition = this.object?.position.clone();
    this.stats.targetPosition = this.aimPoint.clone();

    if (this.physics) {
      if (player?.boost && player.boost > 1) {
        const originalSpeed = shot.ballSpeed;
        shot.ballSpeed = originalSpeed * player.boost;
        console.log(`Boosting shot ${player.boost}x (${originalSpeed} -> ${shot.ballSpeed})`);
      }
      this.physics.launchShot(shot, isPutt);
    }
  }


  update(delta: number) {
    // const frameDelta = Math.min(delta, 0.1);
    let frameDelta = Math.min(delta, 0.1);
    // When display rate closely matches physics rate, snap to prevent
    // accumulator drift that causes 0-step/2-step alternation
    if (Math.abs(frameDelta - FIXED_DT) < 0.002) {
      frameDelta = FIXED_DT;
    }

    this.#accumulator += frameDelta;

    if (this.physics) {
      // Fixed-timestep physics
      let steps = 0;
      while (this.#accumulator >= FIXED_DT) {
        this.physics.update(FIXED_DT);
        this.trail?.onPhysicsStep(this.isShotActive);
        this.#updateStats();
        this.#physicsStep++;
        this.#accumulator -= FIXED_DT;
        steps++;
      }
      // useful for debugging physics on slower devices
      // if (steps !== 1) console.log(`Steps: ${steps}, accum: ${this.#accumulator.toFixed(5)}`);
    }
    if (this.object.visible) {
      ballShadowUniforms.ballPos.value.copy(this.object.position);
    } else {
      ballShadowUniforms.ballPos.value.set(0, -1e4, 0);
    }

    if (this.trail) {
      this.trail.update(this.isShotActive);
    }
  }
  #updateStats(forceSample = false) {
    if (!this.isShotActive || this.#isBallAtRest || !this.object) return;

    const height = this.object.position.y - this.startPoint.y;

    if (height > this.stats.apex) {
      this.stats.apex = height;
    }
    this.stats.total = this.startPoint.distanceTo(this.object.position);

    
    this.stats.lateral = this.getLateralDistance(this.startPoint, this.aimPoint, this.object.position);

    let isLandingStep = false;
    if (this.physics?.isLanded && !this.stats.landPosition) {
      this.stats.landPosition = this.object.position.clone();
      this.stats.landLateral = this.stats.lateral;
      isLandingStep = true;
    }

    if (!this.physics?.isLanded) {
      this.stats.carry = this.stats.total;
    } else {
      this.stats.roll = this.stats.total - this.stats.carry;
    }

    // Always sample the landing step so the flight path ends exactly at the landing point
    if (forceSample || isLandingStep || this.#physicsStep % SAMPLE_EVERY_N_STEPS === 0) {
      this.stats.heightSamples.push(height);
      this.stats.lateralSamples.push(this.stats.lateral);
      this.stats.distanceSamples.push(this.stats.total);
      if (isLandingStep) {
        this.stats.landSampleIndex = this.stats.heightSamples.length - 1;
      }
    }
  }
  getLateralDistance(startPoint: THREE.Vector3, aimPoint: THREE.Vector3, ballPosition: THREE.Vector3) {
    // Direction vector from start to aim (XZ plane only)
    const lineDir = new THREE.Vector2(
      aimPoint.x - startPoint.x,
      aimPoint.z - startPoint.z
    ).normalize();

    // Vector from start to ball (XZ plane)
    const toBall = new THREE.Vector2(
      ballPosition.x - startPoint.x,
      ballPosition.z - startPoint.z
    );

    // 2D cross product gives signed perpendicular distance
    // Positive = right of the line, Negative = left
    const lateralDistance = lineDir.x * toBall.y - lineDir.y * toBall.x;

    return lateralDistance;
  }

}