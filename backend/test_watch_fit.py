"""Exercise the actual phone encoder and relay with synthetic data only."""
import base64
from pathlib import Path
import subprocess
from unittest.mock import patch

from fastapi.testclient import TestClient

from phone_garmin import create_app
import watch_fit


def samples():
    script = """import {encodeFit, fitPlan} from './src/core/GarminFit.js';
import {environment,engine} from './test_helpers.mjs';
environment();
const e=await engine();
const plan=fitPlan(e);
plan.lifts[0].sets[1].kg=65;
console.log(Buffer.from(encodeFit(plan)).toString('base64'));
console.log(Buffer.from(encodeFit({...plan,title:'Pull A'})).toString('base64'));"""
    encoded = subprocess.check_output(["node", "--input-type=module", "-e", script],
                                      cwd=Path(__file__).resolve().parents[1])
    return [base64.b64decode(row) for row in encoded.splitlines()]


def test_transfer():
    push, other = samples()
    path = "/watch/push-a.fit"
    origin = "https://dashboard.example"
    phone = "synthetic-" * 4
    headers = {"origin": origin, "authorization": "Bearer " + phone,
               "content-type": "application/octet-stream"}

    def get(client, code):
        response = client.get(path, headers={"authorization": "Bearer " + code})
        assert response.headers["cache-control"] == "private, no-store"
        return response

    app = create_app(origin, "fake-key", phone)
    with TestClient(app) as client, patch("personal_helper.httpx.Client") as remote:
        assert get(client, phone).status_code == 401
        assert client.post(path, headers=headers, content=other).status_code == 422
        assert client.post(path, headers={**headers, "origin": "https://other.invalid"}, content=push).status_code == 403
        assert client.post(path, headers={**headers, "authorization": "Bearer fake-key"}, content=push).status_code == 401
        assert client.post(path, headers={**headers, "content-type": "text/plain"}, content=push).status_code == 415
        assert client.post(path, headers=headers, content=b"x" * (watch_fit.MAX_BYTES+1)).status_code == 413
        with patch("watch_fit.randbelow", return_value=12345):
            response = client.post(path, headers=headers, content=push)
        assert response.headers["cache-control"] == "private, no-store"
        assert response.headers["access-control-allow-origin"] == origin
        assert response.json() == {"code": "00012345", "expiresIn": 600}
        first = response.json()["code"]
        assert client.get(path + "?code=" + first).status_code == 401
        assert get(client, phone).status_code == 401
        assert get(client, "99999999").status_code == 401
        for route in ["/activities", "/recovery?day=2026-01-01", path]:
            assert client.post(route, headers={**headers, "authorization": "Bearer " + first}, content=push).status_code == 401
        # A failed replacement or interrupted upload preserves the pending file.
        for malformed in [b"", push[:-3], push[:300] + b"bad" + push[303:], other]:
            assert client.post(path, headers=headers, content=malformed).status_code == 422
        for _ in range(2):
            saved = get(client, first)
            assert saved.status_code == 200 and saved.content == push
            assert saved.headers["content-type"] == "application/octet-stream"
            assert int(saved.headers["content-length"]) == len(push)
        with patch("watch_fit.randbelow", return_value=45678901):
            second = client.post(path, headers=headers, content=push).json()["code"]
        assert get(client, first).status_code == 401
        assert get(client, second).content == push
        with patch("watch_fit.monotonic", return_value=watch_fit.monotonic()+601):
            assert get(client, second).status_code == 401
        assert get(client, second).status_code == 401
        code = client.post(path, headers=headers, content=push).json()["code"]
        for _ in range(5):
            assert get(client, "9" * 8 if code != "99999999" else "0" * 8).status_code == 401
        assert get(client, code).status_code == 401
        recovered = client.post(path, headers=headers, content=push).json()["code"]
        assert get(client, recovered).content == push
        with TestClient(create_app(origin, "fake-key", phone)) as fresh:
            assert get(fresh, recovered).status_code == 401
        remote.assert_not_called()
    with TestClient(create_app(origin, "", "")) as unconfigured:
        assert unconfigured.post(path, headers=headers, content=push).status_code == 503


if __name__ == "__main__":
    test_transfer()
    print("Push A phone encoder, restricted upload, retry, replacement, expiry and recovery passed")
