import { useId, type TextareaHTMLAttributes } from "react";
import { FormField, type FieldProps } from "../FormField/FormField.tsx";

export function Textarea({ label, hint, id, className = "", "aria-describedby": describedBy, ...props }: FieldProps & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const generatedId = useId();
  const controlId = id ?? generatedId;
  return (
    <FormField id={controlId} label={label} hint={hint}>
      <textarea {...props} id={controlId} className={`form-field__control ${className}`} aria-describedby={[describedBy, hint && `${controlId}-hint`].filter(Boolean).join(" ") || undefined} />
    </FormField>
  );
}
