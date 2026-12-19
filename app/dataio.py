"""
Scheduling data as Excel / CSV.

Four tables, as four sheets of one workbook or as four CSV files:

  Sessions   one row per weekly teaching session (the main table)
  Lecturers  initials + name
  Rooms      room name + type
  Cohorts    one cohort per row

Upload rule: every table that is present REPLACES the matching table in the
system; tables left out are kept. A table with a header but no data rows counts
as "not provided". The upload is validated as a whole and nothing is saved
unless it is clean (see import_files).
"""
import csv
import difflib
import io
import re
import zipfile
from collections import defaultdict
from typing import Optional

from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.worksheet.datavalidation import DataValidation
from pydantic import ValidationError

from .dataset import Dataset, Lecturer, Room, SessionSpec, health
from .rules import Rules

TABLES = ["Sessions", "Lecturers", "Rooms", "Cohorts"]
ROOM_TYPES = ["lecture_room", "technical_lab", "computer_lab"]
MAX_ROWS = 5000

# (column, required, help)
SPEC: dict[str, list[tuple[str, bool, str]]] = {
    "Sessions": [
        ("course_code", True, "Course code, 2-12 letters/digits, no spaces. Example: EEE1104"),
        ("course_name", True, "Course title. Example: Electric Circuit Theory"),
        ("type", True, "theory or practical"),
        ("hours", True, "Hours per week for THIS session, a whole number 1-8. Example: 3"),
        ("room_type", True, "What it needs: lecture_room, technical_lab or computer_lab"),
        ("lecturer", True, "Initials of the main lecturer; must exist in Lecturers. Example: SH"),
        ("assistants", False, "Teaching assistant initials separated by semicolons. Example: PO; OEM"),
        ("cohorts", True, "Cohorts attending, separated by semicolons; must exist in Cohorts. Example: EEE-Y1; ECE-Y1"),
        ("elective_group", False, "Sessions with the SAME text are alternatives held in one shared timeslot. Same hours and cohorts required."),
        ("shared_practical", False, "EXACTLY two sessions with the same text are the two halves of a shared practical (same lecturer and room type)."),
        ("required_hours", False, "Total weekly hours each cohort must get from this course. Blank = not checked. Example: 5"),
        ("required_practical_hours", False, "Of those, how many are practical (0 for theory-only courses). Blank = not checked."),
        ("retaker_cohorts", False, "Cohorts whose students retake this course, separated by semicolons. Example: EEE-Y2; ECE-Y2"),
        ("colour", False, "Timetable colour as hex. Example: #FFFF00. Blank = automatic."),
        ("session_id", False, "Optional unique id. Blank = generated (for example EEE1104-T1)."),
        ("co_lecturers", False, "Additional lecturer initials in teaching order, separated by semicolons."),
    ],
    "Lecturers": [
        ("initials", True, "Short code shown on the timetable, 1-12 letters/digits, unique. Example: SH"),
        ("name", True, "Full name. Example: Dr. Ssali Hussein"),
    ],
    "Rooms": [
        ("room_name", True, "Letters, digits, - or _, unique. Example: ComputerLab"),
        ("room_type", True, "lecture_room, technical_lab or computer_lab"),
    ],
    "Cohorts": [
        ("cohort", True, "Name of a class that moves through the timetable together. Example: ECE-Y3"),
    ],
}

NOTES = [
    "Four tables: Sessions, Lecturers, Rooms, Cohorts (four sheets in one workbook, or four CSV files).",
    "You can upload any subset. Each table you include REPLACES the matching table in the system; tables you leave out are kept.",
    "A table with a header but no data rows is treated as not provided (it never wipes existing data).",
    "One Sessions row = one weekly teaching session, for example the 2-hour Calculus lecture or the 3-hour Circuit Theory practical.",
    "Course-level columns (course_name, required_hours, required_practical_hours, retaker_cohorts, colour) only need to be filled on the first row of a course; later rows inherit them. If filled on several rows they must agree.",
    "Lists use semicolons: EEE-Y1; ECE-Y1.",
    "Lecturer initials and cohort names must match the Lecturers and Cohorts tables (upper/lower case is ignored).",
    "Rows whose first cell starts with # are comments and are ignored (the template's example rows use this).",
    "CSV files: UTF-8 or Excel's CSV; comma, semicolon or tab separated; the column names decide which table a file is, so file names do not matter.",
    "Nothing is saved until the whole upload is valid. The check shows errors with the sheet and row number.",
]

