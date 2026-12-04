from datetime import datetime, timezone
from uuid import UUID, uuid4

import pytest
from sqlalchemy import func, select

from app.models import Appointment, Role, User

pytestmark = pytest.mark.anyio
URL = "/api/appointments"


@pytest.mark.parametrize("role", ["administrator", "clinic_staff"])
async def test_create_read_update_cancel(client, headers_for, appointment_payload, role):
    headers = headers_for(role)
    response = await client.post(URL, json=appointment_payload, headers=headers)
    assert response.status_code == 201
    created = response.json()
    appointment_id = created["appointment_id"]
    assert UUID(appointment_id).version == 4
    assert created == {
        **appointment_payload, "appointment_id": appointment_id,
        "status": "scheduled", "start_time": "2030-01-02T15:00:00Z",
        "end_time": "2030-01-02T15:30:00Z",
        "created_at": created["created_at"], "updated_at": created["updated_at"],
    }
    assert datetime.fromisoformat(created["created_at"].replace("Z", "+00:00")).tzinfo
    assert response.headers["location"] == f"{URL}/{appointment_id}"
    assert response.headers["cache-control"] == "no-store"
    listing = await client.get(URL, headers=headers)
    assert listing.json() == {"items": [created], "total": 1, "limit": 20, "offset": 0}
    response = await client.get(f"{URL}/{appointment_id}", headers=headers)
    assert response.json() == created
    response = await client.patch(f"{URL}/{appointment_id}", headers=headers, json={
        "start_time": "2030-01-03T15:00:00Z", "end_time": "2030-01-03T16:00:00Z",
        "reason": None,
    })
    assert response.status_code == 200
    updated = response.json()
    assert updated["reason"] is None
    assert updated["start_time"] == "2030-01-03T15:00:00Z"
    assert updated["patient_id"] == created["patient_id"]
    assert updated["created_at"] == created["created_at"]
    assert updated["updated_at"] > created["updated_at"]
    for body in (None, {}, {"status": "cancelled"}):
        response = await client.post(f"{URL}/{appointment_id}/cancel", headers=headers, json=body)
        assert response.status_code == 200
        assert response.json()["status"] == "cancelled"
    response = await client.patch(f"{URL}/{appointment_id}", headers=headers, json={"reason": "Changed"})
    assert response.status_code == 409


@pytest.mark.parametrize("changes", [
    {"start_time": "2030-01-02T15:00:00"}, {"end_time": "2030-01-02T16:00:00"},
    {"start_time": "2030-01-02"}, {"start_time": 1893582000},
    {"start_time": "1893582000"}, {"start_time": "2030-02-30T15:00:00Z"},
    {"start_time": "0001-01-01T00:00:00+01:00"},
    {"end_time": "2030-01-02T15:00:00Z"}, {"end_time": "2030-01-02T14:00:00Z"},
    {"patient_id": "not-a-uuid"}, {"physician_id": 0}, {"physician_id": -1},
    {"physician_id": 2**63}, {"physician_id": True}, {"physician_id": "1"},
    {"reason": " "}, {"reason": "x" * 1001}, {"reason": "bad\ntext"},
    {"status": "cancelled"}, {"status": "completed"}, {"status": "unknown"},
    {"appointment_id": str(uuid4())}, {"created_at": "2030-01-02T15:00:00Z"},
    {"extra": "not allowed"}, {"start_time": None},
])
async def test_invalid_create(client, headers_for, appointment_payload, migrated_database, changes):
    response = await client.post(URL, headers=headers_for(), json=appointment_payload | changes)
    assert response.status_code == 422
    with migrated_database.SessionLocal() as session:
        assert session.scalar(select(func.count()).select_from(Appointment)) == 0


@pytest.mark.parametrize("field", ["patient_id", "physician_id", "start_time", "end_time"])
async def test_required_create_fields(client, headers_for, appointment_payload, field):
    del appointment_payload[field]
    response = await client.post(URL, headers=headers_for(), json=appointment_payload)
    assert response.status_code == 422


