# VDM roles — Planning VDM vs Playing VDM

The Virtual DM (VDM) is entirely AI-driven (there is no human GM — see `CLAUDE-README.md`). It
wears two hats. Name every new VDM-side system by which hat it belongs to, so the two stay cohesive.

## Planning VDM — generation

Builds real, hydrated data ahead of (or after) play. Never talks to players.

- **Campaign generation** — the world passes (regions → settlements → locations, factions, NPCs,
  quests, lore, economy, logistics).
- **Post-session triage** — takes what the Playing VDM improvised and turns it into proper entity
  files, quests and state (session-processor's session-end passes).
- Any other background pass that writes world data (backstory → world lore sync, world-state
  advance on rest, etc.).

Its job: leave the Playing VDM enough structured material to improvise well, and fold improvised
material back into that structure.

## Playing VDM — improv

Runs the table live (`session-processor` DM turns). Reads what the Planning VDM wrote and improvises
the gaps — unnamed NPCs, rooms nobody generated, reactions, scenes.

Its job: use the Planning VDM's resources to build rich play, and emit tags (`QUEST_ADD`,
`RUMOR`, `NPC_STATE`, …) so the Planning VDM can hydrate whatever it invented.

## The loop

Planning VDM writes the world → Playing VDM improvises on it → Planning VDM hydrates the
improvisation back into data → Playing VDM gets it next turn/session.

World events (`api/src/storyEvents/`) split the same way: the events writer (after a quest's plan) and the consequence
call are Planning; the Playing VDM reads what fired in places' notes and adds, cancels and learns events with its tags
(`EVENT_ADD`, `EVENT_CANCEL`, `EVENT_LEARNED`).

A co-GM game (`docs/CO-GM.md`) can switch either hat off, group by group: then the human GM does that job, and every
VDM-side system must cope with its model call being refused (`AiOffError`) by falling back as for a failed call.

Rule of thumb: if it writes lasting world data, it's Planning. If it produces narration for the
table right now, it's Playing. A Playing-VDM prompt should only receive the slice of Planning data
relevant to the current scene, never the whole world.
