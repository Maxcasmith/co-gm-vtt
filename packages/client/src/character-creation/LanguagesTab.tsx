import { CLASS_LANGUAGES, STANDARD_LANGUAGES } from 'shared';
import { useCharacter } from './CharacterContext.tsx';
import ChoicePicker from './ChoicePicker.tsx';

/** 2024 PHB Choose Languages: Common, plus two Standard languages; a class may add its own (Thieves' Cant, Druidic). */
export default function LanguagesTab() {
  const c = useCharacter();
  const granted = CLASS_LANGUAGES[c.characterClass] ?? [];
  const options = STANDARD_LANGUAGES.filter(l => l !== 'Common').map(l => ({ name: l, description: `Speak, read and write ${l}.` }));
  function toggle(name: string) {
    c.set('languages', c.languages.includes(name) ? c.languages.filter(l => l !== name) : [...c.languages, name].slice(-2));
  }
  return (
    <div>
      <p className="modal-body-text">You know Common{granted.length ? `, and your class teaches you ${granted.join(' and ')}` : ''}. Choose two more.</p>
      <ChoicePicker title="Standard Languages" options={options} selected={c.languages} max={2} onToggle={toggle} />
    </div>
  );
}
