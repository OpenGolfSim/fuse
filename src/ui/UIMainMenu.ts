import styles from '@/css/ui.module.css';
import { UIElementBase } from './UIElementBase';
import iconImage from '@/images/opengolfsim.svg';
import { UIDropDownMenu, type UIDropDownMenuItem } from './UIDropDownMenu';
import { app } from '..';

type UIMainMenuOptions = {
  /** Image for the menu button. Defaults to the OpenGolfSim logo. */
  iconUrl?: string;
  /** Inline CSS applied to the button image. */
  iconStyle?: string;
}
interface UIMainMenuEvents {
  /** Declared for hosts; Help calls `app.help()` directly. */
  help: () => void;
  /** Settings was chosen; open the game's settings panel. */
  settings: () => void;
  /** Debug Stats was chosen; toggle the stats overlay. */
  stats: () => void;
  /** Declared for hosts; Exit calls `app.exit()` directly. */
  exit: () => void;
}

/** Logo button with a dropdown of Settings, Debug Stats, Help and Exit. */
export class UIMainMenu extends UIElementBase<UIMainMenuEvents> {
  dropdown: UIDropDownMenu;
  link: Element;

  constructor(parent: string | Element, options: UIMainMenuOptions = {}) {
    super(parent);
    this.link = document.createElement('a');

    const image = document.createElement('img');
    image.src = options.iconUrl ?? iconImage;
    image.className = styles.mainMenuIcon;
    if (options.iconStyle) {
      image.style = options.iconStyle;
    }
    this.link.append(image);
    this.element.append(this.link);
    this.element.className = styles.mainMenu;

    const menuItems: UIDropDownMenuItem[] = [
      {
        label: 'Settings',
        id: 'settings',
        action: () => {
          // Games can open their own panel (e.g. UIGameSettings); the host still
          // gets the message when it owns the settings UI.
          this.emit('settings');
          if (app.appType !== 'web') app.settings();
        }
      },
      {
        label: 'Debug Stats',
        id: 'stats',
        action: () => this.emit('stats')
      },
      {
        label: 'Help',
        id: 'help',
        action: () => app.help()
      },
      {
        label: 'Exit',
        id: 'exit',
        action: () => app.exit()
      },
    ];

    this.dropdown = new UIDropDownMenu({
      anchor: this.link,
      placement: 'bottom-start',
      menuItems
    });
  }
}
