import logging

import pytest

pytestmark = pytest.mark.anyio


async def test_request_access_and_asgi_trace_logging_disabled(client, caplog):
    marker = "synthetic-sensitive-request-marker"
    for name in ("uvicorn.access", "uvicorn.asgi"):
        with caplog.at_level(logging.DEBUG, logger=name):
            logger = logging.getLogger(name)
            assert logger.disabled
            logger.info("/api/patients?q=%s", marker)
    assert marker not in caplog.text


async def test_sql_parameters_are_hidden(client, migrated_database):
    assert migrated_database.engine.hide_parameters is True
    assert logging.getLogger("sqlalchemy.engine").getEffectiveLevel() >= logging.WARNING


async def test_unexpected_error_does_not_log_patient_or_authentication_data(
    client, headers_for, patient_payload, monkeypatch, caplog
):
    headers = headers_for()
    sensitive_error = " ".join([
        patient_payload["first_name"], patient_payload["address"],
        patient_payload["contact_email"], headers["Authorization"],
    ])

    def fail_with_sensitive_error():
        raise RuntimeError(sensitive_error)

    monkeypatch.setattr("app.patients.uuid4", fail_with_sensitive_error)
    with caplog.at_level(logging.ERROR, logger="app.privacy"):
        response = await client.post("/api/patients", json=patient_payload, headers=headers)
    assert response.status_code == 500
    assert response.json() == {"detail": "Internal server error"}
    assert response.headers["cache-control"] == "no-store"
    assert "sensitive error details suppressed" in caplog.text
    for value in (patient_payload["address"], patient_payload["contact_email"], headers["Authorization"]):
        assert value not in caplog.text
        assert value not in response.text
    assert all(record.exc_info is None for record in caplog.records)


async def test_appointment_errors_do_not_expose_reason_or_token(
    client, headers_for, appointment_payload, monkeypatch, caplog,
):
    headers = headers_for()
    marker = "synthetic-private-appointment-marker"
    appointment_payload["reason"] = marker

    def fail_with_sensitive_error(*args):
        raise RuntimeError(f"{marker} {headers['Authorization']}")

    monkeypatch.setattr("app.appointments.validate_slot", fail_with_sensitive_error)
    with caplog.at_level(logging.ERROR, logger="app.privacy"):
        response = await client.post("/api/appointments", headers=headers, json=appointment_payload)
    assert response.status_code == 500
    assert response.json() == {"detail": "Internal server error"}
    assert response.headers["cache-control"] == "no-store"
    assert "sensitive error details suppressed" in caplog.text
    for value in (marker, headers["Authorization"], appointment_payload["patient_id"]):
        assert value not in response.text
        assert value not in caplog.text
    assert all(record.exc_info is None for record in caplog.records)


async def test_appointment_validation_does_not_echo_sensitive_input(client, headers_for, appointment_payload):
    marker = "synthetic-private-appointment-marker"
    appointment_payload["reason"] = marker + "\ninvalid"
    response = await client.post("/api/appointments", headers=headers_for(), json=appointment_payload)
    assert response.status_code == 422
    assert marker not in response.text
    assert appointment_payload["patient_id"] not in response.text
    assert response.headers["cache-control"] == "no-store"


async def test_appointment_uuid_collision_is_safe(
    client, headers_for, appointment_factory, appointment_payload, monkeypatch,
):
    existing = appointment_factory()
    monkeypatch.setattr("app.appointments.uuid4", lambda: existing.appointment_id)
    response = await client.post("/api/appointments", headers=headers_for(), json=appointment_payload | {
        "start_time": "2030-01-03T15:00:00Z", "end_time": "2030-01-03T15:30:00Z",
    })
    assert response.status_code == 409
    assert response.json() == {"detail": "Appointment could not be saved"}
    response = await client.get(f"/api/appointments/{existing.appointment_id}", headers=headers_for())
    assert response.json()["start_time"] == "2030-01-02T15:00:00Z"
