import { Button } from '../components/Button/Button.tsx';

export type GameMode = 'full-ai' | 'co-gm';

interface Props {
  title: string;
  selected: GameMode | null;
  onChoose: (mode: GameMode) => void;
}

/** The journey's first choice: the VDM runs everything, or a human GM does with as much AI as they like. */
export default function ModeStep({ title, selected, onChoose }: Props) {
  const card = (mode: GameMode) => `create-source-type-card ${selected === mode ? 'create-source-type-card--selected' : ''}`;
  return (
    <div className="create-source">
      <h1 className="modal-title">{title}</h1>
      <div className="create-source-types">
        <Button variant="ghost" className={card('full-ai')} onClick={() => onChoose('full-ai')}>
          <span className="create-source-type-title">Full AI</span>
          <span className="create-source-type-body">The Virtual DM builds the world and runs every session.</span>
        </Button>
        <Button variant="ghost" className={card('co-gm')} onClick={() => onChoose('co-gm')}>
          <span className="create-source-type-title">Co-GM</span>
          <span className="create-source-type-body">You run the table. Start from an empty world and switch on only the AI help you want.</span>
        </Button>
      </div>
    </div>
  );
}
