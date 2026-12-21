"""
SET Timetable -- one app, one deployment, one domain.

  /api/...   FastAPI endpoints (rules, dataset, generate, export)
  /...       the built React frontend, served by app.frontend()

Run (dev):   uv run fastapi dev
Run (prod):  uv run fastapi run
"""
from pathlib import Path
import re
from threading import Lock
from tempfile import NamedTemporaryFile

from fastapi import APIRouter, FastAPI, File, HTTPException, UploadFile
from fastapi.responses import Response

from dataclasses import asdict
from fastapi.encoders import jsonable_encoder
from . import dataio, workspaces
from .dataset import ROOM_TYPE_LABELS, Dataset, health, room_utilization
from .excel import build_workbook_bytes
from .pdf import build_cohort_pdf
from .rules import WEIGHTS, Rules
from .solver import (
    DAYS, Session, build_and_solve, sessions_as_dicts,
    format_retaker_clash, retaker_clash_details, verify_no_conflicts, verify_rules, verify_split_pairs,
)

ROOT = Path(__file__).resolve().parent.parent
RULES_PATH = ROOT / "data" / "rules.json"
DATASET_PATH = ROOT / "data" / "dataset.json"
FRONTEND_DIST = ROOT / "frontend" / "dist"

app = FastAPI(title="Academic Timetable Workbench")
app.middleware('http')(workspaces.identify)
api = APIRouter(prefix="/api", tags=["timetable"])

# Single-user prototype: keep the latest schedule in memory for export.
_last: dict = {}
_lock = Lock()


def load_rules() -> Rules:
    if workspaces.current.get():
        return Rules.model_validate(workspaces.read()[1] or {})
    if RULES_PATH.exists():
        return Rules.model_validate_json(RULES_PATH.read_text(encoding="utf-8"))
    return Rules()


def load_dataset() -> Dataset:
    if workspaces.current.get():
        return _dataset(workspaces.read()[0])
    if DATASET_PATH.exists():
        return Dataset.model_validate_json(DATASET_PATH.read_text(encoding="utf-8"))
    return Dataset(lecturers=[], rooms=[], cohorts=[], sessions=[])


def _dataset(raw):
    return Dataset.model_validate(raw) if raw else Dataset(lecturers=[], rooms=[], cohorts=[], sessions=[])


def _write(path: Path, model) -> None:
    if workspaces.current.get():
        if path == DATASET_PATH:
            workspaces.save(dataset=model)
        else:
            workspaces.save(rules=model)
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile("w", dir=path.parent, delete=False, encoding="utf-8") as tmp:
        tmp.write(model.model_dump_json(indent=2))
    try:
        Path(tmp.name).replace(path)
    finally:
        Path(tmp.name).unlink(missing_ok=True)
    with _lock:
        _last.clear()


@api.get("/meta")
def meta():
    """Lists the UI needs to build its dropdowns."""
    ds = load_dataset()
    return {
        "rooms": [r.model_dump() for r in ds.rooms],
        "lecturers": [l.model_dump() for l in ds.lecturers],
        "cohorts": ds.cohorts,
        "room_types": ROOM_TYPE_LABELS,
        "days": DAYS,
        "weights": list(WEIGHTS),
        "session_count": len(ds.sessions),
    }


# ----- rules -----------------------------------------------------------
@api.get("/rules", response_model=Rules)
def get_rules():
    return load_rules()


@api.put("/rules", response_model=Rules)
def put_rules(rules: Rules):
    known = {r.name for r in load_dataset().rooms}
    for u in rules.unavailability:
        if u.room not in known:
            raise HTTPException(422, f"Unknown room '{u.room}'")
    _write(RULES_PATH, rules)
    return rules


@api.post("/rules/reset", response_model=Rules)
def reset_rules():
    rooms = {r.name for r in load_dataset().rooms}
    rules = Rules.default()
    rules.unavailability = [u for u in rules.unavailability if u.room in rooms]
    _write(RULES_PATH, rules)
    return rules


# ----- dataset ---------------------------------------------------------
@api.get("/dataset", response_model=Dataset)
def get_dataset():
    return load_dataset()


@api.put("/dataset", response_model=Dataset)
def put_dataset(ds: Dataset):
    """Validation (unknown lecturers, bad groups, ...) happens in the model
    and comes back as a readable 422."""
    _write(DATASET_PATH, ds)
    return ds


@api.post("/dataset/reset", response_model=Dataset)
def reset_dataset():
    ds = Dataset.default()
    _write(DATASET_PATH, ds)
    return ds


@api.post("/dataset/health")
def dataset_health(ds: Dataset):
    """Capacity check for a draft dataset (not saved), using the saved rules.
    Lets the screen show 'computer lab 104% full' while the chief types."""
    return health(load_rules(), ds)


# ----- import / export of the data as Excel or CSV --------------------------
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
MAX_UPLOAD = 5 * 1024 * 1024


def _download(data: bytes, media: str, filename: str) -> Response:
    return Response(data, media_type=media, headers={"Content-Disposition": f'attachment; filename="{filename}"'})


