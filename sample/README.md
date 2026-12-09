# Sample data files

Everything the app needs to schedule comes in as four tables. Use them as four sheets of one Excel workbook, or as four CSV files (`sessions.csv`, `lecturers.csv`, `rooms.csv`, `cohorts.csv`).

## Folders

| Folder | What it is |
|---|---|
| `template/` | Blank starting point: `SET_data_template.xlsx` (with an Instructions sheet and dropdowns) and header-only CSVs. Each has one grey `#EXAMPLE` row that is ignored on upload. |
| `example/` | The complete SET data (53 sessions, 37 lecturers, 6 rooms, 6 cohorts) as Excel and CSV. Uploading it reproduces the app's built-in data. |
| `example_small/` | A different, small institution (Demo Polytechnic, Diploma in IT: 2 cohorts, 5 rooms, 20 sessions) to show the format is not SET-specific. It has its own rooms, so the SET room rules on the Rules page will not apply to it. |
| `example_messy/` | `sessions_messy.csv`: semicolon separated, lower-case initials, `3 hrs`, `Lecture room`, comment lines, blank lines and an unknown column. It is SET Year 1 and should import cleanly (sessions only; lecturers, rooms and cohorts come from what is already in the app). |
| `invalid_example/` | `sessions_with_errors.csv`: every row has a deliberate mistake. It must be refused with a row-by-row error list, and nothing is saved. |

## How an upload works

- Four tables: Sessions, Lecturers, Rooms, Cohorts (four sheets in one workbook, or four CSV files).
- You can upload any subset. Each table you include REPLACES the matching table in the system; tables you leave out are kept.
- A table with a header but no data rows is treated as not provided (it never wipes existing data).
- One Sessions row = one weekly teaching session, for example the 2-hour Calculus lecture or the 3-hour Circuit Theory practical.
- Course-level columns (course_name, required_hours, required_practical_hours, retaker_cohorts, colour) only need to be filled on the first row of a course; later rows inherit them. If filled on several rows they must agree.
- Lists use semicolons: EEE-Y1; ECE-Y1.
- Lecturer initials and cohort names must match the Lecturers and Cohorts tables (upper/lower case is ignored).
- Rows whose first cell starts with # are comments and are ignored (the template's example rows use this).
- CSV files: UTF-8 or Excel's CSV; comma, semicolon or tab separated; the column names decide which table a file is, so file names do not matter.
- Nothing is saved until the whole upload is valid. The check shows errors with the sheet and row number.

## Sessions

| Column | Required | What to enter |
|---|---|---|
| `course_code` | Yes | Course code, 2-12 letters/digits, no spaces. Example: EEE1104 |
| `course_name` | Yes | Course title. Example: Electric Circuit Theory |
| `type` | Yes | theory or practical |
| `hours` | Yes | Hours per week for THIS session, a whole number 1-8. Example: 3 |
| `room_type` | Yes | What it needs: lecture_room, technical_lab or computer_lab |
| `lecturer` | Yes | Initials of the main lecturer; must exist in Lecturers. Example: SH |
| `assistants` | No | Other staff, initials separated by semicolons. Example: PO; OEM (shown on the timetable only) |
| `cohorts` | Yes | Cohorts attending, separated by semicolons; must exist in Cohorts. Example: EEE-Y1; ECE-Y1 |
| `elective_group` | No | Sessions with the SAME text are alternatives held in one shared timeslot. Same hours and cohorts required. |
| `shared_practical` | No | EXACTLY two sessions with the same text are the two halves of a shared practical (same lecturer and room type). |
| `required_hours` | No | Total weekly hours each cohort must get from this course. Blank = not checked. Example: 5 |
| `required_practical_hours` | No | Of those, how many are practical (0 for theory-only courses). Blank = not checked. |
| `retaker_cohorts` | No | Cohorts whose students retake this course, separated by semicolons. Example: EEE-Y2; ECE-Y2 |
| `colour` | No | Timetable colour as hex. Example: #FFFF00. Blank = automatic. |
| `session_id` | No | Optional unique id. Blank = generated (for example EEE1104-T1). |

## Lecturers

| Column | Required | What to enter |
|---|---|---|
| `initials` | Yes | Short code shown on the timetable, 1-12 letters/digits, unique. Example: SH |
| `name` | Yes | Full name. Example: Dr. Ssali Hussein |

## Rooms

| Column | Required | What to enter |
|---|---|---|
| `room_name` | Yes | Letters, digits, - or _, unique. Example: ComputerLab |
| `room_type` | Yes | lecture_room, technical_lab or computer_lab |

## Cohorts

| Column | Required | What to enter |
|---|---|---|
| `cohort` | Yes | Name of a class that moves through the timetable together. Example: ECE-Y3 |

## Regenerating these files

```bash
uv run python tools/make_samples.py
```
