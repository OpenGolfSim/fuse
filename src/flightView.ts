import * as THREE from 'three';
import { CanvasTarget, MeshBasicNodeMaterial, type WebGPURenderer } from 'three/webgpu';
import type { GolfBall } from '@/objects/golfBall';
import type { FlightPrediction } from '@/physics/ballPhysics';
import type { FuseRenderer } from '@/renderer';
import type { TreePlanter } from '@/trees';
import { UIFlightView } from '@/ui/UIFlightView';
import { cssToken } from '@/utils/css';

/** Where the flight view can look from. */
export const FlightViewCameras = ['tee', 'midpoint', 'landing', 'side'] as const;
/** Window sizes the flight view offers. */
export const FlightViewSizes = ['small', 'medium', 'large'] as const;

/** Saved choices for the flight view window. */
export type FlightViewSettings = {
  isFlightViewEnabled: boolean;
  flightViewCamera: typeof FlightViewCameras[number];
  flightViewSize: typeof FlightViewSizes[number];
  /** Most redraws per second; lower is lighter on the device. */
  flightViewFps: number;
  isFlightViewTrees: boolean;
  /** Fade trees that block this view of the ball. The window's eye button. */
  isFlightViewOcclusion: boolean;
};

/** Flight view choices before any edits. */
export const DefaultFlightViewSettings: FlightViewSettings = {
  isFlightViewEnabled: false,
  flightViewCamera: 'side',
  flightViewSize: 'medium',
  flightViewFps: 20,
  isFlightViewTrees: false,
  isFlightViewOcclusion: true,
};

/** What the view needs from the game each frame. */
export type FlightViewFrame = {
  golfBall: GolfBall;
  aimPoint: THREE.Vector3;
  /** The main camera; the view shows the same layers. */
  camera: THREE.Camera;
  planter?: TreePlanter;
  /** Take the window off screen, e.g. during a flyover. */
  isHidden?: boolean;
};

/** Metres of picture, top to bottom, that the panning cameras try to keep around the ball. */
const FRAMED_HEIGHT = 8;
/** Height of a camera standing on the ground, in metres. */
const EYE_HEIGHT = 1.8;
const UP = new THREE.Vector3(0, 1, 0);

/**
 * A second, live view of the shot in a small window: from the tee, from the
 * middle of the flight, beside the landing spot, or side on to the whole
 * flight. Nothing is created until it is switched on.
 *
 *   const view = new FlightView(document.body, renderer, scene);
 *   view.applySettings(settings.values);
 *   // after the main render
 *   view.update({ golfBall, aimPoint, camera });
 */
export class FlightView {
  /** The window's eye button was pressed; save the new choice and call `applySettings`. */
  onToggleOcclusion?: (isOn: boolean) => void;
  /** The window's tree button was pressed; save the new choice and call `applySettings`. */
  onToggleTrees?: (isOn: boolean) => void;
  #parent: Element;
  #renderer: FuseRenderer;
  #scene: THREE.Scene;
  #settings: FlightViewSettings = { ...DefaultFlightViewSettings };
  #window?: UIFlightView;
  #target?: CanvasTarget;
  #camera = new THREE.PerspectiveCamera(30, 16 / 9, 1, 3000);
  #markers?: { group: THREE.Group, ball: THREE.Mesh, apex: THREE.Mesh };
  #lastRender = 0;
  #width = 0;
  #height = 0;

  #shot?: OpenGolfSim.Shot;
  #flight?: FlightPrediction;
  #tee = new THREE.Vector3();
  #landing = new THREE.Vector3();
  #apex = new THREE.Vector3();
  #middle = new THREE.Vector3();
  #side = new THREE.Vector3();
  #look = new THREE.Vector3();
  #groundY = 0;

  constructor(parent: Element, renderer: FuseRenderer, scene: THREE.Scene) {
    this.#parent = parent;
    this.#renderer = renderer;
    this.#scene = scene;
  }

