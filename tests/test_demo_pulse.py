import datetime
import os
import sys
import time
import unittest

sys.path.append(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from demo_events import DEMO_CITIES, DEMO_HONEYPOTS, DEMO_SENSORS, DemoEventGenerator
from demo_pulse import DemoHistory
from pulse import PULSE_KEYS, RANGES
from tpot_catalog import FAMILIES

NOW = datetime.datetime(2026, 11, 27, 13, 42, 3, tzinfo=datetime.UTC).timestamp()


def history(seed=42, rate=2.0, now=NOW):
    return DemoHistory(DemoEventGenerator(seed=seed), rate=rate, now=now)


class DemoHistoryTest(unittest.TestCase):
    def test_backfill_is_seeded(self):
        for key in RANGES:
            self.assertEqual(history().pulse(key, NOW), history().pulse(key, NOW))
        self.assertNotEqual(history(seed=43).pulse("24h", NOW)["slots"], history().pulse("24h", NOW)["slots"])

    def test_one_minute_total_follows_the_rate(self):
        self.assertAlmostEqual(history(rate=2.0).pulse("1m", NOW)["total"], 120, delta=18)

    def test_every_counted_event_shows_up(self):
        h, gen = history(), DemoEventGenerator(seed=7)
        before = {k: h.pulse(k, NOW)["total"] for k in RANGES}
        events = [gen.next_event() for _ in range(25)]
        for e in events:
            h.count(e, NOW)
        for k in RANGES:
            self.assertEqual(h.pulse(k, NOW)["total"], before[k] + 25)
        self.assertEqual(h.pulse("1m", NOW + 1)["latest"], "2026-11-27T13:42:03Z")

    def test_pulse_shape_for_every_range(self):
        for key, r in RANGES.items():
            p = history().pulse(key, NOW)
            self.assertEqual(set(p), PULSE_KEYS)
            self.assertIs(p["demo"], True)
            self.assertEqual((len(p["slots"]), len(p["previous_slots"])), (r.points, r.points))
            self.assertEqual(sum(p["slots"]), p["total"])
            self.assertEqual(sum(p["previous_slots"]), p["previous"])
            self.assertEqual(p["lists_at"], p["at"])
            self.assertEqual(p["at"], "2026-11-27T13:42:03Z")
            self.assertEqual([f["id"] for f in p["families"]], list(FAMILIES))
            self.assertEqual(sum(f["count"] for f in p["families"]), p["total"])
            self.assertEqual(sum(c["count"] for c in p["countries"]), p["total"])
            self.assertLessEqual(len(p["types"]), 7)
            self.assertLessEqual(len(p["top_sources"]), 12)
            self.assertLessEqual(len(p["details"]), 10)

    def test_old_buckets_leave_the_window(self):
        h = history()
        self.assertEqual(h.pulse("1m", NOW + 240)["total"], 0)
        self.assertEqual(h.pulse("1m", NOW + 240)["slots"], [0] * 30)

    def test_small_buckets_still_vary(self):
        p = history().pulse("1m", NOW)
        self.assertGreaterEqual(len(p["countries"]), 8)
        self.assertGreaterEqual(len(p["services"]), 4)

    def test_day_curve_shapes_the_24h_slots(self):
        s = history().pulse("24h", NOW)["slots"][:-1]
        self.assertGreater(max(s) / max(1, min(s)), 1.3)

    def test_names_come_from_the_demo_tables(self):
        gen = DemoEventGenerator(seed=42)
        h = DemoHistory(gen, rate=2.0, now=NOW)
        pool = {ip for ips in gen.source_pool.values() for ip in ips}
        isos = {c[2] for c in DEMO_CITIES}
        names = {c[2]: c[1] for c in DEMO_CITIES}
        p = h.pulse("24h", NOW)
        self.assertTrue({c["iso"] for c in p["countries"]} <= isos)
        self.assertTrue(all(c["name"] == names[c["iso"]] for c in p["countries"]))
        self.assertTrue({t["name"] for t in p["types"]} <= set(DEMO_HONEYPOTS))
        self.assertEqual({s["name"] for s in p["sensors"]}, {s[0] for s in DEMO_SENSORS})
        self.assertTrue({s["ip"] for s in p["top_sources"]} <= pool)
        self.assertTrue(all(s["rep"] == gen.rep_of(s["ip"]).lower() for s in p["top_sources"]))
        self.assertEqual(p["honeypots"], len(DEMO_HONEYPOTS))
        for iso, d in p["details"].items():
            self.assertIn(iso, isos)
            self.assertTrue({s["ip"] for s in d["sources"]} <= pool)
            self.assertTrue({hp["name"] for hp in d["honeypots"]} <= set(DEMO_HONEYPOTS))
        hive = next(s for s in p["sensors"] if s["name"] == DEMO_SENSORS[0][0])
        self.assertEqual((hive["lat"], hive["lon"]), (DEMO_SENSORS[0][4], DEMO_SENSORS[0][5]))

    def test_the_weights_show_in_the_tops(self):
        p = history().pulse("1h", NOW)
        self.assertEqual(p["countries"][0]["iso"], "CN")
        self.assertEqual(p["types"][0]["name"], "Cowrie")
        self.assertEqual(p["services"][0]["protocol"], "SSH")

    def test_backfill_is_fast(self):
        t = time.perf_counter()
        history(rate=50.0)
        self.assertLess(time.perf_counter() - t, 2.0)


if __name__ == "__main__":
    unittest.main()
