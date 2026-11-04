import { iconSlug } from 'shared';
import emptyFrameIcon from './assets/icons/Icon-Frame-Blue.jpg';

const API = `http://${window.location.hostname}:3001`;

// Every icon in the app resolves through this one convention: an explicit iconPath (a
// hand-authored bundled asset) always wins when present; otherwise it's storage/icons/<iconSlug
// (name)>/icon.jpg — whatever the admin "Create Icons" pipeline last generated for that name (see
// dungeon/icons.ts). A name with no generated icon yet just 404s and falls back to the empty frame.
/** Dock buttons that are another action by a different route — they share its icon rather than get their own. */
export const ICON_ALIASES: Record<string, string> = {
  'Dash (Bonus)': 'Dash',
  'Cunning Action: Dash': 'Dash',
  'Cunning Action: Disengage': 'Disengage',
  'Cunning Action: Hide': 'Hide',
  'Patient Defense (Focus)': 'Patient Defense',
  'Step of the Wind (Focus)': 'Step of the Wind',
  'Leave Wild Shape': 'Wild Shape',
  'Font of Magic: Points to Slot': 'Font of Magic: Slot to Points',
};

export function iconSrcFor(name: string, iconPath?: string): string {
  // Every cored wand ("Mimic Pseudopod Wand", "+1 Dragon Horn Wand") shares the one wand icon.
  const slug = / wand$/i.test(name) ? 'wand' : iconSlug(ICON_ALIASES[name] ?? name);
  return iconPath || `${API}/api/icons/${slug}/icon.jpg`;
}

interface Props {
  name: string;
  iconPath?: string;
  className?: string;
  alt?: string;
  title?: string;
}

export default function ItemIcon({ name, iconPath, className, alt = '', title }: Props) {
  return (
    <img
      src={iconSrcFor(name, iconPath)}
      alt={alt}
      title={title}
      className={className}
      onError={e => {
        e.currentTarget.onerror = null;
        e.currentTarget.src = emptyFrameIcon;
      }}
    />
  );
}
