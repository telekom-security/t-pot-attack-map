"""Pulse: request bodies for the landing-page statistics and the map additions.

Stdlib-only at import time; DataServer runs the bodies with
``es.search(index=INDEX, **body)``.
"""

from dataclasses import dataclass

from tpot_catalog import HONEYPOT_TYPES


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
