import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import EventEmitter from 'eventemitter3';
import { acceleratedRaycast, computeBoundsTree, disposeBoundsTree } from 'three-mesh-bvh';

import { getTextureImageData } from '@/utils/image';
import { TreeGroup, TreePlanter } from '@/trees';
import { FlagStick } from '@/objects/flagStick';
import { type ShotPerspectiveCamera } from '@/camera';
import { CourseSurfaceProperties, CourseSurfaces, CourseSurfaceType, isCourseSurfaceType } from '@/courses/surfaces';
import perlinNoise from '@/images/perlinnoise.webp?url';
import grainNoise from '@/images/grainnoise.png?url';
import { isMeshObject } from '@/utils/mesh';
import grassBladesModel from '@/models/grassBlades.glb?url';
import golfCupModel from '@/models/golfCup.glb?url';
import { QualityMode } from '@/utils/quality';
import { DefaultGimmeDistances } from '@/utils/data';
import { Hole } from './types';
import { LakeSurface, RiverSurface, VolumetricClouds, BlendMaterial, TargetShaderMaterial } from '@/shaders';
import { LightmapMaterial, applyLightmapShadow, configureLightmapTexture, setBallShadowSun } from '@/shaders/lightmap';
import { GrassBlades, GrassAssets } from '@/shaders/grassBlades';
import { GrassSurface, GrassSurfaceOptions } from '@/shaders/grassSurface';
import { FuseRenderer } from '@/renderer';
import { type GolfBall } from '@/objects/golfBall';
import { PuttingGridMaterial } from '@/shaders/putting';
import { SkyBox } from '@/sky';
import { CourseLight } from '@/lights';
import { OceanSurface } from '@/shaders/water/ocean';

THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
THREE.BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree;
THREE.Mesh.prototype.raycast = acceleratedRaycast;

const defaultSkyColor = 'rgb(177, 205, 236)';
const defaultFogColor = 'rgb(255, 247, 224)';
const defaultCloudColor = 'rgb(255, 255, 255)';

export type CourseMapSource = {
  blob: Blob;          // original compressed JPEG (~1MB) — kept for region decodes
  fullW: number;       // native dimensions (4096)
  fullH: number;
  overview: ImageBitmap; // small whole-course bitmap for zoomed-out view
};

export interface SceneSettings {
  sky?: {
    type?: 'clouds' | 'hdri';
    clouds?: {
      skyColor?: string;
      fogColor?: string;
      cloudColor?: string;
      density?: number;
      opacity?: number;
      scale?: number;
      position?: number[];
    };
    hdri?: {
      rotation?: number,
      environmentIntensity?: number
      backgroundIntensity?: number
    };
  },
  sun?: {
    elevation?: number,
    azimuth?: number,
    color?: number,
    ambient?: number,
    directional?: number,
  },
  outer: {
    type: 'ocean' | 'terrain',
    yOffset: number,
    color: string,
    satellite?: string
  },
  ocean?: {
    enabled?: boolean;
    yOffset?: number;
  }
}

interface CourseLoaderProgressEvent {
  percent: number,
  itemsLoaded: number,
  itemsTotal: number
}

interface CourseLoaderEvents {
  progress: (progress: CourseLoaderProgressEvent) => void
}

type MeshLoaderOptions = {
  ktx2Path?: string;
}
export class MeshLoader extends EventEmitter<CourseLoaderEvents> {
  gltfLoader: GLTFLoader;
  ktx2Loader: KTX2Loader;

  constructor(renderer: FuseRenderer, manager?: THREE.LoadingManager, options: MeshLoaderOptions = {}) {
    super();
    const ktx2Path = options.ktx2Path ?? '/ktx2/';
    this.ktx2Loader = new KTX2Loader().setTranscoderPath(ktx2Path).detectSupport(renderer.renderer);
    this.gltfLoader = new GLTFLoader(manager);
    this.gltfLoader.setKTX2Loader(this.ktx2Loader);
  }
  
