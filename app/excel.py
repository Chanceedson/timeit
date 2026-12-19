from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter

from io import BytesIO

from .dataset import room_utilization
from .rules import Rules
from .solver import DAYS

PALETTE = [
    "C6E0B4", "BDD7EE", "FFE699", "D9C2E9", "F8CBAD",
    "B4C7E7", "FFD966", "A9D18E", "F4B183", "CCC0DA",
    "9DC3E6", "FFF2CC", "D6DCE5", "E2EFDA", "FBE5D6",
]

THIN = Side(style="thin", color="999999")
BORDER = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)


def _staff_label(s):
    parts = [s.lecturer]
    if s.co_lecturers:
        parts.append("Co: " + ", ".join(s.co_lecturers))
    if s.assistants:
        parts.append("TA: " + ", ".join(s.assistants))
    return " · ".join(parts)


def _single_label(s, room):
    who = _staff_label(s)
    if not s.name:
        return f"{s.course}\n({room})\nLecturer: {who}"
    return f"{s.course.split('-')[0]} {s.name}\n{s.kind.title()} - {room}\n{who}"


def course_color(course_str, color_map):
    key = course_str.split("-")[0]
    if key not in color_map:
        color_map[key] = PALETTE[len(color_map) % len(PALETTE)]
    return color_map[key]


def cohorts_from_results(results):
    cohorts = set()
    for s, *_ in results:
        cohorts.update(s.cohorts)
    return sorted(cohorts)


