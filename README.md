# Clinical Management System

## CSCE 4901 Capstone Project

A clinical management system designed to streamline clinic
operations including patient management, scheduling,
clinical documentation, prescriptions, billing, communication,
and administrative functions.

The system also includes a medication safety module designed
to identify potential drug-drug interactions and alert physicians
before a prescription is finalized.

## Team

- Sanchi Shah
- Aashi Patel
- Karthikeya Pullemala
- Milan Chaulagain

## Technologies

To be determined during requirements analysis.

## Project Status

Sprint 0 - Requirements Gathering

## Project Goals

- Improve clinic management
- Simplify appointment scheduling
- Improve patient communication

## Code Nova Backend — Milestone 1

The sections above preserve the initial project planning information. Milestone 1
introduced a minimal FastAPI backend with one health endpoint. Milestone 2 added
database infrastructure; Milestone 3 added authentication and role-based access.
Milestone 4 added patient demographics and a restricted patient directory.
Milestone 5 adds appointment scheduling with conflict prevention and scoped access.
Other application features remain planned.

### Local setup (macOS)

Prerequisite: Python 3.10 or newer with `venv` and `pip` available. From the
repository root:

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
```

Dependencies are pinned in `backend/requirements.txt` and installed only in the
local virtual environment. The health endpoint needs no database configuration.

### Start the development server

From `backend/`, with the virtual environment activated, generate a local signing
secret, apply migrations, and start the server:

```bash
export JWT_SECRET="$(python -c 'import secrets; print(secrets.token_urlsafe(32))')"
python -m alembic upgrade head
python -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000 --no-access-log
```

Generate the secret once per development shell and keep it private. Use the same
secret across restarts/workers to keep existing tokens valid. Generating a new
value invalidates previously issued tokens. See Milestone 3 below for configuration.

In another terminal, check the endpoint:

```bash
curl -i http://127.0.0.1:8000/api/health
```

Expected: HTTP `200 OK` with the JSON body `{"status":"ok"}`.
Interactive API documentation is available at <http://127.0.0.1:8000/docs>.
Application endpoints use the `/api` prefix for future frontend integration.
Stop the server with `Ctrl+C`.

### Run the tests

From `backend/`, with the virtual environment activated:

```bash
python -m pytest -q
```

Tests use HTTPX to call the app in memory; a running server is not required.
Async tests use AnyIO's Pytest plugin, included through the FastAPI/HTTPX
dependencies, with the `asyncio` backend. Authentication tests generate their own
temporary signing secrets and synthetic accounts.

In a new terminal, run `cd backend` from the repository root and
`source .venv/bin/activate` before starting the server or tests. Run `deactivate`
when finished. Virtual environments, secrets, local SQLite files, and generated
caches are excluded from Git by `.gitignore`.

## Database Infrastructure — Milestone 2

SQLAlchemy 2.x provides the engine, declarative `Base`, and session factory in
`backend/app/database.py`. Future FastAPI routes can use `Depends(get_db)` for a
session that closes after each request, including errors. Transactions must be
committed explicitly; the dependency does not automatically commit changes.

### Database configuration

From `backend/`, activate `.venv` and install the updated dependencies:

```bash
source .venv/bin/activate
python -m pip install -r requirements.txt
```

Without `DATABASE_URL`, both the app and Alembic use `backend/code_nova.db`,
resolved to an absolute path. The database is created on the first connection.
To use a different local SQLite file, set the variable before starting the server
or running migrations:

```bash
export DATABASE_URL="sqlite:///./code_nova.local.db"
```

Relative SQLite URLs use the current working directory. For an absolute path,
use `sqlite:////absolute/path/to/code_nova.db`; the parent directory must exist.
Run `unset DATABASE_URL` to restore the default and restart any running server
after changing it. `.env` files are not loaded automatically. Local database
files and `.env` files are ignored by Git; keep credentials out of tracked files.

### Run migrations

From `backend/`, with the same environment configuration as the server:

```bash
python -m alembic upgrade head
python -m alembic current
```

The initial empty baseline is revision `0001`. Milestone 3 added revision `0002`
for `users`; Milestone 4 added revision `0003` for `patients`, and Milestone 5 adds
revision `0004` for `appointments`. `current` should now show `0004 (head)`.
Migrations do not seed accounts, patient records, or appointments. Alembic
uses the same engine configuration and `Base.metadata` as the app; schema changes
are managed through migration files, not `create_all()`.

