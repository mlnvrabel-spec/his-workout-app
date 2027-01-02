"""Run a private dashboard and import recent Garmin runs on this laptop."""
from contextlib import closing
from datetime import datetime
from getpass import getpass
import os
from pathlib import Path
import re
import sqlite3
from time import monotonic

import httpx
import uvicorn
from fastapi import Body, FastAPI, HTTPException, Request
from fastapi.responses import Response
from fastapi.staticfiles import StaticFiles
from strength_fit import strength_split, read_activity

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
                if phone or strength:
                    # Only the match hint leaves the relay. The title may contain a location.
                    if strength:
                        record += (strength_split(item.get("workoutName"), item.get("activityName")),)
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


def strength_details(key, ids):
    """Fetch originals once per requested activity, within one bounded sync."""
    if not isinstance(ids, list) or not 1 <= len(ids) <= 30 or not all(
            isinstance(i, str) and re.fullmatch(r"[0-9]{1,20}", i) for i in ids):
        raise HTTPException(422, "Choose recent Garmin activities.")
    results = []
    reason = None
    missing = 0
    deadline = monotonic() + 35

    def chunks(response):
        for chunk in response.iter_bytes():
            if monotonic() >= deadline:
                raise TimeoutError()
            yield chunk

    try:
        with httpx.Client(base_url=BASE, timeout=8, trust_env=False) as client:
            headers = {"Authorization": f"Bearer {personal_token(client, key)}", "Accept": "*/*"}
            for identifier in dict.fromkeys(ids):
                if monotonic() >= deadline:
                    reason = "garmin_unavailable"
                    break
                with client.stream("GET", f"/download-service/files/activity/{identifier}", headers=headers) as response:
                    if response.status_code == 404:
                        missing += 1
                        continue
                    response.raise_for_status()
                    try:
                        detail = read_activity(chunks(response))
                    except (ValueError, TypeError, KeyError, OverflowError):
                        # A damaged file must not discard the other workouts.
                        missing += 1
                        continue
                    results.append({"id": identifier, **detail})
    except httpx.HTTPStatusError as error:
        reason = GarminRequestError(error.response.status_code, "").reason
    except (httpx.RequestError, HTTPException, ValueError, AttributeError, TimeoutError):
        reason = "garmin_unavailable"
    return {"details": results, **({"missing": missing} if missing else {}), **({"reason": reason} if reason else {})}


def create_app(fetch_run, database, fetch_strength=None, fetch_sets=None):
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
        db.execute("CREATE TABLE IF NOT EXISTS strength_splits (id TEXT PRIMARY KEY, split TEXT NOT NULL)")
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
            rows = db.execute("SELECT id, started, 'run', NULL FROM runs UNION ALL "
                              "SELECT id, started, 'strength', split FROM strength LEFT JOIN strength_splits USING(id) "
                              "ORDER BY started DESC")
            return [{"id": identifier, "started": started, "kind": kind, **({"split": split} if split else {})}
                    for identifier, started, kind, split in rows]

    @app.post("/personal/strength")
    def sync_strength():
        if fetch_strength is None:
            raise HTTPException(503, "Strength import unavailable.")
        records = fetch_strength()
        with closing(connect()) as db, db:
            inserted = db.executemany("INSERT OR IGNORE INTO strength VALUES (?, ?)", [r[:2] for r in records]).rowcount
            db.executemany("INSERT OR REPLACE INTO strength_splits VALUES (?, ?)",
                           [(r[0], r[2]) for r in records if len(r) > 2 and r[2]])
        return {"added": inserted}

    @app.post("/personal/strength-sets")
    def sets(ids: list[str] = Body(embed=True)):
        if fetch_sets is None:
            raise HTTPException(503, "Strength details unavailable.")
        return fetch_sets(ids)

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
                           lambda: fetch_activities(key, strength=True), lambda ids: strength_details(key, ids)),
                host="127.0.0.1", port=8031, access_log=False, proxy_headers=False)
