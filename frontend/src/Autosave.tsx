import { useEffect, useState, useSyncExternalStore } from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { groupError } from "./SessionGroups";
import { requirementErrors } from "./WeeklyHours";
import { api, type Dataset, type Rules } from "./api";

// Unsubmitted creation fields stay in this browser tab and never enter the solver.
const formPrefix = "timetable.entry.";
export function useEntryDraft<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => {
    try { return JSON.parse(sessionStorage.getItem(formPrefix + key) ?? "null") ?? initial; }
    catch { return initial; }
  });
  useEffect(() => {
    try { sessionStorage.setItem(formPrefix + key, JSON.stringify(value)); }
    catch { /* The current form still works when browser storage is disabled. */ }
  }, [key, value]);
  return [value, setValue] as const;
}

export function clearEntryDrafts() {
  try {
    for (const key of Object.keys(sessionStorage)) {
      if (key.startsWith(formPrefix)) sessionStorage.removeItem(key);
    }
  } catch { /* Nothing persisted in this browser. */ }
}

type Pending = { dataset?: Dataset; rules?: Rules };
type Key = keyof Pending;
const storageKey = "timetable.pending.v1";
function restore(): Pending {
  try { return JSON.parse(sessionStorage.getItem(storageKey) ?? "{}"); }
  catch { return {}; }
}
let pending = restore();
let feedback = "";
let failure = "";
let added = "";
let running: Promise<boolean> | undefined;
let timer: number;
let clearTimer: number;
let version = 0;
let textInput = false;
const listeners = new Set<() => void>();
function publish() {
  version++;
  listeners.forEach(fn => fn());
}
function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
function remember() {
  try {
    if (pending.dataset || pending.rules) sessionStorage.setItem(storageKey, JSON.stringify(pending));
    else sessionStorage.removeItem(storageKey);
  } catch { /* The in-memory queue and unload guard remain active. */ }
}
export function usePending() {
  useSyncExternalStore(subscribe, () => version);
  return pending;
}

export function hasUnsavedChanges() {
  return !!(pending.dataset || pending.rules || running);
}
export function queueSave<K extends Key>(qc: QueryClient, key: K, next: NonNullable<Pending[K]>, message = "") {
  pending = { ...pending, [key]: next };
  remember();
  qc.setQueryData(["schedule"], null);
  window.clearTimeout(timer);
  window.clearTimeout(clearTimer);
  failure = "";
  feedback = "Saving…";
  added = message || added;
  publish();
  timer = window.setTimeout(() => void flush(qc), textInput ? 650 : 0);
}

async function drain(qc: QueryClient) {
  while (pending.dataset || pending.rules) {
    const key = pending.dataset ? "dataset" : "rules";
    const value = pending[key]!;
    try {
      await qc.cancelQueries({ queryKey: [key] });
      if (key === "dataset") {
        const data = value as Dataset;
        for (const s of data.sessions) {
          const requirements = requirementErrors(s.required_hours, s.required_practical_hours);
          if (!/^[A-Za-z0-9]{2,12}$/.test(s.code) || !s.name.trim() || !s.cohorts.length || requirements.total ||
              requirements.practical || groupError(s, data.sessions)) {
            feedback = `Unsaved changes. Check ${s.code || s.name} in Entered data.`;
            added = "";
            publish();
            return false;
          }
        }
        for (const [label, names] of [
          ["cohort", data.cohorts], ["room", data.rooms.map(r => r.name)], ["lecturer initials", data.lecturers.map(l => l.id)],
        ] as const) {
          const seen = new Set<string>();
          for (const name of names) {
            const normalized = name.trim().toLowerCase();
            if (seen.has(normalized)) throw new Error(`Duplicate ${label} “${name}”. Enter a unique value.`);
            seen.add(normalized);
          }
        }
      }
      const saved = key === "dataset" ? await api.saveDataset(value as Dataset) : await api.saveRules(value as Rules);
      if (pending[key] !== value) continue;
      await qc.cancelQueries({ queryKey: [key] });
      if (pending[key] !== value) continue;
      qc.setQueryData([key], saved);
      void qc.invalidateQueries({ queryKey: ["diagnostic-health"] });
      void qc.invalidateQueries({ queryKey: ["health"] });
      if (key === "dataset") void qc.invalidateQueries({ queryKey: ["meta"] });
      delete pending[key];
      remember();
    } catch (error) {
      if (pending[key] !== value) continue;
      failure = error instanceof Error ? error.message : "Check your connection.";
      feedback = "";
      publish();
      return false;
    }
  }
  feedback = added || "Saved";
  added = "";
  publish();
  clearTimer = window.setTimeout(() => { feedback = ""; publish(); }, 2300);
  return true;
}

export function flush(qc: QueryClient): Promise<boolean> {
  window.clearTimeout(timer);
  if (running) return running;
  if (!pending.dataset && !pending.rules) return Promise.resolve(true);
  feedback = "Saving…";
  failure = "";
  publish();
  running = drain(qc).finally(() => { running = undefined; });
  return running;
}

export function SaveFeedback() {
  const qc = useQueryClient();
  usePending();
  useEffect(() => {
    void flush(qc);
    const protect = (event: BeforeUnloadEvent) => {
      if (pending.dataset || pending.rules) {
        event.preventDefault();
        event.returnValue = true;
      }
    };
    const trackInput = (event: Event) => {
      textInput = event.target instanceof HTMLInputElement && ["text", "number", "search"].includes(event.target.type);
      queueMicrotask(() => { textInput = false; });
    };
    document.addEventListener("input", trackInput, true);
    const blur = () => { if (!failure) void flush(qc); };
    window.addEventListener("beforeunload", protect);
    document.addEventListener("focusout", blur);
    return () => {
      document.removeEventListener("input", trackInput, true);
      document.removeEventListener("focusout", blur);
      window.removeEventListener("beforeunload", protect);
    };
  }, [qc]);
  return (
    <div className="save-feedback" role="status">
      {failure ? <div className="save-error" role="alert">
        Couldn’t save {pending.dataset ? "data" : "rules"}. {failure}
        <button type="button" onClick={() => void flush(qc)}>Retry</button>
      </div> : feedback.startsWith("Unsaved") ? <div className="save-error">{feedback}</div>
        : feedback && <span>{feedback === "Saving…" ? feedback : "✓ " + feedback}</span>}
    </div>
  );
}

export function GenerateButton({ longer = false }: { longer?: boolean }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  return <button type="button" className="primary" onClick={async () => {
    const saved = await flush(qc);
    const field = document.querySelector<HTMLElement>('.data-editor:not([hidden]) section[id^="course:"] [aria-invalid="true"]');
    if (field) {
      const panel = field.closest('.course-card')?.querySelector<HTMLDetailsElement>('.course-panel');
      if (panel) panel.open = true;
      const details = field.closest("details");
      if (details) details.open = true;
      field.focus({ preventScroll: true });
      field.scrollIntoView({ block: "center" });
      return;
    }
    if (!saved) return;
    qc.setQueryData(["autorun"], longer ? 60 : 20);
    navigate({ to: "/timetable" });
  }}>{longer ? "Retry with 60 seconds" : "Generate timetable"}</button>;
}
