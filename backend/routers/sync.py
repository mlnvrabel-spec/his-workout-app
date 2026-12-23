from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field
from cachetools import TTLCache, cached
from auth_manager import get_garmin_client
from datetime import datetime
from pathlib import Path
from typing import Literal
import json
import sqlite3
router = APIRouter()

# 30-minute cache (1800s) to limit Garmin API pings and avoid IP bans.
readiness_cache = TTLCache(maxsize=10, ttl=1800)
QUEUE_DB_PATH = Path(__file__).resolve().parent.parent / "sync_queue.db"

class ReadinessResponse(BaseModel):
    body_battery: int | None = None
    hrv_status: int | None = None
    sleep_score: int | None = None
    # Retain the bridge contract without synthesizing readiness.
    biometric_score: None = None
    readiness_score: None = None
    strength_activity_today: bool


@cached(cache=readiness_cache)
def fetch_garmin_data(date_str: str) -> dict:
    client = get_garmin_client()
    activities = client.get_activities_by_date(date_str, date_str)
    return {"strength_activity_today": any(
        act.get("activityType", {}).get("typeKey") == "strength_training" for act in activities
    )}


@router.get("/readiness", response_model=ReadinessResponse)
def get_readiness():
    try:
        data = fetch_garmin_data(datetime.now().date().isoformat())
        return ReadinessResponse(strength_activity_today=data["strength_activity_today"])
    except Exception as error:
        if "Unauthorized" in str(error):
            raise HTTPException(status_code=401, detail="NOT_CONNECTED") from None
        raise HTTPException(status_code=502, detail="Garmin unavailable") from None


class WorkoutSet(BaseModel):
    set_type: Literal["warmup", "ramp", "work"] | None = None
    set_number: int
    weight_kg: float
    load_kind: Literal["added"] | None = None
    reps: int
    rpe: float | None = Field(default=None, ge=0, le=10)
    rpe_source: Literal["reported", "unreported", "unknown"] = "unknown"
    timestamp: str

class WorkoutLog(BaseModel):
    session_id: str
    day_id: str
    exercise_id: str
    sets: list[WorkoutSet]
    sync_status: str

def queue_workout_logs(logs: list[WorkoutLog]) -> None:
    with sqlite3.connect(QUEUE_DB_PATH) as connection:
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS workout_logs (
                session_id TEXT NOT NULL,
                day_id TEXT NOT NULL,
                exercise_id TEXT NOT NULL,
                payload TEXT NOT NULL,
                received_at TEXT NOT NULL,
                PRIMARY KEY (session_id, day_id, exercise_id)
            )
            """
        )
        connection.executemany(
            """
            INSERT OR REPLACE INTO workout_logs
                (session_id, day_id, exercise_id, payload, received_at)
            VALUES (?, ?, ?, ?, ?)
            """,
            [
                (
                    log.session_id,
                    log.day_id,
                    log.exercise_id,
                    json.dumps(log.model_dump()),
                    datetime.now().isoformat(),
                )
                for log in logs
            ],
        )

@router.post("/workout", status_code=202)
def sync_workout(logs: list[WorkoutLog]):
    """
    Durably accepts an array of WorkoutLog items from the frontend's offline sync
    queue before acknowledging them to the client.
    """
    try:
        queue_workout_logs(logs)
        return {"detail": "Workout logs queued for Garmin processing.", "accepted": len(logs)}
    except sqlite3.Error as error:
        raise HTTPException(status_code=500, detail=f"Unable to queue workout logs: {error}")
