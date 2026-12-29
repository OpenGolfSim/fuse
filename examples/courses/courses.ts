import { QualityMode } from '@/utils/quality';

import {
  THREE,
  app,
  AimPoint,
  CourseLight,
  CourseLoader,
  CourseGame,
  CourseKeyboardControls,
  GolfBall,
  ShotPerspectiveCamera,
  UICourseMap,
  UIShotData,
  UIRangeFinder,
  UIPlayerMenu,
  UIStats,
  UILoadingScreen,
  VolumetricClouds,
  generateSetupData,
  UIMainMenu,
  FuseRenderer,
  UIScorecard,
  AudioPlayer,
  UILaunchMonitor,
  UIHoleScoreToast,
  UIHazardDialog,
  UIGameSettings,
  FlightView,
  GameSettings,
  createDefaultSettings,
  fromSetupPreferences,
  toSetupPreferences,
  type GameSettingsValues,
  HoleFlyover,
  type HoleFlyoverWaypoints,
  FlyoverRoutes,
  type UnitsAware,
  UIHoleIntro,
  UIFlyoverSettings,
 } from '@opengolfsim/fuse';

const HoleOutSound = '../sounds/holeout.wav';
const GroundThudSound = '../sounds/thud.wav';
const Ktx2Path = '../ktx2/';
const PostShotDelay = 3000;

const gameContext: {
  isReady: boolean,
  startPoint: THREE.Vector3,
  aimPoint: THREE.Vector3,
  qualityLevel: QualityMode,
  canvas?: HTMLCanvasElement,
  // Environment
  timer: THREE.Timer,
  scene?: THREE.Scene;
  renderer?: FuseRenderer,
  golfBall?: GolfBall,
  lightGroup?: CourseLight,
  fog?: THREE.Fog,  
  clouds?: VolumetricClouds,

  // Course Data
  setupData?: OpenGolfSim.SetupData,
  /** The host's default preferences, for "Reset to defaults" */
  defaults?: Partial<OpenGolfSim.SetupData>,
  gameData?: OpenGolfSim.GameData,
  course?: CourseLoader,
  game?: CourseGame,
  
  // Controls
  camera?: ShotPerspectiveCamera,
  controls?: CourseKeyboardControls
  visualAimPoint?: AimPoint,
  
  // Audio
  audioPlayer?: AudioPlayer,
  // UI
  shotData?: UIShotData,
  courseMap?: UICourseMap,
  playerMenu?: UIPlayerMenu,
  mainMenu?: UIMainMenu,
  launchMonitor?: UILaunchMonitor,
  loadingScreen?: UILoadingScreen,
  rangeFinder?: UIRangeFinder,
  stats?: UIStats,
  gameSettings?: GameSettings,
  settings?: UIGameSettings,
  flightView?: FlightView,
  holeIntro?: UIHoleIntro,
  flyoverPanel?: UIFlyoverSettings,
  dialogs: {
    scorecard?: UIScorecard,
    hazard?: UIHazardDialog,
    toast?: UIHoleScoreToast,
  },
  // State
  distanceToAim: number,
  heightToAim: number,
  // Hole flyover
  flyover?: HoleFlyover,
  flyoverRoutes?: FlyoverRoutes,
  /** The flyover panel is open: the HUD is hidden and the flyover is a preview. */
  isConfiguringFlyover: boolean,
  /** Hole number waiting for its flyover; cleared once it has played. */
  pendingFlyoverHole?: string,
  /** Holes whose flyover has auto-played, for the 'first visit only' choice. */
  flownHoles: Set<string>,
} = {
  isReady: false,
  timer: new THREE.Timer(),
  startPoint: new THREE.Vector3(0, 0, 0),
  aimPoint: new THREE.Vector3(0, 0, 0),
  qualityLevel: QualityMode.Medium,
  distanceToAim: 0,
  heightToAim: 0,
  isConfiguringFlyover: false,
  flownHoles: new Set(),
  dialogs: {}
};

const defaultSkyColor = 'rgb(177, 205, 236)';
const defaultFogColor = 'rgb(255, 247, 224)';
const defaultCloudColor = 'rgb(255, 255, 255)';
// const lightColor = new THREE.Color('rgb(255, 247, 224)');

// The flyover calibration panel and its menu button are a developer tool: open
// the course with ?flyoverDebug=1
const isFlyoverDebug = new URLSearchParams(window.location.search).has('flyoverDebug');


