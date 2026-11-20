import type { EnemySkill } from 'shared';
import { classLevel, enemyMoveId, enemyMoveSummary, enemySkillSlots, hasEnemySkill, learnEnemySkill, learnableMoves, studyBonus, studyChance, studyDc } from 'shared';
import { getCharacter, updateCharacter } from '../storage.ts';
import { fightOf, getStateEngine } from '../state.ts';
import { huntersMarkOwners, seenMoveKey } from '../combat/runtime/huntersMark.ts';
import { postChat } from '../partyGroups.ts';
import { withModifiers } from '../combat/dice.ts';
import { emitCombatRoll, rollCheck } from '../combat/runtime/rolls.ts';
import { runRoll } from '../combat/runtime/rollPipeline.ts';
import { trySpendAction } from './combatHelpers.ts';
import type { JoinContext } from './context.ts';

/** A Study that succeeded with every slot full, waiting on combat:study:keep — per campaign and character. */
const pending = new Map<string, EnemySkill>();

// Homebrew Hunter Hunter's Echo (shared rules/enemySkill.ts). The Study action on a creature lists the moves it has used this
// fight under their Hunter's Mark (Creature.usedMoves, per Hunter; the mark must still be on it) with their DC and chance; picking one spends the Action and rolls d20 + Int + half the Ranger
// level. A success learns it into a slot — or, every slot full, asks which learned move gives way.
export function registerEnemySkillHandlers(ctx: JoinContext): void {
  const { socket, campaignId: cid, charId } = ctx;

  /** The studied creature, in the studier's own fight. */
  const studied = (targetId: string) => fightOf(cid, charId)?.findParticipant(targetId)?.creature;

  socket.on('combat:study:open', ({ targetId }) => {
    void (async () => {
      const char = await getCharacter(cid, charId);
      const creature = studied(targetId);
      if (!char || !creature || !hasEnemySkill(char)) return;
      if (!huntersMarkOwners(cid, targetId).includes(charId)) return void socket.emit('combat:attack:blocked', { reason: `Hunter's Echo: ${creature.name} needs your Hunter's Mark on it to be studied` });
      const known = char.enemySkills ?? [];
      const bonus = studyBonus(char);
      const moves = learnableMoves(creature).filter(m => creature.usedMoves.has(seenMoveKey(charId, enemyMoveId(m)))).map(m => {
        const dc = studyDc(creature.cr, m, char.level ?? 1);
        return { id: enemyMoveId(m), name: m.name, summary: enemyMoveSummary(m), dc, chance: studyChance(dc, bonus), known: known.some(k => k.id === enemyMoveId(m) && k.from === creature.name) };
      });
      socket.emit('combat:study:moves', { targetId, targetName: creature.name, moves, slots: enemySkillSlots(char), known });
    })();
  });

  socket.on('combat:study:learn', ({ targetId, moveId }) => {
    void (async () => {
      const char = await getCharacter(cid, charId);
      const creature = studied(targetId);
      if (!char || !creature || !hasEnemySkill(char) || !huntersMarkOwners(cid, targetId).includes(charId)) return;
      const move = learnableMoves(creature).find(m => enemyMoveId(m) === moveId && creature.usedMoves.has(seenMoveKey(charId, moveId)));
      if (!move) return;
      const known = char.enemySkills ?? [];
      if (known.some(k => k.id === moveId && k.from === creature.name)) return;
      if (!trySpendAction(cid, charId, 'action')) return;

      const dc = studyDc(creature.cr, move, char.level ?? 1);
      const half = Math.floor(classLevel(char, 'Ranger') / 2);
      const label = `Study: ${creature.name}'s ${move.name}`;
      // An Intelligence check (Guidance, Bless and the like still apply) with half the Ranger level on top.
      const { breakdown } = await runRoll(cid, { rollerId: charId, rollerName: char.name, kind: 'check', label, ability: 'int', dcs: [dc] }, () => {
        const b = rollCheck(getStateEngine(cid), charId, char.stats, char, char, 'int');
        return half ? withModifiers(b, [...b.modifiers, { label: 'Half Ranger level', value: half }]) : b;
      });
      const success = breakdown.total >= dc;
      emitCombatRoll(cid, charId, { actorName: char.name, label, dc, success, breakdown });
      if (!success) {
        void postChat(cid, { text: `${char.name} studies the ${creature.name}'s ${move.name} but can't make sense of it yet.`, senderName: 'System', timestamp: Date.now() }, 'all');
        return;
      }
      const skill: EnemySkill = { id: moveId, name: move.name, from: creature.name, cr: creature.cr, move };
      const next = learnEnemySkill(known, skill, enemySkillSlots(char));
      if (!next) {
        pending.set(`${cid}/${charId}`, skill);
        socket.emit('combat:study:full', { skill, known });
        return;
      }
      await updateCharacter(cid, charId, c => ({ ...c, enemySkills: next }));
      socket.emit('character:reward:update', { characterId: charId }); // the sheet, dock and Favored Enemy picker refetch
      void postChat(cid, { text: `${char.name} learns the ${creature.name}'s ${move.name}.`, senderName: 'System', timestamp: Date.now() }, 'all');
    })();
  });

  socket.on('combat:study:keep', ({ replaceId }) => {
    void (async () => {
      const key = `${cid}/${charId}`;
      const skill = pending.get(key);
      pending.delete(key);
      const char = await getCharacter(cid, charId);
      if (!skill || !char) return;
      if (replaceId === null) {
        void postChat(cid, { text: `${char.name} lets the ${skill.from}'s ${skill.name} go.`, senderName: 'System', timestamp: Date.now() }, [charId]);
        return;
      }
      const gone = (char.enemySkills ?? []).find(k => k.id === replaceId);
      const next = learnEnemySkill(char.enemySkills ?? [], skill, enemySkillSlots(char), replaceId);
      if (!next) return;
      await updateCharacter(cid, charId, c => ({ ...c, enemySkills: next }));
      socket.emit('character:reward:update', { characterId: charId }); // the sheet, dock and Favored Enemy picker refetch
      void postChat(cid, { text: `${char.name} learns the ${skill.from}'s ${skill.name}${gone ? `, forgetting ${gone.name}` : ''}.`, senderName: 'System', timestamp: Date.now() }, 'all');
    })();
  });
}
