import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { queueSave } from "./Autosave";
import { DeleteButton, dismissBackdrop } from "./Controls";
import type { Dataset, Rules, SessionSpec } from "./api";
import type { Edit, Resource } from "./EntryForm";

type Props = {
  section: Resource;
  index: number;
  draft: Dataset;
  edit: Edit;
  rules?: Rules;
};

export function DeleteResource(props: Props) {
  const { section, index, draft } = props;
  const [open, setOpen] = useState(false);
  const label = section === "lecturers" ? "lecturer " + draft.lecturers[index].id :
    section === "rooms" ? "room " + draft.rooms[index].name : "cohort " + draft.cohorts[index];
  return <>
    <DeleteButton label={"Delete " + label} onClick={() => setOpen(true)} />
    {open && <ConfirmDeletion {...props} label={label} close={() => setOpen(false)} />}
  </>;
}

function ConfirmDeletion({ section, index, draft, edit, rules, label, close }: Props & {
  label: string; close: () => void;
}) {
  const qc = useQueryClient();
  const lecturer = section === "lecturers" ? draft.lecturers[index] : undefined;
  const room = section === "rooms" ? draft.rooms[index] : undefined;
  const cohort = section === "cohorts" ? draft.cohorts[index] : undefined;
  const lastRoom = room && !draft.rooms.some((r, i) => i !== index && r.type === room.type);
  const blocks = rules?.unavailability.filter(b => b.room === room?.name) ?? [];
  const removed = draft.sessions.filter(s =>
    lecturer ? s.lecturer === lecturer.id : cohort !== undefined ? s.cohorts.includes(cohort) :
      lastRoom && s.room_type === room?.type);
  const ids = new Set(removed.map(s => s.id));
  const pairs = new Set(removed.map(s => s.shared_with).filter(Boolean));
  const updated = draft.sessions.filter(s => !ids.has(s.id) && (
    pairs.has(s.shared_with) || (room && s.required_lab === room.name) ||
    (lecturer && (s.co_lecturers?.includes(lecturer.id) || s.assistants.includes(lecturer.id))) ||
    (cohort !== undefined && s.retaker_cohorts.includes(cohort))
  ));

  function confirm() {
    edit(d => {
      d[section].splice(index, 1);
      d.sessions = d.sessions.filter(s => !ids.has(s.id));
      for (const s of d.sessions) {
        if (room && s.required_lab === room.name) s.required_lab = null;
        if (pairs.has(s.shared_with)) s.shared_with = null;
        if (lecturer) {
          s.co_lecturers = s.co_lecturers?.filter(id => id !== lecturer.id);
          s.assistants = s.assistants.filter(id => id !== lecturer.id);
        }
        if (cohort !== undefined) s.retaker_cohorts = s.retaker_cohorts.filter(c => c !== cohort);
      }
    }, "Deleted " + label);
    if (rules && room && blocks.length) {
      queueSave(qc, "rules", { ...rules, unavailability: rules.unavailability.filter(b => b.room !== room.name) });
    }
    close();
  }

  const list = (sessions: SessionSpec[]) => <ul>{sessions.map(s =>
    <li key={s.id}><b>{s.code}</b> {s.name} ({s.kind}, {s.hours} h) for {s.cohorts.join(", ")}</li>
  )}</ul>;
  return <dialog className="related-entry delete-resource" aria-labelledby="delete-title"
    ref={el => { if (el && !el.open) el.showModal(); }} onClick={dismissBackdrop} onClose={close}>
    <h3 id="delete-title">Delete {label}?</h3>
    <div className="delete-impact">
      {lecturer && <p>{lecturer.name}</p>}
      {room && <p>{lastRoom ? "This is the last room of its type." : "Other rooms of this type are available."}</p>}
      {removed.length ? <>
        <strong className="unmet">This will also delete {removed.length} {removed.length === 1 ? "session" : "sessions"}.</strong>
        {lecturer && <p>To keep a session, change its primary lecturer before deleting this record.</p>}
        {cohort !== undefined && <p>Shared sessions will be removed for all attending cohorts.</p>}
        {list(removed)}
      </> : <p>No sessions will be deleted.</p>}
      {updated.length > 0 && <>
        <strong>Sessions kept with changes</strong>
        <p>{room ? "Sessions assigned to this lab will return to automatic room assignment." : "Related staff assignments, retaker entries or practical links will be cleared."}</p>
        {list(updated)}
      </>}
      {blocks.length > 0 && <p>Blocked periods to remove: {blocks.length}.</p>}
    </div>
    <div className="entry-submit">
      <button type="button" onClick={close}>Cancel</button>
      {room && !rules ? <span role="status">Waiting for room rules…</span> :
        <button type="button" className="danger" onClick={confirm}>Delete {section === "rooms" ? "room" : lecturer ? "lecturer" : "cohort"}</button>}
    </div>
  </dialog>;
}
