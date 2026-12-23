declare global {

  interface Window {
    ReactNativeWebView?: {
      postMessage: (payload: string) => {}
    }
    ogsElectron?: {
      onMessage: (callback: (data: any) => void) => {},
      postMessage: (payload: any) => {}
    }
  }

  interface WindowEventMap {
    "reactNativeMessage": CustomEvent<string>;
  }

  namespace OpenGolfSim {

    type MeasurementUnits = 'imperial' | 'metric';

    interface Club {
      name: string;
      id: string;
      distance: number;
      loft?: number;
    }

    interface Player {
      name: string;
      id: string;
      clubs: Club[];
      boost?: number;
      handedness?: 'left' | 'right';
    }
    
    /** The data used to simulate a golf shot */
    type Shot = {
      /** Ball speed in MPH */
      ballSpeed: number;
      /** Vertical launch angle of shot (degrees) */
      verticalLaunchAngle: number;
      /** Horizontal launch angle of shot (degrees) */
      horizontalLaunchAngle: number;
      /** Spin speed in RPM */
      spinSpeed: number;
      /** Spin axis in degrees */
      spinAxis: number;
    }
    
    /** The result of the simulated golf shot */
    type ShotResult = {
      apex: number;
      carry: number;
      total: number;
      roll: number;
      lateral: number;
    }
    

    type SetupData = {
      players: OpenGolfSim.Player[],
      gameMode: 'course' | 'minigolf' | 'range';
      practiceMode: boolean;
      puttingEnabled?: boolean;
      elevation?: number;
      units?: MeasurementUnits;
      cameraOffset?: number;
      qualityLevel?: number;
      stimpLevel?: number;
      gimmeDistances?: number[];
      backend: 'webgl' | 'webgpu';
      showLaunchStatus?: boolean;

      /** Master sound volume in percent (0-100) */
      volume?: number;
      /** Play the hole flyover automatically when a hole starts */
      isFlyoverEnabled?: boolean;
      /** Camera while aiming */
      aimCamera?: {
        /** Height above the ball in meters */
        height?: number;
        /** Closest the camera may sit behind the ball in meters */
        distance?: number;
        /** Vertical field of view in degrees */
        fov?: number;
        /** Aim adjustment speed in degrees per second */
        aimSpeed?: number;
      };
      /** Camera while following a shot */
      followCamera?: {
        /** Height above the ball in meters */
        height?: number;
        /** Distance behind the ball in meters */
        distance?: number;
        /** Vertical field of view in degrees */
        fov?: number;
        /** Seconds after launch before the camera follows the ball */
        delay?: number;
        /** How tightly the camera chases the ball; lower is floatier */
        smoothing?: number;
      };
      /** Hole flyover playback */
      flyover?: {
        /** Route id (e.g. 'classic'), or 'random' */
        route?: string;
        /** Multiplier on the route's own speed */
        speed?: number;
        /** How the camera returns to the tee */
        returnMode?: 'blend' | 'fade';
        /** Which way the camera travels; 'route' keeps the route's own direction */
        direction?: 'route' | 'forward' | 'reverse' | 'roundTrip';
        /** Which holes auto-play: every hole, first visit only, or par 4s and 5s */
        frequency?: 'every' | 'first' | 'long';
      };
      /** How the ball reacts to trees; percentages are 0-100 and angles are in degrees */
      treeCollision?: {
        isEnabled?: boolean;
        /** Percent of the speed into the trunk that bounces back */
        trunkBounce?: number;
        /** Percent of the speed along the trunk that is kept */
        trunkSpeedKept?: number;
        /** Chance of touching each leaf cluster the ball passes through */
        leafHitChance?: number;
        /** Percent of speed lost per leaf */
        leafSpeedLoss?: number;
        /** Largest change of direction from one leaf */
        leafScatter?: number;
        /** Percent of spin lost per leaf */
        leafSpinLoss?: number;
        /** Largest random spin added by one leaf in RPM */
        leafSpinScatter?: number;
        /** Chance that a leaf hit clips a hidden branch */
        leafKickChance?: number;
        /** Largest change of direction from a hidden branch */
        leafKickAngle?: number;
      };

    }

    type GameData = {
      id: string;
      gameMode: number;
      courseUrl?: string;
    }

    
    interface ShotResultEvent {
      type: 'result';
      data?: Partial<ShotResult>;
      shot?: Shot;
      club?: Club;
      surface?: string;
      player?: Player;
      startPosition?: [number, number, number];
      landPosition?: [number, number, number];
      endPosition?: [number, number, number];
      ballTrail?: [number, number, number][];
      heightSamples?: number[];
      distanceSamples?: number[];
      lateralSamples?: number[];
    }
    
    interface PlayerUpdateEvent {
      type: 'player';
      player: OpenGolfSim.Player;
      currentPosition: [number, number, number];
      club: Club;
    }

  }


  interface GLTFImage {
    bufferView: number;
    name?: string,
    mimeType?: string,
    extras?: Record<string, any>
  }

  interface FlowMapImage extends GLTFImage {
    extras?: {
      type?: 'flow_map',
      id?: string,
      riverId?: string,
    }
  }

  interface BlendMapImage extends GLTFImage {
    extras?: {
      type: 'blend_map',
      id?: string,
      width?: number,
      height?: number,
      bounds?: { w: number, h: number, x: number, y: number},
    }
  }

  type BlendMapData = {
    data: ImageDataArray,
    width: number,
    height: number,
    bounds: { w: number, h: number, x: number, y: number },
  };

  interface TreeImage extends GLTFImage {
    extras?: {
      type?: 'tree_mask' | 'tree_billboard',
      id?: string,
      treeLayerId?: string,
      configId?: string,
      size?: {
        depth?: number,
        height?: number,
        maxDim?: number,
        width?: number
      }
    }
  }
}

/** Marker export so consumers' TS always loads this module's global augmentations. */
export type OGSGlobals = true;