ALIASES: dict[str, dict[str, str]] = {
    "Sessions": {
        "code": "course_code", "course": "course_code", "coursecode": "course_code",
        "course_title": "course_name", "title": "course_name", "name": "course_name",
        "kind": "type", "session_type": "type", "component": "type",
        "duration": "hours", "hours_per_week": "hours", "hrs": "hours",
        "room": "room_type", "needs": "room_type", "lecturer_initials": "lecturer", "teacher": "lecturer",
        "colecturers": "co_lecturers", "co_lecturer": "co_lecturers", "assistant": "assistants", "assisting": "assistants",
        "cohort": "cohorts", "classes": "cohorts", "class": "cohorts",
        "elective": "elective_group", "shared": "shared_practical", "shared_with": "shared_practical", "link": "shared_practical",
        "color": "colour", "retakers": "retaker_cohorts",
        "required": "required_hours", "weekly_hours": "required_hours", "required_hours_per_week": "required_hours",
        "required_practical": "required_practical_hours", "id": "session_id",
    },
    "Lecturers": {"initial": "initials", "lecturer": "initials", "id": "initials", "full_name": "name", "lecturer_name": "name"},
    "Rooms": {"room": "room_name", "name": "room_name", "venue": "room_name", "type": "room_type"},
    "Cohorts": {"name": "cohort", "cohorts": "cohort", "class": "cohort", "group": "cohort"},
}
SHEET_NAMES = {
    "sessions": "Sessions", "session": "Sessions", "courses": "Sessions", "course_sessions": "Sessions",
    "lecturers": "Lecturers", "lecturer": "Lecturers", "staff": "Lecturers",
    "rooms": "Rooms", "room": "Rooms", "venues": "Rooms",
    "cohorts": "Cohorts", "cohort": "Cohorts", "classes": "Cohorts",
}
TYPE_WORDS = {"theory": "theory", "lecture": "theory", "lec": "theory", "tutorial": "theory",
              "practical": "practical", "prac": "practical", "lab": "practical", "practice": "practical"}
ROOM_WORDS = {"lecture_room": "lecture_room", "lecture": "lecture_room", "lecture_hall": "lecture_room",
              "classroom": "lecture_room", "lr": "lecture_room",
              "technical_lab": "technical_lab", "technical": "technical_lab", "tech_lab": "technical_lab",
              "workshop": "technical_lab", "computer_lab": "computer_lab", "computer": "computer_lab",
              "ict_lab": "computer_lab", "computer_laboratory": "computer_lab"}

THIN = Side(style="thin", color="BBBBBB")
BORDER = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)
HEAD_FILL = PatternFill("solid", fgColor="1F3864")


def _norm(h) -> str:
    return re.sub(r"[^a-z0-9]+", "_", str(h).strip().lower()).strip("_")


def _cell(v) -> str:
    if v is None:
        return ""
    if isinstance(v, float) and v.is_integer():
        return str(int(v))
    return str(v).strip()


def _split(v: str) -> list[str]:
    out = []
    for p in re.split(r"[;,|\n]", v):
        p = p.strip()
        if p and p not in out:
            out.append(p)
    return out


