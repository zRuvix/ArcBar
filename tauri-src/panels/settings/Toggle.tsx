import { useId } from "react";
import { Glass, Switch } from "glisse";

/** A settings row on glass: a label, an optional hint and a glass switch.
 *  The whole row is its label, so a click anywhere on it flips the switch. */
export function Toggle({
  bare,
  label,
  hint,
  on,
  disabled,
  onChange,
}: {
  /** Inside a card already: a plain row, not glass of its own. */
  bare?: boolean;
  label: string;
  hint?: string;
  on: boolean;
  /** Can't be changed here (the hint says why). */
  disabled?: boolean;
  onChange: (v: boolean) => void;
}) {
  const id = useId();
  const Row = bare ? "div" : Glass;
  return (
    <Row className={`s-row s-toggle${bare ? " is-bare" : ""}`}>
      <label className="s-row-hit" htmlFor={id}>
        <span className="s-text">
          <span className="s-label">{label}</span>
          {hint && <span className="s-hint">{hint}</span>}
        </span>
        <Switch id={id} aria-label={label} checked={on} disabled={disabled} onCheckedChange={onChange} />
      </label>
    </Row>
  );
}
