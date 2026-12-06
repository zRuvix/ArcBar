/** A settings row with a label, an optional hint and an on/off switch. */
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
  return (
    <button className="s-row s-toggle" role="switch" aria-checked={on} onClick={() => onChange(!on)}>
      <span className="s-text">
        <span className="s-label">{label}</span>
        {hint && <span className="s-hint">{hint}</span>}
      </span>
      <span className={`switch${on ? " is-on" : ""}`}>
        <span className="knob" />
      </span>
    </button>
  );
}