# ---------------------------------------------------------------------------
# Export / template
# ---------------------------------------------------------------------------
def dataset_to_tables(ds: Dataset) -> dict[str, list[dict]]:
    sessions = []
    for s in ds.sessions:
        sessions.append({
            "course_code": s.code, "course_name": s.name, "type": s.kind, "hours": s.hours,
            "room_type": s.room_type, "lecturer": s.lecturer, "assistants": "; ".join(s.assistants),
            "co_lecturers": "; ".join(s.co_lecturers),
            "cohorts": "; ".join(s.cohorts), "elective_group": s.elective_group or "",
            "shared_practical": s.shared_with or "",
            "required_hours": "" if s.required_hours is None else s.required_hours,
            "required_practical_hours": "" if s.required_practical_hours is None else s.required_practical_hours,
            "retaker_cohorts": "; ".join(s.retaker_cohorts), "colour": s.color or "", "session_id": s.id,
        })
    return {
        "Sessions": sessions,
        "Lecturers": [{"initials": l.id, "name": l.name} for l in ds.lecturers],
        "Rooms": [{"room_name": r.name, "room_type": r.type} for r in ds.rooms],
        "Cohorts": [{"cohort": c} for c in ds.cohorts],
    }


EXAMPLE_ROWS = {
    "Sessions": {"course_code": "#EXAMPLE", "course_name": "Electric Circuit Theory", "type": "theory", "hours": 2,
                 "room_type": "lecture_room", "lecturer": "SH", "assistants": "", "cohorts": "EEE-Y1; ECE-Y1",
                 "required_hours": 5, "required_practical_hours": 3},
    "Lecturers": {"initials": "#EXAMPLE", "name": "Dr. Ssali Hussein"},
    "Rooms": {"room_name": "#EXAMPLE", "room_type": "lecture_room"},
    "Cohorts": {"cohort": "#EXAMPLE"},
}


def _instructions_sheet(wb: Workbook) -> None:
    ws = wb.active
    ws.title = "Instructions"
    ws["A1"] = "Timetable data: how to fill this workbook"
    ws["A1"].font = Font(bold=True, size=14, color="1F3864")
    r = 3
    ws.cell(row=r, column=1, value="Rules").font = Font(bold=True)
    for n in NOTES:
        r += 1
        c = ws.cell(row=r, column=1, value="- " + n)
        c.alignment = Alignment(wrap_text=True, vertical="top")
        ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=4)
        ws.row_dimensions[r].height = 30 if len(n) > 95 else 16
    for table in TABLES:
        r += 2
        ws.cell(row=r, column=1, value=f"{table} sheet").font = Font(bold=True, color="1F3864")
        r += 1
        for i, h in enumerate(("Column", "Required?", "What to enter"), 1):
            c = ws.cell(row=r, column=i, value=h)
            c.font = Font(bold=True, color="FFFFFF"); c.fill = HEAD_FILL; c.border = BORDER
        for col, req, help_ in SPEC[table]:
            r += 1
            for i, v in enumerate((col, "Yes" if req else "No", help_), 1):
                c = ws.cell(row=r, column=i, value=v)
                c.border = BORDER; c.alignment = Alignment(wrap_text=True, vertical="top")
            ws.row_dimensions[r].height = 30 if len(help_) > 70 else 16
    for col, w in zip("ABCD", (26, 11, 90, 4)):
        ws.column_dimensions[col].width = w


