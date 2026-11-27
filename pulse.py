"""Pulse: request bodies for the landing-page statistics and the map additions.

Stdlib-only at import time; DataServer runs the bodies with
``es.search(index=INDEX, **body)``.
"""

import datetime
import ipaddress
import json
import math
import re
import time
from dataclasses import dataclass

from tpot_catalog import FAMILIES, HONEYPOT_TYPES, family_of, port_to_type


@dataclass(frozen=True)
class Range:
    key: str
    span: str
    previous: str
    interval: str
    slot: int
    points: int
    every: int
    lists: int


RANGES = {
    "24h": Range("24h", "now-24h", "now-48h", "30m", 1800, 48, 15, 60),
    "1h": Range("1h", "now-1h", "now-2h", "1m", 60, 60, 10, 30),
    "1m": Range("1m", "now-60s", "now-120s", "2s", 2, 30, 4, 10),
}

INDEX = "logstash-*"

VIEWERS_KEY = "attack-map:viewers"
VIEWERS_TTL_S = 30
VIEWERS_REFRESH_S = 10
PAUSE_POLL_S = 1.0
REQUEST_TIMEOUT_S = 10
REPLAY_FACTOR = 3
DETAIL_COUNTRIES = 10


def _types():
    return {"terms": {"type.keyword": list(HONEYPOT_TYPES)}}


def _window(gte, lt="now"):
    return {"range": {"@timestamp": {"gte": gte, "lt": lt}}}


def _body(filters, aggs):
    return {"size": 0, "query": {"bool": {"filter": filters}}, "aggs": aggs}


def _histogram(r, lo, hi):
    return {
        "date_histogram": {
            "field": "@timestamp",
            "fixed_interval": r.interval,
            "min_doc_count": 0,
            "extended_bounds": {"min": lo, "max": hi},
        }
    }


def _terms(field, size):
    return {"terms": {"field": field, "size": size}}


def overview_query(r):
    current = _histogram(r, r.span, "now")
    return _body(
        [_window(r.previous), _types()],
        {
            "current": {
                "filter": {"range": {"@timestamp": {"gte": r.span}}},
                "aggs": {
                    "slots": current,
                    "types": {**_terms("type.keyword", 7), "aggs": {"slots": _histogram(r, r.span, "now")}},
                    "sources": {"cardinality": {"field": "src_ip.keyword"}},
                    "honeypots": {"cardinality": {"field": "type.keyword"}},
                },
            },
            "previous": {
                "filter": _window(r.previous, r.span),
                "aggs": {"slots": _histogram(r, r.previous, r.span)},
            },
            "latest": {"max": {"field": "@timestamp"}},
        },
    )


def sources_query(r):
    return _body(
        [_window(r.span), _types()],
        {
            "sources": {
                **_terms("src_ip.keyword", 12),
                "aggs": {
                    "country": _terms("geoip.country_name.keyword", 1),
                    "rep": _terms("ip_rep.keyword", 1),
                    "iso": _terms("geoip.country_code2.keyword", 1),
                },
            }
        },
    )


def countries_query(r):
    return _body(
        [_window(r.span), _types()],
        {
            "countries": {
                **_terms("geoip.country_code2.keyword", 300),
                "aggs": {"name": _terms("geoip.country_name.keyword", 1)},
            }
        },
    )


def services_query(r):
    return _body([_window(r.span), _types()], {"ports": _terms("dest_port", 100)})


def sensors_query(r):
    return _body(
        [_window(r.span), _types()],
        {
            "sensors": {
                **_terms("t-pot_hostname.keyword", 50),
                "aggs": {
                    "latest": {"max": {"field": "@timestamp"}},
                    "place": {
                        "top_hits": {
                            "size": 1,
                            "sort": [{"@timestamp": {"order": "desc"}}],
                            "_source": ["geoip_ext.latitude", "geoip_ext.longitude"],
                        }
                    },
                },
            }
        },
    )


