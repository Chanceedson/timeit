import pytest
from pydantic import ValidationError

from app.dataset import Dataset
from app.rules import Rules, SpreadPreference, Unavailability
from app.solver import DAYS, build_and_solve


def schedule(preference, count=2, blocked=()):
    ds = Dataset.default()
    base = next(s for s in ds.sessions if s.kind == 'theory' and not s.elective_group)
    ds.sessions = [base.model_copy(update={'id': str(i), 'hours': 1, 'cohorts': [ds.cohorts[0]]})
                   for i in range(count)]
    ds.rooms = [next(r for r in ds.rooms if r.type == base.room_type)]
    rules = Rules(spread=preference, unavailability=[])
    if blocked:
        rules.unavailability.append(Unavailability(id='block', room=ds.rooms[0].name,
                                                   days=list(blocked), start=0, end=24))
    result, report = build_and_solve(rules, ds)
    return sorted(DAYS.index(day) for _, day, *_ in result), report


def test_existing_rules_default_to_consecutive_days():
    days, report = schedule({'enabled': True, 'weight': 'medium'}, count=3)
    assert days == [days[0], days[0] + 1, days[0] + 2]
    assert report['spread_days'] == 2
    assert report['spread_pairs_total'] == 2 and report['spread_violations'] == 0


def test_three_day_spacing_stays_inside_week():
    days, report = schedule({'days': 3}, count=3)
    assert days == [0, 2, 4]
    assert report['spread_violations'] == 0


def test_thursday_friday_fallback_reports_missed_preference():
    days, report = schedule({'days': 3}, blocked=['Mon', 'Tue', 'Wed'])
    assert days == [3, 4]
    assert report['spread_violations'] == 1
    assert report['spread_fallbacks'] == 1


def test_consecutive_days_preferred_to_longer_gap():
    # Monday, Thursday and Friday are available. Only Thursday-Friday is consecutive.
    days, report = schedule({'days': 3}, blocked=['Tue', 'Wed'])
    assert days == [3, 4]
    assert report['spread_fallbacks'] == 1


@pytest.mark.parametrize('days', [1, 4])
def test_invalid_spacing(days):
    with pytest.raises(ValidationError):
        SpreadPreference(days=days)
