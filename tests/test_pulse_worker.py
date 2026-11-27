import datetime
import json
import os
import sys
import unittest

sys.path.append(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from pulse import PAUSE_POLL_S, RANGES, PulseRange, make_search, make_viewers


class FakeClock:
    def __init__(self):
        self.t = 0.0

    def __call__(self):
        return self.t

    def advance(self, seconds):
        self.t += seconds


def bucket(key, count=1, **sub):
    return {"key": key, "doc_count": count, **sub}


ANSWERS = {
    "overview": {"aggregations": {"current": {"doc_count": 5}, "previous": {"doc_count": 3}}},
    "countries": {"aggregations": {"countries": {"buckets": [bucket("CN", 4)]}}},
    "details": {"aggregations": {"countries": {"buckets": [bucket("CN", 4, previous={"doc_count": 1})]}}},
    "sources": {"aggregations": {"sources": {"buckets": [bucket("203.0.113.47", 4)]}}},
    "services": {"aggregations": {"ports": {"buckets": [bucket(22, 4)]}}},
    "sensors": {"aggregations": {"sensors": {"buckets": [bucket("tpot-hive", 4)]}}},
}


def kind_of(body):
    aggs = body["aggs"]
    if "current" in aggs:
        return "overview"
    if "countries" in aggs:
        return "details" if "current" in aggs["countries"].get("aggs", {}) else "countries"
    if "ports" in aggs:
        return "services"
    if "sources" in aggs:
        return "sources"
    return "sensors"


class FakeSearch:
    def __init__(self, clock, answers=None, cost=None, fail=None):
        self.clock = clock
        self.answers = {**ANSWERS, **(answers or {})}
        self.cost = cost or {}
        self.fail = set(fail or ())
        self.kinds = []

    def __call__(self, body):
        kind = kind_of(body)
        self.kinds.append(kind)
        self.clock.advance(self.cost.get(kind, 0))
        if kind in self.fail:
            raise RuntimeError(kind)
        return self.answers[kind]


def make(viewers=True, range_key="1h", answers=None, cost=None, fail=None):
    clock = FakeClock()
    search = FakeSearch(clock, answers, cost, fail)
    published, logs = [], []
    state = {"viewers": viewers}
    base = datetime.datetime(2025, 11, 27, 13, 42, tzinfo=datetime.timezone.utc)
    w = PulseRange(RANGES[range_key], search, published.append, lambda: state["viewers"],
                   clock=clock, now=lambda: base + datetime.timedelta(seconds=clock.t), log=logs.append)
    w.test_logs, w.test_state = logs, state
    return w, search, published, clock


def w_log(w):
    return "\n".join(w.test_logs)


class PulseRangeTest(unittest.TestCase):
    def test_pauses_without_viewers(self):
        w, search, published, clock = make(viewers=False)
        self.assertEqual(w.step(), PAUSE_POLL_S)
        self.assertEqual((search.kinds, published), ([], []))

    def test_first_round_fetches_overview_and_lists(self):
        w, search, published, clock = make()
        self.assertEqual(w.step(), 10.0)
        self.assertEqual(sorted(search.kinds),
                         sorted(["overview", "countries", "details", "sources", "services", "sensors"]))
        p = json.loads(published[0])
        self.assertEqual(p["at"], p["lists_at"])
        self.assertEqual(p["range"], "1h")
        self.assertEqual((p["total"], p["countries"][0]["iso"]), (5, "CN"))
        self.assertEqual(list(p["details"]), ["CN"])

    def test_lists_follow_their_own_cadence(self):
        w, search, published, clock = make(range_key="1h")
        for _ in range(4):
            clock.advance(w.step())
        self.assertEqual(search.kinds.count("overview"), 4)
        self.assertEqual(search.kinds.count("countries"), 2)
        p0, p1, p2, p3 = (json.loads(p) for p in published)
        self.assertEqual(p1["lists_at"], p0["lists_at"])
        self.assertEqual(p2["lists_at"], p1["lists_at"])
        self.assertNotEqual(p3["lists_at"], p0["lists_at"])
        self.assertEqual(p3["lists_at"], p3["at"])

    def test_overrun_runs_the_next_round_at_once_and_warns(self):
        w, search, published, clock = make(range_key="1h", cost={"overview": 12})
        self.assertEqual(w.step(), 0.0)
        self.assertIn("[!] Pulse 1h: round took 12.0 s (every 10 s)", w_log(w))

    def test_slow_round_warning_threshold(self):
        w, search, published, clock = make(range_key="1h", cost={"overview": 6})
        self.assertEqual(w.step(), 4.0)
        self.assertIn("round took 6.0 s", w_log(w))
        w, search, published, clock = make(range_key="1h", cost={"overview": 4})
        self.assertEqual(w.step(), 6.0)
        self.assertNotIn("round took", w_log(w))

    def test_failed_overview_publishes_nothing_and_logs_once(self):
        w, search, published, clock = make(fail={"overview"})
        clock.advance(w.step())
        clock.advance(w.step())
        self.assertEqual(published, [])
        self.assertEqual(w.test_logs, ["[ ] Pulse 1h: round failed (RuntimeError), keeping the last Pulse"])
        search.fail.clear()
        w.step()
        self.assertEqual(len(published), 1)
        self.assertEqual(w.test_logs[-1], "[*] Pulse 1h: recovered")

    def test_failed_publish_logs_once_and_recovers(self):
        w, search, published, clock = make()
        broken = {"on": True}

        def publish(message):
            if broken["on"]:
                raise ConnectionError("redis")
            published.append(message)

        w.publish = publish
        clock.advance(w.step())
        clock.advance(w.step())
        self.assertEqual(w.test_logs, ["[ ] Pulse 1h: round failed (ConnectionError), keeping the last Pulse"])
        broken["on"] = False
        w.step()
        self.assertEqual((len(published), w.test_logs[-1]), (1, "[*] Pulse 1h: recovered"))

    def test_failed_lists_keep_the_previous_lists(self):
        w, search, published, clock = make()
        w.step()
        clock.advance(30)
        search.fail = {"countries"}
        clock.advance(w.step())
        p0, p1 = json.loads(published[0]), json.loads(published[1])
        self.assertEqual(p1["countries"], p0["countries"])
        self.assertEqual(p1["lists_at"], p0["lists_at"])
        self.assertNotEqual(p1["at"], p0["at"])
        self.assertEqual(w.test_logs, ["[ ] Pulse 1h: lists failed (RuntimeError), keeping the last lists"])
        search.fail.clear()
        w.step()
        self.assertEqual(search.kinds.count("countries"), 3)
        self.assertEqual(json.loads(published[2])["lists_at"], json.loads(published[2])["at"])
        self.assertEqual(w.test_logs[-1], "[*] Pulse 1h: lists recovered")

    def test_failed_first_lists_publish_empty_lists(self):
        w, search, published, clock = make(fail={"countries"})
        w.step()
        p = json.loads(published[0])
        self.assertIsNone(p["lists_at"])
        self.assertEqual(p["countries"], [])

    def test_timeouts_during_an_outage_log_once(self):
        w, search, published, clock = make(range_key="1m", cost={"overview": 10}, fail={"overview"})
        for _ in range(4):
            clock.advance(w.step())
        self.assertEqual(w.test_logs, ["[ ] Pulse 1m: round failed (RuntimeError), keeping the last Pulse"])

    def test_slow_failed_lists_wait_for_their_cadence(self):
        w, search, published, clock = make(range_key="24h", cost={"countries": 10}, fail={"countries"})
        for _ in range(4):
            clock.advance(w.step())
        self.assertEqual(search.kinds.count("countries"), 1)
        self.assertEqual(len(published), 4)
        clock.advance(w.step())
        self.assertEqual(search.kinds.count("countries"), 2)
        self.assertEqual(w.test_logs, ["[ ] Pulse 24h: lists failed (RuntimeError), keeping the last lists"])

    def test_viewer_back_after_pause_fetches_everything_at_once(self):
        w, search, published, clock = make()
        clock.advance(w.step())
        w.test_state["viewers"] = False
        self.assertEqual(w.step(), PAUSE_POLL_S)
        self.assertEqual(search.kinds.count("overview"), 1)
        clock.advance(PAUSE_POLL_S)
        w.test_state["viewers"] = True
        w.step()
        self.assertEqual(search.kinds.count("countries"), 2)

    def test_empty_countries_send_no_details_request(self):
        w, search, published, clock = make(answers={"countries": {"aggregations": {"countries": {"buckets": []}}}})
        w.step()
        self.assertNotIn("details", search.kinds)
        self.assertEqual(json.loads(published[0])["details"], {})

    def test_run_stops_on_the_event(self):
        w, search, published, clock = make()

        class Stop:
            def __init__(self):
                self.waits = []

            def is_set(self):
                return len(self.waits) >= 2

            def wait(self, seconds):
                self.waits.append(seconds)

        stop = Stop()
        w.run(stop)
        self.assertEqual(stop.waits, [10.0, 10.0])


class AdaptersTest(unittest.TestCase):
    def test_make_search_uses_timeout_and_index(self):
        calls = {}

        class Response:
            body = {"ok": 1}

        class ES:
            def options(self, **kw):
                calls["options"] = kw
                return self

            def search(self, **kw):
                calls["search"] = kw
                return Response()

        search = make_search(ES())
        self.assertEqual(search({"size": 0, "aggs": {}}), {"ok": 1})
        self.assertEqual(calls["options"], {"request_timeout": 10})
        self.assertEqual(calls["search"], {"index": "logstash-*", "size": 0, "aggs": {}})

    def test_make_viewers(self):
        class Client:
            def __init__(self, answer):
                self.answer = answer

            def exists(self, key):
                if isinstance(self.answer, Exception):
                    raise self.answer
                self.key = key
                return self.answer

        client = Client(1)
        self.assertIs(make_viewers(client)(), True)
        self.assertEqual(client.key, "attack-map:viewers")
        self.assertIs(make_viewers(Client(0))(), False)
        self.assertIs(make_viewers(Client(ConnectionError("down")))(), False)


if __name__ == "__main__":
    unittest.main()
