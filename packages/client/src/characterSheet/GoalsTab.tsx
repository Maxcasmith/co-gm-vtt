import { useState } from "react";
import { isGoalLocked, type Character, type Goal, type GoalTier } from "shared";
import { Button } from "../components/Button/Button.tsx";
import { Select } from "../components/Select/Select.tsx";
import { Textarea } from "../components/Textarea/Textarea.tsx";
import { dispatch } from "../events.ts";

const TIER_LABEL: Record<GoalTier, string> = {
  short: "Short Term",
  mid: "Mid Term",
  long: "Long Term",
};

interface DraftGoal {
  id?: string;
  tier: GoalTier;
  description: string;
}

function toDraft(goal: Goal): DraftGoal {
  return { id: goal.id, tier: goal.tier, description: goal.description };
}

const NEW_DRAFT: DraftGoal = { tier: "short", description: "" };

export function GoalsTab({ character, goals }: { character: Character; goals: Goal[] }) {
  const [drafts, setDrafts] = useState<Record<string, DraftGoal>>({});
  const [adding, setAdding] = useState<DraftGoal | null>(null);

  function draftFor(goal: Goal): DraftGoal {
    return drafts[goal.id] ?? toDraft(goal);
  }

  function updateDraft(goalId: string, base: DraftGoal, patch: Partial<DraftGoal>) {
    setDrafts((prev) => ({ ...prev, [goalId]: { ...base, ...patch } }));
  }

  function discardDraft(goalId: string) {
    setDrafts((prev) => { const next = { ...prev }; delete next[goalId]; return next; });
  }

  function save(draft: DraftGoal, isNew: boolean) {
    if (!draft.description.trim()) return;
    if (!isNew) {
      const goal = goals.find((goal) => goal.id === draft.id);
      if (!goal || isGoalLocked(goal) || !drafts[goal.id]) return;
    }
    dispatch("vtt:goal:save", {
      characterId: character.id,
      id: draft.id,
      tier: draft.tier,
      description: draft.description.trim(),
    });
    if (isNew) setAdding(null);
    else if (draft.id) discardDraft(draft.id);
  }

  return (
    <div className="sheet-goals">
      {goals.length === 0 && !adding && (
        <div className="sheet-empty">
          <p className="sheet-empty-title">No goals yet</p>
          <p className="sheet-empty-hint">
            A good goal is concrete enough for the VDM to build a quest from it — "I want to break
            into the thieves' den to steal back my ancestral weapon", not "I want to be stronger".
          </p>
        </div>
      )}

      <div className="sheet-goals-list">
        {goals.map((goal) => {
          const draft = draftFor(goal);
          const permanentLock = isGoalLocked(goal);
          const locked = permanentLock || drafts[goal.id] == null;
          return (
            <div key={goal.id} className={`sheet-goal-card${locked ? " sheet-goal-card--locked" : ""}`}>
              <div className="sheet-goal-card-header">
                {locked ? (
                  <span className="sheet-goal-tier-label">{TIER_LABEL[goal.tier]}</span>
                ) : (
                  <Select
                    label="Goal timeframe"
                    value={draft.tier}
                    onChange={(e) => updateDraft(goal.id, draft, { tier: e.target.value as GoalTier })}
                  >
                    <option value="short">{TIER_LABEL.short}</option>
                    <option value="mid">{TIER_LABEL.mid}</option>
                    <option value="long">{TIER_LABEL.long}</option>
                  </Select>
                )}
                <span className={`sheet-goal-status sheet-goal-status--${goal.status}`}>{goal.status}</span>
                {!permanentLock && locked && (
                  <Button variant="outline" color="secondary" size="md" className="sheet-goal-edit" onClick={() => updateDraft(goal.id, toDraft(goal), {})}>
                    Edit
                  </Button>
                )}
              </div>
              {permanentLock && (
                <p className="sheet-goal-lock-notice">
                  {goal.builtIntoWorld
                    ? "Built into the world — this goal can no longer be edited or removed."
                    : "This goal has ended and can no longer be edited or removed."}
                </p>
              )}
              {locked ? (
                <p className="sheet-goal-description-locked">{goal.description}</p>
              ) : (
                <>
                  <Textarea
                    label="Goal description"
                    hint="Describe a specific outcome that can become a quest."
                    required
                    placeholder="What do you want to achieve?"
                    value={draft.description}
                    onChange={(e) => updateDraft(goal.id, draft, { description: e.target.value })}
                  />
                  <p className="sheet-goal-lock-notice">
                    Saving locks this goal. You can edit it again until it is built into the world.
                  </p>
                </>
              )}
              {goal.validationFeedback && (
                <p className="sheet-goal-feedback">{goal.validationFeedback}</p>
              )}
              {goal.status === "failed" && goal.failureConsequence && (
                <p className="sheet-goal-consequence">{goal.failureConsequence}</p>
              )}
              {goal.tier !== "short" && goal.milestones.length > 0 && (
                <ul className="sheet-goal-milestones">
                  {goal.milestones.map((m) => (
                    <li key={m.id} className={m.completed ? "sheet-goal-milestone--done" : ""}>{m.description}</li>
                  ))}
                </ul>
              )}
              {!locked && (
                <div className="sheet-goal-new-actions">
                  <Button variant="outline" color="danger" size="md" className="sheet-goal-remove" onClick={() => dispatch("vtt:goal:delete", { characterId: character.id, id: goal.id })}>
                    Remove
                  </Button>
                  <Button variant="outline" color="secondary" size="md" onClick={() => discardDraft(goal.id)}>Cancel</Button>
                  <Button variant="fill" size="md" disabled={!draft.description.trim()} onClick={() => save(draft, false)}>
                    Save
                  </Button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {adding ? (
        <div className="sheet-goal-card sheet-goal-card--new">
          <div className="sheet-goal-card-header">
            <Select
              label="Goal timeframe"
              value={adding.tier}
              onChange={(e) => setAdding({ ...adding, tier: e.target.value as GoalTier })}
            >
              <option value="short">{TIER_LABEL.short}</option>
              <option value="mid">{TIER_LABEL.mid}</option>
              <option value="long">{TIER_LABEL.long}</option>
            </Select>
          </div>
          <Textarea
            label="Goal description"
            hint="Describe a specific outcome that can become a quest."
            required
            placeholder="What do you want to achieve?"
            value={adding.description}
            onChange={(e) => setAdding({ ...adding, description: e.target.value })}
          />
          <p className="sheet-goal-lock-notice">
            Saving locks this goal. You can edit it again until it is built into the world.
          </p>
          <div className="sheet-goal-new-actions">
            <Button variant="outline" color="secondary" size="md" onClick={() => setAdding(null)}>Cancel</Button>
            <Button variant="fill" size="md" disabled={!adding.description.trim()} onClick={() => save(adding, true)}>Save</Button>
          </div>
        </div>
      ) : (
        <Button variant="outline" size="md" className="sheet-goals-add" onClick={() => setAdding(NEW_DRAFT)}>
          + Add new Goal
        </Button>
      )}
    </div>
  );
}
