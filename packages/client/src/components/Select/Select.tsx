import { useId, type SelectHTMLAttributes } from "react";
import { FormField, type FieldProps } from "../FormField/FormField.tsx";

export function Select({ label, hint, id, className = "", children, "aria-describedby": describedBy, ...props }: FieldProps & SelectHTMLAttributes<HTMLSelectElement>) {
  const generatedId = useId();
  const controlId = id ?? generatedId;
  return (
    <FormField id={controlId} label={label} hint={hint}>
      <select {...props} id={controlId} className={`form-field__control ${className}`} aria-describedby={[describedBy, hint && `${controlId}-hint`].filter(Boolean).join(" ") || undefined}>
        {children}
      </select>
    </FormField>
  );
}
