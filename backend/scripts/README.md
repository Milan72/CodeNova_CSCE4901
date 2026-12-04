# Local Sprint 3 demonstration

From the repository root on `karthik-dev`:

```bash
backend/.venv/bin/python backend/scripts/demo.py
```

No environment exports, activation, package installation, or manual account
creation are needed. The helper ignores old database/demo/JWT settings, creates
a private temporary SQLite database under `/tmp`, migrates it to **0004**, and
creates synthetic administrator and physician accounts with Argon2 hashes.
Passwords and JWTs are generated internally and never printed or saved to files.

The server uses `backend/.venv/bin/python` and binds only to loopback, on port
**8001** by default. Existing servers, including one on port 8000, are untouched.
Open the `/docs` URL printed by the helper. Swagger UI may need internet access
for its CDN assets; the HTTP demonstration itself needs no external services.

Press **Enter** at each step to demonstrate health/docs, administrator login,
patient creation/retrieval, appointment booking, overlap rejection (**409**), and
cancellation. It also rebooks the released slot and cancels that replacement.
Only safe status summaries are displayed. A fresh login is used on every replay.

After completion, `/docs` stays available. Press **Enter** to replay with another
synthetic patient, or **Ctrl+C** to stop this helper's server and remove only its
temporary database. Normal Terminal closure also triggers cleanup. Keep this
Terminal open while presenting. Restarting the same command in a new Terminal
automatically prepares a fresh demo; no previous shell variables are needed.
The helper is intentionally not a persistent background service.

For an unattended verification that exits and cleans up automatically:

```bash
backend/.venv/bin/python backend/scripts/demo.py --check
```

If port 8001 is occupied, the helper refuses to use that server. Choose a different
port, or let the OS choose one:

```bash
backend/.venv/bin/python backend/scripts/demo.py --port 8002
backend/.venv/bin/python backend/scripts/demo.py --check --port 0
```

The helper never changes application source, migrations, an existing database,
or Git state. It is only for local synthetic demonstrations, not deployment.