  applySettings(settings: FlightViewSettings) {
    this.#settings = { ...settings };
    if (!settings.isFlightViewEnabled) {
      this.#dispose();
      return;
    }
    // A second canvas is only drawn by the WebGPU backend. The WebGL fallback has
    // no canvas targets and would draw this view into the corner of the main canvas.
    const backend = (this.#renderer.renderer as { backend?: { isWebGPUBackend?: boolean } }).backend;
    if (!backend?.isWebGPUBackend) {
      this.#dispose();
      return;
    }
    if (!this.#window) this.#create();
    this.#window!.setSize(settings.flightViewSize);
    this.#window!.setOcclusion(settings.isFlightViewOcclusion && settings.isFlightViewTrees);
    this.#window!.setTrees(settings.isFlightViewTrees);
    this.#lastRender = 0;
  }

  /** Call after the main render. Costs nothing while the view is off. */
  update(frame: FlightViewFrame) {
    const view = this.#window;
    const target = this.#target;
    if (!view || !target) return;

    const { golfBall } = frame;
    this.#followShot(golfBall, frame.aimPoint);

    // The landing camera sits out the climb and comes up as the ball starts down
    const isClimbing = golfBall.isShotActive && !golfBall.physics.isLanded
      && !!this.#flight && golfBall.object.position.y < this.#apex.y - 0.5
      && this.#horizontalDistance(this.#tee, golfBall.object.position) < this.#horizontalDistance(this.#tee, this.#apex);
    const isHidden = !!frame.isHidden || (this.#settings.flightViewCamera === 'landing' && isClimbing);
    view.setVisible(!isHidden);
    if (isHidden) return;

    const now = performance.now();
    // Half a frame of slack, so a 30 fps cap on a 60 Hz display is not rounded down to 20
    if (now - this.#lastRender < 1000 / this.#settings.flightViewFps - 8) return;
    this.#lastRender = now;

    const { width, height } = view.getCanvasSize();
    if (width === 0 || height === 0) return;
    if (width !== this.#width || height !== this.#height) {
      this.#width = width;
      this.#height = height;
      target.setSize(width, height, false);
    }

    this.#aimCamera(golfBall.object.position, width / height);
    this.#camera.layers.mask = frame.camera.layers.mask;
    view.setTreesAvailable(!!frame.planter);
    this.#render(frame);
  }

  /** Takes the window off screen until the next `update`. */
  hide() {
    this.#window?.setVisible(false);
  }

  #create() {
    this.#window = new UIFlightView(this.#parent);
    this.#window.onToggleOcclusion = isOn => this.onToggleOcclusion?.(isOn);
    this.#window.onToggleTrees = isOn => this.onToggleTrees?.(isOn);
    this.#target = new CanvasTarget(this.#window.canvas);
    this.#target.setPixelRatio(1);
    this.#width = 0;
    this.#height = 0;

    const sphere = new THREE.SphereGeometry(1, 12, 8);
    const marker = (token: string) => {
      const material = new MeshBasicNodeMaterial({ color: new THREE.Color(cssToken(token)) });
      material.fog = false;
      return new THREE.Mesh(sphere, material);
    };
    const ball = marker('--text-color');
    const apex = marker('--primary-color');
    const group = new THREE.Group();
    group.add(ball, apex);
    // Shown only while this view draws, so the main camera never sees them
    group.visible = false;
    this.#scene.add(group);
    this.#markers = { group, ball, apex };
  }

  #dispose() {
    this.#window?.destroy();
    this.#window = undefined;
    this.#target?.dispose();
    this.#target = undefined;
    if (this.#markers) {
      const { group, ball, apex } = this.#markers;
      this.#scene.remove(group);
      ball.geometry.dispose();
      for (const mesh of [ball, apex]) (mesh.material as THREE.Material).dispose();
      this.#markers = undefined;
    }
  }

  #horizontalDistance(a: THREE.Vector3, b: THREE.Vector3) {
    return Math.hypot(a.x - b.x, a.z - b.z);
  }

  /** Works out where this shot, or the one being aimed, peaks and lands. */
  #followShot(golfBall: GolfBall, aimPoint: THREE.Vector3) {
    if (golfBall.isShotActive) {
      if (golfBall.lastShot && golfBall.lastShot !== this.#shot) {
        this.#shot = golfBall.lastShot;
        this.#tee.copy(golfBall.stats.startPosition ?? golfBall.startPoint);
        const isPutt = this.#shot.verticalLaunchAngle < 1;
        this.#flight = isPutt ? undefined : golfBall.physics.predictFlight(this.#shot, this.#tee);
        this.#frameFlight(golfBall, aimPoint);
      }
      return;
    }
    this.#shot = undefined;
    this.#flight = undefined;
    this.#tee.copy(golfBall.startPoint);
    // Aiming moves slowly, and the ground lookup is only needed when it has moved
    if (!this.#landing.equals(aimPoint) || !this.#middle.lengthSq()) this.#frameFlight(golfBall, aimPoint);
  }

  /** Before a shot, and for putts, the aim point stands in for the landing spot. */
  #frameFlight(golfBall: GolfBall, aimPoint: THREE.Vector3) {
    this.#landing.copy(this.#flight?.landing ?? aimPoint);
    if (this.#flight) {
      this.#apex.copy(this.#flight.apex);
    } else {
      this.#apex.lerpVectors(this.#tee, this.#landing, 0.5);
    }
    this.#middle.lerpVectors(this.#tee, this.#landing, 0.5);
    this.#side.subVectors(this.#landing, this.#tee).setY(0).normalize().cross(UP);
    this.#groundY = golfBall.physics.getTerrainHeight(this.#middle.x, this.#middle.z);
  }

