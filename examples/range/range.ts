import {
  THREE,
  app,
  AimPoint,
  CourseLight,
  CourseKeyboardControls,
  GolfBall,
  GroundPhysics,
  ShotPerspectiveCamera,
  UIShotData,
  UIRangeFinder,
  UILoadingScreen,
  UIStats,
  UnitConversions,
  VolumetricClouds,
  MeshLoader,
  YardageLinesMaterial,
  generateSetupData,
  CoursePlayer,
  UIPlayerMenu,
  UIMainMenu,
  FuseRenderer,
  UILaunchMonitor,
  UIViewToggle,
  UIHeightChart,
  UIDispersionChart,
  TargetShaderMaterial,
  UIClubViews,
  estimateClubDelivery,
  UIGameSettings,
  FlightView,
  GameSettings,
  createDefaultSettings,
  fromSetupPreferences,
  toSetupPreferences,
  type GameSettingsValues,
  type UnitsAware,
} from '@opengolfsim/fuse';
import rangeMtnsModel from './models/rangeMtns.glb?url';
import bagStandModel from './models/bagstand.glb?url';
import fairwayTexture from './textures/gen_fairway_tex.png?url';
import fairwayMap from './textures/gen_fairway_map.png?url';

import { PlayerState } from '@/courses/types';
import { clubUpDown } from '@/utils/clubs';

const sunColor = new THREE.Color('#fcfae9');
const skyColor = new THREE.Color('#abd0db');
const fogColor = new THREE.Color('#9bb0b7');
const cloudColor = new THREE.Color('#ffffff');
const mountainColor = new THREE.Color('#687e80');
const hashMarks = [50, 100, 150, 200, 250, 300];

const gameContext: {
  startPoint: THREE.Vector3,
  aimPoint: THREE.Vector3,
  currentPlayer?: CoursePlayer,
  canvas?: HTMLCanvasElement,
  // Environment
  timer: THREE.Timer,
  scene?: THREE.Scene,
  renderer?: FuseRenderer,
  golfBall?: GolfBall,
  lightGroup?: CourseLight,
  fog?: THREE.Fog,  
  clouds?: VolumetricClouds,
  ground?: THREE.Mesh,
  groundLines?: THREE.Mesh,
  mountain?: THREE.Object3D,
  groundCollider?: GroundPhysics,
  yardageLines?: YardageLinesMaterial,
  targetMaterial?: TargetShaderMaterial,
  targetRadius: number,

  // Setup Data
  setupData?: OpenGolfSim.SetupData,
  /** The host's default preferences, for "Reset to defaults" */
  defaults?: Partial<OpenGolfSim.SetupData>,

  // UI
  shotData?: UIShotData,
  loadingScreen?: UILoadingScreen,
  rangeFinder?: UIRangeFinder,
  stats?: UIStats,
  playerMenu?: UIPlayerMenu,
  mainMenu?: UIMainMenu,
  launchMonitor?: UILaunchMonitor,
  viewToggle?: UIViewToggle,
  heightChart?: UIHeightChart,
  dispersionChart?: UIDispersionChart,
  clubViews?: UIClubViews,
  gameSettings?: GameSettings,
  settings?: UIGameSettings,
  flightView?: FlightView,
  // Controls
  camera?: ShotPerspectiveCamera,
  controls?: CourseKeyboardControls,
  visualAimPoint?: AimPoint,

  meshLoader?: MeshLoader,

  // State
  distanceToAim: number,
  heightToAim: number,

} = {
  timer: new THREE.Timer(),
  startPoint: new THREE.Vector3(0, 0, 0),
  aimPoint: new THREE.Vector3(0, 0, 200),
  distanceToAim: 0,
  heightToAim: 0,
  targetRadius: 20,
};

function launchShot(shot: OpenGolfSim.Shot) {
  if (shot.ballSpeed && !gameContext.golfBall?.isShotActive) {
    gameContext.heightChart?.beginShot();
    gameContext.dispersionChart?.beginShot();
    gameContext.golfBall?.launchShot(shot, gameContext.currentPlayer);

    gameContext.shotData?.updateShotData(shot);

    const club = gameContext.currentPlayer?.currentClub;
    gameContext.clubViews?.update(shot, estimateClubDelivery(shot, club));

    // start tracking after a delay based on ball speed
    // the default is 3 seconds
    const trackingDelayScale = Math.min(shot.ballSpeed / 150, 1);
    gameContext.camera?.setTracking(true, trackingDelayScale);
  }
}

