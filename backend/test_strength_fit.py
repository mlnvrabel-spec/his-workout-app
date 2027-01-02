"""Synthetic, CRC-valid watch activities from the official Garmin SDK."""
from contextlib import nullcontext
from io import BytesIO
import json
from pathlib import Path
import sqlite3
import subprocess
from tempfile import TemporaryDirectory
from unittest.mock import patch
from zipfile import ZipFile, ZIP_DEFLATED

import httpx
from fastapi.testclient import TestClient
from garmin_fit_sdk import Encoder, Decoder, Stream

from phone_garmin import create_app
import personal_helper
from strength_fit import read_activity
from test_watch_fit import samples

ORIGIN = "https://dashboard.example"
CODE = "synthetic-" * 4
HEADERS = {"origin": ORIGIN, "authorization": "Bearer " + CODE}
URL = "/strength-sets"


def recording():
    encoder = Encoder()
    encoder.on_mesg(0, {"type": 4})
    encoder.on_mesg(18, {"sport": 10, "sub_sport": 20, "start_time": 1000000000})
    encoder.on_mesg(26, {"wkt_name": "Push A KG"})
    for n, label in enumerate(["WU", "1/3", "2/3", "3/3"]):
        encoder.on_mesg(27, {"message_index": 2*n, "intensity": 0 if n else 2,
                             "exercise_category": 0, "exercise_name": 9,
                             "wkt_step_name": "Low Incline DB Press " + label,
                             "duration_type": 29, "duration_value": 10, "exercise_weight": 65,
                             "notes": "Private text"})
    encoder.on_mesg(20, {"timestamp": 1000000000, "heart_rate": 77, "position_lat": 12345})
    for n, (kg, reps) in enumerate([(20, 12), (52.5, 9), (50, 8)]):
        # A skipped second working set has a target but no observed result.
        step = [0, 2, 6][n]
        encoder.on_mesg(225, {"set_type": 1, "message_index": n*2, "wkt_step_index": step,
                              "timestamp": 1000000000, "start_time": 1000000000 + n*180,
                              "category": [0]*3, "category_subtype": [9]*3,
                              "weight": kg, "weight_display_unit": 2, "repetitions": reps})
        encoder.on_mesg(225, {"set_type": 0, "message_index": n*2+1, "weight": 100, "repetitions": 20})
    # An empty trailing active interval and a result with no recorded load.
    encoder.on_mesg(225, {"set_type": 1, "repetitions": 0, "weight": 10})
    encoder.on_mesg(225, {"set_type": 1, "wkt_step_index": 8, "repetitions": 8})
    return bytes(encoder.close())


def archive(*items):
    source = BytesIO()
    with ZipFile(source, "w", ZIP_DEFLATED) as zipped:
        for i, data in enumerate(items):
            zipped.writestr(f"{i}_ACTIVITY.FIT", data)
    return source.getvalue()


def reply(body=b"", status=200):
    return httpx.Response(status, content=body, request=httpx.Request("GET", ORIGIN))


