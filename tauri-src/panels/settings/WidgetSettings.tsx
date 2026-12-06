import { useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { builtinWidgets } from "../../../widgets/catalog";
import { useWidgetState } from "../../../widgets/useWidgetState";
import { WidgetView } from "../../../widgets/WidgetView";
import type { DockStyle } from "../../shared/hooks";

export function WidgetSettings({ dockStyle }: { dockStyle: DockStyle }) {
  const state = useWidgetState();
  const picker = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const canEdit = isTauri() && !!state && !busy;

  const change = async (action: () => Promise<unknown>, message = "") => {
    setBusy(true);
    setError("");
    setStatus("");
    try {
      await action();
      setStatus(message);
    } catch (error) {
      setError(String(error));
    } finally {
      setBusy(false);
    }
  };

  const importFile = (file: File) => change(async () => {
    if (file.size > 16_384) throw new Error("Widget files must be 16 KiB or smaller.");
    const contents = await file.text();
    await invoke("install_widget", { contents });
  }, "Widget file imported.");

  const widgets = [...builtinWidgets, ...(state?.installed ?? [])];

  return (
    <div className="s-body">
      <div className="w-heading">
        <h3>Widgets</h3>
        <input
          ref={picker}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) void importFile(file);
          }}
        />
        <button className="s-button" disabled={!canEdit} onClick={() => picker.current?.click()}>
          Install widget…
        </button>
      </div>
      {error && <p className="action-error s-error" role="alert">{error}</p>}
      {status && <p className="s-hint" role="status">{status}</p>}
      {!state && <p className="s-hint" role="status">Loading widgets…</p>}
      {state && (
        <>
          <div className="w-gallery">
            {widgets.map((widget) => {
              const added = state.layout.some(({ kind }) => kind === widget.id);
              const installed = !("view" in widget);
              const dataHost = installed && widget.display.type === "json" ? new URL(widget.display.url).hostname : null;
              return (
                <article key={widget.id} className={`w-card${added ? " is-added" : ""}`}>
                  <div className="w-stage">
                    <div className="w-bar" data-style={dockStyle} inert><WidgetView widget={widget} demo /></div>
                  </div>
                  <div className="w-info">
                    <div className="w-details">
                      <span className="s-label" title={widget.description}>{widget.name}</span>
                      {dataHost && <span className="s-hint">Data from {dataHost}</span>}
                    </div>
                    <div className="w-actions">
                      {installed && (
                        <button
                          className="s-button s-button--quiet"
                          disabled={!canEdit}
                          aria-label={`Uninstall ${widget.name}`}
                          onClick={() => void change(() => invoke("uninstall_widget", { id: widget.id }))}
                        >
                          Uninstall
                        </button>
                      )}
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