function launchShot(shot: OpenGolfSim.Shot) {
  if (!gameContext.golfBall) return;

  // A real shot always wins over the hole preview
  gameContext.flyover?.skip();

  if (shot.ballSpeed && !gameContext.golfBall.isShotActive) {
    gameContext.shotData?.updateShotData(shot);
    gameContext.golfBall.launchShot(shot, gameContext.game?.activePlayer);
    
    // tracking scale controls how long we wait before tracking a shot between (0-150 MPH)
    const trackingScale = Math.min(shot.ballSpeed / 150, 1);
    gameContext.camera?.setTracking(true, trackingScale);
  }
}

/** Settings menu: game options, volume and camera tuning. Edits are saved and applied live. */
function setupSettings() {
  const { game, camera } = gameContext;
  if (!game || !camera) return;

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
  gameContext.settings = new UIGameSettings(document.body, {
    settings,
    omit: ['elevation'],
    hasTrees: !!gameContext.course?.planter,
    flyoverRoutes: gameContext.flyoverRoutes,
    hasFlyoverSetup: isFlyoverDebug,
    hasFlyoverPreview: game.gameMode !== 'minigolf',
    hasFlightView: true,
  });
  gameContext.settings.on('previewFlyover', previewFromSettings);
  gameContext.settings.on('configureFlyover', openFlyoverPanel);
  gameContext.settings.on('open', syncGameInput);
  gameContext.settings.on('close', syncGameInput);
  gameContext.settings.on('save', (changes, route) => {
    app.savePreferences(toSetupPreferences(changes, { route, gimmeDistances: game.gimmeDistances }));
  });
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
        gameContext.rangeFinder,
        gameContext.courseMap,
        gameContext.visualAimPoint,
        gameContext.holeIntro,
      ];
      for (const display of displays) display?.setUnits(units);
    } else if (key === 'stimp' && gameContext.golfBall) {
      gameContext.golfBall.physics.stimpLevel = Number(value);
    } else if (key.startsWith('treeFade') || key === 'isTreeFadeNearCamera') {
      gameContext.course?.planter?.setFadeSettings(settings.values);
    } else if (key === 'gimme') {
      // Same array the rules read, so gimme/auto-putt follow immediately.
      game.gimmeDistances[0] = Number(value);
      gameContext.course?.setGimmeDistances([...game.gimmeDistances]);
    } else if (key.startsWith('flightView') || key.startsWith('isFlightView')) {
      gameContext.flightView?.applySettings(settings.values);
    } else if (key === 'volume' && gameContext.audioPlayer) {
      gameContext.audioPlayer.masterVolume = Number(value) / 100;
    }
  };

  settings.on('change', apply);
  // Values saved by an earlier session take effect before the first shot
  settings.applySaved();
}

/**
 * Hole preview: the camera flies tee to green. With auto-play on it plays when a
 * hole starts, once per hole; `previewFlyover` plays it on request.
 */
function setupFlyover() {
  const { game, camera, course } = gameContext;
  if (!game || !camera || !course) return;

  const flyover = new HoleFlyover(camera, { groundMeshes: course.getGroundMeshes() });
  gameContext.flyover = flyover;
  gameContext.flyoverRoutes = new FlyoverRoutes({
    choice: gameContext.setupData?.flyover?.route,
    defaultChoice: gameContext.defaults?.flyover?.route,
    isChoiceStored: app.appType === 'web',
  });
  gameContext.holeIntro = new UIHoleIntro(document.body, { units: gameContext.setupData?.units });
  gameContext.holeIntro.on('skip', () => flyover.skip());

  flyover.on('start', () => {
    if (gameContext.controls) gameContext.controls.enabled = false;
    // Calibrating, the title card would sit over the preview
    if (gameContext.isConfiguringFlyover) return;
    gameContext.holeIntro?.update({
      number: game.activeHole.number,
      par: game.activeHole.par,
      length: flyover.holeLength,
    });
    gameContext.holeIntro?.show();
  });
  flyover.on('done', () => {
    gameContext.holeIntro?.hide();
    gameContext.settings?.resume();
    syncGameInput();
  });

  // The game sets up hole 1 in its constructor, before anything can listen
  gameContext.pendingFlyoverHole = game.activeHole.number;
  game.on('holeStarted', (hole) => {
    gameContext.pendingFlyoverHole = hole.number;
  });
}

