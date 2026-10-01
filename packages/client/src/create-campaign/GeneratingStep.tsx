interface Props {
  title: string;
  done: boolean;
  error: string;
  progressLines: string[];
  rawOutput: string;
  /** A generated game: created at once, then built in the background — its type says what to expect. */
  background: 'campaign' | 'dungeon-crawl' | null;
  campaignId: string;
}

export default function GeneratingStep({ title, done, error, progressLines, rawOutput, background, campaignId }: Props) {
  return (
    <div className="create-step create-step-generating">
      <div className="modal-header">
        <h1 className="modal-title">{title}</h1>
        {!background && !done && !error && (
          <p className="modal-hint">
            This may take a moment. Don't close this tab or go back until you see the green success message.
          </p>
        )}
      </div>
      {!background && (
        <pre className="stream-output stream-output-steps">
          {progressLines.join('\n') || 'Generating world…'}
        </pre>
      )}
      {rawOutput && (
        <pre className="stream-output stream-output-raw">{rawOutput}</pre>
      )}
      {error && <p className="modal-error">{error}</p>}
      {done && background && (
        <div className="modal-success">
          <p><strong>{campaignId}</strong> has been created and is being generated in the background.</p>
          {background === 'campaign' ? (
            <p>
              Its dot shows red until the starting town is ready, yellow once you can play while the rest of
              the world is built, and green when everything is finished. You'll get a notice at each step.
            </p>
          ) : (
            <p>Its dot shows red until the dungeon is ready, then green. You'll get a notice when it is.</p>
          )}
          <p>Meanwhile, head to the lobby to make characters and watch its progress, or play another adventure.</p>
        </div>
      )}
      {done && !background && (
        <p className="modal-success">
          <strong>{campaignId}</strong> is ready to play.
        </p>
      )}
    </div>
  );
}
