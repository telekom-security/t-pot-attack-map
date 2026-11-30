import json
import os
import sys
import unittest

sys.path.append(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from pulse import (
    PULSE_KEYS,
    RANGES,
    build_pulse,
    parse_countries,
    parse_details,
    parse_overview,
    parse_sensors,
    parse_services,
    parse_sources,
)
from tpot_catalog import FAMILIES


def hist(start_ms, step_ms, counts):
    return {"buckets": [{"key": start_ms + i * step_ms, "doc_count": c} for i, c in enumerate(counts)]}


def terms(*pairs, **sub):
    buckets = []
    for pair in pairs:
        bucket = {"key": pair[0], "doc_count": pair[1]}
        if len(pair) > 2:
            bucket.update(pair[2])
        buckets.append(bucket)
    return {"buckets": buckets, **sub}


def one(field, value):
    return {field: terms((value, 1))}


class OverviewTest(unittest.TestCase):
    def test_overview_fields(self):
        r = RANGES["24h"]
        answer = {"aggregations": {
            "current": {"doc_count": 10, "slots": hist(0, 1_800_000, [1] * 48 + [3]),
                        "types": terms(("Cowrie", 8, {"slots": hist(0, 1_800_000, [8])}), ("Cow rie", 2)),
                        "sources": {"value": 4}, "honeypots": {"value": 2}},
            "previous": {"doc_count": 7, "slots": hist(0, 1_800_000, [2] * 48)},
            "latest": {"value": 1764250921000.0}}}
        o = parse_overview(answer, r)
        self.assertEqual((o["total"], o["previous"], o["sources"], o["honeypots"]), (10, 7, 4, 2))
        self.assertEqual(len(o["slots"]), 48)
        self.assertEqual(o["slots"][-1], 3)
        self.assertEqual(o["previous_slots"], [2] * 48)
        self.assertEqual(o["latest"], "2025-11-27T13:42:01Z")
        self.assertEqual([t["name"] for t in o["types"]], ["Cowrie"])
        self.assertEqual(o["types"][0]["slots"], [0] * 47 + [8])

    def test_empty_index(self):
        o = parse_overview({"aggregations": {}}, RANGES["1m"])
        self.assertEqual(o["slots"], [0] * 30)
        self.assertEqual(o["previous_slots"], [0] * 30)
        self.assertEqual((o["total"], o["latest"], o["types"]), (0, None, []))

    def test_counts_are_floored_and_bad_counts_are_zero(self):
        answer = {"aggregations": {
            "current": {"doc_count": 9.9, "sources": {"value": -3}, "honeypots": {"value": "7"}},
            "previous": {"doc_count": float("nan")}}}
        o = parse_overview(answer, RANGES["1h"])
        self.assertEqual((o["total"], o["sources"], o["honeypots"], o["previous"]), (9, 0, 0, 0))


class ChecksTest(unittest.TestCase):
    def test_attacker_values_are_dropped(self):
        sources = parse_sources({"aggregations": {"sources": terms(
            ("<script>", 9),
            ("198.51.100.7", 8, one("country", "Evil<b>")),
            ("2001:db8::1", 7, {**one("country", "Côte d'Ivoire"), **one("rep", "known attacker"), **one("iso", "CI")}),
            ("203.0.113.9", 6, one("rep", "x" * 300)),
        )}})
        self.assertEqual(sources, [{"ip": "2001:db8::1", "country": "Côte d'Ivoire", "iso": "CI",
                                    "rep": "known attacker", "count": 7}])

        countries = parse_countries({"aggregations": {"countries": terms(
            ("xx", 5), ("C1", 4), ("DE", 3, one("name", "Germany")))}})
        self.assertEqual(countries, [{"iso": "DE", "name": "Germany", "count": 3}])

        sensors = parse_sensors({"aggregations": {"sensors": terms(("../x", 5), ("tpot-hive", 4))}})
        self.assertEqual([s["name"] for s in sensors], ["tpot-hive"])

        services, families = parse_services({"aggregations": {"ports": terms((70000, 50), (22, 1))}})
        self.assertEqual([s["port"] for s in services], [22])
        self.assertEqual(sum(f["count"] for f in families), 1)

    def test_ip_check_rejects_scope_ids_ints_and_trailing_newlines(self):
        sources = parse_sources({"aggregations": {"sources": terms(
            ("fe80::1%<script>", 9), (16909060, 8), ("1.2.3.4\n", 7), ("1.2.3.4", 6, one("rep", "bad\n")))}})
        self.assertEqual(sources, [])

    def test_sources_keep_at_most_twelve_and_allow_missing_texts(self):
        pairs = [("192.0.2.%d" % i, 20 - i) for i in range(14)]
        sources = parse_sources({"aggregations": {"sources": terms(*pairs)}})
        self.assertEqual(len(sources), 12)
        self.assertEqual(sources[0], {"ip": "192.0.2.0", "country": "", "iso": "", "rep": "", "count": 20})

    def test_families_sum_ports_and_the_tail(self):
        services, families = parse_services({"aggregations": {"ports": terms(
            (22, 5), (23, 2), (80, 3), (502, 1), sum_other_doc_count=4)}})
        self.assertEqual(families, [{"id": "shell", "count": 7}, {"id": "web", "count": 3},
                                    {"id": "files", "count": 0}, {"id": "desktop", "count": 0},
                                    {"id": "data", "count": 0}, {"id": "ics", "count": 1},
                                    {"id": "mail", "count": 0}, {"id": "network", "count": 0},
                                    {"id": "vpn", "count": 0}, {"id": "voice", "count": 0},
                                    {"id": "cloud", "count": 0}, {"id": "other", "count": 4}])
        self.assertEqual(services[0], {"port": 22, "protocol": "SSH", "family": "shell", "count": 5})
        self.assertEqual([s["count"] for s in services], [5, 3, 2, 1])

    def test_sensors_place_and_latest(self):
        def place(lat, lon):
            return {"hits": {"hits": [{"_source": {"geoip_ext": {"latitude": lat, "longitude": lon}}}]}}

        sensors = parse_sensors({"aggregations": {"sensors": terms(
            ("tpot-hive", 9, {"latest": {"value": 1764250921000.0}, "place": place(50.11, 8.68)}),
            ("sensor-2", 3, {"place": place(123, 8.68)}),
        )}})
        self.assertEqual(sensors[0], {"name": "tpot-hive", "count": 9, "latest": "2025-11-27T13:42:01Z",
                                      "lat": 50.11, "lon": 8.68})
        self.assertEqual((sensors[1]["lat"], sensors[1]["lon"], sensors[1]["latest"]), (None, None, None))

    def test_details_shape(self):
        r = RANGES["1h"]
        answer = {"aggregations": {"countries": terms(
            ("CN", 12, {"previous": {"doc_count": 5},
                        "current": {"doc_count": 7,
                                    "slots": hist(0, 60_000, [7]),
                                    "sources": terms(("203.0.113.47", 4, one("rep", "known attacker"))),
                                    "services": terms((22, 6)),
                                    "honeypots": terms(("Cowrie", 6), ("<b>", 1))}}),
            ("zz", 3),
        )}}
        d = parse_details(answer, r)
        self.assertEqual(list(d), ["CN"])
        cn = d["CN"]
        self.assertEqual(cn["previous"], 5)
        self.assertEqual(cn["slots"], [0] * 59 + [7])
        self.assertEqual(cn["sources"], [{"ip": "203.0.113.47", "rep": "known attacker", "count": 4}])
        self.assertEqual(cn["services"], [{"port": 22, "protocol": "SSH", "family": "shell", "count": 6}])
        self.assertEqual(cn["honeypots"], [{"name": "Cowrie", "count": 6}])


class BuildPulseTest(unittest.TestCase):
    def test_build_pulse_has_exactly_the_spec_keys(self):
        r = RANGES["24h"]
        overview = parse_overview({"aggregations": {}}, r)
        p = build_pulse(r, overview, None, 1764250921000, 1764250900000)
        self.assertEqual(set(p), PULSE_KEYS)
        self.assertEqual(len(PULSE_KEYS), 22)
        self.assertEqual((p["type"], p["range"], p["every"], p["slot"]), ("Pulse", "24h", 15, 1800))
        self.assertEqual(p["honeypots_known"], 29)
        self.assertIs(p["demo"], False)
        self.assertEqual(p["at"], "2025-11-27T13:42:01Z")
        self.assertIsNone(p["lists_at"])
        self.assertEqual(p["families"], [{"id": f, "count": 0} for f in FAMILIES])
        self.assertEqual((p["top_sources"], p["countries"], p["details"]), ([], [], {}))
        json.dumps(p)

    def test_build_pulse_with_lists(self):
        r = RANGES["1m"]
        overview = parse_overview({"aggregations": {}}, r)
        lists = {"top_sources": [], "countries": [{"iso": "DE", "name": "Germany", "count": 3}],
                 "services": [], "families": [{"id": f, "count": 0} for f in FAMILIES],
                 "sensors": [], "details": {}}
        p = build_pulse(r, overview, lists, 1764250921000, 1764250900000, demo=True)
        self.assertEqual(p["lists_at"], "2025-11-27T13:41:40Z")
        self.assertEqual(p["countries"][0]["iso"], "DE")
        self.assertIs(p["demo"], True)


if __name__ == "__main__":
    unittest.main()