/**
 * Game input is off while the settings menu or the flyover panel is open and
 * while the flyover flies, so a swipe or test key cannot play a shot and arrow
 * keys reach the sliders. Shots from a launch monitor still play.
 */
function syncGameInput() {
  if (!gameContext.controls) return;
  gameContext.controls.enabled = !gameContext.settings?.isOpen
    && !gameContext.flyover?.isActive
    && !gameContext.isConfiguringFlyover;
}

/** Calibration panel for the flyover routes. Opened from the settings menu, so it needs the settings. */
function setupFlyoverPanel() {
  const { flyover, flyoverRoutes, gameSettings } = gameContext;
  if (!isFlyoverDebug || !flyover || !flyoverRoutes || !gameSettings) return;

  const panel = new UIFlyoverSettings(document.body, {
    flyover,
    routes: flyoverRoutes,
    settings: gameSettings,
    getWaypoints: previewWaypoints,
  });
  gameContext.flyoverPanel = panel;
  panel.on('close', () => {
    gameContext.isConfiguringFlyover = false;
    // Still off while the camera returns to the tee; `done` turns it back on
    syncGameInput();
    setHudHidden(false);
  });
}

/** Opens the flyover panel with the HUD out of the way. The settings menu has already closed. */
function openFlyoverPanel() {
  if (!gameContext.flyoverPanel) return;
  gameContext.isConfiguringFlyover = true;
  syncGameInput();
  setHudHidden(true);
  gameContext.holeIntro?.hide();
  gameContext.flyoverPanel.open();
}

// Everything on screen except the canvas and the panels the player opens on purpose
const HUD_SELECTORS = ['#top-left', '#top-center', '#shot-data', '#bottom-right', '#toast'];

function setHudHidden(isHidden: boolean) {
  for (const selector of HUD_SELECTORS) {
    const element = document.querySelector<HTMLElement>(selector);
    if (element) element.style.visibility = isHidden ? 'hidden' : '';
  }
  // The map adds itself to the page rather than to one of the containers above
  const map = gameContext.courseMap?.container;
  if (map) map.style.visibility = isHidden ? 'hidden' : '';
  if (isHidden) gameContext.flightView?.hide();
}

/** The current hole's flyover points from a given start. Mini golf holes get no flyover. */
function flyoverWaypoints(tee: THREE.Vector3): HoleFlyoverWaypoints | undefined {
  const { game, course } = gameContext;
  if (!game || game.gameMode === 'minigolf') return undefined;
  const pin = game.pinPoint();
  return { tee, pin, aim: game.activeHole.waypoints.get('aim'), sights: course?.getHazardPoints(tee, pin) };
}

/** What an on-request flyover and the panel show: the hole from its tee, wherever the ball is. */
function previewWaypoints() {
  return flyoverWaypoints(gameContext.game?.activeHole.waypoints.get('tee') ?? gameContext.startPoint);
}

/** Flies a hole on the chosen route with the player's playback choices. */
function playFlyover(waypoints: HoleFlyoverWaypoints) {
  const { flyover, flyoverRoutes, gameSettings } = gameContext;
  if (!flyover) return;
  // Each flyover resolves its route afresh, so a random choice varies
  if (flyoverRoutes && gameSettings) {
    flyoverRoutes.applyTo(flyover, flyoverRoutes.resolve(), gameSettings.values);
  }
  flyover.start(waypoints);
}

/** Auto-play: flies the pending hole. Later players on the same hole go straight to the tee. */
function startPendingFlyover() {
  const { game } = gameContext;
  if (!game) return;
  if (gameContext.pendingFlyoverHole !== game.activeHole.number) return;
  gameContext.pendingFlyoverHole = undefined;

  if (!gameContext.gameSettings?.values.isFlyoverEnabled) return;
  const waypoints = flyoverWaypoints(gameContext.startPoint);
  if (!waypoints) return;

  const frequency = gameContext.gameSettings.values.flyoverFrequency;
  if (frequency === 'first' && gameContext.flownHoles.has(game.activeHole.number)) return;
  if (frequency === 'long' && game.activeHole.par < 4) return;
  gameContext.flownHoles.add(game.activeHole.number);

  playFlyover(waypoints);
}

/**
 * The P key or the host's command: flies the current hole now, with auto-play on
 * or off. Not during a shot or over a dialog. The controls are already disabled
 * while the settings menu or the flyover panel is open, and during a flyover.
 */
