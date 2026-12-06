import { useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { builtinWidgets } from "../../../widgets/catalog";
import { useWidgetState } from "../../../widgets/useWidgetState";
import { WidgetView } from "../../../widgets/WidgetView";

export function WidgetSettings() {
  const state = useWidgetState();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const canEdit = isTauri() && !!state && !busy;

  const change = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (error) {
      setError(String(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="s-body">
      <h3>Widgets</h3>
      {error && <p className="action-error s-error" role="alert">{error}</p>}
      {!state && <p className="s-hint" role="status">Loading widgets…</p>}
      {state && (
        <>
          <div className="w-gallery">
            {builtinWidgets.map((widget) => {
              const added = state.layout.some(({ kind }) => kind === widget.id);
              return (
                <article key={widget.id} className={`w-card${added ? " is-added" : ""}`}>
                  <div className="w-stage">
                    <div className="w-bar" inert><WidgetView widget={widget} demo /></div>
                  </div>
                  <div className="w-info">
                    <div className="w-details">
                      <span className="s-label" title={widget.description}>{widget.name}</span>
                    </div>
                    <div className="w-actions">
                      <button
                        className={`s-button${added ? " s-button--quiet" : ""}`}
                        disabled={!canEdit}
                        aria-label={`${added ? "Remove" : "Add"} ${widget.name}`}
                        onClick={() => void change(() => invoke(added ? "remove_widget" : "add_widget", { kind: widget.id }))}
                      >
                        {added ? "Remove" : "Add"}
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
          <p className="s-hint">Drag any widget along the bar to arrange them in any order.</p>
        </>
      )}
    </div>
  );
}