async function setupWorld() {
  gameContext.timer.connect(document);

  const canvas = document.getElementById('canvas');
  if (!canvas || !(canvas instanceof HTMLCanvasElement)) throw new Error('Unable to find canvas in HTML. Make sure you create a root canvas element (e.g. <canvas id="canvas"></canvas>)');
  gameContext.canvas = canvas;
  gameContext.renderer = new FuseRenderer({
    canvas,
    adaptive: true,
    renderMode: 'webgpu',
    forceWebGL: gameContext.setupData?.backend === 'webgl',
    qualityLevel: gameContext.setupData?.qualityLevel ?? 1
  });

  await gameContext.renderer.init();
}


async function createGroundPlane() {
  if (!gameContext.scene) throw new Error('Missing base scene');
  const rangeWidth = 500;
  const rangeHeight = 700;
  const widthRatio = rangeHeight / rangeWidth;
  const grassScale = 100;

  const textureLoader = new THREE.TextureLoader(gameContext.loadingScreen?.manager);
  const grassTexture = textureLoader.load(fairwayTexture);
  console.log('grassTexture', grassTexture);
  grassTexture.wrapS = THREE.RepeatWrapping;
  grassTexture.wrapT = THREE.RepeatWrapping;
  grassTexture.colorSpace = THREE.SRGBColorSpace; // correct color rendering
  grassTexture.anisotropy = gameContext.renderer?.getMaxAnisotropy() || 1;
  
  const grassNormalMap = textureLoader.load(fairwayMap);
  grassNormalMap.wrapS = THREE.RepeatWrapping;
  grassNormalMap.wrapT = THREE.RepeatWrapping;
  grassNormalMap.colorSpace = THREE.SRGBColorSpace; // correct color rendering
  grassNormalMap.anisotropy = gameContext.renderer?.getMaxAnisotropy() || 1;
    
  let floorMaterial = new THREE.MeshStandardMaterial({
    name: 'floor',
    map: grassTexture,
    normalMap: grassNormalMap,
    color: new THREE.Color('#fce3ff'),
    roughness: 1,
    metalness: 0,
  });
  
  // Floor - Lighter wood planks
  const floorGeometry = new THREE.PlaneGeometry(rangeWidth, rangeHeight, 50, 70);

  // Tile the grass via geometry UVs (like course meshes) rather than
  // texture.repeat, which GrassSurface-based materials (TargetShaderMaterial)
  // don't apply.
  const floorUv = floorGeometry.attributes.uv;
  for (let i = 0; i < floorUv.count; i++) {
    floorUv.setXY(i, floorUv.getX(i) * grassScale, floorUv.getY(i) * grassScale * widthRatio);
  }

  gameContext.ground = new THREE.Mesh(floorGeometry, floorMaterial);
  gameContext.ground.rotation.x = -Math.PI / 2;
  gameContext.ground.position.y = 0;
  gameContext.ground.position.z = 140;
  gameContext.ground.receiveShadow = true;
  gameContext.ground.userData.surface = 'fairway';

  gameContext.scene.add(gameContext.ground);
  
  gameContext.groundLines = gameContext.ground.clone();
  gameContext.groundLines.position.y = 0.001;
  
  gameContext.scene.add(gameContext.groundLines);

  const downrange = new THREE.Vector3(0, 0, 1); // looking down -Z

  const distances = [...hashMarks].map(val => gameContext.setupData?.units === 'imperial' ? UnitConversions.yardsToMeters(val) : val);

  gameContext.yardageLines = new YardageLinesMaterial(
    gameContext.groundLines,
    gameContext.startPoint,
    downrange,
    distances,
    {
      lineWidth:  0.5,
      lineLength: 50,
      maxTextureSize: gameContext.renderer?.getMaxTextureSize(),
      labels: hashMarks,
      lineColor:  [1, 1, 1, 0.5],
      feather:    0.2,   // 10% soft fade at each end
      texelsPerMeter: 40
    }
  );

  await loadMountain(grassTexture, grassNormalMap);
}