@api.get("/import-format")
def import_format():
    return dataio.format_guide()


@api.get("/template.xlsx")
def template_xlsx():
    return _download(dataio.template_xlsx(), XLSX, "SET_data_template.xlsx")


@api.get("/template-csv.zip")
def template_csv():
    return _download(dataio.export_csv_zip(), "application/zip", "SET_data_template_csv.zip")


@api.get("/dataset/export.xlsx")
def dataset_export_xlsx():
    return _download(dataio.export_xlsx(load_dataset()), XLSX, "SET_data.xlsx")


@api.get("/dataset/export-csv.zip")
def dataset_export_csv():
    return _download(dataio.export_csv_zip(load_dataset()), "application/zip", "SET_data_csv.zip")


SAMPLE_DIR = ROOT / "sample"
SAMPLES = {
    "set": {
        "label": "SET case study: full data",
        "description": "Case study dataset (School of Engineering and Technology): 6 cohorts, 53 weekly sessions, 6 rooms. Also restores the case-study room blocks (Computer Lab used by another school).",
        "file": "example/SET_data_example.xlsx",
    },
}


@api.get("/samples")
def list_samples():
    return [{"id": k, "label": v["label"], "description": v["description"],
             "available": (SAMPLE_DIR / v["file"]).exists()} for k, v in SAMPLES.items()]


@api.get("/samples/{sample_id}/download")
def download_sample(sample_id: str):
    spec = SAMPLES.get(sample_id)
    path = SAMPLE_DIR / spec["file"] if spec else None
    if not path or not path.exists():
        raise HTTPException(404, "No such sample")
    return _download(path.read_bytes(), XLSX, path.name)


@api.post("/samples/{sample_id}/load")
def load_sample(sample_id: str):
    """Replace the data (and, for this sample, the room blocks) so a timetable
    can be generated straight away."""
    spec = SAMPLES.get(sample_id)
    path = SAMPLE_DIR / spec["file"] if spec else None
    if not path or not path.exists():
        raise HTTPException(404, "No such sample")
    rules = load_rules()
    report, new_ds = dataio.import_files([(path.name, path.read_bytes())], load_dataset(), rules)
    if new_ds is None:
        raise HTTPException(422, "The sample file could not be loaded: " + "; ".join(e["message"] for e in report["errors"][:3]))
    if workspaces.current.get():
        workspaces.save(new_ds, Rules.default())
    else:
        _write(DATASET_PATH, new_ds)
        _write(RULES_PATH, Rules.default())
    report["applied"] = True
    return report


@api.post("/upload")
def upload(files: list[UploadFile] = File(...), apply: bool = False):
    """Check an .xlsx workbook or a set of .csv files. With apply=true and no
    errors the data is saved; otherwise nothing changes."""
    blobs = []
    for f in files:
        data = f.file.read(MAX_UPLOAD + 1)
        if len(data) > MAX_UPLOAD:
            raise HTTPException(413, f"{f.filename} is larger than 5 MB")
        blobs.append((f.filename or "upload", data))
    report, new_ds = dataio.import_files(blobs, load_dataset(), load_rules())
    if apply and new_ds is not None:
        _write(DATASET_PATH, new_ds)
        report["applied"] = True
    return report


