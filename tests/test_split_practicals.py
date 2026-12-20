import pytest

from app.dataset import Dataset, health
from app.rules import Rules
from app.solver import build_and_solve, verify_split_pairs


def practical(**changes):
    data = Dataset.default().model_dump()
    row = next(s for s in data['sessions'] if s['shared_with'])
    row.update(shared_with=None, hours=2, cohorts=data['cohorts'][:2], retaker_cohorts=[],
               required_hours=2, required_practical_hours=2)
    row.update(changes)
    data['sessions'] = [row]
    return Dataset.model_validate(data)


@pytest.mark.parametrize('count', [2, 3])
def test_split_reserves_full_lab_and_staff_time_per_cohort(count):
    rules = Rules()
    ds = practical(split_by_cohort=True, cohorts=Dataset.default().cohorts[:count])
    report = health(rules, ds)
    assert report['lecturers'][0]['demand'] == 2 * count
    assert sum(r['demand'] for r in report['room_types']) == 2 * count
    assert max(c['demand'] for c in report['cohorts']) == 2
    results, _ = build_and_solve(rules, ds)
    assert [s.cohorts for s, *_ in results] == [[c] for c in ds.sessions[0].cohorts]
    assert len({room for *_, room in results}) == 1
    assert all(end - start == 2 for _, _, start, end, _ in results)
    assert not verify_split_pairs(results, rules)


@pytest.mark.parametrize('split', [False, True])
def test_manual_lab_assignment_survives_export_and_scheduling(split):
    from app import dataio
    data = practical(split_by_cohort=split).model_dump()
    data['rooms'].append({'name': 'SelectedLab', 'type': 'technical_lab'})
    data['sessions'][0]['required_lab'] = 'SelectedLab'
    ds = Dataset.model_validate(data)
    rules = Rules()
    report, imported = dataio.import_files([('data.xlsx', dataio.export_xlsx(ds))], practical(), rules)
    assert report['ok'], report['errors']
    results, _ = build_and_solve(rules, imported)
    assert [room for *_, room in results] == ['SelectedLab'] * (2 if split else 1)
    data['rooms'][-1]['type'] = 'lecture_room'
    with pytest.raises(ValueError, match='registered technical lab'):
        Dataset.model_validate(data)


def test_unsplit_technical_lab_books_once():
    ds = practical()
    results, _ = build_and_solve(Rules(), ds)
    assert len(results) == 1 and results[0][0].cohorts == ds.sessions[0].cohorts


def test_old_global_switch_cannot_override_course_unit_split():
    rules = Rules.model_validate({'split_practicals': {'enabled': False}})
    assert 'split_practicals' not in rules.model_dump()
    ds = practical(split_by_cohort=True, time_window='15-17')
    results, _ = build_and_solve(rules, ds)
    first, second = results
    assert first[4] == second[4]
    assert not verify_split_pairs(results, rules)
    assert verify_split_pairs([first, (*second[:4], 'DifferentLab')], rules)


def test_after_lunch_follows_changed_lunch_for_both_cohorts():
    rules = Rules(lunch={'start': 14, 'end': 15})
    ds = practical(split_by_cohort=True, time_window='after_lunch')
    results, _ = build_and_solve(rules, ds)
    assert len(results) == 2
    assert all((start, end) == (15, 17) for _, _, start, end, _ in results)
    assert not verify_split_pairs(results, rules)


def test_window_must_fit_full_session():
    ds = practical(time_window='12-15')  # lunch interrupts this window
    report = health(Rules(), ds)
    assert any('time window' in problem for problem in report['problems'])
    results, _ = build_and_solve(Rules(), ds)
    assert results is None


def test_custom_hours_and_morning_can_differ_within_one_unit():
    ds = practical(time_window='15-17')
    ds.sessions.append(ds.sessions[0].model_copy(update={'id': 'early', 'time_window': 'before_lunch'}))
    results, _ = build_and_solve(Rules(), ds)
    slots = {s.sid: (start, end) for s, _, start, end, _ in results}
    assert slots['early'][1] <= 13
    assert slots[ds.sessions[0].id] == (15, 17)


@pytest.mark.parametrize('changes', [dict(room_type='computer_lab'), dict(room_type='lecture_room'),
                                     dict(kind='theory'), dict(cohorts=['EEE-Y1'])])
def test_split_requires_shared_technical_lab_practical(changes):
    with pytest.raises(ValueError, match='splitting requires'):
        practical(split_by_cohort=True, **changes)