def build_workbook(tables: dict[str, list[dict]], with_examples: bool = False) -> bytes:
    wb = Workbook()
    _instructions_sheet(wb)
    for table in TABLES:
        ws = wb.create_sheet(table)
        cols = [c for c, _, _ in SPEC[table]]
        for i, (col, req, _h) in enumerate(SPEC[table], 1):
            c = ws.cell(row=1, column=i, value=col)
            c.font = Font(bold=True, color="FFFFFF")
            c.fill = HEAD_FILL if req else PatternFill("solid", fgColor="5B7DB1")
            c.alignment = Alignment(horizontal="center", vertical="center"); c.border = BORDER
            ws.column_dimensions[c.column_letter].width = max(14, min(34, len(col) + 6))
        rows = list(tables.get(table, []))
        if with_examples:
            rows = [EXAMPLE_ROWS[table]] + rows
        for r, row in enumerate(rows, 2):
            for i, col in enumerate(cols, 1):
                c = ws.cell(row=r, column=i, value=row.get(col, "") if row.get(col, "") != "" else None)
                if with_examples and r == 2:
                    c.font = Font(italic=True, color="888888")
        ws.freeze_panes = "A2"
    # dropdowns so typing mistakes are caught in Excel itself
    s = wb["Sessions"]; cols = [c for c, _, _ in SPEC["Sessions"]]
    def dv(col, formula, **kw):
        L = chr(ord("A") + cols.index(col))
        v = DataValidation(type="list", formula1=formula, allow_blank=True, **kw)
        s.add_data_validation(v); v.add(f"{L}2:{L}{MAX_ROWS}")
    dv("type", '"theory,practical"'); dv("room_type", '"' + ",".join(ROOM_TYPES) + '"')
    dv("lecturer", "=Lecturers!$A$2:$A$500", showErrorMessage=False)
    hv = DataValidation(type="whole", operator="between", formula1="1", formula2="8", allow_blank=True,
                        error="Hours must be a whole number from 1 to 8")
    s.add_data_validation(hv); hv.add(f"{chr(ord('A') + cols.index('hours'))}2:{chr(ord('A') + cols.index('hours'))}{MAX_ROWS}")
    rv = DataValidation(type="list", formula1='"' + ",".join(ROOM_TYPES) + '"', allow_blank=True)
    wb["Rooms"].add_data_validation(rv); rv.add(f"B2:B{MAX_ROWS}")
    buf = io.BytesIO(); wb.save(buf)
    return buf.getvalue()


def template_xlsx() -> bytes:
    return build_workbook({t: [] for t in TABLES}, with_examples=True)


def export_xlsx(ds: Dataset) -> bytes:
    return build_workbook(dataset_to_tables(ds))


def table_csv(table: str, rows: list[dict], with_example: bool = False) -> bytes:
    cols = [c for c, _, _ in SPEC[table]]
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(cols)
    if with_example:
        w.writerow([EXAMPLE_ROWS[table].get(c, "") for c in cols])
    for row in rows:
        w.writerow([row.get(c, "") for c in cols])
    return ("\ufeff" + buf.getvalue()).encode("utf-8")   # BOM so Excel opens it as UTF-8


def csv_files(tables: dict[str, list[dict]], with_examples: bool = False) -> dict[str, bytes]:
    return {f"{t.lower()}.csv": table_csv(t, tables.get(t, []), with_examples) for t in TABLES}


def export_csv_zip(ds: Dataset) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for name, data in csv_files(dataset_to_tables(ds)).items():
            z.writestr(name, data)
    return buf.getvalue()


# ---------------------------------------------------------------------------
# Import
# ---------------------------------------------------------------------------
class Issues:
    def __init__(self):
        self.items: list[dict] = []

    def error(self, table, row, column, message):
        self.items.append({"level": "error", "table": table, "row": row, "column": column, "message": message})

    def warn(self, table, row, column, message):
        self.items.append({"level": "warning", "table": table, "row": row, "column": column, "message": message})

    @property
    def errors(self):
        return [i for i in self.items if i["level"] == "error"]

    @property
    def warnings(self):
        return [i for i in self.items if i["level"] == "warning"]


def _detect(headers: list[str]) -> Optional[str]:
    h = set(headers)
    if h & {"course_code", "course", "code", "coursecode"} and h & {"hours", "duration", "hours_per_week", "hrs"}:
        return "Sessions"
    if h & {"initials", "initial"}:
        return "Lecturers"
    if h & {"room_name", "room", "venue"} and h & {"room_type", "type"}:
        return "Rooms"
    if h & {"cohort", "cohorts"}:
        return "Cohorts"
    return None


