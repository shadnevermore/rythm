#!/usr/bin/env python3
"""Check the cluster platform through port-forwards opened by e2e_platform.sh."""
import json
import sys
import time
from urllib.parse import urlencode
from urllib.request import Request, urlopen

APP = "http://localhost:18080"
PROMETHEUS = "http://localhost:19090"
GRAFANA = "http://localhost:13000"
CLIENT = {"X-Client-Id": "00000000-0000-4000-8000-00000000e2e0"}
HABITS = [{"id": "e2e", "name": "Survive a restart", "icon": "🌿", "done": True}]


def get_json(url, headers=None):
    with urlopen(Request(url, headers=headers or {}), timeout=5) as response:
        return json.load(response)


def eventually(check, seconds=120):
    deadline = time.monotonic() + seconds
    while True:
        try:
            return check()
        except Exception:
            if time.monotonic() >= deadline:
                raise
            time.sleep(3)


def query(expression):
    return get_json(f"{PROMETHEUS}/api/v1/query?" + urlencode({"query": expression}))["data"]["result"]


def save():
    body = json.dumps({"habits": HABITS}).encode()
    with urlopen(Request(f"{APP}/api/habits", data=body, headers=CLIENT, method="PUT"), timeout=5) as response:
        assert response.status == 204


def saved():
    assert get_json(f"{APP}/api/habits", CLIENT) == {"sync": True, "habits": HABITS}


def monitored():
    assert len(query('up{job="app"} == 1')) == 2, "Prometheus does not see both app Pods"
    groups = get_json(f"{PROMETHEUS}/api/v1/rules")["data"]["groups"]
    assert len([rule for group in groups for rule in group["rules"]]) == 3
    assert get_json(f"{PROMETHEUS}/api/v1/alertmanagers")["data"]["activeAlertmanagers"]
    assert get_json(f"{GRAFANA}/api/dashboards/uid/rythm-red")["dashboard"]["panels"]


def app_down_fires():
    alerts = get_json("http://localhost:19093/api/v2/alerts")
    assert any(alert["labels"]["alertname"] == "AppDown" for alert in alerts), "AppDown has not fired"


if __name__ == "__main__":
    step = sys.argv[1]
    if step == "save":
        eventually(save)
    elif step == "verify":
        eventually(saved)
        eventually(monitored)
    elif step == "alert":
        eventually(app_down_fires, 240)
    print(f"{step}: OK")
