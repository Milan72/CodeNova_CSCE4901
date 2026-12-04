"""Simultaneous HTTP requests must contend through SQLite, not a process mutex."""

import asyncio
from contextlib import contextmanager
from threading import Barrier

import pytest
from sqlalchemy import event, func, select

from app.models import Appointment, Role, User

pytestmark = pytest.mark.anyio
URL = "/api/appointments"


@contextmanager
def simultaneous_writers(engine):
    barrier = Barrier(2)
    connections = set()

    def meet_before_lock(connection, cursor, statement, parameters, context, executemany):
        if statement == "BEGIN IMMEDIATE":
            connections.add(id(connection.connection.dbapi_connection))
            barrier.wait(timeout=10)

    event.listen(engine, "before_cursor_execute", meet_before_lock)
    try:
        yield connections
    finally:
        event.remove(engine, "before_cursor_execute", meet_before_lock)


@pytest.mark.parametrize("conflict", ["physician", "patient", "both", "none"])
async def test_concurrent_bookings(
    client, headers_for, appointment_payload, scheduling_records, migrated_database, conflict,
):
    headers = headers_for()
    other = appointment_payload.copy()
    if conflict in ("physician", "none"):
        other["patient_id"] = str(scheduling_records["other_patient"].patient_id)
    if conflict in ("patient", "none"):
        other["physician_id"] = scheduling_records["other_physician"].id
    with simultaneous_writers(migrated_database.engine) as connections:
        responses = await asyncio.gather(
            client.post(URL, headers=headers, json=appointment_payload),
            client.post(URL, headers=headers, json=other),
        )
    assert len(connections) == 2
    assert sorted(r.status_code for r in responses) == ([201, 201] if conflict == "none" else [201, 409])
    for response in responses:
        if response.status_code == 409:
            assert response.json() == {"detail": "Appointment conflicts with an existing schedule"}
    with migrated_database.SessionLocal() as session:
        assert session.scalar(select(func.count()).select_from(Appointment)) == (2 if conflict == "none" else 1)


async def test_concurrent_reschedules(client, headers_for, appointment_factory, migrated_database):
    first = appointment_factory()
    second = appointment_factory(start_time="2030-01-03T15:00:00Z", end_time="2030-01-03T15:30:00Z")
    original = {first.appointment_id: first.start_time, second.appointment_id: second.start_time}
    headers = headers_for()
    change = {"start_time": "2030-01-04T15:00:00Z", "end_time": "2030-01-04T15:30:00Z"}
    with simultaneous_writers(migrated_database.engine) as connections:
        responses = await asyncio.gather(*(
            client.patch(f"{URL}/{item.appointment_id}", headers=headers, json=change)
            for item in (first, second)
        ))
    assert len(connections) == 2
    assert sorted(r.status_code for r in responses) == [200, 409]
    assert next(r for r in responses if r.status_code == 409).json() == {
        "detail": "Appointment conflicts with an existing schedule"
    }
    with migrated_database.SessionLocal() as session:
        for item, response in zip((first, second), responses):
            current = session.get(Appointment, item.appointment_id)
            if response.status_code == 409:
                assert current.start_time == original[item.appointment_id]
            else:
                assert current.start_time.day == 4


async def test_lock_timeout_returns_safe_conflict(client, headers_for, appointment_payload, migrated_database):
    headers = headers_for()
    with migrated_database.engine.connect() as blocker:
        blocker.exec_driver_sql("BEGIN IMMEDIATE")

        def short_timeout(connection, cursor, statement, parameters, context, executemany):
            if statement == "BEGIN IMMEDIATE":
                cursor.execute("PRAGMA busy_timeout=20")

        event.listen(migrated_database.engine, "before_cursor_execute", short_timeout)
        try:
            response = await client.post(URL, headers=headers, json=appointment_payload)
        finally:
            event.remove(migrated_database.engine, "before_cursor_execute", short_timeout)
            blocker.rollback()
    assert response.status_code == 409
    assert response.json() == {"detail": "Scheduling is busy; retry the request"}
    assert (await client.get(URL, headers=headers)).json()["total"] == 0
    assert (await client.post(URL, headers=headers, json=appointment_payload)).status_code == 201


@pytest.mark.parametrize("change,expected", [("inactive", 401), ("role", 403)])
async def test_authority_is_rechecked_after_waiting_for_lock(
    client, account_factory, signed_token, appointment_payload, migrated_database, change, expected,
):
    actor = account_factory("concurrent.authority@example.com", Role.ADMINISTRATOR)
    headers = {"Authorization": f"Bearer {signed_token(actor.id)}"}

    def revoke_after_auth(connection, cursor, statement, parameters, context, executemany):
        if statement == "BEGIN IMMEDIATE":
            # Simulate a separate writer committing after authentication read,
            # before this appointment request acquires its writer lock.
            with migrated_database.SessionLocal() as session:
                user = session.get(User, actor.id)
                if change == "inactive":
                    user.is_active = False
                else:
                    user.role = Role.PATIENT
                session.commit()

    event.listen(migrated_database.engine, "before_cursor_execute", revoke_after_auth)
    try:
        response = await client.post(URL, headers=headers, json=appointment_payload)
    finally:
        event.remove(migrated_database.engine, "before_cursor_execute", revoke_after_auth)
    assert response.status_code == expected
    with migrated_database.SessionLocal() as session:
        assert session.scalar(select(func.count()).select_from(Appointment)) == 0
