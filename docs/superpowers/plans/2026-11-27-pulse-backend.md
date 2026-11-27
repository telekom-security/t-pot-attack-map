# Pulse backend Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `DataServer.py` publishes a `Pulse` message per range (24h, 1h, 1m) with the landing page's numbers, only while someone watches; `AttackMapServer.py` replays fresh Pulses to new clients; `Traffic` gains `family`; demo mode emits consistent Pulses from a seeded 48 h history.

**Architecture:** A stdlib-only catalog module (`tpot_catalog.py`) holds the honeypot type list, the port map and the protocol families for the data server, the Pulse and the demo. `pulse.py` (stdlib only) builds the Elasticsearch bodies, parses and checks the answers, assembles the Pulse and runs one never-overlapping round loop per range. `DataServer.py` starts the three loops as daemon threads with their own clients. `AttackMapServer.py` caches the newest Pulse per range, replays it on connect and keeps the Redis viewer key alive. `demo_pulse.py` holds the demo history and a clock-driven demo stream that both demo entry points use.

**Tech Stack:** Python 3.12, aiohttp 3.14.3, elasticsearch 9.3.0, redis 8.1.0, unittest; Elasticsearch aggregations (filter, date_histogram, terms, cardinality, max, top_hits).

**Spec:** `docs/superpowers/specs/2026-11-27-webui-redesign-design.md`, sections 7.1 to 7.3, 10 and 12, and decisions 6 and 12 to 14 in section 11. This plan ships on its own. The current UI ignores `Pulse` (Task 5) and reads `Traffic` as before. Plan B (`2026-11-27-map-core.md`) builds the map core and Plan C (`2026-11-27-webui-shell.md`) the UI on top of it.

## Global Constraints

- `DataServer.py` stays synchronous: threads and `time.sleep`/`Event.wait`, no asyncio. `AttackMapServer.py` stays fully async.
- `tpot_catalog.py`, `pulse.py`, `demo_pulse.py`: standard library only at import time. Elasticsearch and Redis clients are passed in. `demo_events.py` stays stdlib-only at import time.
- Demo code never reads environment variables (`tools/check_all.sh` greps `demo_events.py` for `os.environ|getenv`; keep `demo_pulse.py` clean the same way).
- No module imports `DataServer`: the tpotce image renames it to `DataServer_v2.py` (`docker/elk/map/Dockerfile`).
- Channel `attack-map-production`. `Traffic` keeps every field it has today, including `color`. `Stats` keeps being published every 10 s.
- `HONEYPOT_TYPES` is exactly the landing list, 29 names, no Tanner:
  `Adbhoney, Beelzebub, Ciscoasa, CitrixHoneypot, ConPot, Cowrie, Ddospot, Dicompot, Dionaea, ElasticPot, Endlessh, Galah, Glutton, Go-pot, H0neytr4p, Hellpot, Heralding, Honeyaml, Honeypots, Honeytrap, Ipphoney, Log4pot, Mailoney, Medpot, Miniprint, RDPHoneypot, Redishoneypot, Sentrypeer, Wordpot`.
- Ranges, copied from the landing `assets/queries.json`:

  | key | window | previous | interval | slot (s) | points | every (s) | lists (s) |
  |---|---|---|---|---|---|---|---|
  | `24h` | `now-24h` | `now-48h` | `30m` | 1800 | 48 | 15 | 60 |
  | `1h` | `now-1h` | `now-2h` | `1m` | 60 | 60 | 10 | 30 |
  | `1m` | `now-60s` | `now-120s` | `2s` | 2 | 30 | 4 | 10 |

- Viewer key `attack-map:viewers`, value = client count, TTL 30 s, refreshed every 10 s while at least one client is connected. Without it, Pulse rounds pause and re-check every 1 s.
- Replay a cached Pulse only if it is younger than 3 × its `every`.
- Every Elasticsearch request of the Pulse has a timeout (`REQUEST_TIMEOUT_S = 10`).
- Dependencies stay as pinned in `requirements.txt` (`elasticsearch==9.3.0`).
- Tests: `unittest`. Once per clone: `python3 -m venv .venv && .venv/bin/pip install -r requirements.txt`. Run `.venv/bin/python -m unittest discover tests`; the baseline is 37 tests OK.
- Every commit ends with the trailer `Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>`.

## Review Focus

1. **Attacker-controlled values in Elasticsearch answers** (an IP bucket `<script>`, a country `Evil<b>`, a hostname `../x`, a reputation of 300 characters). The entry is dropped, never repaired or forwarded. The test is in Task 3.
2. **Elasticsearch down or a request timing out for minutes.** The event poll is unaffected, the Pulse keeps its last message, one log line per outage and range (not one per round), and one line on recovery. The test is in Task 4.
3. **Redis down** for the viewer check or the beacon. Nothing crashes: the data server treats it as "no viewers" and pauses, and the beacon logs once and keeps retrying. Tests are in Tasks 4 and 5.
4. **A brand-new or empty T-Pot** (no buckets, no `latest`, no countries). The Pulse still has full-length zero slots, `latest: null`, empty lists, all seven families at 0, and no details query is sent. Tests are in Tasks 3 and 4.
5. **Foreign or broken messages on the channel** (`not json`, `{"type":"Pulse"}` without a range, `"range":"7d"`, `"every":0`). They are still forwarded as today but never cached or replayed. The test is in Task 5.

## File Structure

| File | Responsibility |
|---|---|
| `tpot_catalog.py` (new) | `HONEYPOT_TYPES`, `PORT_MAP`, `FAMILIES`, `FAMILY_BY_PROTOCOL`, `port_to_type`, `family_of` |
| `pulse.py` (new) | range table, request bodies, answer parsing and checks, `build_pulse`, `PulseRange` round loop, viewer and replay constants |
| `demo_pulse.py` (new) | `DemoHistory` (seeded backfill and counting) and `DemoStream` (what to send when) |
| `DataServer.py` | uses the catalog; `family` in `Traffic`; `start_pulse()` |
| `AttackMapServer.py` | Pulse cache and replay, `ViewerBeacon`, demo stream wiring |
| `demo_events.py` | weights, per-city source pool, `family`, no Tanner; `--publish-redis` uses `DemoStream` |
| `static/map.js` | no-op `Pulse` handler, so the current UI stays quiet |
| `tests/fixtures/landing_queries.json` (new) | verbatim copy of tpotce `dev-24.04.2` `docker/nginx/dist/html/assets/queries.json` at commit `9efac144` |
| `tests/test_catalog.py`, `test_pulse_queries.py`, `test_pulse_parse.py`, `test_pulse_worker.py`, `test_pulse_delivery.py`, `test_demo_pulse.py` (new) | one file per task |

