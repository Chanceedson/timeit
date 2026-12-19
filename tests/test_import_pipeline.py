"""Upload -> parse -> clean -> save -> solve, end to end, against the files in sample/."""
import io
import zipfile

from openpyxl import Workbook, load_workbook

from app import dataio
from conftest import SAMPLE, assert_clean, upload

EX = SAMPLE / "example"
SMALL = SAMPLE / "example_small"


def current(client):
    return client.get("/api/dataset").json()


def generate(client, limit=15):
    return client.post(f"/api/generate?time_limit={limit}").json()


# ---------------------------------------------------------------- template / export
def test_fresh_timetable_has_no_sample_records(empty_client):
    assert current(empty_client) == {"lecturers": [], "rooms": [], "cohorts": [], "sessions": []}
    assert generate(empty_client)["status"] == "INFEASIBLE"
    assert len(empty_client.get("/api/samples").json()) >= 2


def test_template_has_the_documented_structure(client):
    r = client.get("/api/template.xlsx")
    assert r.status_code == 200
    wb = load_workbook(io.BytesIO(r.content))
    assert wb.sheetnames == ["Instructions", "Sessions", "Lecturers", "Rooms", "Cohorts"]
    for table in dataio.TABLES:
        assert [c.value for c in wb[table][1]] == [c for c, _, _ in dataio.SPEC[table]]


def test_blank_template_changes_nothing(client):
    before = current(client)
    for paths in ([SAMPLE / "template" / "SET_data_template.xlsx"],
                  [SAMPLE / "template" / "csv" / f"{t}.csv" for t in ("sessions", "lecturers", "rooms", "cohorts")]):
        rep = upload(client, *paths, apply=True)
        assert rep["ok"] is False and rep["applied"] is False
        assert any("No Sessions" in e["message"] for e in rep["errors"])
        assert len([w for w in rep["warnings"] if "no data rows" in w["message"]]) == 4
    assert current(client) == before


# ---------------------------------------------------------------- round trips and samples
def test_export_then_upload_is_lossless_for_excel_and_csv(client):
    original = current(client)
    xlsx = client.get("/api/dataset/export.xlsx").content
    rep = client.post("/api/upload?apply=true", files=[("files", ("x.xlsx", xlsx, "application/octet-stream"))]).json()
    assert rep["ok"] and rep["applied"] and rep["before"] == rep["after"]
    assert current(client) == original

    z = zipfile.ZipFile(io.BytesIO(client.get("/api/dataset/export-csv.zip").content))
    assert sorted(z.namelist()) == ["cohorts.csv", "lecturers.csv", "rooms.csv", "sessions.csv"]
    rep = client.post("/api/upload?apply=true", files=[("files", (n, z.read(n), "text/csv")) for n in z.namelist()]).json()
    assert rep["ok"], rep["errors"]
    assert current(client) == original


def test_sample_excel_and_csv_give_identical_data_equal_to_built_in(client):
    built_in = current(client)
    a = upload(client, EX / "SET_data_example.xlsx", apply=True)
    assert a["ok"] and a["applied"], a["errors"]
    from_xlsx = current(client)
    client.post("/api/dataset/reset")
    b = upload(client, *[EX / "csv" / f"{t}.csv" for t in ("sessions", "lecturers", "rooms", "cohorts")], apply=True)
    assert b["ok"] and b["applied"], b["errors"]
    assert from_xlsx == current(client) == built_in
    assert a["tables_found"] == {"Sessions": 53, "Lecturers": 37, "Rooms": 6, "Cohorts": 6}


def test_sample_data_generates_a_clean_timetable(client):
    rep = upload(client, EX / "SET_data_example.xlsx", apply=True)
    assert rep["ok"] and rep["data_problems"] == []
    g = generate(client)
    assert_clean(g)
    assert len(g["sessions"]) == 53 and g["report"]["objective"] == 0.0
    assert set(g["cohorts"]) == {"EEE-Y1", "EEE-Y2", "ECE-Y1", "ECE-Y2", "ECE-Y3", "ECE-Y4"}
    assert client.get("/api/export.xlsx").status_code == 200


