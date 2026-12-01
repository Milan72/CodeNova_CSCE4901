"""Self-contained Sprint 3 demo. Run with backend/.venv/bin/python.

All data is synthetic and lives in a new private temporary directory. Credentials
exist only in process memory/environment; no shell exports or saved tokens are
needed. This helper never connects to the configured development database.
"""

import argparse
import os
from pathlib import Path
import secrets
import signal
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
from datetime import datetime, timedelta, timezone

BACKEND = Path(__file__).resolve().parents[1]
REPOSITORY = BACKEND.parent
PYTHON = BACKEND / ".venv" / "bin" / "python"


class DemoError(Exception):
    """Only fixed, non-sensitive diagnostic messages belong in this exception."""


def say(message):
    print(message, flush=True)


def require(condition, message):
    if not condition:
        raise DemoError(message)


def stop_signal(signum, frame):
    # Terminal closure and normal process termination use the same cleanup as ^C.
    raise KeyboardInterrupt


def prepare_database(directory):
    database_path = directory / "demo.db"
    require(not database_path.exists(), "Expected a new, empty demo directory.")
    # Ignore stale shell settings, including options consumed by Uvicorn's CLI.
    for key in list(os.environ):
        if key.startswith("UVICORN_") or key in {
            "DEMO_DIR", "DEMO_PASSWORD", "PHYSICIAN_ID", "WEB_CONCURRENCY", "PYTHONPATH"
        }:
            os.environ.pop(key, None)
    os.environ["DATABASE_URL"] = f"sqlite:///{database_path}"
    os.environ["JWT_SECRET"] = secrets.token_urlsafe(48)
    result = subprocess.run(
        [str(PYTHON), "-m", "alembic", "upgrade", "0004"],
        cwd=BACKEND, capture_output=True, timeout=30,
    )
    require(result.returncode == 0, "Demo migration failed; check the existing virtual environment.")
    with sqlite3.connect(database_path.as_uri() + "?mode=ro", uri=True) as connection:
        revision = connection.execute("SELECT version_num FROM alembic_version").fetchall()
    require(revision == [("0004",)], "The demo database must be at revision 0004.")

    # Import only after replacing DATABASE_URL, so the app engine is isolated.
    sys.path.insert(0, str(BACKEND))
    from app.database import SessionLocal, engine
    from app.models import Role, User
    from app.security import hash_password

    require(Path(engine.url.database).resolve() == database_path.resolve(),
            "Refusing to seed a database outside this demo directory.")
    password = secrets.token_urlsafe(24)
    try:
        with SessionLocal.begin() as session:
            administrator = User(
                email="demo.admin@example.com", password_hash=hash_password(password),
                role=Role.ADMINISTRATOR, is_active=True,
            )
            physician = User(
                email="demo.physician@example.com",
                password_hash=hash_password(secrets.token_urlsafe(24)),
                role=Role.PHYSICIAN, is_active=True,
            )
            session.add_all([administrator, physician])
            session.flush()
            physician_id = physician.id
    finally:
        engine.dispose()
    say("Migration 0004 applied; synthetic administrator and physician created.")
    return password, physician_id


def wait_ready(client, server):
    import httpx

    deadline = time.monotonic() + 20
    while time.monotonic() < deadline:
        require(server.poll() is None, "Demo server exited before startup completed.")
        try:
            response = client.get("/api/health", timeout=0.5)
            if response.status_code == 200 and response.json() == {"status": "ok"}:
                return
        except (httpx.TransportError, ValueError):
            pass
        time.sleep(0.1)
    raise DemoError("Demo server did not become ready within 20 seconds.")


