"""
The data going into the solver -- lecturers, rooms, cohorts and the weekly
teaching sessions -- as a validated, editable dataset.

Everything the timetable chief can change lives here: a session's hours,
whether it is theory or practical, the room type it needs, its lecturer (and
optional co-lecturers and assistants), which cohorts attend, and the two grouping tools:

  * elective_group -- sessions with the same name are ALTERNATIVES held in one
    shared timeslot (a student attends one). The cohort is booked once.
  * shared_with    -- exactly two sessions with the same name are the two
    halves of a shared practical (one lab, same-day-across-lunch or
    consecutive days).
"""
import json
from collections import defaultdict
from pathlib import Path
from typing import Literal, Optional

from pydantic import BaseModel, Field, field_validator, model_validator

from .rules import Rules

RoomType = Literal["lecture_room", "technical_lab", "computer_lab"]
ROOM_TYPE_LABELS = {
    "lecture_room": "Lecture rooms",
    "technical_lab": "Technical labs",
    "computer_lab": "Computer labs",
}
DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri"]
DEFAULT_PATH = Path(__file__).parent / "default_dataset.json"

# The colours the published SET timetables use. New courses are given one of
# these automatically so a regenerated timetable keeps the same look.
PALETTE = ["#ffff00", "#a8d08d", "#c5d9f1", "#fde9d9", "#b1a0c7", "#d9d9d9",
           "#f79646", "#9bbb59", "#c4d79b", "#d8e4bc", "#ccc0da", "#fcd5b4"]


class Lecturer(BaseModel):
    id: str = Field(pattern=r"^[A-Za-z0-9]{1,12}$")   # initials, e.g. SH
    name: str = Field(min_length=1, max_length=80)


class Room(BaseModel):
    name: str = Field(pattern=r"^[A-Za-z0-9_-]{1,30}$")
    type: RoomType


class SessionSpec(BaseModel):
    id: str = Field(min_length=1, max_length=40)
    code: str = Field(pattern=r"^[A-Za-z0-9]{2,12}$")
    name: str = Field(min_length=1, max_length=90)
    kind: Literal["theory", "practical"]
    hours: int = Field(ge=1, le=8)
    room_type: RoomType
    required_lab: Optional[str] = None
    lecturer: str
    co_lecturers: list[str] = Field(default_factory=list)
    assistants: list[str] = []
    cohorts: list[str] = Field(min_length=1)
    elective_group: Optional[str] = None
    shared_with: Optional[str] = None
    split_by_cohort: bool = False
    time_window: Optional[str] = None

    @field_validator('time_window')
    @classmethod
    def validate_window(cls, value):
        if value in (None, 'before_lunch', 'after_lunch'):
            return value
        parts = value.split('-')
        if len(parts) == 2 and all(p.isdecimal() for p in parts):
            start, end = map(int, parts)
            if 0 <= start < end <= 24:
                return f'{start}-{end}'
        raise ValueError('Use before_lunch, after_lunch or a whole-hour range such as 14-17.')

    def allowed_hours(self, rules: Rules) -> tuple[int, int]:
        if self.time_window == 'before_lunch':
            return 0, rules.lunch.start
        if self.time_window == 'after_lunch':
            return rules.lunch.end, 24
        if self.time_window:
            start, end = self.time_window.split('-')
            return int(start), int(end)
        return 0, 24

    @property
    def booking_hours(self) -> int:
        return self.hours * (len(self.cohorts) if self.split_by_cohort else 1)
    color: Optional[str] = Field(default=None, pattern=r"^#[0-9A-Fa-f]{6}$")
    retaker_cohorts: list[str] = []   # cohorts whose students may be retaking this course
    # Course-level weekly hours EACH cohort must receive (blank = not checked)
    required_hours: Optional[int] = Field(default=None, ge=0, le=20)
    required_practical_hours: Optional[int] = Field(default=None, ge=0, le=20)

    @property
    def label(self) -> str:
        return f"{self.code} {self.name} ({self.kind})"


