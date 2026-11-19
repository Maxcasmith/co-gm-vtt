import { useState } from 'react';
import { useCharacter } from './CharacterContext.tsx';
import { playable } from "shared";
import { CLASS_BLURBS, CLASS_PLAIN_PERKS, CLASS_POPULAR_CHARACTERS } from './srd.ts';
import { useAppMeta } from '../AppMetaContext.tsx';
import TileGrid from './TileGrid.tsx';
import { ClassIcon } from '../components/ClassIcon/ClassIcon.tsx';
import TileDetailPanel from './TileDetailPanel.tsx';
import ClassTreeModal from './ClassTreeModal.tsx';
import { Button } from '../components/Button/Button.tsx';
import { pruneSkills } from './SkillPicker.tsx';
import { pruneSpells } from './SpellsTab.tsx';

// Panel art per class: Classes/Panel_<Class>.png — classes without a file fall back to the text panel.
const PANELS = import.meta.glob('../assets/Character_Creation/Classes/Panel_*.png', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;
const panelFor = (cls: string) => PANELS[`../assets/Character_Creation/Classes/Panel_${cls}.png`];
// Cut-out figure per class: Classes/Figure_<Class>.png — when present, replaces the panel art with parchment + figure.
const FIGURES = import.meta.glob('../assets/Character_Creation/Classes/Figure_*.png', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;
const figureFor = (cls: string) => FIGURES[`../assets/Character_Creation/Classes/Figure_${cls}.png`];

export default function ClassTab() {
  const c = useCharacter();
  const { classes } = playable(useAppMeta().enabledSources);
  const [treeOpen, setTreeOpen] = useState(false);
  return (
    <div className="select-section">
      <span className="modal-label">Class</span>
      <TileGrid
        items={classes.map(cl => ({ id: cl, name: cl, icon: <ClassIcon cls={cl} /> }))}
        selectedId={c.characterClass}
        onSelect={id => {
          // Drops the old class's skill picks (and Expertise) but keeps species/background ones.
          const pruned = pruneSkills({ ...c, characterClass: id });
          c.set('characterClass', id);
          c.set('skillProficiencies', pruned.skillProficiencies);
          c.set('toolProficiencies', pruned.toolProficiencies);
          c.set('expertiseSkills', pruned.expertiseSkills);
          // Drops the old class's spells (and its invocations' spells when leaving Warlock).
          const invocations = id === 'Warlock' ? c.invocations : [];
          c.set('invocations', invocations);
          c.set('learnedSpells', pruneSpells({ ...c, characterClass: id, invocations }));
          c.set('weaponMasteries', []); // each class masters from its own list
        }}
      />
      {c.characterClass && (
        <TileDetailPanel
          name={c.characterClass}
          image={panelFor(c.characterClass)}
          figure={figureFor(c.characterClass)}
          blurb={CLASS_BLURBS[c.characterClass]}
          perks={CLASS_PLAIN_PERKS[c.characterClass] ?? []}
          examples={CLASS_POPULAR_CHARACTERS[c.characterClass] ? {
            title: `Popular ${c.characterClass}s`,
            characters: CLASS_POPULAR_CHARACTERS[c.characterClass]!,
          } : undefined}
          action={<Button onClick={() => setTreeOpen(true)}>View levels 1–20 &amp; subclasses</Button>}
        />
      )}
      {treeOpen && c.characterClass && <ClassTreeModal cls={c.characterClass} onClose={() => setTreeOpen(false)} />}
    </div>
  );
}