Run `python -m pytest -q` for all tests. Database tests use temporary SQLite files
and cover `SELECT 1`, session cleanup, and baseline migration upgrade/downgrade.
They do not connect to the development database. `/api/health` remains an
application health check and does not check database connectivity.

## Authentication and RBAC — Milestone 3

### Environment variables

| Variable | Requirement |
| --- | --- |
| `JWT_SECRET` | Required for server startup; at least 32 bytes of cryptographically random secret data. No default. |
| `DATABASE_URL` | Optional; defaults to the SQLite file at `backend/code_nova.db`. |

Set variables in the server's environment; `.env` files are not loaded
automatically. Never add secrets to Git. Missing, blank, or too-short signing
secrets stop server startup. If signing configuration becomes unavailable after
startup, authentication requests fail closed with HTTP 503.

For an existing checkout, activate `backend/.venv` and run
`python -m pip install -r requirements.txt` before the startup commands above.
Migrations do not require a JWT secret. Accounts are created only by test fixtures
in this milestone; the development database starts without accounts. There is no
public registration or default administrator credential.

### Endpoints

| Endpoint | Request / permission | Success |
| --- | --- | --- |
| `POST /api/auth/login` | JSON containing `email` and `password` | `access_token`, `token_type: "bearer"`, `expires_in: 900` |
| `GET /api/auth/me` | `Authorization: Bearer <access_token>` | Public profile: `id`, `email`, `role`, `is_active`, `created_at`, `updated_at` |
| `GET /api/admin/check` | Bearer token for an active administrator | `{"status":"ok"}` |
| `GET /api/health` | No authentication | `{"status":"ok"}` |

Login accepts JSON, not OAuth2 form data. Email addresses are normalized and
matched without case sensitivity. Incorrect passwords, unknown accounts, and
inactive accounts receive the same HTTP 401 response: `Incorrect email or password`.
Invalid request bodies receive HTTP 422 without echoing credentials.

Protected endpoints return HTTP 401 with `WWW-Authenticate: Bearer` for missing,
invalid, expired, or unusable tokens. Authenticated users without the required
role receive HTTP 403. Public profiles never include password hashes. In `/docs`,
use the bearer **Authorize** control with a token returned by login.

Exactly four roles are supported: `administrator`, `physician`, `clinic_staff`,
and `patient`. Reusable dependencies in `app/auth.py` are `get_current_user` and
`require_roles`, for example `Depends(require_roles(Role.ADMINISTRATOR))`.
The current database role and active status are checked on each request, so
deactivation, deletion, and role changes apply to already-issued tokens.

### Verification and security notes

From `backend/`, with `.venv` activated:

```bash
python -m pytest -q
python -m pip check
```

Tests use temporary SQLite databases migrated from scratch, random test secrets,
and synthetic accounts defined in fixtures. They cover all four roles, login
failures, token validation/expiry, public profile filtering, session cleanup,
schema constraints, and migration upgrade/downgrade. The development database is
never used by tests.

- Passwords are stored as salted Argon2id hashes. Unknown-account login attempts
  also perform Argon2 verification to reduce timing differences.
- Access tokens expire after 15 minutes. Validation fixes the algorithm to HS256
  and checks signature, expiry, issued-at time, issuer, audience, and user ID.
  Tokens contain no passwords, hashes, email addresses, or authoritative roles.
  SQLite user IDs are not reused after deletion, so old tokens cannot identify
  replacement accounts.
- Login/profile responses prohibit caching. Request validation omits submitted
  values so malformed requests do not reflect passwords in error responses.
- Timestamps are UTC; `updated_at` is maintained on SQLAlchemy ORM updates.
- Keep tokens and signing secrets out of logs, URLs, and source control. Use HTTPS
  and deployment-level login rate limiting before exposing the server publicly.
- Refresh tokens, individual token revocation/logout, password reset, account
  provisioning, and application-level rate limiting are not implemented yet.
  Deactivating an account blocks its tokens; changing the signing secret invalidates
  all tokens. No clinical CRUD or frontend changes are part of this milestone.

## Patient Management — Milestone 4

Patient records contain demographics only and are separate from login accounts.
No user-to-patient linking or patient self-service is implemented. Matching a
patient's contact email to a login email does not grant access to the record.

### Patient API and permissions

All endpoints require `Authorization: Bearer <access_token>`.

| Endpoint | Purpose | Success |
| --- | --- | --- |
| `POST /api/patients` | Create a patient with a server-generated UUIDv4 | 201, patient response and `Location` header |
| `GET /api/patients` | List/search with pagination | 200, `items`, `total`, `limit`, `offset` |
| `GET /api/patients/{patient_id}` | Retrieve a patient by UUIDv4 | 200, patient response |
| `PATCH /api/patients/{patient_id}` | Update supplied demographic fields | 200, updated patient response |