def test_instrumentation_is_three_lecture_plus_three_practical(client):
    h = client.post("/api/dataset/health", json=current(client)).json()
    ins = next(x for x in h["hours"] if x["code"] == "EEE2105")
    assert (ins["required"], ins["required_practical"]) == (6, 3)
    assert [(r["cohort"], r["theory"], r["practical"], r["total"]) for r in ins["cohorts"]] == \
        [("ECE-Y2", 3, 3, 6), ("EEE-Y2", 3, 3, 6)]


def test_a_different_institution_loads_and_solves(client):
    rep = upload(client, SMALL / "Demo_Polytechnic_DIT_example.xlsx", apply=True)
    assert rep["ok"] and rep["applied"], rep["errors"]
    assert rep["after"] == {"sessions": 20, "courses": 12, "lecturers": 6, "rooms": 5, "cohorts": 2}
    assert rep["data_problems"] == []
    # the SET room rules mention a room this institution does not have: reported, not fatal
    assert any("ComputerLab" in n for n in rep["data_notes"])
    g = generate(client)
    assert_clean(g)
    assert set(g["cohorts"]) == {"DIT-Y1", "DIT-Y2"}
    rooms_used = {s["room"] for s in g["sessions"]}
    assert rooms_used <= {"Hall1", "Hall2", "ComputerLab1", "ComputerLab2", "Workshop"}
    # electives share one timeslot; retaker clashes avoided; hours match
    slots = {}
    for s in g["sessions"]:
        if s["slot"]:
            slots.setdefault(s["slot"], set()).add((s["day"], s["start"], s["end"]))
    assert slots and all(len(v) == 1 for v in slots.values())
    assert g["retaker_clashes"] == []
    assert g["health"]["problems"] == []
    csv_rep = upload(client, *[SMALL / "csv" / f"{t}.csv" for t in ("sessions", "lecturers", "rooms", "cohorts")])
    assert csv_rep["ok"] and csv_rep["after"] == rep["after"]


# ---------------------------------------------------------------- messy but valid input
def test_messy_csv_is_cleaned_and_solves(client):
    rep = upload(client, SAMPLE / "example_messy" / "sessions_messy.csv", apply=True)
    assert rep["ok"] and rep["applied"], rep["errors"]
    assert rep["tables_found"] == {"Sessions": 11}
    assert any("notes" in w["message"].lower() for w in rep["warnings"])      # unknown column ignored
    ds = current(client)
    rows = {(s["code"], s["kind"], s["hours"], s["room_type"], s["lecturer"], tuple(sorted(s["cohorts"])),
             tuple(s["assistants"])) for s in ds["sessions"]}
    expected = {
        ("EEE1104", "theory", 1, "lecture_room", "SH", ("ECE-Y1", "EEE-Y1"), ()),
        ("EEE1104", "practical", 3, "technical_lab", "SH", ("EEE-Y1",), ("PO", "OEM")),
        ("EEE1104", "practical", 3, "technical_lab", "SH", ("ECE-Y1",), ("PO", "OLM")),
        ("EMT1101", "theory", 3, "lecture_room", "YN", ("ECE-Y1", "EEE-Y1"), ()),
        ("EMT1101", "theory", 2, "lecture_room", "YN", ("ECE-Y1", "EEE-Y1"), ()),
        ("CPE1105", "practical", 3, "computer_lab", "AMO", ("ECE-Y1", "EEE-Y1"), ("GH", "OGA")),
        ("CPE1105", "theory", 1, "lecture_room", "AMO", ("ECE-Y1", "EEE-Y1"), ()),
        ("CPE1102", "practical", 3, "computer_lab", "ES", ("ECE-Y1", "EEE-Y1"), ("GH",)),
        ("CPE1102", "theory", 2, "lecture_room", "ES", ("ECE-Y1", "EEE-Y1"), ()),
        ("CSE1103", "theory", 3, "lecture_room", "OJ", ("ECE-Y1", "EEE-Y1"), ()),
    }
    assert expected <= rows and len(ds["sessions"]) == 11
    # blank cells inherit course-level values from the course's first row
    ct = [s for s in ds["sessions"] if s["code"] == "EEE1104"]
    assert {s["name"] for s in ct} == {"Electric Circuit Theory"}
    assert {(s["required_hours"], s["required_practical_hours"], s["color"]) for s in ct} == {(5, 3, "#a8d08d")}
    assert len({s["shared_with"] for s in ct if s["shared_with"]}) == 1 and sum(bool(s["shared_with"]) for s in ct) == 2
    assert rep["data_problems"] == []
    g = generate(client)
    assert_clean(g)
    assert len(g["sessions"]) == 11


