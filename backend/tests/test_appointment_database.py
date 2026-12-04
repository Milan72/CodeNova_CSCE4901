from datetime import datetime
from pathlib import Path
from uuid import uuid4

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import inspect, text
from sqlalchemy.exc import IntegrityError, StatementError

from app.models import Appointment


def test_migration_preserves_existing_users_and_patients(migrated_database, scheduling_records):
    config = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    command.downgrade(config, "0003")
    with migrated_database.engine.connect() as connection:
        before = {table: connection.execute(text(f"SELECT * FROM {table}")).all()
                  for table in ("users", "patients")}
    command.upgrade(config, "head")
    command.check(config)
    with migrated_database.engine.connect() as connection:
        for table, rows in before.items():
            assert connection.execute(text(f"SELECT * FROM {table}")).all() == rows
        assert connection.scalar(text("SELECT COUNT(*) FROM appointments")) == 0
        assert connection.execute(text("PRAGMA foreign_key_check")).all() == []
    schema = inspect(migrated_database.engine)
    assert {fk["referred_table"] for fk in schema.get_foreign_keys("appointments")} == {"users", "patients"}
    assert {index["name"] for index in schema.get_indexes("appointments")} == {
        "ix_appointments_physician_slot", "ix_appointments_patient_slot",
    }


@pytest.mark.parametrize("statement", [
    "UPDATE appointments SET patient_id = :missing",
    "UPDATE appointments SET physician_id = 999999",
    "UPDATE appointments SET start_time = end_time",
    "UPDATE appointments SET end_time = '2000-01-01 00:00:00.000000'",
    "UPDATE appointments SET status = 'unknown'",
    "UPDATE appointments SET patient_id = NULL",
    "UPDATE appointments SET physician_id = NULL",
    "DELETE FROM patients", "DELETE FROM users",
])
def test_appointment_database_constraints(migrated_database, appointment_factory, statement):
    appointment_factory()
    with migrated_database.engine.begin() as connection:
        assert connection.scalar(text("PRAGMA foreign_keys")) == 1
        with pytest.raises(IntegrityError):
            connection.execute(text(statement), {"missing": uuid4().hex})


def test_foreign_keys_enabled_for_each_connection(migrated_database):
    with migrated_database.engine.connect() as first, migrated_database.engine.connect() as second:
        assert first.scalar(text("PRAGMA foreign_keys")) == 1
        assert second.scalar(text("PRAGMA foreign_keys")) == 1


def test_orm_rejects_naive_appointment_times(migrated_database, appointment_factory):
    appointment = appointment_factory()
    with migrated_database.SessionLocal() as session:
        session.get(Appointment, appointment.appointment_id).start_time = datetime(2030, 1, 2, 15)
        with pytest.raises(StatementError):
            session.commit()
        session.rollback()