@pytest.mark.parametrize("changes", [
    {}, {"patient_id": None}, {"physician_id": None}, {"start_time": None},
    {"end_time": None}, {"status": None}, {"status": "cancelled"},
    {"appointment_id": str(uuid4())}, {"updated_at": "2030-01-01T00:00:00Z"},
    {"start_time": "2030-01-02T16:00:00Z"}, {"end_time": "2030-01-02T14:00:00Z"},
    {"start_time": "2030-01-02T10:00:00"},
])
async def test_invalid_patch_leaves_record_unchanged(client, headers_for, appointment_factory, changes):
    item = appointment_factory()
    url = f"{URL}/{item.appointment_id}"
    headers = headers_for()
    original = (await client.get(url, headers=headers)).json()
    response = await client.patch(url, headers=headers, json=changes)
    assert response.status_code == 422
    assert (await client.get(url, headers=headers)).json() == original


@pytest.mark.parametrize("operation", ["create", "update"])
@pytest.mark.parametrize("assignment,expected", [
    ("missing_patient", 404), ("missing_physician", 404), ("inactive", 422),
    ("administrator", 422), ("clinic_staff", 422), ("patient", 422),
])
async def test_related_records(
    client, headers_for, appointment_payload, appointment_factory, account_factory,
    operation, assignment, expected,
):
    if assignment == "missing_patient":
        changes = {"patient_id": str(uuid4())}
    elif assignment == "missing_physician":
        changes = {"physician_id": 999999}
    else:
        user = account_factory("invalid.assignment@example.com",
            Role.PHYSICIAN if assignment == "inactive" else Role(assignment),
            is_active=assignment != "inactive")
        changes = {"physician_id": user.id}
    headers = headers_for()
    if operation == "create":
        response = await client.post(URL, headers=headers, json=appointment_payload | changes)
    else:
        item = appointment_factory()
        url = f"{URL}/{item.appointment_id}"
        original = (await client.get(url, headers=headers)).json()
        response = await client.patch(url, headers=headers, json=changes)
        assert (await client.get(url, headers=headers)).json() == original
    assert response.status_code == expected


@pytest.mark.parametrize("resource", ["physician", "patient", "both"])
@pytest.mark.parametrize("start,end", [
    ("15:00", "15:30"), ("15:05", "15:25"), ("14:50", "15:40"),
    ("14:45", "15:01"), ("15:29", "16:00"),
])
async def test_overlap_conflicts(
    client, headers_for, appointment_payload, appointment_factory, scheduling_records,
    resource, start, end,
):
    appointment_factory()
    changes = {"start_time": f"2030-01-02T{start}:00Z", "end_time": f"2030-01-02T{end}:00Z"}
    if resource == "physician":
        changes["patient_id"] = str(scheduling_records["other_patient"].patient_id)
    if resource == "patient":
        changes["physician_id"] = scheduling_records["other_physician"].id
    response = await client.post(URL, headers=headers_for(), json=appointment_payload | changes)
    assert response.status_code == 409
    assert response.json() == {"detail": "Appointment conflicts with an existing schedule"}


@pytest.mark.parametrize("start,end", [("14:30", "15:00"), ("15:30", "16:00")])
async def test_back_to_back(client, headers_for, appointment_payload, appointment_factory, start, end):
    appointment_factory()
    response = await client.post(URL, headers=headers_for(), json=appointment_payload | {
        "start_time": f"2030-01-02T{start}:00Z", "end_time": f"2030-01-02T{end}:00Z",
    })
    assert response.status_code == 201


async def test_unrelated_resources_can_overlap(client, headers_for, appointment_payload, appointment_factory, scheduling_records):
    appointment_factory()
    response = await client.post(URL, headers=headers_for(), json=appointment_payload | {
        "patient_id": str(scheduling_records["other_patient"].patient_id),
        "physician_id": scheduling_records["other_physician"].id,
    })
    assert response.status_code == 201


@pytest.mark.parametrize("status", ["cancelled", "completed"])
async def test_terminal_status_releases_slot(client, headers_for, appointment_payload, appointment_factory, status):
    item = appointment_factory()
    url = f"{URL}/{item.appointment_id}"
    headers = headers_for()
    if status == "cancelled":
        changed = await client.post(f"{url}/cancel", headers=headers)
    else:
        changed = await client.patch(url, headers=headers, json={"status": "completed"})
    assert changed.status_code == 200
    assert changed.json()["status"] == status
    assert (await client.post(URL, headers=headers, json=appointment_payload)).status_code == 201
    assert (await client.patch(url, headers=headers, json={"status": "scheduled"})).status_code == 409
    if status == "completed":
        assert (await client.post(f"{url}/cancel", headers=headers)).status_code == 409