def _rows_from_grid(grid: list[list], table: Optional[str], label: str, issues: Issues):
    """grid = list of raw rows (row 1 first). Returns (table, [(row_no, {col: text})])."""
    def looks_like_header(raw: list[str]) -> bool:
        if table:
            known = {c for c, _, _ in SPEC[table]} | set(ALIASES[table])
            need = min(2, sum(1 for _, req, _ in SPEC[table] if req))
            return sum(1 for h in raw if h in known) >= need
        return _detect(raw) is not None

    nonblank = [i for i, r in enumerate(grid) if any(_cell(v) for v in r)]
    if not nonblank:
        return table, []
    # skip title / comment rows above the real header
    header_idx = next((i for i in nonblank if looks_like_header([_norm(v) for v in grid[i]])), nonblank[0])
    raw_headers = [_norm(v) for v in grid[header_idx]]
    table = table or _detect(raw_headers)
    if table is None:
        issues.warn(label, header_idx + 1, None, "Could not tell which table this is (expected Sessions, Lecturers, Rooms or Cohorts columns); ignored.")
        return None, []
    known = {c for c, _, _ in SPEC[table]}
    cols, seen = [], set()
    for h in raw_headers:
        c = ALIASES[table].get(h, h)
        if c in seen and c:
            issues.error(label, header_idx + 1, c, f"Column '{c}' appears twice.")
        seen.add(c)
        cols.append(c)
        if c and c not in known:
            issues.warn(label, header_idx + 1, c, f"Column '{c}' is not used and was ignored.")
    for col, req, _ in SPEC[table]:
        if req and col not in cols:
            issues.error(label, header_idx + 1, col, f"Required column '{col}' is missing.")
    rows = []
    for i in range(header_idx + 1, len(grid)):
        vals = grid[i]
        cells = {cols[j]: _cell(vals[j]) for j in range(min(len(cols), len(vals))) if cols[j] in known}
        if not any(cells.values()):
            continue
        first = next((_cell(v) for v in vals if _cell(v)), "")
        if first.startswith("#"):
            continue
        rows.append((i + 1, cells))
        if len(rows) > MAX_ROWS:
            issues.error(label, None, None, f"More than {MAX_ROWS} rows; split the upload.")
            break
    return table, rows


def read_files(files: list[tuple[str, bytes]], issues: Issues) -> dict[str, list[tuple[int, dict]]]:
    found: dict[str, list] = {}
    origin: dict[str, str] = {}

    def add(table, rows, label):
        if table is None:
            return
        if table in found:
            issues.error(label, None, None, f"{table} is provided twice ({origin[table]} and {label}).")
            return
        found[table], origin[table] = rows, label

    for fname, data in files:
        low = fname.lower()
        if low.endswith(".xlsx"):
            try:
                wb = load_workbook(io.BytesIO(data), data_only=True, read_only=True)
            except Exception:
                issues.error(fname, None, None, "This file could not be opened as an Excel (.xlsx) workbook.")
                continue
            for ws in wb.worksheets:
                label = f"{fname} / {ws.title}"
                if _norm(ws.title) in ("instructions", "readme", "read_me", "notes", "lists"):
                    continue
                grid = [list(r) for r in ws.iter_rows(values_only=True)]
                table, rows = _rows_from_grid(grid, SHEET_NAMES.get(_norm(ws.title)), label, issues)
                add(table, rows, label)
        elif low.endswith(".csv") or low.endswith(".txt"):
            try:
                text = data.decode("utf-8-sig")
            except UnicodeDecodeError:
                text = data.decode("cp1252", errors="replace")
            try:
                dialect = csv.Sniffer().sniff(text[:4096], delimiters=",;\t")
            except csv.Error:
                dialect = csv.excel
            grid = list(csv.reader(io.StringIO(text), dialect))
            table, rows = _rows_from_grid(grid, None, fname, issues)
            add(table, rows, fname)
        elif low.endswith(".xls"):
            issues.error(fname, None, None, "Old .xls files are not supported. In Excel use Save As, then Excel Workbook (.xlsx).")
        else:
            issues.error(fname, None, None, "Unsupported file type. Upload .xlsx or .csv files.")
    return found, origin


def _suggest(value: str, options: list[str]) -> str:
    """'Did you mean ...' for near misses. When several options are equally close
    (ECE-Y9 is as near to ECE-Y1 as to ECE-Y4) all of them are listed."""
    scored = sorted(((difflib.SequenceMatcher(None, value.lower(), o.lower()).ratio(), o) for o in options), reverse=True)
    if not scored or scored[0][0] < 0.6:
        return ""
    top = [o for r, o in scored if r >= scored[0][0] - 0.01][:4]
    if len(top) == 1:
        return f" Did you mean '{top[0]}'?"
    return " Did you mean one of: " + ", ".join(sorted(top)) + "?"


