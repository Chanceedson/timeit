"""
Constraint-Based Timetable Generator (SET, Soroti University pilot)
---------------------------------------------------------------------
Hard constraints:
  1. No lecturer double-booking
  2. No room double-booking
  3. No cohort double-booking
  4. Operating window: Mon-Fri, 08:00-17:00 only
  5. Lunch (13:00-14:00) blocked for every session
  6. Computer Lab blocked: all Friday, Tuesday 14:00-17:00
  7. Split-practical pairing: same room, same primary lecturer, and
     either (a) same day split across lunch, or (b) exactly 1 day apart
  8. Fixed room pool: 3 technical labs, 1 computer lab, 2 lecture rooms

Soft constraints (objective function -- minimized, not required):
  (a) A course's sessions, as experienced by a given cohort, should
      spread across >=2 days rather than all land on one day
  (b) Math (EMT-coded) courses preferably sit within 09:00-13:00
  Retaker-overlap is NOT modelled yet -- needs individual
  student-override data not yet built into this POC.
"""

from ortools.sat.python import cp_model
from dataclasses import dataclass, field, replace
from collections import defaultdict

from .rules import Rules, WEIGHTS

DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri"]
DAY_IDX = {d: i for i, d in enumerate(DAYS)}

@dataclass
class Session:
    sid: str
    course: str
    duration: int
    room_type: str
    lecturer: str
    cohorts: list
    slot: str = None   # sessions sharing a slot id are alternatives in ONE
                       # time slot (e.g. elective options): the cohort is
                       # booked once; each option has its own room+lecturer
    name: str = ""
    kind: str = ""
    # These ordered display roles do not reserve lecturer time.
    co_lecturers: list = field(default_factory=list)
    assistants: list = field(default_factory=list)
    color: str = ""
    retaker_cohorts: list = field(default_factory=list)
    link: str = None
    source_id: str = None  # editable session behind a generated booking
    required_lab: str | None = None

    @property
    def label(self) -> str:
        if self.name:
            return f"{self.course.split('-')[0]} {self.name} ({self.kind})"
        return self.course


def course_base(course_str):
    return course_str.split("-")[0]


def dataset_to_inputs(ds):
    """Turn the editable dataset into what the model builder consumes."""
    from .dataset import resolve_colors
    colors = resolve_colors(ds)
    rooms = {r.name: r.type for r in ds.rooms}
    used_ids = {s.id for s in ds.sessions}
    used_links = {s.shared_with for s in ds.sessions}
    out = []
    for sp in ds.sessions:
        booking = Session(
            sid=sp.id, course=f"{sp.code}-{sp.name} ({sp.kind})", duration=sp.hours,
            room_type=sp.room_type, lecturer=sp.lecturer, cohorts=list(sp.cohorts),
            slot=sp.elective_group, name=sp.name, kind=sp.kind, required_lab=sp.required_lab,
            co_lecturers=list(sp.co_lecturers), assistants=list(sp.assistants), link=sp.shared_with,
            color=(sp.color or colors[sp.code]).lower(),
            retaker_cohorts=list(sp.retaker_cohorts),
        )
        if not sp.split_by_cohort:
            out.append(booking)
            continue
        link = f"split:{sp.id}"
        while link in used_links:
            link += ":"
        used_links.add(link)
        for i, cohort in enumerate(sp.cohorts, 1):
            sid = f"{sp.id}:{i}"
            while sid in used_ids:
                sid += ":"
            used_ids.add(sid)
            out.append(replace(booking, sid=sid, source_id=sp.id, cohorts=[cohort], link=link))
    return out, rooms, _pairs(out)


def _pairs(sess):
    """(a, b) session-id pairs for shared practicals, from their link ids."""
    groups = defaultdict(list)
    for s in sess:
        if s.link:
            groups[s.link].append(s.sid)
    # For three or more cohorts, constrain successive bookings in selection order.
    return [pair for ids in groups.values() for pair in zip(ids, ids[1:])]


