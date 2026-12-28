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
for (const day of [0,1,2,3]) {
    await e.setDay(day);
    const plan=fitPlan(e);
    plan.lifts[0].sets[1].kg=65;
    console.log(Buffer.from(encodeFit(plan)).toString('base64'));
}
console.log(Buffer.from(encodeFit({...fitPlan(e),title:'Pull C'})).toString('base64'));"""
    encoded = subprocess.check_output(["node", "--input-type=module", "-e", script],
                                      cwd=Path(__file__).resolve().parents[1])
    return [base64.b64decode(row) for row in encoded.splitlines()]


def test_transfer():
    push, pull, push_b, pull_b, other = samples()
    path = "/watch/workout.fit"
    legacy = "/watch/push-a.fit"
    origin = "https://dashboard.example"
    phone = "synthetic-" * 4
    headers = {"origin": origin, "authorization": "Bearer " + phone,
               "content-type": "application/octet-stream"}

    def get(client, code, route=path):
        response = client.get(route, headers={"authorization": "Bearer " + code})
        assert response.headers["cache-control"] == "private, no-store"
        return response

    app = create_app(origin, "fake-key", phone)
    with TestClient(app) as client, patch("personal_helper.httpx.Client") as remote:
        # Old and updated clients share one pending transfer, but the old watch
        # can only import Push A. Reject a mismatched title before Garmin saves it.
        assert client.post(legacy, headers={"origin":origin}, content=push).status_code == 401
        old = client.post(legacy, headers=headers, content=push).json()["code"]
        assert get(client, old).content == get(client, old, legacy).content == push
        for data, name in [(push, 'Push-A'), (pull, 'Pull-A'), (push_b, 'Push-B'), (pull_b, 'Pull-B')]:
            code = client.post(path, headers=headers, content=data).json()["code"]
            assert get(client, old).status_code == 401
            legacy_response = get(client, code, legacy)
            if data == push:
                assert legacy_response.content == data
            else:
                assert legacy_response.status_code == 404 and not legacy_response.content
                assert client.post(legacy, headers=headers, content=data).status_code == 422
            saved = get(client, code)
            assert saved.content == data
            assert saved.headers['content-disposition'] == f'attachment; filename="{name}-KG.fit"'
            assert get(client, code).content == data
            old = code
        assert get(client, phone).status_code == 401
        assert client.post(path, headers=headers, content=other).status_code == 422
        assert get(client, old).content == pull_b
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
        for route in ["/activities", "/recovery?day=2026-01-01", path, legacy]:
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
    print("All splits, legacy Push A compatibility, restricted upload, retry, replacement, expiry and recovery passed")
