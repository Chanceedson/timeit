import { useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { DeleteButton, dismissBackdrop } from "./Controls";
import { EntryForm, type Edit } from "./EntryForm";
import type { Dataset, SessionSpec } from "./api";

type Team = Pick<SessionSpec, "lecturer" | "co_lecturers" | "assistants">;
type Role = "lecturer" | "co-lecturer" | "assistant";

export function TeachingTeam({ team, draft, change, edit, sessionId, error }: {
  team: Team; draft: Dataset; change: (team: Team) => void; edit: Edit; sessionId?: string; error?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [role, setRole] = useState<Role | null>(null);
  const [register, setRegister] = useState(false);
  const [search, setSearch] = useState("");
  const { lecturer, co_lecturers = [], assistants } = team;
  const assigned = new Set([lecturer, ...co_lecturers, ...assistants]);
  const available = !role ? [] : draft.lecturers.filter(l => !assigned.has(l.id) &&
    (l.id + " " + l.name).toLowerCase().includes(search.trim().toLowerCase()));
  const open = (next: Role, trigger: HTMLButtonElement) => {
    setRole(next);
    setRegister(false);
    setSearch("");
    requestAnimationFrame(() => {
      const menu = dialog.current;
      if (!menu) return;
      const rect = trigger.getBoundingClientRect();
      const above = rect.top > window.innerHeight - rect.bottom;
      const space = above ? rect.top : window.innerHeight - rect.bottom;
      if (space >= 310) {
        menu.style.margin = "0";
        menu.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - 448)) + "px";
        menu.style.maxHeight = (space - 14) + "px";
        menu.style.top = above ? "auto" : rect.bottom + 4 + "px";
        menu.style.bottom = above ? window.innerHeight - rect.top + 4 + "px" : "auto";
      }
      menu.showModal();
      menu.querySelector("input")?.focus();
    });
  };
  function assign(id: string): Team {
    if (role === "assistant") return { lecturer, co_lecturers, assistants: [...assistants, id] };
    if (role === "co-lecturer") return { lecturer, co_lecturers: [...co_lecturers, id], assistants };
    return { lecturer: id, co_lecturers, assistants };
  }
  function choose(id: string) {
    change(assign(id));
    dialog.current?.close();
  }
  const chip = (id: string, label: string, remove?: () => void) => {
    const person = draft.lecturers.find(l => l.id === id);
    return <span className="assigned" key={id} title={person?.name}>
      {id}
      {remove && <DeleteButton label={`Remove ${label} ${id}`} onClick={remove} />}
    </span>;
  };
  return <div className="teaching-team">
    <div className="team-line" role="group" aria-label="Lecturer">
      <span>Lecturer</span>
      {lecturer && chip(lecturer, 'lecturer', sessionId && !co_lecturers.length ? undefined : () =>
        change({ lecturer: co_lecturers[0] ?? '', co_lecturers: co_lecturers.slice(1), assistants }))}
      <button type="button" aria-invalid={!!error} aria-haspopup="dialog" onClick={e => open("lecturer", e.currentTarget)}>
        {lecturer ? 'Change lecturer' : '+ Lecturer'}
      </button>
      {error && <span className="field-error" role="alert">{error}</span>}
    </div>
    <div className="team-line" role="group" aria-label="Co-lecturers">
      <span>Co-lecturers</span>
      {co_lecturers.map(id => chip(id, "co-lecturer", () => change({ lecturer, co_lecturers: co_lecturers.filter(x => x !== id), assistants })))}
      <button type="button" aria-haspopup="dialog" onClick={e => open("co-lecturer", e.currentTarget)}>+ Co-lecturer</button>
    </div>
    <div className="team-line" role="group" aria-label="Teaching assistants">
      <span>Teaching assistants</span>
      {assistants.map(id => chip(id, "assistant", () => change({ lecturer, co_lecturers, assistants: assistants.filter(x => x !== id) })))}
      <button type="button" aria-haspopup="dialog" onClick={e => open("assistant", e.currentTarget)}>+ Assistant</button>
    </div>
    {role && createPortal(<dialog onClick={dismissBackdrop} onClose={() => setRole(null)} className="related-entry staff-picker" ref={dialog} aria-labelledby={title}>
      <div className="entry-submit">
        <h3 id={title}>{register ? "Register lecturer" : role === "assistant" ? "Add teaching assistant" :
          role === "co-lecturer" ? "Add co-lecturer" : lecturer ? "Change lecturer" : "Add lecturer"}</h3>
        <button type="button" className="ghost" onClick={() => dialog.current?.close()}>Cancel</button>
      </div>
      {register ? <EntryForm section="lecturers" draft={draft} edit={(create, message) => edit(d => {
        create(d);
        // Register and assign in one autosave, so neither change overwrites the other.
        if (sessionId) Object.assign(d.sessions.find(s => s.id === sessionId)!, assign(d.lecturers[0].id));
      }, message)} onAdded={id => {
        if (!sessionId) change(assign(id));
        dialog.current?.close();
        setRegister(false);
      }} /> : <>
        <input type="search" className="staff-search" aria-label="Search registered lecturers" placeholder="Search name or initials"
          value={search} onChange={e => setSearch(e.target.value)} onKeyDown={e => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              dialog.current?.querySelector<HTMLButtonElement>(".staff-results button")?.focus();
            }
            if (e.key === "Enter" && available.length === 1) choose(available[0].id);
          }} />
        <div className="staff-results" onKeyDown={e => {
          if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
          e.preventDefault();
          const button = e.target as HTMLButtonElement;
          const next = e.key === "ArrowDown" ? button.nextElementSibling : button.previousElementSibling;
          if (next instanceof HTMLButtonElement) next.focus();
          else dialog.current?.querySelector("input")?.focus();
        }}>
          {available.map(l => <button type="button" key={l.id} onClick={() => choose(l.id)}>{l.id} — {l.name}</button>)}
          {!available.length && <p className="muted">No unassigned lecturers found.</p>}
        </div>
        <button type="button" onClick={() => {
          dialog.current?.removeAttribute("style");
          setRegister(true);
          requestAnimationFrame(() => dialog.current?.querySelector("input")?.focus());
        }}>Register new lecturer</button>
      </>}
    </dialog>, document.body)}
  </div>;
}
