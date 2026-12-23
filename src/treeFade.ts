import * as THREE from 'three/webgpu';
import { fract, screenCoordinate, vec2 } from 'three/tsl';

/** What happens to a tree that blocks the view of the ball. */
export const TreeFadeModes = ['off', 'fade', 'hide'] as const;

/** Saved choices for trees that block the view. */
export type TreeFadeSettings = {
  treeFadeMode: typeof TreeFadeModes[number];
  /** How see-through a blocking tree gets in 'fade' mode, in percent. */
  treeFadeAmount: number;
  /** Seconds to fade out or back in. */
  treeFadeTime: number;
  /** Clear space kept around the line from the camera to the ball, in metres. */
  treeFadeWidth: number;
  /** Also fade trees right beside the camera, whether or not they block the ball. */
  isTreeFadeNearCamera: boolean;
};

/** Tree fading values before any edits. */
export const DefaultTreeFadeSettings: TreeFadeSettings = {
  treeFadeMode: 'off',
  treeFadeAmount: 70,
  treeFadeTime: 0.4,
  treeFadeWidth: 2,
  isTreeFadeNearCamera: false,
};

/**
 * Screen-space dither: true for a `visibility` share of pixels. Trees stay
 * opaque materials, so instanced foliage needs no depth sorting.
 */
export function ditherMask(visibility: THREE.Node<'float'>) {
  const noise = fract(fract(screenCoordinate.xy.dot(vec2(0.06711056, 0.00583715))).mul(52.9829189));
  return noise.lessThan(visibility);
}

/**
 * True when an upright cylinder (a tree) comes within `margin` of the line from
 * the camera to the ball, on the camera's side of the ball.
 */
export function blocksView(
  camera: THREE.Vector3,
  ball: THREE.Vector3,
  x: number,
  z: number,
  baseY: number,
  height: number,
  radius: number,
  margin: number,
): boolean {
  const dx = ball.x - camera.x;
  const dz = ball.z - camera.z;
  const lengthSq = dx * dx + dz * dz;
  if (lengthSq < 1e-6) return false;

  const along = ((x - camera.x) * dx + (z - camera.z) * dz) / lengthSq;
  // A canopy centred just past the ball can still hang in front of it
  if (along > 1 + (radius * 0.5) / Math.sqrt(lengthSq)) return false;

  const t = Math.min(1, Math.max(0, along));
  const offX = camera.x + dx * t - x;
  const offZ = camera.z + dz * t - z;
  const reach = radius + margin;
  if (offX * offX + offZ * offZ > reach * reach) return false;

  const sightY = camera.y + (ball.y - camera.y) * t;
  return sightY >= baseY - margin && sightY <= baseY + height + margin;
}