class Dataset(BaseModel):
    lecturers: list[Lecturer]
    rooms: list[Room]
    cohorts: list[str]
    sessions: list[SessionSpec]

    @model_validator(mode="after")
    def _check(self):
        errs: list[str] = []

        def dupes(items, what):
            seen, d = set(), set()
            for x in items:
                (d if x in seen else seen).add(x)
            if d:
                errs.append(f"Duplicate {what}: {', '.join(sorted(d))}")

        dupes([l.id for l in self.lecturers], "lecturer initials")
        dupes([r.name for r in self.rooms], "room names")
        dupes(self.cohorts, "cohorts")
        dupes([s.id for s in self.sessions], "session ids")
        if any(not c.strip() for c in self.cohorts):
            errs.append("A cohort name is empty")

        lect_ids = {l.id for l in self.lecturers}
        cohort_set = set(self.cohorts)
        types_present = {r.type for r in self.rooms}

        for lecturer in self.lecturers:
            if not lecturer.name.strip():
                errs.append(f"Enter a name for lecturer {lecturer.id}")
        for s in self.sessions:
            if not s.name.strip():
                errs.append(f"Enter a name for course {s.code}")
            if len(set(s.cohorts)) != len(s.cohorts):
                errs.append(f"{s.label}: select each attending cohort only once")
            if s.lecturer not in lect_ids:
                errs.append(f"{s.label}: lecturer '{s.lecturer}' is not in the lecturer list")
            dupes([s.lecturer, *s.co_lecturers, *s.assistants], f"staff assignments for {s.label}")
            for co in s.co_lecturers:
                if co not in lect_ids:
                    errs.append(f"{s.label}: co-lecturer '{co}' is not in the lecturer list")
            for a in s.assistants:
                if a not in lect_ids:
                    errs.append(f"{s.label}: assistant '{a}' is not in the lecturer list")
            for c in s.cohorts:
                if c not in cohort_set:
                    errs.append(f"{s.label}: cohort '{c}' does not exist")
            if s.required_lab is not None and (s.room_type != 'technical_lab' or not any(
                    r.type == 'technical_lab' and r.name == s.required_lab for r in self.rooms)):
                errs.append(f"{s.label}: choose a registered technical lab or use automatic assignment")
            if s.room_type not in types_present:
                errs.append(f"{s.label}: needs a {ROOM_TYPE_LABELS[s.room_type].lower()[:-1]} but none exists")
            if (s.required_hours is not None and s.required_practical_hours is not None
                    and s.required_practical_hours > s.required_hours):
                errs.append(f"{s.label}: required practical hours ({s.required_practical_hours}) exceed the required total ({s.required_hours})")
            for rc in s.retaker_cohorts:
                if rc not in cohort_set:
                    errs.append(f"{s.label}: retaker cohort '{rc}' does not exist")
                elif rc in s.cohorts:
                    errs.append(f"{s.label}: {rc} already attends this course unit, so it cannot also be a retaker cohort")
            if s.elective_group and s.shared_with:
                errs.append(f"{s.label}: cannot be both an elective option and a shared practical")
            if s.split_by_cohort:
                if (s.kind != 'practical' or s.room_type != 'technical_lab' or len(s.cohorts) < 2
                        or len(set(s.cohorts)) != len(s.cohorts)):
                    errs.append(f"{s.label}: splitting requires a technical lab practical with at least two distinct cohorts")
                if s.elective_group or s.shared_with:
                    errs.append(f"{s.label}: a split practical cannot also have an elective group or manual link")

        groups = defaultdict(list)
        for s in self.sessions:
            if s.elective_group:
                groups[s.elective_group].append(s)
        for g, members in groups.items():
            if len({m.hours for m in members}) > 1:
                errs.append(f"Elective group '{g}': all options must have the same hours")
            if len({frozenset(m.cohorts) for m in members}) > 1:
                errs.append(f"Elective group '{g}': all options must be for the same cohorts")

        links = defaultdict(list)
        for s in self.sessions:
            if s.shared_with:
                links[s.shared_with].append(s)
        for g, members in links.items():
            if len(members) != 2:
                errs.append(f"Shared practical '{g}' must link exactly 2 sessions (it has {len(members)})")
                continue
            a, b = members
            if (any(m.kind != 'practical' or m.room_type != 'technical_lab' for m in members)
                    or a.code != b.code or set(a.cohorts).intersection(b.cohorts)):
                errs.append(f"Shared practical '{g}': use distinct cohorts of the same technical lab practical")
            if a.lecturer != b.lecturer:
                errs.append(f"Shared practical '{g}': both halves need the same lecturer")
            if a.required_lab and b.required_lab and a.required_lab != b.required_lab:
                errs.append(f"Shared practical '{g}': choose the same lab for both bookings")
            if a.room_type != b.room_type:
                errs.append(f"Shared practical '{g}': both halves need the same room type")

        if errs:
            shown = errs[:6] + ([f"...and {len(errs) - 6} more"] if len(errs) > 6 else [])
            raise ValueError("; ".join(shown))
        # Resolve on load as well as import, before the coordinator opens Entered data.
        colors = resolve_colors(self)
        for session in self.sessions:
            session.color = colors[session.code]
        return self

    @classmethod
    def default(cls) -> "Dataset":
        return cls.model_validate_json(DEFAULT_PATH.read_text())