def _successive_gaps(model, days):
    """Sort variable weekdays without imposing any ordering on the input sessions."""
    last = len(DAYS) - 1
    if len(days) == 2:
        gap = model.NewIntVar(0, last, 'spread_gap')
        model.AddAbsEquality(gap, days[0] - days[1])
        yield gap
        return

    # Insert each day into a sorted sequence of CP variables, retaining duplicates.
    ordered = []
    for day in days:
        for i, earlier in enumerate(ordered):
            low = model.NewIntVar(0, last, 'earlier_day')
            high = model.NewIntVar(0, last, 'later_day')
            model.AddMinEquality(low, [earlier, day])
            model.Add(high == earlier + day - low)
            ordered[i], day = low, high
        ordered.append(day)
    for a, b in zip(ordered, ordered[1:]):
        yield b - a


def build_and_solve(rules: Rules, dataset, time_limit: float = 30, *, diagnose=False):
    sessions, ROOMS, SPLIT_PAIRS = dataset_to_inputs(dataset)
    if not sessions:
        return [], {"status": "OPTIMAL", "objective": 0.0, "spread_violations": 0,
                    "spread_pairs_total": 0, "elective_slots": 0,
                    "math_violations": 0, "math_sessions_total": 0}
    DAY_START, DAY_END = rules.operating_hours.start, rules.operating_hours.end
    LUNCH_ON = rules.lunch.enabled
    LUNCH_START, LUNCH_END = rules.lunch.start, rules.lunch.end
    model = cp_model.CpModel()

    day_vars, start_vars, room_vars = {}, {}, {}
    global_start_vars, interval_vars = {}, {}
    room_interval_by_room = {r: [] for r in ROOMS}
    interval_by_lecturer = {}
    interval_by_cohort = {}

    eligible_rooms_by_type = {}
    for rtype in set(ROOMS.values()):
        eligible_rooms_by_type[rtype] = [r for r, t in ROOMS.items() if t == rtype]

    by_sid = {s.sid: s for s in sessions}
    windows = {s.id: s.allowed_hours(rules) for s in dataset.sessions if s.time_window}

    # Elective slots: the first session in a slot owns the time variables;
    # the other options in that slot reuse them (one booking for the cohort,
    # each option still gets its own room + lecturer below).
    slot_rep = {}
    for s in sessions:
        if s.slot and s.slot not in slot_rep:
            slot_rep[s.slot] = s.sid

    # A separate feasibility run can switch off whole bookings. Elective options
    # and linked lab halves stay together when extracting a conflicting subset.
    assumptions = {}
    resources = {}
    presence = {}

    def resource(key):
        if key not in resources:
            resources[key] = model.NewBoolVar(key)
        return resources[key]

    def resource_interval(session, key, assigned):
        # In the diagnostic pass only, a resource can be relaxed independently
        # of the booking. The production pass always enforces every conflict.
        active = model.NewBoolVar(f"{session.sid}_{key}")
        model.AddBoolAnd([assigned, resource(key)]).OnlyEnforceIf(active)
        model.AddBoolOr([assigned.Not(), resource(key).Not(), active])
        start = global_start_vars[session.sid]
        return model.NewOptionalIntervalVar(start, session.duration, start + session.duration, active, key)

    for s in sessions:
        if diagnose:
            key = ("slot", s.slot) if s.slot else ("pair", s.link) if s.link else ("session", s.sid)
            if key not in assumptions:
                assumptions[key] = (model.NewBoolVar(f"include_{s.sid}"), [])
            present, members = assumptions[key]
            if (s.source_id or s.sid) not in members:
                members.append(s.source_id or s.sid)
            presence[s.sid] = present
        rep = slot_rep.get(s.slot) if s.slot else None
        if rep and rep != s.sid:
            assert by_sid[rep].duration == s.duration, f"slot {s.slot}: options must share a duration"
            day = day_vars[rep]
            start = start_vars[rep]
            gstart = global_start_vars[rep]
            interval = interval_vars[rep]
            day_vars[s.sid], start_vars[s.sid] = day, start
            global_start_vars[s.sid], interval_vars[s.sid] = gstart, interval
            end = start + s.duration
        else:
            day = model.NewIntVar(0, 4, f"day_{s.sid}")
            start = model.NewIntVar(DAY_START, DAY_END - s.duration, f"start_{s.sid}")
            day_vars[s.sid] = day
            start_vars[s.sid] = start

            end = start + s.duration
            if LUNCH_ON:
                before_lunch = model.NewBoolVar(f"before_lunch_{s.sid}")
                model.Add(end <= LUNCH_START).OnlyEnforceIf(before_lunch)
                model.Add(start >= LUNCH_END).OnlyEnforceIf(before_lunch.Not())

            gstart = model.NewIntVar(0, 4 * 100 + DAY_END, f"gstart_{s.sid}")
            model.Add(gstart == day * 100 + start)
            global_start_vars[s.sid] = gstart

            if diagnose:
                interval = model.NewOptionalIntervalVar(gstart, s.duration, gstart + s.duration, present, f"iv_{s.sid}")
            else:
                interval = model.NewIntervalVar(gstart, s.duration, gstart + s.duration, f"iv_{s.sid}")
            interval_vars[s.sid] = interval

        # Apply every option's window to a shared elective slot, and to each split booking.
        window = windows.get(s.source_id or s.sid)
        if window:
            guard = [present, resource(f"Time window for {s.label}")] if diagnose else []
            model.Add(start >= window[0]).OnlyEnforceIf(guard)
            model.Add(end <= window[1]).OnlyEnforceIf(guard)

        candidates = eligible_rooms_by_type[s.room_type]
        room_choice = model.NewIntVarFromDomain(
            cp_model.Domain.FromValues(range(-1 if diagnose else 0, len(candidates))), f"room_{s.sid}"
        )
        room_vars[s.sid] = room_choice
        if s.required_lab:
            # Keep room indices consistent across linked bookings and result decoding.
            guard = [present, resource(f"Required lab: {s.required_lab}")] if diagnose else []
            model.Add(room_choice == candidates.index(s.required_lab)).OnlyEnforceIf(guard)
        if diagnose:
            model.Add(room_choice >= 0).OnlyEnforceIf(present)
            model.Add(room_choice == -1).OnlyEnforceIf(present.Not())
        for i, rname in enumerate(candidates):
            is_this_room = model.NewBoolVar(f"is_{s.sid}_{rname}")
            model.Add(room_choice == i).OnlyEnforceIf(is_this_room)
            model.Add(room_choice != i).OnlyEnforceIf(is_this_room.Not())
            if diagnose:
                opt_interval = resource_interval(s, f"Room {rname}", is_this_room)
            else:
                opt_interval = model.NewOptionalIntervalVar(
                    gstart, s.duration, gstart + s.duration, is_this_room, f"opt_{s.sid}_{rname}"
                )
            room_interval_by_room[rname].append(opt_interval)

            for ri, ur in enumerate(rules.unavailability):
                if not ur.enabled or ur.room != rname:
                    continue
                guard = [is_this_room]
                if diagnose:
                    guard.append(resource(f"Blocked {rname} on {', '.join(ur.days)} {ur.start:02d}:00–{ur.end:02d}:00"))
                for dname in ur.days:
                    d_idx = DAY_IDX[dname]
                    if ur.start <= DAY_START and ur.end >= DAY_END:
                        model.Add(day != d_idx).OnlyEnforceIf(guard)
                        continue
                    on_day = model.NewBoolVar(f"ua_{ri}_{dname}_{s.sid}_{rname}")
                    model.Add(day == d_idx).OnlyEnforceIf(on_day)
                    model.Add(day != d_idx).OnlyEnforceIf(on_day.Not())
                    before_blk = model.NewBoolVar(f"uab_{ri}_{dname}_{s.sid}_{rname}")
                    model.Add(end <= ur.start).OnlyEnforceIf([*guard, on_day, before_blk])
                    model.Add(start >= ur.end).OnlyEnforceIf([*guard, on_day, before_blk.Not()])

        teaching = resource_interval(s, f"Lecturer {s.lecturer}", present) if diagnose else interval
        interval_by_lecturer.setdefault(s.lecturer, []).append(teaching)
        for c in s.cohorts:
            interval_by_cohort.setdefault(c, []).append(interval)

    for ivs in room_interval_by_room.values():
        model.AddNoOverlap(ivs)
    for ivs in interval_by_lecturer.values():
        model.AddNoOverlap(ivs)

    # Cohort no-overlap. An elective slot is ONE booking for the cohort
    # (represented by its first option), so options inside it never
    # compete with each other -- no exemption logic needed.
    cohort_sids = defaultdict(set)
    for s in sessions:
        rep_sid = slot_rep[s.slot] if s.slot else s.sid
        for c in s.cohorts:
            cohort_sids[c].add(rep_sid)

    for cohort, sids in cohort_sids.items():
        if diagnose:
            model.AddNoOverlap([resource_interval(by_sid[sid], f"Cohort {cohort}", presence[sid])
                                for sid in sorted(sids)])
            continue
        sids = sorted(sids)
        for i in range(len(sids)):
            for j in range(i + 1, len(sids)):
                model.AddNoOverlap([interval_vars[sids[i]], interval_vars[sids[j]]])

    # ---- Hard constraint: split-practical pairing ----
    for a_sid, b_sid in SPLIT_PAIRS:
        a, b = by_sid[a_sid], by_sid[b_sid]
        assert a.lecturer == b.lecturer

        linked = [resource(f"Linked practical {a.link}")] if diagnose else []
        model.Add(room_vars[a_sid] == room_vars[b_sid]).OnlyEnforceIf(linked)

        day_a, day_b = day_vars[a_sid], day_vars[b_sid]
        start_a, start_b = start_vars[a_sid], start_vars[b_sid]
        end_a, end_b = start_a + a.duration, start_b + b.duration

        same_day = model.NewBoolVar(f"sameday_{a_sid}_{b_sid}")
        model.Add(day_a == day_b).OnlyEnforceIf(same_day)
        model.Add(day_a != day_b).OnlyEnforceIf(same_day.Not())

        a_before_b_after = model.NewBoolVar(f"a_before_{a_sid}_{b_sid}")
        model.Add(end_a <= LUNCH_START).OnlyEnforceIf([same_day, a_before_b_after])
        model.Add(start_b >= LUNCH_END).OnlyEnforceIf([same_day, a_before_b_after])

        b_before_a_after = model.NewBoolVar(f"b_before_{a_sid}_{b_sid}")
        model.Add(end_b <= LUNCH_START).OnlyEnforceIf([same_day, b_before_a_after])
        model.Add(start_a >= LUNCH_END).OnlyEnforceIf([same_day, b_before_a_after])

        if LUNCH_ON:
            pair_guard = [same_day, *linked]
            if diagnose:
                pair_guard.append(assumptions[("pair", a.link)][0])
            model.AddBoolOr([a_before_b_after, b_before_a_after]).OnlyEnforceIf(pair_guard)

        day_diff = model.NewIntVar(-4, 4, f"daydiff_{a_sid}_{b_sid}")
        model.Add(day_diff == day_a - day_b)
        abs_day_diff = model.NewIntVar(0, 4, f"absdaydiff_{a_sid}_{b_sid}")
        model.AddAbsEquality(abs_day_diff, day_diff)
        model.Add(abs_day_diff == 1).OnlyEnforceIf([same_day.Not(), *linked])

    if diagnose:
        model.AddAssumptions([literal for literal, _ in assumptions.values()])
        model.AddAssumptions(list(resources.values()))
        solver = cp_model.CpSolver()
        solver.parameters.num_search_workers = 1
        solver.parameters.max_time_in_seconds = time_limit
        status = solver.Solve(model)
        core = set(solver.SufficientAssumptionsForInfeasibility()) if status == cp_model.INFEASIBLE else set()
        ids = [sid for literal, members in assumptions.values() if literal.Index() in core for sid in members]
        return ids, [name for name, literal in resources.items() if literal.Index() in core]

    # =========================================================
    # SOFT CONSTRAINTS -- objective function
    # =========================================================
    penalty_terms = []

    # (a) Inclusive span: Monday to Tuesday is two days. Never wrap past Friday.
    course_cohort_groups = defaultdict(list)
    for s in sessions:
        key_course = course_base(s.course)
        for c in s.cohorts:
            course_cohort_groups[(key_course, c)].append(s.sid)

    spread_gaps = []
    target_gap = rules.spread.days - 1
    if rules.spread.enabled:
        for sids in course_cohort_groups.values():
            days = [day_vars[sid] for sid in dict.fromkeys(sids)]
            for gap in _successive_gaps(model, days):
                # Indexed by elapsed weekdays. For a 3-day span prefer consecutive
                # days to a longer gap; same-day stacking is always last.
                costs = [6, 1, 0, 2, 3] if target_gap == 2 else [6, 0, 1, 2, 3]
                index = model.NewIntVar(0, len(DAYS) - 1, 'spread_gap_index')
                model.Add(index == gap)
                cost = model.NewIntVar(0, max(costs), 'spread_cost')
                model.AddElement(index, costs, cost)
                penalty_terms.append((cost, WEIGHTS[rules.spread.weight]))
                spread_gaps.append(gap)

    # (b) Math courses preferably within 09:00-13:00
    math_violation_vars = []
    mw = rules.math_window
    for s in (sessions if mw.enabled else []):
        if not course_base(s.course).startswith(tuple(mw.tag_prefixes)):
            continue
        end = start_vars[s.sid] + s.duration
        too_early = model.NewBoolVar(f"math_early_{s.sid}")
        model.Add(start_vars[s.sid] < mw.start).OnlyEnforceIf(too_early)
        model.Add(start_vars[s.sid] >= mw.start).OnlyEnforceIf(too_early.Not())

        too_late = model.NewBoolVar(f"math_late_{s.sid}")
        model.Add(end > mw.end).OnlyEnforceIf(too_late)
        model.Add(end <= mw.end).OnlyEnforceIf(too_late.Not())

        violates = model.NewBoolVar(f"math_violates_{s.sid}")
        model.AddBoolOr([too_early, too_late]).OnlyEnforceIf(violates)
        model.AddBoolAnd([too_early.Not(), too_late.Not()]).OnlyEnforceIf(violates.Not())

        math_violation_vars.append(violates)
        penalty_terms.append((violates, WEIGHTS[mw.weight]))

    # (d) retakers: a flagged course should not overlap the classes of the
    #     cohorts its retakers come from (they must attend both).
    retaker_vars = []
    if rules.retakers.enabled:
        sids_of = defaultdict(list)
        for s in sessions:
            for c in s.cohorts:
                sids_of[c].append(s.sid)
        done = set()
        for s in sessions:
            for rc in s.retaker_cohorts:
                for t_sid in sids_of.get(rc, []):
                    t = by_sid[t_sid]
                    key = frozenset((s.sid, t_sid))
                    if (t_sid == s.sid or set(s.cohorts) & set(t.cohorts)   # same cohort: already can't overlap
                            or (s.slot and s.slot == t.slot) or key in done):
                        continue
                    done.add(key)
                    a, b = s.sid, t_sid
                    same_day = model.NewBoolVar(f"rt_day_{a}_{b}")
                    model.Add(day_vars[a] == day_vars[b]).OnlyEnforceIf(same_day)
                    model.Add(day_vars[a] != day_vars[b]).OnlyEnforceIf(same_day.Not())
                    a_first = model.NewBoolVar(f"rt_af_{a}_{b}")
                    model.Add(start_vars[a] + s.duration <= start_vars[b]).OnlyEnforceIf(a_first)
                    model.Add(start_vars[a] + s.duration > start_vars[b]).OnlyEnforceIf(a_first.Not())
                    b_first = model.NewBoolVar(f"rt_bf_{a}_{b}")
                    model.Add(start_vars[b] + t.duration <= start_vars[a]).OnlyEnforceIf(b_first)
                    model.Add(start_vars[b] + t.duration > start_vars[a]).OnlyEnforceIf(b_first.Not())
                    clash = model.NewBoolVar(f"rt_clash_{a}_{b}")
                    model.AddBoolAnd([same_day, a_first.Not(), b_first.Not()]).OnlyEnforceIf(clash)
                    model.AddBoolOr([same_day.Not(), a_first, b_first]).OnlyEnforceIf(clash.Not())
                    retaker_vars.append(clash)
                    penalty_terms.append((clash, WEIGHTS[rules.retakers.weight]))

    model.Minimize(sum(var * weight for var, weight in penalty_terms))

    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = time_limit
    solver.parameters.num_search_workers = 8
    status = solver.Solve(model)

    if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        return None, {"status": solver.StatusName(status)}

    results = []
    for s in sessions:
        d = solver.Value(day_vars[s.sid])
        st = solver.Value(start_vars[s.sid])
        rchoice = solver.Value(room_vars[s.sid])
        rname = eligible_rooms_by_type[s.room_type][rchoice]
        results.append((s, DAYS[d], st, st + s.duration, rname))

    soft_report = {
        "status": "OPTIMAL" if status == cp_model.OPTIMAL else "FEASIBLE",
        "objective": solver.ObjectiveValue(),
        "spread_days": rules.spread.days,
        "spread_fallbacks": sum(solver.Value(gap) == 1 for gap in spread_gaps) if target_gap == 2 else 0,
        "spread_violations": sum(solver.Value(gap) != target_gap for gap in spread_gaps),
        "spread_pairs_total": len(spread_gaps),
        "elective_slots": len(slot_rep),
        "math_violations": sum(solver.Value(v) for v in math_violation_vars),
        "math_sessions_total": len(math_violation_vars),
        "retaker_overlaps": sum(solver.Value(v) for v in retaker_vars),
        "retaker_pairs_total": len(retaker_vars),
    }
    return results, soft_report


