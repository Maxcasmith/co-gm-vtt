import { useId, type InputHTMLAttributes } from "react";
import { FormField, type FieldProps } from "../FormField/FormField.tsx";

export function Input({ label, hint, id, className = "", "aria-describedby": describedBy, ...props }: FieldProps & InputHTMLAttributes<HTMLInputElement>) {
  const generatedId = useId();
  const controlId = id ?? generatedId;
  return (
    <FormField id={controlId} label={label} hint={hint}>
      <input {...props} id={controlId} className={`form-field__control ${className}`} aria-describedby={[describedBy, hint && `${controlId}-hint`].filter(Boolean).join(" ") || undefined} />
    </FormField>
  );
}
