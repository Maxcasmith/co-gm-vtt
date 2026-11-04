import { useState } from 'react';
import type { Character } from 'shared';
import { STANDARD_LANGUAGES, characterLanguages } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import { dispatch } from '../events.ts';
import ChoicePicker from '../character-creation/ChoicePicker.tsx';

/** The sheet's languages — and, for a character made before languages existed, the one-time pick of its two Standard ones. */
export function LanguagesRow({ character }: { character: Character }) {
  const [picks, setPicks] = useState<string[]>([]);
  const known = characterLanguages(character);
  return (
    <div className="sheet-proficiency-row">
      <span className="sheet-proficiency-label">Languages</span>
      <span className="sheet-proficiency-value">
        {known.join(', ')}
        {!character.languages && (
          <>
            <ChoicePicker
              title="Choose two languages"
              options={STANDARD_LANGUAGES.filter(l => !known.includes(l)).map(l => ({ name: l, description: `Speak, read and write ${l}.` }))}
              selected={picks}
              max={2}
              onToggle={name => setPicks(p => (p.includes(name) ? p.filter(x => x !== name) : [...p, name].slice(-2)))}
            />
            <Button variant="ghost" disabled={picks.length !== 2} onClick={() => dispatch('vtt:character:languages:set', { characterId: character.id, languages: picks })}>
              Learn these
            </Button>
          </>
        )}
      </span>
    </div>
  );
}
