import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Button, Checkbox, Spinner } from "glisse";
import { WidgetPanel } from "../../tauri-src/panels/widgets/WidgetPanel";
import { CleanerMark } from "../builtin/Cleaner";
import { CLEANER_ROOTS, formatAge, formatBytes, GROUPS, useCleanerReport, type Cleaned, type CleanerItem } from "../cleaner";
import { usePref } from "../prefs";
import "../widgets.css";

/** Look again on opening if the last look is older than this. */
const FRESH_MS = 5 * 60_000;

/**
 * Cleaner's panel: what can go, grouped (Windows, Node.js, Python, Rust,
 * other tools, project folders), each with its size and a tick. Caches and
 * temp files start ticked; a project's build folder only once it's gone
 * unused for a month. Cleaning asks once more, then deletes for good:
 * caches download again and build folders rebuild when they're next needed.
 */
export default function CleanerPanel() {
  const { report, scanning, scan } = useCleanerReport(true);
  const [roots, setRoots] = usePref<string[]>(CLEANER_ROOTS, []);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const known = useRef(new Set<string>());
  const [phase, setPhase] = useState<"idle" | "confirm" | "cleaning">("idle");
  const [result, setResult] = useState<Cleaned | null>(null);
  const [problem, setProblem] = useState("");

  // A new look: keep what was ticked or unticked, tick new items as suggested.
  useEffect(() => {
    if (!report) return;
    const seen = known.current;
    known.current = new Set(report.items.map((i) => i.id));
    setChosen((before) => new Set(report.items.filter((i) => (seen.has(i.id) ? before.has(i.id) : i.suggested)).map((i) => i.id)));
  }, [report]);

  const items = report?.items ?? [];
  const picked = useMemo(() => items.filter((i) => chosen.has(i.id)), [items, chosen]);
  const pickedBytes = picked.reduce((sum, i) => sum + i.bytes, 0);
  const foundBytes = items.reduce((sum, i) => sum + i.bytes, 0);
  const toggle = (ids: string[], on: boolean) =>
    setChosen((before) => {
      const next = new Set(before);
      ids.forEach((id) => (on ? next.add(id) : next.delete(id)));
      return next;
    });

  const addFolder = async () => {
    const folder = await invoke<string | null>("cleaner_pick_folder").catch(() => null);
    if (!folder) return;
    if (/^[a-z]:\\?$/i.test(folder)) return setProblem("Pick a folder, not a whole drive: looking through a drive takes very long.");
    setProblem("");
    if (!roots.some((r) => r.toLowerCase() === folder.toLowerCase())) setRoots([...roots, folder]);
  };

  const clean = async () => {
    setPhase("cleaning");
    setProblem("");
    try {
      setResult(await invoke<Cleaned>("cleaner_clean", { ids: picked.map((i) => i.id) }));
    } catch {
      setProblem("Couldn't clean. Look again and try once more.");
    } finally {
      setPhase("idle");
    }
  };

  return (
    <WidgetPanel
      panel="cleaner"
      title="Cleaner"
      className="cleaner-panel"
      logo={<CleanerMark size={20} />}
      onOpen={() => {
        setPhase("idle");
        setResult(null);
        setProblem("");
        if (!report || Date.now() - report.checkedAt > FRESH_MS) void scan();
      }}
      actions={
        <Button size="sm" className="widget-panel-button" loading={scanning} disabled={phase === "cleaning"} onClick={() => void scan()}>
          {scanning ? "Looking" : "Look again"}
        </Button>
      }
    >
      {/* The total and the action stay at the top, however long the list. */}
      <div className={`cleaner-summary${phase === "confirm" ? " is-confirming" : ""}`}>
        {phase === "confirm" ? (
          <>
            <p>Delete {formatBytes(pickedBytes)} for good? Caches download again and build folders rebuild when needed.</p>
            <div className="cleaner-actions">
              <Button size="sm" onClick={() => setPhase("idle")}>Cancel</Button>
              <Button size="sm" variant="filled" className="cleaner-delete" onClick={() => void clean()}>
                Delete
              </Button>
            </div>
          </>
        ) : (
          <>
            <span className="cleaner-total">
              <b>{report ? formatBytes(pickedBytes) : "…"}</b>
              <span>{report ? `ticked of ${formatBytes(foundBytes)}` : "Looking for junk…"}</span>
            </span>
            <Button
              size="sm"
              variant="filled"
              className="cleaner-go"
              disabled={!picked.length || scanning || phase === "cleaning"}
              onClick={() => setPhase("confirm")}
            >
              {phase === "cleaning" ? (
                <>
                  <Spinner size="sm" /> Cleaning
                </>
              ) : (
                "Clean"
              )}
            </Button>
          </>
        )}
      </div>

      {result && (
        <p className="widget-panel-note cleaner-result" role="status">
          Freed {formatBytes(result.freed)}.
          {result.skipped > 0 && ` ${result.skipped.toLocaleString()} file${result.skipped === 1 ? " was" : "s were"} in use and stayed.`}
        </p>
      )}
      {problem && <p className="widget-panel-note is-problem" role="alert">{problem}</p>}

      {GROUPS.map(({ id, label }) => {
        const rows = items.filter((i) => i.group === id);
        const isProjects = id === "projects";
        if (!rows.length && !isProjects) return null;
        const ticked = rows.filter((i) => chosen.has(i.id)).length;
        // One item: no header repeating it; the row says which tool it's from.
        if (rows.length === 1 && !isProjects) {
          const [item] = rows;
          return (
            <section className="cleaner-group" key={id} aria-label={label}>
              <Row item={item} group={label} on={chosen.has(item.id)} onChange={(on) => toggle([item.id], on)} />
            </section>
          );
        }
        return (
          <section className="cleaner-group" key={id} aria-label={label}>
            <header className="cleaner-group-head">
              {rows.length > 0 && (
                <Checkbox
                  aria-label={`All of ${label}`}
                  checked={ticked === rows.length}
                  indeterminate={ticked > 0 && ticked < rows.length}
                  onCheckedChange={(on) => toggle(rows.map((r) => r.id), on)}
                />
              )}
              <h2>{label}</h2>
              {isProjects ? (
                <Button size="sm" className="cleaner-add" onClick={() => void addFolder()}>
                  Add folder
                </Button>
              ) : (
                <span className="cleaner-size">{formatBytes(rows.reduce((sum, r) => sum + r.bytes, 0))}</span>
              )}
            </header>
            {isProjects && !roots.length && (
              <p className="widget-panel-note">
                Pick the folders your projects live in to find their node_modules, Rust target and Python cache folders.
              </p>
            )}
            {isProjects && roots.length > 0 && !rows.length && report && (
              <p className="widget-panel-note">No build folders in {roots.length === 1 ? roots[0] : `${roots.length} folders`}.</p>
            )}
            {isProjects && report?.partial && (
              <p className="widget-panel-note">Stopped looking partway: these folders hold a lot. Pick smaller ones to see everything.</p>
            )}
            {rows.map((item) => (
              <Row key={item.id} item={item} on={chosen.has(item.id)} onChange={(on) => toggle([item.id], on)} />
            ))}
          </section>
        );
      })}

    </WidgetPanel>
  );
}

function Row({ item, group, on, onChange }: { item: CleanerItem; group?: string; on: boolean; onChange: (on: boolean) => void }) {
  const files = `${item.files.toLocaleString()} file${item.files === 1 ? "" : "s"}`;
  return (
    <label className="cleaner-row" title={`${item.detail}\n${files}`}>
      <Checkbox checked={on} onCheckedChange={onChange} />
      <span className="cleaner-row-name">
        <span className="cleaner-row-label">{item.label}</span>
        {item.kind ? (
          <small>
            {item.kind}
            {item.lastUsed ? ` · ${formatAge(item.lastUsed)}` : ""}
          </small>
        ) : (
          group && <small>{group}</small>
        )}
      </span>
      <span className="cleaner-size">{formatBytes(item.bytes)}</span>
    </label>
  );
}