async function loadMountain(
  grassTexture: THREE.Texture,
  grassNormalMap: THREE.Texture
) {
  gameContext.mountain = await gameContext.meshLoader?.load(rangeMtnsModel, true);
  if (!gameContext.mountain) {
    console.warn('Unable to load mountain mesh!');
    return;
  }

  const mountainMaterial = new THREE.MeshStandardMaterial({
    map: grassTexture,
    normalMap: grassNormalMap,
    roughness: 1,
    color: mountainColor,
    displacementScale: 0.5,
    normalScale: new THREE.Vector2(0, 0.5),
    metalness: 0
  });
  
  const offsetZ = 900;
  // @ts-expect-error
  gameContext.mountain.material = mountainMaterial;
  gameContext.mountain.position.set(0, -12, offsetZ);
  gameContext.mountain.scale.set(20, 20, 20);
  gameContext.scene?.add(gameContext.mountain);
  
  
  const bagStand = await gameContext.meshLoader?.load(bagStandModel);
  if (!bagStand) {
    console.warn('Unable to load mountain mesh!');
    return;
  }
  
  bagStand.rotation.y = THREE.MathUtils.degToRad(180);
  // bagStand.rotation.set(0, -Math.PI / 2, 0);
  bagStand.position.set(-2, 0.1, 0);
  gameContext.scene?.add(bagStand);
  
}

