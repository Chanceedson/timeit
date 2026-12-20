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
from openpyxl.comments import Comment
from openpyxl.formatting.rule import FormulaRule
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from openpyxl.workbook.defined_name import DefinedName
from openpyxl.worksheet.datavalidation import DataValidation
from openpyxl.worksheet.hyperlink import Hyperlink
from pydantic import ValidationError

from .dataset import Dataset, Lecturer, Room, SessionSpec, health
from .rules import Rules

TABLES = ["Sessions", "Lecturers", "Rooms", "Cohorts"]
SHEETS = {'Lecturers': 'Lecturers', 'Rooms': 'Rooms', 'Cohorts': 'Cohorts', 'Sessions': 'Course Units'}
ROOM_TYPES = ['Lecture Room', 'Technical Lab', 'Computer Lab']
TOGETHER = 'Attend together in one session'
SEPARATE = 'Attend separately, one cohort at a time'
INTERNAL = {'colour', 'session_id', 'shared_practical'}
LABELS = {
    'initials': 'Initials', 'name': 'Full Name', 'room_name': 'Room Name', 'room_type': 'Room Type',
    'cohort': 'Cohort Name', 'course_code': 'Course Unit Code', 'course_name': 'Course Unit Name',
    'type': 'Session Type', 'hours': 'Duration of This Session (Hours)', 'lecturer': 'Main Lecturer (Initials)',
    'cohorts': 'Cohorts Taking This Course Unit', 'co_lecturers': 'Additional Lecturers (Initials)',
    'assistants': 'Teaching Assistants (Initials)', 'time_window': 'When Can This Session Be Scheduled?',
    'split_by_cohort': 'How Should Cohorts Attend the Practical?',
    'elective_group': 'Electives to Schedule at the Same Time', 'required_hours': 'Total Hours Required Per Week',
    'required_practical_hours': 'Practical Hours Required Per Week',
    'retaker_cohorts': 'Which Cohorts Have Students Retaking This Course Unit? (Optional)',
    'colour': 'Timetable Colour', 'session_id': 'Session Reference', 'shared_practical': 'Linked Practical Reference',
    'required_lab': 'Required Technical Lab (Optional)',
    'example': 'Example Row (delete “Example” to import this row)',
}
MAX_ROWS = 5000

# (column, required, help)
SPEC: dict[str, list[tuple[str, bool, str]]] = {
    "Sessions": [
        ("course_code", True, "Course unit code, 2-12 letters/digits, no spaces. Example: EEE1104"),
        ("course_name", True, "Course unit title. Example: Electric Circuit Theory"),
        ("type", True, "theory or practical"),
        ("hours", True, "Hours per week for THIS session, a whole number 1-8. Example: 3"),
        ("room_type", True, "Choose the type of room required: Lecture Room, Technical Lab or Computer Lab. The scheduler selects a free room."),
        ("lecturer", True, "Initials of the main lecturer; must exist in Lecturers. Example: SH"),
        ("cohorts", True, "Cohorts attending, separated by semicolons; must exist in Cohorts. Example: EEE-Y1; ECE-Y1"),
        ("co_lecturers", False, "Additional lecturer initials in teaching order, separated by semicolons."),
        ("assistants", False, "Teaching assistant initials separated by semicolons. Example: PO; OEM"),
        ("time_window", False, "Session time: Any teaching time (blank), Before lunch, After lunch or custom hours such as 14:00-17:00."),
        ("split_by_cohort", False, "Only for a Technical Lab practical shared by two or more cohorts. Leave blank to attend together. For separate sessions, list all cohorts once and enter the full duration per cohort."),
        ("elective_group", False, "Sessions with the SAME text are alternatives held in one shared timeslot. Same hours and cohorts required."),
        ("required_hours", False, "Total weekly hours each cohort must get from this course unit. Blank = not checked. Example: 5"),
        ("required_practical_hours", False, "Of those, how many are practical (0 for theory-only course units). Blank = not checked."),
        ("retaker_cohorts", False, "Enter the current cohorts of students retaking this Course Unit, e.g. ECE-Y3; ECE-Y4 for a Year 2 unit. Exclude regular cohorts and student names. Leave blank if none. Avoiding clashes is a preference."),
        ('required_lab', False, 'For Technical Lab sessions only, enter a room name exactly as listed in Rooms. Leave blank to let the scheduler choose.'),
        ("colour", False, "Timetable colour as hex. Example: #FFFF00. Blank = automatic."),
        ("session_id", False, "Keep existing IDs when editing. Leave blank for new sessions to generate a unique ID."),
        ("shared_practical", False, "Existing linked lab bookings only. Leave blank for new sessions."),
    ],
    "Lecturers": [
        ("initials", True, "Use unique initials for each lecturer or assistant, 1–12 letters or digits. Example: BRM"),
        ("name", True, "Full name. Example: Balinda Roland Mujungu"),
    ],
    "Rooms": [
        ("room_name", True, "Letters, digits, - or _, unique. Example: ComputerLab"),
        ("room_type", True, "Choose Lecture Room, Technical Lab or Computer Lab."),
    ],
    "Cohorts": [
        ("cohort", True, "Name of a class that moves through the timetable together. Example: ECE-Y3"),
    ],
}

