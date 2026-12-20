import { useEffect, useRef, useState } from "react";
import { dismissBackdrop } from "./Controls";
import { ORIGINAL_PALETTE, ROOM_TYPES, type Dataset, type RoomType, type SessionSpec } from "./api";

interface DraftSession {
  key: string;
  kind: "theory" | "practical";
  hours: number;
  room_type: RoomType;
  lecturer: string;
}

const uid = () => Math.random().toString(36).slice(2, 10);

function pickColor(d: Dataset, cohorts: string[]): string {
  const used = new Set(d.sessions.filter((s) => s.cohorts.some((c) => cohorts.includes(c))).map((s) => s.color));
  return ORIGINAL_PALETTE.find((c) => !used.has(c)) ?? ORIGINAL_PALETTE[0];
}

export function AddCourseDrawer(props: {
  open: boolean;
  draft: Dataset;
  defaultCohorts: string[];
  onClose: () => void;
  onAdd: (sessions: SessionSpec[], keepOpen: boolean) => void;
}) {
  const { open, draft, defaultCohorts, onClose, onAdd } = props;
  const codeRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);

  const defaultLecturer = draft.lecturers.length === 1 ? draft.lecturers[0].id : "";
  const makeRow = (kind: "theory" | "practical" = "theory"): DraftSession => ({
    key: uid(),
    kind,
    hours: 2,
    room_type: kind === "practical" ? "technical_lab" : "lecture_room",
    lecturer: defaultLecturer,
  });

  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [cohorts, setCohorts] = useState<string[]>(defaultCohorts);
  const [customColor, setCustomColor] = useState<string | null>(null);
  const [rows, setRows] = useState<DraftSession[]>(() => [makeRow("theory")]);
  const [error, setError] = useState<string | null>(null);

  const resetForm = (keepCohorts: string[]) => {
    setCode("");
    setName("");
    setCohorts(keepCohorts);
    setCustomColor(null);
    setRows([makeRow("theory")]);
    setError(null);
    requestAnimationFrame(() => codeRef.current?.focus());
  };

  useEffect(() => {
    if (open) {
      resetForm(defaultCohorts);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (open && dialog && !dialog.open) dialog.showModal();
    if (!open && dialog?.open) dialog.close();
  }, [open]);

  const cleanCode = code.trim();
  const cleanName = name.trim();
  const color = customColor ?? pickColor(draft, cohorts);
  const totalHours = rows.reduce((sum, r) => sum + r.hours, 0);

  const validate = (): string | null => {
    if (!/^[A-Za-z0-9]{2,12}$/.test(cleanCode)) {
      return "Course code must be 2–12 letters or digits, with no spaces (e.g. CS204).";
    }
    if (draft.sessions.some((s) => s.code.toLowerCase() === cleanCode.toLowerCase())) {
      return `Course ${cleanCode} already exists. Add sessions directly inside its card.`;
    }
    if (!cleanName) {
      return "Enter a course name.";
    }
    if (cohorts.length === 0) {
      return "Select at least one cohort attending this course.";
    }
    if (rows.some((r) => !r.lecturer)) {
      return "Choose a lecturer for each session.";
    }
    return null;
  };

  const submit = (keepOpen: boolean) => {
    const err = validate();
    if (err) {
      setError(err);
      return;
    }
    const created: SessionSpec[] = rows.map((r) => ({
      id: uid(),
      code: cleanCode,
      name: cleanName,
      kind: r.kind,
      hours: r.hours,
      room_type: r.room_type,
      lecturer: r.lecturer,
      assistants: [],
      cohorts: [...cohorts],
      elective_group: null,
      shared_with: null,
      color,
      retaker_cohorts: [],
      required_hours: null,
      required_practical_hours: null,
    }));
    onAdd(created, keepOpen);
    if (keepOpen) {
      resetForm(cohorts);
    }
  };

  const updateRow = (key: string, patch: Partial<DraftSession>) => {
    setRows((prev) =>
      prev.map((r) => {
        if (r.key !== key) return r;
        const next = { ...r, ...patch };
        // Smart room-type pairing when toggling Theory <-> Practical
        if (patch.kind && patch.kind !== r.kind) {
          if (patch.kind === "practical" && r.room_type === "lecture_room") next.room_type = "technical_lab";
          if (patch.kind === "theory" && r.room_type !== "lecture_room") next.room_type = "lecture_room";
        }
        return next;
      }),
    );
  };

  return (
      <dialog
        ref={dialogRef}
        className="drawer"
        aria-labelledby="add-course-title"
        onClick={dismissBackdrop}
        onClose={() => { if (open) onClose(); }}
      >
        <header className="drawer-head">
          <div>
            <h3 id="add-course-title">Add course</h3>
            <p className="muted small" style={{ margin: 0 }}>
              Choose who attends and what they study each week.
            </p>
          </div>
          <button type="button" className="ghost" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </header>

        <form
          className="drawer-body"
          onSubmit={(e) => {
            e.preventDefault();
            submit(false);
          }}
        >
          <div className="drawer-grid">
            <div className="f">
              <label htmlFor="ac-code">Course code</label>
              <input
                ref={codeRef}
                id="ac-code"
                className="mono"
                placeholder="e.g. CS204"
                value={code}
                onChange={(e) => {
                  setCode(e.target.value);
                  if (error) setError(null);
                }}
              />
            </div>
            <div className="f grow">
              <label htmlFor="ac-name">Course name</label>
              <input
                id="ac-name"
                placeholder="e.g. Data Structures"
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  if (error) setError(null);
                }}
              />
            </div>
          </div>

          <div className="f">
            <label id="ac-cohorts">Cohorts attending</label>
            {draft.cohorts.length === 0 ? (
              <p className="note">No cohorts yet — add one on the Cohorts tab first.</p>
            ) : (
              <div className="chips" role="group" aria-labelledby="ac-cohorts">
                {draft.cohorts.map((c) => {
                  const active = cohorts.includes(c);
                  return (
                    <button
                      key={c}
                      type="button"
                      className={active ? "chip on" : "chip"}
                      aria-pressed={active}
                      onClick={() => {
                        setCohorts((prev) => (prev.includes(c) ? prev.filter((x) => x !== c) : [...prev, c]));
                        if (error) setError(null);
                      }}
                    >
                      {c}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <details className="f">
            <summary>Timetable colour (optional)</summary>
            <div className="swatches" style={{ position: "static", display: "flex", boxShadow: "none", padding: 0, border: "none", background: "transparent" }}>
              {ORIGINAL_PALETTE.map((c) => (
                <button
                  key={c}
                  type="button"
                  className={c === color ? "sw on" : "sw"}
                  style={{ background: c }}
                  aria-label={`Use colour ${c}`}
                  aria-pressed={c === color}
                  onClick={() => setCustomColor(c)}
                />
              ))}
              <input
                type="color"
                value={color}
                aria-label="Custom colour"
                onChange={(e) => setCustomColor(e.target.value)}
              />
            </div>
          </details>

          <div className="drawer-sessions">
            <div className="drawer-sessions-head">
              <label>Weekly sessions</label>
              <span className="muted small">
                {totalHours} h per week across {rows.length} session{rows.length === 1 ? "" : "s"}
              </span>
            </div>

            {rows.map((r, idx) => (
              <div className="drawer-srow" key={r.key}>
                <div className="drawer-srow-top">
                  <div className="seg" role="group" aria-label={`Session ${idx + 1} type`}>
                    <button
                      type="button"
                      className={r.kind === "theory" ? "on" : ""}
                      aria-pressed={r.kind === "theory"}
                      onClick={() => updateRow(r.key, { kind: "theory" })}
                    >
                      Theory
                    </button>
                    <button
                      type="button"
                      className={r.kind === "practical" ? "on" : ""}
                      aria-pressed={r.kind === "practical"}
                      onClick={() => updateRow(r.key, { kind: "practical" })}
                    >
                      Practical
                    </button>
                  </div>
                  <select
                    aria-label={`Session ${idx + 1} hours per week`}
                    value={r.hours}
                    onChange={(e) => updateRow(r.key, { hours: Number(e.target.value) })}
                  >
                    {[1, 2, 3, 4, 5, 6, 7, 8].map((h) => (
                      <option key={h} value={h}>
                        {h} h/wk
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label={`Session ${idx + 1} room type`}
                    value={r.room_type}
                    onChange={(e) => updateRow(r.key, { room_type: e.target.value as RoomType })}
                  >
                    {ROOM_TYPES.map((rt) => (
                      <option key={rt.id} value={rt.id}>
                        {rt.label}
                      </option>
                    ))}
                  </select>
                  {rows.length > 1 && (
                    <button
                      type="button"
                      className="ghost danger"
                      aria-label="Remove session"
                      onClick={() => setRows((prev) => prev.filter((x) => x.key !== r.key))}
                    >
                      ✕
                    </button>
                  )}
                </div>
                <div className="f">
                  <label htmlFor={`ac-lecturer-${r.key}`}>Lecturer</label>
                  <select
                    id={`ac-lecturer-${r.key}`}
                    aria-label={`Session ${idx + 1} lecturer`}
                    value={r.lecturer}
                    onChange={(e) => { updateRow(r.key, { lecturer: e.target.value }); setError(null); }}
                  >
                    <option value="">Choose a lecturer</option>
                    {draft.lecturers.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.id} — {l.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            ))}

            <button
              type="button"
              className="ghost"
              onClick={() =>
                setRows((prev) => [...prev, makeRow(prev.some((x) => x.kind === "practical") ? "theory" : "practical")])
              }
            >
              + Add another session
            </button>
          </div>

          {error && <p role="alert" className="error" style={{ margin: 0 }}>{error}</p>}

          <footer className="drawer-foot">
            <button type="button" className="ghost" onClick={onClose}>
              Cancel
            </button>
            <span className="grow" />
            <button type="button" onClick={() => submit(true)}>
              Add &amp; create another
            </button>
            <button type="submit" className="primary">
              Add course
            </button>
          </footer>
        </form>
      </dialog>
  );
}
