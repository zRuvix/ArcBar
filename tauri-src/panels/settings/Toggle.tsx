import { useId } from "react";
import { Glass, Switch } from "glisse";

/** A settings row on glass: a label, an optional hint and a glass switch.
 *  The whole row is its label, so a click anywhere on it flips the switch. */
export function Toggle({
  label,
  hint,
  on,
  onChange,
}: {
  label: string;
  hint?: string;
  on: boolean;
  onChange: (v: boolean) => void;
}) {
  const id = useId();
  return (
    <Glass className="s-row s-toggle">
      <label className="s-row-hit" htmlFor={id}>
        <span className="s-text">
          <span className="s-label">{label}</span>
          {hint && <span className="s-hint">{hint}</span>}
        </span>
        <Switch id={id} aria-label={label} checked={on} onCheckedChange={onChange} />
      </label>
    </Glass>
  );
}