function previewFlyover() {
  const { golfBall, flyover, dialogs } = gameContext;
  if (!gameContext.isReady || flyover?.isActive || golfBall?.isShotActive) return;
  if (dialogs.scorecard?.isOpen || dialogs.hazard?.isOpen) return;
  const waypoints = previewWaypoints();
  if (waypoints) playFlyover(waypoints);
}

/** The settings menu's preview: flies the current hole with the menu out of the way, then brings it back. */
function previewFromSettings() {
  gameContext.settings?.suspend();
  previewFlyover();
  // Nothing flew, e.g. the hole is too short for a flyover or a ball is in the air
  if (!gameContext.flyover?.isActive) gameContext.settings?.resume();
}

function setupNextShot() {
  if (!gameContext.game) return;
  
  gameContext.camera?.setTracking(false);
  gameContext.startPoint.copy(gameContext.game.startPoint());
  gameContext.aimPoint.copy(gameContext.game.aimPoint());

  gameContext.camera?.setPositions(gameContext.startPoint, gameContext.aimPoint);
  if (gameContext.camera) {
    gameContext.course?.updateActiveGreen(gameContext.camera, gameContext.game.getActiveHoleNumber());
  }

  // recreate ball after each shot to ensure physics are fully reset
  gameContext.golfBall?.reset(gameContext.aimPoint, gameContext.startPoint, gameContext.game.activeHole.waypoints.get('pin'));

  aimPointUpdated(true);

  gameContext.clouds?.update();

  gameContext.courseMap?.updatePosition(gameContext.startPoint, gameContext.game.pinPoint());
  gameContext.courseMap?.updateHole(gameContext.game.activeHole);

  gameContext.game.autoSelectClub();
  gameContext.playerMenu?.update(gameContext.game.activePlayer);
  app.sendPlayerUpdate(gameContext.game.activePlayer, gameContext.startPoint.toArray());

  startPendingFlyover();
}

async function setupRenderer() {
  THREE.ColorManagement.enabled = true;
  
  const canvas = document.getElementById('canvas');
  if (!canvas || !(canvas instanceof HTMLCanvasElement)) throw new Error('Unable to find canvas in HTML. Make sure you create a root canvas element (e.g. <canvas id="canvas"></canvas>)');
  gameContext.canvas = canvas;
  gameContext.renderer = new FuseRenderer({
    canvas,
    renderMode: 'webgpu',
    adaptive: true,
    forceWebGL: gameContext.setupData?.backend === 'webgl',
    qualityLevel: gameContext.qualityLevel,
  });

  await gameContext.renderer.init();

  gameContext.camera = new ShotPerspectiveCamera(
    {
      autoPosition: true,
      far: 2000,
      cameraOffsetX: (gameContext.setupData?.cameraOffset ? -(gameContext.setupData.cameraOffset / 100) : 0),
    }
  );
}

async function setupScene() {
  const skyType = gameContext.course?.sceneSettings?.sky?.type;
  const cloudSettings = gameContext.course?.sceneSettings?.sky?.clouds;

  const skyColor = new THREE.Color(cloudSettings?.skyColor ?? defaultSkyColor);
  const fogColor = new THREE.Color(cloudSettings?.fogColor ?? defaultFogColor);
  const cloudColor = new THREE.Color(cloudSettings?.cloudColor ?? defaultCloudColor);

  // Base scene
  // TODO: move to course loader?
  gameContext.scene = new THREE.Scene(); 


  // Main Camera
  if (!gameContext.renderer) {
    throw new Error('Renderer does not exist!');
  }
  if (!gameContext.course) {
    throw new Error('Course object does not exist!');
  }
  if (!gameContext.camera) {
    throw new Error('Camera does not exist!');
  }
  
  
  // if (gameContext.setupData?.qualityLevel && gameContext.setupData?.qualityLevel > QualityMode.Medium) {
  //   gameContext.renderer.setupPostProcessing(gameContext.scene, gameContext.camera);
  // }
  gameContext.renderer.setupPostProcessing(gameContext.scene, gameContext.camera);
}

