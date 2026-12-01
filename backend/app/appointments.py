"""Role-scoped appointment access and SQLite-serialized scheduling writes."""

from collections.abc import Iterator
from contextlib import contextmanager
from datetime import datetime, time, timedelta, timezone
from typing import Annotated
from uuid import UUID, uuid4

from fastapi import APIRouter, Body, Depends, HTTPException, Query, Response
from pydantic import UUID4
from sqlalchemy import func, or_, select, text
from sqlalchemy.exc import IntegrityError, OperationalError
from sqlalchemy.orm import Session

from app.appointment_schemas import (
    AppointmentCancel, AppointmentCreate, AppointmentPage, AppointmentResponse,
    AppointmentUpdate, CalendarDate,
)
from app.auth import DatabaseSession, require_roles, unauthorized
from app.models import Appointment, AppointmentStatus, Patient, Role, User

router = APIRouter(prefix="/api/appointments", tags=["appointments"])
WRITE_ROLES = (Role.ADMINISTRATOR, Role.CLINIC_STAFF)
Reader = Annotated[User, Depends(require_roles(*WRITE_ROLES, Role.PHYSICIAN))]
Writer = Annotated[User, Depends(require_roles(*WRITE_ROLES))]


@contextmanager
def scheduling_write(db: Session, actor: User) -> Iterator[None]:
    """Hold SQLite's writer lock from validation through commit, across workers.

    Authentication has already read using this session. End that read-only
    transaction before BEGIN IMMEDIATE, then recheck authority under the lock.
    Every appointment mutation must use this boundary.
    """
    actor_id = actor.id
    db.rollback()
    if db.get_bind().dialect.name != "sqlite":
        raise HTTPException(503, "Scheduling requires the configured SQLite backend")
    try:
        db.execute(text("BEGIN IMMEDIATE"))
        current_actor = db.get(User, actor_id)
        if current_actor is None or not current_actor.is_active:
            raise unauthorized()
        if current_actor.role not in WRITE_ROLES:
            raise HTTPException(403, "Insufficient permissions")
        yield
        db.commit()
    except OperationalError as error:
        db.rollback()
        code = getattr(error.orig, "sqlite_errorcode", None)
        # sqlite_errorcode is available from Python 3.11; support 3.10 too.
        busy = code is not None and (code & 0xFF) in (5, 6)
        if busy or (code is None and "locked" in str(error.orig).lower()):
            raise HTTPException(409, "Scheduling is busy; retry the request") from None
        raise
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "Appointment could not be saved") from None
    except Exception:
        db.rollback()
        raise


def read_filters(actor: User) -> list:
    return [Appointment.physician_id == actor.id] if actor.role == Role.PHYSICIAN else []


def find_appointment(db: Session, appointment_id: UUID, actor: User) -> Appointment:
    appointment = db.scalar(select(Appointment).where(
        Appointment.appointment_id == appointment_id, *read_filters(actor)
    ))
    if appointment is None:
        raise HTTPException(404, "Appointment not found")
    return appointment


def validate_slot(db: Session, appointment: Appointment) -> None:
    if appointment.end_time <= appointment.start_time:
        raise HTTPException(422, "End time must be after start time")
    if db.get(Patient, appointment.patient_id) is None:
        raise HTTPException(404, "Patient not found")
    physician = db.get(User, appointment.physician_id)
    if physician is None:
        raise HTTPException(404, "Physician not found")
    if physician.role != Role.PHYSICIAN or not physician.is_active:
        raise HTTPException(422, "Assign an active physician")
    conflict = db.scalar(select(Appointment.appointment_id).where(
        Appointment.appointment_id != appointment.appointment_id,
        Appointment.status == AppointmentStatus.SCHEDULED,
        Appointment.start_time < appointment.end_time,
        Appointment.end_time > appointment.start_time,
        or_(Appointment.physician_id == appointment.physician_id,
            Appointment.patient_id == appointment.patient_id),
    ).limit(1))
    if conflict is not None:
        raise HTTPException(409, "Appointment conflicts with an existing schedule")


def snapshot(db: Session, appointment: Appointment) -> AppointmentResponse:
    db.flush()
    # Materialize the public response while still holding the scheduling lock.
    return AppointmentResponse.model_validate(appointment)


