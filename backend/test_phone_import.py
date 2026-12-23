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
            for i, title in enumerate(["Puchov - VO2MAX Norwegian 4x4", "Easy run", "Strength"], 1)]
    with patch("personal_helper.httpx.Client") as factory:
        client = factory.return_value.__enter__.return_value
        client.post.return_value = httpx.Response(200, text="mock", request=httpx.Request("POST", origin))
        client.get.side_effect = [httpx.Response(200, json=group, request=httpx.Request("GET", origin))
                                  for group in [rows[:2], rows[2:]]]
        result = route.endpoint(request)
        assert [x.kwargs["params"]["limit"] for x in client.get.call_args_list] == [30, 30]
        assert [row.get("norwegian", False) for row in result["activities"]] == [True, False, False]
        assert all(set(row) <= {"id", "kind", "started", "norwegian"} for row in result["activities"])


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
    test_recovery()
    test_import()
    print("Mock Garmin phone import passed")
