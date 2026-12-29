import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { seededRandom } from '@/utils/random';

/** How the ball reacts to planted trees. Percentages are 0–100, angles in degrees. */
export type TreeCollisionSettings = {
  isTreeCollision: boolean;
  /** Share of the speed into the wood that comes back out. */
  trunkBounce: number;
  /** Share of the sliding speed kept on a wood hit. */
  trunkSpeedKept: number;
  /** Chance that crossing a solid part of a leaf card touches the ball. */
  leafHitChance: number;
  leafSpeedLoss: number;
  /** Largest change of direction from one leaf. */
  leafScatter: number;
  leafSpinLoss: number;
  /** Largest random spin added by one leaf, in RPM. */
  leafSpinScatter: number;
  /** Chance that a leaf hit clips a hidden branch. */
  leafKickChance: number;
  /** Largest change of direction from a hidden branch. */
  leafKickAngle: number;
};

/** Tree collision values before any edits. */
export const DefaultTreeCollisionSettings: TreeCollisionSettings = {
  isTreeCollision: true,
  trunkBounce: 35,
  trunkSpeedKept: 75,
  leafHitChance: 60,
  leafSpeedLoss: 8,
  leafScatter: 8,
  leafSpinLoss: 12,
  leafSpinScatter: 500,
  leafKickChance: 4,
  leafKickAngle: 35,
};

/** The pixels of a leaf texture that can be read on the CPU. */
type AlphaMap = { data: Uint8ClampedArray, width: number, height: number, texture: THREE.Texture };

type ShapePart = { bvh: MeshBVH, alpha: AlphaMap | null };

/** One tree model's collision geometry, shared by every copy of it. */
export type TreeShape = {
  wood: ShapePart[];
  leaves: ShapePart[];
  /** Bounding sphere radius around the model's origin. */
  radius: number;
};

/** A submesh of a tree model, in the model's own space. */
export type TreeShapeSource = { geometry: THREE.BufferGeometry, material: THREE.Material };

const CELL_SIZE = 12;
const MAX_LEAF_HITS_PER_STEP = 4;
const RPM_TO_RADS = Math.PI / 30;

/** Null when the pixels can't be read, such as a GPU-compressed texture. */
function readAlpha(texture: THREE.Texture | null): AlphaMap | null {
  const image = texture?.image as (CanvasImageSource & { width: number, height: number }) | undefined;
  if (!texture || !image?.width || (texture as THREE.CompressedTexture).isCompressedTexture) return null;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = Math.min(image.width, 512);
    canvas.height = Math.min(image.height, 512);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return null;
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const { data, width, height } = context.getImageData(0, 0, canvas.width, canvas.height);
    texture.updateMatrix();
    return { data, width, height, texture };
  } catch {
    return null;
  }
}

