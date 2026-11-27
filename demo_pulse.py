"""Demo Pulse: a seeded 48 h history that the demo events are counted into.

DEMO DATA ONLY. Stdlib-only at import time; reads no environment variables.
"""

import datetime
import math
import random
from collections import Counter

from demo_events import (
    DEMO_CITIES,
    DEMO_CITY_WEIGHTS,
    DEMO_HONEYPOT_WEIGHTS,
    DEMO_HONEYPOTS,
    DEMO_PROTOCOL_WEIGHTS,
    DEMO_PROTOCOLS,
    DEMO_SENSOR_WEIGHTS,
    DEMO_SENSORS,
    source_weights,
)
from pulse import DETAIL_COUNTRIES, RANGES, build_pulse, iso_time
from tpot_catalog import FAMILIES, family_of, port_to_type

SOURCES_PER_COUNTRY = 5
STATS_EVERY_S = 10
MAX_LAG_S = 1.0     # behind schedule by more than this (loop stall, sleep): restart the event clock
EPSILON_S = 1e-6


def curve(t):
    """Day curve: busiest around 15:00 UTC, quietest around 03:00 UTC."""
    hour = (t % 86400) / 3600
    return 1 + 0.35 * math.sin(2 * math.pi * (hour - 9) / 24)


def apportion(n, weights, rng):
    """Split n into integer parts proportional to weights.

    Every part gets the floor of its quota; the leftover units are drawn with the
    fractional parts as weights, so each part's expected value is exactly its quota
    and small buckets still vary instead of always favouring the same keys.
    """
    total = sum(weights)
    if n <= 0 or total <= 0:
        return [0] * len(weights)
    quotas = [n * w / total for w in weights]
    counts = [int(q) for q in quotas]
    left = n - sum(counts)
    if left:
        for i in rng.choices(range(len(weights)), [q - c for q, c in zip(quotas, counts)], k=left):
            counts[i] += 1
    return counts


def _top(counter, size=None):
    items = sorted(counter.items(), key=lambda kv: (-kv[1], str(kv[0])))
    return items if size is None else items[:size]


class Bucket:
    __slots__ = ("total", "iso", "port", "honeypot", "sensor", "source", "iso_port", "iso_honeypot", "iso_source")

    def __init__(self):
        self.total = 0
        self.iso, self.port, self.honeypot = Counter(), Counter(), Counter()
        self.sensor, self.source = Counter(), Counter()
        self.iso_port, self.iso_honeypot, self.iso_source = Counter(), Counter(), Counter()


