import teeIcon from '@phosphor-icons/core/assets/regular/golf.svg?raw';
import midpointIcon from '@phosphor-icons/core/assets/regular/crosshair.svg?raw';
import landingIcon from '@phosphor-icons/core/assets/regular/flag.svg?raw';
import sideIcon from '@phosphor-icons/core/assets/regular/chart-line.svg?raw';
import smallIcon from '@phosphor-icons/core/assets/regular/arrows-in.svg?raw';
import mediumIcon from '@phosphor-icons/core/assets/regular/square.svg?raw';
import largeIcon from '@phosphor-icons/core/assets/regular/arrows-out.svg?raw';
import { type UIChoiceOption } from './controlElements';

/** The flight view choices in the settings menu, each with its icon. */
export const FlightViewMenuOptions = {
  camera: [
    { label: 'Tee', value: 'tee', icon: teeIcon },
    { label: 'Midpoint', value: 'midpoint', icon: midpointIcon },
    { label: 'Landing', value: 'landing', icon: landingIcon },
    { label: 'Side on', value: 'side', icon: sideIcon },
  ],
  size: [
    { label: 'Small', value: 'small', icon: smallIcon },
    { label: 'Medium', value: 'medium', icon: mediumIcon },
    { label: 'Large', value: 'large', icon: largeIcon },
  ],
} satisfies Record<string, UIChoiceOption[]>;
