from io import BytesIO
from zipfile import ZipFile

from openpyxl import load_workbook
import pytest

from app import main
from app.dataset import Dataset, course_hours
from conftest import assert_clean


def course(total=None, practical=None, theory=2, lab=3):
    sessions = []
    for kind, hours in (("theory", theory), ("practical", lab)):
        if hours:
            sessions.append(dict(id=kind, code="DL101", name="Digital Logic", kind=kind, hours=hours,
                                 cohorts=["ECE-Y1", "EEE-Y1"], lecturer="JD", assistants=["AB"],
                                 room_type="technical_lab", required_hours=total,
                                 required_practical_hours=practical))
    return dict(lecturers=[dict(id="JD", name="Jane"), dict(id="AB", name="Alex")],
                rooms=[dict(name="Lab", type="technical_lab")],
                cohorts=["ECE-Y1", "EEE-Y1"], sessions=sessions)


@pytest.mark.parametrize("total,practical,theory,lab,valid", [
    (5, 3, 2, 3, True), (5, 0, 5, 0, True), (5, 0, 2, 3, False),
    (0, 0, 0, 0, True), (0, 0, 2, 0, False), (5, None, 2, 3, True),
    (None, None, 2, 3, True), (None, 0, 2, 3, False), (3, 4, 0, 3, False),
    (5, 3, 2, 0, False),
])
def test_weekly_hours(empty_client, total, practical, theory, lab, valid):
    data = course(total, practical, theory, lab)
    response = empty_client.put("/api/dataset", json=data)
    if total is not None and practical is not None and practical > total:
        assert response.status_code == 422
        return
    response.raise_for_status()
    saved = empty_client.get("/api/dataset").json()
    rows = course_hours(Dataset.model_validate(saved))
    if not data["sessions"]:
        assert rows == []
        return
    assert rows[0]["required"] == total
    assert rows[0]["required_practical"] == practical
    assert (not rows[0]["issues"]) == valid
    assert rows[0]["checked"] == (total is not None or practical is not None)


def test_cohort_downloads_include_shared_but_not_other_bookings(empty_client):
    from io import BytesIO
    from openpyxl import load_workbook
    from pypdf import PdfReader

    data = course()
    data['lecturers'].append({'id': 'XY', 'name': 'Other Staff'})
    data['sessions'][1].update(code='XX999', name='Other Course', cohorts=['EEE-Y1'], lecturer='XY')
    empty_client.put('/api/dataset', json=data).raise_for_status()
    params = {'cohort': 'ECE-Y1'}
    assert empty_client.get('/api/export.pdf', params=params).status_code == 409
    result = empty_client.post('/api/generate').json()
    assert result['status'] in ('OPTIMAL', 'FEASIBLE')
    for ext in ('xlsx', 'pdf'):
        url = f'/api/export.{ext}'
        assert empty_client.get(url, params={'cohort': 'missing'}).status_code == 404
        response = empty_client.get(url, params=params)
        assert f'ECE-Y1.{ext}' in response.headers['content-disposition']
        if ext == 'xlsx':
            wb = load_workbook(BytesIO(response.content))
            assert wb.sheetnames == ['ECE-Y1']
            text = ' '.join(str(c.value) for row in wb.active for c in row)
        else:
            pdf = PdfReader(BytesIO(response.content))
            text = ' '.join(page.extract_text() for page in pdf.pages)
            assert 'ECE-Y1' in text
        assert 'DL101' in text and 'Jane' in text and 'Alex' in text
        assert 'XX999' not in text and 'Other Staff' not in text


def test_shared_lab_and_export(empty_client):
    data = course(3, 3, 0, 3)
    empty_client.put("/api/dataset", json=data).raise_for_status()
    result = empty_client.post("/api/generate").json()
    assert_clean(result)
    assert len(result["sessions"]) == 1
    health = result["health"]
    assert [r["practical"] for r in health["hours"][0]["cohorts"]] == [3, 3]
    assert [r["demand"] for r in health["lecturers"]] == [3]
    assert sum(r["demand"] for r in health["room_types"]) == 3
    binary = empty_client.get("/api/dataset/export.xlsx").content
    report = empty_client.post("/api/upload?apply=true", files={"files": ("sessions.xlsx", binary)}).json()
    assert report["applied"]
    saved = empty_client.get("/api/dataset").json()["sessions"]
    assert len(saved) == 1 and set(saved[0]["cohorts"]) == set(data["cohorts"])


