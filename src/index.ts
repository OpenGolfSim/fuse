export * as THREE from 'three';

export * from './globals/globals';

import { AppBridge } from '@/app';

export * from '@/camera';
export * from '@/controls';
export * from '@/flyover';
export * from '@/flyoverRoutes';
export * from '@/settings';
export * from '@/trees';
export * from '@/lights';
export * from '@/sky';
export * from '@/renderer';
export * from '@/audio';

// Objects
export * from '@/objects/aimPoint';
export * from '@/objects/ballTrail';
export * from '@/objects/flagStick';
export * from '@/objects/golfBall';

// Shaders
export * from '@/shaders';

// Courses
export * from '@/courses/game';
export * from '@/courses/loader';
export * from '@/courses/surfaces';
export * from '@/courses/player';

// Physics
export * from '@/physics/ballPhysics';
export * from '@/physics/groundPhysics';
export * from '@/physics/constants';
export * from '@/physics/estimator';
export * from '@/physics/treeCollision';
export * from '@/treeLab';

// UI
export * from '@/ui';

// Utils
export * from '@/utils/units';
export * from '@/utils/data';
export * from '@/utils/quality';

import '@/css/base.css';

export const app = new AppBridge();