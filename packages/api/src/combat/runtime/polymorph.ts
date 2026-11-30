// Polymorph (2024 PHB, 4th-level Transmutation): a creature into a Beast. Its stat block is swapped for the Beast's — AC, Speed,
// Str/Dex/Con, size and its one attack (shared WILD_SHAPE_FORMS); a creature loses its own actions and spells, a hero gets the
// Wild Shape sheet patch and can't cast. Temporary Hit Points equal to the Beast's HP; it ends when they're gone, or with the
// caster's concentration (PolymorphHook.forceEnd), and whatever temp HP is left vanishes.
import type { DamageContext, WildShapeForm } from 'shared';
import { WILD_SHAPE_FORMS, enterWildShapePatch, leaveWildShapePatch } from 'shared';
import { Hook, type HookProps } from '@/combat/stateEngine/Hook.ts';
import type { StateEngine } from '@/combat/stateEngine/StateEngine.ts';
import { campaignRoom, fightOf, io } from '@/state.ts';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { postChat } from '@/partyGroups.ts';
import { grantTempHpToPlayer } from '@/combat/runtime/damage.ts';
import type { Creature } from '@/domain/creature.ts';

type Own = Pick<Creature, 'ac' | 'speed' | 'stats' | 'attacks' | 'actions' | 'multiattack' | 'size' | 'reactionAttack'>;
/** A creature's own stat block while it wears a form — combat-scoped like the Creature itself. */
const own = new Map<string, Own>();

/** The Beast: for a foe the feeblest (fewest HP, no wings); for an ally the toughest its CR — or level — allows.
 * shortcut: the caster doesn't pick the Beast; add a form picker when a player wants a particular one. */
export function polymorphForm(ally: boolean, maxCr: number): WildShapeForm {
  const forms = Object.values(WILD_SHAPE_FORMS).filter(f => f.cr <= maxCr && (ally || !f.fly));
  return forms.reduce((a, b) => (ally ? b.hp > a.hp : b.hp < a.hp) ? b : a);
}

/** Into the form, held by a PolymorphHook of `source`. */
export async function polymorph(engine: StateEngine, ownerId: string, casterId: string, source: string): Promise<void> {
  const cid = engine.campaignId;
  const fight = fightOf(cid, ownerId);
  const p = fight?.findParticipant(ownerId);
  if (!fight || !p || p.isDead()) return;
  const ally = p.teamId === fight.findParticipant(casterId)?.teamId;
  const z = p.creature;
  if (z) {
    const f = polymorphForm(ally, z.cr);
    own.set(`${cid}:${ownerId}`, { ac: z.ac, speed: z.speed, stats: z.stats, attacks: z.attacks, actions: z.actions, multiattack: z.multiattack, size: z.size, reactionAttack: z.reactionAttack });
    Object.assign(z, { ac: f.ac, speed: f.speedFt, stats: { ...z.stats, str: f.str, dex: f.dex, con: f.con }, size: f.size, multiattack: 1, actions: [], reactionAttack: undefined,
      attacks: [{ name: `${f.name} ${f.attack.name}`, bonus: f.attack.bonus, damage: f.attack.dice, damageType: f.attack.damageType }] });
    z.tempHp = f.hp;
    say(cid, ownerId, `${p.name} becomes a ${f.name}.`);
  } else {
    const char = await getCharacter(cid, ownerId);
    if (!char) return;
    const f = polymorphForm(true, char.level ?? 1);
    await updateCharacter(cid, ownerId, c => ({ ...c, ...enterWildShapePatch(c, f.name, true) }));
    grantTempHpToPlayer(cid, p, f.hp);
    io.to(campaignRoom(cid)).emit('character:reward:update', { characterId: ownerId }); // the sheet refetches its swapped stats
    say(cid, ownerId, `${p.name} becomes a ${f.name}.`);
  }
  engine.register(new PolymorphHook({ id: `polymorph:${ownerId}`, ownerId, source, kind: 'polymorph', casterId }));
}

/** Its own shape back; the form's temp HP that's left goes. */
async function unpolymorph(cid: string, id: string): Promise<void> {
  const p = fightOf(cid, id)?.findParticipant(id);
  const key = `${cid}:${id}`;
  const saved = own.get(key);
  if (p?.creature && saved) {
    Object.assign(p.creature, saved);
    p.creature.tempHp = 0;
    own.delete(key);
  }
  if (p?.isPlayer || !p) {
    const char = await getCharacter(cid, id);
    if (!char?.wildShape) return;
    await updateCharacter(cid, id, c => ({ ...leaveWildShapePatch(c), tempHp: 0 }));
    if (p) { p.tempHp = 0; grantTempHpToPlayer(cid, p, 0); }
    io.to(campaignRoom(cid)).emit('character:reward:update', { characterId: id });
  }
  if (p) say(cid, id, `${p.name} returns to its own shape.`);
}

const say = (cid: string, id: string, text: string) => void postChat(cid, { text, senderName: 'System', timestamp: Date.now() }, [id]);

/** Holds the form: once a hit leaves no temp HP, the spell ends on it. `kind` 'polymorph' is what the cast gate asks. */
export class PolymorphHook extends Hook<'afterDamage'> {
  readonly stage = 'afterDamage' as const;
  readonly casterId: string;
  constructor(props: HookProps & { casterId: string }) {
    super(props);
    this.casterId = props.casterId;
  }
  matches(ctx: DamageContext): boolean { return ctx.targetId === this.ownerId && ctx.amount > 0; }
  async apply(_ctx: DamageContext, engine: StateEngine): Promise<void> {
    const p = fightOf(engine.campaignId, this.ownerId)?.findParticipant(this.ownerId);
    if (!p || (p.creature ? p.creature.tempHp : p.tempHp) > 0) return;
    const { endSpellEarly } = await import('@/combat/runtime/spellEnd.ts'); // lazy: spellEnd reaches concentration, which reaches here
    await endSpellEarly(engine.campaignId, this);
  }
  async forceEnd(engine: StateEngine): Promise<void> {
    engine.unregister(this.id);
    await unpolymorph(engine.campaignId, this.ownerId);
  }
}