# ----------------------------------------------------------------------
# Capacity analysis: finds impossible data BEFORE the solver runs, and
# shows how full each resource is (the computer lab is the usual squeeze).
# ----------------------------------------------------------------------
def _free_hours(rules: Rules) -> list[int]:
    oh, lu = rules.operating_hours, rules.lunch
    return [h for h in range(oh.start, oh.end) if not (lu.enabled and lu.start <= h < lu.end)]


def _longest_block(rules: Rules, start=0, end=24) -> int:
    best = run = 0
    prev = None
    for h in _free_hours(rules):
        if not start <= h < end:
            continue
        run = run + 1 if prev is not None and h == prev + 1 else 1
        best, prev = max(best, run), h
    return best


def _room_hours(rules: Rules, room: str) -> int:
    total = 0
    for day in DAY_NAMES:
        for h in _free_hours(rules):
            blocked = any(
                u.enabled and u.room == room and day in u.days and u.start <= h < u.end
                for u in rules.unavailability
            )
            total += 0 if blocked else 1
    return total


def _pct(demand: int, cap: int) -> int:
    return round(100 * demand / cap) if cap else (0 if demand == 0 else 999)


def course_hours(ds: Dataset) -> list[dict]:
    """Weekly-hour validation. For every course, what each cohort actually gets
    (summing the sessions that cohort attends, so a shared practical counts once
    per cohort) against the required weekly hours, if the course has them."""
    order, info = [], {}
    for sp in ds.sessions:
        if sp.code not in info:
            order.append(sp.code)
            info[sp.code] = {"code": sp.code, "name": sp.name, "required": None, "required_practical": None}
        i = info[sp.code]
        if i["required"] is None and sp.required_hours is not None:
            i["required"] = sp.required_hours
        if i["required_practical"] is None and sp.required_practical_hours is not None:
            i["required_practical"] = sp.required_practical_hours

    out = []
    for code in order:
        i, per = info[code], {}
        for sp in ds.sessions:
            if sp.code != code:
                continue
            for c in sp.cohorts:
                row = per.setdefault(c, {"cohort": c, "total": 0, "practical": 0})
                row["total"] += sp.hours
                if sp.kind == "practical":
                    row["practical"] += sp.hours
        issues = []
        allocations = defaultdict(list)
        for c, row in sorted(per.items()):
            row["theory"] = row["total"] - row["practical"]
            allocations[row["total"], row["practical"]].append(c)
        for cohorts in allocations.values():
            row = per[cohorts[0]]
            c = ", ".join(cohorts)
            if i["required"] is not None and row["total"] != i["required"]:
                issues.append(f"{code} {i['name']} ({c}): sessions add up to {row['total']}h but {i['required']}h is required.")
            if i["required_practical"] is not None and row["practical"] != i["required_practical"]:
                issues.append(f"{code} {i['name']} ({c}): {row['practical']}h of practical but {i['required_practical']}h is required.")
        out.append({**i, "cohorts": sorted(per.values(), key=lambda r: r["cohort"]),
                    "checked": i["required"] is not None or i["required_practical"] is not None,
                    "issues": issues})
    return out