def build_sheet(wb, cohort, results, color_map, rules, names):
    DAY_START, DAY_END = rules.operating_hours.start, rules.operating_hours.end
    ws = wb.create_sheet(title=cohort[:31])
    hours = list(range(DAY_START, DAY_END))

    ws.cell(row=1, column=1, value="Day / Time").font = Font(bold=True, color="FFFFFF")
    ws.cell(row=1, column=1).fill = PatternFill("solid", fgColor="1F3864")
    ws.cell(row=1, column=1).alignment = Alignment(horizontal="center", vertical="center")
    ws.cell(row=1, column=1).border = BORDER

    for i, h in enumerate(hours):
        col = i + 2
        c = ws.cell(row=1, column=col, value=f"{h:02d}:00-{h+1:02d}:00")
        c.font = Font(bold=True, color="FFFFFF")
        c.fill = PatternFill("solid", fgColor="1F3864")
        c.alignment = Alignment(horizontal="center", vertical="center")
        c.border = BORDER

    lunch_col = None
    if rules.lunch.enabled and rules.lunch.start in hours:
        lunch_col = hours.index(rules.lunch.start) + 2
        lunch_last = hours.index(min(rules.lunch.end, DAY_END) - 1) + 2

    day_row = {d: i + 2 for i, d in enumerate(DAYS)}
    for d, r in day_row.items():
        c = ws.cell(row=r, column=1, value=d)
        c.font = Font(bold=True)
        c.alignment = Alignment(horizontal="center", vertical="center")
        c.border = BORDER
        for i in range(len(hours)):
            cc = ws.cell(row=r, column=i + 2, value="")
            cc.border = BORDER

    if lunch_col:
        ws.cell(row=day_row["Mon"], column=lunch_col, value="LUNCH")
        ws.merge_cells(start_row=day_row["Mon"], start_column=lunch_col,
                        end_row=day_row["Fri"], end_column=lunch_last)
        lc = ws.cell(row=day_row["Mon"], column=lunch_col)
        lc.fill = PatternFill("solid", fgColor="595959")
        lc.font = Font(bold=True, color="FFFFFF")
        lc.alignment = Alignment(horizontal="center", vertical="center",
                                 textRotation=90 if lunch_last == lunch_col else 0)

    used_lecturers = set()
    # Cells already filled this pass (so overlapping elective alternatives
    # placed in the same day/time don't try to merge into the same cell)
    occupied = {}

    # group sessions by (day, start) so same-slot electives render side-by-side
    from collections import defaultdict
    slot_groups = defaultdict(list)
    for s, day, start, end, room in results:
        if cohort not in s.cohorts:
            continue
        slot_groups[(day, start, end)].append((s, room))

    for (day, start, end), items in slot_groups.items():
        r = day_row[day]
        start_col = hours.index(start) + 2
        end_col = hours.index(end - 1) + 2

        for s, room in items:
            used_lecturers.update([s.lecturer, *s.co_lecturers, *s.assistants])

        if len(items) == 1:
            s, room = items[0]
            label = _single_label(s, room)
            fill = (s.color or "").lstrip("#").upper() or course_color(s.course, color_map)
        else:
            # Elective slot: ONE block for the cohort, options listed inside
            # (a student attends exactly one), like the published timetable.
            lines = ["ELECTIVE - choose one:"]
            for s, room in sorted(items, key=lambda it: it[0].course):
                lines.append(f"- {s.course.split('-')[0]} {s.name or s.course} ({room}) {_staff_label(s)}")
            label = "\n".join(lines)
            fill = (sorted(items, key=lambda it: it[0].course)[0][0].color or "#d0cece").lstrip("#").upper()

        width = 15 * (end_col - start_col + 1)
        lines_needed = sum(1 + len(line) // width for line in label.splitlines())
        ws.row_dimensions[r].height = min(409, max(ws.row_dimensions[r].height or 78, lines_needed * 13))
        cell = ws.cell(row=r, column=start_col, value=label)
        if end_col > start_col:
            ws.merge_cells(start_row=r, start_column=start_col, end_row=r, end_column=end_col)
        cell.fill = PatternFill("solid", fgColor=fill)
        cell.font = Font(size=8 if len(items) > 1 else 9, bold=len(items) == 1)
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        for col in range(start_col, end_col + 1):
            ws.cell(row=r, column=col).border = BORDER

    ws.column_dimensions["A"].width = 12
    for i in range(len(hours)):
        ws.column_dimensions[get_column_letter(i + 2)].width = 16
    for r in day_row.values():
        if not ws.row_dimensions[r].height:
            ws.row_dimensions[r].height = 78

    key_start = max(day_row.values()) + 3
    hdr = ws.cell(row=key_start, column=1, value="KEY OF TEACHING STAFF (this cohort)")
    hdr.font = Font(bold=True, size=11, color="1F3864")
    ws.merge_cells(start_row=key_start, start_column=1, end_row=key_start, end_column=4)

    r = key_start + 1
    for initials in sorted(used_lecturers):
        name = names.get(initials, "Unknown")
        ic = ws.cell(row=r, column=1, value=initials)
        ic.font = Font(bold=True)
        ic.border = BORDER
        nc = ws.cell(row=r, column=2, value=name)
        nc.border = BORDER
        ws.merge_cells(start_row=r, start_column=2, end_row=r, end_column=4)
        r += 1

    ws.freeze_panes = "B2"
    ws.page_setup.orientation = "landscape"
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 0
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.page_margins.left = 0.3
    ws.page_margins.right = 0.3
    ws.page_margins.top = 0.4
    ws.page_margins.bottom = 0.4


def build_staff_key_sheet(wb, names):
    ws = wb.create_sheet(title="Staff Key (Full)")
    ws.cell(row=1, column=1, value="Initials").font = Font(bold=True, color="FFFFFF")
    ws.cell(row=1, column=2, value="Full Name").font = Font(bold=True, color="FFFFFF")
    for c in (1, 2):
        ws.cell(row=1, column=c).fill = PatternFill("solid", fgColor="1F3864")
        ws.cell(row=1, column=c).border = BORDER
    r = 2
    for initials, name in sorted(names.items()):
        ws.cell(row=r, column=1, value=initials).border = BORDER
        ws.cell(row=r, column=2, value=name).border = BORDER
        r += 1
    ws.column_dimensions["A"].width = 14
    ws.column_dimensions["B"].width = 32


def build_utilization_sheet(wb, util):
    ws = wb.create_sheet(title="Venue Utilisation")
    heads = ["Room", "Type", "Sessions", "Hours booked", "Hours available", "Utilisation"] + [f"{d} (h)" for d in DAYS]
    for i, h in enumerate(heads, 1):
        c = ws.cell(row=1, column=i, value=h)
        c.font = Font(bold=True, color="FFFFFF"); c.fill = PatternFill("solid", fgColor="1F3864")
        c.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True); c.border = BORDER
    for r, u in enumerate(util, 2):
        vals = [u["name"], u["type"].replace("_", " "), u["sessions"], u["booked"], u["available"], u["pct"] / 100] + \
               [f"{d['booked']}/{d['available']}" for d in u["by_day"]]
        for i, v in enumerate(vals, 1):
            c = ws.cell(row=r, column=i, value=v); c.border = BORDER
            c.alignment = Alignment(horizontal="left" if i <= 2 else "center")
        pc = ws.cell(row=r, column=6); pc.number_format = "0%"
        pc.fill = PatternFill("solid", fgColor="F8CBAD" if u["pct"] >= 85 else "E2EFDA" if u["pct"] >= 25 else "FFF2CC")
    n = len(util) + 3
    ws.cell(row=n, column=1, value="Utilisation = hours booked / hours the room could be used (teaching hours minus lunch minus periods blocked for other schools).")
    ws.cell(row=n + 1, column=1, value="Red-ish: 85% or more (tight). Yellow: under 25% (barely used).")
    for col, w in zip("ABCDEFGHIJK", (24, 16, 10, 14, 16, 12, 9, 9, 9, 9, 9)):
        ws.column_dimensions[col].width = w


def build_workbook_bytes(results, rules: Rules, dataset) -> bytes:
    names = {l.id: l.name for l in dataset.lecturers}
    wb = Workbook()
    wb.remove(wb.active)
    color_map = {}
    for cohort in cohorts_from_results(results):
        build_sheet(wb, cohort, results, color_map, rules, names)
    build_utilization_sheet(wb, room_utilization(results, rules, dataset))
    build_staff_key_sheet(wb, names)
    buf = BytesIO()
    wb.save(buf)
    return buf.getvalue()
