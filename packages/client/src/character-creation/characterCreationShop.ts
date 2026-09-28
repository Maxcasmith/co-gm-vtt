import { Shop, Longsword, Shield, Handaxe, LeatherArmour, PotionOfHealing, Shortbow, Arrow, Whip, ScaleMail, ChainMail, Dagger, Warhammer, Torch, HealersKit, Lockpick, TrapDisarmKit, Greataxe, Orb, Wand, Crystal, Rod, HolySymbol, DruidicFocus, Lute } from 'shared';

export const CHARACTER_CREATION_SHOP = new Shop({ buybackPercent: 100 });
[
  new Longsword(), new Shield(), new Handaxe(), new LeatherArmour(), new PotionOfHealing(),
  new Shortbow(), new Arrow(), new Whip(), new ScaleMail(), new ChainMail(), new Dagger(),
  new Warhammer(), new Torch(), new HealersKit(), new Lockpick(), new TrapDisarmKit(), new Greataxe(),
  new Orb(), new Wand(), new Crystal(), new Rod(), new HolySymbol(), new DruidicFocus(), new Lute(),
].forEach(item => CHARACTER_CREATION_SHOP.addItem(item));
