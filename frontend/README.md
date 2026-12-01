# Code Nova frontend

The existing React, TypeScript, and Vite foundation now includes the **S01 login
and role-selection screen**, connected to FastAPI authentication. The visual
reference is page 7 of the supplied `annotated-Code_Nova_Updated_Design_Document.pdf`.
The expected `design-references/Code_Nova_Updated_Design_Document.pdf` was not in
this checkout; the supplied Downloads copy was inspected without modifying it.
Dashboard, patient, and appointment pages remain outside this milestone.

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

## Structure

```text
src/
├── main.tsx                  # React entry point
├── index.css                 # Shared baseline styling and accessibility helpers
├── app/App.tsx               # Login/authenticated state composition
└── features/
    ├── auth/                # S01 components/styles, API client, session hook, tests
    ├── patients/.gitkeep     # Reserved for future patient pages and logic
    └── appointments/.gitkeep # Reserved for future appointment pages and logic
```

`src/test/setup.ts` configures React Testing Library cleanup and DOM assertions.
Patient and appointment directories remain empty. No router, dashboard, or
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
late-response races. Test responses and credentials are synthetic and are not
imported into the production application.

From the repository root, run the existing backend regression suite:

```bash
cd backend
.venv/bin/python -m pytest -q
```