def test_import():
    with TestClient(create_app(ORIGIN, "synthetic-key", CODE)) as browser, patch("personal_helper.httpx.Client") as factory:
        def post(ids, headers=HEADERS):
            return browser.post(URL, headers=headers, json={"ids": ids})

        assert post(["1"], {"origin": ORIGIN}).status_code == 401
        assert post(["1"], {**HEADERS, "origin": "https://other.invalid"}).status_code == 403
        assert post(["../private"]).status_code == 422
        assert post(["1"] * 31).status_code == 422
        assert "sensitive-marker" not in post([{"test": "sensitive-marker"}]).text
        factory.assert_not_called()

        remote = factory.return_value.__enter__.return_value
        remote.post.return_value = reply(b"fake")
        fit = recording()
        remote.stream.side_effect = map(nullcontext, [reply(archive(fit)), reply(fit), reply(b"bad"),
                                        reply(archive(fit, fit)), reply(archive(fit[:-2] + b"xx")), reply(b"private", 429)])
        response = post(["1", "2", "3", "4", "5", "6", "7"])
        assert response.status_code == 200 and response.headers["cache-control"] == "private, no-store"
        assert response.headers["access-control-allow-origin"] == ORIGIN
        data = response.json()
        assert data["reason"] == "garmin_rate_limited"
        assert data["missing"] == 3
        expected = [
            {"step": 0, "pair": [0, 9], "reps": 12, "kg": 20, "offset": 0, "phase": "warmup"},
            {"step": 2, "pair": [0, 9], "reps": 9, "kg": 52.5, "offset": 180, "phase": "work", "position": 1, "total": 3},
            {"step": 6, "pair": [0, 9], "reps": 8, "kg": 50, "offset": 360, "phase": "work", "position": 3, "total": 3},
            {"step": 8, "reps": 8},
        ]
        assert data["details"] == [{"id": i, "split": "Push A", "sets": expected} for i in ("1", "2")], data
        assert remote.post.call_count == 1
        assert len(remote.stream.call_args_list) == 6, "Never continue after a rate limit"
        for i, call in enumerate(remote.stream.call_args_list, 1):
            assert call.args == ("GET", f"/download-service/files/activity/{i}")
            assert call.kwargs["headers"]["Authorization"] == "Bearer fake"
        remote.post.return_value = reply(b"private", 403)
        assert post(["3"]).json() == {"details": [], "reason": "garmin_access"}
        remote.post.return_value = reply(b"fake")
        remote.stream.side_effect = map(nullcontext, [reply(b"", 404), reply(fit)])
        partial = post(["1", "3"]).json()
        assert partial["missing"] == 1 and "reason" not in partial and len(partial["details"]) == 1
        remote.stream.side_effect = [nullcontext(reply(archive(fit)))]
        assert post(["3"]).json()["details"][0]["sets"] == expected
        remote.stream.side_effect = [nullcontext(reply(fit))]
        with patch("personal_helper.monotonic", side_effect=[0, 1, 36]):
            assert post(["3"]).json() == {"details": [], "reason": "garmin_unavailable"}


def test_incomplete_metadata():
    encoder = Encoder()
    encoder.on_mesg(0, {"type": 4})
    encoder.on_mesg(18, {"sport": 10, "sub_sport": 20})
    encoder.on_mesg(27, {"message_index": 2, "intensity": 0, "exercise_category": 0, "exercise_name": 9})
    encoder.on_mesg(27, {"message_index": 3, "intensity": 1})
    encoder.on_mesg(27, {"message_index": 4, "intensity": 0, "wkt_step_name": "Press 0/0"})
    for step, category, subtype in [
        (0, [0, 65535, 65535], [9, 65535, 65535]),
        (2, [28]*3, [62]*3),  # observed and programmed lifts disagree
        (3, [0]*3, [9]*3),    # active interval pointing to programmed rest
        (4, [0]*3, [9]*3),
        (6, [0]*3, [65535]*3),
        (8, [0, 28, 28], [9, 62, 62]),
    ]:
        encoder.on_mesg(225, {"set_type": 1, "repetitions": 7, "weight": 20.0625,
                              "wkt_step_index": step, "category": category, "category_subtype": subtype})
    rows = read_activity([bytes(encoder.close())])["sets"]
    assert len(rows) == 6 and all(row["kg"] == 20.0625 for row in rows)
    assert rows[0]["pair"] == [0, 9]
    assert "pair" not in rows[1] and "pair" not in rows[2]
    assert "position" not in rows[3] and "total" not in rows[3]
    assert "pair" not in rows[4] and "pair" not in rows[5]