  #aimCamera(ball: THREE.Vector3, aspect: number) {
    const camera = this.#camera;
    const mode = this.#settings.flightViewCamera;
    camera.aspect = aspect;

    if (mode === 'side') {
      // Far enough off the line to hold both ends and the top of the flight
      const length = this.#horizontalDistance(this.#tee, this.#landing);
      const rise = Math.max(this.#apex.y - this.#tee.y, 4);
      camera.fov = 30;
      const half = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
      const distance = Math.max((length * 0.6) / (half * aspect), (rise * 0.7) / half, 15);
      this.#look.copy(this.#middle).setY(this.#middle.y + rise / 2);
      camera.position.copy(this.#look).addScaledVector(this.#side, distance);
    } else {
      if (mode === 'tee') {
        // Just behind and above the ball, so it starts in view
        camera.position.subVectors(this.#tee, this.#landing).setY(0).normalize()
          .multiplyScalar(3).add(this.#tee);
        camera.position.y = this.#tee.y + EYE_HEIGHT;
      } else if (mode === 'midpoint') {
        // A few metres off the line, so the camera never has to look straight up
        camera.position.copy(this.#middle).addScaledVector(this.#side, 4);
        camera.position.y = this.#groundY + EYE_HEIGHT;
      } else {
        camera.position.copy(this.#landing).addScaledVector(this.#side, 12);
        camera.position.y = this.#landing.y + 3;
      }
      this.#look.copy(ball);
      // Zoom in as the ball gets further away
      const distance = camera.position.distanceTo(ball);
      camera.fov = THREE.MathUtils.clamp(
        THREE.MathUtils.radToDeg(2 * Math.atan(FRAMED_HEIGHT / 2 / Math.max(distance, 0.1))), 4, 45,
      );
    }
    camera.lookAt(this.#look);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  }

  #render(frame: FlightViewFrame) {
    const renderer = this.#renderer.renderer as WebGPURenderer;
    const camera = this.#camera;
    const markers = this.#markers!;
    const { isFlightViewTrees, flightViewCamera } = this.#settings;

    // Markers keep the same size on screen however far the camera is
    const scaleAt = (mesh: THREE.Mesh, share: number) => mesh.scale.setScalar(
      camera.position.distanceTo(mesh.position) * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * share,
    );
    markers.ball.position.copy(frame.golfBall.object.position);
    scaleAt(markers.ball, 0.02);
    markers.apex.visible = flightViewCamera === 'side' && !!this.#flight;
    markers.apex.position.copy(this.#apex);
    scaleAt(markers.apex, 0.025);

    const trees = frame.planter?.treeGroup;
    const wereTreesVisible = trees?.visible ?? false;
    if (trees && !isFlightViewTrees) trees.visible = false;

    // The main view's shadows are reused, so this window never redraws them
    const frozenShadows: THREE.LightShadow[] = [];
    this.#scene.traverse(object => {
      const shadow = (object as THREE.DirectionalLight).isLight && object.castShadow
        ? (object as THREE.DirectionalLight).shadow
        : undefined;
      if (!shadow?.autoUpdate) return;
      shadow.autoUpdate = false;
      frozenShadows.push(shadow);
    });

    const mainTarget = renderer.getCanvasTarget();
    markers.group.visible = true;
    const draw = () => renderer.render(this.#scene, camera);
    try {
      renderer.setCanvasTarget(this.#target!);
      // This view works out its own blocking trees; with the eye off they are all solid
      if (frame.planter && isFlightViewTrees) {
        frame.planter.withViewFade(camera, frame.golfBall.object.position, this.#settings.isFlightViewOcclusion, draw);
      } else {
        draw();
      }
    } finally {
      renderer.setCanvasTarget(mainTarget);
      markers.group.visible = false;
      if (trees) trees.visible = wereTreesVisible;
      for (const shadow of frozenShadows) shadow.autoUpdate = true;
    }
  }
}
