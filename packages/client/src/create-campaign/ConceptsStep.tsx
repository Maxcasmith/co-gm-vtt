import type { WorldConcept } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import { Tooltip } from '../components/Tooltip/Tooltip.tsx';

interface Props {
  title: string;
  concepts: WorldConcept[];
  selectedConcept: WorldConcept | null;
  onSelect: (concept: WorldConcept) => void;
  onRefresh: () => void;
  loading: boolean;
}

export default function ConceptsStep({ title, concepts, selectedConcept, onSelect, onRefresh, loading }: Props) {
  return (
    <div className="create-step">
      <div className="modal-header concepts-header">
        <div>
          <h1 className="modal-title">{title}</h1>
          <p className="modal-hint">Select the concept that speaks to you.</p>
        </div>
        <Tooltip as={Button} text="Regenerate concepts" variant="ghost" className="btn-refresh" onClick={onRefresh} disabled={loading}>
          {loading ? '…' : '↻'}
        </Tooltip>
      </div>
      <div className="concept-tiles">
        {concepts.map(concept => (
          <Button
            key={concept.name}
            variant="ghost"
            className={`concept-tile ${selectedConcept?.name === concept.name ? 'concept-tile--selected' : ''}`}
            onClick={() => onSelect(concept)}
          >
            <span className="concept-tile-name">{concept.name}</span>
            <span className="concept-tile-desc">{concept.description}</span>
          </Button>
        ))}
      </div>
    </div>
  );
}