  async load(meshUri: string, firstMeshOnly?: false): Promise<THREE.Group>;
  async load(meshUri: string, firstMeshOnly: true): Promise<THREE.Mesh | undefined>;
  async load(meshUri: string, firstMeshOnly = false): Promise<THREE.Mesh | THREE.Group | undefined> {
    const model = await this.gltfLoader.loadAsync(meshUri);
    if (!firstMeshOnly) {
      return model.scene;
    }
    let mesh: THREE.Mesh | undefined;
    model.scene.traverse((child) => {
      if (isMeshObject(child) && !mesh) mesh = child;
    });
    if (!mesh) {
      return;
    }
    return mesh;
  }
  async fetchWithResume(
    url: string,
    chunkSize = 8 * 1024 * 1024,
    maxRetries = 5
  ): Promise<ArrayBuffer> {
    // const head = await fetch(url, { method: 'HEAD' });
    // const total = parseInt(head.headers.get('content-length') ?? '0', 10);
    // if (!total) throw new Error(`No content-length for ${url}`);
    let total = 0;
    let supportsRanges = false;

    try {
      const head = await fetch(url, { method: 'HEAD' });
      total = parseInt(head.headers.get('content-length') ?? '0', 10);
      supportsRanges = head.headers.get('accept-ranges') === 'bytes';
    } catch {
      // HEAD unsupported (e.g. electron custom protocol) — use plain fetch
    }

    // Fallback: single plain request (local files, no range support)
    if (!total || !supportsRanges) {
      const res = await fetch(url);
      // status 0 = file:// / custom scheme
      if (!res.ok && res.status !== 0) throw new Error(`HTTP ${res.status}`);
      return res.arrayBuffer();
    }

    const buffer = new Uint8Array(total);
    let offset = 0;

    while (offset < total) {
      const end = Math.min(offset + chunkSize, total) - 1;
      let attempt = 0;
      for (;;) {
        try {
          const res = await fetch(url, { headers: { Range: `bytes=${offset}-${end}` } });
          // server ignored Range, or non-HTTP scheme
          if (res.status === 200 || res.status === 0) return res.arrayBuffer();
          if (res.status !== 206 && !res.ok) throw new Error(`HTTP ${res.status}`);
          buffer.set(new Uint8Array(await res.arrayBuffer()), offset);
          break;
        } catch (e) {
          if (++attempt > maxRetries) throw e;
          await new Promise(r => setTimeout(r, 500 * 2 ** attempt));
        }
      }
      offset = end + 1;
      this.emit('progress', {
        percent: offset / total,
        itemsLoaded: offset,
        itemsTotal: total,
      });
    }
    return buffer.buffer;
  }

  async loadChunked(meshUri: string): Promise<GLTF> {
    const buffer = await this.fetchWithResume(meshUri);
    const resourcePath = THREE.LoaderUtils.extractUrlBase(meshUri);
    return this.gltfLoader.parseAsync(buffer, resourcePath);
  }

}

interface LoadedCourseSurface extends CourseSurfaceProperties {
  mesh: THREE.Mesh,
  // ground: GroundPhysics,
}

type CourseLoaderOptions = {
  manager?: THREE.LoadingManager,
  setupData: Partial<OpenGolfSim.SetupData>,
  qualityLevel: QualityMode,
  meshLoaderOptions?: MeshLoaderOptions
}


type CourseGreen = {
  flag: FlagStick;
  target?: TargetShaderMaterial;
  grid?: PuttingGridMaterial;
  object: THREE.Object3D;
}

export type CourseHole = {
  green?: CourseGreen;
} & Hole;

export type CourseHoleMap = Map<number, CourseHole>;

// Hazards for the flyover tour are looked for between these shares of the tee-to-pin line
const HAZARD_SPAN_START = 0.1;
const HAZARD_SPAN_END = 0.95;
// A patch with fewer vertices than this in a grid cell is a stray edge, not a hazard
const MIN_HAZARD_VERTICES = 3;
const HAZARD_SURFACES: readonly unknown[] = [
  CourseSurfaceType.Sand, CourseSurfaceType.Water, CourseSurfaceType.PlaneLake, CourseSurfaceType.PlaneRiver,
];

export class CourseLoader extends EventEmitter<CourseLoaderEvents> {
  meshLoader: MeshLoader;
  holes: CourseHoleMap;
  waterSurfaces: Map<string, any>;
  ocean?: OceanSurface;
  surfaces: Map<string, LoadedCourseSurface>;
  grasses: Map<string, any>;
  greenGrids: Map<string, any>;
  courseMap?: CourseMapSource;
  courseSize: number;
  qualityLevel: QualityMode;
  
  gltf?: GLTF;
  scene?: THREE.Group;
  setupData?: Partial<OpenGolfSim.SetupData>;
  golfCup?: THREE.Mesh;
  sceneSettings?: SceneSettings;
  grassAssets?: GrassAssets;
  planter?: TreePlanter;
  clouds?: VolumetricClouds;
  light?: CourseLight;
  lightmaps: Map<string, LightmapMaterial | THREE.Material>;
  #lightmapTexture?: THREE.Texture;
  #renderer: FuseRenderer;
  #camera: ShotPerspectiveCamera;
  #raycaster: THREE.Raycaster;
  #origin: THREE.Vector3;
  #direction: THREE.Vector3;
  #accumulator = 10;
  #lastActiveHole = -1;
  #blendMaps: Map<string, BlendMapData>;
  gameMode?: OpenGolfSim.SetupData['gameMode'];