def _ci_lookup(options: list[str]) -> dict[str, str]:
    return {o.lower(): o for o in options}


def _int(v: str) -> Optional[int]:
    m = re.fullmatch(r"\s*(\d+)(?:\.0+)?\s*(?:h|hr|hrs|hour|hours)?\s*", v.lower())
    return int(m.group(1)) if m else None


def _build_lecturers(rows, issues) -> list[Lecturer]:
    out, seen = [], {}
    for rn, c in rows:
        ini, name = c.get("initials", ""), c.get("name", "")
        if not ini:
            issues.error("Lecturers", rn, "initials", "Initials are empty."); continue
        if not re.fullmatch(r"[A-Za-z0-9]{1,12}", ini):
            issues.error("Lecturers", rn, "initials", f"'{ini}' must be 1-12 letters or digits with no spaces."); continue
        if not name:
            issues.error("Lecturers", rn, "name", f"Lecturer {ini} has no name."); continue
        if ini.lower() in seen:
            issues.error("Lecturers", rn, "initials", f"'{ini}' is already used on row {seen[ini.lower()]}."); continue
        seen[ini.lower()] = rn
        out.append(Lecturer(id=ini, name=name))
    return out


def _build_rooms(rows, issues) -> list[Room]:
    out, seen = [], {}
    for rn, c in rows:
        name, typ = c.get("room_name", ""), _norm(c.get("room_type", ""))
        if not re.fullmatch(r"[A-Za-z0-9_-]{1,30}", name):
            issues.error("Rooms", rn, "room_name", f"'{name}' may only use letters, digits, - and _ (no spaces)."); continue
        t = ROOM_WORDS.get(typ)
        if not t:
            issues.error("Rooms", rn, "room_type", f"'{c.get('room_type', '')}' is not a room type. Use lecture_room, technical_lab or computer_lab."); continue
        if name.lower() in seen:
            issues.error("Rooms", rn, "room_name", f"'{name}' is already used on row {seen[name.lower()]}."); continue
        seen[name.lower()] = rn
        out.append(Room(name=name, type=t))
    return out


def _build_cohorts(rows, issues) -> list[str]:
    out, seen = [], {}
    for rn, c in rows:
        v = c.get("cohort", "")
        if not v:
            issues.error("Cohorts", rn, "cohort", "Cohort name is empty."); continue
        if v.lower() in seen:
            issues.error("Cohorts", rn, "cohort", f"'{v}' is already listed on row {seen[v.lower()]}."); continue
        seen[v.lower()] = rn
        out.append(v)
    return out


COURSE_LEVEL = ["course_name", "required_hours", "required_practical_hours", "retaker_cohorts", "colour"]


