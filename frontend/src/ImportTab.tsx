import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { flush } from "./Autosave";
import { useNavigate } from "@tanstack/react-router";
import { api, type Counts, type Dataset, type ImportIssue, type ImportReport } from "./api";

const TABLE_LABEL: Record<keyof Counts, string> = { sessions: "Sessions", courses: "Course Units", lecturers: "Lecturers", rooms: "Rooms", cohorts: "Cohorts" };

function Issues({ title, items, kind }: { title: string; items: ImportIssue[]; kind: "bad" | "warn" }) {
  if (items.length === 0) return null;
  const byWhere = new Map<string, ImportIssue[]>();
  for (const i of items) byWhere.set(i.table, [...(byWhere.get(i.table) ?? []), i]);
  return (
    <div className={`issues ${kind}`}>
      <b>{title} ({items.length})</b>
      {[...byWhere.entries()].map(([where, list]) => (
        <div key={where} className="igroup">
          <span className="iwhere">{where === "Sessions" ? "Course Units" : where}</span>
          <ul>
            {list.map((i, n) => (
              <li key={n}>
                {i.row != null && <span className="irow">row {i.row}{i.column ? ` (${i.heading ?? i.column})` : ""}</span>} {i.message}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

function Report({ r, applied }: { r: ImportReport; applied: boolean }) {
  const showCurrentlySaved = !applied && Object.values(r.before).some(count => count > 0);
  return (
    <div className="report" aria-live="polite">
      <div className={`banner ${r.ok ? "good" : "bad"}`}>
          {applied
          ? r.data_problems.length ? "Imported. Resolve the scheduling issues below before generating." : "Imported. The data is saved and ready to generate."
          : r.ok
            ? "Files checked. Review the changes before importing. Nothing has been saved yet."
            : "This file has problems, so nothing was saved. Fix them in the file and choose it again."}
      </div>
      {r.ok && r.after && (
        <table className="counts">
          <thead>
            <tr>
              <th scope="col">Category</th>
              {showCurrentlySaved && <th scope="col">Currently saved</th>}
              <th scope="col">{applied ? "Total saved" : "Proposed total"}</th>
            </tr>
          </thead>
          <tbody>
            {(Object.keys(TABLE_LABEL) as (keyof Counts)[]).map((k) => (
              <tr key={k} className={r.before[k] !== r.after![k] ? "chg" : ""}>
                <td>{TABLE_LABEL[k]}</td>
                {showCurrentlySaved && <td>{r.before[k]}</td>}
                <td>{r.after![k]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {r.ok && <p className="muted small">Tables in this upload (each replaces the existing one): {Object.entries(r.tables_found).map(([t, n]) => `${t === "Sessions" ? "Course Units" : t} (${n} rows)`).join(", ")}. Anything not listed is kept.</p>}
      <Issues title="Errors" items={r.errors} kind="bad" />
      {r.more_errors > 0 && <p className="muted small">…and {r.more_errors} more errors. Fix these first.</p>}
      {r.data_problems.length > 0 && (
        <div className="issues bad">
          <b>These will block generating a timetable ({r.data_problems.length})</b>
          <ul>{r.data_problems.map((p) => <li key={p}>{p}</li>)}</ul>
          <p className="small">The data can still be imported; fix these on the Data screens afterwards.</p>
        </div>
      )}
      <Issues title="Warnings" items={r.warnings} kind="warn" />
      {r.data_notes.length > 0 && <ul className="notes small muted">{r.data_notes.map((n) => <li key={n}>{n}</li>)}</ul>}
    </div>
  );
}

export function ImportTab({ onChanged, samplesOnly, reviewLabs }: { samplesOnly: boolean; onChanged: (d: Dataset) => void; reviewLabs?: () => void }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const input = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const samplesQ = useQuery({ queryKey: ["samples"], queryFn: api.samples, enabled: samplesOnly });
  const guideQ = useQuery({ queryKey: ["guide"], queryFn: api.formatGuide, enabled: !samplesOnly });

  const refresh = async () => {
    qc.setQueryData(["schedule"], null); // the old timetable no longer matches
    await Promise.all(["dataset", "rules", "meta"].map((k) => qc.invalidateQueries({ queryKey: [k] })));
    const fresh = qc.getQueryData<Dataset>(["dataset"]);
    if (fresh) onChanged(fresh); // swap the new data in without unmounting this tab
  };
  const check = useMutation({ mutationFn: async (f: File[]) => {
    if (!await flush(qc)) throw new Error("Resolve the save error first.");
    return api.upload(f, false);
  } });
  const apply = useMutation({ mutationFn: async (f: File[]) => {
    if (!await flush(qc)) throw new Error("Resolve the save error first.");
    return api.upload(f, true);
  }, onSuccess: async (r) => { if (r.applied) await refresh(); } });
  const sample = useMutation({
    mutationFn: async (id: string) => {
      if (!await flush(qc)) throw new Error("Resolve the save error first.");
      return api.loadSample(id);
    },
    onSuccess: async () => {
      await refresh();
      qc.setQueryData(["autorun"], true); // generate on arrival
      navigate({ to: "/timetable" });
    },
  });

  const report = apply.data ?? check.data;
  const err = check.error ?? apply.error ?? sample.error;

  if (samplesOnly) return (
      <section className="card">
        <header><h3>Sample timetables</h3><span className="muted small">Loads the data, then builds the timetable</span></header>
        <p className="hint">Load a ready-made data set and go straight to a generated timetable.</p>
        {samplesQ.isPending && <p role="status">Loading samples…</p>}
        {(samplesQ.error || sample.error) && <p role="alert" className="error">{(samplesQ.error ?? sample.error)?.message}</p>}
        <div className="samples">
          {(samplesQ.data ?? []).map((s) => (
            <div className="sample" key={s.id}>
              <b>{s.label}</b>
              <p className="small muted">{s.description}</p>
              <div className="row">
                <button type="button" className="primary" disabled={!s.available || sample.isPending}
                        onClick={() => window.confirm(`Replace the current data with “${s.label}”?`) && sample.mutate(s.id)}>
                  {sample.isPending && sample.variables === s.id ? "Loading…" : "Load & generate"}
                </button>
                <a className="btn" href={`/api/samples/${s.id}/download`}>Download file</a>
              </div>
            </div>
          ))}
        </div>
      </section>
  );

  return (
    <>
      <section className="card">
        <header><h3>Upload your own data</h3><span className="muted small">Excel (.xlsx) or CSV</span></header>
        <p className="hint">
          Upload one workbook with <b>Lecturers, Rooms, Cohorts and Course Units</b>, or select the related CSV files together.
          Each populated table replaces its entire saved list. Empty or omitted tables are kept. Review the changes before applying.
        </p>
        <div className="row">
          <input ref={input} type="file" accept=".xlsx,.csv,.txt" multiple aria-label="Choose files to upload"
                 onChange={(e) => { const f = Array.from(e.target.files ?? []); setFiles(f); apply.reset(); if (f.length) check.mutate(f); else check.reset(); }} />
          {files.length > 0 && (
            <button type="button" className="ghost" onClick={() => { setFiles([]); check.reset(); apply.reset(); if (input.current) input.current.value = ""; }}>Clear</button>
          )}
        </div>
        {check.isPending && <p className="muted">Checking…</p>}
        {err && <p className="error">{err.message}</p>}
        {report && <Report r={report} applied={report.applied} />}
        {apply.data?.applied && reviewLabs && <div className="row">
          <button type="button" onClick={reviewLabs}>Review technical labs</button>
          <span className="muted small">Choose a lab and decide whether cohorts attend together or separately.</span>
        </div>}
        {check.data?.ok && !apply.data?.applied && (
          <div className="row">
            <button type="button" className="primary" disabled={apply.isPending}
                    onClick={() => apply.mutate(files)}>
              {apply.isPending ? "Importing…" : "Import this data"}
            </button>
          </div>
        )}
        {apply.data?.applied && !apply.data.data_problems.length && (
          <div className="row">
            <button type="button" className="primary" onClick={() => { qc.setQueryData(["autorun"], true); navigate({ to: "/timetable" }); }}>Generate timetable</button>
          </div>
        )}
      </section>

      <section className="card">
        <header><h3>Templates and downloads</h3></header>
        <div className="row">
          <a className="btn" href="/api/template.xlsx">Guided Excel template</a>
          <a className="btn" href="/api/template-csv.zip">CSV templates with examples (ZIP)</a>
          <a className="btn" href="/api/dataset/export.xlsx">Current data (Excel)</a>
          <a className="btn" href="/api/dataset/export-csv.zip">Current data (CSV files)</a>
        </div>
        <p className="hint">Open <b>Start Here</b> in Excel or extract the CSV files. Overwrite the examples or add rows below them. Unchanged examples are skipped unless you clear the word <b>Example</b> in the last column.</p>
        <p className="hint">For updates, download current data first and keep every row you still need. Add new sessions on blank rows.</p>
        <details className="guide">
          <summary>Column guide</summary>
          {guideQ.data && (
            <>
              <ul className="small">{guideQ.data.notes.map((n) => <li key={n}>{n}</li>)}</ul>
              {Object.entries(guideQ.data.tables).map(([t, cols]) => (
                <div key={t}>
                  <h4>{t}</h4>
                  <table className="counts">
                    <tbody>
                      {cols.map((c) => (
                        <tr key={c.column}><td>{c.column}</td><td>{c.required ? "required" : "optional"}</td><td>{c.help}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}
            </>
          )}
        </details>
      </section>
    </>
  );
}