/** A plain copy of the positions and UVs; source data may be packed or interleaved. */
function toCollisionGeometry(source: THREE.BufferGeometry) {
  const position = source.getAttribute('position');
  const uv = source.getAttribute('uv');
  const positions = new Float32Array(position.count * 3);
  const uvs = new Float32Array(position.count * 2);
  for (let i = 0; i < position.count; i++) {
    positions.set([position.getX(i), position.getY(i), position.getZ(i)], i * 3);
    if (uv) uvs.set([uv.getX(i), uv.getY(i)], i * 2);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  const indices = source.index
    ? Uint32Array.from({ length: source.index.count }, (_, i) => source.index!.getX(i))
    : Uint32Array.from({ length: position.count }, (_, i) => i);
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  return geometry;
}

/** Builds the exact collision shape of a tree model from its most detailed meshes. */
export function createTreeShape(sources: TreeShapeSource[]): TreeShape {
  const shape: TreeShape = { wood: [], leaves: [], radius: 0 };
  for (const { geometry, material } of sources) {
    const batch = material.userData?.batch;
    const isLeaves = batch ? batch === 'foliage' : material.alphaTest > 0 || material.transparent;
    const copy = toCollisionGeometry(geometry);
    copy.computeBoundingBox();
    const { min, max } = copy.boundingBox!;
    shape.radius = Math.max(shape.radius, min.length(), max.length());
    const part = {
      bvh: new MeshBVH(copy),
      alpha: isLeaves ? readAlpha((material as THREE.MeshStandardMaterial).map ?? null) : null,
    };
    (isLeaves ? shape.leaves : shape.wood).push(part);
  }
  return shape;
}

type TreeInstance = { shape: TreeShape, matrix: THREE.Matrix4, inverse: THREE.Matrix4, scale: number };

type TreeHit = { distance: number, normal: THREE.Vector3 };

/**
 * Ball-against-tree collision. Only trees in the grid cells the ball crosses are
 * tested, and each test sweeps the whole step so a fast ball cannot skip a leaf.
 */
export class TreeCollider {
  settings: TreeCollisionSettings = { ...DefaultTreeCollisionSettings };
  /** Contacts since the last `beginShot`. */
  hits = { leaves: 0, branches: 0, wood: 0 };
  /** Fixes the random leaf behaviour so a shot replays exactly. Unset is random. */
  seed?: number;

  #grid = new Map<string, TreeInstance[]>();
  #random: () => number = Math.random;
  #ray = new THREE.Ray();
  #end = new THREE.Vector3();
  #direction = new THREE.Vector3();
  #axis = new THREE.Vector3();
  #nearby = new Set<TreeInstance>();

  /** Adds every planted copy of one model. */
  add(shape: TreeShape, matrices: THREE.Matrix4[]) {
    for (const matrix of matrices) {
      const scale = matrix.getMaxScaleOnAxis();
      const instance = { shape, matrix, inverse: matrix.clone().invert(), scale };
      const x = matrix.elements[12];
      const z = matrix.elements[14];
      const reach = shape.radius * scale;
      for (let cx = Math.floor((x - reach) / CELL_SIZE); cx <= Math.floor((x + reach) / CELL_SIZE); cx++) {
        for (let cz = Math.floor((z - reach) / CELL_SIZE); cz <= Math.floor((z + reach) / CELL_SIZE); cz++) {
          const key = `${cx},${cz}`;
          const cell = this.#grid.get(key);
          if (cell) cell.push(instance);
          else this.#grid.set(key, [instance]);
        }
      }
    }
  }

  beginShot() {
    this.#random = this.seed === undefined ? Math.random : seededRandom(this.seed);
    this.hits = { leaves: 0, branches: 0, wood: 0 };
  }

  /**
   * Tests the ball's path from `from` to `position` and changes `position`,
   * `velocity` and `spin` if it met a tree.
   */
  sweep(
    from: THREE.Vector3,
    position: THREE.Vector3,
    velocity: THREE.Vector3,
    spin: THREE.Vector3,
    ballRadius: number,
  ) {
    if (!this.settings.isTreeCollision) return;
    const travelled = this.#direction.subVectors(position, from).length();
    if (travelled < 1e-6) return;
    const direction = this.#direction.divideScalar(travelled);
    // The ball's front surface reaches a little past where its centre ends up
    const reach = travelled + ballRadius;
    this.#end.copy(from).addScaledVector(direction, reach);

    this.#nearby.clear();
    for (let cx = Math.floor(Math.min(from.x, this.#end.x) / CELL_SIZE); cx <= Math.floor(Math.max(from.x, this.#end.x) / CELL_SIZE); cx++) {
      for (let cz = Math.floor(Math.min(from.z, this.#end.z) / CELL_SIZE); cz <= Math.floor(Math.max(from.z, this.#end.z) / CELL_SIZE); cz++) {
        for (const instance of this.#grid.get(`${cx},${cz}`) ?? []) this.#nearby.add(instance);
      }
    }
    if (this.#nearby.size === 0) return;

    let wood: TreeHit | undefined;
    const leaves: number[] = [];
    for (const instance of this.#nearby) {
      this.#ray.origin.copy(from).applyMatrix4(instance.inverse);
      this.#ray.direction.copy(this.#end).applyMatrix4(instance.inverse).sub(this.#ray.origin).normalize();
      const far = reach / instance.scale;
      for (const { bvh } of instance.shape.wood) {
        const hit = bvh.raycastFirst(this.#ray, THREE.DoubleSide);
        if (!hit || hit.distance > far) continue;
        const distance = hit.distance * instance.scale;
        if (!wood || distance < wood.distance) {
          wood = { distance, normal: hit.face!.normal.clone().transformDirection(instance.matrix) };
        }
      }
      for (const { bvh, alpha } of instance.shape.leaves) {
        for (const hit of bvh.raycast(this.#ray, THREE.DoubleSide)) {
          if (hit.distance <= far && this.#isSolid(alpha, hit.uv)) leaves.push(hit.distance * instance.scale);
        }
      }
    }

    const blockedAt = wood?.distance ?? Infinity;
    let touched = 0;
    for (const distance of leaves) {
      if (distance >= blockedAt || touched >= MAX_LEAF_HITS_PER_STEP) continue;
      // A leaf just past the centre's end point is counted on the next step
      if (distance > travelled || this.#random() * 100 >= this.settings.leafHitChance) continue;
      this.#hitLeaf(velocity, spin);
      touched++;
    }
    if (wood) this.#hitWood(wood, from, direction, position, velocity, spin, ballRadius);
  }

  #isSolid(alpha: AlphaMap | null, uv?: THREE.Vector2 | null) {
    if (!alpha || !uv) return true;
    const point = alpha.texture.transformUv(uv.clone());
    const x = Math.min(alpha.width - 1, Math.floor((point.x - Math.floor(point.x)) * alpha.width));
    const y = Math.min(alpha.height - 1, Math.floor((point.y - Math.floor(point.y)) * alpha.height));
    return alpha.data[(y * alpha.width + x) * 4 + 3] > 127;
  }

  /** Turns `vector` by `angle` radians toward a random side. */
  #deflect(vector: THREE.Vector3, angle: number) {
    if (vector.lengthSq() < 1e-8) return;
    this.#axis.set(this.#random() - 0.5, this.#random() - 0.5, this.#random() - 0.5)
      .cross(vector)
      .normalize();
    vector.applyAxisAngle(this.#axis, angle);
  }

  #hitLeaf(velocity: THREE.Vector3, spin: THREE.Vector3) {
    const settings = this.settings;
    const isKick = this.#random() * 100 < settings.leafKickChance;
    this.hits.leaves++;
    if (isKick) this.hits.branches++;

    const loss = (settings.leafSpeedLoss / 100) * (isKick ? 4 : 0.5 + this.#random());
    velocity.multiplyScalar(Math.max(0.2, 1 - loss));
    const angle = THREE.MathUtils.degToRad(isKick ? settings.leafKickAngle : settings.leafScatter);
    this.#deflect(velocity, angle * (isKick ? 0.5 + this.#random() * 0.5 : this.#random()));

    spin.multiplyScalar(1 - settings.leafSpinLoss / 100);
    const jitter = settings.leafSpinScatter * RPM_TO_RADS;
    spin.x += (this.#random() * 2 - 1) * jitter;
    spin.y += (this.#random() * 2 - 1) * jitter;
    spin.z += (this.#random() * 2 - 1) * jitter;
  }

  #hitWood(
    hit: TreeHit,
    from: THREE.Vector3,
    direction: THREE.Vector3,
    position: THREE.Vector3,
    velocity: THREE.Vector3,
    spin: THREE.Vector3,
    ballRadius: number,
  ) {
    const normal = hit.normal;
    if (normal.dot(direction) > 0) normal.negate();
    position.copy(from).addScaledVector(direction, Math.max(0, hit.distance - ballRadius));

    const into = velocity.dot(normal);
    if (into >= 0) return;
    const bounce = this.#axis.copy(normal).multiplyScalar(into);
    velocity.sub(bounce)
      .multiplyScalar(this.settings.trunkSpeedKept / 100)
      .addScaledVector(bounce, -this.settings.trunkBounce / 100);
    spin.multiplyScalar(0.5);
    this.hits.wood++;
  }
}
