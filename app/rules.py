"""
Rule schema -- every scheduling rule the timetabling staff can change lives
here as data, not code. The solver reads a Rules object; the UI edits it.

Hard rules are always enforced. Preferences are traded off by the solver and
carry a human-friendly weight (low / medium / high) that maps to a number
internally, so staff never see raw penalty values.
"""
from typing import Literal
from pydantic import BaseModel, Field, model_validator

Day = Literal["Mon", "Tue", "Wed", "Thu", "Fri"]
Weight = Literal["low", "medium", "high"]
WEIGHTS = {"low": 2, "medium": 5, "high": 8}


class OperatingHours(BaseModel):
    start: int = Field(8, ge=0, le=23)
    end: int = Field(17, ge=1, le=24)

    @model_validator(mode="after")
    def _check(self):
        if self.end - self.start < 3:
            raise ValueError("Operating window must be at least 3 hours long")
        return self


class Lunch(BaseModel):
    enabled: bool = True
    start: int = Field(13, ge=0, le=23)
    end: int = Field(14, ge=1, le=24)

    @model_validator(mode="after")
    def _check(self):
        if self.end <= self.start:
            raise ValueError("Lunch must end after it starts")
        return self


class Unavailability(BaseModel):
    """Hard rule: a room cannot be used on these days between start and end."""
    id: str
    label: str = ""
    room: str
    days: list[Day]
    start: int = Field(ge=0, le=23)
    end: int = Field(ge=1, le=24)
    enabled: bool = True

    @model_validator(mode="after")
    def _check(self):
        if self.end <= self.start:
            raise ValueError("Blocked period must end after it starts")
        if not self.days:
            raise ValueError("Pick at least one day")
        return self


class SpreadPreference(BaseModel):
    """Preference: a course's sessions (as one cohort experiences them)
    should fall on different days rather than all on one day."""
    enabled: bool = True
    weight: Weight = "medium"


class MathWindow(BaseModel):
    """Preference: courses whose code starts with one of these prefixes
    should sit inside the given window."""
    enabled: bool = True
    weight: Weight = "high"
    tag_prefixes: list[str] = ["EMT"]
    start: int = Field(9, ge=0, le=23)
    end: int = Field(13, ge=1, le=24)

    @model_validator(mode="after")
    def _check(self):
        if self.end <= self.start:
            raise ValueError("Preferred window must end after it starts")
        return self


class RetakerPreference(BaseModel):
    """Preference: a course flagged as having retakers should not overlap the
    classes of the cohorts those retakers come from, so they can attend both."""
    enabled: bool = True
    weight: Weight = "medium"


class SplitPracticals(BaseModel):
    """Hard rule: practicals shared by two cohorts use one lab and are held
    either on the same day across lunch, or on consecutive days."""
    enabled: bool = True


class Rules(BaseModel):
    operating_hours: OperatingHours = OperatingHours()
    lunch: Lunch = Lunch()
    unavailability: list[Unavailability] = []
    split_practicals: SplitPracticals = SplitPracticals()
    spread: SpreadPreference = SpreadPreference()
    math_window: MathWindow = MathWindow()
    retakers: RetakerPreference = RetakerPreference()

    @classmethod
    def default(cls) -> "Rules":
        return cls(unavailability=[
            Unavailability(id="cl-fri", label="Computer Lab used by another school (all Friday)",
                           room="ComputerLab", days=["Fri"], start=8, end=17),
            Unavailability(id="cl-tue", label="Computer Lab used by another school (Tue afternoon)",
                           room="ComputerLab", days=["Tue"], start=14, end=17),
        ])
