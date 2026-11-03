import type { ReactNode } from "react";
import "./FormField.css";

export interface FieldProps {
  label: string;
  hint?: string;
}

export function FormField({ id, label, hint, children }: FieldProps & { id: string; children: ReactNode }) {
  return (
    <div className="form-field">
      <label className="form-field__label" htmlFor={id}>{label}</label>
      {children}
      {hint && <p className="form-field__hint" id={`${id}-hint`}>{hint}</p>}
    </div>
  );
}
