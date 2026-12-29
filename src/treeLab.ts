import * as THREE from 'three';
import EventEmitter from 'eventemitter3';
import { CourseSurfaceType } from '@/courses/surfaces';
import { GolfBall } from '@/objects/golfBall';
import { TreeCollider, type TreeShape } from '@/physics/treeCollision';
import type { GameSettings } from '@/settings';
import { UITreeLab, type TreeLabShot } from '@/ui/UITreeLab';
import { isMeshObject } from '@/utils/mesh';
import { cssToken } from '@/utils/css';

/** What the tree lab needs from the game. */
export type TreeLabOptions = {
  /** The tree to hit, usually `TreePlanter.sample`. */
  tree: { model: THREE.Group, shape: TreeShape };
  /** Collision values are read from and saved to these. */
  settings: GameSettings;
  /** Where the panel is added. */
  parent: string | Element;
};

interface TreeLabEvents {
  /** The close button was pressed; go back to the game. */
  close: () => void;
}

const DEFAULT_SHOT: TreeLabShot = { speed: 65, launch: 17, distance: 20, seed: 1 };
const SETTLE_MS = 300;

/**
 * A test range with one tree and a preset shot through its leaves, for tuning
 * how the ball behaves. It has its own scene and camera: render those while open.
 *
 *   const lab = new TreeLab({ tree: planter.sample, settings, parent: document.body });
 *   // each frame: lab.update(delta); renderer.render(lab.scene, lab.camera);
 */
export class TreeLab extends EventEmitter<TreeLabEvents> {
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(35, 1, 0.5, 500);

  #ball: GolfBall;
  #ground: THREE.Mesh;
  #tree = new THREE.Group();
  #shape: TreeShape;
  #settings: GameSettings;
  #panel: UITreeLab;
  #shot: TreeLabShot = { ...DEFAULT_SHOT };
  #marker: THREE.Mesh;
  #replayTimer = 0;
  #handleChange = () => this.#scheduleReplay();

  constructor(options: TreeLabOptions) {
    super();
    this.#shape = options.tree.shape;
    this.#settings = options.settings;

    this.scene.background = new THREE.Color(cssToken('--tree-lab-sky'));
    const light = new THREE.Color(cssToken('--tree-lab-light'));
    const bounce = new THREE.Color(cssToken('--tree-lab-bounce-light'));
    this.scene.add(new THREE.HemisphereLight(light, bounce, 2), new THREE.DirectionalLight(light, 1.5));

    const groundGeometry = new THREE.PlaneGeometry(400, 400, 4, 4).rotateX(-Math.PI / 2);
    this.#ground = new THREE.Mesh(groundGeometry, new THREE.MeshStandardMaterial({ color: cssToken('--tree-lab-ground') }));
    this.#ground.userData.surface = CourseSurfaceType.Fairway;
    this.scene.add(this.#ground);

    for (const child of options.tree.model.children) {
      if (isMeshObject(child) && (child.userData.lod ?? 0) === 0) this.#tree.add(child.clone());
    }
    this.scene.add(this.#tree);

    this.#ball = new GolfBall(this.scene, {
      clearTrail: 'start',
      groundMeshes: [this.#ground],
      setupData: {} as OpenGolfSim.SetupData,
    });
    // Drawn larger than life so it can be followed from the side
    this.#ball.object.scale.setScalar(4);

    this.#marker = new THREE.Mesh(
      new THREE.RingGeometry(0.4, 0.6, 32).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: cssToken('--tree-lab-marker') }),
    );
    this.scene.add(this.#marker);
    this.#ball.on('landed', () => this.#showLanding());

    this.#panel = new UITreeLab(options.parent, { settings: options.settings, shot: this.#shot });
    this.#panel.on('shot', (shot) => {
      this.#shot = shot;
      this.#scheduleReplay();
    });
    this.#panel.on('replay', () => this.replay());
    this.#panel.on('close', () => this.emit('close'));

    this.#settings.on('change', this.#handleChange);
    window.addEventListener('resize', this.#frame);
    this.#frame();
    this.replay();
  }

  /** Plays the preset shot again from the start. */
  replay() {
    clearTimeout(this.#replayTimer);
    const { speed, launch, distance, seed } = this.#shot;
    this.#tree.position.set(0, 0, distance);
    this.#tree.updateMatrixWorld(true);
    const collider = new TreeCollider();
    collider.add(this.#shape, [this.#tree.matrixWorld.clone()]);
    collider.settings = { ...this.#settings.values, isTreeCollision: true };
    collider.seed = seed;

    const start = new THREE.Vector3(0, 0, 0);
    this.#ball.cancelShotEnd();
    this.#ball.physics.trees = collider;
    this.#marker.visible = false;
    this.#ball.reset(new THREE.Vector3(0, 0, distance), start);
    this.#ball.launchShot({
      ballSpeed: speed,
      verticalLaunchAngle: launch,
      horizontalLaunchAngle: 0,
      spinSpeed: 4500,
      spinAxis: 0,
    } as OpenGolfSim.Shot);
  }

  /** Call once per frame while the lab is showing. */
  update(delta: number) {
    this.#ball.update(delta);
    const collider = this.#ball.physics.trees;
    const { carry, total } = this.#ball.stats;
    if (collider) this.#panel.showResult({ ...collider.hits, carry, total });
  }

  dispose() {
    clearTimeout(this.#replayTimer);
    this.#ball.cancelShotEnd();
    this.#ball.trail?.dispose();
    this.#settings.off('change', this.#handleChange);
    window.removeEventListener('resize', this.#frame);
    this.#panel.destroy();
    // The tree's geometry and materials belong to the course
    for (const mesh of [this.#ground, this.#marker, this.#ball.object]) {
      if (!isMeshObject(mesh)) continue;
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    }
  }

  /** Waits for a slider to settle before firing again. */
  #scheduleReplay() {
    clearTimeout(this.#replayTimer);
    this.#replayTimer = setTimeout(() => this.replay(), SETTLE_MS);
  }

  #showLanding() {
    if (this.#marker.visible) return;
    this.#marker.position.copy(this.#ball.object.position).setY(0.05);
    this.#marker.visible = true;
  }

  /** A side-on view of the whole flight, pulled back on narrow screens. */
  #frame = () => {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    const back = 45 * Math.max(1, 1.5 / this.camera.aspect);
    this.camera.position.set(-back, 10, 26);
    this.camera.lookAt(0, 6, 26);
    this.camera.layers.enable(2);
    this.camera.updateProjectionMatrix();
  };
}
