import { useRef, type ReactNode } from 'react';
import { Button } from '../Button/Button.tsx';
import { useStepHistory } from './useStepHistory.ts';
import '../../styles/create-campaign.css';

interface Props<K extends string> {
  wordmark: string;
  /** Rail entries, in order. The step before the current one is where Back goes. */
  steps: { key: K; label: string }[];
  step: K;
  onStepChange: (key: K) => void;
  /** Makes rail entries clickable to jump straight to that step. */
  railClickable?: boolean;
  /** Where Cancel → Discard goes. */
  exitHref: string;
  cancelTitle: string;
  /** Mid-work that can't be abandoned (e.g. generation): hides Cancel/Back, and blocks browser
   *  back/forward and closing the tab. */
  locked?: boolean;
  /** Primary footer buttons (Next, Create, …) — Cancel and Back are built in. */
  actions: ReactNode;
  /** Extra buttons just right of Cancel (Upload character), apart from the step buttons. */
  sideActions?: ReactNode;
  children: ReactNode;
}

// Shared shell for the campaign-creation and character-creation wizards: left rail, footer with
// Cancel (always confirms before discarding) and Back, and browser back/forward mapped to steps.
export function Journey<K extends string>({
  wordmark, steps, step, onStepChange, railClickable, exitHref, cancelTitle, locked = false, actions, sideActions, children,
}: Props<K>) {
  const cancelDialogRef = useRef<HTMLDialogElement>(null);
  const currentIndex = steps.findIndex(s => s.key === step);
  useStepHistory(step, onStepChange, locked);

  return (
    <div className="create-page">
      <aside className="create-rail">
        <span className="create-rail-wordmark">{wordmark}</span>
        <ol className="create-rail-steps">
          {steps.map((s, i) => (
            <li
              key={s.key}
              className={`create-rail-step ${i === currentIndex ? 'create-rail-step--current' : ''} ${i < currentIndex ? 'create-rail-step--done' : ''}`}
            >
              {railClickable && !locked ? (
                <button type="button" className="create-rail-step-btn" onClick={() => onStepChange(s.key)}>
                  {s.label}
                </button>
              ) : (
                <span className="create-rail-step-btn create-rail-step-btn--static">{s.label}</span>
              )}
            </li>
          ))}
        </ol>
      </aside>

      <div className="create-page-main">
        <div className="create-page-atmosphere" aria-hidden="true" />
        <div className="create-page-body">{children}</div>

        <footer className="create-page-footer">
          {!locked && (
            <Button variant="outline" color="danger" onClick={() => cancelDialogRef.current?.showModal()}>Cancel</Button>
          )}
          {sideActions}
          <div className="create-page-footer-actions">
            {!locked && (
              <Button
                variant="outline"
                color="secondary"
                onClick={() => onStepChange(steps[currentIndex - 1]!.key)}
                disabled={currentIndex <= 0}
              >
                Back
              </Button>
            )}
            {actions}
          </div>
        </footer>
      </div>

      <dialog ref={cancelDialogRef} className="modal">
        <h2 className="modal-title">{cancelTitle}</h2>
        <p className="modal-body-text">Your progress will be lost.</p>
        <div className="modal-actions">
          <Button variant="outline" color="secondary" onClick={() => cancelDialogRef.current?.close()}>Keep Going</Button>
          <Button color="danger" navigate={exitHref}>Discard</Button>
        </div>
      </dialog>
    </div>
  );
}