async function setupControls() {
  // Main Camera
  if (!gameContext.renderer) {
    throw new Error('Renderer does not exist!');
  }
  if (!gameContext.course) {
    throw new Error('Course object does not exist!');
  }
  if (!gameContext.camera) {
    throw new Error('Camera does not exist!');
  }
  if (!gameContext.scene) {
    throw new Error('Scene does not exist!');
  }

  // Aim point
  gameContext.visualAimPoint = new AimPoint(gameContext.camera, {
    units: gameContext.setupData?.units
  });
  await gameContext.visualAimPoint.load();
  gameContext.scene.add(gameContext.visualAimPoint.object);

  // Course Map
  if (!gameContext.course.courseMap) {
    throw new Error('Must pass a map image');
  }
  gameContext.courseMap = new UICourseMap({
    units: gameContext.setupData?.units,
    holes: gameContext.course?.holes,
    map: gameContext.course.courseMap,
    worldSize: gameContext.course.courseSize
  });
  gameContext.courseMap.on('holeChange', (hole) => {
    gameContext.game?.switchHole(hole);
    setupNextShot();
  });

  if (!gameContext.canvas) {
    throw new Error('Missing canvas in gameContext');
  }  
  // Controls
  gameContext.controls = new CourseKeyboardControls({ element: gameContext.canvas, testShots: true, swipeShots: true });
  gameContext.controls.on('aim', aimKeys => {
    if (gameContext.camera) gameContext.camera.aimKeys = aimKeys;
  });
  gameContext.controls.on('testShot', launchShot);
  gameContext.controls.on('toggleStats', () => gameContext.stats?.toggle());
  gameContext.controls.on('mulligan', () => gameContext.game?.mulligan());
  gameContext.controls.on('club', (direction) => {
    if (gameContext.game) {
      gameContext.game.clubUpDown(direction);
      gameContext.playerMenu?.update(gameContext.game.activePlayer);
      app.sendPlayerUpdate(gameContext.game.activePlayer, gameContext.startPoint.toArray());
    }
  });
  gameContext.controls.on('rehit', () => gameContext.game?.rehit());
  gameContext.controls.on('scorecard', () => gameContext.dialogs.scorecard?.toggle());
  gameContext.controls.on('map', () => gameContext.courseMap?.toggleMap());
  gameContext.controls.on('flyoverPreview', previewFlyover);
}

/**
 * Manually place ball
 */
function adjustStartPoint(newPosition: THREE.Vector3) {
  console.log('update start', newPosition);
  const ground = gameContext.course?.getGroundY(newPosition.x, newPosition.z);
  if (ground) {
    newPosition.y = ground.y;
  }
  gameContext.game?.updateStartPoint(newPosition);
  setupNextShot();
}

/**
 * Adjust the aim point
 */
function adjustAimPoint(newPosition: THREE.Vector3) {
  if (!gameContext.game) throw new Error('Course game not setup yet');
  // console.log('update aim', newPosition);
  const ground = gameContext.course?.getGroundY(newPosition.x, newPosition.z);
  if (ground) {
    newPosition.y = ground.y;
  }
  gameContext.aimPoint.copy(newPosition);
  gameContext.camera?.setPositions(gameContext.game.startPoint(), gameContext.aimPoint);

  aimPointUpdated(true);
}

/**
 * Called after the aim point has changed
 */
function aimPointUpdated(forced = false) {
  gameContext.distanceToAim = gameContext.startPoint.distanceTo(gameContext.aimPoint);
  gameContext.heightToAim = gameContext.aimPoint.y - gameContext.startPoint.y;
  gameContext.rangeFinder?.update(gameContext.distanceToAim, gameContext.heightToAim);
  gameContext.golfBall?.aimAt(gameContext.aimPoint);
  if (forced) {
    gameContext.visualAimPoint?.reset(gameContext.aimPoint);
  }
}


async function handleSetup(payload: any) {
  console.log('Received setup event', payload);
  if (!payload?.setupData) throw new Error('No setupData received in setup event!');
  if (!payload?.gameData) throw new Error('No gameData received in setup event!');
  gameContext.setupData = payload?.setupData as OpenGolfSim.SetupData;
  gameContext.gameData = payload?.gameData as OpenGolfSim.GameData;
  gameContext.defaults = payload?.defaults;
  preLoad();
}