def test_excel_quirks_are_handled(client):
    """Title rows above the header, lower-case sheet name, float cells, stray spaces, blank rows, comments."""
    wb = Workbook(); ws = wb.active; ws.title = "sessions"
    ws.append(["SET draft timetable data"]); ws.append([])
    ws.append(["Course Code", "Course Name", "Type", "Hours", "Room Type", "Lecturer", "Cohorts"])
    ws.append(["CPE1105", "Structured Programming with C", "Practical", 3.0, " Computer Lab ", " amo ", " eee-y1 ; ece-y1 "])
    ws.append([None] * 7)
    ws.append(["#note", "ignored"])
    ws.append(["CPE1105", None, "Lecture", "1", "lecture_room", "AMO", "EEE-Y1; ECE-Y1"])
    buf = io.BytesIO(); wb.save(buf)
    rep = client.post("/api/upload?apply=true", files=[("files", ("draft.xlsx", buf.getvalue(), "application/octet-stream"))]).json()
    assert rep["ok"] and rep["applied"], rep["errors"]
    ds = current(client)
    assert [(s["code"], s["name"], s["hours"], s["room_type"], s["lecturer"], sorted(s["cohorts"])) for s in ds["sessions"]] == [
        ("CPE1105", "Structured Programming with C", 3, "computer_lab", "AMO", ["ECE-Y1", "EEE-Y1"]),
        ("CPE1105", "Structured Programming with C", 1, "lecture_room", "AMO", ["ECE-Y1", "EEE-Y1"])]
    assert_clean(generate(client))


# ---------------------------------------------------------------- bad input is refused cleanly
def test_invalid_file_is_refused_with_row_numbers_and_nothing_is_saved(client):
    before = current(client)
    rep = upload(client, SAMPLE / "invalid_example" / "sessions_with_errors.csv", apply=True)
    assert rep["ok"] is False and rep["applied"] is False and rep["after"] is None
    got = {(e["row"], e["column"]) for e in rep["errors"]}
    assert got == {(3, "hours"), (4, "type"), (5, "lecturer"), (6, "cohorts"), (7, "course_name"), (8, "course_code"),
                   (9, "hours"), (10, "room_type"), (12, "session_id"), (14, "course_name")}
    msg = {e["row"]: e["message"] for e in rep["errors"]}
    assert "Did you mean one of: ECE-Y1, ECE-Y2, ECE-Y3, ECE-Y4" in msg[6] and "ECE-Y9" in msg[6]
    assert "row 13" in msg[14] and "row 11" in msg[12]
    assert current(client) == before
    assert_clean(generate(client))        # the app is still usable afterwards


def test_cross_table_problems_are_caught_before_saving(client):
    before = current(client)
    lecturers = "initials,name\r\nSH,Dr. Ssali Hussein\r\n"
    p = client_path = None
    import tempfile, pathlib
    d = pathlib.Path(tempfile.mkdtemp()); p = d / "lecturers.csv"; p.write_text(lecturers)
    rep = upload(client, p, apply=True)          # lecturers replaced, but existing sessions still use others
    assert rep["ok"] is False and rep["applied"] is False
    assert any(e["table"] == "Data check" and "is not in the lecturer list" in e["message"] for e in rep["errors"])
    assert current(client) == before