def test_laptop():
    with TemporaryDirectory() as folder, patch.object(personal_helper, "DIST", folder):
        database = Path(folder) / "existing.sqlite"
        db = sqlite3.connect(database)
        db.execute("CREATE TABLE strength (id TEXT PRIMARY KEY, started TEXT NOT NULL)")
        db.execute("INSERT INTO strength VALUES ('9','2026-12-01T10:00:00')")
        db.commit()
        db.close()
        calls = []

        def sets(ids):
            calls.append(ids)
            return {"details": [{"id": ids[0], **read_activity([recording()])}]}

        app = personal_helper.create_app(None, database,
            lambda: [("9", "2026-12-01T10:00:00", "Push A"), ("10", "2026-12-02T10:00:00", None)], sets)
        origin = "http://" + personal_helper.HOST
        with TestClient(app, base_url=origin, client=("127.0.0.1", 8765)) as browser:
            assert browser.post("/personal/strength-sets", json={"ids": ["9"]}).status_code == 403
            assert not calls
            browser.headers.update({"origin": origin})
            assert browser.post("/personal/strength").json()["added"] == 1
            assert browser.post("/personal/strength").json()["added"] == 0
            listing = browser.get("/personal/activities").json()
            assert len(listing) == 2 and listing[1]["split"] == "Push A"
            response = browser.post("/personal/strength-sets", json={"ids": ["9"]})
            assert response.headers["cache-control"] == "no-store"
            assert response.json()["details"][0]["sets"][1]["kg"] == 52.5
            assert calls == [["9"]]


def completed_workout(plan, *, include_steps=True):
    messages, errors = Decoder(Stream.from_byte_array(plan)).read(
        convert_types_to_strings=False, convert_datetimes_to_dates=False)
    assert not errors
    encoder = Encoder()
    encoder.on_mesg(0, {"type": 4})
    encoder.on_mesg(18, {"sport": 10, "sub_sport": 20, "start_time": 1000000000})
    encoder.on_mesg(26, messages["workout_mesgs"][0])
    for title in messages["exercise_title_mesgs"]:
        encoder.on_mesg(264, title)
    for step in messages["workout_step_mesgs"]:
        if include_steps:
            encoder.on_mesg(27, step)
        if step["intensity"] == 1:
            encoder.on_mesg(225, {"set_type": 0})
            continue
        index = step["message_index"]
        row = {"set_type": 1, "wkt_step_index": index, "start_time": 1000000000 + index * 75,
               "category": [step["exercise_category"]] * 3, "category_subtype": [step["exercise_name"]] * 3,
               "repetitions": 12 if step["intensity"] == 2 else 10,
               "weight": 20 if step["intensity"] == 2 else 100}
        encoder.on_mesg(225, row)
    return bytes(encoder.close())


def test_round_trip():
    # Real dashboard writer -> simulated watch observation -> private decoder
    # -> the real dashboard engine and next FIT prescription.
    plans = samples()[:4]
    script = """
import {environment,engine} from './test_helpers.mjs';
import {addDays} from './src/core/TrainingSchedule.js';
import {fitPlan} from './src/core/GarminFit.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
environment();
const app=await engine();
const activities=JSON.parse(fs.readFileSync(0,'utf8')).map((row,i)=>({
    ...row,kind:'strength',id:String(i+1),started:addDays(app.storage.getDateKey(),i*2-7)+'T11:00:00'
}));
app.setGarminActivities(activities);
await app.reconcileGarminStrength();
const restored=await engine();
assert.equal(restored.summaries.length,4);
assert.equal(restored.getScheduleView().averages[1].gym.count,4);
assert.equal(restored.logs.length,24);
assert.equal(restored.logs.flatMap(l=>l.sets).filter(s=>s.set_type==='work').length,61);
assert.equal(restored.state.activeDay,0);
assert.equal(fitPlan(restored).lifts[0].kind,'confirm');
assert.equal(fitPlan(restored).lifts[0].sets[1].kg,100);
for(const w of restored.summaries) {
    assert.equal(w.completedExercises,6);
    assert.equal(w.watchReview,undefined);
}
"""
    for embedded in [True, False]:
        responses = [read_activity([completed_workout(plan, include_steps=embedded)]) for plan in plans]
        subprocess.run(["node", "--input-type=module", "-e", script], input=json.dumps(responses),
                       text=True, check=True, cwd=Path(__file__).resolve().parents[1])


if __name__ == "__main__":
    test_import()
    test_incomplete_metadata()
    test_laptop()
    test_round_trip()
    print("Garmin activity download, actual sets, privacy, access, retry and rate limiting passed")
