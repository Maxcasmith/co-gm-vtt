// The shop item card and its stat chips — shared by the character-creation shop (character-creation/ShopTab.tsx) and the
// in-game shop overlay (shop/ShopOverlay.tsx).
import type { HTMLAttributes, ReactNode } from 'react';
import type { Armor, Item, Weapon, WeaponMastery } from 'shared';
import { WEAPON_MASTERIES, WEAPON_PROPERTIES, isArmor, isWeapon, weaponPropertyLabels } from 'shared';
import ItemIcon from '../ItemIcon.tsx';
import { Tooltip } from '../components/Tooltip/Tooltip.tsx';

export const CATEGORY_LABELS: Record<string, string> = {
  weapon: 'Weapons',
  armor: 'Armor',
  ammunition: 'Ammunition',
  consumable: 'Consumables',
  gear: 'Gear & Foci',
};
export const CATEGORY_ORDER = ['weapon', 'armor', 'ammunition', 'consumable', 'gear'];
export const categoryOf = (item: Item) =>
  item.spellcastingFocus ? 'gear' : item.type && item.type in CATEGORY_LABELS ? item.type : 'consumable';

// Same rule the attack roll uses (socketHandlers/combat.ts): ranged is Dex, finesse takes the higher, the rest Str.
const attackAbility = (w: Weapon) =>
  w.range > 10 ? { label: 'DEX', hint: 'Ranged: attacks and damage use Dexterity' }
  : w.isFinesse ? { label: 'STR or DEX', hint: 'Finesse: attacks and damage use Strength or Dexterity, whichever is higher' }
  : { label: 'STR', hint: 'Melee: attacks and damage use Strength' };

const armorClass = (a: Armor) =>
  a.isShield ? { label: `+${a.acBonus} AC`, hint: `Held in your off hand, adds ${a.acBonus} to your Armor Class` }
  : a.armorType === 'light' ? { label: `AC ${a.acBonus} + DEX`, hint: `Your Armor Class is ${a.acBonus} plus your full Dexterity modifier` }
  : a.armorType === 'medium' ? { label: `AC ${a.acBonus} + DEX (max 2)`, hint: `Your Armor Class is ${a.acBonus} plus your Dexterity modifier, counting at most +2` }
  : { label: `AC ${a.acBonus}`, hint: `Your Armor Class is a flat ${a.acBonus}; Dexterity doesn't add to it` };

// Weapon properties shown as a letter badge beside the name instead of a tag.
const BADGE_PROPERTIES = ['finesse', 'light', 'versatile', 'reach'];

// 2024 PHB Armor Training: untrained armor gives Disadvantage on Str/Dex D20 Tests and blocks spellcasting; an untrained Shield gives no AC.
const untrainedArmor = (a: Armor) => a.isShield
  ? "Without Shield training you don't gain its AC bonus."
  : "Without this training you have Disadvantage on any D20 Test using Strength or Dexterity, and can't cast spells.";

/** What being proficient with this item does for you — the (P) badge's tooltip. */
const proficiencyHint = (item: Item) => isWeapon(item)
  ? `Proficient: you add your Proficiency Bonus to attack rolls with it. Anyone can wield a weapon, but without proficiency the bonus is left off.`
  : `Proficient: you're trained to ${isArmor(item) && item.isShield ? 'use' : 'wear'} it. ${isArmor(item) ? untrainedArmor(item) : ''}`;

export function ItemStats({ item }: { item: Item }) {
  if (isWeapon(item)) {
    const ability = attackAbility(item);
    const martial = item.properties.includes('martial');
    return (
      <div className="shop-item-stats">
        <Tooltip as="span" text={`On a hit: ${item.damage === '1d1' ? '1' : item.damage} ${item.damageType} damage, plus your ${ability.label} modifier`} className="shop-stat shop-stat--damage">{item.damage === '1d1' ? '1' : item.damage} {item.damageType}</Tooltip>
        <Tooltip as="span" text={ability.hint} className="shop-stat shop-stat--ability">{ability.label}</Tooltip>
        <Tooltip as="span" text={`You add your Proficiency Bonus to attacks only if you're proficient with ${martial ? 'Martial' : 'Simple'} weapons`} className="shop-stat">{martial ? 'Martial' : 'Simple'}</Tooltip>
        {weaponPropertyLabels(item).filter(p => !BADGE_PROPERTIES.includes(p.property)).map(p => <Tooltip as="span" text={WEAPON_PROPERTIES[p.property]} key={p.property} className="shop-stat shop-stat--tag">{p.label}</Tooltip>)}
        {item.mastery && <Tooltip as="span" text={`${WEAPON_MASTERIES[item.mastery as WeaponMastery] ?? ''} Only if you picked this weapon for Weapon Mastery.`} className="shop-stat shop-stat--tag">Mastery: {item.mastery}</Tooltip>}
      </div>
    );
  }
  if (isArmor(item)) {
    const ac = armorClass(item);
    return (
      <div className="shop-item-stats">
        <Tooltip as="span" text={ac.hint} className="shop-stat shop-stat--damage">{ac.label}</Tooltip>
        <Tooltip as="span" text={`Needs ${item.isShield ? 'Shield' : `${item.armorType} armor`} training. ${untrainedArmor(item)}`} className="shop-stat">{item.isShield ? 'Shield' : `${item.armorType.charAt(0).toUpperCase()}${item.armorType.slice(1)} armor`}</Tooltip>
      </div>
    );
  }
  return <p className="shop-item-desc">{item.description}</p>;
}

/** One item card — shop stock and inventory share it; `children` is the right-hand price/actions column. */
export function ShopItemCard({ item, proficient, children, className, ...rest }: { item: Item; proficient: boolean; children: ReactNode } & HTMLAttributes<HTMLDivElement>) {
  const showProf = proficient && (isWeapon(item) || isArmor(item));
  return (
    <Tooltip as="div" text={item.description} {...rest} className={`shop-item ${className ?? ''}`}>
      <ItemIcon className="shop-item-icon" name={item.name} iconPath={item.iconPath} />
      <div className="shop-item-info">
        <p className="shop-item-name">
          {item.name}
          {showProf && <Tooltip as="span" text={proficiencyHint(item)} className="shop-item-badge">P</Tooltip>}
          {isWeapon(item) && weaponPropertyLabels(item).filter(p => BADGE_PROPERTIES.includes(p.property)).map(p => (
            <Tooltip as="span" text={`${p.label.charAt(0).toUpperCase()}${p.label.slice(1)}: ${WEAPON_PROPERTIES[p.property]}`} key={p.property} className={`shop-item-badge shop-item-badge--${p.property}`}>{p.label.charAt(0).toUpperCase()}</Tooltip>
          ))}
        </p>
        <ItemStats item={item} />
      </div>
      <div className="shop-item-right">{children}</div>
    </Tooltip>
  );
}
