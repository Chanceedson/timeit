# Sample data files

Everything the app needs to schedule comes in as four tables. Use them as four sheets of one Excel workbook, or as four CSV files (`sessions.csv`, `lecturers.csv`, `rooms.csv`, `cohorts.csv`).

## Folders

| Folder | What it is |
|---|---|
| `template/` | Guided workbook with Start Here, dropdowns and example rows. The CSV templates include the same examples. |
| `example/` | The complete SET data (53 sessions, 37 lecturers, 6 rooms, 6 cohorts) as Excel and CSV. Uploading it reproduces the app's built-in data. |
| `example_small/` | A different, small institution (Demo Polytechnic, Diploma in IT: 2 cohorts, 5 rooms, 20 sessions) to show the format is not SET-specific. It has its own rooms, so the SET room rules on the Rules page will not apply to it. |
| `example_messy/` | `sessions_messy.csv`: semicolon separated, lower-case initials, `3 hrs`, `Lecture room`, comment lines, blank lines and an unknown column. It is SET Year 1 and should import cleanly (sessions only; lecturers, rooms and cohorts come from what is already in the app). |
| `invalid_example/` | `sessions_with_errors.csv`: every row has a deliberate mistake. It must be refused with a row-by-row error list, and nothing is saved. |

## How an upload works

- Complete Lecturers, Rooms and Cohorts first. Use one Course Units row per weekly session. An asterisk (*) marks a required heading.
- Enter data below the examples or overwrite them. Unchanged examples are skipped. To use an example exactly as shown, clear the word Example in its last column.
- Match lecturer initials and cohort names to their lists. Separate multiple entries with semicolons, e.g. ECE-Y2; EEE-Y2.
- Repeat the Course Unit code on each row. Its name, weekly totals and retaker cohorts need only be entered once. Repeated values must agree.
- For a shared Technical Lab practical, enter one row with all cohorts and the duration for one cohort, even when they attend separately.
- Each populated table replaces the corresponding saved list. Empty or omitted tables are kept. When updating, download current data first and keep all rows you still need.
- Extract CSV files before upload. Course Units is sessions.csv. Keep the headings and save as UTF-8. Upload related files together.

## Lecturers

| Column | Required | What to enter |
|---|---|---|
| Initials | Yes | Use unique initials for each lecturer or assistant, 1–12 letters or digits. Example: BRM |
| Full Name | Yes | Full name. Example: Balinda Roland Mujungu |
| Example Row (delete “Example” to import this row) | No | Want to use this row exactly as shown? Delete only the word “Example” in this cell. To skip the example, leave the whole row untouched. New or edited rows are imported automatically. |

## Rooms

| Column | Required | What to enter |
|---|---|---|
| Room Name | Yes | Letters, digits, - or _, unique. Example: ComputerLab |
| Room Type | Yes | Choose Lecture Room, Technical Lab or Computer Lab. |
| Example Row (delete “Example” to import this row) | No | Want to use this row exactly as shown? Delete only the word “Example” in this cell. To skip the example, leave the whole row untouched. New or edited rows are imported automatically. |

## Cohorts

| Column | Required | What to enter |
|---|---|---|
| Cohort Name | Yes | Name of a class that moves through the timetable together. Example: ECE-Y3 |
| Example Row (delete “Example” to import this row) | No | Want to use this row exactly as shown? Delete only the word “Example” in this cell. To skip the example, leave the whole row untouched. New or edited rows are imported automatically. |

## Course Units

| Column | Required | What to enter |
|---|---|---|
| Course Unit Code | Yes | Course unit code, 2-12 letters/digits, no spaces. Example: EEE1104 |
| Course Unit Name | Yes | Course unit title. Example: Electric Circuit Theory |
| Session Type | Yes | theory or practical |
| Duration of This Session (Hours) | Yes | Hours per week for THIS session, a whole number 1-8. Example: 3 |
| Room Type | Yes | Choose the type of room required: Lecture Room, Technical Lab or Computer Lab. The scheduler selects a free room. |
| Main Lecturer (Initials) | Yes | Initials of the main lecturer; must exist in Lecturers. Example: SH |
| Cohorts Taking This Course Unit | Yes | Cohorts attending, separated by semicolons; must exist in Cohorts. Example: EEE-Y1; ECE-Y1 |
| Additional Lecturers (Initials) | No | Additional lecturer initials in teaching order, separated by semicolons. |
| Teaching Assistants (Initials) | No | Teaching assistant initials separated by semicolons. Example: PO; OEM |
| When Can This Session Be Scheduled? | No | Session time: Any teaching time (blank), Before lunch, After lunch or custom hours such as 14:00-17:00. |
| How Should Cohorts Attend the Practical? | No | Only for a Technical Lab practical shared by two or more cohorts. Leave blank to attend together. For separate sessions, list all cohorts once and enter the full duration per cohort. |
| Electives to Schedule at the Same Time | No | Sessions with the SAME text are alternatives held in one shared timeslot. Same hours and cohorts required. |
| Total Hours Required Per Week | No | Total weekly hours each cohort must get from this course unit. Blank = not checked. Example: 5 |
| Practical Hours Required Per Week | No | Of those, how many are practical (0 for theory-only course units). Blank = not checked. |
| Which Cohorts Have Students Retaking This Course Unit? (Optional) | No | Enter the current cohorts of students retaking this Course Unit, e.g. ECE-Y3; ECE-Y4 for a Year 2 unit. Exclude regular cohorts and student names. Leave blank if none. Avoiding clashes is a preference. |
| Required Technical Lab (Optional) | No | For Technical Lab sessions only, enter a room name exactly as listed in Rooms. Leave blank to let the scheduler choose. |
| Example Row (delete “Example” to import this row) | No | Want to use this row exactly as shown? Delete only the word “Example” in this cell. To skip the example, leave the whole row untouched. New or edited rows are imported automatically. |

## Regenerating these files

```bash
uv run python tools/make_samples.py
```
