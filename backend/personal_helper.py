"""Run a private dashboard and import recent Garmin runs on this laptop."""
from contextlib import closing
from datetime import datetime
from getpass import getpass
import os
from pathlib import Path
import re
import sqlite3

import httpx
import uvicorn
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import Response
from fastapi.staticfiles import StaticFiles

HOST = "127.0.0.1:8031"
BASE = "https://personal.connectapi.garmin.com"
DIST = Path(__file__).resolve().parents[1] / "dist"


class GarminRequestError(HTTPException):
    def __init__(self, status, detail):
        super().__init__(503, detail)
        self.reason = {401: "garmin_access", 403: "garmin_access", 429: "garmin_rate_limited"}.get(
            status, "garmin_unavailable"
        )


def personal_token(client, key):
    response = client.post("/personalapitoken-service/personal-api/personal-api-key/token",
                           headers={"Authorization": f"ApiKey {key}"})
    response.raise_for_status()
    token = response.text.strip()
    if token.startswith("{"):
        token_data = response.json()
        token = token_data.get("access_token") or token_data.get("accessToken")
    if not isinstance(token, str) or not re.fullmatch(r"[A-Za-z0-9._~+/-]+=*", token):
        raise HTTPException(502, "Garmin's token exchange returned an unreadable access token.")
    return token


def norwegian_workout(item):
    # Workout names, when present, are stronger evidence than the activity title.
    workout = item.get("workoutName")
    interval = r"4\s*[x×]\s*4"
    name = str(workout or item.get("activityName") or "").strip().casefold()
    return bool((workout and re.fullmatch(interval, name))
                or re.search(rf"\bnorwegian[\s:–-]+{interval}\b", name))


def fetch_activities(key, *, strength=False, phone=False):
    stage = "token exchange"
    try:
        with httpx.Client(base_url=BASE, timeout=15, trust_env=False) as client:
            token = personal_token(client, key)
            stage = "strength search" if strength else "run search"
            filters = {"activitySubType": "strength_training", "limit": 30} if strength else {"activityType": "running", "limit": 30 if phone else 1}
            response = client.get("/activitylist-service/activities/search/activities",
                                  params={**filters, "start": 0, "sortBy": "startLocal", "sortOrder": "desc"},
                                  headers={"Authorization": f"Bearer {token}"})
            response.raise_for_status()
            activities = response.json()
            if not isinstance(activities, list):
                raise ValueError()
            if not activities:
                label = "strength" if strength else "running"
                raise HTTPException(404, f"No recent {label} activity found. Sync your watch with Garmin Connect.")
            records = []
            for item in activities:
                identifier = str(item["activityId"])
                if not identifier.isdecimal():
                    raise ValueError()
                record = (identifier, datetime.fromisoformat(item["startTimeLocal"]).isoformat())
                if phone:
                    # Only the match hint leaves the relay. The title may contain a location.
                    name = str(item.get("activityName") or "").strip().casefold()
                    if strength:
                        match = re.fullmatch(r"((?:push|pull) [ab])(?: v[23])?(?: kg)?", name)
                        record += (match[1].title() if match else None,)
                    else:
                        record += (norwegian_workout(item),)
                records.append(record)
            return records
    except httpx.HTTPStatusError as error:
        status = error.response.status_code
        detail = {401: "Garmin rejected the key or token.", 403: "Garmin denied access.",
                  429: "Garmin rate limit reached. Try later."}.get(status, "Garmin request failed.")
        raise GarminRequestError(status, f"Garmin {stage} returned HTTP {status}. {detail}") from None
    except httpx.RequestError:
        raise HTTPException(502, f"The laptop could not reach Garmin during the {stage}.") from None
    except (KeyError, ValueError, TypeError, AttributeError):
        raise HTTPException(502, f"The helper could not read Garmin's {stage} response.") from None


def create_app(fetch_run, database, fetch_strength=None):
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)

    @app.middleware("http")
    async def laptop_only(request: Request, call_next):
        if request.headers.get("host") != HOST or request.client.host != "127.0.0.1":
            return Response(status_code=403)
        if request.method == "POST" and request.headers.get("origin") != f"http://{HOST}":
            return Response(status_code=403)
        response = await call_next(request)
        if request.url.path.startswith("/personal/"):
            response.headers["Cache-Control"] = "no-store"
        return response

    def connect():
        db = sqlite3.connect(database)
        db.execute("CREATE TABLE IF NOT EXISTS runs (id TEXT PRIMARY KEY, started TEXT NOT NULL)")
        db.execute("CREATE TABLE IF NOT EXISTS strength (id TEXT PRIMARY KEY, started TEXT NOT NULL)")
        return db

    @app.get("/personal/runs")
    def list_runs():
        with closing(connect()) as db:
            return [row[0] for row in db.execute("SELECT started FROM runs ORDER BY started DESC")]

    @app.post("/personal/runs")
    def sync_run():
        started, identifier = fetch_run()
        with closing(connect()) as db, db:
            inserted = db.execute("INSERT OR IGNORE INTO runs VALUES (?, ?)", (identifier, started)).rowcount
        return {"added": bool(inserted)}

    @app.get("/personal/activities")
    def list_activities():
        with closing(connect()) as db:
            rows = db.execute("SELECT id, started, 'run' FROM runs UNION ALL SELECT id, started, 'strength' FROM strength ORDER BY started DESC")
            return [{"id": identifier, "started": started, "kind": kind} for identifier, started, kind in rows]

    @app.post("/personal/strength")
    def sync_strength():
        if fetch_strength is None:
            raise HTTPException(503, "Strength import unavailable.")
        records = fetch_strength()
        with closing(connect()) as db, db:
            inserted = db.executemany("INSERT OR IGNORE INTO strength VALUES (?, ?)", records).rowcount
        return {"added": inserted}

    app.mount("/", StaticFiles(directory=DIST, html=True))
    return app


if __name__ == "__main__":
    if not (DIST / "index.html").is_file():
        raise SystemExit("Build the dashboard first with npm.cmd run build.")
    directory = Path(os.environ["LOCALAPPDATA"]) / "WorkoutSplitDashboard"
    directory.mkdir(exist_ok=True)
    key = getpass("Garmin Personal API key (hidden): ").strip()
    if not key:
        raise SystemExit("A personal key is required.")
    print(f"Open http://{HOST} and select Preferences, then Sync activities.")
    def latest_run():
        identifier, started = fetch_activities(key)[0]
        return started, identifier

    uvicorn.run(create_app(latest_run, directory / "garmin-runs.sqlite3",
                           lambda: fetch_activities(key, strength=True)),
                host="127.0.0.1", port=8031, access_log=False, proxy_headers=False)
