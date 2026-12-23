import * as THREE from 'three';
import { attribute, materialOpacity, max, varying, varyingProperty } from 'three/tsl';
import { blocksView, DefaultTreeFadeSettings, ditherMask, type TreeFadeSettings } from '@/treeFade';
import { mergeGeometries, deinterleaveGeometry } from 'three/addons/utils/BufferGeometryUtils.js';
import { seededRandom } from '@/utils/random';
import { isMeshObject } from '@/utils/mesh';
import { QualityMode } from '@/utils/quality';
import { createImpostorMaterial, type ImpostorMeta } from '@/shaders/impostor';

export type TreePlanterOptions = {
  groundMeshes?: THREE.Object3D | THREE.Object3D[];
  scene: THREE.Group;
  worldSize: number;
  qualityLevel?: QualityMode;
};

export type TreeGroup = {
  meshGroup: THREE.Group;
  scaleRange: {
    min: number,
    max: number
  },
  density: number,
  minDistance?: number,
  colors: (number | string)[],
  collider?: {
    radius: number,
    height: number
  },
  // collider?: boolean,
  lodDistances: number[],
  maxDistance?: number,
};

type BatchEntry = {
  mesh: THREE.BatchedMesh;
  lodGeometryIds: number[];   // index = LOD level; -1 = no geometry at that level
  instanceIds: number[];      // index = planted tree
};

type ImpostorEntry = {
  mesh: THREE.Mesh;
  posScale: THREE.InstancedBufferAttribute; // xyz = quad center (world), w = 0 when hidden
  realScale: Float32Array;                  // per-tree scale to restore on show
  level: number;                            // LOD level the impostor represents
  fade: THREE.InstancedBufferAttribute;     // 1 = solid, 0 = gone
};

type LODEntry = {
  batches: BatchEntry[];
  impostor?: ImpostorEntry;
  allMatrices: THREE.Matrix4[];
  positions: Float32Array;    // XZ per planted tree
  cullRadius: number;         // approx tree bounding radius for frustum test
  lodDistances: number[];
  maxDistance: number;
  currentLevel: Uint8Array;   // per planted tree
  baseY: Float32Array;        // ground height per tree
  height: Float32Array;       // tree height per tree
  radius: Float32Array;       // canopy radius per tree
  fade: Float32Array;         // 1 = solid, 0 = gone
};

class SpatialHash2D {
  private cellSize: number;
  private cells = new Map<string, { x: number; z: number }[]>();

  constructor(cellSize: number) {
    this.cellSize = cellSize;
  }

  private key(x: number, z: number): string {
    return `${Math.floor(x / this.cellSize)},${Math.floor(z / this.cellSize)}`;
  }

  insert(x: number, z: number) {
    const k = this.key(x, z);
    if (!this.cells.has(k)) this.cells.set(k, []);
    this.cells.get(k)!.push({ x, z });
  }

  hasNeighborWithin(x: number, z: number, minDist: number): boolean {
    const r = Math.ceil(minDist / this.cellSize);
    const cx = Math.floor(x / this.cellSize);
    const cz = Math.floor(z / this.cellSize);
    const dSq = minDist * minDist;

    for (let dx = -r; dx <= r; dx++) {
      for (let dz = -r; dz <= r; dz++) {
        const pts = this.cells.get(`${cx + dx},${cz + dz}`);
        if (!pts) continue;
        for (const p of pts) {
          if ((p.x - x) ** 2 + (p.z - z) ** 2 < dSq) return true;
        }
      }
    }
    return false;
  }
}

export class TreePlanter {
  scene: THREE.Group;
  worldSize: number;
  groundMeshes: THREE.Object3D | THREE.Object3D[];
  qualityLevel?: QualityMode;
  treeGroup: THREE.Group;
  #raycaster: THREE.Raycaster;
  lodEntries: LODEntry[] = [];
  #init: boolean = false;
  #lastCamX = 0;
  #lastCamZ = 0;  
  #lastCamDir = new THREE.Vector3();
  #tmpDir = new THREE.Vector3();
  #frameNum = 0;
  #framesSinceLOD = 0;
  #fadeSettings: TreeFadeSettings = { ...DefaultTreeFadeSettings };
  /** Trees not fully solid; lets an idle 'off' mode cost nothing. */
  #fadedCount = 0;