NOTES = [
    'Complete Lecturers, Rooms and Cohorts first. Use one Course Units row per weekly session. An asterisk (*) marks a required heading.',
    'Enter data below the examples or overwrite them. Unchanged examples are skipped. To use an example exactly as shown, clear the word Example in its last column.',
    'Match lecturer initials and cohort names to their lists. Separate multiple entries with semicolons, e.g. ECE-Y2; EEE-Y2.',
    'Repeat the Course Unit code on each row. Its name, weekly totals and retaker cohorts need only be entered once. Repeated values must agree.',
    'For a shared Technical Lab practical, enter one row with all cohorts and the duration for one cohort, even when they attend separately.',
    'Each populated table replaces the corresponding saved list. Empty or omitted tables are kept. When updating, download current data first and keep all rows you still need.',
    'Extract CSV files before upload. Course Units is sessions.csv. Keep the headings and save as UTF-8. Upload related files together.',
]

EXAMPLES = {
    'Lecturers': [dict(initials=i, name=n) for i, n in [('BRM', 'Balinda Roland Mujungu'), ('AK', 'Andrew Kato'), ('JM', 'Joan Musoke')]],
    'Rooms': [dict(room_name=n, room_type=t) for n, t in [('LT1', 'lecture_room'), ('ElectronicsLab', 'technical_lab'), ('ComputerLab', 'computer_lab')]],
    'Cohorts': [dict(cohort=c) for c in ('ECE-Y2', 'EEE-Y2', 'ECE-Y3', 'ECE-Y4')],
    'Sessions': [
        dict(course_code='ECE2101', course_name='Digital Electronics', type='theory', hours=2, room_type='lecture_room', lecturer='BRM', cohorts='ECE-Y2; EEE-Y2', required_hours=5, required_practical_hours=3, retaker_cohorts='ECE-Y3; ECE-Y4', time_window='Before lunch'),
        dict(course_code='ECE2101', course_name='Digital Electronics', type='practical', hours=3, room_type='technical_lab', lecturer='BRM', cohorts='ECE-Y2; EEE-Y2', split_by_cohort='yes', required_hours=5, required_practical_hours=3),
        dict(course_code='ECE3102', course_name='Control Systems', type='theory', hours=2, room_type='lecture_room', lecturer='AK', cohorts='ECE-Y3', time_window='14:00-17:00'),
        dict(course_code='ECE4103', course_name='Digital Signal Processing', type='practical', hours=2, room_type='computer_lab', lecturer='JM', cohorts='ECE-Y4', time_window='After lunch'),
    ],
}

SHEET_NAMES = {title.casefold(): table for table, title in SHEETS.items()}
HEADINGS = {label.casefold(): key for key, label in LABELS.items()}
# Keep recognizing the marker on already downloaded guided templates.
HEADINGS['example row (clear to keep unchanged)'] = 'example'
FORMAT_ERROR = 'Use the current template from Data → Import. Keep its worksheet names and column headings.'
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
def _window_text(value: Optional[str]) -> str:
    if not value:
        return ""
    if value in ("before_lunch", "after_lunch"):
        return value.replace("_", " ").capitalize()
    # An unqualified range such as 8-11 is interpreted as a date by Excel.
    return "-".join(f"{int(h):02d}:00" for h in value.split("-"))


