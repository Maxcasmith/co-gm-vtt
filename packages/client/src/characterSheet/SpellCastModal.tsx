import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { Button } from "../components/Button/Button.tsx";

/** The pre-cast modal — the combat hotbar's options and the sheet's damage-type pick both open it. */
export function SpellCastModal({ title, children, onCancel, onConfirm }: { title: string; children: ReactNode; onCancel: () => void; onConfirm: () => void }) {
  return createPortal(
    <div className="modal-overlay" onClick={onCancel}>
      <dialog className="modal campaign-modal" open onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2 className="modal-title">{title}</h2>
        </div>
        <div className="modal-form">{children}</div>
        <div className="modal-actions">
          <Button variant="outline" color="secondary" onClick={onCancel}>Cancel</Button>
          <Button onClick={onConfirm}>Confirm</Button>
        </div>
      </dialog>
    </div>,
    document.body,
  );
}