  constructor(options: TreePlanterOptions) {
    const { scene, worldSize, groundMeshes } = options;
    this.scene = scene;
    this.worldSize = worldSize;
    this.qualityLevel = options.qualityLevel;

    // Normalise groundMeshes to an array
    this.groundMeshes = groundMeshes
      ? (Array.isArray(groundMeshes) ? groundMeshes : [groundMeshes])
      : [];

    this.#raycaster = new THREE.Raycaster();

    this.treeGroup = new THREE.Group();
    this.scene.add(this.treeGroup);
  }

  clear() {
    this.scene.remove(this.treeGroup);
    this.treeGroup = new THREE.Group();
    // this.lods = [];
    this.scene.add(this.treeGroup);
  }

  #getGroundY(x: number, z: number) {
    const originY = 200;

    // Three.js fallback
    if (!this.groundMeshes || Array.isArray(this.groundMeshes) && this.groundMeshes?.length === 0) return 0; // no ground info, plant at y=0

    this.#raycaster.set(
      new THREE.Vector3(x, originY, z),
      new THREE.Vector3(0, -1, 0)
    );
    const hits = this.#raycaster.intersectObjects(this.groundMeshes as THREE.Object3D[], true);
    if (hits.length === 0) return null;
    return hits[0].point.y;
  }

  #makeBatchMaterial(source: THREE.Material, isBillboardOnly: boolean): THREE.Material {
    const src = source as THREE.MeshStandardMaterial;
    const lowTier = this.qualityLevel === QualityMode.Low;

    if (!lowTier) return source.clone();

    // Standard = same PBR family as Physical, minus clearcoat/sheen/transmission cost
    const cheap = new THREE.MeshStandardMaterial();
    THREE.MeshStandardMaterial.prototype.copy.call(cheap, src);
    return cheap;

    // // Low tier: unlit billboards, cheap-lit foliage/trunks
    // const cheap = isBillboardOnly
    //   ? new THREE.MeshBasicMaterial()
    //   : new THREE.MeshLambertMaterial();
    // cheap.map = src.map;
    // cheap.color.copy(src.color);
    // cheap.side = src.side;
    // cheap.transparent = src.transparent;
    // cheap.alphaTest = src.alphaTest;
    // cheap.depthWrite = src.depthWrite;
    // (cheap as any).alphaToCoverage = (src as any).alphaToCoverage;
    // return cheap;
  }  
  plantFromMask(trees: TreeGroup[], maskData: { data: ImageDataArray, width: number, height: number }, seed = 12345) {
    const { data, width, height } = maskData;
    const cellW = this.worldSize / width;
    const cellH = this.worldSize / height;
    const random = seededRandom(seed);

    const totalDensity = trees.reduce((sum, t) => sum + t.density, 0);

    const cumulativeWeights = [];
    let cumSum = 0;
    for (const t of trees) {
      cumSum += t.density / totalDensity;
      cumulativeWeights.push(cumSum);
    }
    cumulativeWeights[cumulativeWeights.length - 1] = 1.0;

    // Scatter XZ from mask
    const scattered: { x: number, z: number }[][] = trees.map(() => []);
    const sharedGrid = new SpatialHash2D(
      Math.min(...trees.map(t => t.minDistance ?? Infinity)) || 1
    );
    for (let py = 0; py < height; py++) {
      for (let px = 0; px < width; px++) {
        const val = data[(py * width + px) * 4];
        if (val === 0) continue;

        const cellDensity = (val / 255) * totalDensity;
        const count = Math.floor(cellDensity);
        const extra = random() < (cellDensity - count) ? 1 : 0;

        for (let t = 0; t < count + extra; t++) {
          const r = random();
          let treeIdx = 0;
          for (let i = 0; i < cumulativeWeights.length; i++) {
            if (r <= cumulativeWeights[i]) { treeIdx = i; break; }
          }

          const x = (px + random()) * cellW;
          const z = (py + random()) * cellH;

          // ── min-distance check against ALL placed trees ──
          const minDist = trees[treeIdx].minDistance;
          if (minDist) {
            if (sharedGrid.hasNeighborWithin(x, z, minDist)) {
              continue;
            }
          }

          sharedGrid.insert(x, z);  // register for ALL groups to see
          scattered[treeIdx].push({ x, z });
        }
      }
    }

    // Raycast for Y + build matrices per tree type
    const dummy = new THREE.Object3D();
    const allResults = [];

    for (let treeIdx = 0; treeIdx < trees.length; treeIdx++) {
      const { meshGroup, scaleRange, colors, collider: wantColliders } = trees[treeIdx];

      const box = new THREE.Box3().setFromObject(meshGroup);
      const treeSize = box.getSize(new THREE.Vector3());
      const baseHeight = treeSize.y * 0.75;
      const baseRadius = Math.min(treeSize.x, treeSize.z) / 18;

      const points = scattered[treeIdx];
      if (points.length === 0) { allResults.push(null); continue; }

      const matrices: THREE.Matrix4[] = [];
      for (const { x, z } of points) {
        const y = this.#getGroundY(x, z);
        if (y == null) continue;

        dummy.position.set(x, y, z);
        dummy.rotation.set(0, random() * Math.PI * 2, 0);
        const s = scaleRange.min + random() * (scaleRange.max - scaleRange.min);
        dummy.scale.set(s, s, s);
        dummy.updateMatrix();
        matrices.push(dummy.matrix.clone());
      }

      if (matrices.length === 0) { allResults.push(null); continue; }

      // Colliders (only when physics available AND tree config opts in)
      // if (wantColliders) {
      //   const pos = new THREE.Vector3();
      //   const scale = new THREE.Vector3();
      //   const quat = new THREE.Quaternion();

      //   for (let i = 0; i < matrices.length; i++) {
      //     matrices[i].decompose(pos, quat, scale);
      //     this._addCollider(pos, scale.x, baseHeight, baseRadius, {
      //       type: 'tree',
      //       treeIdx,
      //     });
      //   }
      // }


      const count = matrices.length;

      const pickedColors = colors?.length > 0
        ? Array.from({ length: count }, () => colors[Math.floor(random() * colors.length)])
        : [];

      
      const meshes = this.#buildLODMeshes(trees[treeIdx], matrices, pickedColors, count);
      allResults.push(meshes);
    }
    return allResults;
  }

  #splitByLODLevel(meshGroup: THREE.Group): Map<number, THREE.Group> {
    const levels = new Map<number, THREE.Group>();

    meshGroup.children.forEach((child) => {
      const level = child.userData?.lod ?? 0;
      if (!levels.has(level)) {
        levels.set(level, new THREE.Group());
      }
      levels.get(level)!.add(child.clone());
    });

    for (const group of levels.values()) {
      group.applyMatrix4(meshGroup.matrixWorld);
    }

    return levels;
  }

  #buildLODMeshes(
    treeConfig: TreeGroup,
    matrices: THREE.Matrix4[],
    pickedColors: (number | string)[],
    count: number
  ) {
    const { meshGroup, lodDistances } = treeConfig;
    const levels = this.#splitByLODLevel(meshGroup);
    // const color = new THREE.Color();
    const maxLevel = Math.max(...levels.keys());

    // Group submeshes by material across ALL LOD levels.
    // One BatchedMesh per unique material — any texture layout works.
    const groups = new Map<string, { material: THREE.Material, perLevel: THREE.BufferGeometry[][] }>();
    let impostorDef: { material: THREE.Material, level: number, bounds: THREE.Box3 } | null = null;
    for (const [level, sourceGroup] of levels.entries()) {
      for (const child of sourceGroup.children) {
        if (!isMeshObject(child)) continue;

        // Impostor quads bypass batching — they need their own instanced
        // material (metadata travels on material extras → userData)
        const childMat = child.material as THREE.Material;
        if ((childMat.userData as any)?.impostor) {
          const geo = child.geometry.clone();
          // Source models can mix packed (interleaved) and separate vertex data; merge needs one layout
          deinterleaveGeometry(geo);
          child.updateWorldMatrix(true, false);
          const localMatrix = new THREE.Matrix4();
          localMatrix.copy(sourceGroup.matrixWorld).invert().multiply(child.matrixWorld);
          geo.applyMatrix4(localMatrix);
          geo.computeBoundingBox();
          impostorDef = { material: childMat, level, bounds: geo.boundingBox!.clone() };
          geo.dispose();
          continue;
        }

        const geo = child.geometry.clone();
        child.updateWorldMatrix(true, false);
        const localMatrix = new THREE.Matrix4();
        localMatrix.copy(sourceGroup.matrixWorld).invert().multiply(child.matrixWorld);
        geo.applyMatrix4(localMatrix);

        const mat = child.material as THREE.Material;
        let g = groups.get(mat.uuid);
        if (!g) {
          g = { material: mat, perLevel: Array.from({ length: maxLevel + 1 }, () => []) };
          groups.set(mat.uuid, g);
        }
        g.perLevel[level].push(geo);
      }
    }

    const batches: BatchEntry[] = [];
    for (const { material, perLevel } of groups.values()) {
      // Merge same-material submeshes within each LOD level into one geometry
      const lodGeos = perLevel.map(list =>
        list.length === 0 ? null : list.length === 1 ? list[0] : mergeGeometries(list)
      );

      // Any material used at the billboard level gets cutout settings
      const hasBillboard = lodGeos[maxLevel] !== null;
      if (hasBillboard) {
        if (this.qualityLevel === QualityMode.Low) {
          material.alphaTest = 0.6; // no MSAA on Low → A2C unavailable
          (material as any).alphaToCoverage = false;
        } else {
          material.alphaTest = 0.0;
          (material as any).alphaToCoverage = true;
        }

        material.transparent = false;
        material.depthWrite = true;
      } else if ((material.userData as any)?.batch === 'foliage' && material.transparent) {
        // Blended foliage: keep soft edges, but write depth and drop near-empty
        // pixels so overlapping instances in a batch don't draw in the wrong order
        material.depthWrite = true;
        material.alphaTest = Math.max(material.alphaTest, 0.1);
      }

      // Billboard-only = this material has geometry at no other level
      const isBillboardOnly = hasBillboard && lodGeos.filter(Boolean).length === 1;
      const batchMaterial = this.#makeBatchMaterial(material, isBillboardOnly);
      // The alpha of each tree's batch colour carries its fade. Cancel it out of
      // the cutout test and dither with it instead.
      const visibility = varyingProperty('vec4', 'vBatchColor').a;
      Object.assign(batchMaterial, {
        opacityNode: materialOpacity.div(max(visibility, 0.001)),
        maskNode: ditherMask(visibility),
      });

      let maxVerts = 0;
      let maxIndices = 0;
      for (const g of lodGeos) {
        if (!g) continue;
        maxVerts += g.attributes.position.count;
        maxIndices += g.index ? g.index.count : g.attributes.position.count;
      }

      // const batched = new THREE.BatchedMesh(count, maxVerts, maxIndices, material);
      // const batched = new THREE.BatchedMesh(count, maxVerts, maxIndices, material.clone());
      const batched = new THREE.BatchedMesh(count, maxVerts, maxIndices, batchMaterial);

      // three.js WebGPU bug: culling+shadows drops opaque batches; revisit on upgrade
      batched.castShadow = false;
      batched.perObjectFrustumCulled = false;
      batched.receiveShadow = false;
      batched.sortObjects = false; // draw-order sort races geometry-ID swaps on WebGPU → one-frame glitches

      const lodGeometryIds = lodGeos.map(g => (g ? batched.addGeometry(g) : -1));
      const firstLevel = lodGeometryIds.findIndex(id => id !== -1);

      const instanceIds: number[] = [];
      const color = new THREE.Color();

      for (let i = 0; i < count; i++) {
        const id = batched.addInstance(lodGeometryIds[firstLevel]);
        batched.setMatrixAt(id, matrices[i]);
        // Creates the colour texture before the first compile, alpha 1
        batched.setColorAt(id, new THREE.Vector4(1, 1, 1, 1) as unknown as THREE.Color);
        if (pickedColors.length) {
          batched.setColorAt(id, color.set(pickedColors[i]));
        }
        // Hide instances whose material has no geometry at the starting level (billboard batch)
        if (firstLevel !== 0) batched.setVisibleAt(id, false);
        instanceIds.push(id);
      }

      this.treeGroup.add(batched);
      batches.push({ mesh: batched, lodGeometryIds, instanceIds });
      // BatchedMesh copied the data into its own buffers — free the temporary clones
      for (const g of lodGeos) g?.dispose();

    }
    
    let impostor: ImpostorEntry | undefined;
    if (impostorDef) {
      impostor = this.#buildImpostor(impostorDef, matrices, count, pickedColors);

    }

    const positions = new Float32Array(count * 2);
    const pos = new THREE.Vector3();
    for (let i = 0; i < count; i++) {
      pos.setFromMatrixPosition(matrices[i]);
      positions[i * 2] = pos.x;
      positions[i * 2 + 1] = pos.z;
    }

    const sphere = new THREE.Sphere();
    let cullRadius = 10;
    if (batches.length && batches[0].instanceIds.length) {
      batches[0].mesh.getBoundingSphereAt(batches[0].instanceIds[0], sphere);
      cullRadius = sphere.radius * 1.5; // pad for scale variation across instances
    }
    
    const size = new THREE.Box3().setFromObject(meshGroup).getSize(new THREE.Vector3());
    const baseY = new Float32Array(count);
    const height = new Float32Array(count);
    const radius = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const scale = matrices[i].getMaxScaleOnAxis();
      baseY[i] = matrices[i].elements[13];
      height[i] = size.y * scale;
      // The box reaches the widest branch tips, so the canopy is a bit narrower
      radius[i] = Math.max(size.x, size.z) * 0.4 * scale;
    }

    this.lodEntries.push({
      batches,
      impostor,
      allMatrices: matrices,
      positions,
      cullRadius,
      maxDistance: treeConfig.maxDistance ?? Infinity,
      lodDistances,
      currentLevel: new Uint8Array(count),
      baseY,
      height,
      radius,
      fade: new Float32Array(count).fill(1),
    });

    return batches.map(b => b.mesh);
  }

  #buildImpostor(
    def: { material: THREE.Material, level: number, bounds: THREE.Box3 },
    matrices: THREE.Matrix4[],
    count: number,
    pickedColors: (string | number)[]
  ): ImpostorEntry {
    const { material, level, bounds } = def;

    const meta = (material.userData as any).impostor as ImpostorMeta;
    const map = (material as THREE.MeshStandardMaterial).map!;
    const normalAtlas = (meta as any).normals
      ? (material as THREE.MeshStandardMaterial).normalMap ?? undefined
      : undefined;

    // const center = new THREE.Vector3(...meta.center);
    // Derive size/placement from the quad geometry itself — it went through the
    // same export-scale pipeline as the mesh LODs, unlike the baked metadata.
    const center = bounds.getCenter(new THREE.Vector3());
    const size = bounds.getSize(new THREE.Vector3());
    const resolved: ImpostorMeta = {
      ...meta,
      radius: Math.max(size.x, size.y) / 2,
      center: [center.x, center.y, center.z],
    };
    const base = new THREE.PlaneGeometry(2, 2); // unit; sized in-shader by radius × scale
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = base.index;
    geo.setAttribute('position', base.attributes.position);
    geo.setAttribute('uv', base.attributes.uv);
    geo.instanceCount = count;

    const posScaleArr = new Float32Array(count * 4); // w starts 0 = hidden
    const yawArr = new Float32Array(count);
    const realScale = new Float32Array(count);
    const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
    const e = new THREE.Euler();
    for (let i = 0; i < count; i++) {
      matrices[i].decompose(p, q, s);
      realScale[i] = s.x;
      yawArr[i] = e.setFromQuaternion(q, 'YXZ').y;
      p.copy(center).applyMatrix4(matrices[i]); // quad center in world space
      posScaleArr[i * 4] = p.x;
      posScaleArr[i * 4 + 1] = p.y;
      posScaleArr[i * 4 + 2] = p.z;
    }
    const posScale = new THREE.InstancedBufferAttribute(posScaleArr, 4);
    posScale.setUsage(THREE.DynamicDrawUsage);
    const yaw = new THREE.InstancedBufferAttribute(yawArr, 1);
    geo.setAttribute('iPosScale', posScale);
    geo.setAttribute('iYaw', yaw);
    const fade = new THREE.InstancedBufferAttribute(new Float32Array(count).fill(1), 1);
    fade.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('iFade', fade);

    let colorAttr: THREE.InstancedBufferAttribute | undefined;
    if (pickedColors.length) {
      const c = new THREE.Color();
      const colorArr = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        c.set(pickedColors[i]);
        colorArr[i * 3] = c.r;
        colorArr[i * 3 + 1] = c.g;
        colorArr[i * 3 + 2] = c.b;
      }
      colorAttr = new THREE.InstancedBufferAttribute(colorArr, 3);
      geo.setAttribute('iColor', colorAttr);
    }

    const mat = createImpostorMaterial(map, resolved, posScale, yaw, this.qualityLevel, colorAttr, undefined, normalAtlas);
    Object.assign(mat, { maskNode: ditherMask(varying(attribute<'float'>('iFade', 'float'))) });

    const mesh = new THREE.Mesh(geo, mat);
    // In-shader world placement → three.js can't cull this correctly per-mesh
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    this.treeGroup.add(mesh);

    return { mesh, posScale, realScale, level, fade };
  }

  static loadTree(tree: THREE.Object3D) {

    const treeGroup = new THREE.Group();
    tree.scale.set(1, 1, 1);
    tree.updateMatrixWorld(true);

    // Find the node that contains the LOD groups
    let lodParent: THREE.Object3D | null = null;
    tree.traverse((child) => {
      if (child.children.some(c => c.userData?.lod_level !== undefined || c.name.match(/^LOD\d+$/))) {
        lodParent = child;
      }
    });

    if (lodParent) {
      // Multi-LOD tree
      for (const lodNode of (lodParent as THREE.Object3D).children) {
        const level = lodNode.userData?.lod_level ?? parseInt(lodNode.name.match(/LOD(\d+)/i)?.[1] ?? '0');

        if (lodNode instanceof THREE.Mesh) {
          const mesh = lodNode.clone();
          lodNode.matrixWorld.decompose(mesh.position, mesh.quaternion, mesh.scale);
          mesh.userData.lod = level;
          treeGroup.add(mesh);
        } else {
          lodNode.traverse((child) => {
            if (child instanceof THREE.Mesh && child.isMesh) {
              const mesh = child.clone();
              child.matrixWorld.decompose(mesh.position, mesh.quaternion, mesh.scale);
              mesh.userData.lod = level;
              treeGroup.add(mesh);
            }
          });
        }
      }
    } else {
      // Single mesh, no LODs — treat everything as LOD0
      tree.traverse((child) => {
        if (child instanceof THREE.Mesh && child.isMesh) {
          const mesh = child.clone();
          child.matrixWorld.decompose(mesh.position, mesh.quaternion, mesh.scale);
          mesh.userData.lod = 0;
          treeGroup.add(mesh);
        }
      });
    }

    // Center at origin
    const box = new THREE.Box3().setFromObject(treeGroup);
    const center = box.getCenter(new THREE.Vector3());
    treeGroup.children.forEach((child) => {
      child.position.x -= center.x;
      child.position.z -= center.z;
      child.position.y -= Math.max(0, box.min.y);  // only shift DOWN if model floats above origin
      // child.position.y -= box.min.y;
    });

    return treeGroup;
  }

  /** Applies the player's choices for trees that block the view. */
  setFadeSettings(settings: TreeFadeSettings) {
    this.#fadeSettings = { ...settings };
  }

  /**
   * Fades trees between the camera and the ball, and restores the rest. Call
   * once per frame. Pass no `ball` to bring every tree back, such as in a flyover.
   */
  updateFade(camera: THREE.Camera, ball: THREE.Vector3 | undefined, delta: number) {
    const { treeFadeMode, treeFadeAmount, treeFadeTime, treeFadeWidth, isTreeFadeNearCamera } = this.#fadeSettings;
    const isActive = treeFadeMode !== 'off' && !!ball;
    if (!isActive && this.#fadedCount === 0) return;

    const faded = treeFadeMode === 'hide' ? 0 : 1 - treeFadeAmount / 100;
    // Covers the solid-to-faded range in the chosen time
    const step = treeFadeTime > 0 ? (delta * Math.max(1 - faded, 0.2)) / treeFadeTime : 1;
    const eye = camera.position;
    let fadedCount = 0;

    for (const entry of this.lodEntries) {
      const { positions, baseY, height, radius, fade, currentLevel } = entry;
      for (let i = 0; i < fade.length; i++) {
        let target = 1;
        if (isActive && currentLevel[i] !== 255) {
          const x = positions[i * 2];
          const z = positions[i * 2 + 1];
          const isBlocking = blocksView(eye, ball, x, z, baseY[i], height[i], radius[i], treeFadeWidth)
            || (isTreeFadeNearCamera
              && Math.hypot(x - eye.x, z - eye.z) < radius[i] + treeFadeWidth
              && eye.y < baseY[i] + height[i] + treeFadeWidth);
          if (isBlocking) target = faded;
        }

        const current = fade[i];
        const next = current < target
          ? Math.min(target, current + step)
          : Math.max(target, current - step);
        if (next < 1) fadedCount++;
        if (next === current) continue;
        fade[i] = next;
        this.#writeFade(entry, i, next);
      }
    }
    this.#fadedCount = fadedCount;
  }

  /**
   * Draws a second view with its own blocking trees faded, then puts the main
   * view's fading back. With `isOccluding` off, every tree is drawn solid.
   */
  withViewFade(camera: THREE.Camera, ball: THREE.Vector3, isOccluding: boolean, draw: () => void) {
    const { treeFadeMode, treeFadeAmount, treeFadeWidth } = this.#fadeSettings;
    const faded = treeFadeMode === 'hide' ? 0 : 1 - treeFadeAmount / 100;
    const changed: { entry: LODEntry, index: number }[] = [];

    for (const entry of this.lodEntries) {
      const { positions, baseY, height, radius, fade, currentLevel } = entry;
      for (let i = 0; i < fade.length; i++) {
        if (currentLevel[i] === 255) continue;
        const isBlocking = isOccluding && blocksView(
          camera.position, ball, positions[i * 2], positions[i * 2 + 1], baseY[i], height[i], radius[i], treeFadeWidth,
        );
        const target = isBlocking ? faded : 1;
        if (target === fade[i]) continue;
        this.#writeFade(entry, i, target);
        changed.push({ entry, index: i });
      }
    }

    try {
      draw();
    } finally {
      for (const { entry, index } of changed) this.#writeFade(entry, index, entry.fade[index]);
    }
  }

  #writeFade({ batches, impostor }: LODEntry, index: number, value: number) {
    const color = new THREE.Vector4();
    for (const { mesh, instanceIds } of batches) {
      mesh.getColorAt(instanceIds[index], color as unknown as THREE.Color);
      color.w = value;
      mesh.setColorAt(instanceIds[index], color as unknown as THREE.Color);
    }
    if (impostor) {
      impostor.fade.array[index] = value;
      impostor.fade.needsUpdate = true;
    }
  }

  /** Run LOD/culling assignment immediately (call once before first render). */
  primeLODs(camera: THREE.Camera) {
    this.#updateLODs(camera);
  }
  
  #updateLODs(camera: THREE.Camera) {
    let changed = 0;
    const camX = camera.position.x;
    const camZ = camera.position.z;
    const HIDDEN = 255;

    const projScreen = new THREE.Matrix4()
      .multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const frustum = new THREE.Frustum().setFromProjectionMatrix(projScreen);
    const sphere = new THREE.Sphere();

    for (const entry of this.lodEntries) {
      // const { batches, positions, lodDistances, maxDistance, currentLevel } = entry;
      const { batches, positions, lodDistances, maxDistance, currentLevel, cullRadius, allMatrices } = entry;

      const count = currentLevel.length;
      const distsSq = lodDistances.map(d => d * d);
      const maxDistSq = maxDistance * maxDistance;
      const numLevels = batches.length
        ? Math.max(...batches.map(b => b.lodGeometryIds.length))
        : 0;

      for (let i = 0; i < count; i++) {
        const dx = positions[i * 2] - camX;
        const dz = positions[i * 2 + 1] - camZ;
        const dSq = dx * dx + dz * dz;

        let level = HIDDEN;
        if (dSq < maxDistSq) {
          level = 0;
          for (let l = 0; l < distsSq.length; l++) {
            if (dSq >= distsSq[l]) level = l + 1;
          }
          level = Math.min(level, numLevels - 1);
        }
        // Frustum cull: out of view AND far enough that its shadow can't reach into view
        // if (level !== HIDDEN && dSq > SHADOW_KEEP_SQ) {
        if (level !== HIDDEN) {
          sphere.center.setFromMatrixPosition(allMatrices[i]);
          sphere.radius = cullRadius;
          if (!frustum.intersectsSphere(sphere)) level = HIDDEN;
        }

        if (level === currentLevel[i]) continue;
        currentLevel[i] = level;
        changed++;

        for (const batch of batches) {
          const id = batch.instanceIds[i];
          const geoId = level === HIDDEN ? -1 : (batch.lodGeometryIds[level] ?? -1);
          if (geoId === -1) {
            batch.mesh.setVisibleAt(id, false);
          } else {
            batch.mesh.setGeometryIdAt(id, geoId);
            batch.mesh.setVisibleAt(id, true);
          }
        }

        if (entry.impostor) {
          entry.impostor.posScale.array[i * 4 + 3] =
            level === entry.impostor.level ? entry.impostor.realScale[i] : 0;
          entry.impostor.posScale.needsUpdate = true;
        }

      }
    }
    return changed;

  }
  update(camera: THREE.Camera, isShotActive: boolean) {
    this.#frameNum++;
    this.#framesSinceLOD++;
    // First call: assign LODs immediately so frame 1 never draws
    // every tree at LOD0.
    if (this.#frameNum === 1) {
      this.#updateLODs(camera);
      return;
    }

    // Cheap movement check EVERY frame; rate-limit only the expensive scan.
    const dx = camera.position.x - this.#lastCamX;
    const dz = camera.position.z - this.#lastCamZ;
    const movedSq = dx * dx + dz * dz;
    const dir = camera.getWorldDirection(this.#tmpDir);
    const turned = dir.dot(this.#lastCamDir) < 0.999; // ~2.5° rotation

    // Teleport / camera cut: respond this frame, ignore the rate limit
    const jumped = movedSq > 100; // >10m in one frame

    const minInterval = this.qualityLevel && this.qualityLevel > QualityMode.Low ? 5 : 10;
    if (!jumped) {
      if (this.#framesSinceLOD < minInterval) return;
      if (movedSq < 1.0 && !turned) return; // idle — free
    }

    this.#lastCamDir.copy(dir);
    this.#lastCamX = camera.position.x;
    this.#lastCamZ = camera.position.z;
    this.#framesSinceLOD = 0;
    this.#updateLODs(camera);

  }

  /**
   * Free the hidden template subtrees once planting is complete.
   * Geometries and materials are disposed; textures are NOT (the batch
   * materials still reference them).
   */
  disposeTemplates() {
    const templates: THREE.Object3D[] = [];
    this.scene.traverse((child) => {
      if (child.userData?.type === 'tree_template') templates.push(child);
    });
    for (const t of templates) {
      t.traverse((o: any) => {
        if (o.isMesh) {
          o.geometry?.dispose();
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          for (const m of mats) m?.dispose();  // material only — not m.map
        }
      });
      t.parent?.remove(t);
    }
    console.log(`[mem] disposed ${templates.length} tree templates`);
  }
  
}