def verify_no_conflicts(results):
    """Independent brute-force check. Options inside the same elective
    slot coincide by design (a student attends one), so they are not a
    cohort clash; room and lecturer clashes are still checked."""
    problems = []

    def overlaps(a, b):
        (s1, d1, st1, en1, r1) = a
        (s2, d2, st2, en2, r2) = b
        if d1 != d2:
            return False
        return st1 < en2 and st2 < en1

    for i in range(len(results)):
        for j in range(i + 1, len(results)):
            a, b = results[i], results[j]
            if overlaps(a, b):
                same_slot = a[0].slot is not None and a[0].slot == b[0].slot
                if a[4] == b[4]:
                    problems.append(f"Room clash in {a[4]}: {a[0].label} and {b[0].label}")
                if a[0].lecturer == b[0].lecturer:
                    problems.append(f"Lecturer {a[0].lecturer} is double-booked: {a[0].label} and {b[0].label}")
                shared = set(a[0].cohorts) & set(b[0].cohorts)
                if shared and not same_slot:
                    problems.append(f"{', '.join(sorted(shared))} is double-booked: {a[0].label} and {b[0].label}")
    return problems


def verify_split_pairs(results, rules: Rules):
    LUNCH_ON = rules.lunch.enabled
    LUNCH_START, LUNCH_END = rules.lunch.start, rules.lunch.end
    by_sid = {r[0].sid: r for r in results}
    problems = []
    for a_sid, b_sid in _pairs([r[0] for r in results]):
        s, day_a, st_a, en_a, room_a = by_sid[a_sid]
        s2, day_b, st_b, en_b, room_b = by_sid[b_sid]
        if room_a != room_b:
            problems.append(f"{s.label} [{','.join(s.cohorts)}] / [{','.join(s2.cohorts)}]: different rooms ({room_a} vs {room_b})")
        if day_a == day_b:
            straddles_lunch = (en_a <= LUNCH_START and st_b >= LUNCH_END) or \
                               (en_b <= LUNCH_START and st_a >= LUNCH_END)
            if LUNCH_ON and not straddles_lunch:
                problems.append(f"{s.label} halves are on {day_a} but not split across lunch")
        else:
            d = abs(DAY_IDX[day_a] - DAY_IDX[day_b])
            if d != 1:
                problems.append(f"{s.label} halves are {d} days apart (must be consecutive)")
    return problems


