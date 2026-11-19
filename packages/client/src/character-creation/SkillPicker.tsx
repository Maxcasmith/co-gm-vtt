import { useState, useEffect } from 'react';
import { CLASS_FEATURES, CLASS_SKILLS, fixedTools } from "shared";
import { Button } from '../components/Button/Button.tsx';
import { useCharacter } from './CharacterContext.tsx';
import { SKILL_HINTS } from './skillHints.ts';
import HelpBlock, { HelpText } from './HelpBlock.tsx';
import { SKILLS, TOOLS, BACKGROUND_FEAT, BACKGROUND_SKILLS, BACKGROUND_TOOL_CHOICE, CLASS_TOOL_CHOICE, FEAT_PICKS } from './srd.ts';
import { Tooltip } from '../components/Tooltip/Tooltip.tsx';

export interface SkillSource {
  key: string;
  label: string;
  // Omitted = none of that kind from this source, empty = any.
  skills?: string[];
  tools?: string[];
  count: number;
}

type SourceInputs = Pick<ReturnType<typeof useCharacter>, 'characterClass' | 'background' | 'species' | 'speciesOriginFeat'>;

/** Every pick-your-own skill/tool grant the current choices give — shared with FinishedTab's missing check and SpeciesTab's pruning. */
export function skillSources(c: SourceInputs): SkillSource[] {
  const sources: SkillSource[] = [];
  if (c.characterClass && CLASS_SKILLS[c.characterClass]) {
    const cs = CLASS_SKILLS[c.characterClass]!;
    sources.push({ key: 'class', label: c.characterClass, skills: cs.skills, count: cs.count });
  }
  const classTools = CLASS_TOOL_CHOICE[c.characterClass];
  if (classTools) sources.push({ key: 'class-tools', label: `${c.characterClass} Tools`, tools: classTools.tools, count: classTools.count });
  const bgTools = BACKGROUND_TOOL_CHOICE[c.background];
  if (bgTools) sources.push({ key: 'bg-tools', label: c.background, tools: bgTools, count: 1 });
  const bgFeat = BACKGROUND_FEAT[c.background];
  if (bgFeat && FEAT_PICKS[bgFeat]) sources.push({ key: 'bg-feat', label: bgFeat, ...FEAT_PICKS[bgFeat] });
  if (c.species === 'Human') {
    sources.push({ key: 'skillful', label: 'Skillful', skills: [], count: 1 });
    const originPicks = FEAT_PICKS[c.speciesOriginFeat];
    if (originPicks) sources.push({ key: 'origin-feat', label: `${c.speciesOriginFeat} (Origin)`, ...originPicks });
  }
  if (c.species === 'Elf') {
    sources.push({ key: 'keen-senses', label: 'Keen Senses', skills: ['Insight', 'Perception', 'Survival'], count: 1 });
  }
  return sources;
}

/**
 * Re-validates skill/tool picks after a class/species/origin feat/background change: drops picks whose
 * source no longer exists or that are now granted outright, then any Expertise left riding on a
 * skill the character is no longer proficient in (or all of it, if the class has no Expertise).
 */
export function pruneSkills(c: SourceInputs & Pick<ReturnType<typeof useCharacter>, 'skillProficiencies' | 'toolProficiencies' | 'expertiseSkills'>) {
  const labels = new Set(skillSources(c).map(s => s.label));
  const bgSkills = BACKGROUND_SKILLS[c.background] ?? [];
  const fixed = fixedTools(c.characterClass, c.background);
  const skillProficiencies = Object.fromEntries(Object.entries(c.skillProficiencies).filter(([name, label]) => labels.has(label) && !bgSkills.includes(name)));
  const toolProficiencies = Object.fromEntries(Object.entries(c.toolProficiencies).filter(([name, label]) => labels.has(label) && !fixed[name]));
  const proficient = new Set([...Object.keys(skillProficiencies), ...bgSkills]);
  const hasExpertise = (CLASS_FEATURES[c.characterClass] ?? []).some(f => f.name === 'Expertise');
  return { skillProficiencies, toolProficiencies, expertiseSkills: hasExpertise ? c.expertiseSkills.filter(s => proficient.has(s)) : [] };
}

function usedBySource(profs: Record<string, string>, label: string): number {
  return Object.values(profs).filter(v => v === label).length;
}

const EXPERTISE_COUNT = 2;