def _build_sessions(rows, lecturers: list[str], cohorts: list[str], issues) -> list[SessionSpec]:
    lect = _ci_lookup(lecturers)
    coh = _ci_lookup(cohorts)
    # course-level inheritance: first non-blank value wins, conflicts are errors
    first: dict[tuple[str, str], tuple[int, str]] = {}
    inherited: dict[tuple[int, str], str] = {}
    for rn, c in rows:
        code = c.get("course_code", "")
        for f in COURSE_LEVEL:
            v = c.get(f, "")
            if not v:
                continue
            key = (code.lower(), f)
            if key not in first:
                first[key] = (rn, v)
            elif _norm(first[key][1]) != _norm(v):
                issues.error("Sessions", rn, f, f"{code} has '{v}' here but '{first[key][1]}' on row {first[key][0]}; use one value per course.")
    for rn, c in rows:
        for f in COURSE_LEVEL:
            if not c.get(f, ""):
                inherited[(rn, f)] = first.get((c.get("course_code", "").lower(), f), (0, ""))[1]

    out, used_ids, counters = [], {}, defaultdict(int)
    for rn, c in rows:
        before = len(issues.errors)
        g = lambda f: c.get(f, "") or inherited.get((rn, f), "")
        code, name = c.get("course_code", ""), g("course_name")
        if not re.fullmatch(r"[A-Za-z0-9]{2,12}", code):
            issues.error("Sessions", rn, "course_code", f"'{code}' must be 2-12 letters or digits with no spaces.")
        if not name:
            issues.error("Sessions", rn, "course_name", "Course name is empty (it can be left blank only if an earlier row of the same course has it).")
        kind = TYPE_WORDS.get(_norm(c.get("type", "")))
        if not kind:
            issues.error("Sessions", rn, "type", f"'{c.get('type', '')}' is not a session type. Use theory or practical.")
        hours = _int(c.get("hours", ""))
        if hours is None or not 1 <= hours <= 8:
            issues.error("Sessions", rn, "hours", f"'{c.get('hours', '')}' must be a whole number from 1 to 8.")
        rtype = ROOM_WORDS.get(_norm(c.get("room_type", "")))
        if not rtype:
            issues.error("Sessions", rn, "room_type", f"'{c.get('room_type', '')}' is not a room type. Use lecture_room, technical_lab or computer_lab.")
        lec_in = c.get("lecturer", "")
        lec = lect.get(lec_in.lower())
        if not lec:
            issues.error("Sessions", rn, "lecturer", f"Lecturer '{lec_in}' is not in the Lecturers table.{_suggest(lec_in, lecturers)}")
        assigned = {lec}
        def staff(column):
            result = []
            for part in re.split(r"[;,|\n]", c.get(column, "")):
                initials = part.strip()
                if not initials:
                    continue
                person = lect.get(initials.lower())
                if not person:
                    issues.error("Sessions", rn, column, f"'{initials}' is not in the Lecturers table.{_suggest(initials, lecturers)}")
                elif person in assigned:
                    issues.error("Sessions", rn, column, f"Assign {person} only once per session.")
                else:
                    assigned.add(person)
                    result.append(person)
            return result

        co_lecturers = staff("co_lecturers")
        assistants = staff("assistants")
        cs = []
        for x in _split(c.get("cohorts", "")):
            cc = coh.get(x.lower())
            if not cc:
                issues.error("Sessions", rn, "cohorts", f"Cohort '{x}' is not in the Cohorts table.{_suggest(x, cohorts)}")
            elif cc not in cs:
                cs.append(cc)
        if not _split(c.get("cohorts", "")):
            issues.error("Sessions", rn, "cohorts", "Pick at least one cohort.")
        rts = []
        for x in _split(g("retaker_cohorts")):
            cc = coh.get(x.lower())
            if not cc:
                issues.error("Sessions", rn, "retaker_cohorts", f"Cohort '{x}' is not in the Cohorts table.{_suggest(x, cohorts)}")
            elif cc not in rts:
                rts.append(cc)
        req = req_p = None
        for f in ("required_hours", "required_practical_hours"):
            v = g(f)
            if v:
                n = _int(v)
                if n is None or n > 20:
                    issues.error("Sessions", rn, f, f"'{v}' must be a whole number (0-20).")
                elif f == "required_hours":
                    req = n
                else:
                    req_p = n
        colour = g("colour")
        if colour:
            colour = colour if colour.startswith("#") else "#" + colour
            if not re.fullmatch(r"#[0-9A-Fa-f]{6}", colour):
                issues.error("Sessions", rn, "colour", f"'{colour}' is not a hex colour like #FFFF00.")
        if len(issues.errors) > before:
            continue
        sid = c.get("session_id", "")
        if not sid:
            letter = "T" if kind == "theory" else "P"
            counters[(code, letter)] += 1
            sid = f"{code}-{letter}{counters[(code, letter)]}"
            while sid in used_ids:
                counters[(code, letter)] += 1
                sid = f"{code}-{letter}{counters[(code, letter)]}"
        if sid in used_ids:
            issues.error("Sessions", rn, "session_id", f"Session id '{sid}' is already used on row {used_ids[sid]}."); continue
        used_ids[sid] = rn
        try:
            out.append(SessionSpec(
                id=sid, code=code, name=name, kind=kind, hours=hours, room_type=rtype, lecturer=lec,
                co_lecturers=co_lecturers, assistants=assistants, cohorts=cs, elective_group=c.get("elective_group") or None,
                shared_with=c.get("shared_practical") or None, color=colour.lower() or None,
                retaker_cohorts=rts, required_hours=req, required_practical_hours=req_p))
        except ValidationError as e:
            for err in e.errors():
                issues.error("Sessions", rn, str(err["loc"][0]) if err["loc"] else None, err["msg"])
    return out


