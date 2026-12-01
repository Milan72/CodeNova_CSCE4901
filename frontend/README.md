# Code Nova frontend foundation

React, TypeScript, and Vite provide a minimal startup screen showing **Code Nova
Clinical Management Software**. Existing Figma designs remain the reference for
future screens. No login, dashboard, patient, or appointment screens, API calls,
credentials, or clinical data are included in this foundation.

## Setup and development

Use Node.js **22.13+ (22.x) or 24+** and npm. This foundation was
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
`http://127.0.0.1:8000`, preserving the path. Future browser calls should use a
relative URL such as `fetch('/api/health')`; they go through Vite on the same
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

Expected: HTTP 200 and `{"status":"ok"}`. The startup screen itself does not make
API requests and works without FastAPI. A failed proxy request usually means
FastAPI is not listening on port 8000. The isolated Sprint 3 demo uses port 8001
by default, so it will not be reached by this proxy unless launched on port 8000
when that port is free.

This is local development configuration. A production host must route `/api` to
FastAPI separately; the compiled static files do not include a proxy server.

## Structure

```text
src/
├── main.tsx                  # React entry point
├── index.css                 # Minimal startup styling
├── app/App.tsx               # Startup screen / future application composition
└── features/
    ├── auth/.gitkeep         # Reserved for future authentication pages and logic
    ├── patients/.gitkeep     # Reserved for future patient pages and logic
    └── appointments/.gitkeep # Reserved for future appointment pages and logic
```

Feature directories are intentionally empty. Add Figma-based pages and their
components there in later milestones. Routing, authentication state, API clients,
and additional UI dependencies will be selected when those features are scoped.

## Checks and build

From `frontend/`:

```bash
npm run check       # Strict TypeScript checks and ESLint (zero warnings)
npm run build       # TypeScript checks and production bundle in dist/
npm run preview     # Local bundle preview at http://127.0.0.1:4173
```

There is no frontend unit-test suite yet; this milestone contains only a static
startup screen. Use the checks above and confirm the title in the browser.

From the repository root, run the existing backend regression suite:

```bash
cd backend
.venv/bin/python -m pytest -q
```