| Role | Create | List/search | Retrieve | Update |
| --- | --- | --- | --- | --- |
| `administrator` | Yes | Yes | Yes | Yes |
| `clinic_staff` | Yes | Yes | Yes | Yes |
| `physician` | No | Yes | Yes | No |
| `patient` | No | No | No | No |

Missing/invalid authentication returns 401; insufficient permissions return 403
before patient records are looked up. A valid but absent patient ID returns 404
for authorized callers. Invalid input returns 422. A generated identifier
collision returns 409 without overwriting the existing patient.

### Fields and validation

- `first_name` and `last_name` are required, trimmed, 1–100 characters, and must
  contain a letter. Unicode names and punctuation are supported; control
  characters are rejected.
- `date_of_birth` is required in `YYYY-MM-DD` format, must be a valid calendar
  date, and cannot be later than today in UTC. Numeric timestamps are rejected.
- `contact_email`, `phone_number`, and `address` are optional and nullable.
  Email syntax is validated and normalized. Phone numbers use international
  format: `+` followed by 8–15 digits, with a nonzero country-code prefix.
  Addresses are trimmed, printable single-line strings of 1–500 characters.
- Responses include the immutable `patient_id` and UTC `created_at`/`updated_at`
  timestamps. IDs are randomly generated UUIDv4 values and contain no personal
  information. Clients cannot supply or update IDs, timestamps, roles, or account
  links.
- PATCH preserves omitted fields. Explicit `null` clears optional contact fields;
  names and date of birth cannot be cleared. Empty patches and unknown fields
  are rejected. Validation failures do not partially update a record.

The directory supports `q` (1–201 characters), `limit` (default 20, range 1–100),
and `offset` (default 0, range 0–1,000,000). `q` matches a literal substring of
the full name (`first_name last_name`) or an exact patient UUID. `%` and `_` are
literal search characters, not wildcards. SQLite name matching is case-insensitive
for ASCII letters; use matching case for other Unicode letters. Results are
ordered by last name, first name, and UUID for deterministic pagination. `total`
counts all matching records before pagination. An empty page returns `items: []`.

### Synthetic request examples

These fictional examples assume `ACCESS_TOKEN` contains a valid administrator or
clinic staff token. There are no seeded development credentials; automated tests
create their own accounts and patient records in temporary databases.

```bash
curl -X POST http://127.0.0.1:8000/api/patients \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  --data '{
    "first_name": "Casey",
    "last_name": "Example",
    "date_of_birth": "1990-01-02",
    "contact_email": "casey.patient@example.com",
    "phone_number": "+19405550101",
    "address": "100 Synthetic Lane, Example City, TX 00000"
  }'

curl --get http://127.0.0.1:8000/api/patients \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  --data-urlencode "q=Casey Example" \
  --data-urlencode "limit=20" \
  --data-urlencode "offset=0"

# Set PATIENT_ID to the patient_id returned by the creation response.
curl "http://127.0.0.1:8000/api/patients/$PATIENT_ID" \
  -H "Authorization: Bearer $ACCESS_TOKEN"

curl -X PATCH "http://127.0.0.1:8000/api/patients/$PATIENT_ID" \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  --data '{"phone_number":"+19405550102","address":null}'
```

### Testing and privacy

From `backend/`, with `.venv` activated, run `python -m pytest -q` for the complete
suite, or `python -m pytest tests/test_patients.py tests/test_privacy.py -q` for
patient/privacy coverage. Tests cover all four roles, creation, search, pagination,
updates, validation, missing records, UUID collisions, safe error handling, and
fresh migration upgrade/downgrade. Only isolated temporary SQLite databases and
synthetic data are used; existing authentication/security/health tests remain.

All patient responses, including errors, use `Cache-Control: no-store`.
Application startup disables Uvicorn access and ASGI trace logging because URLs
can contain patient IDs/search terms and traces can contain tokens and bodies.
SQL parameter values are hidden and SQL engine logging stays at WARNING.
Unexpected request failures return a generic 500 and log only a fixed message,
without exception text, tracebacks, request data, or credentials. Validation
errors omit submitted values. Keep request/header/body/query logging disabled in
reverse proxies, hosting tools, and clients as well; do not enable SQL echo/debug
or tracing that records sensitive data. Prescriptions, billing, clinical
encounters, and appointment frontend screens remain planned. The frontend
is documented below.