def details_query(r, isos):
    return _body(
        [_window(r.previous), _types(), {"terms": {"geoip.country_code2.keyword": list(isos)}}],
        {
            "countries": {
                **_terms("geoip.country_code2.keyword", len(isos)),
                "aggs": {
                    "previous": {"filter": _window(r.previous, r.span)},
                    "current": {
                        "filter": {"range": {"@timestamp": {"gte": r.span}}},
                        "aggs": {
                            "slots": _histogram(r, r.span, "now"),
                            "sources": {
                                **_terms("src_ip.keyword", 5),
                                "aggs": {"rep": _terms("ip_rep.keyword", 1)},
                            },
                            "services": _terms("dest_port", 5),
                            "honeypots": _terms("type.keyword", len(HONEYPOT_TYPES)),
                        },
                    },
                },
            }
        },
    )


PULSE_KEYS = frozenset((
    "type", "range", "at", "lists_at", "every", "slot",
    "total", "previous", "slots", "previous_slots", "sources", "honeypots", "honeypots_known",
    "latest", "types", "top_sources", "countries", "services", "families", "sensors", "details", "demo",
))
LIST_KEYS = ("top_sources", "countries", "services", "families", "sensors", "details")

_TYPE = re.compile(r"[A-Za-z0-9_-]{1,40}")
_COUNTRY = re.compile(r"[^\W\d_](?:[^\W\d_]|[ .,'()-]){0,55}")
_ISO = re.compile(r"[A-Z]{2}")
_REP = re.compile(r"[a-z0-9][a-z0-9 ,-]{0,39}", re.IGNORECASE | re.ASCII)
_HOST = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,62}")
_BAD = object()