  constructor(
    renderer: FuseRenderer,
    camera: ShotPerspectiveCamera,
    options: CourseLoaderOptions
  ) {
    super();
    this.#renderer = renderer;
    this.#camera = camera;
    this.qualityLevel = options.qualityLevel;
    this.meshLoader = new MeshLoader(renderer, options.manager, options.meshLoaderOptions);
    this.setupData = options.setupData || {};
    this.courseSize = 1000;

    this.holes = new Map();
    this.waterSurfaces = new Map();
    // this.surfaceByCollider = new Map();
    this.surfaces = new Map();
    this.grasses = new Map();
    this.greenGrids = new Map();
    this.#blendMaps = new Map();
    this.lightmaps = new Map();
    this.#raycaster = new THREE.Raycaster();
    this.#origin = new THREE.Vector3();
    this.#direction = new THREE.Vector3(0, -1, 0);

  }

  async load(coursePath: string, scene: THREE.Scene) {
    this.gltf = await this.meshLoader.loadChunked(coursePath);
    this.scene = this.gltf.scene;

    // GPU keeps the only copy of compressed texture data; drop the CPU-side
    // duplicate after each texture's first upload (~1MB+ per KTX2 texture)
    this.scene.traverse((o: any) => {
      if (!o.isMesh) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        for (const key of Object.keys(m ?? {})) {
          const t = (m as any)[key];
          if (t?.isCompressedTexture) {
            t.onUpdate = function () { this.mipmaps = []; this.onUpdate = null; };
          }
        }
      }
    });

    if (this.gltf.userData?.gameMode) {
      this.gameMode = this.gltf.userData?.gameMode;
    }
    if (this.gltf.userData?.courseSize) {
      this.courseSize = this.gltf.userData.courseSize;
    } else {
      console.warn('Course missing world size! Defaulting to 1000');
    }

    this.sceneSettings = this.gltf.userData?.sceneSettings ?? {};

    console.log(' ---- Loaded FUSE course ---- ');
    console.log(JSON.stringify(this.gltf.userData, null, 1));
    console.log(' ---------------------------- ');
    
    this.golfCup = await this.meshLoader.load(golfCupModel, true);

    // load the model + textures once during init
    this.grassAssets = await GrassBlades.loadAssets({
      modelPath: grassBladesModel,
      grainPath: grainNoise,
      noisePath: perlinNoise
    });
    if (!this.grassAssets) {
      throw new Error('Unable to load grass assets');
    }

    if (this.grassAssets?.grainTexture) {
      this.grassAssets.grainTexture.anisotropy = this.#renderer.getMaxAnisotropy() || 1;
    }

    await this._parseTextures();

    this._setupCourseSurfaces();
    this._parseCourseHoles();
    this._addWater();
    await this._applyLightmap();
    await this._addSkyAndEnvironment(scene);
    await this._addTrees();
    await this._parseMap();

    // Everything is built — release the parser and its retained GLB buffers.
    // (this.scene and userData were extracted above; live textures/geometry
    // are referenced by the scene, not the parser.)
    this.gltf = undefined;

    scene.add(this.scene);

