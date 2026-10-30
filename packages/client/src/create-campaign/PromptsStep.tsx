import { useState } from 'react';
import { CRAWL_COMBAT_SHARE, PUZZLE_DIFFICULTY, type CrawlCombat, type PuzzleDifficulty } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import InfoTooltip from './InfoTooltip.tsx';

interface Props {
  title: string;
  campaignType: 'campaign' | 'dungeon-crawl';
  tags: string[];
  onTagsChange: (tags: string[]) => void;
  combat: CrawlCombat;
  onCombatChange: (combat: CrawlCombat) => void;
  puzzleDifficulty: PuzzleDifficulty;
  onPuzzleDifficultyChange: (difficulty: PuzzleDifficulty) => void;
  error?: string;
}

export default function PromptsStep({
  title, campaignType, tags, onTagsChange, combat, onCombatChange, puzzleDifficulty, onPuzzleDifficultyChange, error,
}: Props) {
  const [tagInput, setTagInput] = useState('');

  function addTag(raw: string) {
    const trimmed = raw.trim().replace(/,+$/, '');
    if (!trimmed || tags.includes(trimmed)) return;
    onTagsChange([...tags, trimmed]);
  }

  function handleTagKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      addTag(tagInput);
      setTagInput('');
    } else if (e.key === 'Backspace' && tagInput === '') {
      onTagsChange(tags.slice(0, -1));
    }
  }

  function removeTag(tag: string) {
    onTagsChange(tags.filter(t => t !== tag));
  }

  return (
    <div className="create-step">
      <div className="modal-header">
        <h1 className="modal-title">{title}</h1>
        <p className="modal-hint">Add tags to describe your world. The more you add, the richer the generation.</p>
      </div>

      {campaignType === 'dungeon-crawl' && (
        <label className="modal-label">
          <span className="create-label-row">
            Combat
            <InfoTooltip text="How many rooms hold a fight, the starting room aside — None 0%, Light 25%, Medium 50%, Heavy 75%, Maximum 100%." />
          </span>
          <select className="modal-select" value={combat} onChange={e => onCombatChange(e.target.value as CrawlCombat)}>
            {Object.keys(CRAWL_COMBAT_SHARE).map(c => <option key={c} value={c}>{c[0]!.toUpperCase() + c.slice(1)}</option>)}
          </select>
        </label>
      )}

      <label className="modal-label">
        <span className="create-label-row">
          Puzzle Difficulty
          <InfoTooltip text="How hard each dungeon's puzzle is. Easy: fewer layers, simpler answers, more hints up front. Hard: more layers, harder answers, no hints until asked." />
        </span>
        <select className="modal-select" value={puzzleDifficulty} onChange={e => onPuzzleDifficultyChange(e.target.value as PuzzleDifficulty)}>
          {Object.keys(PUZZLE_DIFFICULTY).map(d => <option key={d} value={d}>{d[0]!.toUpperCase() + d.slice(1)}</option>)}
        </select>
      </label>

      <div className="tag-input-area">
        <span className="create-field-title create-label-row" id="world-tags-label">
          World Tags
          <InfoTooltip text="Short descriptive tags — genre, tone, setting. The more you add, the richer the generated world. They also decide which existing dungeon tile art gets reused." />
        </span>
        <div className="tag-chips" role="group" aria-labelledby="world-tags-label">
          {tags.map(tag => (
            <span key={tag} className="tag-chip">
              {tag}
              <Button variant="ghost" className="tag-chip-remove" onClick={() => removeTag(tag)}>×</Button>
            </span>
          ))}
          <input
            className="tag-input"
            value={tagInput}
            onChange={e => setTagInput(e.target.value)}
            onKeyDown={handleTagKeyDown}
            placeholder={tags.length === 0 ? 'e.g. Gothic Horror, Four kingdoms at war…' : 'Add another tag…'}
            autoFocus
          />
        </div>
        <p className="tag-hint">Press Enter, comma, or click Add to add a tag</p>
        {tagInput.trim() && (
          <Button variant="ghost" className="btn-add-tag" onClick={() => { addTag(tagInput); setTagInput(''); }}>
            + Add
          </Button>
        )}
      </div>
      {error && <p className="modal-error">{error}</p>}
    </div>
  );
}