def health(rules: Rules, ds: Dataset) -> dict:
    week = len(DAY_NAMES) * len(_free_hours(rules))
    longest = _longest_block(rules)
    problems: list[str] = []
    diagnostics = []

    def issue(message, fix, affected, *targets):
        problems.append(message)
        diagnostics.append({"message": message, "fix": fix, "targets": list(targets),
                            "sessions": [s.id for s in affected]})

    for s in ds.sessions:
        if s.time_window and s.hours > _longest_block(rules, *s.allowed_hours(rules)):
            issue(f"{s.label}: the {s.hours}h session cannot fit in its time window ({s.time_window.replace('_', ' ')}).",
                  "Widen the session time window or adjust the teaching and lunch hours.", [s], "hours", "lunch")
        elif s.hours > longest:
            issue(
                f"{s.label} needs {s.hours}h in one go, but the longest unbroken stretch "
                f"in a day is {longest}h.",
                "Split the session or extend uninterrupted teaching time.", [s], "hours", "lunch"
            )

    room_types = []
    for rtype, label in ROOM_TYPE_LABELS.items():
        rooms = [r for r in ds.rooms if r.type == rtype]
        demand = sum(s.booking_hours for s in ds.sessions if s.room_type == rtype)
        cap = sum(_room_hours(rules, r.name) for r in rooms)
        pct = _pct(demand, cap)
        room_types.append({"type": rtype, "label": label, "rooms": len(rooms),
                           "demand": demand, "capacity": cap, "pct": pct})
        if demand > cap:
            issue(f"{label}: {demand}h needed, {cap}h available.",
                  f"Add {demand - cap}h of room availability or register another suitable room.",
                  [s for s in ds.sessions if s.room_type == rtype], "add-room", "blocks")

    for room in ds.rooms:
        assigned = [s for s in ds.sessions if s.required_lab == room.name]
        if not assigned:
            continue
        demand = sum(s.booking_hours for s in assigned)
        available = _room_hours(rules, room.name)
        if demand > available:
            issue(f"{room.name}: {demand}h assigned, {available}h available.",
                  "Choose another lab or switch some sessions to automatic assignment.", assigned, 'blocks')

    electives = defaultdict(list)
    for s in ds.sessions:
        if s.elective_group:
            electives[s.elective_group].append(s)
    for group, options in electives.items():
        for lecturer in sorted({s.lecturer for s in options}):
            matches = [s for s in options if s.lecturer == lecturer]
            if len(matches) > 1:
                issue(f"{lecturer} teaches {len(matches)} simultaneous options in {group}.",
                      "Assign different lecturers or correct the elective group.", matches)
        for kind in sorted({s.room_type for s in options}):
            matches = [s for s in options if s.room_type == kind]
            count = sum(r.type == kind for r in ds.rooms)
            if len(matches) > count:
                issue(f"{group} needs {len(matches)} simultaneous rooms of type {ROOM_TYPE_LABELS[kind]}. Only {count} available.",
                      "Add suitable rooms or correct the session room types.", matches, "add-room")

    cohort_rows = []
    for c in ds.cohorts:
        demand, seen_groups = 0, set()
        for s in ds.sessions:
            if c not in s.cohorts:
                continue
            if s.elective_group:
                if s.elective_group in seen_groups:
                    continue
                seen_groups.add(s.elective_group)
            demand += s.hours
        pct = _pct(demand, week)
        cohort_rows.append({"id": c, "demand": demand, "capacity": week, "pct": pct})
        if demand > week:
            issue(f"{c} has {demand}h of classes but the week only has {week}h.",
                  f"Reduce the cohort workload by {demand - week}h or extend teaching hours.",
                  [s for s in ds.sessions if c in s.cohorts], "hours")

    names = {l.id: l.name for l in ds.lecturers}
    load = defaultdict(int)
    for s in ds.sessions:
        load[s.lecturer] += s.booking_hours
    lecturer_rows = sorted(
        ({"id": i, "name": names.get(i, i), "demand": d, "capacity": week, "pct": _pct(d, week)}
         for i, d in load.items()),
        key=lambda r: -r["pct"],
    )
    for r in lecturer_rows:
        if r["demand"] > week:
            issue(f"{r['name']} ({r['id']}) teaches {r['demand']}h in a {week}h week.",
                  f"Reassign at least {r['demand'] - week}h to another lecturer or extend teaching hours.",
                  [s for s in ds.sessions if s.lecturer == r["id"]], "hours")

    hours = course_hours(ds)
    for h in hours:
        for message in h["issues"]:
            issue(message, "Adjust the session durations or correct the weekly requirements.",
                  [], "course:" + h["code"])

    warnings: list[str] = []
    room_names = {r.name for r in ds.rooms}
    for u in rules.unavailability:
        if u.room not in room_names:
            warnings.append(f"Rule '{u.label or u.id}' refers to room '{u.room}', which no longer exists.")
    for rt in room_types:
        if rt["demand"] <= rt["capacity"] and rt["pct"] >= 90:
            warnings.append(f"{rt['label']} are {rt['pct']}% full, so there is very little room to move sessions around.")

    return {
        "diagnostics": diagnostics,
        "problems": problems,
        "warnings": warnings,
        "hours": hours,
        "week_hours": week,
        "longest_block": longest,
        "room_types": room_types,
        "cohorts": cohort_rows,
        "lecturers": lecturer_rows[:8],
    }