def test_partial_upload_replaces_only_that_table(client):
    import pathlib, tempfile
    d = pathlib.Path(tempfile.mkdtemp()); p = d / "rooms.csv"
    rooms = current(client)["rooms"] + [{"name": "NewHall", "type": "lecture_room"}]
    p.write_text("room_name,room_type\r\n" + "".join(f"{r['name']},{r['type']}\r\n" for r in rooms))
    before = current(client)
    rep = upload(client, p, apply=True)
    assert rep["ok"] and rep["applied"] and rep["tables_found"] == {"Rooms": 7}
    after = current(client)
    assert len(after["rooms"]) == 7 and after["sessions"] == before["sessions"] and after["lecturers"] == before["lecturers"]
    assert_clean(generate(client))


def test_unreadable_and_unsupported_files(client):
    import pathlib, tempfile
    d = pathlib.Path(tempfile.mkdtemp())
    (d / "old.xls").write_bytes(b"x"); (d / "broken.xlsx").write_bytes(b"not a zip"); (d / "notes.pdf").write_bytes(b"%PDF")
    (d / "empty.csv").write_bytes(b"")
    for name, text in [("old.xls", ".xls"), ("broken.xlsx", "could not be opened"), ("notes.pdf", "Unsupported")]:
        rep = upload(client, d / name)
        assert rep["ok"] is False and any(text in e["message"] for e in rep["errors"]), (name, rep["errors"])
    assert upload(client, d / "empty.csv")["ok"] is False
    two = upload(client, EX / "csv" / "sessions.csv", SMALL / "csv" / "sessions.csv")
    assert two["ok"] is False and any("provided twice" in e["message"] for e in two["errors"])


def test_hour_mismatch_in_an_upload_is_reported_and_blocks_generation(client):
    import pathlib, tempfile
    text = (EX / "csv" / "sessions.csv").read_text(encoding="utf-8-sig").replace(
        "EMT1101,Calculus,theory,3,", "EMT1101,Calculus,theory,1,", 1)
    p = pathlib.Path(tempfile.mkdtemp()) / "sessions.csv"; p.write_text(text, encoding="utf-8")
    rep = upload(client, p, apply=True)
    assert rep["ok"] and rep["applied"]                    # structurally valid, so it is saved...
    assert any("EMT1101" in x and "3h" in x for x in rep["data_problems"])   # ...but flagged
    g = generate(client)
    assert g["status"] == "INFEASIBLE" and any("EMT1101" in r for r in g["reasons"])


# ---------------------------------------------------------------- one-click samples
def test_one_click_samples_go_straight_to_a_clean_timetable(client):
    listing = client.get("/api/samples").json()
    assert {x["id"] for x in listing} == {"set", "small"} and all(x["available"] for x in listing)
    for sid, cohorts, n in [("small", {"DIT-Y1", "DIT-Y2"}, 20), ("set", {"EEE-Y1", "EEE-Y2", "ECE-Y1", "ECE-Y2", "ECE-Y3", "ECE-Y4"}, 53)]:
        rep = client.post(f"/api/samples/{sid}/load").json()
        assert rep["ok"] and rep["applied"] and rep["data_problems"] == []
        g = generate(client)
        assert_clean(g)
        assert set(g["cohorts"]) == cohorts and len(g["sessions"]) == n
        assert g["health"]["warnings"] == [] or sid == "set"      # no stale room rules after loading the small demo
    assert client.get("/api/rules").json()["unavailability"] != []  # SET load restored its room blocks
    assert client.get("/api/samples/small/download").status_code == 200
    assert client.post("/api/samples/nope/load").status_code == 404
