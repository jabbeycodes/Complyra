/**
 * Why the last save on a binder row did not go through, said in that row. The
 * binder is long: a message above it is out of sight of the button pressed.
 */
import { AlertTriangle } from "lucide-react";
import "./binderRowError.css";

export interface RowError {
  itemKey: string;
  message: string;
}

export function BinderRowError({ error, itemKey }: { error: RowError | null; itemKey: string }) {
  if (error?.itemKey !== itemKey) return null;
  return (
    <span className="binder-row-error" role="alert">
      <AlertTriangle size={18} aria-hidden="true" />
      <span>{error.message}</span>
    </span>
  );
}
