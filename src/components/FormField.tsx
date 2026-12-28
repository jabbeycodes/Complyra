import { useId, type ReactNode } from "react";
import { CircleAlert } from "lucide-react";
import "./formField.css";

/** "Required" / "Optional", in words. The input's own `required` tells a screen reader. */
export function FieldTag({ optional = false }: { optional?: boolean }) {
  return (
    <span className={`field-tag${optional ? " is-optional" : ""}`} aria-hidden={optional ? undefined : true}>
      {optional ? "Optional" : "Required"}
    </span>
  );
}

export function FieldError({ id, children }: { id: string; children: ReactNode }) {
  return (
    <p className="field-error" id={id}>
      <CircleAlert size={18} strokeWidth={2} aria-hidden="true" />
      <span>{children}</span>
    </p>
  );
}

export interface FieldControlProps {
  id: string;
  "aria-describedby": string | undefined;
  "aria-invalid": boolean;
}

/** One labelled field: its name, whether it is needed, its rule, then any problem. */
export default function FormField({
  label,
  optional,
  hint,
  error,
  children,
}: {
  label: string;
  optional?: boolean;
  hint?: ReactNode;
  error?: string;
  children: (control: FieldControlProps) => ReactNode;
}) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  return (
    <div className="form-label setup-field">
      <div className="field-head">
        <label htmlFor={id}>{label}</label>
        <FieldTag optional={optional} />
      </div>
      {hint && <div className="form-help" id={hintId}>{hint}</div>}
      {children({
        id,
        "aria-describedby": [hint && hintId, error && errorId].filter(Boolean).join(" ") || undefined,
        "aria-invalid": Boolean(error),
      })}
      {error && <FieldError id={errorId}>{error}</FieldError>}
    </div>
  );
}