async function setupRange() {
  // created before the renderer so the game pane has its layout size at init
  gameContext.viewToggle = new UIViewToggle('#top-center', {
    layout: '#view-layout',
    gamePane: '#game-pane',
    storageKey: 'fuse-range-view',
    detailPane: true
  });

  await setupWorld();
  const player = gameContext.setupData?.players?.[0];
  if (!player) throw new Error('No player found in setup data');
  if (!player.clubs?.length) throw new Error('No clubs found for player');
  // setup range player
  gameContext.currentPlayer = new CoursePlayer(player, true);
  console.log('gameContext.currentPlayer', gameContext.currentPlayer)

  if (!gameContext.renderer) {
    throw new Error('Renderer must be created first');
  }
  gameContext.meshLoader = new MeshLoader(gameContext.renderer, gameContext.loadingScreen?.manager);

  
  gameContext.scene = new THREE.Scene();
  gameContext.scene.background = skyColor;
  gameContext.lightGroup = new CourseLight({
    color: sunColor,
    ambient: { enabled: true, intensity: 1.3 },
    directional: { enabled: true, intensity: 1.3 },
  });
  gameContext.scene.add(gameContext.lightGroup);

  gameContext.fog = new THREE.Fog(fogColor, 200, 1000);
  gameContext.scene.fog = gameContext.fog;

  await createGroundPlane();

  // target ring on the ground around the aim point (10 yd / 10 m radius)
  gameContext.targetRadius = gameContext.setupData?.units === 'imperial'
    ? UnitConversions.yardsToMeters(10)
    : 10;
  if (gameContext.ground) {
    gameContext.targetMaterial = new TargetShaderMaterial(gameContext.ground, gameContext.aimPoint, {
      gimmeDistances: [gameContext.targetRadius],
      requiresGreen: false,
      hideHoleCutout: true
    });
  }

  if (!gameContext.renderer) throw new Error('Renderer should exist before creating camera');
  if (!gameContext.ground) throw new Error('Ground physics should exist before creating camera');
  gameContext.camera = new ShotPerspectiveCamera({
    scene: gameContext.ground,
    // follow the canvas size (not the window) so aspect stays correct in chart view
    canvas: document.getElementById('canvas'),
    far: 1000,
    autoPosition: true,
    // fov: 25,
    // cameraOffsetYZ: [3, 12],
    cameraOffsetX: gameContext.setupData?.cameraOffset ? -(gameContext.setupData.cameraOffset / 100) : 0
  });

  gameContext.visualAimPoint = new AimPoint(gameContext.camera, {
    units: gameContext.setupData?.units
  });
  await gameContext.visualAimPoint.load();
  gameContext.scene.add(gameContext.visualAimPoint.object);

  if (!gameContext.canvas) {
    throw new Error('Missing canvas in gameContext');
  }
  gameContext.controls = new CourseKeyboardControls({ testShots: true, swipeShots: true, element: gameContext.canvas });
  gameContext.controls.on('aim', aimKeys => {
    if (gameContext.camera) gameContext.camera.aimKeys = aimKeys;
  });
  gameContext.controls.on('toggleStats', () => gameContext.stats?.toggle());
  gameContext.controls.on('testShot', shot => launchShot(shot));
  gameContext.controls.on('club', (direction) => {
    if (gameContext.currentPlayer) {
      const newClub = clubUpDown(gameContext.currentPlayer.clubs, gameContext.currentPlayer.currentClub, direction);
      if (newClub) clubChange(newClub);
    }
  });
  
  if (gameContext.setupData?.showLaunchStatus) {
    gameContext.launchMonitor = new UILaunchMonitor('#lm-status');
  }
  // start hidden (press S to toggle)
  gameContext.stats = new UIStats('#render-stats', { hidden: true, renderer: gameContext.renderer?.renderer });

  // Sky/Clouds
  gameContext.clouds = new VolumetricClouds(gameContext.camera, {
    radius: 800,
    density: 0.4,
    opacity: 0.8,
    scale: 6,
    skyColor,
    fogColor,
    cloudColor,
    position: new THREE.Vector3(0, 0, 0)
  });
  gameContext.scene.add(gameContext.clouds.object);
  
  
  // if (!app.world) throw new Error('Missing physics world. Did you call app.initialize() first?');
  if (!gameContext.setupData) throw new Error('Missing setupData');
  gameContext.golfBall = new GolfBall(gameContext.scene, {
    setupData: gameContext.setupData,
    clearTrail: 'start',
    groundMeshes: [gameContext.ground]
  });
  gameContext.golfBall.on('shotEnded', onShotEnded);

  gameContext.shotData = new UIShotData('#shot-data', { units: gameContext.setupData?.units });

  if (gameContext.viewToggle) {
    gameContext.heightChart = new UIHeightChart(gameContext.viewToggle.bottomPane, {
      units: gameContext.setupData?.units
    });
    gameContext.dispersionChart = new UIDispersionChart(gameContext.viewToggle.rightPane, {
      units: gameContext.setupData?.units
    });

    if (gameContext.viewToggle.detailPane) {
      // one iron set for every club for now; strike point is the image center
      gameContext.clubViews = new UIClubViews(gameContext.viewToggle.detailPane, {
        handedness: gameContext.currentPlayer.player.handedness
      });
      gameContext.clubViews.setClub(gameContext.currentPlayer.currentClub);
    }

  }

  // gameContext.rangeFinder = new UIRangeFinder('#top-center', { units: gameContext.setupData?.units });
  
  console.log('gameContext.setupData?.players', gameContext.setupData?.players);

  gameContext.mainMenu = new UIMainMenu('#top-left');
  gameContext.mainMenu.on('stats', () => gameContext.stats?.toggle());
  // gameContext.mainMenu.on('help', () => app.help())
  // gameContext.mainMenu.on('exit', () => app.exit())
  gameContext.playerMenu = new UIPlayerMenu('#top-left', {
    // setupData: gameContext.setupData,
    players: [gameContext.currentPlayer]
  });
  gameContext.playerMenu.on('selectClub', club => clubChange(club));
  setupSettings();
  

  gameContext.renderer.generateEnvironment(gameContext.scene, gameContext.clouds.object);
  gameContext.renderer.setupPostProcessing(gameContext.scene, gameContext.camera);

  setupNextShot();

  // if (gameContext.setupData?.players.length) {
  //   gameContext.playerMenu?.update({ player: gameContext.setupData.players[0] });
  // }
  await gameContext.renderer.compile(gameContext.scene, gameContext.camera);  
}

async function preLoad() {
  gameContext.loadingScreen = new UILoadingScreen(document.body, { loadingPrefix: 'Hitting the range' });
  gameContext.loadingScreen.on('load', () => {
    requestAnimationFrame(animate);
    gameContext.renderer?.startAdaptiveResolution();
    app.setLoaded();
  });
  gameContext.loadingScreen.load(setupRange);
  document.body.style.opacity = '1';
}