---

### Task 1: Shared catalog, landing type list, `family` in Traffic

**Files:**
- Create: `tpot_catalog.py`, `tests/test_catalog.py`, `tests/fixtures/landing_queries.json`
- Modify: `DataServer.py:85-147` (`PORT_MAP` moves out), `DataServer.py:171-205` (`get_honeypot_stats`), `DataServer.py:224-250` (`build_event_query`), `DataServer.py:454-458` (`port_to_type` comes from the catalog), `DataServer.py:461-514` (`push` JSON)
- Modify: `demo_events.py:32-34` (comment), `demo_events.py:97-101` (`DEMO_HONEYPOTS`), `demo_events.py:192-224` (`next_event` and its docstring)
- Test: `tests/test_catalog.py`, `tests/test_dataserver_polling.py`, `tests/test_DataServer.py`, `tests/test_demo_events.py`

**Interfaces:**
- Produces (`tpot_catalog.py`):
  - `HONEYPOT_TYPES: tuple[str, ...]`, in the order of Global Constraints
  - `PORT_MAP: dict[int, str]`, moved verbatim, plus `502: "MODBUS"` (the spec lists Modbus under ICS, and Conpot answers on 502)
  - `FAMILIES: tuple[str, ...] = ("shell", "web", "files", "desktop", "data", "ics", "other")`
  - `FAMILY_BY_PROTOCOL: dict[str, str]`
  - `port_to_type(port) -> str`, with today's behaviour; `DataServer.port_to_type` stays importable
  - `family_of(protocol) -> str`: upper-cases its input; returns `"other"` for unknown values or `None`
- Produces: the `Traffic` JSON gains `"family": family_of(protocol)`, both in `DataServer.push` and `DemoEventGenerator.next_event`.

`FAMILY_BY_PROTOCOL`, the spec table in section 6.9 applied to every `PORT_MAP` value:

| family | protocols |
|---|---|
| shell | SSH, TELNET, ADB |
| web | HTTP, HTTPS |
| files | SMB, FTP, FTP-DATA, TFTP, NFS, LDAP, RPC, WINS |
| desktop | RDP, VNC |
| data | MYSQL, SQL, POSTGRESQL, REDIS, MONGODB, ELASTICSEARCH, MEMCACHED, ORACLE |
| ics | IEC104, SCADA, INDUSTRIAL, MODBUS, MQTT, DICOM, HL7, IPMI, IPP, JETDIRECT |
| other | SMTP, SMTPS, EMAIL, POP3, POP3S, IMAP, IMAPS, SIP, DNS, NTP, SNMP, PPTP, IPSEC, IRC, CHARGEN, DHCP, SOCKS, SSDP, OTHER |

- [ ] **Step 1: Copy the fixture**

Run: `mkdir -p tests/fixtures && gh api "repos/telekom-security/tpotce/contents/docker/nginx/dist/html/assets/queries.json?ref=9efac144f8841fd97537a44acdf2bca242c6a553" -H "Accept: application/vnd.github.raw" > tests/fixtures/landing_queries.json`
Expected: 19,540 bytes, valid JSON with `ranges.24h.overview`.

- [ ] **Step 2: Write the failing tests**

```python
# tests/test_catalog.py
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
                    25: "other", 53: "other", 48721: "other"}
        for port, family in expected.items():
            self.assertEqual(family_of(port_to_type(port)), family, port)
        self.assertEqual(family_of("ssh"), "shell")
        self.assertEqual(family_of(None), "other")
```

Add to `tests/test_dataserver_polling.py`:
`test_event_query_uses_the_landing_type_list`, which asserts that `build_event_query("a", "b")["bool"]["must"][0]["query_string"]["query"] == "type:(" + " OR ".join(HONEYPOT_TYPES) + ")"`.

