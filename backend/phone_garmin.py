"""Single-owner Garmin relay for the phone dashboard."""

import os
from datetime import date
from secrets import compare_digest

import httpx

from fastapi import Body, FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response

from watch_fit import add_watch_transfer
from personal_helper import BASE, GarminRequestError, fetch_activities, personal_token, strength_details


def phone_activities(key, *, strength):
    return fetch_activities(key, strength=strength, phone=True)


def recovery_snapshot(key, day):
    """Allowlist same-day measurements. Never return the raw health payload."""
    result = {"date": day}
    with httpx.Client(base_url=BASE, timeout=6, trust_env=False) as client:
        headers = {"Authorization": f"Bearer {personal_token(client, key)}"}
        for path, params in [(f"/hrv-service/hrv/daily/{day}/{day}", {}),
                             ("/sleep-service/sleep/dailySleep", {"date": day})]:
            try:
                response = client.get(path, params=params, headers=headers)
                if response.status_code in (401, 403, 429):
                    break
                response.raise_for_status()
                data = response.json()
                if params:
                    sleep = data["dailySleepDTO"]
                    score = sleep["sleepScores"]["overall"]["value"]
                    if sleep["calendarDate"] == day and type(score) is int and 0 < score <= 100:
                        result["sleep"] = score
                else:
                    for row in data["hrvSummaries"]:
                        if row["calendarDate"] != day:
                            continue
                        avg, low = row["weeklyAvg"], row["baseline"]["balancedLow"]
                        if all(type(x) in (float, int) and 0 < x < 1000 for x in (avg, low)):
                            result.update(weeklyAvg=avg, balancedLow=low)
            except (httpx.HTTPError, ValueError, TypeError, KeyError):
                continue
    return result


def create_app(origin, key, access_code, fetch=phone_activities):
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
    if origin.startswith("https://") and "*" not in origin:
        app.add_middleware(
            CORSMiddleware, allow_origins=[origin], allow_methods=["POST"],
            allow_headers=["Authorization", "Content-Type"], max_age=600,
        )

    @app.middleware("http")
    async def no_store(request, call_next):
        response = await call_next(request)
        response.headers["Cache-Control"] = "private, no-store"
        return response

    @app.get("/health")
    def health():
        return Response(status_code=204)

    def denied(request):
        if not origin.startswith("https://") or "*" in origin or len(access_code) < 32 or not key or access_code == key:
            return JSONResponse({"reason": "relay_unconfigured"}, status_code=503)
        if request.headers.get("origin") != origin:
            return JSONResponse({"detail": "This dashboard cannot use the Garmin relay."}, status_code=403)
        authorization = request.headers.get("authorization", "")
        if not compare_digest(authorization.encode(), f"Bearer {access_code}".encode()):
            return JSONResponse({"detail": "Check your private sync access code."}, status_code=401)

    add_watch_transfer(app, denied)

    @app.post("/recovery")
    def recovery(request: Request, day: date):
        if error := denied(request):
            return error
        try:
            return recovery_snapshot(key, day.isoformat())
        except (httpx.HTTPError, HTTPException, ValueError, AttributeError):
            return JSONResponse({"detail": "Recovery unavailable."}, status_code=503)

    @app.post("/activities")
    def activities(request: Request):
        if error := denied(request):
            return error
        items = []
        failed = []
        reason = None
        for kind in ("run", "strength"):
            try:
                records = fetch(key, strength=kind == "strength")
            except HTTPException as error:
                if error.status_code != 404:
                    failed.append(kind)
                    reason = error.reason if isinstance(error, GarminRequestError) else "garmin_unavailable"
                if error.status_code == 503:
                    # The upstream service rejected or rate-limited the request.
                    failed = ["run", "strength"] if kind == "run" else failed
                    break
                continue
            for identifier, started, *hint in records:
                item = {"id": identifier, "started": started, "kind": kind}
                if kind == "run" and hint and hint[0] is True:
                    item["norwegian"] = True
                if kind == "strength" and hint and hint[0]:
                    item["split"] = hint[0]
                items.append(item)

        if len(failed) == 2:
            return JSONResponse({"reason": reason}, status_code=503)
        return {"activities": items, "failed": failed, "strengthSets": True, **({"reason": reason} if failed else {})}

    @app.post("/strength-sets")
    def sets(request: Request, payload: object = Body(default=None)):
        if error := denied(request):
            return error
        return strength_details(key, payload.get("ids") if isinstance(payload, dict) else None)

    return app


app = create_app(
    os.getenv("GARMIN_DASHBOARD_ORIGIN", "").rstrip("/"),
    os.getenv("GARMIN_PERSONAL_API_KEY", ""),
    os.getenv("GARMIN_PHONE_ACCESS_CODE", ""),
)