async function setupCourse() {
  if (!gameContext?.setupData) {
    throw new Error('Missing setupData!');
  }
  if (!gameContext?.gameData?.courseUrl) {
    throw new Error('Missing a courseUrl to a GLB in the gameData object');
  }
  if (typeof gameContext.setupData?.qualityLevel !== 'undefined') {
    gameContext.qualityLevel = gameContext.setupData.qualityLevel;
  }
  
  await setupRenderer();
  
  if (!gameContext.renderer) {
    throw new Error('Missing FuseRenderer!');
  }
  if (!gameContext.camera) {
    throw new Error('Missing ShotCamera');
  }


  // load course details and meshes
  gameContext.course = new CourseLoader(
    gameContext.renderer,
    gameContext.camera,
    {
      setupData: gameContext.setupData,
      qualityLevel: gameContext.qualityLevel,
      manager: gameContext.loadingScreen?.manager,
      meshLoaderOptions: { ktx2Path: Ktx2Path }
    }
  );

  console.log('Creating base scene...');
  // create the initial scene
  await setupScene();
  if (!gameContext.scene) {
    throw new Error('Unable to create main scene (does not exist)');
  }

  await gameContext.course.load(gameContext.gameData.courseUrl, gameContext.scene);
  
  console.log('Course loaded', gameContext.course);
  console.log('Course settings', gameContext.course.sceneSettings);
  if (!gameContext.course.scene) throw new Error('Unable to load course scene');

  gameContext.camera.setScene(gameContext.course.getGroundMeshes());  

  console.log('Loading audio files...');
  // load audio
  gameContext.audioPlayer = new AudioPlayer();
  await gameContext.audioPlayer.load(HoleOutSound);  
  await gameContext.audioPlayer.load(GroundThudSound);

  
  console.log('Adding course scene...');
  // add loaded course to the scene
  gameContext.scene?.add(gameContext.course.scene);


  console.log('Create golf ball...');
  // create the golf ball
  gameContext.golfBall = new GolfBall(gameContext.scene, {
    setupData: gameContext.setupData,
    groundMeshes: gameContext.course.getGroundMeshes(),
    waitTime: PostShotDelay
  });
  // gameContext.golfBall.on('landed', (velocity: number) => {
  //   gameContext.audioPlayer?.play(GroundThudSound, velocity);
  // });
  gameContext.golfBall.on('holedOut', () => {
    gameContext.audioPlayer?.play(HoleOutSound);
  });
  gameContext.golfBall.on('shotEnded', (result) => {
    console.log('result', result);
    if (result.isInWater && !gameContext.setupData?.practiceMode) {
      gameContext.dialogs.hazard?.open();
    }
    app.sendShotResult(
      {
        shot: gameContext.golfBall?.lastShot,
        stats: gameContext.golfBall?.stats,
        player: gameContext.game?.activePlayer.player,
        club: gameContext.game?.activePlayer?.currentClub,
      }
    );
  });

  await setupControls();
  await gameContext.course.afterSetup(gameContext.golfBall);
  
  if (gameContext.renderer.environment) {
    gameContext.course.updateEnvironment(gameContext.renderer.environment);
  }

  console.log('Setup game logic...');
  // setup course game controller
  gameContext.game = new CourseGame(gameContext.course, gameContext.golfBall, { setupData: gameContext.setupData });
  gameContext.game?.on('nextShot', (player) => {
    console.log(`A new player (${player.name}) is up!`);
    setupNextShot();
  });
  gameContext.game?.on('roundEnded', () => {
    console.log(`The round is over!`);
    gameContext.dialogs.scorecard?.open(true);
  });
  gameContext.game?.on('playerHoleEnded', (result) => {
    console.log(`A player has finished the hole`, result);
    setTimeout(() => {
      gameContext.dialogs.toast?.update({
        hole: { number: result.hole.number, par: result.hole.par },
        player: result.player,
        label: result.label,
        score: result.score,
      });
      gameContext.dialogs.toast?.show(PostShotDelay - 500);
    }, 500);
  });
  gameContext.game.on('mulligan', () => {
    gameContext.dialogs.hazard?.close();
  });
  gameContext.game.on('rehit', () => {
    gameContext.dialogs.hazard?.close();
  });
  gameContext.game.on('drop', () => {
    gameContext.dialogs.hazard?.close();
  });

  gameContext.shotData = new UIShotData('#shot-data', { units: gameContext.setupData?.units });
  gameContext.rangeFinder = new UIRangeFinder('#top-center', { units: gameContext.setupData?.units });
  gameContext.mainMenu = new UIMainMenu('#top-left');
  gameContext.mainMenu.on('stats', () => gameContext.stats?.toggle());
  
  if (gameContext.setupData?.showLaunchStatus) {
    gameContext.launchMonitor = new UILaunchMonitor('#lm-status');
  }
  
  gameContext.dialogs.toast = new UIHoleScoreToast("#toast");

  gameContext.dialogs.scorecard = new UIScorecard('#scorecard', {
    players: gameContext.game?.players || [],
    holes: gameContext.course.holes
  });
  gameContext.dialogs.hazard = new UIHazardDialog('#hazard', { preventClose: true });
  gameContext.dialogs.hazard.on('drop', () => {
    gameContext.game?.drop();
  });
  gameContext.dialogs.hazard.on('mulligan', () => {
    gameContext.game?.mulligan();
  });
  gameContext.dialogs.hazard.on('rehit', () => {
    gameContext.game?.rehit();
  });

  gameContext.mainMenu.on('help', () => app.help())
  gameContext.mainMenu.on('exit', () => app.exit())

  gameContext.playerMenu = new UIPlayerMenu('#top-left', { players: gameContext.game?.players || [] });
  gameContext.playerMenu.on('showScorecard', () => {
    // gameContext.dialogs.scorecard?.updateScores();
    gameContext.dialogs.scorecard?.open();
  });
  gameContext.playerMenu.on('selectPlayer', player => {
    // handle player changed
    console.log('select player', player);
    if (gameContext.game) {
      gameContext.game.selectPlayer(player);
    }
  });
  gameContext.playerMenu.on('selectClub', club => {
    console.log('select club', club);
    // handle club change
    if (gameContext.game) {
      gameContext.game.selectClub(club);
      gameContext.playerMenu?.update(gameContext.game.activePlayer);
      app.sendPlayerUpdate(gameContext.game.activePlayer, gameContext.startPoint.toArray());
    }
  });

  setupFlyover();
  if (gameContext.renderer && gameContext.scene) {
    gameContext.flightView = new FlightView(document.body, gameContext.renderer, gameContext.scene);
    gameContext.flightView.onToggleOcclusion = (isOn) => {
      // Fading needs the trees in the window
      if (isOn) gameContext.gameSettings?.set('isFlightViewTrees', true);
      gameContext.gameSettings?.set('isFlightViewOcclusion', isOn);
    };
    gameContext.flightView.onToggleTrees = (isOn) => {
      gameContext.gameSettings?.set('isFlightViewTrees', isOn);
    };
  }
  setupSettings();
  setupFlyoverPanel();

  console.log('Setting up first shot...');

  setupNextShot();

  gameContext.courseMap?.on('updateAim', adjustAimPoint);
  gameContext.courseMap?.on('updateStart', adjustStartPoint);

  if (gameContext.camera) {
    console.log('Precompiling shaders...');
    await gameContext.renderer.compile(gameContext.scene, gameContext.camera);  
    console.log('Done compiling shaders!');
  }

}