## Appointment Scheduling — Milestone 5

Apply revision `0004` with `python -m alembic upgrade head` before starting the
server. Earlier migrations are unchanged. No new packages or environment
variables are required; use the existing `DATABASE_URL`, `JWT_SECRET`, `.venv`,
and startup commands above. Appointment scheduling currently requires SQLite.

### Appointment API and permissions

All endpoints require `Authorization: Bearer <access_token>`.

| Endpoint | Purpose | Success |
| --- | --- | --- |
| `POST /api/appointments` | Schedule an appointment with a server-generated UUIDv4 | 201, appointment and `Location` header |
| `GET /api/appointments` | Filter and paginate visible appointments | 200, `items`, `total`, `limit`, `offset` |
| `GET /api/appointments/{appointment_id}` | Retrieve a visible appointment | 200, appointment |
| `PATCH /api/appointments/{appointment_id}` | Reschedule, reassign, change reason, or mark completed | 200, updated appointment |
| `POST /api/appointments/{appointment_id}/cancel` | Cancel a scheduled appointment | 200, cancelled appointment |

| Role | Create | List/retrieve | Update/cancel |
| --- | --- | --- | --- |
| `administrator` | Yes | All | Yes |
| `clinic_staff` | Yes | All | Yes |
| `physician` | No | Assigned to their own user ID only | No |
| `patient` | No | No | No |

Physician restrictions apply before counting and pagination. A physician querying
another physician's ID receives 403; retrieving an appointment outside their scope
returns 404 to avoid revealing its existence. Patient self-service remains disabled
until secure user-to-patient account linking exists.

### Fields, statuses, and conflict rules

- Required creation fields: `patient_id` (existing patient UUIDv4), `physician_id`
  (positive integer ID of an existing, active physician user), `start_time`, and
  `end_time`. Unknown related records return 404; inactive or non-physician
  assignments return 422. Foreign keys also prevent orphaned appointments.
- Times must be ISO 8601 datetimes with explicit offsets, such as
  `2030-01-02T09:00:00-06:00` or `2030-01-02T15:00:00Z`. Numeric timestamps and
  datetimes without offsets are rejected. Values are normalized to UTC for
  storage, comparison, and responses. The end must be strictly after the start.
  Historical dates are allowed; no physician availability calendar is implemented.
- `reason` is optional and nullable: a trimmed, printable single-line string of
  1–1,000 characters. Responses include only appointment fields and UTC
  `created_at`/`updated_at`, without embedded patient demographics or account data.
  Appointment IDs and timestamps cannot be supplied or changed by clients.
- New appointments have status `scheduled`; an optional creation `status` must
  be `scheduled`. Only scheduled appointments may be edited. PATCH accepts
  `status: "completed"`; cancellation uses the dedicated endpoint (no body,
  `{}`, or `{"status":"cancelled"}`). Cancellation is idempotent. Completed
  appointments cannot be cancelled; cancelled/completed records cannot be reopened.
- Only `scheduled` appointments reserve time. Any overlap for the same physician
  **or** patient returns 409, including when rescheduling or reassigning. The
  interval is `[start_time, end_time)`, so back-to-back slots are allowed.
  Cancelled and completed appointments no longer block their time slots.
- PATCH preserves omitted fields; `reason: null` clears the reason. Empty
  patches, unknown fields, and null required fields return 422. Failed changes
  are rolled back without altering the existing record.

