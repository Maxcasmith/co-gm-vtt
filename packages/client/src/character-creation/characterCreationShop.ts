import { Shop, SRD_WEAPONS, Weapon, Shield, LeatherArmour, PotionOfHealing, Arrow, Bolt, SlingBullet, Needle, FirearmBullet, ScaleMail, ChainMail, Torch, HealersKit, Lockpick, TrapDisarmKit, Orb, Wand, CORED_WANDS, WandCase, Crystal, Rod, Staff, HolySymbol, DruidicFocus, Lute } from 'shared';

export const CHARACTER_CREATION_SHOP = new Shop({ buybackPercent: 100 });
[
  ...Object.values(SRD_WEAPONS).map(w => new Weapon(w)),
  new Shield(), new LeatherArmour(), new PotionOfHealing(),
  new Arrow(), new Bolt(), new SlingBullet(), new Needle(), new FirearmBullet(), new ScaleMail(), new ChainMail(),
  new Torch(), new HealersKit(), new Lockpick(), new TrapDisarmKit(),
  new Orb(), new Wand(), ...CORED_WANDS, new WandCase(), new Crystal(), new Rod(), new Staff(), new HolySymbol(), new DruidicFocus(), new Lute(),
].forEach(item => CHARACTER_CREATION_SHOP.addItem(item));
