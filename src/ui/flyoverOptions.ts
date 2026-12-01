import { RANDOM_ROUTE, type FlyoverRoutes } from '@/flyoverRoutes';
import { type UIChoiceOption } from './controlElements';

/** What the route picker offers: every route, or a random one for each flyover. */
export function playableRouteOptions(routes: FlyoverRoutes): UIChoiceOption[] {
  return [
    ...routes.routes.map(route => ({ label: route.label, value: route.id })),
    { label: 'Random', value: RANDOM_ROUTE },
  ];
}
