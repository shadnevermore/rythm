#!/usr/bin/env python3
"""Smoke-test the running local Compose stack and its provisioned dashboard."""
import json
import math
from pathlib import Path
import time
from urllib.parse import urlencode
from urllib.request import urlopen


def get_json(url):
    with urlopen(url, timeout=3) as response:
        return json.load(response)


def check():
    assert get_json("http://localhost:8080/healthz")["status"] == "ok"
    # Exercise both a successful route and the bounded unmatched route.
    try:
        urlopen("http://localhost:8080/nope", timeout=3).close()
    except Exception as error:
        if getattr(error, "code", None) != 404:
            raise

    expected = json.loads((Path(__file__).resolve().parents[1] / "dashboards/rythm.json").read_text())
    actual = get_json("http://localhost:3000/api/dashboards/uid/rythm-red")["dashboard"]
    assert actual["title"] == expected["title"]
    assert len(actual["panels"]) == 4
    datasource = get_json("http://localhost:3000/api/datasources/uid/prometheus")
    assert datasource["url"] == "http://prometheus:9090"

    for saved, live in zip(expected["panels"], actual["panels"]):
        assert live["targets"][0]["expr"] == saved["targets"][0]["expr"]
        expression = live["targets"][0]["expr"].replace("$__rate_interval", "1m")
        data = get_json("http://localhost:9090/api/v1/query?" + urlencode({"query": expression}))
        assert data["status"] == "success"
        samples = data["data"]["result"]
        assert samples, f"No samples for {live['title']}"
        assert all(math.isfinite(float(sample["value"][1])) for sample in samples), live["title"]
        if expression == 'up{job="app"}':
            assert all(float(sample["value"][1]) == 1 for sample in samples)


if __name__ == "__main__":
    deadline = time.monotonic() + 90
    while True:
        try:
            check()
            print("Monitoring OK: app UP, dashboard provisioned, all four queries have finite samples")
            break
        except Exception as error:
            if time.monotonic() >= deadline:
                raise RuntimeError(f"Monitoring stack did not become ready: {error}") from error
            time.sleep(2)