def resolve_colors(ds: Dataset) -> dict[str, str]:
    """Allocate one colour per Course Unit or connected set of elective options."""
    from collections import Counter

    # A Course Unit can connect distinct lecture and practical elective groups.
    neighbours = defaultdict(set)
    first_option = {}
    for s in ds.sessions:
        if s.elective_group:
            first = first_option.setdefault(s.elective_group, s.code)
            neighbours[first].add(s.code)
            neighbours[s.code].add(first)

    owner = {}
    cohorts = defaultdict(set)
    colors = {}
    for s in ds.sessions:
        if s.code not in owner:
            pending = [s.code]
            while pending:
                code = pending.pop()
                if code not in owner:
                    owner[code] = s.code
                    pending.extend(neighbours[code])
        key = owner[s.code]
        cohorts[key].update(s.cohorts)
        if s.color:
            colors.setdefault(key, s.color.lower())

    # Reserve saved colours first. Reuse the least common colour across the
    # attending cohorts, breaking ties by usage across the whole workbook.
    usage = Counter()
    by_cohort = defaultdict(Counter)
    for key in sorted(cohorts, key=lambda k: k not in colors):
        if key not in colors:
            colors[key] = min(PALETTE, key=lambda c: (
                sum(by_cohort[group][c] for group in cohorts[key]), usage[c]))
        color = colors[key]
        usage[color] += 1
        for group in cohorts[key]:
            by_cohort[group][color] += 1
    return {code: colors[key] for code, key in owner.items()}


def room_utilization(results, rules: Rules, ds: Dataset) -> list[dict]:
    """How loaded each venue is in a SOLVED timetable: hours booked against the
    hours it could have been used (teaching window, minus lunch, minus any
    period another school has it). Includes an hour-by-hour map per room."""
    oh = rules.operating_hours
    free = set(_free_hours(rules))
    occupied: dict[str, set] = {r.name: set() for r in ds.rooms}
    count: dict[str, int] = {r.name: 0 for r in ds.rooms}
    for sess, day, start, end, room in results:
        count[room] += 1
        for h in range(start, end):
            occupied[room].add((day, h))

    out = []
    for r in ds.rooms:
        blocked = {
            (d, h) for d in DAY_NAMES for h in free
            if any(u.enabled and u.room == r.name and d in u.days and u.start <= h < u.end
                   for u in rules.unavailability)
        }
        cells, by_day = {}, []
        for d in DAY_NAMES:
            row = []
            for h in range(oh.start, oh.end):
                if (d, h) in occupied[r.name]:
                    row.append("booked")
                elif h not in free:
                    row.append("lunch")
                elif (d, h) in blocked:
                    row.append("blocked")
                else:
                    row.append("free")
            cells[d] = row
            by_day.append({
                "day": d,
                "booked": sum(1 for (dd, _) in occupied[r.name] if dd == d),
                "available": sum(1 for h in free if (d, h) not in blocked),
            })
        available = sum(x["available"] for x in by_day)
        booked = len(occupied[r.name])
        busiest = max(by_day, key=lambda x: x["booked"])
        out.append({
            "name": r.name, "type": r.type, "sessions": count[r.name],
            "booked": booked, "available": available, "pct": _pct(booked, available),
            "busiest_day": {"day": busiest["day"], "booked": busiest["booked"]},
            "by_day": by_day, "cells": cells,
        })
    return sorted(out, key=lambda x: (-x["pct"], x["name"]))
