import { useRef, useState } from "react";
import { ORIGINAL_PALETTE, ROOM_TYPES, type Dataset, type RoomType, type SessionSpec } from "./api";
import { EntryForm, type Edit, type Resource } from "./EntryForm";

type Session = { kind: SessionSpec["kind"] | ""; hours: number | ""; lecturer: string; room_type: RoomType | "" };
const blank = (): Session => ({ kind: "", hours: "", lecturer: "", room_type: "" });

export function CourseEntry({ draft, edit, notify }: { draft: Dataset; edit: Edit; notify: (message: string) => void }) {
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [cohorts, setCohorts] = useState<string[]>([]);
  const [sessions, setSessions] = useState([blank()]);
  const [index, setIndex] = useState(0);
  const [adding, setAdding] = useState<Resource | null>(null);
  const [error, setError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const first = useRef<HTMLInputElement>(null);
  const current = sessions[index];
  const update = (patch: Partial<Session>) => {
    setSessions(rows => rows.map((row, i) => i === index ? { ...row, ...patch } : row));
    setError("");
  };
  const addButton = (section: Resource, label: string) => (
    <button type="button" onClick={() => {
      setAdding(section);
      dialog.current?.showModal();
      requestAnimationFrame(() => dialog.current?.querySelector("input")?.focus());
    }}>+ {label}</button>
  );

  function addCourse() {
    const clean = code.trim();
    if (!/^[A-Za-z0-9]{2,12}$/.test(clean)) return setError("Use 2–12 letters or digits for the course code.");
    if (!name.trim()) return setError("Enter a course name.");
    if (draft.sessions.some(s => s.code.toLowerCase() === clean.toLowerCase())) {
      return setError(`${clean} already exists. Add more sessions in Entered data.`);
    }
    if (!cohorts.length || cohorts.some(c => !draft.cohorts.includes(c))) return setError("Choose the attending cohorts.");
    const used = new Set(draft.sessions.filter(s => s.cohorts.some(c => cohorts.includes(c))).map(s => s.color));
    const color = ORIGINAL_PALETTE.find(c => !used.has(c)) ?? ORIGINAL_PALETTE[0];
    const created: SessionSpec[] = [];
    for (const [i, row] of sessions.entries()) {
      const { kind, hours, room_type, lecturer } = row;
      if (!kind || !hours || !room_type || !draft.lecturers.some(l => l.id === lecturer) ||
          !draft.rooms.some(r => r.type === room_type)) {
        setIndex(i);
        return setError(`Complete session ${i + 1}. Choose a type, hours, lecturer and available room type.`);
      }
      created.push({
        id: Math.random().toString(36).slice(2, 10), code: clean, name: name.trim(), kind, hours, room_type, lecturer,
        cohorts: [...cohorts], color, assistants: [], retaker_cohorts: [], elective_group: null, shared_with: null,
        required_hours: null, required_practical_hours: null,
      });
    }
    edit(d => d.sessions.unshift(...created));
    setCode("");
    setName("");
    setCohorts([]);
    setSessions([blank()]);
    setIndex(0);
    setError("");
    notify(`${clean} added`);
    first.current?.focus();
  }

  return (
    <>
      <form className="card course-entry" onSubmit={event => { event.preventDefault(); addCourse(); }} onInput={() => setError("")}>
        <div className="course-fields">
          <label>Course code<input ref={first} value={code} onChange={e => setCode(e.target.value)} placeholder="CS204" maxLength={12} /></label>
          <label>Course name<input value={name} onChange={e => setName(e.target.value)} placeholder="Data Structures" maxLength={90} /></label>
          <div>
            <label htmlFor="cohort-select">Cohorts attending</label>
            <div className="entry-pair">
              <select id="cohort-select" value="" onChange={e => setCohorts([...cohorts, e.target.value])}>
                <option value="" disabled>{cohorts.length ? "Select another" : "Select a cohort"}</option>
                {draft.cohorts.filter(c => !cohorts.includes(c)).map(c => <option key={c}>{c}</option>)}
              </select>
              {addButton("cohorts", "Cohort")}
            </div>
            {cohorts.length > 0 && <div className="selected-cohorts">{cohorts.map(c =>
              <button key={c} type="button" className="chip on" aria-label={`Remove ${c}`}
                onClick={() => setCohorts(cohorts.filter(item => item !== c))}>{c} ×</button>)}</div>}
          </div>
        </div>
        <div className="session-nav">
          <strong>Weekly sessions</strong>
          <select aria-label="Current session" value={index} onChange={e => setIndex(Number(e.target.value))}>
            {sessions.map((s, i) => <option key={i} value={i}>Session {i + 1} {s.kind && `· ${s.kind}`}</option>)}
          </select>
          <button type="button" onClick={() => { setSessions([...sessions, blank()]); setIndex(sessions.length); setError(""); }}>+ Session</button>
          {sessions.length > 1 && <button type="button" className="ghost danger" onClick={() => {
            setSessions(sessions.filter((_, i) => i !== index));
            setIndex(Math.max(0, index - 1));
            setError("");
          }}>Remove session</button>}
        </div>
        <div className="session-fields">
          <label>Session type<select value={current.kind} onChange={e => update({ kind: e.target.value as Session["kind"] })}>
            <option value="">Choose type</option><option value="theory">Theory</option><option value="practical">Practical</option>
          </select></label>
          <label>Hours per week<select value={current.hours} onChange={e => update({ hours: Number(e.target.value) || "" })}>
            <option value="">Hours</option>{[1,2,3,4,5,6,7,8].map(h => <option key={h}>{h}</option>)}
          </select></label>
          <div><label htmlFor="course-lecturer">Lecturer</label>
            <div className="entry-pair">
              <select id="course-lecturer" value={current.lecturer} onChange={e => update({ lecturer: e.target.value })}>
                <option value="">Choose lecturer</option>
                {draft.lecturers.map(l => <option key={l.id} value={l.id}>{l.id} — {l.name}</option>)}
              </select>
              {addButton("lecturers", "Lecturer")}
            </div>
          </div>
          <div><label htmlFor="course-room">Room type</label>
            <div className="entry-pair">
              <select id="course-room" value={current.room_type} onChange={e => update({ room_type: e.target.value as RoomType })}>
                <option value="">Choose room type</option>
                {ROOM_TYPES.map(t => <option key={t.id} value={t.id} disabled={!draft.rooms.some(r => r.type === t.id)}>{t.label}</option>)}
              </select>
              {addButton("rooms", "Room")}
            </div>
          </div>
        </div>
        <div className="entry-submit">
          {error ? <span role="alert" className="error">{error}</span> :
            <span className="muted small">{sessions.length} session{sessions.length > 1 ? "s" : ""} · {sessions.reduce((n,s) => n + Number(s.hours), 0)} hours per week</span>}
          <button type="submit" className="primary">Add course</button>
        </div>
      </form>
      <dialog ref={dialog} aria-labelledby="add-related" className="related-entry" onClose={() => setAdding(null)}>
        <div className="entry-submit">
          <h3 id="add-related">Add {adding === "lecturers" ? "lecturer" : adding === "rooms" ? "room" : "cohort"}</h3>
          <button type="button" className="ghost" onClick={() => dialog.current?.close()}>Cancel</button>
        </div>
        {adding && <EntryForm section={adding} draft={draft} edit={edit} onAdded={(value, type) => {
          if (adding === "cohorts") setCohorts([...cohorts, value]);
          if (adding === "lecturers") update({ lecturer: value });
          if (type) update({ room_type: type });
          setError("");
          dialog.current?.close();
        }} />}
      </dialog>
    </>
  );
}