Each appointment write starts SQLite `BEGIN IMMEDIATE` before checking related
records or conflicts and holds the database write lock through commit. Concurrent
writers on the same SQLite file wait, then check the committed schedule; this
works across connections and application workers without a process-local lock.
The caller's active status and write role are rechecked after acquiring the lock.
If SQLite remains busy beyond its five-second timeout, the request returns a safe
409 asking the caller to retry. Other application/database writes also contend
for SQLite's single writer. This guarantee applies to this API on a shared local
SQLite file; direct SQL writes bypass the scheduling rules. A different database
backend needs its own concurrency strategy before scheduling can be enabled.
See [SQLite transaction behavior](https://www.sqlite.org/lang_transaction.html).

Missing or invalid authentication returns 401; insufficient permissions return
403. Authorized requests for absent appointments return 404. Invalid input returns
422; overlaps and invalid status transitions return 409. Errors never identify the
other patient or disclose the conflicting appointment's details. All appointment
responses, including errors, prohibit caching and use the existing logging and
error-sanitization protections.

### Filtering and pagination

Optional query parameters can be combined:

| Parameter | Meaning |
| --- | --- |
| `date=YYYY-MM-DD` | Appointments overlapping that UTC calendar day |
| `date_from`, `date_to` | Inclusive UTC calendar dates; either bound may be omitted |
| `physician_id` | Assigned physician's integer user ID |
| `patient_id` | Patient UUIDv4 |
| `status` | `scheduled`, `cancelled`, or `completed` |
| `limit`, `offset` | Default 20/0; limit 1–100 and offset 0–1,000,000 |

Use either `date` or a date range. Reversed ranges are invalid. A cross-midnight
appointment appears on each UTC day it overlaps; an appointment ending exactly at
midnight does not appear on the following day. All statuses appear by default.
Results are ordered by start time, then UUID; `total` counts only matching,
authorized records before pagination. Empty pages return `items: []`.

### Synthetic appointment examples

These fictional examples require a valid administrator or clinic staff token in
`ACCESS_TOKEN`, an existing synthetic patient ID in `PATIENT_ID`, and an active
synthetic physician user's integer ID in `PHYSICIAN_ID`. Accounts are still created
only in test fixtures; no development credentials or records are seeded.

```bash
curl -X POST http://127.0.0.1:8000/api/appointments \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  --data "{\"patient_id\":\"$PATIENT_ID\",\"physician_id\":$PHYSICIAN_ID,\"start_time\":\"2030-01-02T09:00:00-06:00\",\"end_time\":\"2030-01-02T09:30:00-06:00\",\"reason\":\"Synthetic routine visit\"}"

curl --get http://127.0.0.1:8000/api/appointments \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  --data-urlencode "date_from=2030-01-01" \
  --data-urlencode "date_to=2030-01-31" \
  --data-urlencode "status=scheduled" \
  --data-urlencode "physician_id=$PHYSICIAN_ID" \
  --data-urlencode "limit=20"

# Set APPOINTMENT_ID to the appointment_id returned by creation.
curl "http://127.0.0.1:8000/api/appointments/$APPOINTMENT_ID" \
  -H "Authorization: Bearer $ACCESS_TOKEN"

curl -X PATCH "http://127.0.0.1:8000/api/appointments/$APPOINTMENT_ID" \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  --data '{"start_time":"2030-01-03T15:00:00Z","end_time":"2030-01-03T15:30:00Z"}'

curl -X POST "http://127.0.0.1:8000/api/appointments/$APPOINTMENT_ID/cancel" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

### Local verification

From `backend/`, with `.venv` activated:

```bash
python -m pytest -q
python -m pip check
git diff --check

# Verify migrations in a fresh temporary file, preserving DATABASE_URL.
migration_dir="$(mktemp -d)"
DATABASE_URL="sqlite:///$migration_dir/verification.db" python -m alembic upgrade head
DATABASE_URL="sqlite:///$migration_dir/verification.db" python -m alembic current
DATABASE_URL="sqlite:///$migration_dir/verification.db" python -m alembic check
```

The full suite includes previous health, database, authentication, security,
patient, and privacy coverage. Appointment tests use synthetic data and migrated
temporary SQLite files, including simultaneous requests on separate connections,
conflicting bookings/reschedules, lock timeout handling, permissions, filters,
UTC round trips, foreign keys, and migration upgrade/downgrade/data preservation.
No test connects to the development database. The temporary directory printed
by `echo "$migration_dir"` can be removed after reviewing migration results.

## Frontend — React, TypeScript, and Vite

`frontend/` preserves the React/TypeScript/Vite foundation and now implements the
S01 login layout from page 7 of the provided design PDF. Login calls FastAPI and
verifies `/api/auth/me` before showing an authenticated placeholder. Tokens stay
in memory; role-selection cards never grant permissions. The S03 Patient Directory
from page 9 is available to administrators, clinic staff, and physicians, with
backend search and pagination. Patient accounts cannot access it. Unsupported
clinical fields display Unavailable; registration and editing remain unimplemented.
Appointment and full dashboard screens remain planned.

With Node.js 22.13+ (22.x), 24.x, or 26+ and npm available, run from the repository root:

```bash
cd frontend
npm ci
npm run dev
```

Open <http://127.0.0.1:5173>. Vite proxies `/api` to FastAPI at
`http://127.0.0.1:8000`; start the backend separately using the instructions above.
Run `npm run check`, `npm test`, and `npm run build` from `frontend/` to verify the frontend.
See [frontend/README.md](frontend/README.md) for structure, proxy verification,
and development details.