def _counts(ds: Dataset) -> dict:
    return {"sessions": len(ds.sessions), "courses": len({s.code for s in ds.sessions}),
            "lecturers": len(ds.lecturers), "rooms": len(ds.rooms), "cohorts": len(ds.cohorts)}


def import_files(files: list[tuple[str, bytes]], current: Dataset, rules: Rules):
    """Parse + validate an upload against the current data.
    Returns (report, new_dataset_or_None). Nothing is written here."""
    issues = Issues()
    found, origin = read_files(files, issues)
    empty = [t for t, rows in found.items() if not rows]
    for t in empty:
        issues.warn(origin[t], None, None, f"{t} has no data rows, so the existing {t.lower()} are kept.")
        del found[t]
    if not found and not issues.errors:
        issues.error("Upload", None, None, "No Sessions, Lecturers, Rooms or Cohorts data was found in the upload.")

    lecturers = _build_lecturers(found["Lecturers"], issues) if "Lecturers" in found else list(current.lecturers)
    rooms = _build_rooms(found["Rooms"], issues) if "Rooms" in found else list(current.rooms)
    cohorts = _build_cohorts(found["Cohorts"], issues) if "Cohorts" in found else list(current.cohorts)
    if "Sessions" in found:
        sessions = _build_sessions(found["Sessions"], [l.id for l in lecturers], cohorts, issues)
    else:
        sessions = list(current.sessions)

    new_ds = None
    if not issues.errors:
        try:
            new_ds = Dataset(lecturers=lecturers, rooms=rooms, cohorts=cohorts, sessions=sessions)
        except ValidationError as e:
            for err in e.errors():
                for msg in str(err["msg"]).replace("Value error, ", "").split("; "):
                    issues.error("Data check", None, None, msg)

    report = {
        "ok": new_ds is not None,
        "tables_found": {t: len(found[t]) for t in found},
        "files": [f for f, _ in files],
        "before": _counts(current),
        "after": _counts(new_ds) if new_ds else None,
        "errors": sorted(issues.errors, key=lambda i: (i["table"], i["row"] or 0))[:100],
        "warnings": issues.warnings[:50],
        "more_errors": max(0, len(issues.errors) - 100),
        "data_problems": [], "data_notes": [],
        "applied": False,
    }
    if new_ds:
        h = health(rules, new_ds)
        report["data_problems"], report["data_notes"] = h["problems"], h["warnings"]
        used = {s.lecturer for s in new_ds.sessions} | {a for s in new_ds.sessions for a in s.co_lecturers + s.assistants}
        idle = [l.id for l in new_ds.lecturers if l.id not in used]
        if idle:
            report["data_notes"].append(f"{len(idle)} lecturer(s) teach nothing: {', '.join(idle[:8])}{'...' if len(idle) > 8 else ''}.")
        no_sessions = [c for c in new_ds.cohorts if not any(c in s.cohorts for s in new_ds.sessions)]
        if no_sessions:
            report["data_notes"].append(f"No sessions for cohort(s): {', '.join(no_sessions)}.")
    return report, new_ds


def format_guide() -> dict:
    return {
        "tables": {t: [{"column": c, "required": r, "help": h} for c, r, h in SPEC[t]] for t in TABLES},
        "notes": NOTES,
    }
