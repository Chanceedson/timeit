# SET Timetable Generator

One app, one deployment, one domain: FastAPI serves the API under `/api` and the
built React (Vite + TanStack Router/Query) frontend from the same process using
`app.frontend()` (FastAPI >= 0.138). No CORS, no separate static server.

## Run

```bash
uv sync                       # Python deps (FastAPI, OR-Tools, openpyxl)
uv run fastapi dev            # http://127.0.0.1:8000  (hot reload)
uv run fastapi run            # production-style
```

`frontend/dist` is committed, so Node is only needed to change the UI:

```bash
cd frontend && npm install && npm run build     # rebuilds frontend/dist
npm run watch                                   # rebuild on edits for the FastAPI page at :8000
npm run dev                                     # Vite dev server, proxies /api to :8000
```

When working at `http://127.0.0.1:8000`, leave `npm run watch` running in a second
terminal in `frontend`. Local pages check for changed builds every three seconds
and reload after editing and saving finish. A manual `npm run build` also triggers
the refresh. Vite's own development server uses its built-in hot reload.

## Layout

| Path | What it is |
|---|---|
| `app/rules.py` | The rule schema. Every editable rule is data, validated here. |
| `app/dataset.py` | The data schema (lecturers, rooms, cohorts, weekly sessions) with strict validation, plus the capacity check that finds impossible data before solving. |
| `app/default_dataset.json` | The standard SET data, used until something is saved and by *Reset to SET data*. |
| `app/solver.py` | OR-Tools CP-SAT model. Reads a `Rules` object; hard rules are constraints, preferences are weighted penalties. Reads both a `Rules` and a `Dataset`; nothing is hard-coded in it. |
| `app/excel.py` | Per-cohort Excel export in the SET timetable style. |
| `app/main.py` | `/api/rules`, `/api/dataset`, `/api/dataset/health`, `/api/generate`, `/api/export.xlsx`, and `app.frontend("/", ...)`. |
| `data/rules.json`, `data/dataset.json` | Saved rules and data (created on first save; defaults are used until then). |
| `frontend/src` | `DataPage.tsx` (courses & sessions, lecturers, rooms, cohorts, live capacity), `RulesPage.tsx` (rule cards), `TimetablePage.tsx` (grid + checks). |

## Importing data (Excel / CSV)

**Data → Import / export.** Use the current template headings for four worksheets or CSV files: `Course Units` (`sessions.csv`),
`Lecturers`, `Rooms`, `Cohorts`. Every table in an upload *replaces* the matching table; tables left out
are kept; a header-only table counts as not provided. The whole upload is checked first (errors name the
file, row and column; unknown lecturers/cohorts get "did you mean"), and nothing is saved until it is clean.
Messy input is tolerated: title/comment rows above the header, `#` comment rows, blank rows, semicolon or
comma CSVs with a BOM, upper/lower case, `3 hrs`, `Lecture room`, Excel numbers like `3.0`.

- **Quick start:** Choose *Load & generate* on the SET case study in the Samples tab.
- **Template and examples:** the `sample/` folder (see `sample/README.md` for every column), or download
  the guided template / your current data from the same screen. Open **Start Here** for instructions.
  Unchanged examples are skipped unless you clear the Example marker. Edited examples count as data.
- **Tests:** `uv run pytest` runs the upload-to-solver pipeline tests against the files in `sample/`.
- **Regenerate sample files:** `uv run python tools/make_samples.py`.

## Weekly-hour validation

Each course card has **Required per week** (total, and optionally how many of those hours are
practical). The screen compares that with what each cohort actually gets from the course's sessions
(a shared practical counts once per cohort, so Circuit Theory is 5h for each of its two cohorts).
A mismatch shows on the card straight away, is listed in the *Capacity & hours check* panel, and
**blocks generating** (saving is still allowed so an edit can be finished in several steps).
Leave both boxes blank to switch the check off for a course. The shipped requirements are taken from
the published timetable (consistency check); replace them with the official contact hours.
Instrumentation is one course (EEE2105 / EEE2109): 3 lecture + 3 practical = 6h for each of EEE-Y2 and ECE-Y2.

## Retakers

In **Data entry** and **Entered data**, select the current cohorts of students retaking each Course Unit.
Later years are suggested, never selected automatically. Imported selections appear on the collapsed card. Its
sessions should not overlap those cohorts' own classes. It is a *preference* (Rules page: on/off and
importance), so it bends rather than blocks. The Timetable page reports how many possible clashes were
avoided and lists any that remain. A few flagged courses solve in about a second; flagging many courses
against many cohorts is harder and can use the whole time limit without proving the best result.

## Venue load

After every generate, the Timetable page has a **Venue load** view: for each room, hours booked
out of hours available (teaching hours, minus lunch, minus periods blocked for other schools),
grouped by room type, with an hour-by-hour map per room. Rooms of one type are interchangeable,
so the **type total** is the real capacity figure; the split between rooms of a type is the
solver's arbitrary choice and can change between runs. The same table is exported as the
*Venue Utilisation* sheet in the Excel file.

## Colours

Each course has one colour, shared by every session and cohort, taken from the original
published SET timetables (read directly from the PDF's fills, e.g. CPE1105 `#ffff00`,
EEE1104 `#a8d08d`, Year 3 electives grey, Year 4 electives peach). Change it from the
**Colour** button on a Course Unit card. On import or load, uncoloured units get a palette
colour that minimises repeats within their cohorts, then across the workbook. Elective
options share one colour. Re-imports without colours keep saved choices by Course Unit
code. Entered data, timetables, Excel and PDF use these same colours.

## Known limits

- Single-user prototype: the latest schedule is held in memory for export.
- Assistants are shown on the timetable but are not checked for clashes (only the main lecturer is).
- Lecturer initials and cohort names can't be renamed while in use (edit the sessions first), and renaming a room does not update rules that mention it (a warning appears).
- No Excel import yet; data is edited on screen.
- Retaker overlap and weekly-hour validation are not implemented yet.
