import { useId, type ReactNode } from "react";
import { Eye, EyeOff } from "lucide-react";
import { FieldError } from "./FormField";
import {
  PasswordInput,
  PasswordInputControl,
  PasswordInputToggle,
} from "@ui-sdk/react/password-input";

/**
 * PasswordField — the app's single password-entry control, on
 * @ui-sdk/react's Password Input (slice 4). Masked by default: the
 * person typing may reveal their own entry with the eye toggle, but a
 * password is never rendered in plain text just because a form happens
 * to hold it. Used for agency setup, platform agency creation, employee
 * activation, and sign-in so credentials stay masked while the rest of
 * the form is filled in.
 *
 * The SDK toggle keeps the caret and focus in the field on a pointer
 * press, wires its own aria-pressed/aria-controls, and re-hides the
 * password when the form submits. The toggle's name follows the app's
 * existing pattern — "Show password" / "Hide password" by state.
 */
export default function PasswordField({
  id,
  label,
  value,
  onChange,
  minLength,
  required,
  autoComplete = "new-password",
  tag,
  hint,
  error,
}: {
  id?: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  minLength?: number;
  required?: boolean;
  autoComplete?: string;
  /** Words beside the label, such as "Required" (kept out of the label itself). */
  tag?: ReactNode;
  /** The rule, shown before anything is typed. */
  hint?: string;
  error?: string;
}) {
  const autoId = useId();
  const inputId = id ?? autoId;
  const hintId = `${inputId}-hint`;
  const errorId = `${inputId}-error`;
  const describedBy = [hint && hintId, error && errorId].filter(Boolean).join(" ") || undefined;
  return (
    <div className="form-label">
      {tag ? (
        <div className="field-head">
          <label htmlFor={inputId}>{label}</label>
          {tag}
        </div>
      ) : (
        <label htmlFor={inputId}>{label}</label>
      )}
      {hint && <p className="form-help" id={hintId}>{hint}</p>}
      <PasswordInput
        className="password-field"
        value={value}
        onValueChange={(next) => onChange(next)}
        autoComplete={autoComplete}
        required={required}
      >
        <PasswordInputControl
          id={inputId}
          minLength={minLength}
          aria-describedby={describedBy}
          aria-invalid={error ? true : undefined}
        />
        <PasswordInputToggle
          render={(props, state) => (
            <button
              {...props}
              className="password-toggle"
              aria-label={state.visible ? "Hide password" : "Show password"}
            >
              {state.visible ? (
                <EyeOff size={20} aria-hidden="true" />
              ) : (
                <Eye size={20} aria-hidden="true" />
              )}
            </button>
          )}
        />
      </PasswordInput>
      {error && <FieldError id={errorId}>{error}</FieldError>}
    </div>
  );
}
