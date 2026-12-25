"""Offline contract check with synthetic requests and no Garmin credentials."""
from types import SimpleNamespace
from unittest.mock import patch

import httpx
from fastapi.testclient import TestClient
import phone_garmin


def test_import():
    origin = "https://example.invalid"
    code = "test" * 10
    api = phone_garmin.create_app(origin, "fake", code)
    route = next(r for r in api.routes if r.path == "/activities")
    request = SimpleNamespace(headers={"origin": origin, "authorization": "Bearer " + code})
    rows = [{"activityId": i, "startTimeLocal": "2026-12-11 18:05:00", "activityName": title}
            for i, title in enumerate(["Morning - VO2MAX Norwegian 4 × 4 (watch)", "Easy run",
                                       "Norwegian 4x3", "4x4 Trail run", "Interval workout", "Push B V2", "Private strength"], 1)]
    rows[4]["workoutName"] = "4X4"
    with patch("personal_helper.httpx.Client") as factory:
        client = factory.return_value.__enter__.return_value
        client.post.return_value = httpx.Response(200, text="mock", request=httpx.Request("POST", origin))
        client.get.side_effect = [httpx.Response(200, json=group, request=httpx.Request("GET", origin))
                                  for group in [rows[:5], rows[5:]]]
        result = route.endpoint(request)
        assert [x.kwargs["params"]["limit"] for x in client.get.call_args_list] == [30, 30]
        assert [row.get("norwegian", False) for row in result["activities"]] == [True, False, False, False, True, False, False]
        assert [row.get("split") for row in result["activities"]] == [None, None, None, None, None, "Push B", None]
        assert all(set(row) <= {"id", "kind", "started", "norwegian", "split"} for row in result["activities"])


def test_strength_names():
    origin = "https://example.invalid"
    titles = ["Push A", "Pull A", "Push B", "Pull B"]
    variants = ["", " V2", " V2 KG", " KG", " V3 KG", " V3"]
    names = [title + suffix for suffix in variants for title in titles] + ["Push A V3 KG extra"]
    rows = [{"activityId": i, "startTimeLocal": "2026-12-22 18:05:00", "activityName": name}
            for i, name in enumerate(names, 1)]
    with patch("personal_helper.httpx.Client") as factory:
        client = factory.return_value.__enter__.return_value
        client.post.return_value = httpx.Response(200, text="mock", request=httpx.Request("POST", origin))
        client.get.return_value = httpx.Response(200, json=rows, request=httpx.Request("GET", origin))
        records = phone_garmin.phone_activities("fake", strength=True)
        assert [row[2] for row in records] == titles * len(variants) + [None]


def test_activity_failures():
    origin, code = "https://example.invalid", "test" * 10
    api = phone_garmin.create_app(origin, "fake", code)
    headers = {"origin": origin, "authorization": "Bearer " + code}
    with TestClient(api) as browser, patch("personal_helper.httpx.Client") as factory:
        preflight = browser.options("/activities", headers={"origin": origin,
            "access-control-request-method": "POST", "access-control-request-headers": "authorization,content-type"})
        assert preflight.status_code == 200 and preflight.headers["access-control-allow-origin"] == origin
        assert browser.post("/activities", headers={**headers, "origin": "https://other.invalid"}).status_code == 403
        assert browser.post("/activities", headers={"origin": origin}).status_code == 401
        factory.assert_not_called()
        upstream = factory.return_value.__enter__.return_value
        for status, reason in [(401, "garmin_access"), (403, "garmin_access"),
                               (429, "garmin_rate_limited"), (502, "garmin_unavailable")]:
            upstream.reset_mock()
            upstream.post.return_value = httpx.Response(status, text="raw upstream details",
                                                       request=httpx.Request("POST", origin))
            response = browser.post("/activities", headers=headers, json={})
            assert response.status_code == 503 and response.json() == {"reason": reason}
            assert response.headers["cache-control"] == "private, no-store"
            upstream.post.assert_called_once()
            upstream.get.assert_not_called()


def test_recovery():
    origin, code = "https://example.invalid", "test" * 10
    api = phone_garmin.create_app(origin, "fake", code)
    day = "2026-12-15"
    url = "/recovery?day=" + day
    headers = {"origin": origin, "authorization": "Bearer " + code}
    hrv = {"hrvSummaries": [{"calendarDate": day, "weeklyAvg": 38, "baseline": {"balancedLow": 45},
                              "private": "omit"}]}
    sleep = {"dailySleepDTO": {"calendarDate": day, "sleepScores": {"overall": {"value": 55}}}}

    def reply(data, status=200):
        return httpx.Response(status, json=data, request=httpx.Request("GET", origin))

    with TestClient(api) as browser, patch("personal_helper.httpx.Client") as factory:
        assert browser.post(url).status_code == 403
        assert browser.post(url, headers={"origin": origin}).status_code == 401
        assert browser.post("/recovery?day=oops", headers=headers).status_code == 422
        factory.assert_not_called()
        upstream = factory.return_value.__enter__.return_value
        upstream.post.return_value = reply({"access_token": "mock"})
        upstream.get.side_effect = [reply(hrv), reply(sleep)]
        response = browser.post(url, headers=headers)
        assert response.headers["cache-control"] == "private, no-store"
        assert response.json() == {"date": day, "weeklyAvg": 38, "balancedLow": 45, "sleep": 55}
        hrv["hrvSummaries"][0]["calendarDate"] = "2026-12-14"
        upstream.get.side_effect = [reply(hrv), reply(sleep)]
        assert browser.post(url, headers=headers).json() == {"date": day, "sleep": 55}
        upstream.get.side_effect = [reply({}, 429)]
        assert browser.post(url, headers=headers).json() == {"date": day}
        upstream.get.side_effect = [reply({}), reply({"dailySleepDTO": None})]
        assert browser.post(url, headers=headers).json() == {"date": day}


if __name__ == "__main__":
    test_activity_failures()
    test_strength_names()
    test_recovery()
    test_import()
    print("Mock Garmin phone import passed")