# ----- generate / export ----------------------------------------------
@api.post("/generate")
def generate(time_limit: float = 20):
    """Solve with the saved rules and data. Plain `def`, so FastAPI runs it in
    a worker thread and the event loop stays free during the solve."""
    if workspaces.current.get():
        raw, settings, revision = workspaces.read()
        rules, ds = Rules.model_validate(settings or {}), _dataset(raw)
    else:
        rules, ds = load_rules(), load_dataset()
    h = health(rules, ds)

    def failure(status, diagnostics):
        return {"status": status, "sessions": [], "report": {}, "checks": {},
                "cohorts": [], "reasons": [item["message"] for item in diagnostics],
                "diagnostics": diagnostics, "health": h}

    if not ds.sessions:
        return failure("INFEASIBLE", [{"message": "No weekly sessions have been entered.",
                                       "fix": "Add a course unit with at least one session.",
                                       "targets": ["add-course"], "sessions": []}])
    if h["problems"]:
        return failure("INFEASIBLE", h["diagnostics"])

    limit = min(max(time_limit, 2), 60)
    results, report = build_and_solve(rules, ds, time_limit=limit)
    if results is None:
        status = report["status"]
        ids, targets = [], []
        if status == "UNKNOWN":
            message = f"Search stopped without a solution or proof of infeasibility (limit {limit:g}s)."
            fix = "Retry with a longer search or review room availability."
            targets = ["blocks"]
        elif status == "MODEL_INVALID":
            message = "CP-SAT rejected the scheduling model."
            fix = "Report this model error to the application maintainer."
        else:
            ids, resources = build_and_solve(rules, ds, time_limit=min(limit, 8), diagnose=True)
            subset = [s for s in ds.sessions if s.id in ids]
            targets = ["hours", "blocks"]
            if subset:
                message = "These bookings cannot all fit within the available teaching periods and room restrictions."
                if resources:
                    message += " Conflicting constraints include " + ", ".join(resources) + "."
                fixes = []
                if any(r.startswith("Lecturer ") for r in resources):
                    fixes.append("Reassign one of the listed sessions to another lecturer.")
                if any(r.startswith(("Room ", "Blocked ")) for r in resources):
                    fixes.append("Free a suitable room or add another of that type.")
                    targets.append("add-room")
                if any(r.startswith("Linked practical ") for r in resources):
                    fixes.append("Check technical lab attendance in Course Units. If all cohorts fit together, choose ‘Share one lab session’.")
                fix = " ".join(fixes) or "Split long sessions or widen the teaching window."
                for s in subset:
                    eligible = [r.name for r in ds.rooms if r.type == s.room_type]
                    if not any(
                        not (rules.lunch.enabled and start < rules.lunch.end and start + s.hours > rules.lunch.start)
                        and not any(u.enabled and u.room == room and day in u.days and
                                    start < u.end and start + s.hours > u.start for u in rules.unavailability)
                        for room in eligible for day in DAYS
                        for start in range(rules.operating_hours.start, rules.operating_hours.end - s.hours + 1)
                    ):
                        message = f"{s.label} needs {s.hours} uninterrupted hours. No suitable room has a free block that long."
                        fix = "Shorten the session or free a continuous period in " + ", ".join(eligible) + "."
                        ids = [s.id]
                        break
            else:
                message = "CP-SAT proved the hard rules incompatible. The diagnostic search could not isolate a smaller set."
                fix = "Review room blocks, teaching windows and course unit assignments."
                targets.append("courses")
        return failure(status, [{"message": message, "fix": fix, "targets": targets, "sessions": ids}])

    retaker_warnings = retaker_clash_details(results)
    response = {
        "status": report["status"],
        "report": report,
        "checks": {
            "conflicts": verify_no_conflicts(results),
            "split_practicals": verify_split_pairs(results, rules),
            "rules": verify_rules(results, rules),
        },
        "cohorts": sorted(ds.cohorts),
        "sessions": sessions_as_dicts(results),
        "hours": [rules.operating_hours.start, rules.operating_hours.end],
        "lunch": rules.lunch.model_dump(),
        "reasons": [],
        "health": h,
        "utilization": room_utilization(results, rules, ds),
        "retaker_clashes": [format_retaker_clash(row) for row in retaker_warnings],
        "retaker_clash_details": retaker_warnings,
    }
    if workspaces.current.get():
        rows = [[asdict(s), *booking] for s, *booking in results]
        workspaces.save_schedule(revision, jsonable_encoder({'response': response, 'rows': rows}))
    else:
        with _lock:
            _last.update(results=results, rules=rules, dataset=ds, response=response)
    return response


@api.get('/schedule')
def schedule():
    if workspaces.current.get():
        snapshot, _, _ = workspaces.snapshot()
        return snapshot and snapshot['response']
    with _lock:
        return _last.get('response')


def _export_snapshot(cohort):
    if workspaces.current.get():
        snapshot, raw, settings = workspaces.snapshot()
        results = snapshot and [(Session(**s), *booking) for s, *booking in snapshot['rows']]
        rules, ds = Rules.model_validate(settings or {}), _dataset(raw)
    else:
        with _lock:
            results, rules, ds = _last.get("results"), _last.get("rules"), _last.get("dataset")
    if results is None:
        raise HTTPException(409, "Generate a timetable first")
    if cohort is not None and cohort not in ds.cohorts:
        raise HTTPException(404, "Cohort not found in the generated timetable")
    return results, rules, ds


def _cohort_filename(cohort, extension):
    safe = re.sub(r'[^a-zA-Z0-9_-]+', '_', cohort)[:80].strip('_') or 'Cohort'
    return f'SET_Timetable_{safe}.{extension}'


@api.get("/export.xlsx")
def export_xlsx(cohort: str | None = None):
    results, rules, ds = _export_snapshot(cohort)
    filename = _cohort_filename(cohort, 'xlsx') if cohort else 'SET_Timetable.xlsx'
    return _download(build_workbook_bytes(results, rules, ds, cohort), XLSX, filename)


@api.get("/export.pdf")
def export_pdf(cohort: str):
    results, rules, ds = _export_snapshot(cohort)
    return _download(build_cohort_pdf(results, rules, ds, cohort), 'application/pdf', _cohort_filename(cohort, 'pdf'))


@api.api_route("/{path:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE"], include_in_schema=False)
def api_not_found(path: str):
    """Registered last on the router, so real routes match first. Without it a
    mistyped /api URL typed into a browser would fall through to the frontend."""
    raise HTTPException(404, f"No such API route: /api/{path}")


app.include_router(api)

# The whole frontend, one line. Normal routes above are matched first;
# anything else falls through to the built React app (SPA fallback included).
app.frontend("/", directory=FRONTEND_DIST, check_dir="auto")
