import solidIcon from '@phosphor-icons/core/assets/regular/minus.svg?raw';
import dashedIcon from '@phosphor-icons/core/assets/regular/dots-three-outline.svg?raw';
import dottedIcon from '@phosphor-icons/core/assets/regular/dots-six.svg?raw';
import oneIcon from '@phosphor-icons/core/assets/regular/drop.svg?raw';
import blendIcon from '@phosphor-icons/core/assets/regular/gradient.svg?raw';
import heightIcon from '@phosphor-icons/core/assets/regular/arrows-vertical.svg?raw';
import swatchIcon from '@phosphor-icons/core/assets/fill/circle-fill.svg?raw';
import autoIcon from '@phosphor-icons/core/assets/regular/magic-wand.svg?raw';
import shotIcon from '@phosphor-icons/core/assets/regular/golf.svg?raw';
import resetIcon from '@phosphor-icons/core/assets/regular/arrows-clockwise.svg?raw';
import clubIcon from '@phosphor-icons/core/assets/regular/stack.svg?raw';
import { TrailColors } from '@/objects/ballTrail';
import { type UIChoiceOption } from './controlElements';

const swatches: UIChoiceOption[] = TrailColors.map(color => ({
  label: color[0].toUpperCase() + color.slice(1),
  value: color,
  icon: swatchIcon,
  iconColor: `var(--trail-color-${color})`,
}));

/** The ball trail choices in the settings menu, each with its icon. */
export const TrailMenuOptions = {
  pattern: [
    { label: 'Solid', value: 'solid', icon: solidIcon },
    { label: 'Dashed', value: 'dashed', icon: dashedIcon },
    { label: 'Dotted', value: 'dotted', icon: dottedIcon },
  ],
  colorMode: [
    { label: 'One', value: 'solid', icon: oneIcon },
    { label: 'Blend', value: 'gradient', icon: blendIcon },
    { label: 'Height', value: 'height', icon: heightIcon },
  ],
  color: swatches,
  clear: [
    { label: 'Game', value: 'auto', icon: autoIcon },
    { label: 'Next shot', value: 'shot', icon: shotIcon },
    { label: 'Ball reset', value: 'reset', icon: resetIcon },
    { label: 'Club change', value: 'club', icon: clubIcon },
  ],
} satisfies Record<string, UIChoiceOption[]>;
