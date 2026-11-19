import { iconSlug } from 'shared';
import emptyFrameIcon from './assets/icons/Icon-Frame-Blue.jpg';
import { Tooltip } from './components/Tooltip/Tooltip.tsx';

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
  return iconPath || `${API}/api/icons/${iconSlug(ICON_ALIASES[name] ?? name)}/icon.jpg`;
}

/** The shared icon a wand ("Mimic Pseudopod Wand") or shield ("Strapped Round Shield", "Buckler") shows when it has none of
 * its own — before the empty frame. */
export function genericIconFor(name: string): string | undefined {
  const kind = /\bwand$/i.test(name) ? 'wand' : /\b(shield|buckler)\b/i.test(name) ? 'shield' : undefined;
  return kind && `${API}/api/icons/${kind}/icon.jpg`;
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
    <Tooltip text={title}><img
      src={iconSrcFor(name, iconPath)}
      alt={alt}
      className={className}
      onError={e => {
        // Its own icon missing: a wand or shield tries the shared one, then the empty frame.
        const generic = genericIconFor(name);
        const img = e.currentTarget;
        if (generic && img.src !== generic) { img.src = generic; return; }
        img.onerror = null;
        img.src = emptyFrameIcon;
      }}
    /></Tooltip>
  );
}