/**
 * Sets up loading screen and kicks off loading of the course and building the scene
 */
function preLoad() {
  // allow override with query param
  const params = new URLSearchParams(window.location.search);
  const qualityParam = params.get('quality');
  if (qualityParam) {
    gameContext.qualityLevel = parseInt(qualityParam, 10);
    if (gameContext.setupData) gameContext.setupData.qualityLevel = gameContext.qualityLevel;
  }
  const practiceParam = params.get('practice');
  if (practiceParam) {
    const practiceMode = practiceParam === '1' || practiceParam === 'true';
    if (gameContext.setupData) gameContext.setupData.practiceMode = practiceMode;
  }
  const stimpParam = params.get('stimp');
  if (stimpParam) {
    const stimpValue = Math.max(Math.min(parseInt(stimpParam, 10), 14), 6);
    console.log(`setting stimp: ${stimpValue}`);
    if (gameContext.setupData && stimpValue) gameContext.setupData.stimpLevel = stimpValue;
  }
  const puttingParam = params.get('putting');
  if (puttingParam) {
    const puttingEnabled = puttingParam === '1' || puttingParam === 'true';
    if (puttingEnabled && gameContext.setupData) gameContext.setupData.puttingEnabled = puttingEnabled;
  }

  const backendParam = params.get('backend');
  if (backendParam === 'webgl') {
    if (gameContext.setupData) gameContext.setupData.backend = 'webgl';
  } else if (backendParam === 'webgpu') {
    if (gameContext.setupData) gameContext.setupData.backend = 'webgpu';
  }

  console.log('[debug] Setup Data', gameContext.setupData);
  gameContext.loadingScreen = new UILoadingScreen(document.body, { loadingPrefix: 'Loading Course' });
  gameContext.loadingScreen.on('load', (error) => {
    gameContext.stats = new UIStats('#render-stats', { hidden: true, renderer: gameContext.renderer?.renderer }); // start hidden (press S to toggle)
    if (!error) {
      requestAnimationFrame(animate);
      gameContext.isReady = true;
      gameContext.renderer?.startAdaptiveResolution();
      app.setLoaded();
    }
  });
  gameContext.loadingScreen.load(setupCourse);
  document.body.style.opacity = '1';
  gameContext.timer.connect(document);  
}