Add to `tests/test_DataServer.py`:
- `test_stats_query_uses_the_landing_type_list`: the `terms` filter of `get_honeypot_stats("1m")` equals `list(HONEYPOT_TYPES)`, and its `exists geoip.ip` filter is still there (the old UI's `Stats` semantics stay).
- `test_push_adds_family`:
  - Patch `DataServer.connect_redis` with a `MagicMock`, and set `DataServer.output_text` to `"DISABLED"`.
  - Call `push([alert])` with a full alert dict whose `protocol` is `"SSH"`.
  - The published JSON has `family == "shell"` and still has `color`.

In `tests/test_demo_events.py`:
- Add `"family"` to `EXPECTED_TRAFFIC_KEYS`.
- `test_family_matches_protocol`: for 50 events, `e["family"] == family_of(e["protocol"])`.
- `test_demo_honeypots_are_known_types`: `set(DEMO_HONEYPOTS) <= set(HONEYPOT_TYPES)`.

- [ ] **Step 3: Run the tests to verify they fail**

Run: `.venv/bin/python -m unittest tests.test_catalog tests.test_dataserver_polling tests.test_DataServer tests.test_demo_events`
Expected: FAIL. `tests.test_catalog` raises `ModuleNotFoundError: tpot_catalog`, and the demo key-set test fails on `family`.

- [ ] **Step 4: Implement**

- Create `tpot_catalog.py` with the interfaces above.
- In `DataServer.py`, use `from tpot_catalog import HONEYPOT_TYPES, PORT_MAP, family_of, port_to_type`.
- `build_event_query` builds its `query_string` from `HONEYPOT_TYPES`.
- `get_honeypot_stats` uses `list(HONEYPOT_TYPES)`.
- `push` adds `family`.
- `service_rgb` stays in `DataServer.py`. Protocols without a colour (`MODBUS`) fall back to `OTHER`, as today.
- In `demo_events.py`, replace `"Tanner"` with `"Galah"` in `DEMO_HONEYPOTS`, add `family` to `next_event`, and point the comment at `tpot_catalog.py`.

- [ ] **Step 5: Run all tests**

Run: `.venv/bin/python -m unittest discover tests`
Expected: OK. That is the 37 baseline tests plus the new ones.

- [ ] **Step 6: Commit**

```bash
git add tpot_catalog.py DataServer.py demo_events.py tests/
git commit -m "feat: share honeypot types, port map and families; add family to Traffic"
```

---

### Task 2: Pulse request bodies

**Files:**
- Create: `pulse.py` (range table and request bodies), `tests/test_pulse_queries.py`

**Interfaces:**
- Consumes: `HONEYPOT_TYPES` (Task 1).
- Produces:

```python
@dataclass(frozen=True)
class Range:
    key: str        # "24h" | "1h" | "1m"
    span: str       # "now-24h"
    previous: str   # "now-48h"
    interval: str   # "30m"
    slot: int       # seconds per point
    points: int
    every: int      # overview cadence, seconds
    lists: int      # list cadence, seconds

RANGES: dict[str, Range]   # insertion order 24h, 1h, 1m
INDEX = "logstash-*"
def overview_query(r: Range) -> dict
def sources_query(r: Range) -> dict
def countries_query(r: Range) -> dict
def services_query(r: Range) -> dict
def sensors_query(r: Range) -> dict
def details_query(r: Range, isos: list[str]) -> dict
```

Each function returns a body with `size: 0`, `query` and `aggs`, used as `search(index=INDEX, **body)`. Shared rules: filter `{"terms": {"type.keyword": list(HONEYPOT_TYPES)}}`, and **no** `exists` filter.

- `overview_query`: exactly the landing `overview`.
- `sources_query`: exactly the landing `sources`, plus the sub-aggregation `"iso": {"terms": {"field": "geoip.country_code2.keyword", "size": 1}}` next to `country` and `rep`.
- Map additions, each filtered with `{"range": {"@timestamp": {"gte": r.span, "lt": "now"}}}`:
  - `countries_query`: `aggs.countries` = terms `geoip.country_code2.keyword`, size 300, with sub-aggregation `name` = terms `geoip.country_name.keyword`, size 1.
  - `services_query`: `aggs.ports` = terms `dest_port`, size 100.
  - `sensors_query`: `aggs.sensors` = terms `t-pot_hostname.keyword`, size 50, with sub-aggregations `latest` = max `@timestamp` and `place` = `top_hits` (size 1, sort `@timestamp` desc, `_source` `["geoip_ext.latitude", "geoip_ext.longitude"]`).
- `details_query`: outer filter `{"gte": r.previous, "lt": "now"}`, plus `{"terms": {"geoip.country_code2.keyword": isos}}`.
  - `aggs.countries` = terms `geoip.country_code2.keyword` with size `len(isos)`.
  - Sub-aggregation `previous` = filter `{"gte": r.previous, "lt": r.span}`.
  - Sub-aggregation `current` = filter `{"gte": r.span}` with:
    - `slots`, the same `date_histogram` as the overview `current.slots`;
    - `sources` = terms `src_ip.keyword`, size 5, with `rep` = terms `ip_rep.keyword`, size 1;
    - `services` = terms `dest_port`, size 5;
    - `honeypots` = terms `type.keyword`, size 29.

Decision (spec section 12, the sensor join): Sensors are counted per `t-pot_hostname`. This replaces the landing page's `sensors` query, which is terms `t-pot_sensor.keyword` with an `exists t-pot_sensor` filter and therefore lists only a hive's remote sensors. In tpotce `dev-24.04.2` the Logstash pipeline (`20-sensors.conf`) sets `t-pot_sensor` only on events forwarded by remote sensors. The hive's own events carry only `t-pot_hostname` and `geoip_ext` (`12-files.conf`, `50-enrich.conf`), and the map needs the hive as a target too. The `Traffic` message also carries `tpot_hostname`, so "Only this sensor" and "fly to its hive" match the live layer. The spec's section 7.1 already says so.

- [ ] **Step 1: Write the failing tests**

```python
# tests/test_pulse_queries.py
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
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `.venv/bin/python -m unittest tests.test_pulse_queries`
Expected: FAIL with `ModuleNotFoundError: No module named 'pulse'`.

- [ ] **Step 3: Implement `Range`, `RANGES`, `INDEX` and the six builders in `pulse.py`**

Build every body from `Range` fields. Do not paste the landing JSON. The fixture test proves equality.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `.venv/bin/python -m unittest tests.test_pulse_queries`
Expected: OK.

- [ ] **Step 5: Commit**

```bash
git add pulse.py tests/test_pulse_queries.py
git commit -m "feat: add Pulse request bodies with landing-page semantics"
```

---

### Task 3: Parse, check and assemble the Pulse

**Files:**
- Modify: `pulse.py`
- Test: `tests/test_pulse_parse.py`

**Interfaces:**
- Consumes: `Range` and `RANGES` (Task 2); `FAMILIES`, `family_of`, `port_to_type` and `HONEYPOT_TYPES` (Task 1).
- Produces:

```python
PULSE_KEYS: frozenset[str]   # the 22 top-level keys of spec 7.1: type, range, at, lists_at, every, slot,
                             # total, previous, slots, previous_slots, sources, honeypots, honeypots_known,
                             # latest, types, top_sources, countries, services, families, sensors, details, demo
LIST_KEYS = ("top_sources", "countries", "services", "families", "sensors", "details")
def iso_time(value) -> str | None                     # epoch ms, or a datetime -> "YYYY-MM-DDTHH:MM:SSZ" (UTC); else None
def parse_overview(answer: dict, r: Range) -> dict     # total, previous, slots, previous_slots, sources, honeypots, latest, types
def parse_sources(answer: dict) -> list[dict]          # [{ip, country, iso, rep, count}], max 12
def parse_countries(answer: dict) -> list[dict]        # [{iso, name, count}], count desc
def parse_services(answer: dict) -> tuple[list[dict], list[dict]]   # ([{port, protocol, family, count}], [{id, count}] x 7)
def parse_sensors(answer: dict) -> list[dict]          # [{name, count, latest, lat, lon}]
def parse_details(answer: dict, r: Range) -> dict      # {iso: {previous, slots, sources:[{ip, rep, count}], services:[...], honeypots:[{name, count}]}}
def empty_lists() -> dict                              # LIST_KEYS with [] / seven zero families / {}
def build_pulse(r: Range, overview: dict, lists: dict | None, at, lists_at, demo: bool = False) -> dict
```

Rules (the landing page's `pulse.js` reading rules, made exact):

- **Counts:** a finite number ≥ 0, floored to `int`; anything else is 0.
- **Slots:** sort the buckets by `key`, take the `doc_count` of the last `r.points`, and pad on the left with 0 up to `r.points`. A missing aggregation gives all zeros.
- **Checks:** a value that fails its check drops the whole entry; it is never repaired. Optional texts (country name, reputation) may be empty or missing, which becomes `""`.

  | value | check |
  |---|---|
  | IP | `ipaddress.ip_address` parses it |
  | honeypot type | `^[A-Za-z0-9_-]{1,40}$` |
  | country name (optional) | `^[^\W\d_](?:[^\W\d_]\|[ .,'()-]){0,55}$` |
  | ISO code | `^[A-Z]{2}$` |
  | reputation (optional) | `^[a-z0-9][a-z0-9 ,-]{0,39}$`, case-insensitive |
  | sensor hostname | `^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$` |
  | port | integer 0–65535 |

  Latitude must be within −90..90 and longitude within −180..180. Otherwise both become `None`.
- **types:** at most 7 entries `{name, count, slots}`. Each entry's `slots` follows the slot rule.
- **families:** always all seven, in `FAMILIES` order. Each port bucket is summed into `family_of(port_to_type(port))`, and the ports aggregation's `sum_other_doc_count` is added to `"other"`.
- **build_pulse:**
  - Sets `type: "Pulse"`, `range: r.key`, `every: r.every`, `slot: r.slot`, `honeypots_known: len(HONEYPOT_TYPES)`, `at: iso_time(at)`, `lists_at: iso_time(lists_at)` and `demo`.
  - With `lists=None` it uses `empty_lists()` and `lists_at` is `None`.

- [ ] **Step 1: Write the failing tests**

Test helpers in the test file:
- `hist(start_ms, step_ms, counts)` returns `{"buckets": [{"key": ..., "doc_count": ...}]}`.
- `terms(*pairs, **sub)` builds a terms aggregation answer.

```python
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
        self.assertEqual(len(o["slots"]), 48); self.assertEqual(o["slots"][-1], 3)
        self.assertEqual(o["previous_slots"], [2] * 48)
        self.assertEqual(o["latest"], "2025-11-27T13:42:01Z")
        self.assertEqual([t["name"] for t in o["types"]], ["Cowrie"])      # "Cow rie" dropped
        self.assertEqual(o["types"][0]["slots"], [0] * 47 + [8])

    def test_empty_index(self):
        o = parse_overview({"aggregations": {}}, RANGES["1m"])
        self.assertEqual(o["slots"], [0] * 30); self.assertEqual(o["previous_slots"], [0] * 30)
        self.assertEqual((o["total"], o["latest"], o["types"]), (0, None, []))
```

- `test_attacker_values_are_dropped`:
  - Source buckets `"<script>"`, `"198.51.100.7"` with country `"Evil<b>"`, `"2001:db8::1"` with country `"Côte d'Ivoire"`, rep `"known attacker"` and iso `"CI"`, and `"203.0.113.9"` with rep `"x" * 300`.
  - Only `2001:db8::1` is kept.
  - Countries `"xx"` and `"C1"` are dropped. Sensor `"../x"` is dropped. Port bucket `70000` is dropped from `services`, and its count goes nowhere.
- `test_families_sum_ports_and_the_tail`:
  - Ports `22:5, 23:2, 80:3, 502:1` with `sum_other_doc_count: 4`.
  - Expected families `[shell 7, web 3, files 0, desktop 0, data 0, ics 1, other 4]`.
  - Expected services `[{port 22, protocol "SSH", family "shell", count 5}, …]`, count desc.
- `test_sensors_place_and_latest`:
  - A hit with `geoip_ext.latitude 50.11` and `geoip_ext.longitude 8.68` gives `lat`/`lon`.
  - Latitude `123` gives `lat`/`lon` of `None`.
  - Latest epoch ms gives an ISO string.
- `test_details_shape`:
  - For one country bucket `CN`: `previous`, `slots` of `r.points` length, and `sources` with `{ip, rep, count}`.
  - `services` entries have `port`, `protocol`, `family` and `count`; `honeypots` entries have `name` and `count`.
- `test_build_pulse_has_exactly_the_spec_keys`:
  - `set(p) == PULSE_KEYS`, `p["type"] == "Pulse"`, `p["honeypots_known"] == 29` and `p["demo"] is False`.
  - With `lists=None`: `p["lists_at"] is None` and `p["families"] == [{"id": f, "count": 0} for f in FAMILIES]`.
  - `json.dumps(p)` succeeds.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `.venv/bin/python -m unittest tests.test_pulse_parse`
Expected: FAIL with `ImportError` (`parse_overview` is not defined).

- [ ] **Step 3: Implement the interfaces above in `pulse.py`**

- [ ] **Step 4: Run the tests to verify they pass**

Run: `.venv/bin/python -m unittest tests.test_pulse_parse tests.test_pulse_queries`
Expected: OK.

- [ ] **Step 5: Commit**

```bash
git add pulse.py tests/test_pulse_parse.py
git commit -m "feat: parse, check and assemble Pulse messages"
```

---

### Task 4: Pulse round loop and data-server threads

**Files:**
- Modify: `pulse.py`, `DataServer.py` (`start_pulse`, `__main__` after `check_connections()`)
- Test: `tests/test_pulse_worker.py`, `tests/test_DataServer.py`

**Interfaces:**
- Consumes: Tasks 2 and 3.
- Produces (`pulse.py`):

```python
VIEWERS_KEY = "attack-map:viewers"
VIEWERS_TTL_S = 30
VIEWERS_REFRESH_S = 10
PAUSE_POLL_S = 1.0
REQUEST_TIMEOUT_S = 10
REPLAY_FACTOR = 3
DETAIL_COUNTRIES = 10
def make_search(es) -> Callable[[dict], dict]       # es.options(request_timeout=REQUEST_TIMEOUT_S).search(index=INDEX, **body); returns resp.body when present
def make_viewers(client) -> Callable[[], bool]      # client.exists(VIEWERS_KEY) > 0; False on any exception
def fetch_lists(search, r: Range) -> dict           # LIST_KEYS; countries first, details for their top DETAIL_COUNTRIES isos (no details request when empty)
class PulseRange:
    def __init__(self, r: Range, search, publish: Callable[[str], None], viewers: Callable[[], bool],
                 clock=time.monotonic, now=utc_now, log=print): ...
    def step(self) -> float                         # one round; returns the seconds to wait before the next
    def run(self, stop: threading.Event) -> None    # while not stop.is_set(): stop.wait(self.step())
```

- Produces (`DataServer.py`): `start_pulse(es_url: str, redis_host: str, stop: threading.Event | None = None) -> list[threading.Thread]`.
  - It creates a **new** `Elasticsearch(es_url)` and a new `redis.StrictRedis(host=redis_host, port=6379, db=0)`, never the module globals.
  - It starts one daemon thread per range, named `pulse-<key>`, with `publish = lambda s: client.publish(redis_channel, s)`.
  - `__main__` calls it once, after `check_connections()`.

`step()` behaviour:

1. If `viewers()` is false, mark the overview and lists as due now and return `PAUSE_POLL_S`. No request is sent.
2. Note `start = clock()` and run the overview request.
   - The lists are due if they were never fetched or if `clock() >= next_lists`.
   - If they are due, call `fetch_lists`, then set `lists_at = now()` and `next_lists = start + r.lists`.
3. **Overview or publish fails:** publish nothing and keep the last Pulse. Log `[ ] Pulse <key>: round failed (<ExceptionType>), keeping the last Pulse` once per outage, and log `[*] Pulse <key>: recovered` on the next success.
4. **Lists fail:** publish with the previous lists (or `None`), keep them due for the next round, and use the same log-once rule.
5. **Slow round:** if the duration is more than `r.every / 2`, log `[!] Pulse <key>: round took <d:.1f> s (every <every> s)`.
6. Return `max(0.0, start + r.every - clock())`. A round that overruns is followed by the next one at once. One loop per range runs `step()` sequentially, so rounds never overlap or queue.

- [ ] **Step 1: Write the failing tests**

The test fixture is a `FakeClock` plus a `FakeSearch`:
- `FakeSearch(answers, cost={}, fail={})` classifies a body as one of: `overview` (has `aggs.current`), `details` (`aggs.countries.aggs.current`), `countries`, `sources`, `services`, `sensors`.
- It records the kinds it is called with, advances the clock by `cost[kind]`, and raises for each kind in `fail`.
- Minimal answers for every kind: the countries answer has one bucket `CN`.

```python
class PulseRangeTest(unittest.TestCase):
    def test_pauses_without_viewers(self):
        w, search, published, clock = make(viewers=False)
        self.assertEqual(w.step(), PAUSE_POLL_S)
        self.assertEqual((search.kinds, published), ([], []))

    def test_first_round_fetches_overview_and_lists(self):
        w, search, published, clock = make()
        w.step()
        self.assertEqual(sorted(search.kinds), sorted(["overview", "countries", "details", "sources", "services", "sensors"]))
        p = json.loads(published[0]); self.assertEqual(p["at"], p["lists_at"]); self.assertEqual(p["range"], "1h")

    def test_lists_follow_their_own_cadence(self):              # 1h: every 10 s, lists 30 s
        w, search, published, clock = make(range_key="1h")
        for _ in range(4):
            clock.advance(w.step())
        self.assertEqual(search.kinds.count("overview"), 4)
        self.assertEqual(search.kinds.count("countries"), 2)     # at t=0 and t=30
        p1, p2 = json.loads(published[1]), json.loads(published[2])
        self.assertEqual(p1["lists_at"], json.loads(published[0])["lists_at"])
        self.assertEqual(p2["lists_at"], p1["lists_at"])

    def test_overrun_runs_the_next_round_at_once_and_warns(self):
        w, search, published, clock = make(range_key="1h", cost={"overview": 12})
        self.assertEqual(w.step(), 0.0)
        self.assertIn("round took 12.0 s (every 10 s)", w_log(w))

    def test_slow_round_warning_threshold(self):                # > every/2 warns, below does not
        ...  # cost 6 -> warning; cost 4 -> none

    def test_failed_overview_publishes_nothing_and_logs_once(self):
        ...  # fail={"overview"} for two rounds -> 0 published, 1 "round failed (RuntimeError)" line; then success -> "recovered"

    def test_failed_lists_keep_the_previous_lists(self):
        ...  # round 1 ok, round 2 lists fail -> published[1]["countries"] == published[0]["countries"], lists_at unchanged; round 3 refetches lists

    def test_viewer_back_after_pause_fetches_everything_at_once(self):
        ...  # rounds ok, then viewers False (pause), then True -> next step fetches lists although r.lists has not elapsed

    def test_empty_countries_send_no_details_request(self):
        ...

class AdaptersTest(unittest.TestCase):
    def test_make_search_uses_timeout_and_index(self): ...   # stub es.options(**kw) records request_timeout=10; search gets index="logstash-*"
    def test_make_viewers(self): ...                          # exists -> 1 True, 0 False, raises -> False
```

Add `test_start_pulse_uses_own_clients` to `tests/test_DataServer.py`:
- Patch `DataServer.Elasticsearch`, `DataServer.redis.StrictRedis` and `pulse.PulseRange.run`.
- Three threads start, all daemon, named `pulse-24h`, `pulse-1h` and `pulse-1m`.
- `Elasticsearch` was called with the given URL, and the Pulse never touches `DataServer.es`.

The Pulse code lives in `pulse.py`, not in `DataServer.py`, because `tests/test_DataServer.py` patches `DataServer.datetime`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `.venv/bin/python -m unittest tests.test_pulse_worker tests.test_DataServer`
Expected: FAIL with `ImportError` (`PulseRange` is not defined).

- [ ] **Step 3: Implement the `pulse.py` interfaces and `start_pulse`; call `start_pulse(cli_args.es_url, redis_ip)` in `__main__`**

- [ ] **Step 4: Run all tests**

Run: `.venv/bin/python -m unittest discover tests`
Expected: OK, and `test_update_honeypot_data_timing` is unchanged (the event poll does not know about the Pulse).

- [ ] **Step 5: Commit**

```bash
git add pulse.py DataServer.py tests/test_pulse_worker.py tests/test_DataServer.py
git commit -m "feat: run Pulse rounds per range only while someone watches"
```

---

### Task 5: Pulse cache, replay and viewer key in the web server

**Files:**
- Modify: `AttackMapServer.py` (`redis_subscriber`, `my_websocket_handler`, `start_background_tasks`, `cleanup_background_tasks`)
- Modify: `static/map.js:1328-1351` (add a `Pulse` handler), then run `update_hashes.py` to refresh `static/index.html`
- Test: `tests/test_pulse_delivery.py`

**Interfaces:**
- Consumes: `RANGES`, `REPLAY_FACTOR`, `VIEWERS_KEY`, `VIEWERS_TTL_S` and `VIEWERS_REFRESH_S` from `pulse.py`.
- Produces (`AttackMapServer.py`):

```python
def remember_pulse(cache: dict, data: str, now: float) -> None   # cache[range] = (now, data, every) for a valid Pulse
def fresh_pulses(cache: dict, now: float) -> list[str]          # RANGES order; only now - t < REPLAY_FACTOR * every
class ViewerBeacon:
    def __init__(self, client, websockets: list, refresh: float = VIEWERS_REFRESH_S, ttl: int = VIEWERS_TTL_S): ...
    def notify(self) -> None        # a client connected: write the key now
    async def run(self) -> None     # wait(notify or refresh); if websockets: await client.set(VIEWERS_KEY, len(websockets), ex=ttl)
```

- `app['pulses'] = {}` is set in `start_background_tasks`.
- `redis_subscriber(websockets, pulses)` calls `remember_pulse(pulses, json_data, time.monotonic())` before `broadcast`. Forwarding stays byte-for-byte as today.
- A valid Pulse is one where:
  - `'"Pulse"'` appears in `data`, the JSON parses to a dict and `type == "Pulse"`;
  - `range` is in `RANGES`;
  - `every` is a number greater than 0.
- The handler runs after `append(ws)`:
  - it calls `app['viewer_beacon'].notify()` if a beacon exists;
  - it sends `fresh_pulses(...)` to this client only, each with `asyncio.wait_for(..., WS_SEND_TIMEOUT_S)`.
- In non-demo mode, the beacon uses its own `redis.Redis.from_url(redis_url)` and runs as a task. Demo mode has no beacon.
- Beacon errors are logged once (`[ ] Viewer key: Redis unavailable (<Type>), retrying`) and the loop keeps going.
- `cleanup_background_tasks` cancels every task it started.
- In `static/map.js`, add `Pulse: () => {}` to `messageHandlers`, commented "read by the redesigned UI; this UI ignores it".

- [ ] **Step 1: Write the failing tests**

```python
class PulseCacheTest(unittest.TestCase):
    def pulse(self, rng="1m", every=4): return json.dumps({"type": "Pulse", "range": rng, "every": every})

    def test_replay_only_while_fresh(self):
        cache = {}
        remember_pulse(cache, self.pulse(), now=100.0)
        self.assertEqual(fresh_pulses(cache, 111.9), [self.pulse()])
        self.assertEqual(fresh_pulses(cache, 112.0), [])

    def test_newest_per_range_in_range_order(self):
        ...  # remember 1m, 24h, then a newer 1m -> [24h, newer 1m]

    def test_foreign_or_broken_messages_are_not_cached(self):
        cache = {}
        for data in ("not json", '{"type":"Pulse"}', '{"type":"Pulse","range":"7d","every":4}',
                     '{"type":"Pulse","range":"1m","every":0}', '{"type":"Traffic","honeypot":"Pulse"}', '["Pulse"]'):
            remember_pulse(cache, data, now=1.0)
        self.assertEqual(cache, {})

class ViewerBeaconTest(unittest.IsolatedAsyncioTestCase):
    async def test_sets_the_key_on_connect_and_refreshes(self):
        redis, clients = FakeAsyncRedis(), [object()]
        beacon = ViewerBeacon(redis, clients, refresh=0.05)
        task = asyncio.create_task(beacon.run()); beacon.notify()
        await asyncio.sleep(0.02)
        self.assertEqual(redis.sets[0], ("attack-map:viewers", 1, 30))
        await asyncio.sleep(0.12); self.assertGreaterEqual(len(redis.sets), 3)
        task.cancel()

    async def test_no_key_without_clients(self): ...          # clients == [] -> no set after 0.12 s
    async def test_survives_redis_errors(self): ...           # set raises twice then works -> key written, one log line

class ReplayOnConnectTest(AioHTTPTestCase):                    # demo args as in test_websocket.py
    async def test_new_client_gets_the_fresh_cached_pulse(self):
        data = json.dumps({"type": "Pulse", "range": "1h", "every": 10})   # a shape the demo never sends
        remember_pulse(self.app['pulses'], data, time.monotonic())
        ws = await self.client.ws_connect('/websocket')
        frames = await collect_frames(ws, seconds=1.0)          # every text frame within 1 s
        self.assertIn(data, frames)                             # demo Pulses (Task 7) may arrive too
```

`FakeAsyncRedis` records `set(name, value, ex=None)` calls as `(name, value, ex)` tuples, and raises on demand. `collect_frames(ws, seconds)` reads with `ws.receive(timeout=…)` until the time is up and returns the text frames.

`start_background_tasks` sets `app['pulses'] = {}` before it starts any task, so both the subscriber and (Task 7) the demo publisher can write to it.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `.venv/bin/python -m unittest tests.test_pulse_delivery`
Expected: FAIL with `ImportError` (`remember_pulse` is not defined).

- [ ] **Step 3: Implement the interfaces above, add the `map.js` handler and refresh the SRI**

Run after the edit: `.venv/bin/python update_hashes.py`, then `.venv/bin/python update_hashes.py --check`.
Expected: the check passes. `map.js` is not in `static/vendor.lock`, so the vendor check is unaffected.

- [ ] **Step 4: Run all tests**

Run: `.venv/bin/python -m unittest discover tests`
Expected: OK. The existing `test_websocket.py` tests still pass (origin, limit, no echo, headers).

- [ ] **Step 5: Commit**

```bash
git add AttackMapServer.py static/map.js static/index.html tests/test_pulse_delivery.py
git commit -m "feat: cache and replay Pulse, keep the viewer key alive"
```

---

### Task 6: Demo history with a seeded 48 h backfill

**Files:**
- Create: `demo_pulse.py` (`DemoHistory`), `tests/test_demo_pulse.py`
- Modify: `demo_events.py` (weights, source pool, one reputation per address)
- Test: `tests/test_demo_events.py`

**Interfaces:**
- Consumes: the `demo_events` tables and generator; `build_pulse` and `RANGES` (Tasks 2 and 3); `family_of` and `port_to_type` (Task 1).
- Produces (`demo_events.py`):
  - `DEMO_CITY_WEIGHTS`, `DEMO_PROTOCOL_WEIGHTS`, `DEMO_HONEYPOT_WEIGHTS`, `DEMO_SENSOR_WEIGHTS`: tuples of positive floats, each the same length as its table. They are skewed (no two equal neighbours). Example: Cowrie carries most of the honeypot weight and CN, US and RU most of the city weight.
  - `DemoEventGenerator.source_pool: dict[str, list[str]]` maps a city to 40 seeded public addresses. Beijing keeps `REPEATED_COORD_IPS`.
  - `DemoEventGenerator.rep_of(ip) -> str` gives a fixed reputation per address, from `DEMO_IP_REPS`.
  - `next_event` draws the city, protocol, honeypot and sensor with these weights (`rng.choices`), after the existing first pass that covers every value once. It draws the source from the city's pool with weight `1 / (rank + 1)`.
- Produces (`demo_pulse.py`):

```python
class DemoHistory:
    def __init__(self, generator, rate: float, now: float): ...   # now = epoch seconds; seeded from generator.seed
    def count(self, event: dict, at: float) -> None               # one Traffic event into every tier
    def pulse(self, range_key: str, now: float) -> dict           # build_pulse(..., demo=True), lists_at == at
```

How it works:

- **Tiers:** one tier per range, with the range's `slot` as the bucket width. Each tier keeps `2 × points` buckets, plus the current partial one.
- **Bucket contents:** a bucket holds a total and counters per ISO code, port, honeypot, sensor and source IP. It also holds the joint counters per (ISO, port), (ISO, honeypot) and (ISO, source) that the details need.
- **Backfill, per tier:** for every bucket before `now`, the bucket gets `n = round(rate × slot × curve(t) / curve(now) × jitter)` attacks.
  - `jitter` is a seeded uniform value in 0.9–1.1, and the current partial bucket gets its elapsed fraction.
  - `curve(t) = 1 + 0.35 × sin(2π × (utc_hour(t) − 9) / 24)`. Dividing by `curve(now)` makes the last minute match the live rate.
  - `n` is apportioned with the largest-remainder method: over ISO codes (city weights summed per ISO), then per country over ports and honeypots, and over sensors. Each country's share is spread over up to 5 sampled addresses from its pool.
  - There is no loop per synthetic event.
- **Pulse values:** `sources` and `honeypots` are distinct keys in the window. `latest` is the time of the newest counted event, or `now` after the backfill.
  - Top lists, details (top 10 countries) and families come from the counters.
  - Sensor coordinates come from `DEMO_SENSORS`; `rep` is `rep_of(ip).lower()`.
  - Country names come from `DEMO_CITIES`.

- [ ] **Step 1: Write the failing tests**

```python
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
        for e in events: h.count(e, NOW)
        for k in RANGES: self.assertEqual(h.pulse(k, NOW)["total"], before[k] + 25)

    def test_pulse_shape_for_every_range(self):
        for key, r in RANGES.items():
            p = history().pulse(key, NOW)
            self.assertEqual(set(p), PULSE_KEYS); self.assertIs(p["demo"], True)
            self.assertEqual((len(p["slots"]), len(p["previous_slots"])), (r.points, r.points))
            self.assertEqual(sum(p["slots"]), p["total"]); self.assertEqual(p["lists_at"], p["at"])
            self.assertEqual([f["id"] for f in p["families"]], list(FAMILIES))

    def test_day_curve_shapes_the_24h_slots(self):
        s = history().pulse("24h", NOW)["slots"][:-1]          # last slot is partial
        self.assertGreater(max(s) / max(1, min(s)), 1.3)

    def test_names_come_from_the_demo_tables(self): ...       # isos ⊆ DEMO_CITIES isos, honeypots ⊆ DEMO_HONEYPOTS,
                                                              # sensors == DEMO_SENSORS names, top_sources ips ⊆ pool

    def test_backfill_is_fast(self):                          # guards against a per-event backfill
        t = time.perf_counter(); history(rate=50.0); self.assertLess(time.perf_counter() - t, 2.0)
```

Add to `tests/test_demo_events.py`:
- `test_weights_match_their_tables`: each weight tuple has the length of its table.
- `test_sources_come_from_the_city_pool`: every event's `src_ip` is in `source_pool[city]`, where the city is found from `src_lat`/`src_long`.
- `test_reputation_is_fixed_per_address`.

The existing tests stay green, including the single-location and first-pass coverage tests.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `.venv/bin/python -m unittest tests.test_demo_pulse tests.test_demo_events`
Expected: FAIL with `ModuleNotFoundError: demo_pulse`.

- [ ] **Step 3: Implement the generator changes and `DemoHistory`**

- [ ] **Step 4: Run all tests**

Run: `.venv/bin/python -m unittest discover tests`
Expected: OK.

- [ ] **Step 5: Commit**

```bash
git add demo_events.py demo_pulse.py tests/test_demo_pulse.py tests/test_demo_events.py
git commit -m "feat: seeded 48 h demo history for Pulse"
```

---

### Task 7: Demo stream for both demo entry points

**Files:**
- Modify: `demo_pulse.py` (`DemoStream`), `AttackMapServer.py:141-169` (`demo_publisher`), `demo_events.py:256-298` (`_publish_redis_main`)
- Test: `tests/test_demo_pulse.py`, `tests/test_websocket.py`

**Interfaces:**
- Consumes: `DemoHistory` (Task 6), `remember_pulse` (Task 5), `RANGES`.
- Produces:

```python
class DemoStream:
    def __init__(self, generator, history: DemoHistory, rate: float, burst: int = 0, scenario: str = "basic"): ...
    def due(self, now: float) -> list[dict]     # messages due at `now`, in send order
    def next_wake(self, now: float) -> float    # seconds until the next message is due; never past the next Pulse
```

- **First `due()`:** `burst` events, then one event, then one Pulse each for 24h, 1h and 1m.
- **Events:** one every `interval`, where `interval = 1 / rate` (`0.5` if `rate <= 0`; `min(interval, 0.02)` for `flood`, as today). Stats every 10 s, as today.
- **Pulses:** one per range every `r.every` seconds.
- **Counting:** every event returned is counted into the history at `now` before the Pulses in the same list.
- `demo_publisher(websockets, args, pulses)`:
  - builds `DemoHistory(generator, args.demo_rate, time.time())` and a `DemoStream`;
  - loops `for m in stream.due(time.time())`: JSON-encode the message, `remember_pulse` it if it is a Pulse, then `broadcast` it;
  - then sleeps `await asyncio.sleep(stream.next_wake(time.time()))`.
  - The banner keeps printing every 60 s.
- `_publish_redis_main` imports `demo_pulse` lazily (as it does with `redis`) and runs the same loop with `client.publish` and `time.sleep`.

- [ ] **Step 1: Write the failing tests**

```python
class DemoStreamTest(unittest.TestCase):
    def stream(self, rate=2.0, burst=0):
        gen = DemoEventGenerator(seed=42)
        return DemoStream(gen, DemoHistory(gen, rate, NOW), rate=rate, burst=burst)

    def test_first_call_sends_burst_events_then_three_pulses(self):
        msgs = self.stream(burst=3).due(NOW)
        self.assertEqual([m["type"] for m in msgs], ["Traffic"] * 4 + ["Pulse"] * 3)
        self.assertEqual([m["range"] for m in msgs[4:]], ["24h", "1h", "1m"])

    def test_pulses_follow_the_range_cadence(self):
        s, seen = self.stream(), {k: [] for k in RANGES}
        for t in range(0, 31):
            for m in s.due(NOW + t):
                if m["type"] == "Pulse": seen[m["range"]].append(t)
        self.assertEqual(seen, {"24h": [0, 15, 30], "1h": [0, 10, 20, 30], "1m": list(range(0, 31, 4))})

    def test_low_rate_still_wakes_for_pulses(self):
        s = self.stream(rate=0.001); s.due(NOW)
        self.assertLessEqual(s.next_wake(NOW), 4.0)

    def test_counted_events_match_the_pulse(self):
        ...  # sum of Traffic returned over 10 s of due() calls == increase of the 1m Pulse total
```

Add to `tests/test_websocket.py`:
- `test_demo_client_receives_a_pulse_per_range_on_connect`: connect, read frames for up to 2 s, and collect the `range` of every `Pulse`.
- Expected: `{"24h", "1h", "1m"}`, every one with `demo is True`. This also covers the replay in demo mode.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `.venv/bin/python -m unittest tests.test_demo_pulse tests.test_websocket`
Expected: FAIL with `ImportError` (`DemoStream` is not defined).

- [ ] **Step 3: Implement `DemoStream` and rewire both entry points**

- [ ] **Step 4: Run all tests and a manual demo check**

Run: `.venv/bin/python -m unittest discover tests`
Expected: OK.

Run the manual check:
- `.venv/bin/python AttackMapServer.py --demo --port 64299` in one terminal;
- `.venv/bin/python -c "import asyncio,aiohttp,json;exec('async def m():\n async with aiohttp.ClientSession() as s:\n  async with s.ws_connect(\"http://127.0.0.1:64299/websocket\") as w:\n   for _ in range(12):\n    d=json.loads((await w.receive()).data);print(d[\"type\"],d.get(\"range\",\"\"),d.get(\"total\",\"\"))');asyncio.run(m())"` in another.

Expected: Pulse lines for 24h, 1h and 1m with plausible totals (1m about 120 at the default rate of 2), between Traffic lines. Stop the server afterwards.

- [ ] **Step 5: Commit**

```bash
git add demo_pulse.py AttackMapServer.py demo_events.py tests/test_demo_pulse.py tests/test_websocket.py
git commit -m "feat: demo mode publishes Pulse for all ranges"
```

---

### Task 8: Documentation and the full check

**Files:**
- Modify: `README.md` (after "Map stack": a "Messages and load" section), `.github/copilot-instructions.md` (backend parts only)

- [ ] **Step 1: Update the docs**

- `README.md`, new section "Messages and load":
  - message types `Traffic` (now with `family`), `Stats` (kept for older clients) and `Pulse` (three ranges, cadence table);
  - the viewer key and the "only while watched" rule, plus the slow-round warning;
  - `HONEYPOT_TYPES` as the landing page list;
  - adding a protocol now means `PORT_MAP` and `FAMILY_BY_PROTOCOL` in `tpot_catalog.py`, plus the legacy `service_rgb` colour in `DataServer.py`.
- `.github/copilot-instructions.md`:
  - the "service_rgb Dictionary" and "Adding a protocol" sections, pointing to `tpot_catalog.py`;
  - the dependency list (`elasticsearch==9.3.0`), the Pulse in the data-flow list, and the web port 64299.
  - The front-end parts are left to plan B.

- [ ] **Step 2: Run the full suite**

Run once per clone: `tools/check_all.sh --bootstrap`, which downloads tooling only. If needed, also run `tools/fetch_basemap.sh --preset dev-ci`.
Run: `tools/check_all.sh`
Expected: `check_all: ALL GREEN (dev mode)`. The smoke test still passes against the old UI: it receives Pulse frames and ignores them.

- [ ] **Step 3: Commit**

```bash
git add README.md .github/copilot-instructions.md
git commit -m "docs: describe Pulse, the viewer key and the shared catalog"
```
