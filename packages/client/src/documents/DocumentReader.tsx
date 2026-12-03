import { useEffect, useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { ItemDocument } from "shared";
import { Button } from "../components/Button/Button.tsx";
import { Tooltip } from "../components/Tooltip/Tooltip.tsx";
import { hasVoice, narrate, stopLine } from "../narration.ts";
import { documentStyleClass } from "./documentStyles.ts";
import { pagesOf } from "./pages.ts";

/** A readable item, shown as a page over everything (the sheet included). A long text — a book — turns page by page
 * (documents/pages.ts; ‹ › or the arrow keys); the signature and `children` sit at the last page's foot — what can be
 * done with it (a missive's Take). Read aloud, in the DM's voice, reads the open page when speech is on (narration.ts). */
export function DocumentReader({ document, onClose, children }: { document: ItemDocument; onClose: () => void; children?: ReactNode }) {
  const pages = useMemo(() => pagesOf(document.text), [document.text]);
  const [page, setPage] = useState(0);
  useEffect(() => setPage(0), [document.text]);
  const at = Math.min(page, pages.length - 1);
  const last = at === pages.length - 1;
  const spoken = [at === 0 && document.title, pages[at], last && document.signoff].filter(Boolean).join("\n\n");
  // Closing the page, or turning it, stops its reading.
  useEffect(() => () => stopLine(spoken), [spoken]);
  useEffect(() => {
    if (pages.length < 2) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") setPage(p => Math.min(p + 1, pages.length - 1));
      else if (e.key === "ArrowLeft") setPage(p => Math.max(p - 1, 0));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pages.length]);

  return createPortal(
    <div className="modal-overlay modal-overlay--above-sheet" onClick={onClose}>
      <article className={`doc-page ${documentStyleClass(document.style)}`} onClick={(e) => e.stopPropagation()}>
        <Button variant="outline" color="secondary" className="sheet-close doc-page-close" aria-label="Close" onClick={onClose}>×</Button>
        {hasVoice("dmNarration") && (
          <Tooltip as={Button} text={"Read aloud\nHear this page in the DM's voice."} variant="ghost" className="doc-page-read" aria-label="Read aloud"
            onClick={() => narrate(spoken, "dmNarration")}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9zM16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11" /></svg>
          </Tooltip>
        )}
        <h2 className="doc-page-title">{document.title}</h2>
        <div key={at} className="doc-page-text">{pages[at]}</div>
        {last && document.signoff && <p className="doc-page-signoff">{document.signoff}</p>}
        {last && children && <div className="doc-page-actions">{children}</div>}
        {pages.length > 1 && (
          <nav className="doc-page-turn" aria-label="Pages">
            <Button variant="ghost" disabled={at === 0} onClick={() => setPage(at - 1)} aria-label="Previous page">‹</Button>
            <span className="doc-page-count">Page {at + 1} of {pages.length}</span>
            <Button variant="ghost" disabled={last} onClick={() => setPage(at + 1)} aria-label="Next page">›</Button>
          </nav>
        )}
      </article>
    </div>,
    window.document.body,
  );
}
