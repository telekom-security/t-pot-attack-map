import copy
import json
import os
import sys
import unittest
from pathlib import Path

sys.path.append(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from pulse import (
    RANGES,
    countries_query,
    details_query,
    overview_query,
    sensors_query,
    services_query,
    sources_query,
)
from tpot_catalog import HONEYPOT_TYPES

LANDING = json.loads((Path(__file__).parent / "fixtures" / "landing_queries.json").read_text())
TYPES = {"terms": {"type.keyword": list(HONEYPOT_TYPES)}}


class LandingQueriesTest(unittest.TestCase):
    def test_range_table_matches_the_landing_ranges(self):
        self.assertEqual(list(RANGES), ["24h", "1h", "1m"])
        for key, r in RANGES.items():
            L = LANDING["ranges"][key]
            self.assertEqual((r.key, r.points, r.every, r.lists), (key, L["points"], L["every"], L["lists"]))

    def test_overview_is_the_landing_query(self):
        for key, r in RANGES.items():
            self.assertEqual(overview_query(r), LANDING["ranges"][key]["overview"])

    def test_sources_is_the_landing_query_plus_iso(self):
        for key, r in RANGES.items():
            body = copy.deepcopy(sources_query(r))
            iso = body["aggs"]["sources"]["aggs"].pop("iso")
            self.assertEqual(iso, {"terms": {"field": "geoip.country_code2.keyword", "size": 1}})
            self.assertEqual(body, LANDING["ranges"][key]["sources"])


class MapQueriesTest(unittest.TestCase):
    def test_map_queries_use_the_window_and_types_without_geo_filter(self):
        for r in RANGES.values():
            for body in (countries_query(r), services_query(r), sensors_query(r)):
                f = body["query"]["bool"]["filter"]
                self.assertIn(TYPES, f)
                self.assertIn({"range": {"@timestamp": {"gte": r.span, "lt": "now"}}}, f)
                self.assertNotIn('"exists"', json.dumps(body))
                self.assertEqual(body["size"], 0)

    def test_sensors_join_on_the_hostname_the_traffic_carries(self):
        aggs = sensors_query(RANGES["24h"])["aggs"]["sensors"]
        self.assertEqual(aggs["terms"]["field"], "t-pot_hostname.keyword")
        self.assertEqual(set(aggs["aggs"]), {"latest", "place"})

    def test_details_restrict_to_the_given_countries_and_split_windows(self):
        r = RANGES["1h"]
        b = details_query(r, ["CN", "US"])
        f = b["query"]["bool"]["filter"]
        self.assertIn({"terms": {"geoip.country_code2.keyword": ["CN", "US"]}}, f)
        self.assertIn({"range": {"@timestamp": {"gte": "now-2h", "lt": "now"}}}, f)
        c = b["aggs"]["countries"]
        self.assertEqual(c["terms"]["size"], 2)
        self.assertEqual(c["aggs"]["previous"]["filter"], {"range": {"@timestamp": {"gte": "now-2h", "lt": "now-1h"}}})
        self.assertEqual(c["aggs"]["current"]["aggs"]["slots"],
                         overview_query(r)["aggs"]["current"]["aggs"]["slots"])
        self.assertEqual(c["aggs"]["current"]["aggs"]["honeypots"]["terms"]["size"], 29)


if __name__ == "__main__":
    unittest.main()