def dataset_to_tables(ds: Dataset) -> dict[str, list[dict]]:
    sessions = []
    for s in ds.sessions:
        sessions.append({
            "course_code": s.code, "course_name": s.name, "type": s.kind, "hours": s.hours,
            "room_type": s.room_type, "lecturer": s.lecturer, "assistants": "; ".join(s.assistants),
            'required_lab': s.required_lab or '',
            "co_lecturers": "; ".join(s.co_lecturers),
            "cohorts": "; ".join(s.cohorts), "elective_group": s.elective_group or "",
            "shared_practical": s.shared_with or "",
            "split_by_cohort": "yes" if s.split_by_cohort else "",
            "time_window": _window_text(s.time_window),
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


def _fields_for(table, template):
    if not template:
        return SPEC[table]
    return [f for f in SPEC[table] if f[0] not in INTERNAL] + [
        ('example', False, 'Want to use this row exactly as shown? Delete only the word “Example” in this cell. To skip the example, leave the whole row untouched. New or edited rows are imported automatically.')]


def _display(row, key):
    value = row.get(key, '')
    if key == 'example':
        return 'Example'
    if key in ('type', 'room_type'):
        return value.replace('_', ' ').title()
    if key == 'split_by_cohort':
        if value == 'yes':
            return SEPARATE
        if row.get('type') == 'practical' and row.get('room_type') == 'technical_lab' and len(_split(row['cohorts'])) > 1:
            return TOGETHER
    return value


def _instructions_sheet(wb: Workbook, template: bool) -> None:
    ws = wb.active
    ws.title = 'Start Here'
    ws.sheet_view.showGridLines = False
    ws.column_dimensions['A'].width = 26
    ws.column_dimensions['B'].width = 86
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.page_setup.fitToHeight = ws.page_setup.fitToWidth = 1
    ws.page_setup.paperSize = ws.PAPERSIZE_A4

    def line(title, body='', target=None, fill='EFF5FA'):
        ws.append([title, body])
        r = ws.max_row
        if not body:
            ws.merge_cells(start_row=r, end_row=r, start_column=1, end_column=2)
        for i, c in enumerate(ws[r]):
            c.fill = PatternFill('solid', fgColor=fill) if body else HEAD_FILL
            c.font = Font(size=11 if body else 14, bold=not i, color='16365C' if body else 'FFFFFF',
                          underline='single' if target and not i else None)
            c.alignment = Alignment(vertical='center', wrap_text=True, indent=1)
        ws.row_dimensions[r].height = 31 if not body else (54 if len(body) > 144 else 39)
        if target:
            ws[f'A{r}'].hyperlink = Hyperlink(ref=f'A{r}', location=f"'{target}'!A1", display=title)

    line('Timetable preparation   /   Start here')
    line('Before you start', 'Click the four underlined sheet names in order. Dark blue headings with * are required. Lighter headings are optional. Select a cell for help.')
    if template:
        line('Example rows', NOTES[1], fill='FFF2CC')
    else:
        line('Editing your data', 'Keep every row you still need. Add new sessions on blank rows rather than duplicating rows with existing references.')
    line('1   Lecturers', 'Give each lecturer and teaching assistant unique initials. Example: BRM — Balinda Roland Mujungu.', 'Lecturers')
    line('2   Rooms', 'List each room once. Use names without spaces, e.g. LT1 or ComputerLab. Choose a room type from the list.', 'Rooms')
    line('3   Cohorts', 'Enter one class per row, including the current classes of retakers. Use the same names throughout, e.g. ECE-Y2.', 'Cohorts')
    line('4   Course Units', 'Enter one row per session. Blue = Theory. Green = Practical. Repeat the code on each row. Enter the name, weekly totals and retaker cohorts once.' if template else NOTES[3], 'Course Units')
    line('Worked example   /   Digital Electronics — 5 hours per week')
    line('ECE2101 Theory', 'Enter 2 hours for this session, 5 total weekly hours and 3 weekly practical hours. Choose Lecture Room.')
    line('ECE2101 Practical', 'Enter 3 hours for this session. Choose Technical Lab. Each cohort gets 2 + 3 = 5 hours, not 5 hours for each row.')
    line('Special arrangements   /   Leave optional cells blank when they do not apply')
    line('Shared practical', 'List ECE-Y2; EEE-Y2 on one row. Leave attendance blank to attend together. For separate Technical Lab sessions, select Attend separately. Enter 3 hours, not 6.')
    line('Retakers', 'For a Year 2 unit, enter ECE-Y3; ECE-Y4 if those classes have retakers. Exclude regular cohorts and student names. The scheduler tries to avoid clashes but can still generate.')
    line('Teaching time', 'Select Before lunch or After lunch, or type a range such as 14:00-17:00. The entire session must fit. Blank allows any teaching time.')
    line('Electives', 'Give alternatives the same group name, e.g. Group A. Use matching cohorts and durations. Use a different group for a different time slot.')
    line('Check and import')
    line('Check your entries', NOTES[2] + ' Check that session hours add up for each cohort.')
    line('Save as .xlsx', 'Keep sheet names and headings. In Data, open Import, select the workbook and review the counts. Fix any errors at the listed rows and select the file again.')
    line('Before applying', 'Each populated sheet replaces that entire list. Empty or omitted sheets are kept. Apply the import, review Rules and generate the timetable.', fill='FFF2CC')
    ws.print_area = f'A1:B{ws.max_row}'
    # A literal dropdown would split the comma in the second option.
    ws['C1'], ws['C2'] = TOGETHER, SEPARATE
    ws.column_dimensions['C'].hidden = True
    wb.defined_names.add(DefinedName('AttendanceOptions', attr_text="'Start Here'!$C$1:$C$2"))


def build_workbook(tables: dict[str, list[dict]], *, template=False) -> bytes:
    wb = Workbook()
    _instructions_sheet(wb, template)
    for table, title in SHEETS.items():
        ws = wb.create_sheet(title)
        fields = _fields_for(table, template)
        cols = [c for c, _, _ in fields]
        ws.row_dimensions[1].height = 58
        ws.sheet_format.defaultRowHeight = 22
        for i, (col, req, help_text) in enumerate(fields, 1):
            c = ws.cell(row=1, column=i, value=LABELS[col] + (' *' if req else ''))
            c.comment = Comment(help_text, "Timetable")
            c.font = Font(bold=True, color="FFFFFF")
            c.fill = HEAD_FILL if req else PatternFill("solid", fgColor="5B7DB1")
            c.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True); c.border = BORDER
            dim = ws.column_dimensions[c.column_letter]
            dim.hidden = col in INTERNAL
            dim.width = {'course_name': 34, 'name': 35, 'cohorts': 30, 'retaker_cohorts': 34,
                         'split_by_cohort': 46, 'time_window': 27}.get(col, 22)
            if col not in ('hours', 'required_hours', 'required_practical_hours'):
                dim.number_format = '@'
        rows = tables.get(table, [])
        for r, row in enumerate(rows, 2):
            for i, col in enumerate(cols, 1):
                value = _display(row, col)
                c = ws.cell(row=r, column=i, value=value if value != '' else None)
                if template and (table != 'Sessions' or col == 'example'):
                    c.fill = PatternFill('solid', fgColor='FFF2CC')
                if isinstance(c.value, str):
                    c.data_type = 's'
                    c.number_format = '@'
        if template and table == 'Sessions':
            type_col = get_column_letter(cols.index('type') + 1)
            last = get_column_letter(cols.index('example'))
            for kind, colour in [('Theory', 'DCEEFF'), ('Practical', 'D9F2DF')]:
                ws.conditional_formatting.add(f'A2:{last}{MAX_ROWS + 1}', FormulaRule(
                    formula=[f'TRIM(${type_col}2)="{kind}"'],
                    fill=PatternFill('solid', fgColor=colour, bgColor=colour)))
        ws.freeze_panes = 'C2' if table == 'Sessions' else 'A2'
        ws.auto_filter.ref = f'A1:{get_column_letter(len(cols))}{max(2, len(rows) + 1)}'

    wb.defined_names.add(DefinedName('LecturerInitials', attr_text=f"'Lecturers'!$A$2:$A${MAX_ROWS + 1}"))
    lists = {'lecturer': 'LecturerInitials', 'type': '"Theory,Practical"', 'split_by_cohort': 'AttendanceOptions',
             'room_type': '"' + ','.join(ROOM_TYPES) + '"', 'time_window': '"Any teaching time,Before lunch,After lunch"'}
    for table, title in SHEETS.items():
        for i, (col, _, help_text) in enumerate(_fields_for(table, template), 1):
            if col in INTERNAL:
                continue
            check = DataValidation(allow_blank=True, showInputMessage=True, prompt=help_text)
            if col in lists:
                check.type, check.formula1 = 'list', lists[col]
                check.showErrorMessage = col not in ('time_window', 'lecturer')
                check.error = 'Choose an option from the list.'
            elif col in ('hours', 'required_hours', 'required_practical_hours'):
                low, high = (1, 8) if col == 'hours' else (0, 20)
                check.type, check.operator = 'whole', 'between'
                check.formula1, check.formula2 = str(low), str(high)
                check.showErrorMessage = True
                check.error = f'Enter a whole number from {low} to {high}.'
            wb[title].add_data_validation(check)
            letter = get_column_letter(i)
            check.add(f'{letter}2:{letter}{MAX_ROWS + 1}')
    buf = io.BytesIO(); wb.save(buf)
    return buf.getvalue()


def template_xlsx() -> bytes:
    return build_workbook(EXAMPLES, template=True)


def export_xlsx(ds: Dataset) -> bytes:
    return build_workbook(dataset_to_tables(ds))


def table_csv(table: str, rows: list[dict], *, template=False) -> bytes:
    fields = _fields_for(table, template)
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow([LABELS[c] + (' *' if required else '') for c, required, _ in fields])
    for row in rows:
        w.writerow([_display(row, c) for c, _, _ in fields])
    return ("\ufeff" + buf.getvalue()).encode("utf-8")   # BOM so Excel opens it as UTF-8


def csv_files(tables: Optional[dict[str, list[dict]]] = None) -> dict[str, bytes]:
    return {f"{t.lower()}.csv": table_csv(t, EXAMPLES[t] if tables is None else tables.get(t, []),
                                          template=tables is None) for t in SHEETS}


def export_csv_zip(ds: Optional[Dataset] = None) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for name, data in csv_files(dataset_to_tables(ds) if ds is not None else None).items():
            z.writestr(name, data)
    return buf.getvalue()


# ---------------------------------------------------------------------------
# Import
# ---------------------------------------------------------------------------
class Issues:
    def __init__(self):
        self.items: list[dict] = []

    def error(self, table, row, column, message):
        self.items.append({"level": "error", "table": table, "row": row, "column": column,
                           "heading": LABELS.get(column, column), "message": message})

    def warn(self, table, row, column, message):
        self.items.append({"level": "warning", "table": table, "row": row, "column": column, "message": message})

    @property
    def errors(self):
        return [i for i in self.items if i["level"] == "error"]

    @property
    def warnings(self):
        return [i for i in self.items if i["level"] == "warning"]


def _heading(value):
    return HEADINGS.get(_cell(value).removesuffix('*').strip().casefold())


def _detect(headers) -> Optional[str]:
    cols = {_heading(h) for h in headers}
    for table, fields in SPEC.items():
        if all(key in cols for key, required, _ in fields if required):
            return table
    return None


def _rows_from_grid(grid: list[list], table: Optional[str], label: str, issues: Issues):
    """grid = list of raw rows (row 1 first). Returns (table, [(row_no, {col: text})])."""
    nonblank = [i for i, r in enumerate(grid) if any(_cell(v) for v in r)]
    if not nonblank:
        return table, []
    # skip title / comment rows above the real header
    header_idx = next((i for i in nonblank if not _cell(grid[i][0]).startswith('#') and
                       _detect(grid[i])), nonblank[0])
    raw_headers = grid[header_idx]
    table = table or _detect(raw_headers)
    if table is None:
        issues.error(label, header_idx + 1, None, FORMAT_ERROR)
        return None, []
    known = {c for c, _, _ in SPEC[table]} | {'example'}
    cols, seen = [], set()
    for h in raw_headers:
        c = _heading(h)
        if c in seen and c:
            issues.error(label, header_idx + 1, c, f"Column '{LABELS.get(c, c)}' appears twice.")
        seen.add(c)
        cols.append(c)
        if _cell(h) and c not in known:
            issues.warn(label, header_idx + 1, None, f"Column '{_cell(h)}' is not used and was ignored.")
    for col, req, _ in SPEC[table]:
        if req and col not in cols:
            issues.error(label, header_idx + 1, col, f"Required column '{LABELS[col]}' is missing.")
    rows = []
    for i in range(header_idx + 1, len(grid)):
        vals = grid[i]
        cells = {cols[j]: _cell(vals[j]) for j in range(min(len(cols), len(vals))) if cols[j] in known}
        marked = cells.pop('example', '').casefold() == 'example'
        if not any(cells.values()):
            continue
        if vals and _cell(vals[0]).startswith('#') and cols[0] != 'colour':
            continue
        if any(_cell(v) for v in vals[len(cols):]):
            issues.error(label, i + 1, None, 'Extra values beyond the last column. Check delimiters and quote lists containing commas.')
            continue
        # Match by content rather than position: rows may be sorted, copied or deleted.
        if marked and any(all(cells.get(key, '') == _cell(_display(example, key))
                              for key, _, _ in SPEC[table]) for example in EXAMPLES[table]):
            continue
        rows.append((i + 1, cells))
        if len(rows) > MAX_ROWS:
            issues.error(label, None, None, f"More than {MAX_ROWS} rows; split the upload.")
            break
    return table, rows


def _csv_grid(text: str):
    # Lists in a cell contain semicolons, so detect the delimiter from the
    # header rather than guessing from a sample of data rows.
    delimiters = (',', ';', '\t')
    for line in text.splitlines():
        if not line.strip() or line.lstrip().startswith('#'):
            continue
        for delimiter in delimiters:
            if delimiter not in line:
                continue
            header = next(csv.reader([line], delimiter=delimiter, skipinitialspace=True))
            if _detect(header):
                return list(csv.reader(io.StringIO(text), delimiter=delimiter, skipinitialspace=True, strict=True))
    return list(csv.reader(io.StringIO(text), strict=True))


def read_files(files: list[tuple[str, bytes]], issues: Issues):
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
            try:
                for ws in wb.worksheets:
                    label = f"{fname} / {ws.title}"
                    title = ws.title.strip().casefold()
                    if title == 'start here':
                        continue
                    if title not in SHEET_NAMES:
                        issues.error(label, None, None, FORMAT_ERROR)
                        continue
                    grid = [list(r) for r in ws.iter_rows(values_only=True)]
                    table, rows = _rows_from_grid(grid, SHEET_NAMES[title], label, issues)
                    add(table, rows, label)
            finally:
                wb.close()
        elif low.endswith(".csv") or low.endswith(".txt"):
            try:
                text = data.decode("utf-8-sig")
            except UnicodeDecodeError:
                text = data.decode("cp1252", errors="replace")
            try:
                grid = _csv_grid(text)
            except csv.Error as exc:
                issues.error(fname, None, None, f"Could not parse CSV: {exc}. Check quotes and delimiters.")
                continue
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
        if len(name) > 80:
            issues.error('Lecturers', rn, 'name', 'Use at most 80 characters for the full name.'); continue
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
            issues.error("Rooms", rn, "room_type", f"'{c.get('room_type', '')}' is not a room type. Choose Lecture Room, Technical Lab or Computer Lab."); continue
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
                issues.error("Sessions", rn, f, f"{code} has '{v}' here but '{first[key][1]}' on row {first[key][0]}; use one value per Course Unit.")
    for rn, c in rows:
        for f in COURSE_LEVEL:
            if not c.get(f, ""):
                inherited[(rn, f)] = first.get((c.get("course_code", "").lower(), f), (0, ""))[1]

    # A new row can precede an existing ID when an exported sheet is sorted.
    reserved_ids = {c.get('session_id') for _, c in rows}
    out, used_ids, counters = [], {}, defaultdict(int)
    for rn, c in rows:
        before = len(issues.errors)
        g = lambda f: c.get(f, "") or inherited.get((rn, f), "")
        code, name = c.get("course_code", ""), g("course_name")
        if not re.fullmatch(r"[A-Za-z0-9]{2,12}", code):
            issues.error("Sessions", rn, "course_code", f"'{code}' must be 2-12 letters or digits with no spaces.")
        if not name:
            issues.error("Sessions", rn, "course_name", "Course unit name is empty (it can be left blank only if an earlier row of the same course unit has it).")
        kind = TYPE_WORDS.get(_norm(c.get("type", "")))
        if not kind:
            issues.error("Sessions", rn, "type", f"'{c.get('type', '')}' is not a session type. Use theory or practical.")
        hours = _int(c.get("hours", ""))
        if hours is None or not 1 <= hours <= 8:
            issues.error("Sessions", rn, "hours", f"'{c.get('hours', '')}' must be a whole number from 1 to 8.")
        rtype = ROOM_WORDS.get(_norm(c.get("room_type", "")))
        if not rtype:
            issues.error("Sessions", rn, "room_type", f"'{c.get('room_type', '')}' is not a room type. Choose Lecture Room, Technical Lab or Computer Lab.")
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
        window = c.get('time_window', '')
        preset = _norm(window)
        if preset in ('before_lunch', 'after_lunch'):
            window = preset
        elif preset == 'any_teaching_time':
            window = ''
        else:
            match = re.fullmatch(r'(\d{1,2})(?::00)?\s*(?:-|–|—|to)\s*(\d{1,2})(?::00)?', window, re.I)
            if match:
                window = '-'.join(match.groups())
        split = c.get('split_by_cohort', '')
        if _norm(split) == _norm(SEPARATE):
            split = 'yes'
        elif _norm(split) == _norm(TOGETHER):
            split = 'no'
        if split.lower() in ('yes', 'true', '1', 'y', 'on', 't'):
            if kind != 'practical' or rtype != 'technical_lab' or len(cs) < 2 or c.get('elective_group') or c.get('shared_practical'):
                issues.error('Sessions', rn, 'split_by_cohort', 'Choose separate attendance only for a Technical Lab practical with multiple cohorts, without an elective group or linked practical.')
        elif split.lower() not in ('', 'no', 'false', '0', 'n', 'off', 'f'):
            issues.error('Sessions', rn, 'split_by_cohort', f'Choose “{TOGETHER}” or “{SEPARATE}”.')
        if len(issues.errors) > before:
            continue
        sid = c.get("session_id", "")
        if not sid:
            letter = "T" if kind == "theory" else "P"
            counters[(code, letter)] += 1
            sid = f"{code}-{letter}{counters[(code, letter)]}"
            while sid in used_ids or sid in reserved_ids:
                counters[(code, letter)] += 1
                sid = f"{code}-{letter}{counters[(code, letter)]}"
        if sid in used_ids:
            issues.error("Sessions", rn, "session_id", f"Session id '{sid}' is already used on row {used_ids[sid]}."); continue
        used_ids[sid] = rn
        try:
            out.append(SessionSpec(
                id=sid, code=code, name=name, kind=kind, hours=hours, room_type=rtype, lecturer=lec,
                required_lab=c.get('required_lab') or None,
                co_lecturers=co_lecturers, assistants=assistants, cohorts=cs, elective_group=c.get("elective_group") or None,
                shared_with=c.get("shared_practical") or None, color=colour.lower() or None,
                split_by_cohort=split or False,
                time_window=window or None,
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
        issues.warn(origin[t], None, None, f"{SHEETS[t]} has no data rows. The saved list is kept.")
        del found[t]
    if not found and not issues.errors:
        issues.error("Upload", None, None, "No data to import. Enter your own rows or clear the Example marker on rows you want to keep.")

    lecturers = _build_lecturers(found["Lecturers"], issues) if "Lecturers" in found else list(current.lecturers)
    rooms = _build_rooms(found["Rooms"], issues) if "Rooms" in found else list(current.rooms)
    cohorts = _build_cohorts(found["Cohorts"], issues) if "Cohorts" in found else list(current.cohorts)
    if "Sessions" in found:
        sessions = _build_sessions(found["Sessions"], [l.id for l in lecturers], cohorts, issues)
        # Guided templates omit colour. Preserve coordinator choices on re-import.
        saved_colors = {s.code: s.color for s in current.sessions if s.color}
        for session in sessions:
            if not session.color:
                session.color = saved_colors.get(session.code)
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
        "tables": {name: [{"column": LABELS[c], "required": r, "help": h}
                          for c, r, h in _fields_for(t, True)] for t, name in SHEETS.items()},
        "notes": NOTES,
    }