function animate(animDelta: number) {
  requestAnimationFrame(animate);

  gameContext.stats?.begin();
  const delta = gameContext.timer.getDelta();
  
  if (gameContext.golfBall) {
    gameContext.golfBall.update(delta);
  }

  gameContext.renderer?.clear();

  gameContext.controls?.update(delta);
  // gameContext.clouds?.update(delta);

  if (gameContext.camera && gameContext.golfBall && gameContext.isReady) {
    gameContext.course?.update(delta, gameContext.camera, gameContext.golfBall, gameContext.game?.getActiveHoleNumber());
  }

  // gameContext.game?.update(delta);

  if (gameContext.scene && gameContext.game) {
    gameContext.courseMap?.render(
      gameContext.scene,
      gameContext.game.activeHole,
      {
        ball: gameContext.startPoint,
        aim: gameContext.aimPoint,
      }
    );
  }

  if (gameContext.golfBall) {
    
    gameContext.shotData?.updateShotResult(gameContext.golfBall.stats);
    
    if (gameContext.scene) {
      if (gameContext.flyover?.isActive) {
        gameContext.flyover.update(delta);
        gameContext.holeIntro?.setFade(gameContext.flyover.fadeLevel);
      } else if (gameContext.golfBall.isShotActive && gameContext.golfBall.object) {
        gameContext.camera?.track(delta, gameContext.startPoint, gameContext.golfBall.object.position);
      } else {
        const aimChanged = gameContext.camera?.update(delta, gameContext.startPoint, gameContext.aimPoint);
        if (aimChanged) {
          aimPointUpdated();
        }
      }

      if (gameContext.camera) {
        if (gameContext.renderer) {
          // Hold resolution steady while the camera moves, shots and flyover alike
          gameContext.renderer.adaptiveHold = !!gameContext.golfBall?.isShotActive || !!gameContext.flyover?.isActive;
        }
        // The flyover and its setup show the hole as built
        const isTouring = !!gameContext.flyover?.isActive || gameContext.isConfiguringFlyover;
        gameContext.course?.planter?.updateFade(
          gameContext.camera,
          isTouring ? undefined : gameContext.golfBall.object?.position,
          delta,
        );
        gameContext.renderer?.render(gameContext.scene, gameContext.camera, gameContext.fog);
        gameContext.flightView?.update({
          golfBall: gameContext.golfBall,
          aimPoint: gameContext.aimPoint,
          camera: gameContext.camera,
          planter: gameContext.course?.planter,
          isHidden: isTouring,
        });
      }
    }
  }

  gameContext.visualAimPoint?.update(
    gameContext.aimPoint,
    gameContext.distanceToAim,
    gameContext.heightToAim,
    // The aim marker hides during a shot; the flyover and its calibration want it hidden too
    !!gameContext.golfBall?.isShotActive || !!gameContext.flyover?.isActive || gameContext.isConfiguringFlyover,
    !!gameContext.golfBall?.isOnGreen(true),
  );

  gameContext.flyoverPanel?.update();

  gameContext.stats?.end();
  gameContext.timer.update(animDelta);
}

async function initializeDebug() {
  // used for testing an example course in the browser
  // pass a courseUrl as a query param to load a course
  const params = new URLSearchParams(window.location.search);
  const courseUrl = params.get('courseUrl');
  if (!courseUrl) {
    throw new Error('No courseUrl provided');
  }
  gameContext.setupData = generateSetupData(1);
  gameContext.gameData = { id: 'web', courseUrl, gameMode: 2 };
  if (courseUrl) {
    preLoad();
  }
}

// listen for setup event from OpenGolfSim app
app.on('setup', handleSetup);
// listen for shot event from OpenGolfSim app
app.on('shot', launchShot);

// initialize must be called before engaging physics/world
app.initialize(() => {
  // if we passed a test course URL as a query param, we start in debug mode
  if (app.appType === 'web') {
    initializeDebug();
  }
});