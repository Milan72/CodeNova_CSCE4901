# Code Nova frontend

The React, TypeScript, and Vite frontend includes the **S01 login and role-selection
screen** and the **S03 Patient Directory**, connected to FastAPI. Visual references
are pages 7 and 9 of the supplied `annotated-Code_Nova_Updated_Design_Document.pdf`.
The expected `design-references/Code_Nova_Updated_Design_Document.pdf` was not in
this checkout; the supplied Downloads copy was inspected without modifying it.
The full dashboard, patient registration/editing, and appointment pages remain planned.

## Setup and development

Use Node.js **22.13+ (22.x), 24.x, or 26+** and npm. This frontend was
verified with Node.js 22.23.5 and npm 10.9.9. From the repository root:

```bash
cd frontend
npm ci
npm run dev
```

Open <http://127.0.0.1:5173>. Stop Vite with `Ctrl+C`. If port 5173 is occupied,
Vite exits rather than silently selecting another port; stop your previous dev
server or use `npm run dev -- --port 5174`.

Dependencies install locally in `frontend/node_modules`. Keep `package-lock.json`
with the project for reproducible `npm ci` installs. Dependencies, build output,
and local environment files are ignored by Git. No global npm packages or frontend
environment variables are required.

## FastAPI development proxy

`vite.config.ts` forwards requests beginning with `/api` to
`http://127.0.0.1:8000`, preserving the path. Browser calls use
relative URLs such as `/api/auth/login`; they go through Vite on the same
browser origin. No backend CORS changes are required for this local arrangement.
See the [Vite proxy documentation](https://vite.dev/config/server-options.html#server-proxy).

Start FastAPI separately on port **8000**, using the environment and startup
instructions in the [project README](../README.md#start-the-development-server).
The backend requires `JWT_SECRET`; authenticated database workflows also need
the configured database migrated to revision `0004`. Keep database settings and
signing secrets on the backend. Never put them in frontend source or `VITE_*`
variables, which are exposed to browser code.

With both servers running, verify the proxy from another Terminal:

```bash
curl -i http://127.0.0.1:5173/api/health
```

Expected: HTTP 200 and `{"status":"ok"}`. The login layout can be previewed without
FastAPI; submitting credentials requires the backend. A failed proxy request usually means
FastAPI is not listening on port 8000. The isolated Sprint 3 demo uses port 8001
by default, so it will not be reached by this proxy unless launched on port 8000
when that port is free.

This is local development configuration. A production host must route `/api` to
FastAPI separately; the compiled static files do not include a proxy server.

## Login and session behavior

- Sign-in sends only `{email, password}` to `POST /api/auth/login`, then calls
  `GET /api/auth/me` with the returned bearer token. The application displays an
  authenticated placeholder only after the backend verifies the profile.
- The four role cards preserve the reference design and change their selected
  styling only. They do not populate credentials, submit a role, bypass login,
  or grant permissions. The displayed authenticated role comes exclusively from
  `/api/auth/me`; backend RBAC remains authoritative.
- Tokens stay in a private React hook ref. Credentials and tokens are never
  logged or written to localStorage, sessionStorage, cookies, or URLs. Refreshing
  or closing the page ends the frontend session.
- Expiry uses the backend token lifetime, with a small conservative margin. The
  app checks the deadline and revalidates `/me` when the tab becomes active again,
  including account deactivation or role changes. A rejected or unverifiable
  profile clears the session and asks the user to sign in again.
- Logout clears the local token, profile, pending requests, and expiry timer.
  The backend has no token-revocation endpoint; previously issued tokens remain
  server-valid until expiry or account deactivation. No refresh-token flow is added.
- Invalid credentials, unavailable services, invalid responses, and 15-second
  request timeouts show safe error messages. Loading disables duplicate submits.
  Form labels, error associations, focus states, and status announcements support
  keyboard and screen-reader use. The layout stacks on narrow screens.
- Remember-session and password-recovery controls are visibly disabled. The
  sample prefilled credentials, fake account-recognition message, and illustrative
  12-character password warning from the PDF are not live behavior. Login accepts
  the backend contract of a required password up to 1,024 characters.

To test a successful browser login, use a synthetic account already provisioned
in the database used by your backend on port 8000. There is no public registration
or default password. The existing CLI demo hides its generated credentials, so
it cannot directly supply a password for this form. Do not add credentials to
frontend source or use real clinical data. Automated tests supply isolated
synthetic accounts/responses and need neither a running backend nor credentials.

## Patient Directory — Milestone 7

After signing in, select **Patient Directory** on the authenticated placeholder.
Use **Overview** in the directory sidebar to return, or **Log out** to end the
session. Navigation stays in React memory; no routing package was added.

- Administrators, clinic staff, and physicians can read the directory. Physicians
  see a read-only label. Patient accounts have no directory navigation, and the
  screen itself rejects that role without issuing a request. FastAPI enforces
  authorization for every request; frontend role checks do not grant permissions.
- The directory calls `GET /api/patients?limit=12&offset=0` with the existing
  in-memory bearer token. Submit **Search** or press Enter to add `q` (a name or
  full UUID, up to 201 characters). **Clear** removes the search. Phone search is
  not supported by this backend. Search is literal, including `%` and `_`.
- **Previous/Next** use server pagination. Rows per page can be 12, 25, or 50;
  changing search or page size resets to the first page. Backend ordering is
  last name, first name, then patient ID. The UI respects the offset limit of
  1,000,000 and recovers if a page disappears after the total decreases.
- Patient ID, name, date of birth/derived age, and phone come from the API.
  Date-only births are formatted in UTC to avoid shifting a day. Full UUIDs are
  shown instead of invented short identifiers. A missing phone is **Not provided**.
- **Sex, physician assignment, last visit, and record status** are not in the
  patient API and display **Unavailable**. Status/physician filters, sort changes,
  global search, notifications, and unimplemented sidebar destinations are disabled.
  **Register Patient** is disabled for administrators/staff and hidden for physicians.
  No patient detail, registration, editing, or clinical workflow is implemented.
- Loading and empty results are explicit. HTTP 401 clears authentication and
  returns to login; 403 displays access denied without ending the session. Other
  failures show safe messages with a retry button; requests time out after 15 seconds.
  Old reads are aborted when searching, navigating away, or logging out. Late
  responses cannot overwrite newer results or sign out a later session.
- Patient records and search state are held only in component memory, with no
  browser-storage writes, patient data in navigation URLs, or application logging.
  API search text necessarily travels in the backend query string; keep access
  logs/telemetry that capture queries disabled as described in the backend README.
  Only needed table fields are retained from responses. Leaving the directory
  clears its rows/search. A backend role change remounts the workspace and clears
  displayed records. No sample patients ship in the application bundle.

Preview with the existing Vite and FastAPI startup commands above. Sign in with
an authorized synthetic account in your local test/demo database. An empty
database produces the **No patients yet** state; this feature does not seed records.
For a complete check, search by name/UUID, change page size, return to Overview,
and log out. Patient accounts must not see the directory entry point.

## Structure

```text
src/
├── main.tsx                  # React entry point
├── index.css                 # Shared baseline styling and accessibility helpers
├── app/                     # App + authenticated overview/directory navigation
└── features/
    ├── auth/                # S01 components/styles, API client, session hook, tests
    ├── patients/            # S03 directory, API boundary, scoped CSS, tests
    └── appointments/.gitkeep # Reserved for future appointment pages and logic
```

`src/test/setup.ts` configures React Testing Library cleanup and DOM assertions.
The appointment directory remains empty. No router, dashboard, or
additional runtime UI library was introduced.

## Checks and build

From `frontend/`:

```bash
npm run check       # Strict TypeScript checks and ESLint (zero warnings)
npm test            # Focused Vitest + React Testing Library tests
npm run test:watch  # Interactive frontend test runner
npm run build       # TypeScript checks and production bundle in dist/
npm run preview     # Local bundle preview at http://127.0.0.1:4173
```

Tests cover role-card isolation, all four backend roles, request contracts,
validation, password visibility, unsupported controls, loading, safe errors,
expiry, tab revalidation, logout, storage isolation, request cancellation, and
late-response races. Directory tests also cover all role restrictions, real query
contracts, pagination, search, empty/loading states, 401/403, safe errors/retry,
invalid responses, date-only formatting, and discarded stale responses.
Test responses and credentials are synthetic and are not
imported into the production application.

From the repository root, run the existing backend regression suite:

```bash
cd backend
.venv/bin/python -m pytest -q
```
