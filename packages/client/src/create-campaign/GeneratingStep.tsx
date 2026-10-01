import { StreamTabs } from '../components/StreamTabs/StreamTabs.tsx';
import type { PlanningState } from '../components/StreamTabs/planningState.ts';

interface Props {
  title: string;
  done: boolean;
  error: string;
  progressLines: string[];
  rawOutput: string;
  planning: PlanningState;
  /** A generated campaign keeps building its world in the background after it's playable. */
  stillBuilding: boolean;
  campaignId: string;
}

export default function GeneratingStep({ title, done, error, progressLines, rawOutput, planning, stillBuilding, campaignId }: Props) {
  return (
    <div className="create-step create-step-generating">
      <div className="modal-header">
        <h1 className="modal-title">{title}</h1>
        {!done && !error && (
          <p className="modal-hint">
            This may take a moment. Don't close this tab or go back until you see the green success message.
          </p>
        )}
      </div>
      <pre className="stream-output stream-output-steps">
        {progressLines.join('\n') || 'Generating world…'}
      </pre>
      {planning.streams.length > 0 && <StreamTabs state={planning} />}
      {rawOutput && (
        <pre className="stream-output stream-output-raw">{rawOutput}</pre>
      )}
      {error && <p className="modal-error">{error}</p>}
      {done && (
        <p className="modal-success">
          <strong>{campaignId}</strong> is ready to play.
          {stillBuilding && ' The rest of the world is still being built in the background — you’ll get a notice when it’s finished.'}
        </p>
      )}
    </div>
  );
}
