import landingIcon from '@phosphor-icons/core/assets/regular/airplane-landing.svg?raw';
import restIcon from '@phosphor-icons/core/assets/regular/stop-circle.svg?raw';
import { type UIChoiceOption } from './controlElements';

/** The follow camera choices in the settings menu, each with its icon. */
export const FollowMenuOptions = {
  stop: [
    { label: 'At landing', value: 'landing', icon: landingIcon },
    { label: 'Ball at rest', value: 'rest', icon: restIcon },
  ],
} satisfies Record<string, UIChoiceOption[]>;
