import { createPortal } from "react-dom";
import type { ItemDocument } from "shared";
import { Button } from "../components/Button/Button.tsx";
import { documentStyleClass } from "./documentStyles.ts";

/** A readable item, shown as a page over everything (the sheet included). */
export function DocumentReader({ document, onClose }: { document: ItemDocument; onClose: () => void }) {
  return createPortal(
    <div className="modal-overlay modal-overlay--above-sheet" onClick={onClose}>
      <article className={`doc-page ${documentStyleClass(document.style)}`} onClick={(e) => e.stopPropagation()}>
        <Button variant="ghost" className="doc-page-close" onClick={onClose}>×</Button>
        <h2 className="doc-page-title">{document.title}</h2>
        <div className="doc-page-text">{document.text}</div>
      </article>
    </div>,
    window.document.body,
  );
}
