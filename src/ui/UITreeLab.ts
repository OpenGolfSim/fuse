import controls from '@/css/controls.module.css';
import styles from '@/css/treeLab.module.css';
import type { TreeCollisionSettings } from '@/physics/treeCollision';
import { DefaultTreeCollisionSettings } from '@/physics/treeCollision';
import type { GameSettings } from '@/settings';
import closeIcon from '@phosphor-icons/core/assets/regular/x.svg?raw';
import replayIcon from '@phosphor-icons/core/assets/regular/arrow-counter-clockwise.svg?raw';
import seedIcon from '@phosphor-icons/core/assets/regular/shuffle.svg?raw';
import resetIcon from '@phosphor-icons/core/assets/regular/eraser.svg?raw';
import { createButton, createLabelRow, createText } from './controlElements';
import { UIElementBase } from './UIElementBase';
import { stepFormat, UISlider } from './UISlider';

/** The preset shot: mph, degrees, metres to the tree and the random seed. */
export type TreeLabShot = { speed: number, launch: number, distance: number, seed: number };

/** What the last shot did. */
export type TreeLabResult = { leaves: number, branches: number, wood: number, carry: number, total: number };

type CollisionKey = Exclude<keyof TreeCollisionSettings, 'isTreeCollision'>;

const SETTING_SLIDERS: [CollisionKey, string, number, number, number, string][] = [
  ['leafHitChance', 'Leaf hit chance', 0, 100, 5, '%'],
  ['leafSpeedLoss', 'Speed lost per leaf', 0, 30, 1, '%'],
  ['leafScatter', 'Deflection per leaf', 0, 30, 1, '°'],
  ['leafSpinLoss', 'Spin lost per leaf', 0, 50, 2, '%'],
  ['leafSpinScatter', 'Random spin per leaf', 0, 2000, 100, 'rpm'],
  ['leafKickChance', 'Hidden branch chance', 0, 30, 1, '%'],
  ['leafKickAngle', 'Hidden branch kick', 0, 90, 5, '°'],
  ['trunkBounce', 'Trunk bounce', 0, 90, 5, '%'],
  ['trunkSpeedKept', 'Trunk slide speed kept', 0, 100, 5, '%'],
];

const SHOT_SLIDERS: [Exclude<keyof TreeLabShot, 'seed'>, string, number, number, number, string][] = [
  ['speed', 'Ball speed', 30, 150, 1, 'mph'],
  ['launch', 'Launch angle', 5, 40, 1, '°'],
  ['distance', 'Distance to tree', 8, 45, 1, 'm'],
];

interface UITreeLabEvents {
  shot: (shot: TreeLabShot) => void;
  replay: () => void;
  close: () => void;
}

/** The tree lab's side panel: the preset shot, the collision values and what the last shot did. */
export class UITreeLab extends UIElementBase<UITreeLabEvents> {
  #shot: TreeLabShot;
  #result: HTMLElement;
  #seed: HTMLElement;
  #sliders = new Map<CollisionKey, UISlider>();
  #settings: GameSettings;
  #handleChange = () => {
    for (const [key, slider] of this.#sliders) slider.value = this.#settings.values[key];
  };

  constructor(parent: string | Element, options: { settings: GameSettings, shot: TreeLabShot }) {
    super(parent);
    this.#settings = options.settings;
    this.#shot = { ...options.shot };
    this.element.className = `${controls.panel} ${styles.panel}`;
    this.element.setAttribute('role', 'dialog');
    this.element.setAttribute('aria-label', 'Tree lab');

    const body = document.createElement('div');
    body.className = `${controls.panelBody} ${controls.scrollArea}`;

    this.#result = createText(controls.caption, '');
    this.#seed = createText(controls.caption, `Seed ${this.#shot.seed}`);
    body.append(this.#result);

    const addSlider = (label: string, id: string, min: number, max: number, step: number, unit: string, value: number) => {
      const row = createLabelRow(label, `tree-lab-label-${id}`);
      const slider = new UISlider(row, {
        min, max, step, value, format: stepFormat(step, unit), labelledBy: `tree-lab-label-${id}`,
      });
      body.append(row);
      return slider;
    };

    for (const [key, label, min, max, step, unit] of SHOT_SLIDERS) {
      addSlider(label, key, min, max, step, unit, this.#shot[key]).on('change', (value) => {
        this.#shot[key] = value;
        this.emit('shot', { ...this.#shot });
      });
    }
    for (const [key, label, min, max, step, unit] of SETTING_SLIDERS) {
      const slider = addSlider(label, key, min, max, step, unit, this.#settings.values[key]);
      slider.on('change', value => this.#settings.set(key, value));
      this.#sliders.set(key, slider);
    }
    body.append(this.#seed);

    const footer = document.createElement('div');
    footer.className = controls.footer;
    footer.append(
      this.#iconButton('Defaults', resetIcon, () => {
        for (const [key] of SETTING_SLIDERS) this.#settings.set(key, DefaultTreeCollisionSettings[key]);
      }),
      this.#iconButton('New seed', seedIcon, () => {
        this.#shot.seed = 1 + Math.floor(Math.random() * 999);
        this.#seed.textContent = `Seed ${this.#shot.seed}`;
        this.emit('shot', { ...this.#shot });
      }),
      this.#iconButton('Replay', replayIcon, () => this.emit('replay')),
      this.#iconButton('Close', closeIcon, () => this.emit('close')),
    );
    this.element.append(body, footer);
    this.#settings.on('change', this.#handleChange);
  }

  showResult({ leaves, branches, wood, carry, total }: TreeLabResult) {
    const text = `Leaves ${leaves} · Hidden branches ${branches} · Wood ${wood} · Carry ${carry.toFixed(1)} m · Total ${total.toFixed(1)} m`;
    if (this.#result.textContent !== text) this.#result.textContent = text;
  }

  destroy() {
    this.#settings.off('change', this.#handleChange);
    this.element.remove();
  }

  #iconButton(label: string, icon: string, action: () => void) {
    const button = createButton(label, action);
    const image = createText(styles.icon, '', 'span');
    image.innerHTML = icon;
    image.setAttribute('aria-hidden', 'true');
    button.prepend(image);
    return button;
  }
}
