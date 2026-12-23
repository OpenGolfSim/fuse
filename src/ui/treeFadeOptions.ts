import offIcon from '@phosphor-icons/core/assets/regular/x.svg?raw';
import fadeIcon from '@phosphor-icons/core/assets/regular/circle-half.svg?raw';
import hideIcon from '@phosphor-icons/core/assets/regular/eye-slash.svg?raw';
import { type UIChoiceOption } from './controlElements';

/** The blocking-tree choices in the settings menu, each with its icon. */
export const TreeFadeMenuOptions = {
  mode: [
    { label: 'Off', value: 'off', icon: offIcon },
    { label: 'Fade', value: 'fade', icon: fadeIcon },
    { label: 'Hide', value: 'hide', icon: hideIcon },
  ],
} satisfies Record<string, UIChoiceOption[]>;