def run_demo(client, password, physician_id, run_number, guided):
    def pause(message):
        if guided:
            input(f"\n{message} — press Enter ")

    def check(label, response, expected):
        # Never print response bodies: login responses contain JWTs.
        require(response.status_code == expected,
                f"{label}: expected HTTP {expected}, received HTTP {response.status_code}.")
        say(f"PASS  {label}: HTTP {response.status_code}")
        return response.json()

    pause("1. Health and API documentation")
    require(check("GET /api/health", client.get("/api/health"), 200) == {"status": "ok"},
            "Unexpected health response.")
    docs = client.get("/docs")
    require(docs.status_code == 200 and "SwaggerUIBundle" in docs.text,
            "Swagger documentation is unavailable.")
    schema = check("GET /openapi.json", client.get("/openapi.json"), 200)
    for path, methods in {
        "/api/appointments": ("get", "post"),
        "/api/appointments/{appointment_id}": ("get", "patch"),
        "/api/appointments/{appointment_id}/cancel": ("post",),
    }.items():
        require(all(method in schema["paths"].get(path, {}) for method in methods),
                "An appointment operation is missing from the API documentation.")
    say("PASS  /docs: HTTP 200; all five appointment operations documented")

    pause("2. Login as a synthetic administrator")
    login = check("POST /api/auth/login", client.post("/api/auth/login", json={
        "email": "demo.admin@example.com", "password": password,
    }), 200)
    client.headers["Authorization"] = "Bearer " + login["access_token"]
    profile = check("GET /api/auth/me", client.get("/api/auth/me"), 200)
    require(profile["role"] == "administrator", "Expected the synthetic administrator.")

    pause("3. Create and retrieve a synthetic patient")
    patient = check("POST /api/patients", client.post("/api/patients", json={
        "first_name": "Casey", "last_name": "Demo", "date_of_birth": "1990-01-02",
    }), 201)
    check("GET patient", client.get(f"/api/patients/{patient['patient_id']}"), 200)

    pause("4. Book an appointment")
    start = (datetime.now(timezone.utc) + timedelta(days=run_number)).replace(second=0, microsecond=0)
    booking = {
        "patient_id": patient["patient_id"], "physician_id": physician_id,
        "start_time": start.isoformat(), "end_time": (start + timedelta(minutes=30)).isoformat(),
        "reason": "Synthetic Sprint 3 demonstration",
    }
    appointment = check("POST /api/appointments", client.post("/api/appointments", json=booking), 201)
    require(appointment["status"] == "scheduled", "Expected a scheduled appointment.")
    say("      Appointment status: scheduled; times normalized to UTC")

    pause("5. Attempt an overlapping booking")
    conflict = check("Duplicate booking", client.post("/api/appointments", json=booking), 409)
    require(conflict == {"detail": "Appointment conflicts with an existing schedule"},
            "Expected a scheduling conflict, not a database lock timeout.")
    say("      Overlapping booking correctly rejected")

    pause("6. Cancel the appointment and verify the slot is released")
    def cancel(appointment_id):
        result = check("POST appointment/cancel",
                       client.post(f"/api/appointments/{appointment_id}/cancel"), 200)
        require(result["status"] == "cancelled", "Expected a cancelled appointment.")

    cancel(appointment["appointment_id"])
    replacement = check("Rebook cancelled slot", client.post("/api/appointments", json=booking), 201)
    cancel(replacement["appointment_id"])
    client.headers.pop("Authorization", None)
    say("Demo passed. Both synthetic bookings are cancelled; the slot is free.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8001,
                        help="loopback port (default: 8001; 0 chooses a free port)")
    parser.add_argument("--check", action="store_true",
                        help="run without prompts, then stop and clean up")
    args = parser.parse_args()
    require(0 <= args.port <= 65535, "Port must be between 0 and 65535.")
    require(PYTHON.is_file() and Path(sys.prefix).resolve() == (BACKEND / ".venv").resolve(),
            "Run this helper using backend/.venv/bin/python; no packages will be installed.")
    branch = subprocess.run(
        ["git", "-C", str(REPOSITORY), "branch", "--show-current"],
        capture_output=True, text=True, check=True,
    ).stdout.strip()
    require(branch == "karthik-dev", "Demo startup is restricted to branch karthik-dev.")
    import httpx

    for signum in (signal.SIGTERM, signal.SIGHUP):
        signal.signal(signum, stop_signal)
    os.umask(0o077)

    # Reserve the socket ourselves and pass it to our own Uvicorn process. This
    # prevents accidentally sending demo credentials to an existing server.
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
        try:
            listener.bind(("127.0.0.1", args.port))
            listener.listen(128)
        except OSError:
            raise DemoError("Demo port unavailable. Use --port 8002 or --port 0; no existing server was stopped.") from None
        port = listener.getsockname()[1]
        with tempfile.TemporaryDirectory(prefix="code-nova-demo-", dir="/tmp") as directory:
            server = None
            try:
                say(f"Private synthetic database directory: {directory}")
                password, physician_id = prepare_database(Path(directory))
                server = subprocess.Popen(
                    [str(PYTHON), "-m", "uvicorn", "app.main:app", "--fd", str(listener.fileno()),
                     "--workers", "1", "--loop", "asyncio", "--lifespan", "on",
                     "--no-access-log", "--log-level", "warning", "--timeout-graceful-shutdown", "3"],
                    cwd=BACKEND, pass_fds=(listener.fileno(),), start_new_session=True,
                    stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                )
                with httpx.Client(base_url=f"http://127.0.0.1:{port}", timeout=10, trust_env=False) as client:
                    wait_ready(client, server)
                    say(f"Demo ready: http://127.0.0.1:{port}/docs")
                    say("No exports needed. Credentials and tokens are never displayed. Ctrl+C stops the demo.")
                    run_number = 0
                    while True:
                        run_number += 1
                        run_demo(client, password, physician_id, run_number,
                                 guided=sys.stdin.isatty() and not args.check)
                        if args.check:
                            break
                        input("\n/docs remains available. Enter repeats the demo; Ctrl+C stops it. ")
            finally:
                if server is not None and server.poll() is None:
                    server.terminate()
                    try:
                        server.wait(timeout=5)
                    except subprocess.TimeoutExpired:
                        server.kill()
                        server.wait(timeout=5)
        say("Demo server stopped; its temporary database removed. Existing data was not touched.")


if __name__ == "__main__":
    try:
        main()
    except (KeyboardInterrupt, EOFError):
        say("\nDemo stopped; temporary resources cleaned up.")
    except DemoError as error:
        say(f"Demo error: {error}")
        sys.exit(1)
    except Exception:
        # Raw exceptions can include request bodies, credentials, or tokens.
        say("Demo failed; sensitive diagnostics suppressed. Verify backend/.venv and retry --check.")
        sys.exit(1)
