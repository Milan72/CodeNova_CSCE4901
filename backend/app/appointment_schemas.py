"""Appointment contracts: explicit offsets, immutable IDs, and bounded inputs."""

import re
from datetime import date, datetime, timezone
from typing import Annotated, Literal

from pydantic import (
    AfterValidator, AwareDatetime, BaseModel, BeforeValidator, ConfigDict,
    Field, StringConstraints, UUID4, model_validator,
)

from app.models import AppointmentStatus
from app.patient_schemas import printable_text


def require_datetime(value: object) -> object:
    if isinstance(value, datetime):
        return value
    if isinstance(value, str) and "T" in value.upper():
        return value
    raise ValueError("Use an ISO 8601 datetime with a timezone offset")


def as_utc(value: datetime) -> datetime:
    try:
        return value.astimezone(timezone.utc)
    except (OverflowError, ValueError):
        raise ValueError("Datetime is outside the supported UTC range") from None


def calendar_date(value: object) -> date:
    if type(value) is date:
        return value
    if isinstance(value, str) and re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value):
        try:
            return date.fromisoformat(value)
        except ValueError:
            pass
    raise ValueError("Use a valid calendar date in YYYY-MM-DD format")


AppointmentTime = Annotated[
    AwareDatetime, BeforeValidator(require_datetime), AfterValidator(as_utc)
]
CalendarDate = Annotated[date, BeforeValidator(calendar_date)]
PhysicianID = Annotated[int, Field(strict=True, gt=0, le=2**63 - 1)]
Reason = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000),
    AfterValidator(printable_text),
]


class AppointmentCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    patient_id: UUID4
    physician_id: PhysicianID
    start_time: AppointmentTime
    end_time: AppointmentTime
    status: Literal["scheduled"] = "scheduled"
    reason: Reason | None = None

    @model_validator(mode="after")
    def validate_times(self):
        if self.end_time <= self.start_time:
            raise ValueError("End time must be after start time")
        return self


class AppointmentUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    patient_id: UUID4 | None = None
    physician_id: PhysicianID | None = None
    start_time: AppointmentTime | None = None
    end_time: AppointmentTime | None = None
    status: Literal["scheduled", "completed"] | None = None
    reason: Reason | None = None

    @model_validator(mode="after")
    def validate_patch(self):
        if not self.model_fields_set:
            raise ValueError("Supply at least one field to update")
        for field in self.model_fields_set - {"reason"}:
            if getattr(self, field) is None:
                raise ValueError("Only reason may be null")
        if self.start_time is not None and self.end_time is not None:
            if self.end_time <= self.start_time:
                raise ValueError("End time must be after start time")
        return self


class AppointmentCancel(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: Literal["cancelled"] = "cancelled"


class AppointmentResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    appointment_id: UUID4
    patient_id: UUID4
    physician_id: int
    start_time: AwareDatetime
    end_time: AwareDatetime
    status: AppointmentStatus
    reason: str | None
    created_at: AwareDatetime
    updated_at: AwareDatetime


class AppointmentPage(BaseModel):
    items: list[AppointmentResponse]
    total: int
    limit: int
    offset: int
