import json
import os
import sys
import unittest
from pathlib import Path

sys.path.append(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from tpot_catalog import (
    FAMILIES,
    FAMILY_BY_PROTOCOL,
    HONEYPOT_TYPES,
    PORT_MAP,
    family_of,
    port_to_type,
)

FIXTURE = Path(__file__).parent / "fixtures" / "landing_queries.json"
LANDING = json.loads(FIXTURE.read_text())


def landing_types(range_key, query):
    filters = LANDING["ranges"][range_key][query]["query"]["bool"]["filter"]
    return next(f["terms"]["type.keyword"] for f in filters if "terms" in f)


class CatalogTest(unittest.TestCase):
    def test_honeypot_types_are_the_landing_list(self):
        for r in ("24h", "1h", "1m"):
            for q in ("overview", "sources"):
                self.assertEqual(list(HONEYPOT_TYPES), landing_types(r, q))
        self.assertEqual(len(HONEYPOT_TYPES), 29)
        self.assertNotIn("Tanner", HONEYPOT_TYPES)

    def test_every_mapped_protocol_has_a_family(self):
        for port, proto in PORT_MAP.items():
            self.assertIn(proto, FAMILY_BY_PROTOCOL, (port, proto))
            self.assertIn(family_of(proto), FAMILIES)

    def test_family_examples(self):
        expected = {22: "shell", 443: "web", 8080: "web", 445: "files", 3389: "desktop",
                    6379: "data", 9200: "data", 1883: "ics", 502: "ics", 2404: "ics",
                    25: "mail", 53: "network", 1080: "vpn", 2375: "cloud", 5060: "voice",
                    5222: "voice", 6443: "cloud", 48721: "other"}
        for port, family in expected.items():
            self.assertEqual(family_of(port_to_type(port)), family, port)
        self.assertEqual(family_of("ssh"), "shell")
        self.assertEqual(family_of(None), "other")

    def test_browser_family_table_matches(self):
        # static/families.mjs is checked against the same fixture (tests/js/families.test.mjs)
        fixture = json.loads((Path(__file__).parent / "fixtures" / "family_by_protocol.json").read_text())
        self.assertEqual(fixture, FAMILY_BY_PROTOCOL)


if __name__ == "__main__":
    unittest.main()