def _number(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def _count(value):
    return int(math.floor(value)) if _number(value) and value >= 0 else 0


def _get(node, *path):
    for key in path:
        if not isinstance(node, dict):
            return None
        node = node.get(key)
    return node


def _buckets(agg):
    buckets = _get(agg, "buckets")
    return [b for b in buckets if isinstance(b, dict)] if isinstance(buckets, list) else []


def _first_key(agg):
    buckets = _buckets(agg)
    return buckets[0].get("key") if buckets else None


def _matches(pattern, value):
    return isinstance(value, str) and pattern.fullmatch(value) is not None


def _optional(pattern, value):
    if value is None or value == "":
        return ""
    return value if _matches(pattern, value) else _BAD


def _ip(value):
    # ip_address also accepts ints and IPv6 scope ids ("fe80::1%<anything>").
    if not isinstance(value, str) or "%" in value:
        return False
    try:
        ipaddress.ip_address(value)
    except ValueError:
        return False
    return True


def _port(value):
    if not _number(value) or value != int(value) or not 0 <= value <= 65535:
        return None
    return int(value)


def iso_time(value):
    if isinstance(value, datetime.datetime):
        moment = value if value.tzinfo else value.replace(tzinfo=datetime.timezone.utc)
    elif _number(value):
        try:
            moment = datetime.datetime.fromtimestamp(value / 1000, datetime.timezone.utc)
        except (OverflowError, OSError, ValueError):
            return None
    else:
        return None
    return moment.astimezone(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _slots(agg, points):
    buckets = [b for b in _buckets(agg) if _number(b.get("key"))]
    counts = [_count(b.get("doc_count")) for b in sorted(buckets, key=lambda b: b["key"])][-points:]
    return [0] * (points - len(counts)) + counts


def _aggs(answer):
    aggs = _get(answer, "aggregations")
    return aggs if isinstance(aggs, dict) else {}


def _service(bucket):
    port = _port(bucket.get("key"))
    if port is None:
        return None
    protocol = port_to_type(port)
    return {"port": port, "protocol": protocol, "family": family_of(protocol), "count": _count(bucket.get("doc_count"))}


def _services(agg):
    services = [s for s in (_service(b) for b in _buckets(agg)) if s]
    return sorted(services, key=lambda s: -s["count"])


def _honeypots(agg):
    return [{"name": b["key"], "count": _count(b.get("doc_count"))}
            for b in _buckets(agg) if _matches(_TYPE, b.get("key"))]


def parse_overview(answer, r):
    aggs = _aggs(answer)
    current = _get(aggs, "current")
    types = [{"name": b["key"], "count": _count(b.get("doc_count")), "slots": _slots(b.get("slots"), r.points)}
             for b in _buckets(_get(current, "types")) if _matches(_TYPE, b.get("key"))][:7]
    return {
        "total": _count(_get(current, "doc_count")),
        "previous": _count(_get(aggs, "previous", "doc_count")),
        "slots": _slots(_get(current, "slots"), r.points),
        "previous_slots": _slots(_get(aggs, "previous", "slots"), r.points),
        "sources": _count(_get(current, "sources", "value")),
        "honeypots": _count(_get(current, "honeypots", "value")),
        "latest": iso_time(_get(aggs, "latest", "value")),
        "types": types,
    }


def parse_sources(answer):
    sources = []
    for b in _buckets(_get(_aggs(answer), "sources")):
        ip = b.get("key")
        country = _optional(_COUNTRY, _first_key(b.get("country")))
        iso = _optional(_ISO, _first_key(b.get("iso")))
        rep = _optional(_REP, _first_key(b.get("rep")))
        if not _ip(ip) or _BAD in (country, iso, rep):
            continue
        sources.append({"ip": ip, "country": country, "iso": iso, "rep": rep, "count": _count(b.get("doc_count"))})
    return sources[:12]


def parse_countries(answer):
    countries = []
    for b in _buckets(_get(_aggs(answer), "countries")):
        name = _optional(_COUNTRY, _first_key(b.get("name")))
        if not _matches(_ISO, b.get("key")) or name is _BAD:
            continue
        countries.append({"iso": b["key"], "name": name, "count": _count(b.get("doc_count"))})
    return sorted(countries, key=lambda c: -c["count"])


def parse_services(answer):
    ports = _get(_aggs(answer), "ports")
    services = _services(ports)
    totals = dict.fromkeys(FAMILIES, 0)
    for s in services:
        totals[s["family"]] += s["count"]
    totals["other"] += _count(_get(ports, "sum_other_doc_count"))
    return services, [{"id": f, "count": totals[f]} for f in FAMILIES]


def _place(bucket):
    hits = _get(bucket, "place", "hits", "hits")
    source = _get(hits[0], "_source") if isinstance(hits, list) and hits else None
    ext = _get(source, "geoip_ext")
    if isinstance(ext, dict):
        lat, lon = ext.get("latitude"), ext.get("longitude")
    else:
        lat, lon = _get(source, "geoip_ext.latitude"), _get(source, "geoip_ext.longitude")
    if _number(lat) and _number(lon) and -90 <= lat <= 90 and -180 <= lon <= 180:
        return lat, lon
    return None, None


def parse_sensors(answer):
    sensors = []
    for b in _buckets(_get(_aggs(answer), "sensors")):
        if not _matches(_HOST, b.get("key")):
            continue
        lat, lon = _place(b)
        sensors.append({"name": b["key"], "count": _count(b.get("doc_count")),
                        "latest": iso_time(_get(b, "latest", "value")), "lat": lat, "lon": lon})
    return sensors


def parse_details(answer, r):
    details = {}
    for b in _buckets(_get(_aggs(answer), "countries")):
        iso = b.get("key")
        if not _matches(_ISO, iso):
            continue
        current = b.get("current")
        sources = []
        for s in _buckets(_get(current, "sources")):
            rep = _optional(_REP, _first_key(s.get("rep")))
            if _ip(s.get("key")) and rep is not _BAD:
                sources.append({"ip": s["key"], "rep": rep, "count": _count(s.get("doc_count"))})
        details[iso] = {
            "previous": _count(_get(b, "previous", "doc_count")),
            "slots": _slots(_get(current, "slots"), r.points),
            "sources": sources,
            "services": _services(_get(current, "services")),
            "honeypots": _honeypots(_get(current, "honeypots")),
        }
    return details


def empty_lists():
    return {
        "top_sources": [],
        "countries": [],
        "services": [],
        "families": [{"id": f, "count": 0} for f in FAMILIES],
        "sensors": [],
        "details": {},
    }


def build_pulse(r, overview, lists, at, lists_at, demo=False):
    if lists is None:
        lists, lists_at = empty_lists(), None
    return {
        "type": "Pulse",
        "range": r.key,
        "at": iso_time(at),
        "lists_at": iso_time(lists_at),
        "every": r.every,
        "slot": r.slot,
        "total": overview["total"],
        "previous": overview["previous"],
        "slots": overview["slots"],
        "previous_slots": overview["previous_slots"],
        "sources": overview["sources"],
        "honeypots": overview["honeypots"],
        "honeypots_known": len(HONEYPOT_TYPES),
        "latest": overview["latest"],
        "types": overview["types"],
        **{key: lists[key] for key in LIST_KEYS},
        "demo": bool(demo),
    }


def utc_now():
    return datetime.datetime.now(datetime.timezone.utc)


def make_search(es):
    client = es.options(request_timeout=REQUEST_TIMEOUT_S)

    def search(body):
        resp = client.search(index=INDEX, **body)
        return getattr(resp, "body", resp)

    return search


def make_viewers(client):
    def viewers():
        try:
            return client.exists(VIEWERS_KEY) > 0
        except Exception:
            return False

    return viewers


def fetch_lists(search, r):
    countries = parse_countries(search(countries_query(r)))
    isos = [c["iso"] for c in countries[:DETAIL_COUNTRIES]]
    details = parse_details(search(details_query(r, isos)), r) if isos else {}
    top_sources = parse_sources(search(sources_query(r)))
    services, families = parse_services(search(services_query(r)))
    sensors = parse_sensors(search(sensors_query(r)))
    return {
        "top_sources": top_sources,
        "countries": countries,
        "services": services,
        "families": families,
        "sensors": sensors,
        "details": details,
    }


class PulseRange:
    """One range's round loop: overview every r.every, lists every r.lists, only while watched."""

    def __init__(self, r, search, publish, viewers, clock=time.monotonic, now=utc_now, log=print):
        self.r = r
        self.search = search
        self.publish = publish
        self.viewers = viewers
        self.clock = clock
        self.now = now
        self.log = log
        self.lists = None
        self.lists_at = None
        self.next_lists = None
        self.failing = False
        self.lists_failing = False

    def _lists_due(self):
        return self.next_lists is None or self.clock() >= self.next_lists

    def _fetch_lists(self, start):
        try:
            lists = fetch_lists(self.search, self.r)
        except Exception as exc:
            # a fast failure is retried next round; a slow one (likely a timeout) waits for the
            # lists cadence, so an overloaded Elasticsearch is not handed the same aggregation every round
            slow = self.clock() - start > self.r.every / 2
            self.next_lists = start + self.r.lists if slow else None
            if not self.lists_failing:
                self.log(f"[ ] Pulse {self.r.key}: lists failed ({type(exc).__name__}), keeping the last lists")
                self.lists_failing = True
            return
        self.lists, self.lists_at, self.next_lists = lists, self.now(), start + self.r.lists
        if self.lists_failing:
            self.log(f"[*] Pulse {self.r.key}: lists recovered")
            self.lists_failing = False

    def step(self):
        if not self.viewers():
            self.next_lists = None
            return PAUSE_POLL_S
        start = self.clock()
        try:
            overview = parse_overview(self.search(overview_query(self.r)), self.r)
            if self._lists_due():
                self._fetch_lists(start)
            self.publish(json.dumps(build_pulse(self.r, overview, self.lists, self.now(), self.lists_at)))
        except Exception as exc:
            if not self.failing:
                self.log(f"[ ] Pulse {self.r.key}: round failed ({type(exc).__name__}), keeping the last Pulse")
                self.failing = True
        else:
            if self.failing:
                self.log(f"[*] Pulse {self.r.key}: recovered")
                self.failing = False
        duration = self.clock() - start
        # during an outage the failure line is the one log line; timeouts would repeat this every round
        if duration > self.r.every / 2 and not self.failing and not self.lists_failing:
            self.log(f"[!] Pulse {self.r.key}: round took {duration:.1f} s (every {self.r.every} s)")
        return max(0.0, start + self.r.every - self.clock())

    def run(self, stop):
        while not stop.is_set():
            stop.wait(self.step())
