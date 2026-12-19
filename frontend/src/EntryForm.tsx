import { useRef, useState } from "react";
import { ROOM_TYPES, type Dataset, type RoomType } from "./api";

export type Resource = "cohorts" | "lecturers" | "rooms";
export type Edit = (change: (draft: Dataset) => void) => void;
const labels = { cohorts: "cohort", lecturers: "lecturer", rooms: "room" };

export function EntryForm({ section, draft, edit, onAdded }: {
  section: Resource;
  draft: Dataset;
  edit: Edit;
  onAdded: (value: string, type?: RoomType) => void;
}) {
  const first = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  const lecturer = section === "lecturers";
  const room = section === "rooms";
  const label = labels[section];

  return (
    <form className="entry-fields" onInput={() => setError("")} onSubmit={(event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const data = new FormData(form);
      const value = String(data.get("value")).trim();
      const name = String(data.get("name") ?? "").trim();
      const type = data.get("type") as RoomType | null;
      const existing = lecturer ? draft.lecturers.map(l => l.id) : room ? draft.rooms.map(r => r.name) : draft.cohorts;
      if (!value || (lecturer && !name)) return setError("Complete all fields.");
      if (existing.some(item => item.toLowerCase() === value.toLowerCase())) {
        return setError(`${value} already exists. Choose another ${lecturer ? "set of initials" : "name"}.`);
      }
      edit(d => {
        if (lecturer) d.lecturers.unshift({ id: value, name });
        else if (room && type) d.rooms.unshift({ name: value, type });
        else d.cohorts.unshift(value);
      });
      form.reset();
      first.current?.focus();
      onAdded(value, type ?? undefined);
    }}>
      <label>{lecturer ? "Initials" : room ? "Room name" : "Cohort name"}
        <input ref={first} required name="value" placeholder={lecturer ? "JD" : room ? "Lab-A" : "ECE-Y3"}
          pattern={lecturer ? "[A-Za-z0-9]{1,12}" : room ? "[A-Za-z0-9_\\-]{1,30}" : undefined}
          title={lecturer ? "Use 1–12 letters or digits" : room ? "Use 1–30 letters, digits, underscores or hyphens" : undefined} />
      </label>
      {lecturer && <label>Full name<input required name="name" maxLength={80} placeholder="Dr. Jane Doe" /></label>}
      {room && <label>Room type<select required name="type" defaultValue="">
        <option value="">Choose a type</option>
        {ROOM_TYPES.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}
      </select></label>}
      <button className="primary" type="submit">Add {label}</button>
      {error && <p role="alert" className="error">{error}</p>}
    </form>
  );
}
