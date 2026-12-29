import autoIcon from '@phosphor-icons/core/assets/regular/magic-wand.svg?raw';
import outIcon from '@phosphor-icons/core/assets/regular/arrow-up.svg?raw';
import backIcon from '@phosphor-icons/core/assets/regular/arrow-down.svg?raw';
import bothIcon from '@phosphor-icons/core/assets/regular/arrows-down-up.svg?raw';
import blendIcon from '@phosphor-icons/core/assets/regular/arrows-merge.svg?raw';
import fadeIcon from '@phosphor-icons/core/assets/regular/circle-half.svg?raw';
import everyIcon from '@phosphor-icons/core/assets/regular/infinity.svg?raw';
import firstIcon from '@phosphor-icons/core/assets/regular/number-one.svg?raw';
import longIcon from '@phosphor-icons/core/assets/regular/flag-banner.svg?raw';
import flyByIcon from '@phosphor-icons/core/assets/regular/lightning.svg?raw';
import classicIcon from '@phosphor-icons/core/assets/regular/flag.svg?raw';
import overviewIcon from '@phosphor-icons/core/assets/regular/map-trifold.svg?raw';
import otherRouteIcon from '@phosphor-icons/core/assets/regular/shuffle.svg?raw';
import { RANDOM_ROUTE, type FlyoverRoutes } from '@/flyoverRoutes';
import { type UIChoiceOption } from './controlElements';

/** What the route picker offers: every route, or a random one for each flyover. */
export function playableRouteOptions(routes: FlyoverRoutes): UIChoiceOption[] {
  return [
    ...routes.routes.map(route => ({ label: route.label, value: route.id })),
    { label: 'Random', value: RANDOM_ROUTE },
  ];
}

const PLAYER_ROUTE_ICONS: Record<string, string> = {
  classic: classicIcon,
  overview: overviewIcon,
  flyBy: flyByIcon,
};

/**
 * The routes players pick between in the settings menu, one button each. A
 * route chosen elsewhere, such as 'random' from the host app, keeps a button too.
 */
export function playerRouteOptions(routes: FlyoverRoutes): UIChoiceOption[] {
  return playableRouteOptions(routes)
    .filter(({ value }) => value in PLAYER_ROUTE_ICONS || value === routes.choice)
    .map(option => ({ ...option, icon: PLAYER_ROUTE_ICONS[option.value] ?? otherRouteIcon }));
}

/** The other flyover choices in the settings menu, each with its icon. */
export const FlyoverMenuOptions = {
  frequency: [
    { label: 'Every', value: 'every', icon: everyIcon },
    { label: 'First visit', value: 'first', icon: firstIcon },
    { label: 'Par 4 & 5', value: 'long', icon: longIcon },
  ],
  direction: [
    { label: 'Auto', value: 'route', icon: autoIcon },
    { label: 'Out', value: 'forward', icon: outIcon },
    { label: 'Back', value: 'reverse', icon: backIcon },
    { label: 'Both', value: 'roundTrip', icon: bothIcon },
  ],
  ending: [
    { label: 'Blend', value: 'blend', icon: blendIcon },
    { label: 'Fade', value: 'fade', icon: fadeIcon },
  ],
} satisfies Record<string, UIChoiceOption[]>;