def test_fragmented_lab_availability(empty_client):
    empty_client.put("/api/dataset", json=course(3, 3, 0, 3)).raise_for_status()
    rules = empty_client.get("/api/rules").json()
    rules["unavailability"] = [dict(id=str(hour), room="Lab", start=hour, end=hour+1,
                                    days=main.DAYS) for hour in (10, 15)]
    empty_client.put("/api/rules", json=rules).raise_for_status()
    result = empty_client.post("/api/generate").json()
    assert result["status"] == "INFEASIBLE"
    assert result["diagnostics"][0]["sessions"] == ["practical"]
    assert "uninterrupted" in result["diagnostics"][0]["message"]


@pytest.mark.parametrize("status", ["UNKNOWN", "MODEL_INVALID"])
def test_solver_status(empty_client, monkeypatch, status):
    empty_client.put("/api/dataset", json=course()).raise_for_status()
    monkeypatch.setattr(main, "build_and_solve", lambda *args, **kwargs: (None, {"status": status}))
    assert empty_client.post("/api/generate").json()["status"] == status



def test_conflicting_bookings_identify_resource(empty_client):
    # Six 4h bookings require six mornings (the afternoon is only 3h).
    data = course(24, 24, 0, 4)
    base = data["sessions"][0]
    data["sessions"] = [dict(base, id=str(i), code=f"DL{i}", required_hours=None,
                             required_practical_hours=None) for i in range(6)]
    empty_client.put("/api/dataset", json=data).raise_for_status()
    result = empty_client.post("/api/generate").json()
    assert result["status"] == "INFEASIBLE"
    issue = result["diagnostics"][0]
    assert len(issue["sessions"]) == 6
    assert "Conflicting constraints" in issue["message"]


def test_zero_survives_excel_roundtrip(empty_client):
    data = course(0, 0, 2, 0)
    empty_client.put("/api/dataset", json=data).raise_for_status()
    binary = empty_client.get("/api/dataset/export.xlsx").content
    report = empty_client.post("/api/upload?apply=true", files={"files": ("zero.xlsx", binary)}).json()
    assert report["applied"]
    saved = empty_client.get("/api/dataset").json()["sessions"][0]
    assert saved["required_hours"] == saved["required_practical_hours"] == 0


@pytest.mark.parametrize("co,assistants", [
    (["JD"], []), (["AB"], ["AB"]), (["AB", "AB"], []), ([], ["AB", "AB"]), (["MISSING"], []),
])
def test_staff_roles_are_unique_and_registered(empty_client, co, assistants):
    data = course()
    data["sessions"][0].update(co_lecturers=co, assistants=assistants)
    assert empty_client.put("/api/dataset", json=data).status_code == 422


def test_ordered_teaching_team_and_parallel_electives(empty_client):
    data = course(theory=2, lab=0)
    data["lecturers"].extend([dict(id="CD", name="Chris"), dict(id="EF", name="Ed")])
    first = data["sessions"][0]
    first.update(co_lecturers=["EF", "CD"], elective_group="Choice")
    # Both the assistant and a co-lecturer teach other options at this exact time.
    for person in ("AB", "EF"):
        data["rooms"].append(dict(name="Lab" + person, type="technical_lab"))
        data["sessions"].append(dict(first, lecturer=person, code="DL" + person, id=person,
                                     co_lecturers=[], assistants=[]))
    empty_client.put("/api/dataset", json=data).raise_for_status()
    result = empty_client.post("/api/generate").json()
    assert_clean(result)
    assert len({(s["day"], s["start"]) for s in result["sessions"]}) == 1
    row = next(s for s in result["sessions"] if s["sid"] == "theory")
    assert row["co_lecturers"] == ["EF", "CD"] and row["assistants"] == ["AB"]
    assert sorted(l["demand"] for l in result["health"]["lecturers"]) == [2, 2, 2]
    sheet = load_workbook(BytesIO(empty_client.get("/api/export.xlsx").content))["ECE-Y1"]
    assert any("Co: EF, CD; TA: AB" in str(c.value) for r in sheet for c in r)

    binary = empty_client.get("/api/dataset/export.xlsx").content
    archive = ZipFile(BytesIO(empty_client.get("/api/dataset/export-csv.zip").content))
    for files in [[("files", ("data.xlsx", binary))], [("files", (n, archive.read(n))) for n in archive.namelist()]]:
        report = empty_client.post("/api/upload?apply=true", files=files).json()
        assert report["applied"], report
        saved = empty_client.get("/api/dataset").json()["sessions"][0]
        assert saved["lecturer"] == "JD"
        assert saved["co_lecturers"] == ["EF", "CD"] and saved["assistants"] == ["AB"]