export default function SkillPicker() {
  const c = useCharacter();
  const [activeKey, setActiveKey] = useState<string>('');

  const hasExpertise = c.characterClass
    ? (CLASS_FEATURES[c.characterClass] ?? []).some(f => f.name === 'Expertise')
    : false;

  const sources = skillSources(c);

  // Keep active tab valid when sources change (e.g. class changes)
  const allKeys = [...sources.map(s => s.key), ...(hasExpertise ? ['expertise'] : [])];
  const validKey = allKeys.includes(activeKey) ? activeKey : (allKeys[0] ?? '');
  useEffect(() => { setActiveKey(validKey); }, [validKey]);

  const bgSkills = new Set(c.background ? (BACKGROUND_SKILLS[c.background] ?? []) : []);

  // All proficient skills (for the expertise tab filter)
  const allProficientSkills = new Set([
    ...Object.keys(c.skillProficiencies),
    ...bgSkills,
  ]);

  // ── Expertise tab rendering ──────────────────────────────────────────────
  if (validKey === 'expertise') {
    const expertiseSlots = c.expertiseSkills;
    const slotsLeft = EXPERTISE_COUNT - expertiseSlots.length;

    function toggleExpertise(skillName: string) {
      const idx = c.expertiseSkills.indexOf(skillName);
      if (idx >= 0) {
        c.set('expertiseSkills', c.expertiseSkills.filter(s => s !== skillName));
      } else {
        if (slotsLeft <= 0) return;
        c.set('expertiseSkills', [...c.expertiseSkills, skillName]);
      }
    }

    return (
      <div className="skill-picker">
        <div className="skill-picker-header">
          <span className="settings-section-title">Skill Proficiencies</span>
        </div>
        <div className="sheet-tabs">
          {sources.map(src => {
            const used = usedBySource(c.skillProficiencies, src.label) + usedBySource(c.toolProficiencies, src.label);
            return (
              <Button key={src.key} variant="ghost" className={`sheet-tab skill-tab ${validKey === src.key ? 'sheet-tab--active' : ''}`} onClick={() => setActiveKey(src.key)}>
                {src.label}
                <span className={`skill-tab-count ${used === src.count ? 'skill-tab-count--full' : ''}`}>{used}/{src.count}</span>
              </Button>
            );
          })}
          <Button variant="ghost" className={`sheet-tab skill-tab ${validKey === 'expertise' ? 'sheet-tab--active' : ''}`} onClick={() => setActiveKey('expertise')}>
            Expertise
            <span className={`skill-tab-count ${expertiseSlots.length === EXPERTISE_COUNT ? 'skill-tab-count--full' : ''}`}>
              {expertiseSlots.length}/{EXPERTISE_COUNT}
            </span>
          </Button>
        </div>

        <div className="skill-list">
          {SKILLS.map(skill => {
            const isProficient = allProficientSkills.has(skill.name);
            const isExpert = expertiseSlots.includes(skill.name);
            const canToggle = isProficient && (isExpert || slotsLeft > 0);

            return (
              <Tooltip as="div" text={SKILL_HINTS[skill.name]} key={skill.name} className="skill-row">
              <Button
                variant="ghost"
                className={['skill-item', isExpert ? 'skill-item--active skill-item--expertise' : '', !isProficient ? 'skill-item--disabled' : '', isProficient && !canToggle ? 'skill-item--full' : ''].filter(Boolean).join(' ')}
                onClick={() => { if (canToggle) toggleExpertise(skill.name); }}
                disabled={!isProficient}
              >
                <span className="skill-stat-badge">{skill.stat}</span>
                <span className="skill-name">{skill.name}</span>
                {isExpert && <span className="skill-source skill-source--expertise">Expertise</span>}
                {!isProficient && <span className="skill-source skill-source--faded">not proficient</span>}
              </Button>
              </Tooltip>
            );
          })}
        </div>
      </div>
    );
  }

  // ── Normal proficiency tab rendering ────────────────────────────────────
  // No source (no class chosen yet) — the lists show read-only.
  const source = sources.find(s => s.key === validKey);
  const fixed = fixedTools(c.characterClass, c.background);
  // Only tools something grants or lets you pick — a source with `tools: []` (Skilled) opens them all.
  const toolSources = sources.filter(s => s.tools);
  const shownTools = toolSources.some(s => s.tools!.length === 0) ? TOOLS
    : TOOLS.filter(t => fixed[t.name] || toolSources.some(s => s.tools!.includes(t.name)));

  // One row list for skills or tools: `granted` = proficient outright (not a pick), `allowedList` = the source's.
  const rows = (
    entries: { name: string; badge: string }[],
    picks: Record<string, string>,
    granted: Record<string, string>,
    allowedList: string[] | undefined,
    pickKey: 'skillProficiencies' | 'toolProficiencies',
  ) => {
    const slotsLeft = source ? source.count - usedBySource(c.skillProficiencies, source.label) - usedBySource(c.toolProficiencies, source.label) : 0;
    const toggle = (name: string) => {
      if (!source || (picks[name] && picks[name] !== source.label)) return;
      const next = { ...picks };
      if (picks[name] === source.label) delete next[name];
      else if (slotsLeft > 0) next[name] = source.label;
      else return;
      c.set(pickKey, next);
    };
    return entries.map(({ name, badge }) => {
      const grantedBy = granted[name];
      const takenBy = picks[name];
      const isMine = !!source && takenBy === source.label;
      const isTakenByOther = Boolean(takenBy && !isMine);
      const allowed = !!source && !!allowedList && (allowedList.length === 0 || allowedList.includes(name));
      const canAdd = !takenBy && !grantedBy && allowed && slotsLeft > 0;
      const isDisabled = !!grantedBy || isTakenByOther || (!isMine && !allowed);

      return (
        <Tooltip as="div" text={SKILL_HINTS[name]} key={name} className="skill-row">
        <Button
          variant="ghost"
          className={[
            'skill-item',
            grantedBy       ? 'skill-item--bg'       : '',
            isMine          ? 'skill-item--active'   : '',
            isTakenByOther  ? 'skill-item--other'    : '',
            isDisabled      ? 'skill-item--disabled'  : '',
            !canAdd && !isMine && !isTakenByOther && !grantedBy && allowed ? 'skill-item--full' : '',
          ].filter(Boolean).join(' ')}
          onClick={() => toggle(name)}
          disabled={isDisabled}
        >
          <span className="skill-stat-badge">{badge}</span>
          <span className="skill-name">{name}</span>
          {grantedBy
            ? <span className="skill-source skill-source--bg">{grantedBy}</span>
            : takenBy && (
              <span className={`skill-source ${isMine ? 'skill-source--mine' : 'skill-source--other'}`}>
                {takenBy}
              </span>
            )
          }
        </Button>
        </Tooltip>
      );
    });
  };

  return (
    <div className="skill-picker">
      <HelpBlock title="Skills & Tools">
        <HelpText lines={[
          'Proficiency means you add a bonus to checks that use that skill or tool. Each tab is one source of picks: your class, your background, and any feat. Fill every tab.',
          'Pick skills that fit who your character is, then fill gaps your party is missing. Perception and Stealth come up often, so they are rarely wasted.',
        ]} />
      </HelpBlock>
      <div className="skill-picker-header">
        <span className="settings-section-title">Skill & Tool Proficiencies</span>
      </div>

      <div className="sheet-tabs">
        {sources.map(src => {
          const used = usedBySource(c.skillProficiencies, src.label) + usedBySource(c.toolProficiencies, src.label);
          return (
            <Button key={src.key} variant="ghost" className={`sheet-tab skill-tab ${validKey === src.key ? 'sheet-tab--active' : ''}`} onClick={() => setActiveKey(src.key)}>
              {src.label}
              <span className={`skill-tab-count ${used === src.count ? 'skill-tab-count--full' : ''}`}>{used}/{src.count}</span>
            </Button>
          );
        })}
        {hasExpertise && (
          <Button variant="ghost" className={`sheet-tab skill-tab ${validKey === 'expertise' ? 'sheet-tab--active' : ''}`} onClick={() => setActiveKey('expertise')}>
            Expertise
            <span className={`skill-tab-count ${c.expertiseSkills.length === EXPERTISE_COUNT ? 'skill-tab-count--full' : ''}`}>
              {c.expertiseSkills.length}/{EXPERTISE_COUNT}
            </span>
          </Button>
        )}
      </div>

      <div className="skill-list">
        <span className="skill-list-heading">Skills</span>
        {rows(SKILLS.map(s => ({ name: s.name, badge: s.stat })), c.skillProficiencies,
          Object.fromEntries([...bgSkills].map(s => [s, c.background])), source?.skills, 'skillProficiencies')}
        {shownTools.length > 0 && <>
          <span className="skill-list-heading">Tools</span>
          {rows(shownTools.map(t => ({ name: t.name, badge: t.kind })), c.toolProficiencies, fixed, source?.tools, 'toolProficiencies')}
        </>}
      </div>
    </div>
  );
}