async def test_reschedule_checks_conflicts_and_excludes_self(client, headers_for, appointment_factory):
    first = appointment_factory()
    second = appointment_factory(start_time="2030-01-02T16:00:00Z", end_time="2030-01-02T16:30:00Z")
    headers = headers_for()
    first_url, second_url = f"{URL}/{first.appointment_id}", f"{URL}/{second.appointment_id}"
    original = (await client.get(second_url, headers=headers)).json()
    changes = {"start_time": "2030-01-02T15:15:00Z", "end_time": "2030-01-02T15:45:00Z"}
    assert (await client.patch(second_url, headers=headers, json=changes)).status_code == 409
    assert (await client.get(second_url, headers=headers)).json() == original
    # The same record does not conflict with its previous slot, and partial patches work.
    response = await client.patch(first_url, headers=headers, json={"end_time": "2030-01-02T15:45:00Z"})
    assert response.status_code == 200
    assert response.json()["start_time"] == "2030-01-02T15:00:00Z"


@pytest.mark.parametrize("field", ["patient_id", "physician_id"])
async def test_reassignment_checks_conflicts(client, headers_for, appointment_factory, scheduling_records, field):
    appointment_factory()
    other = appointment_factory(
        patient_id=str(scheduling_records["other_patient"].patient_id),
        physician_id=scheduling_records["other_physician"].id,
    )
    value = str(scheduling_records["patient"].patient_id) if field == "patient_id" else scheduling_records["physician"].id
    url = f"{URL}/{other.appointment_id}"
    headers = headers_for()
    assert (await client.patch(url, headers=headers, json={field: value})).status_code == 409
    assert (await client.post(f"{url}/cancel", headers=headers)).status_code == 200


async def test_cancellation_allowed_after_physician_deactivation(
    client, headers_for, appointment_factory, migrated_database, scheduling_records,
):
    item = appointment_factory()
    with migrated_database.SessionLocal() as session:
        session.get(User, scheduling_records["physician"].id).is_active = False
        session.commit()
    response = await client.post(f"{URL}/{item.appointment_id}/cancel", headers=headers_for())
    assert response.status_code == 200


@pytest.mark.parametrize("method,suffix,body", [
    ("get", "", None), ("post", "", {}), ("get", "/record", None),
    ("patch", "/record", {"reason": "Synthetic change"}), ("post", "/record/cancel", None),
])
@pytest.mark.parametrize("role", [None, "invalid_token", "patient", "physician"])
async def test_permission_matrix(client, headers_for, method, suffix, body, role):
    if role is None:
        headers = {}
    elif role == "invalid_token":
        headers = {"Authorization": "Bearer invalid"}
    else:
        headers = headers_for(role)
    url = URL + suffix.replace("record", str(uuid4()))
    response = await client.request(method, url, headers=headers, json=body)
    expected = 401 if role in (None, "invalid_token") else 403
    if role == "physician" and method == "get":
        expected = 404 if suffix else 200
    assert response.status_code == expected
    assert response.headers["cache-control"] == "no-store"


async def test_physicians_only_see_own_records(
    client, appointment_factory, scheduling_records, signed_token,
):
    own = appointment_factory()
    other = appointment_factory(physician_id=scheduling_records["other_physician"].id,
        start_time="2030-01-03T15:00:00Z", end_time="2030-01-03T15:30:00Z")
    physician_id = scheduling_records["physician"].id
    headers = {"Authorization": f"Bearer {signed_token(physician_id)}"}
    response = await client.get(URL, headers=headers, params={"limit": 1})
    assert response.json()["total"] == 1
    assert [a["appointment_id"] for a in response.json()["items"]] == [str(own.appointment_id)]
    assert (await client.get(f"{URL}/{own.appointment_id}", headers=headers)).status_code == 200
    assert (await client.get(f"{URL}/{other.appointment_id}", headers=headers)).status_code == 404
    response = await client.get(URL, headers=headers, params={"physician_id": scheduling_records["other_physician"].id})
    assert response.status_code == 403
    response = await client.get(URL, headers=headers, params={"physician_id": physician_id, "offset": 1})
    assert response.json()["items"] == []
    assert response.json()["total"] == 1
    response = await client.get(URL, headers=headers, params={"date": "2030-01-03"})
    assert response.json()["total"] == 0
    for method, suffix, data in [("post", "", {}), ("patch", f"/{own.appointment_id}", {"reason": "Change"}),
                                 ("post", f"/{own.appointment_id}/cancel", None)]:
        assert (await client.request(method, URL + suffix, headers=headers, json=data)).status_code == 403