def retaker_clash_details(results):
    """Report each affected cohort, even when several share the conflicting class."""
    by_cohort = defaultdict(list)
    for r in results:
        for c in r[0].cohorts:
            by_cohort[c].append(r)
    out, seen = [], set()
    for s, day, st, en, _ in results:
        for rc in s.retaker_cohorts:
            for t, d2, st2, en2, _r in by_cohort.get(rc, []):
                if t.sid == s.sid or set(s.cohorts) & set(t.cohorts) or (s.slot and s.slot == t.slot):
                    continue
                key = (s.sid, t.sid, rc)
                if day == d2 and st < en2 and st2 < en and key not in seen:
                    seen.add(key)
                    out.append({
                        'session_id': s.source_id or s.sid, 'retaken': s.label,
                        'cohort': rc, 'conflicting': t.label, 'day': day,
                        'start': max(st, st2), 'end': min(en, en2),
                    })
    return sorted(out, key=lambda row: (DAY_IDX[row['day']], row['start'], row['cohort']))


def retaker_clashes(results):
    return [format_retaker_clash(row) for row in retaker_clash_details(results)]


def format_retaker_clash(row):
    return (f"{row['retaken']}: retakers from {row['cohort']} also have {row['conflicting']} "
            f"on {row['day']} (overlap {row['start']:02d}:00-{row['end']:02d}:00)")