function onShotEnded() {
  const stats = gameContext.golfBall?.stats;
  if (stats?.total) {
    gameContext.dispersionChart?.addShot(stats.lateral, stats.total);
  }

  setupNextShot();

  app.sendShotResult(
    {
      shot: gameContext.golfBall?.lastShot,
      stats: gameContext.golfBall?.stats,
      player: gameContext.currentPlayer?.player,
      club: gameContext.currentPlayer?.currentClub,
    }
  );
}

async function initializeSetup(payload: any) {
  console.log('Received setup event', payload);
  if (!payload?.setupData) throw new Error('No setupData received in setup event!');
  gameContext.setupData = payload?.setupData as OpenGolfSim.SetupData;
  gameContext.defaults = payload?.defaults;
  preLoad();
}

async function initializeDebug() {
  gameContext.setupData = generateSetupData(1);
  preLoad();
}

function clubChange(club: OpenGolfSim.Club) {
  if (!gameContext.currentPlayer) throw new Error('No active player');
  gameContext.currentPlayer.currentClub = club;
  gameContext.heightChart?.clear();
  gameContext.dispersionChart?.clear();
  gameContext.clubViews?.clear();
  gameContext.clubViews?.setClub(club);
  gameContext.aimPoint = new THREE.Vector3(0, 0, club.distance);
  gameContext.camera?.setPositions(gameContext.startPoint, gameContext.aimPoint);
  gameContext.playerMenu?.update(gameContext.currentPlayer);
  app.sendPlayerUpdate(gameContext.currentPlayer, gameContext.startPoint.toArray());
  updateAimPoint();
}

/** Settings menu: game options and camera tuning. Edits are saved and applied live. Club is picked from the player menu. */
function setupSettings() {
  const { camera } = gameContext;
  if (!gameContext.currentPlayer || !camera) return;

  const setupData = gameContext.setupData;
  const defaults = createDefaultSettings(camera.getSettings(), {
    ...fromSetupPreferences(gameContext.defaults),
    units: setupData?.units,
  });
  const settings = new GameSettings(defaults, {
    saved: fromSetupPreferences(setupData),
    // Without a host app, edits survive a page refresh in localStorage instead
    storageKey: app.appType === 'web' ? 'ogs-fuse-settings' : undefined,
  });
  gameContext.gameSettings = settings;
  gameContext.settings = new UIGameSettings(document.body, { settings, omit: ['gimme', 'volume', 'isFlyoverEnabled', 'flyoverSpeed', 'flyoverReturn', 'flyoverDirection', 'flyoverFrequency'], hasFlightView: true });
  if (gameContext.renderer && gameContext.scene) {
    gameContext.flightView = new FlightView(document.body, gameContext.renderer, gameContext.scene);
  }
  // Game input is off while the menu is open, so arrow keys reach its sliders
  const setGameInput = (isEnabled: boolean) => {
    if (gameContext.controls) gameContext.controls.enabled = isEnabled;
  };
  gameContext.settings.on('open', () => setGameInput(false));
  gameContext.settings.on('close', () => setGameInput(true));
  gameContext.settings.on('save', (changes) => app.savePreferences(toSetupPreferences(changes)));
  gameContext.mainMenu?.on('settings', () => gameContext.settings?.open());

  const apply = <K extends keyof GameSettingsValues>(key: K, value: GameSettingsValues[K]) => {
    if (camera.isSettingKey(key)) {
      camera.applySettings({ [key]: value });
      camera.setPositions(gameContext.startPoint, gameContext.aimPoint);
      return;
    }

    if (key === 'units') {
      const units = value as OpenGolfSim.MeasurementUnits;
      if (gameContext.setupData) gameContext.setupData.units = units;
      const displays: (UnitsAware | undefined)[] = [
        gameContext.shotData,
        gameContext.heightChart,
        gameContext.dispersionChart,
        gameContext.visualAimPoint,
      ];
      for (const display of displays) display?.setUnits(units);
      updateAimPoint();
    } else if (key === 'stimp' && gameContext.golfBall) {
      gameContext.golfBall.physics.stimpLevel = Number(value);
    } else if (key.startsWith('flightView') || key.startsWith('isFlightView')) {
      gameContext.flightView?.applySettings(settings.values);
    } else if (key === 'elevation' && gameContext.golfBall) {
      gameContext.golfBall.physics.setElevation(Number(value));
    }
  };

  settings.on('change', apply);
  // Values saved by an earlier session take effect before the first shot
  settings.applySaved();
}