@pytest.mark.parametrize("method,suffix", [("get", ""), ("patch", ""), ("post", "/cancel")])
async def test_missing_record(client, headers_for, method, suffix):
    response = await client.request(method, f"{URL}/{uuid4()}{suffix}",
        headers=headers_for(), json={"reason": "Change"} if method == "patch" else None)
    assert response.status_code == 404


async def test_filtering_and_pagination(client, headers_for, appointment_factory, scheduling_records):
    first = appointment_factory(start_time="2030-01-01T23:30:00Z", end_time="2030-01-02T00:30:00Z")
    second = appointment_factory(status="cancelled")
    third = appointment_factory(status="completed", patient_id=str(scheduling_records["other_patient"].patient_id),
        physician_id=scheduling_records["other_physician"].id,
        start_time="2030-01-03T00:00:00Z", end_time="2030-01-03T00:30:00Z")
    cases = [
        ({}, [first, second, third]), ({"date": "2030-01-01"}, [first]),
        ({"date": "2030-01-02"}, [first, second]), ({"date": "2030-01-03"}, [third]),
        ({"date_from": "2030-01-01", "date_to": "2030-01-02"}, [first, second]),
        ({"date_from": "2030-01-03"}, [third]), ({"date_to": "2030-01-01"}, [first]),
        ({"status": "scheduled"}, [first]), ({"status": "cancelled"}, [second]),
        ({"status": "completed"}, [third]),
        ({"physician_id": third.physician_id}, [third]),
        ({"patient_id": str(first.patient_id)}, [first, second]),
        ({"patient_id": str(first.patient_id), "status": "cancelled", "date": "2030-01-02"}, [second]),
        ({"patient_id": str(uuid4())}, []), ({"physician_id": 999999}, []),
    ]
    headers = headers_for()
    for params, expected in cases:
        response = await client.get(URL, headers=headers, params=params)
        assert response.status_code == 200
        page = response.json()
        assert page["total"] == len(expected)
        assert [a["appointment_id"] for a in page["items"]] == [str(a.appointment_id) for a in expected]
    response = await client.get(URL, headers=headers, params={"limit": 1, "offset": 1})
    assert response.json() == {"total": 3, "limit": 1, "offset": 1,
        "items": [(await client.get(f"{URL}/{second.appointment_id}", headers=headers)).json()]}
    assert (await client.get(URL, headers=headers, params={"offset": 3})).json()["items"] == []


@pytest.mark.parametrize("params", [
    {"limit": 0}, {"limit": 101}, {"offset": -1}, {"offset": 1000001},
    {"date": "invalid"}, {"date": "2030-02-30"}, {"date": "2030-01-01T00:00:00Z"},
    {"date": "2030-01-01", "date_to": "2030-01-02"},
    {"date_from": "2030-02-01", "date_to": "2030-01-01"}, {"date_to": "9999-12-31"},
    {"status": "pending"}, {"patient_id": "invalid"}, {"physician_id": 0}, {"physician_id": 2**63},
])
async def test_invalid_filters(client, headers_for, params):
    assert (await client.get(URL, headers=headers_for(), params=params)).status_code == 422


@pytest.mark.parametrize("body", [{"status": "completed"}, {"reason": "Not a cancellation field"}])
async def test_invalid_cancellation(client, headers_for, appointment_factory, body):
    item = appointment_factory()
    response = await client.post(f"{URL}/{item.appointment_id}/cancel", headers=headers_for(), json=body)
    assert response.status_code == 422


async def test_utc_roundtrip_and_equivalent_offset_conflict(
    client, headers_for, appointment_payload, migrated_database,
):
    headers = headers_for()
    response = await client.post(URL, headers=headers, json=appointment_payload)
    assert response.status_code == 201
    with migrated_database.SessionLocal() as session:
        item = session.get(Appointment, UUID(response.json()["appointment_id"]))
        assert item.start_time == datetime(2030, 1, 2, 15, tzinfo=timezone.utc)
        assert item.end_time.tzinfo == timezone.utc
        assert item.created_at.tzinfo == timezone.utc
        assert item.updated_at.tzinfo == timezone.utc
    response = await client.post(URL, headers=headers, json=appointment_payload | {
        "start_time": "2030-01-02T20:30:00+05:30", "end_time": "2030-01-02T21:00:00+05:30",
    })
    assert response.status_code == 409