@router.post("", response_model=AppointmentResponse, status_code=201)
def create_appointment(
    payload: AppointmentCreate, response: Response, db: DatabaseSession, actor: Writer
) -> AppointmentResponse:
    with scheduling_write(db, actor):
        appointment = Appointment(appointment_id=uuid4(), **payload.model_dump())
        validate_slot(db, appointment)
        db.add(appointment)
        result = snapshot(db, appointment)
    response.headers["Location"] = f"/api/appointments/{result.appointment_id}"
    return result


@router.get("", response_model=AppointmentPage)
def list_appointments(
    db: DatabaseSession,
    actor: Reader,
    date: Annotated[CalendarDate | None, Query()] = None,
    date_from: Annotated[CalendarDate | None, Query()] = None,
    date_to: Annotated[CalendarDate | None, Query()] = None,
    physician_id: Annotated[int | None, Query(gt=0, le=2**63 - 1)] = None,
    patient_id: Annotated[UUID4 | None, Query()] = None,
    status: Annotated[AppointmentStatus | None, Query()] = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
    offset: Annotated[int, Query(ge=0, le=1_000_000)] = 0,
) -> AppointmentPage:
    filters = read_filters(actor)
    if physician_id is not None:
        if actor.role == Role.PHYSICIAN and physician_id != actor.id:
            raise HTTPException(403, "Insufficient permissions")
        filters.append(Appointment.physician_id == physician_id)
    if patient_id is not None:
        filters.append(Appointment.patient_id == patient_id)
    if status is not None:
        filters.append(Appointment.status == status)
    if date is not None:
        if date_from is not None or date_to is not None:
            raise HTTPException(422, "Use either date or a date range")
        date_from = date_to = date
    if date_from is not None and date_to is not None and date_from > date_to:
        raise HTTPException(422, "Date range is reversed")
    if date_from is not None:
        lower = datetime.combine(date_from, time(), timezone.utc)
        filters.append(Appointment.end_time > lower)
    if date_to is not None:
        try:
            upper = datetime.combine(date_to + timedelta(days=1), time(), timezone.utc)
        except OverflowError:
            raise HTTPException(422, "Date range exceeds the supported limit") from None
        filters.append(Appointment.start_time < upper)
    total = db.scalar(select(func.count()).select_from(Appointment).where(*filters))
    appointments = db.scalars(
        select(Appointment)
        .where(*filters)
        .order_by(Appointment.start_time, Appointment.appointment_id)
        .offset(offset)
        .limit(limit)
    ).all()
    return AppointmentPage(items=appointments, total=total, limit=limit, offset=offset)


@router.get("/{appointment_id}", response_model=AppointmentResponse)
def get_appointment(appointment_id: UUID4, db: DatabaseSession, actor: Reader) -> Appointment:
    return find_appointment(db, appointment_id, actor)


@router.patch("/{appointment_id}", response_model=AppointmentResponse)
def update_appointment(
    appointment_id: UUID4, payload: AppointmentUpdate, db: DatabaseSession, actor: Writer
) -> AppointmentResponse:
    with scheduling_write(db, actor):
        appointment = find_appointment(db, appointment_id, actor)
        if appointment.status != AppointmentStatus.SCHEDULED:
            raise HTTPException(409, "Only scheduled appointments can be updated")
        # Do not flush invalid or conflicting changes before validation finishes.
        with db.no_autoflush:
            for field, value in payload.model_dump(exclude_unset=True).items():
                setattr(appointment, field, value)
            validate_slot(db, appointment)
        result = snapshot(db, appointment)
    return result


@router.post("/{appointment_id}/cancel", response_model=AppointmentResponse)
def cancel_appointment(
    appointment_id: UUID4, db: DatabaseSession, actor: Writer,
    payload: Annotated[AppointmentCancel, Body()] = AppointmentCancel(),
) -> AppointmentResponse:
    with scheduling_write(db, actor):
        appointment = find_appointment(db, appointment_id, actor)
        if appointment.status == AppointmentStatus.COMPLETED:
            raise HTTPException(409, "Completed appointments cannot be cancelled")
        appointment.status = AppointmentStatus.CANCELLED
        result = snapshot(db, appointment)
    return result
