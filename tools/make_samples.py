"""Regenerates the files in sample/ from the app's own format definition.
Run from the project root:  uv run python tools/make_samples.py"""
from pathlib import Path

from app import dataio
from app.dataset import Dataset

ROOT = Path(__file__).resolve().parent.parent / "sample"


def write_csvs(folder: Path, tables):
    folder.mkdir(parents=True, exist_ok=True)
    for name, data in dataio.csv_files(tables).items():
        (folder / name).write_bytes(data)


def main():
    # 1. guided templates
    t = ROOT / "template"; t.mkdir(parents=True, exist_ok=True)
    (t / "SET_data_template.xlsx").write_bytes(dataio.template_xlsx())
    write_csvs(t / "csv", None)

    # 2. the full SET data, exactly as the app holds it
    ex = ROOT / "example"; ex.mkdir(parents=True, exist_ok=True)
    tables = dataio.dataset_to_tables(Dataset.default())
    (ex / "SET_data_example.xlsx").write_bytes(dataio.build_workbook(tables))
    write_csvs(ex / "csv", tables)

    # 3. a small, different institution (shows the format is not SET-specific)
    s = lambda code, name, typ, hrs, room, lec, coh, **kw: {
        "course_code": code, "course_name": name, "type": typ, "hours": hrs, "room_type": room,
        "lecturer": lec, "cohorts": coh, **kw}
    small = {
        "Lecturers": [{"initials": i, "name": n} for i, n in [
            ("AB", "Ms. Amina Bello"), ("CK", "Mr. Charles Kato"), ("DN", "Dr. Dorothy Namuli"),
            ("EO", "Mr. Elias Okello"), ("FM", "Ms. Faith Mukasa"), ("GT", "Mr. George Tumwine")]],
        "Rooms": [{"room_name": n, "room_type": t} for n, t in [
            ("Hall1", "lecture_room"), ("Hall2", "lecture_room"), ("ComputerLab1", "computer_lab"),
            ("ComputerLab2", "computer_lab"), ("Workshop", "technical_lab")]],
        "Cohorts": [{"cohort": "DIT-Y1"}, {"cohort": "DIT-Y2"}],
        "Sessions": [
            s("DIT100", "Professional Ethics", "theory", 2, "lecture_room", "FM", "DIT-Y1; DIT-Y2", required_hours=2, required_practical_hours=0),
            s("DIT101", "Computer Fundamentals", "theory", 2, "lecture_room", "AB", "DIT-Y1", required_hours=4, required_practical_hours=2),
            s("DIT101", "Computer Fundamentals", "practical", 2, "computer_lab", "AB", "DIT-Y1"),
            s("DIT102", "Programming Basics", "theory", 2, "lecture_room", "CK", "DIT-Y1", required_hours=5, required_practical_hours=3, retaker_cohorts="DIT-Y2"),
            s("DIT102", "Programming Basics", "practical", 3, "computer_lab", "CK", "DIT-Y1"),
            s("DIT103", "Mathematics for IT", "theory", 3, "lecture_room", "DN", "DIT-Y1", required_hours=3, required_practical_hours=0),
            s("DIT104", "Communication Skills", "theory", 2, "lecture_room", "FM", "DIT-Y1", required_hours=2, required_practical_hours=0),
            s("DIT105", "Digital Electronics", "theory", 2, "lecture_room", "EO", "DIT-Y1", required_hours=5, required_practical_hours=3),
            s("DIT105", "Digital Electronics", "practical", 3, "technical_lab", "EO", "DIT-Y1"),
            s("DIT201", "Databases", "theory", 2, "lecture_room", "GT", "DIT-Y2", required_hours=5, required_practical_hours=3),
            s("DIT201", "Databases", "practical", 3, "computer_lab", "GT", "DIT-Y2"),
            s("DIT202", "Networking", "theory", 2, "lecture_room", "CK", "DIT-Y2", required_hours=4, required_practical_hours=2),
            s("DIT202", "Networking", "practical", 2, "computer_lab", "CK", "DIT-Y2"),
            s("DIT203", "Web Development", "theory", 2, "lecture_room", "AB", "DIT-Y2", required_hours=5, required_practical_hours=3),
            s("DIT203", "Web Development", "practical", 3, "computer_lab", "AB", "DIT-Y2"),
            s("DIT204", "Entrepreneurship", "theory", 3, "lecture_room", "FM", "DIT-Y2", required_hours=3, required_practical_hours=0),
            s("DIT205", "Mobile Apps (elective)", "theory", 2, "lecture_room", "DN", "DIT-Y2", elective_group="Y2 elective lectures", required_hours=4, required_practical_hours=2),
            s("DIT205", "Mobile Apps (elective)", "practical", 2, "computer_lab", "DN", "DIT-Y2", elective_group="Y2 elective practicals"),
            s("DIT206", "Cloud Computing (elective)", "theory", 2, "lecture_room", "EO", "DIT-Y2", elective_group="Y2 elective lectures", required_hours=4, required_practical_hours=2),
            s("DIT206", "Cloud Computing (elective)", "practical", 2, "computer_lab", "EO", "DIT-Y2", elective_group="Y2 elective practicals"),
        ],
    }
    sm = ROOT / "example_small"; sm.mkdir(parents=True, exist_ok=True)
    (sm / "Demo_Polytechnic_DIT_example.xlsx").write_bytes(dataio.build_workbook(small))
    write_csvs(sm / "csv", small)

    # 4. messy-but-valid: semicolons, BOM, lower case, "3 hrs", friendly names, comments, unknown column
    messy = (
        "\ufeff# SET Year 1 - first draft, exported from the old spreadsheet\r\n"
        "Course Unit Code *;Course Unit Name *;Session Type *;Duration of This Session (Hours) *;Room Type *;Main Lecturer (Initials) *;Teaching Assistants (Initials);Cohorts Taking This Course Unit *;Linked Practical Reference;Total Hours Required Per Week;Practical Hours Required Per Week;Timetable Colour;Notes\r\n"
        "EEE1104;Electric Circuit Theory;Lecture;1 hr;Lecture room;sh;;EEE-Y1, ECE-Y1;;5;3;A8D08D;check with HoD\r\n"
        "EEE1104;;Lecture;1 hr;Lecture room;SH;;eee-y1, ece-y1;;;;;\r\n"
        "EEE1104;;Lab;3 hrs;Technical Lab;SH;PO, OEM;EEE-Y1;CT practical;;;;EEE practical\r\n"
        "EEE1104;;Lab;3 hrs;Technical Lab;sh;\"PO; OLM\";ECE-Y1;CT practical;;;;ECE practical\r\n"
        "\r\n"
        "EMT1101;Calculus;Lecture;3;Lecture room;YN;;\"EEE-Y1; ECE-Y1\";;5;0;C5D9F1;\r\n"
        "EMT1101;;Lecture;2.0;Lecture room;YN;;\"EEE-Y1; ECE-Y1\";;;;;\r\n"
        "# programming block\r\n"
        "CPE1105;Structured Programming with C;Practical;3;Computer Lab;AMO;\"GH; OGA\";EEE-Y1, ECE-Y1;;4;3;FFFF00;\r\n"
        "CPE1105;;Lecture;1;Lecture Room;AMO;;EEE-Y1, ECE-Y1;;;;;\r\n"
        "CPE1102;ICT & Information Literacy;Practical;3 hours;Computer Lab;ES;GH;EEE-Y1, ECE-Y1;;5;3;FDE9D9;\r\n"
        "CPE1102;;Lecture;2;Lecture Room;ES;;EEE-Y1, ECE-Y1;;;;;\r\n"
        "CSE1103;Communication Skills;Theory;3;Lecture room;OJ;;EEE-Y1, ECE-Y1;;3;0;B1A0C7;\r\n"
    )
    mz = ROOT / "example_messy"; mz.mkdir(parents=True, exist_ok=True)
    (mz / "sessions_messy.csv").write_bytes(messy.encode("utf-8"))

    # 5. invalid: every row has a deliberate mistake; the upload must be refused
    bad = (
        "Course Unit Code *,Course Unit Name *,Session Type *,Duration of This Session (Hours) *,Room Type *,Main Lecturer (Initials) *,Cohorts Taking This Course Unit *,Session Reference\r\n"
        "EEE1104,Electric Circuit Theory,theory,2,lecture_room,SH,EEE-Y1; ECE-Y1,\r\n"          # row 2: fine
        "EEE1104,Electric Circuit Theory,practical,abc,technical_lab,SH,EEE-Y1,\r\n"            # row 3: hours not a number
        "EMT1101,Calculus,seminar,3,lecture_room,YN,EEE-Y1,\r\n"                                # row 4: unknown type
        "CPE1105,Structured Programming with C,practical,3,computer_lab,ZZZ,EEE-Y1,\r\n"        # row 5: unknown lecturer
        "CPE1102,ICT & Information Literacy,theory,2,lecture_room,ES,ECE-Y9,\r\n"               # row 6: unknown cohort
        "CSE1103,,theory,3,lecture_room,OJ,EEE-Y1,\r\n"                                         # row 7: no course name
        "EEE 3102,Microprocessors,theory,3,lecture_room,LSG,ECE-Y3,\r\n"                         # row 8: space in code
        "EMT2101,Differential Equations,theory,12,lecture_room,OJU,EEE-Y2,\r\n"                 # row 9: hours out of range
        "EMT2104,Complex Variables,theory,2,auditorium,RN,EEE-Y2,\r\n"                          # row 10: unknown room type
        "CPE2102,Database Systems,practical,3,computer_lab,LTG,ECE-Y2,DUP1\r\n"                  # row 11: fine
        "CPE2103,Operating Systems Technologies,practical,3,computer_lab,LTG,ECE-Y2,DUP1\r\n"   # row 12: duplicate id
        "EEE4102,Digital Signal Processing,theory,2,technical_lab,EF,ECE-Y4,\r\n"               # row 13: fine
        "EEE4102,DSP,theory,2,technical_lab,EF,ECE-Y4,\r\n"                                     # row 14: course named two ways
    )
    iv = ROOT / "invalid_example"; iv.mkdir(parents=True, exist_ok=True)
    (iv / "sessions_with_errors.csv").write_bytes(bad.encode("utf-8"))

    # README generated from the same spec the importer uses
    md = ["# Sample data files", "",
          "Everything the app needs to schedule comes in as four tables. Use them as four sheets of one Excel workbook, "
          "or as four CSV files (`sessions.csv`, `lecturers.csv`, `rooms.csv`, `cohorts.csv`).", "",
          "## Folders", "",
          "| Folder | What it is |", "|---|---|",
          "| `template/` | Guided workbook with Start Here, dropdowns and example rows. The CSV templates include the same examples. |",
          "| `example/` | The complete SET data (53 sessions, 37 lecturers, 6 rooms, 6 cohorts) as Excel and CSV. Uploading it reproduces the app's built-in data. |",
          "| `example_small/` | A different, small institution (Demo Polytechnic, Diploma in IT: 2 cohorts, 5 rooms, 20 sessions) to show the format is not SET-specific. It has its own rooms, so the SET room rules on the Rules page will not apply to it. |",
          "| `example_messy/` | `sessions_messy.csv`: semicolon separated, lower-case initials, `3 hrs`, `Lecture room`, comment lines, blank lines and an unknown column. It is SET Year 1 and should import cleanly (sessions only; lecturers, rooms and cohorts come from what is already in the app). |",
          "| `invalid_example/` | `sessions_with_errors.csv`: every row has a deliberate mistake. It must be refused with a row-by-row error list, and nothing is saved. |", "",
          "## How an upload works", ""]
    md += [f"- {n}" for n in dataio.NOTES]
    for table, fields in dataio.format_guide()['tables'].items():
        md += ["", f"## {table}", "", "| Column | Required | What to enter |", "|---|---|---|"]
        md += [f"| {f['column']} | {'Yes' if f['required'] else 'No'} | {f['help']} |" for f in fields]
    md += ["", "## Regenerating these files", "", "```bash", "uv run python tools/make_samples.py", "```", ""]
    (ROOT / "README.md").write_text("\n".join(md), encoding="utf-8")
    print("sample/ written")


main()