    return this.scene;
  }

  update(dt: number, camera: ShotPerspectiveCamera, golfBall: GolfBall, activeHole = 1) {
    
    // update water and other animations that happen each frame
    this.waterSurfaces.forEach(water => water.update(dt));
    this.ocean?.update();
    
    const hole = this.holes.get(activeHole);

    if (activeHole !== this.#lastActiveHole) {
      this.holes.forEach((h, num) => h.green?.target?.setVisible(num === activeHole));
      this.#lastActiveHole = activeHole;
    }

    // planting / LOD logic only needs to happen every few frames
    if (this.#accumulator >= 4) {
      // this.greenGrids.forEach(grid => grid.update(camera));
      this.grasses.forEach(grass => grass.update(dt, camera));
      this.planter?.update(camera, golfBall.isShotActive);
      this.#accumulator = 0;
    }
    this.#accumulator++;

    if (hole?.green?.target) {
      hole.green.target.update(golfBall, dt);
    }
    if (hole?.green?.grid) {
      hole.green.grid.update(dt, camera, golfBall);
    }
    if (hole?.green?.flag) {
      hole.green.flag.update(dt);
    }
    if (this.clouds) {
      this.clouds.update(dt);
    }
  }

  async _parseTextures() {
    if (!this.scene) throw new Error('No scene defined!');
    if (!this.gltf) throw new Error('Course file not loaded');
    const parser = this.gltf.parser;

    // parse blend maps
    const blendMapRecords = (parser.json?.images || []).filter(
      (img: any) => img.extras?.type === 'blend_map'
    ) as BlendMapImage[];

    for (const blendMapRecord of blendMapRecords) {
      // const blendMapRecord = blendMapRecords.find(image => image.extras?.id === child.userData.id);
      if (blendMapRecord?.extras?.id) {
        const buffer = await parser.getDependency('bufferView', blendMapRecord.bufferView);
        const blendMapImageData = await getTextureImageData(buffer);
        const blendMap = {
          data: blendMapImageData.data,
          width: blendMapImageData.width,
          height: blendMapImageData.height,
          bounds: blendMapRecord.extras.bounds ?? { w: 0, h: 0, x: 0, y: 0 },
        };
        this.#blendMaps.set(blendMapRecord.extras.id, blendMap);
      }
    }

    // Baked lightmap — loaded here so grass (built in _setupCourseSurfaces)
    // can sample it; surfaces consume it later in _applyLightmap.
    const lmImages = parser.json?.images || [];
    const lmIndex = lmImages.findIndex((img: any) => img.extras?.type === 'light_map');
    if (lmIndex !== -1) {
      const lmDef = lmImages[lmIndex] as any;
      const lmBuffer = await parser.getDependency('bufferView', lmDef.bufferView);
      let tex: THREE.Texture;
      if (lmDef.mimeType === 'image/ktx2') {
        // KTX2-compressed lightmap: decode via the shared KTX2Loader
        const blobUrl = URL.createObjectURL(new Blob([lmBuffer]));
        try {
          tex = await this.meshLoader.ktx2Loader.loadAsync(blobUrl);
        } finally {
          URL.revokeObjectURL(blobUrl);
        }
      } else {
        // PNG path — courses exported before KTX2 lightmaps
        const lmBitmap = await createImageBitmap(new Blob([lmBuffer]), { premultiplyAlpha: 'none' });
        tex = new THREE.Texture(lmBitmap);
      }
      this.#lightmapTexture = configureLightmapTexture(tex);

    }



  }

  async _applyLightmap() {
    if (!this.scene) return;
    const tex = this.#lightmapTexture;
    if (!tex) {
      console.warn('No shadow map found!');
      return; // course exported before baking existed — no-op
    }
    setBallShadowSun(this.sceneSettings?.sun?.elevation, this.sceneSettings?.sun?.azimuth);

    for (const { mesh } of this.surfaces.values()) {
      const applied = applyLightmapShadow(mesh, tex, { worldSize: this.courseSize });
      if (applied) this.lightmaps.set(mesh.uuid, applied);
    }
  }

  _setupCourseSurfaces() {
    if (!this.scene) throw new Error('No scene defined!');
    if (!this.gltf) throw new Error('Course file not loaded');
    const parser = this.gltf.parser;

    this.scene.updateMatrixWorld(true); // critical — bakes the position.set applied when loaded
    this.surfaces.clear();
    this.grasses.clear();
    this.greenGrids.clear();
        
    // Pre-pass: collect all surface meshes for neighbor lookup
    const allSurfaceMeshes: THREE.Mesh[] = [];
    this.scene.traverse((child) => {
      if (!(child instanceof THREE.Mesh) || !child.isMesh) return;
      if (this._detectSurface(child)) {
        child.geometry.computeBoundsTree();
        allSurfaceMeshes.push(child);
      }
    });

    this.scene.traverse((child) => {
      if (!this.scene) { return; }
      if (!(child instanceof THREE.Mesh)) { return; }
      if (!child.isMesh || !child.geometry?.attributes.position) return;
      child.receiveShadow = true;
      child.castShadow = false;

      // Disable vertex color rendering on all meshes —
      // we only use them as data, not visual color
      if (child.material instanceof THREE.MeshStandardMaterial) {
        // child.material
        // grassTexture.anisotropy = this.#renderer.getMaxAnisotropy() || 1;
        if (this.qualityLevel > QualityMode.Medium) {
          if (child.material.map) child.material.map.anisotropy = this.#renderer.getMaxAnisotropy() || 1;
        }
        child.material.vertexColors = false;
        child.material.needsUpdate = true;
      }

      const detected = this._detectSurface(child);
      if (detected?.surfaceType && detected?.surfaceSettings) {
        const { surfaceType, surfaceSettings } = detected;
        const surfaceOptions = { type: surfaceType, ...surfaceSettings };
        
        // Apply grass surface settings
        if (child.userData?.grassSettings && this.grassAssets!.grainTexture) {
          const { enabled, ...settings } = child.userData.grassSettings;
          child.material = new GrassSurface(
            child.material as THREE.MeshStandardMaterial,
            {
              ...settings,
              shading: settings.shading && {
                ...settings.shading,
                elevation: this.sceneSettings!.sun!.elevation,
                azimuth: this.sceneSettings!.sun!.azimuth,
              },
              distantDetail: settings.distantDetail ? {
                ...settings.distantDetail,
                noiseTexture: this.grassAssets!.grainTexture
              } : undefined
            }
          );
        }
        // Apply blending
        const blendMap = this.#blendMaps.get(child.userData.id);
        if (blendMap) {
          // Neighbor surface is decided at export time (extras.neighbor -> userData);
          // raycast detection remains as a fallback for older course files.
          const neighborName = child.userData.neighbor;
          const neighborMesh =
            (neighborName &&
              allSurfaceMeshes.find(m => m !== child && m.userData.surface === neighborName)) ||
            this.findNeighborMesh(child, allSurfaceMeshes);
          const neighborMat =
            neighborMesh?.material instanceof THREE.MeshStandardMaterial ||
            neighborMesh?.material instanceof GrassSurface
              ? neighborMesh.material as THREE.MeshStandardMaterial
              : null;

          if (neighborMat?.map && this.grassAssets?.noiseTexture) {
            new BlendMaterial(
              child,
              this.grassAssets.noiseTexture,
              blendMap,
              {
                texture: neighborMat.map,
                tint: neighborMat.color,
                tileSize: neighborMesh!.userData.tileSize,
              },
              child.userData.blendSettings || {},
            );
          } else {
            console.warn(`Unable to find usable neighbor material for ${child.name}`);
          }

        } else if (surfaceType === 'rough') {

          let renderDistance = this.qualityLevel === QualityMode.VeryHigh ? 100 : 60;
          
          if (this.qualityLevel > QualityMode.Medium) {

            const grass = new GrassBlades(child, this.grassAssets!, {
              density: 15,
              clumpSpread: 0.4,
              lightmap: this.#lightmapTexture,
              lightmapWorldSize: this.courseSize,
              renderDistance,
              layer: 2,
              lean: 0.01,
              heightVariation: 0.5,
              scaleXZ: 0.6,
              scaleY: 0.5,
              rootDarken: 0.4,
            });
            this.scene.add(grass.mesh);
            this.grasses.set(child.uuid, grass);
          }
        } else if (['deep_rough', 'base'].includes(surfaceType)) {
          
          let renderDistance = this.qualityLevel === QualityMode.VeryHigh ? 100 : 60;

          if (this.qualityLevel > QualityMode.Medium) {

            const grass = new GrassBlades(child, this.grassAssets!, {
              density: 2,
              lightmap: this.#lightmapTexture,
              lightmapWorldSize: this.courseSize,
              renderDistance,
              // cellSize: 10,
              layer: 2,
              lean: 0.03,
              heightVariation: 0.8,
              // maxNewCellsPerFrame: 10,
              scaleXZ: 0.9,
              scaleY: 0.7,
            });
            this.scene.add(grass.mesh);
            this.grasses.set(child.uuid, grass);
          }
        }

        this.surfaces.set(child.uuid, { ...surfaceOptions, mesh: child });
      }
    });
    // this.world.step();
    for (const surface of this.surfaces.values()) {
      surface.mesh.geometry.computeBoundsTree();
    }

  }
  
  findNeighborMesh(sandMesh: THREE.Mesh, allSurfaceMeshes: THREE.Mesh[]) {
    // Get the bounding box center, offset slightly outward
    const bbox = new THREE.Box3().setFromObject(sandMesh);
    const center = bbox.getCenter(new THREE.Vector3());
    const size = bbox.getSize(new THREE.Vector3());
    
    // Test point just outside the bounding box edge
    const testPoint = new THREE.Vector3(
      center.x + size.x * 0.25 + 0.25,
      center.y + 50,
      center.z
    );

    const raycaster = new THREE.Raycaster(testPoint, new THREE.Vector3(0, -1, 0));
    const hits = raycaster.intersectObjects(allSurfaceMeshes, false);
    
    // First hit that isn't the sand mesh itself
    for (const hit of hits) {
      if (hit.object !== sandMesh && hit.object instanceof THREE.Mesh) {
        return hit.object;
      }
    }
    return null;
  }
  getGroundY(x: number, z: number, startY = 1000, maxDistance = 2000) {
    this.#origin.set(x, startY, z);
    this.#raycaster.set(this.#origin, this.#direction);
    this.#raycaster.far = maxDistance;

    const meshes = this.getGroundMeshes();
    const hits = this.#raycaster.intersectObjects(meshes, false);
    if (hits.length > 0) {
      const hit = hits[0];
      return { y: hit.point.y, object: hit.object };
    }
    return null;
  }

  getGroundMeshes() {
    return [...this.surfaces.values()].map(surface => surface.mesh).filter(Boolean);
  }

  /**
   * Centres of the sand and water patches beside a hole, nearest the tee first.
   * Vertices within `corridor` metres of the tee-to-pin line are grouped on a
   * `cell`-metre grid, so a large merged mesh still yields separate patches.
   */
  getHazardPoints(tee: THREE.Vector3, pin: THREE.Vector3, corridor = 45, cell = 30) {
    const span = new THREE.Vector3().subVectors(pin, tee).setY(0);
    const length = span.length();
    if (length < 1) return [];
    const direction = span.clone().divideScalar(length);
    const clusters = new Map<string, { sum: THREE.Vector3, count: number }>();
    const vertex = new THREE.Vector3();

    for (const surface of this.surfaces.values()) {
      const position = surface.mesh?.geometry?.getAttribute('position');
      if (!position || !HAZARD_SURFACES.includes(surface.type)) continue;
      surface.mesh.updateWorldMatrix(true, false);
      for (let i = 0; i < position.count; i++) {
        vertex.fromBufferAttribute(position, i).applyMatrix4(surface.mesh.matrixWorld);
        const dx = vertex.x - tee.x;
        const dz = vertex.z - tee.z;
        const along = dx * direction.x + dz * direction.z;
        if (along < length * HAZARD_SPAN_START || along > length * HAZARD_SPAN_END) continue;
        if (Math.abs(dx * direction.z - dz * direction.x) > corridor) continue;
        const key = `${Math.floor(vertex.x / cell)}:${Math.floor(vertex.z / cell)}`;
        const cluster = clusters.get(key) ?? { sum: new THREE.Vector3(), count: 0 };
        cluster.sum.add(vertex);
        cluster.count++;
        clusters.set(key, cluster);
      }
    }

    return [...clusters.values()]
      .filter(cluster => cluster.count >= MIN_HAZARD_VERTICES)
      .map(cluster => cluster.sum.divideScalar(cluster.count))
      .sort((a, b) => a.distanceTo(tee) - b.distanceTo(tee));
  }

  async _parseMap() {
    if (!this.gltf) {
      throw new Error('Course file not loaded');
    }
    const parser = this.gltf.parser;
    const courseMap = (parser.json?.images || []).find(
      (img: any) => img.extras?.type === 'course_map'
    );
    const buffer = await parser.getDependency('bufferView', courseMap.bufferView);
    const blob = new Blob([buffer], { type: 'image/jpeg' });
    // Probe native dimensions, then release the full-res decode immediately
    const probe = await window.createImageBitmap(blob, { premultiplyAlpha: 'none' });
    const fullW = probe.width;
    const fullH = probe.height;
    probe.close(); // frees the ~64MB decode

    const overview = await window.createImageBitmap(blob, {
      premultiplyAlpha: 'none',
      resizeWidth: 512,
      resizeHeight: 512,
      resizeQuality: 'high',
    });
    this.courseMap = { blob, fullW, fullH, overview };    
  }

  async _addTrees() {
    if (!this.scene) {
      throw new Error('Course scene not loaded');
    }
    if (!this.gltf) {
      throw new Error('Course file not loaded');
    }
    

    const parser = this.gltf.parser;
    const treeMasks = (parser.json?.images || []).filter(
      (img: any) => img.extras?.type === 'tree_mask'
    ) as TreeImage[];

    console.log(`[plant] Planting trees... (qual:${this.qualityLevel})`);
    this.planter = new TreePlanter({
      scene: this.scene,
      worldSize: this.courseSize,
      qualityLevel: this.qualityLevel,
      groundMeshes: this.getGroundMeshes()
    });

    const treeConfigs: Record<string, TreeGroup[]> = {};
    this.scene.traverse((child) => {
      if (child.userData?.type === 'tree_template') {
        const layerId = child.userData?.treeLayerId;

        const group = TreePlanter.loadTree(child);

        let lodDistances = [0, 40];
        let maxDistance = 500;
        if (this.qualityLevel === QualityMode.Medium) {
          lodDistances = [120, 200];
          maxDistance = 800;
        } else if (this.qualityLevel === QualityMode.High) {
          lodDistances = [150, 200];
          maxDistance = Infinity;
        } else if (this.qualityLevel === QualityMode.VeryHigh) {
          lodDistances = [500, 900];
        }
        console.log(`[plant] Planting tree layer... (lods:${lodDistances.join(',')})`, child.userData);
        const config: TreeGroup = {
          collider: {
            radius: 0.3,
            height: 2.0,
          },
          scaleRange: { min: 1, max: 1 },
          density: 1,
          minDistance: 8,
          maxDistance,
          lodDistances,
          colors: [],
          meshGroup: group,
          ...child.userData
        };
        console.log('config', config);
        if (!treeConfigs?.[layerId]) {
          treeConfigs[layerId] = [config];
        } else {
          treeConfigs[layerId].push(config);
        }
      }
    });


    for (const treeMask of treeMasks) {
      if (!treeMask.extras?.id) {
        continue;
      }
      const configs = treeConfigs?.[treeMask.extras.id];

      if (configs?.length && treeMask.bufferView) {
        const buffer = await this.gltf.parser.getDependency('bufferView', treeMask.bufferView);
        const maskData = await getTextureImageData(buffer);
        this.planter.plantFromMask(configs, maskData);
      }
    }

    // Templates are fully consumed by the BatchedMeshes — free them
    this.planter.disposeTemplates();

  }
  
  _addWater() {
    if (!this.scene) throw new Error('Scene missing');
    if (!this.gltf) throw new Error('Course file not loaded');

    this.waterSurfaces.clear();
    const toReplace: THREE.Object3D[] = [];
    this.scene.traverse((child) => {
      if (['plane_river', 'plane_lake'].includes(child.userData?.surface)) {
        toReplace.push(child);
      }
    });
    
    const parser = this.gltf.parser;
    const flowMaps = (parser.json?.images || []).filter(
      (img: any) => img.extras?.type === 'flow_map'
    ) as FlowMapImage[];
    
    toReplace.forEach(async child => {
      let surface;
      let offsetY = 0;
      if (!isMeshObject(child)) return;
      if (child.userData?.surface === 'plane_river') {
        offsetY = 0;
        const flowMapImage = flowMaps.find(image => image.extras?.id === child.userData.id);
        let flowImageData;
        if (flowMapImage) {
          const buffer = await parser.getDependency('bufferView', flowMapImage.bufferView);
          flowImageData = await getTextureImageData(buffer);
        }
        surface = new RiverSurface(child, flowImageData, { qualityLevel: this.qualityLevel });

      } else if (child.userData?.surface === 'plane_lake') {
        offsetY = 0;
        surface = new LakeSurface(child, { qualityLevel: this.qualityLevel });
        // surface = new LakeSurface(child, {
          // speed: 0.25,
          // textureScale: 4,
          // water: {
          //   alpha: 0.8,
          //   waterColor: new THREE.Color('#0b4753')
          // },
        // });
      }

      if (surface) {
        // Copy the original mesh's world transform onto the water
        // child.updateWorldMatrix(true, false);
        // surface.water.applyMatrix4(child.matrixWorld);
        // surface.water.position.y += offsetY;
        this.waterSurfaces.set(child.uuid, surface);
        this.scene?.add(surface.water);
        this.scene?.remove(child);
      }
    });
    
    if (this.sceneSettings?.outer?.type === 'ocean') {
      this.ocean = new OceanSurface({
        size: 4000,
        speed: 0.5,
        uvTiling: [2, 2],
        tileSize: 100,
        normalStrength: 1,
        roughness: 0.2,
        yOffset: this.sceneSettings?.outer?.yOffset,
        depthRange: 10,
        envMapIntensity: 0.25,
        specularColor: new THREE.Color('#c8ced1'),
        opacity: 1,
        // opacity: 0.95,
        shallowColor: new THREE.Color('#154c43'),
        deepColor: new THREE.Color('#002b36'),
      });
      this.scene?.add(this.ocean.water);
      console.log('added ocean!');
    }
  }

  async _addSkyAndEnvironment(scene: THREE.Scene) {
    if (!this.scene) {
      console.warn('No scene to add sky');
      return;
    }
    const skyType = this.sceneSettings?.sky?.type;
    const cloudSettings = this.sceneSettings?.sky?.clouds;
    const hdriSettings = this.sceneSettings?.sky?.hdri;
    const skyColor = new THREE.Color(cloudSettings?.skyColor ?? defaultSkyColor);
    const fogColor = new THREE.Color(cloudSettings?.fogColor ?? defaultFogColor);
    const cloudColor = new THREE.Color(cloudSettings?.cloudColor ?? defaultCloudColor);

    let lightOptions = {
      qualityLevel: this.qualityLevel,
      // color: new THREE.Color('#fffcdd'),
      color: new THREE.Color(this.sceneSettings?.sun?.color),
      directional: {
        enabled: true,
        intensity: this.sceneSettings?.sun?.directional,
      },
      ambient: {
        enabled: true,
        intensity: this.sceneSettings?.sun?.ambient,
      }
    };
    if (skyType === 'clouds') {
      // Sky/Clouds
      scene.background = skyColor;
      this.clouds = new VolumetricClouds(this.#camera, {
        radius: 800,
        scale: cloudSettings?.scale ?? 3,
        opacity: cloudSettings?.opacity ?? 0.8,
        density: cloudSettings?.density ?? 0.5,
        cloudColor,
        fogColor,
        skyColor,
        // position: new THREE.Vector3(0, -40, 0)
      });
      scene.add(this.clouds.object);

      const fog = new THREE.Fog(fogColor, 500, 900);
      scene.fog = fog;
      // gameContext.fog = new THREE.Fog(fogColor, 300, 800);
      // gameContext.scene.fog = gameContext.fog;

    } else if (skyType === 'hdri') {
      // lightOptions.ambient = { enabled: true, intensity: 0.5 };
      // lightOptions.directional = { enabled: true, intensity: 0.6 };
      console.log('hdriSettings', hdriSettings);

      const parser = this?.gltf?.parser;
      if (parser) {
        const skyboxDef = (parser.json?.images || []).find(
          (img: any) => img.extras?.type === 'hdri'
        );
        const buffer: ArrayBuffer = await parser.getDependency('bufferView', skyboxDef.bufferView);
        const box = new SkyBox();
        box.load(scene, buffer, {
          rotation: hdriSettings?.rotation,
          environmentIntensity: hdriSettings?.environmentIntensity,
          backgroundIntensity: hdriSettings?.backgroundIntensity
        });
      }
    }
    this.#renderer.generateEnvironment(scene);

    this.light = new CourseLight(lightOptions);
    
    scene.add(this.light);
  }

  updateEnvironment(environment: THREE.Texture) {
    this.waterSurfaces.forEach(water => water.updateEnvironment && water.updateEnvironment(environment));
    this.ocean?.updateEnvironment(environment);
  }

  _detectSurface(mesh: THREE.Object3D) {
    const surfaceType = mesh.userData.surface;
    if (!surfaceType) {
      return;
    }
    const surfaceSettings = isCourseSurfaceType(surfaceType) && CourseSurfaces[surfaceType];
    if (!surfaceSettings) {
      console.warn(`Missing settings for surface type: ${surfaceType}`);
      return { surfaceType, surfaceSettings: CourseSurfaces.default };
    }    
    return { surfaceType, surfaceSettings };
  }

  _parseCourseHoles() {
    if (!this.scene) throw new Error('Scene missing');
    const raycaster = new THREE.Raycaster();
    const down = new THREE.Vector3(0, -1, 0);

    this.holes.clear();

    const groundMeshes: THREE.Mesh[] = [];
    this.scene?.traverse((node) => {
      if (node instanceof THREE.Mesh && node.isMesh) {
        groundMeshes.push(node);
      }
    });

    this.scene.traverse((node) => {
      const { type, hole: holeNumber, order, mapX, mapY } = node.userData;
      if (type === 'hole_group') {
        const { holeNum, par } = node.userData;
        if (!this.holes.has(holeNum)) {
          this.holes.set(holeNum, { number: `${holeNum}`, par, waypoints: new Map() });
        }
      } else if (type === 'waypoint') {
        
        // setup pin locations for courses only
        const { holeNum, order, mapX, mapY, waypoint: waypointType } = node.userData;
        raycaster.set(new THREE.Vector3(mapX, 5000, mapY), down);
        const hits = raycaster.intersectObjects(groundMeshes);
        let position = new THREE.Vector3(mapX, 10, mapY);
        if (hits.length > 0) {
          position.y = hits[0].point.y;
          if ((!this.gameMode || ['course', 'minigolf'].includes(this.gameMode)) && waypointType === 'pin') {
            // add flagstick and target material
            if (this.holes.has(holeNum)) {
              const hole = this.holes.get(holeNum);
              if (hole) {
                hole.green = this._setupGreen(hits[0], position, hole.number);
              }
            }
          }
        }
        const hole = this.holes.get(holeNum);
        if (hole) {
          hole.waypoints.set(waypointType, position);
        }
      }
    });
  }
  
  _setupGreen(hit: THREE.Intersection, position: THREE.Vector3, holeNumber: string) {
    if (!this.scene) throw new Error('Scene missing');

    hit.object.userData.holeNumber = parseInt(holeNumber);

    const worldNormal = hit.face
      ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld)
      : undefined;
    const flag = new FlagStick(position, holeNumber, this.golfCup, worldNormal);
    this.scene.add(flag.object);

    let target;
    let grid;
    const { enabled, ...grassSettings } = hit.object.userData?.grassSettings || {};
    if (this.grassAssets?.grainTexture && enabled) {
      grassSettings.shading = grassSettings.shading && {
        ...grassSettings.shading,
        elevation: this.sceneSettings!.sun!.elevation,
        azimuth: this.sceneSettings!.sun!.azimuth,
      };

      grassSettings.distantDetail = {
        ...grassSettings.distantDetail,
        noiseTexture: this.grassAssets!.grainTexture,
      };
    }
    let gimmeDistances = this.setupData?.gimmeDistances || DefaultGimmeDistances;
    if (this.setupData?.puttingEnabled && this.gameMode !== 'minigolf') {
      grid = new PuttingGridMaterial(hit.object, {
        surfaceOptions: grassSettings,
        holeWorldPos: position,
        gimmeDistance: gimmeDistances[0],
      });
    } else {
      if (this.gameMode === 'minigolf') {
        gimmeDistances = [gimmeDistances[0]];
      }
      target = new TargetShaderMaterial(hit.object, position, { surfaceOptions: grassSettings, gimmeDistances });
    }

    return { object: hit.object, flag, target, grid };
  }

  updateActiveGreen(camera: ShotPerspectiveCamera, activeHole: number) {
    const hole = this.holes.get(activeHole);
    if (hole?.green?.grid) {
      hole.green.grid.updateGrid(camera);
    }  
  }

  /**
   * Retunes every green's gimme rings in place. Used by in-game settings so
   * concessions can change without reloading the course.
   */
  setGimmeDistances(distances: number[]) {
    const rings = this.gameMode === 'minigolf' ? [distances[0] ?? 0] : distances;
    for (const hole of this.holes.values()) {
      hole.green?.target?.setGimmeDistances(rings);
      hole.green?.grid?.setGimmeDistance(rings[0] ?? 0);
    }
  }

  afterSetup(golfBall: GolfBall) {
    // Ocean as a water hazard: raycast against the live mesh, so yOffset is respected
    if (this.ocean) {
      golfBall.physics.addDynamicSurface(this.ocean.water, 'plane_ocean');
    }
  }
}