function setupNextShot(playerStatus?: CoursePlayer) {
  gameContext.camera?.setTracking(false);
  gameContext.camera?.setPositions(gameContext.startPoint, gameContext.aimPoint);
  gameContext.golfBall?.reset(gameContext.aimPoint, gameContext.startPoint);
  updateAimPoint()
  
  if (gameContext.currentPlayer) {
    gameContext.playerMenu?.update(gameContext.currentPlayer);
    app.sendPlayerUpdate(gameContext.currentPlayer, gameContext.startPoint.toArray());
  }
}

function updateAimPoint() {
  gameContext.distanceToAim = gameContext.startPoint.distanceTo(gameContext.aimPoint);
  gameContext.heightToAim = gameContext.startPoint.y - gameContext.aimPoint.y;
  gameContext.rangeFinder?.update(gameContext.distanceToAim, gameContext.heightToAim);
  gameContext.heightChart?.setTarget(gameContext.distanceToAim);
  gameContext.dispersionChart?.setTarget(gameContext.distanceToAim, gameContext.targetRadius);
  gameContext.targetMaterial?.setPosition(gameContext.aimPoint);
  gameContext.golfBall?.aimAt(gameContext.aimPoint);
}

function animate(animDelta: number) {
  requestAnimationFrame(animate);

  gameContext.stats?.begin();  
  const delta = gameContext.timer.getDelta();   

  if (gameContext.golfBall) {
    gameContext.golfBall.update(delta);
    gameContext.targetMaterial?.update(gameContext.golfBall, delta);
  }

  // gameContext.renderer?.clear();

  if (gameContext.controls) gameContext.controls.update(delta);
  
  if (gameContext.clouds) gameContext.clouds.update(delta);

  
  if (gameContext.scene && gameContext.golfBall) {
    if (gameContext.golfBall.isShotActive && gameContext.golfBall.object) {
      gameContext.camera?.track(delta, gameContext.startPoint, gameContext.golfBall.object.position);
    } else {
      const aimChanged = gameContext.camera?.update(
        delta,
        gameContext.startPoint,
        gameContext.aimPoint
      );
      if (aimChanged) {
        updateAimPoint();
      }
    }
    
    // should come after the camera update
    gameContext.visualAimPoint?.update(gameContext.aimPoint, gameContext.distanceToAim, gameContext.heightToAim, gameContext.golfBall.isShotActive);
  }
  
  if (gameContext.camera && gameContext.scene) {
    gameContext.renderer?.render(gameContext.scene, gameContext.camera, gameContext.fog);
    if (gameContext.golfBall) {
      gameContext.flightView?.update({ golfBall: gameContext.golfBall, aimPoint: gameContext.aimPoint, camera: gameContext.camera });
    }
  }
  
  if (gameContext.shotData && gameContext.golfBall) {
    gameContext.shotData.updateShotResult(gameContext.golfBall.stats);
  }

  if (gameContext.golfBall?.isShotActive) {
    // redraws are skipped internally when no new samples have arrived
    gameContext.heightChart?.updateLive(
      gameContext.golfBall.stats.heightSamples,
      gameContext.golfBall.stats.distanceSamples
    );
    gameContext.dispersionChart?.updateLive(
      gameContext.golfBall.stats.lateralSamples,
      gameContext.golfBall.stats.distanceSamples
    );
  }  
  gameContext.stats?.end();
  gameContext.timer.update(animDelta);

}
// use this on load of page, with test data
app.initialize(() => {
  if (app.appType === 'web') {
    initializeDebug();
  }
});

// sent by OpenGolfSim Desktop/Mobile apps
app.on('setup', initializeSetup);
// sent by OpenGolfSim Desktop/Mobile apps
app.on('shot', shot => launchShot(shot));