def verify_rules(results, rules: Rules):
    """Independent check of the editable hard rules (hours, lunch, blocked
    rooms), separate from the solver so a modelling slip can't hide."""
    problems = []
    for s, day, st, en, room in results:
        if st < rules.operating_hours.start or en > rules.operating_hours.end:
            problems.append(f"{s.label}: {st:02d}:00-{en:02d}:00 is outside teaching hours")
        if rules.lunch.enabled and st < rules.lunch.end and en > rules.lunch.start:
            problems.append(f"{s.label}: overlaps lunch ({day} {st:02d}:00-{en:02d}:00)")
        for ur in rules.unavailability:
            if ur.enabled and ur.room == room and day in ur.days and st < ur.end and en > ur.start:
                problems.append(f"{s.label}: {room} is blocked ({ur.label or ur.id}) on {day}")
    return problems


def sessions_as_dicts(results):
    return [
        {"sid": s.sid, "course": s.course, "code": course_base(s.course),
         "name": s.name, "kind": s.kind, "color": s.color, "co_lecturers": s.co_lecturers, "assistants": s.assistants, "day": day,
         "start": st, "end": en, "room": room, "lecturer": s.lecturer,
         "cohorts": s.cohorts, "slot": s.slot}
        for s, day, st, en, room in results
    ]
