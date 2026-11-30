import { DEFAULT_ROUTE, RANDOM_ROUTE, type FlyoverRoutes } from '@/flyoverRoutes';
import { type UIChoiceOption } from './controlElements';

/** How the camera can get back to the tee; values are `FlyoverReturnModes`. */
export const FlyoverReturnOptions: UIChoiceOption[] = [{ label: 'Blend', value: 'blend' }, { label: 'Fade', value: 'fade' }];

/** Every route on offer. */
export function routeOptions(routes: FlyoverRoutes): UIChoiceOption[] {
  return routes.routes.map(route => ({ label: route.label, value: route.id }));
}

/** What can play by default: any route, or a random one for each hole. */
export function playableRouteOptions(routes: FlyoverRoutes): UIChoiceOption[] {
  return [...routeOptions(routes), { label: 'Random', value: RANDOM_ROUTE }];
}

/** What can play on one course: whatever plays by default, or its own pick. */
export function courseRouteOptions(routes: FlyoverRoutes): UIChoiceOption[] {
  return [{ label: 'Same as route', value: DEFAULT_ROUTE }, ...playableRouteOptions(routes)];
}
