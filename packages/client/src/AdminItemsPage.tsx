import { useState } from 'react';
import { ABILITY_DEFS, SPELL_MATERIALS, TRADES, tradeGoods } from 'shared';
import { Button } from './components/Button/Button.tsx';
import AdminPageShell from './AdminPageShell.tsx';
import { ICON_ALIASES, iconSrcFor } from './ItemIcon.tsx';
import emptyFrameIcon from './assets/icons/Icon-Frame-Blue.jpg';
import { CHARACTER_CREATION_SHOP } from './character-creation/characterCreationShop.ts';
import CreateIconsModal, { type IconCandidate } from './CreateIconsModal.tsx';
import ItemDetailSidebar, { type DetailSubject } from './ItemDetailSidebar.tsx';
import ShopBrowser from './shop/ShopBrowser.tsx';
import { Tooltip } from './components/Tooltip/Tooltip.tsx';

// Same resolution ItemIcon uses everywhere else, plus the red "still needs an icon" audit
// highlight this admin view wants — tracked locally since ItemIcon itself is stateless. A freshly
// generated icon just starts resolving on the next mount (see `key={refreshKey}` at the call sites).
function IconCell({ name, iconPath, onClick }: { name: string; iconPath?: string; onClick: () => void }) {
  const [broken, setBroken] = useState(false);
  return (
    <div
      className={`item-cell${(iconPath || !broken) ? '' : ' item-cell--no-icon'}`}
      onClick={onClick}
      role="button"
      tabIndex={0}
      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') onClick(); }}
    >
      <img
        src={iconSrcFor(name, iconPath)}
        alt=""
        className="item-cell-icon"
        onError={e => { setBroken(true); e.currentTarget.onerror = null; e.currentTarget.src = emptyFrameIcon; }}
      />
      <Tooltip as="span" text={name} className="item-cell-name">{name}</Tooltip>
    </div>
  );
}

interface Props {
  adminToken: string;
  onHome: () => void;
}

// Combat-dock buttons that aren't ABILITY_DEFS entries but still show an icon.
const DOCK_ONLY_ICONS = [
  { name: 'Dash', description: 'Dash, a standard combat action icon.' },
  { name: 'Disengage', description: 'Disengage, a standard combat action icon.' },
  { name: 'Dodge', description: 'Dodge, a standard combat action icon.' },
  { name: 'Hide', description: 'Hide, a standard combat action icon.' },
  { name: 'Study', description: 'Study, a combat action icon: closely examining a creature to learn its weaknesses.' },
  { name: 'Grapple', description: 'Grapple, an unarmed combat action icon: seizing and holding a creature.' },
  { name: 'Shove', description: 'Shove, an unarmed combat action icon: pushing a creature away or knocking it prone.' },
  { name: 'Release', description: 'Release, a combat action icon: letting go of a grappled creature.' },
  { name: 'Stand Up', description: 'Stand Up, a combat movement icon: rising from prone.' },
  { name: 'Extinguish', description: 'Extinguish, a combat action icon: rolling on the ground to put out flames.' },
  { name: 'Escape', description: 'Escape, a combat action icon: breaking free of bonds or restraints.' },
  { name: 'Jump', description: 'Jump, a combat movement icon.' },
  { name: 'Heroic Inspiration', description: 'Heroic Inspiration, a combat icon: a spark of heroic resolve, a second chance at a failed roll.' },
  { name: "Hunter's Mark", description: "Hunter's Mark, a Ranger spell icon: marking prey for the hunt." },
  { name: 'Breath Weapon', description: 'Breath Weapon, a Dragonborn species combat ability icon.' },
  { name: 'Pact Weapon', description: 'Pact Weapon, a Warlock Pact of the Blade combat ability icon.' },
  { name: 'Familiar Attack', description: 'Familiar Attack, a Warlock Pact of the Chain combat ability icon.' },
];

// Every item a shop can sell: the character-creation shop plus every trade's goods, every spell material included
// (the same stock the Test Battle shop shows, api shops/state.ts). One cell per item id.
const ALL_ITEMS = [...new Map([...CHARACTER_CREATION_SHOP.items, ...tradeGoods(TRADES, Object.keys(SPELL_MATERIALS))].map(i => [i.id, i])).values()];

export default function AdminItemsPage({ adminToken, onHome }: Props) {
  const [createIconsOpen, setCreateIconsOpen] = useState(false);
  const [iconsRefreshKey, setIconsRefreshKey] = useState(0);
  const [detailSubject, setDetailSubject] = useState<DetailSubject | null>(null);

  const iconCandidates: IconCandidate[] = [
    ...ALL_ITEMS.filter(item => !item.iconPath).map(item => ({ name: item.name, description: item.description })),
    ...Object.values(ABILITY_DEFS).map(ability => ({ name: ability.label, description: `${ability.label}, a ${ability.class ? `${ability.class} class` : `${ability.species} species`} combat ability icon.` })),
    ...DOCK_ONLY_ICONS,
  ].filter(c => !ICON_ALIASES[c.name]);

  return (
    <>
    <AdminPageShell title="Items" onHome={onHome}>
      <div className="admin-modules-header">
        <h2 className="admin-section-title"><span className="admin-section-sigil" aria-hidden="true">🎒</span>Items</h2>
        <Button onClick={() => setCreateIconsOpen(true)}>Create Icons</Button>
      </div>

      <ShopBrowser
        entries={ALL_ITEMS}
        itemOf={item => item}
        listClassName="item-grid"
        render={item => (
          <IconCell
            key={`${item.id}-${iconsRefreshKey}`}
            name={item.name}
            iconPath={item.iconPath}
            onClick={() => setDetailSubject({ name: item.name, description: item.description, iconPath: item.iconPath, raw: item as unknown as Record<string, unknown> })}
          />
        )}
      />

      <div className="admin-modules-header">
        <h2 className="admin-section-title"><span className="admin-section-sigil" aria-hidden="true">✨</span>Combat Abilities</h2>
      </div>

      <div className="item-grid" key={`abilities-${iconsRefreshKey}`}>
        {Object.values(ABILITY_DEFS).map(ability => (
          <IconCell
            key={ability.key}
            name={ability.label}
            onClick={() => setDetailSubject({ name: ability.label, description: `${ability.label}, a ${ability.class ? `${ability.class} class` : `${ability.species} species`} combat ability icon.`, raw: ability as unknown as Record<string, unknown> })}
          />
        ))}
        {DOCK_ONLY_ICONS.map(icon => (
          <IconCell key={icon.name} name={icon.name} onClick={() => setDetailSubject({ ...icon, raw: icon })} />
        ))}
      </div>
    </AdminPageShell>

    <CreateIconsModal
      open={createIconsOpen}
      adminToken={adminToken}
      candidates={iconCandidates}
      onClose={() => setCreateIconsOpen(false)}
      onGenerated={() => setIconsRefreshKey(k => k + 1)}
    />

    <ItemDetailSidebar
      subject={detailSubject}
      adminToken={adminToken}
      onClose={() => setDetailSubject(null)}
      onIconChanged={() => setIconsRefreshKey(k => k + 1)}
    />
    </>
  );
}
