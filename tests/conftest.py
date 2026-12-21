import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
SAMPLE = ROOT / "sample"


@pytest.fixture(autouse=True)
def local_storage(monkeypatch):
    from app import workspaces
    monkeypatch.setattr(workspaces, 'URL', None)


@pytest.fixture()
def empty_client(tmp_path, monkeypatch):
    """A client whose saved rules/data live in a temp folder, so tests never touch real data."""
    from app import main
    monkeypatch.setattr(main, "RULES_PATH", tmp_path / "rules.json")
    monkeypatch.setattr(main, "DATASET_PATH", tmp_path / "dataset.json")
    return TestClient(main.app)


@pytest.fixture()
def client(empty_client):
    """Start import and round-trip tests with the full case study."""
    empty_client.post("/api/dataset/reset").raise_for_status()
    empty_client.post("/api/rules/reset").raise_for_status()
    return empty_client


def files_of(*paths):
    out = []
    for p in paths:
        p = Path(p)
        out.append(("files", (p.name, p.read_bytes(), "application/octet-stream")))
    return out


def upload(client, *paths, apply=False):
    return client.post(f"/api/upload?apply={'true' if apply else 'false'}", files=files_of(*paths)).json()


def assert_clean(g, rules=None):
    """Independent re-check of a /api/generate response (does not trust the server's own checks)."""
    assert g["status"] in ("OPTIMAL", "FEASIBLE"), g.get("reasons")
    assert all(not v for v in g["checks"].values()), g["checks"]
    rows = g["sessions"]
    day = {"Mon": 0, "Tue": 1, "Wed": 2, "Thu": 3, "Fri": 4}
    lo, hi = g["hours"]
    lunch = g["lunch"]
    for r in rows:
        assert lo <= r["start"] and r["end"] <= hi, r
        if lunch["enabled"]:
            assert not (r["start"] < lunch["end"] and r["end"] > lunch["start"]), r
    for i, a in enumerate(rows):
        for b in rows[i + 1:]:
            if a["day"] != b["day"] or not (a["start"] < b["end"] and b["start"] < a["end"]):
                continue
            assert a["room"] != b["room"], f"room clash {a['sid']} {b['sid']}"
            assert a["lecturer"] != b["lecturer"], f"lecturer clash {a['sid']} {b['sid']}"
            same_slot = a["slot"] and a["slot"] == b["slot"]
            assert same_slot or not (set(a["cohorts"]) & set(b["cohorts"])), f"cohort clash {a['sid']} {b['sid']}"