class DemoHistory:
    """One tier per range (bucket width = the range's slot), 2 x points buckets plus the current one."""

    def __init__(self, generator, rate, now):
        self.generator = generator
        self.rate = rate
        self.latest = now
        self.rng = random.Random(f"demo-history:{generator.seed}")
        self.tiers = {key: {} for key in RANGES}
        self.country_names = {c[2]: c[1] for c in DEMO_CITIES}
        self.source_meta = {}
        iso_weights, self.pools = {}, {}
        for city, weight in zip(DEMO_CITIES, DEMO_CITY_WEIGHTS):
            iso_weights[city[2]] = iso_weights.get(city[2], 0.0) + weight
            self.pools.setdefault(city[2], []).extend(generator.source_pool[city[0]])
            for ip in generator.source_pool[city[0]]:
                self.source_meta[ip] = (city[1], city[2])
        self.isos, self.iso_weights = list(iso_weights), list(iso_weights.values())
        self.pool_cum = {}
        for iso, pool in self.pools.items():
            acc, cum = 0.0, []
            for w in source_weights(len(pool)):
                acc += w
                cum.append(acc)
            self.pool_cum[iso] = cum
        self.ports = [p[2] for p in DEMO_PROTOCOLS]
        self.sensor_place = {s[0]: (s[4], s[5]) for s in DEMO_SENSORS}
        self.sensor_latest = {}
        self._backfill(now)

    # -- backfill ---------------------------------------------------------

    def _backfill(self, now):
        today = curve(now)
        for key, r in RANGES.items():
            cur = int(now // r.slot)
            tier = self.tiers[key]
            for b in range(cur - 2 * r.points, cur + 1):
                jitter = self.rng.uniform(0.9, 1.1)
                share = 1.0 if b < cur else (now - b * r.slot) / r.slot
                n = round(self.rate * r.slot * curve(b * r.slot) / today * jitter * share)
                if n > 0:
                    tier[b] = self._synthetic_bucket(n)
        for sensor in DEMO_SENSORS:
            self.sensor_latest[sensor[0]] = now

    def _synthetic_bucket(self, n):
        bucket = Bucket()
        bucket.total = n
        for iso, c in zip(self.isos, apportion(n, self.iso_weights, self.rng)):
            if not c:
                continue
            bucket.iso[iso] += c
            for port, k in zip(self.ports, apportion(c, DEMO_PROTOCOL_WEIGHTS, self.rng)):
                if k:
                    bucket.port[port] += k
                    bucket.iso_port[(iso, port)] += k
            for name, k in zip(DEMO_HONEYPOTS, apportion(c, DEMO_HONEYPOT_WEIGHTS, self.rng)):
                if k:
                    bucket.honeypot[name] += k
                    bucket.iso_honeypot[(iso, name)] += k
            pool = self.pools[iso]
            picks = sorted(set(self.rng.choices(range(len(pool)), cum_weights=self.pool_cum[iso],
                                                k=min(SOURCES_PER_COUNTRY, c))))
            for rank, k in zip(picks, apportion(c, source_weights(len(picks)), self.rng)):
                if k:
                    bucket.source[pool[rank]] += k
                    bucket.iso_source[(iso, pool[rank])] += k
        for sensor, k in zip(DEMO_SENSORS, apportion(n, DEMO_SENSOR_WEIGHTS, self.rng)):
            if k:
                bucket.sensor[sensor[0]] += k
        return bucket

    # -- live counting ----------------------------------------------------

    def _prune(self, key, now):
        r = RANGES[key]
        oldest = int(now // r.slot) - 2 * r.points
        tier = self.tiers[key]
        for b in [b for b in tier if b < oldest]:
            del tier[b]

    def count(self, event, at):
        """Count one Traffic event into every tier."""
        iso, port, honeypot = event["iso_code"], event["dst_port"], event["honeypot"]
        sensor, source = event["tpot_hostname"], event["src_ip"]
        self.source_meta.setdefault(source, (event["country"], iso))
        self.country_names.setdefault(iso, event["country"])
        for key, r in RANGES.items():
            tier, b = self.tiers[key], int(at // r.slot)
            bucket = tier.get(b)
            if bucket is None:
                bucket = tier[b] = Bucket()
                self._prune(key, at)
            bucket.total += 1
            bucket.iso[iso] += 1
            bucket.port[port] += 1
            bucket.honeypot[honeypot] += 1
            bucket.sensor[sensor] += 1
            bucket.source[source] += 1
            bucket.iso_port[(iso, port)] += 1
            bucket.iso_honeypot[(iso, honeypot)] += 1
            bucket.iso_source[(iso, source)] += 1
        self.latest = max(self.latest, at)
        self.sensor_latest[sensor] = max(self.sensor_latest.get(sensor, at), at)

    # -- Pulse ------------------------------------------------------------

    @staticmethod
    def _when(seconds):
        return datetime.datetime.fromtimestamp(seconds, datetime.timezone.utc)

    def _service(self, port, count):
        protocol = port_to_type(port)
        return {"port": port, "protocol": protocol, "family": family_of(protocol), "count": count}

    def pulse(self, range_key, now):
        r = RANGES[range_key]
        self._prune(range_key, now)
        tier = self.tiers[range_key]
        cur = int(now // r.slot)
        window = [tier.get(b) for b in range(cur - r.points + 1, cur + 1)]
        before = [tier.get(b) for b in range(cur - 2 * r.points + 1, cur - r.points + 1)]
        slots = [b.total if b else 0 for b in window]
        previous_slots = [b.total if b else 0 for b in before]

        merged = Bucket()
        for b in filter(None, window):
            for name in Bucket.__slots__[1:]:
                getattr(merged, name).update(getattr(b, name))

        types = [{"name": name, "count": count,
                  "slots": [b.honeypot.get(name, 0) if b else 0 for b in window]}
                 for name, count in _top(merged.honeypot, 7)]
        overview = {
            "total": sum(slots),
            "previous": sum(previous_slots),
            "slots": slots,
            "previous_slots": previous_slots,
            "sources": len(merged.source),
            "honeypots": len(merged.honeypot),
            "latest": iso_time(self._when(self.latest)),
            "types": types,
        }

        top_sources = []
        for ip, count in _top(merged.source, 12):
            country, iso = self.source_meta.get(ip, ("", ""))
            top_sources.append({"ip": ip, "country": country, "iso": iso,
                                "rep": self.generator.rep_of(ip).lower(), "count": count})
        countries = [{"iso": iso, "name": self.country_names.get(iso, ""), "count": count}
                     for iso, count in _top(merged.iso)]
        services = [self._service(port, count) for port, count in _top(merged.port)]
        totals = dict.fromkeys(FAMILIES, 0)
        for s in services:
            totals[s["family"]] += s["count"]
        sensors = []
        for name, count in _top(merged.sensor):
            lat, lon = self.sensor_place.get(name, (None, None))
            latest = self.sensor_latest.get(name)
            sensors.append({"name": name, "count": count,
                            "latest": iso_time(self._when(latest)) if latest else None,
                            "lat": lat, "lon": lon})

        details = {}
        for c in countries[:DETAIL_COUNTRIES]:
            iso = c["iso"]
            details[iso] = {
                "previous": sum(b.iso.get(iso, 0) for b in before if b),
                "slots": [b.iso.get(iso, 0) if b else 0 for b in window],
                "sources": [{"ip": ip, "rep": self.generator.rep_of(ip).lower(), "count": k}
                            for (i, ip), k in _top(merged.iso_source) if i == iso][:5],
                "services": [self._service(port, k) for (i, port), k in _top(merged.iso_port) if i == iso][:5],
                "honeypots": [{"name": name, "count": k}
                              for (i, name), k in _top(merged.iso_honeypot) if i == iso],
            }

        lists = {
            "top_sources": top_sources,
            "countries": countries,
            "services": services,
            "families": [{"id": f, "count": totals[f]} for f in FAMILIES],
            "sensors": sensors,
            "details": details,
        }
        at = self._when(now)
        return build_pulse(r, overview, lists, at, at, demo=True)


class DemoStream:
    """What the demo sends when: events at the demo rate, Stats every 10 s, one Pulse per range every r.every."""

    def __init__(self, generator, history, rate, burst=0, scenario="basic"):
        self.generator = generator
        self.history = history
        interval = 1.0 / rate if rate > 0 else 0.5
        if scenario == "flood":
            interval = min(interval, 0.02)
        self.interval = interval
        self.burst = burst
        self.started = False
        self.clock = 0.0        # event k is due at clock + k * interval
        self.sent = 0
        self.next_stats = 0.0
        self.next_pulse = {}

    def _event(self, now):
        event = self.generator.next_event()
        self.history.count(event, now)
        return event

    @staticmethod
    def _after(due, every, now):
        """The first slot of the series due, due + every, ... that lies after now."""
        return due + every * (math.floor((now - due) / every + EPSILON_S) + 1)

    def due(self, now):
        """The messages due at `now`, in send order (every event is counted before the Pulses)."""
        msgs = []
        if not self.started:
            self.started = True
            msgs = [self._event(now) for _ in range(self.burst + 1)]
            self.clock, self.sent = now, 1
            self.next_stats = now + STATS_EVERY_S
            self.next_pulse = {key: now for key in RANGES}
        else:
            if now - (self.clock + self.sent * self.interval) > MAX_LAG_S:
                self.clock, self.sent = now, 0
            while self.clock + self.sent * self.interval <= now + EPSILON_S:
                msgs.append(self._event(now))
                self.sent += 1
            if self.next_stats <= now + EPSILON_S:
                msgs.append(self.generator.stats_message())
                self.next_stats = self._after(self.next_stats, STATS_EVERY_S, now)
        for key, r in RANGES.items():
            if self.next_pulse[key] <= now + EPSILON_S:
                msgs.append(self.history.pulse(key, now))
                self.next_pulse[key] = self._after(self.next_pulse[key], r.every, now)
        return msgs

    def next_wake(self, now):
        """Seconds until the next message is due; never past the next Pulse."""
        if not self.started:
            return 0.0
        nxt = min(self.clock + self.sent * self.interval, self.next_stats, *self.next_pulse.values())
        return max(0.0, nxt - now)
