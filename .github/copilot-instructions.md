# T-Pot Attack Map - AI Coding Instructions

## Project Overview
Real-time cyber attack visualization tool for the [T-Pot honeypot system](https://github.com/telekom-security/tpotce). Python backend processes honeypot events from Elasticsearch and streams to a Leaflet/D3.js frontend via WebSocket.

## Architecture & Data Flow
**Producer-Consumer model decoupled by Redis Pub/Sub:**

1. **Data Source**: Elasticsearch with `logstash-*` indices (T-Pot honeypot events)
2. **Producer** ([DataServer.py](../DataServer.py)):
   - Polls Elasticsearch every 0.5s, sorted and paged (`EVENT_PAGE_SIZE` = 100, at most `MAX_EVENT_PAGES_PER_POLL` pages per tick)
   - Queries stats every 10s (1m/1h/24h aggregations)
   - Maps ports → protocols via `port_to_type()` from [tpot_catalog.py](../tpot_catalog.py)
   - Runs one Pulse loop per range (`24h`, `1h`, `1m`) as daemon threads (`start_pulse()`, logic in [pulse.py](../pulse.py)), only while the Redis key `attack-map:viewers` exists
   - Publishes JSON to Redis channel `attack-map-production`
   - **Synchronous** (`redis.StrictRedis`, blocking operations)
3. **Consumer & Web Server** ([AttackMapServer.py](../AttackMapServer.py)):
   - aiohttp server on `127.0.0.1:64299` by default (`--host`, `--port`; the container passes `--host 0.0.0.0`)
   - Subscribes to Redis channel, forwards to WebSocket clients
   - Keeps the newest Pulse per range and replays it to new clients (`remember_pulse`, `fresh_pulses`)
   - Keeps `attack-map:viewers` alive while clients are connected (`ViewerBeacon`)
   - `--demo`: synthetic events, Stats and Pulses from [demo_events.py](../demo_events.py) and [demo_pulse.py](../demo_pulse.py), no Redis or Elasticsearch
   - Serves static files from `static/` directory
   - **Fully async** (`redis.asyncio`, aiohttp, asyncio)
4. **Frontend** ([static/map.js](../static/map.js), [dashboard.js](../static/dashboard.js)):
   - WebSocket client connects to `/websocket`
   - Leaflet.js map (CartoDB basemaps, dark/light themes)
   - D3.js v7 for animated attack lines and circles
   - IndexedDB cache with LocalStorage fallback (24h retention)

## Critical Developer Patterns

### Connection Settings
Defaults are the production values inside T-Pot Docker; local development overrides them on the command line:
- `AttackMapServer.py --redis-url redis://127.0.0.1:6379` (default `redis://map_redis:6379`)
- `DataServer.py --redis-host 127.0.0.1 --es-url http://127.0.0.1:64298` (defaults `map_redis`, `http://elasticsearch:9200`)

**Rule**: Keep the production values as the defaults (`DEFAULT_*` constants); never hardcode local values.

### Data: tpot_catalog.py
[tpot_catalog.py](../tpot_catalog.py) (stdlib only) is the single source for the data server, the Pulse and the demo:
- `HONEYPOT_TYPES`: the honeypot type list of the T-Pot landing page
- `PORT_MAP` and `port_to_type()`: port → protocol
- `FAMILIES`, `FAMILY_BY_PROTOCOL` and `family_of()`: protocol → family (`shell`, `web`, `files`, `desktop`, `data`, `ics`, `other`)

The legacy protocol-to-colour table `service_rgb` stays in [DataServer.py](../DataServer.py) (the `color` field of Traffic, used by the old UI).

**Adding a protocol**:
1. Add the port to `PORT_MAP` in tpot_catalog.py
2. Add the protocol to its family in tpot_catalog.py (`FAMILY_BY_PROTOCOL`)
3. Add a colour to `service_rgb` in DataServer.py

### Async/Sync Boundary
- **AttackMapServer.py**: 100% async (use `await`, `asyncio.create_task`)
- **DataServer.py**: 100% sync (no async/await, uses `time.sleep()`); the Pulse loops are threads with their own Elasticsearch and Redis clients
- Redis clients are different: `redis.asyncio` vs `redis.StrictRedis`
- `tpot_catalog.py`, `pulse.py`, `demo_pulse.py` and `demo_events.py` are stdlib-only at import time; clients are passed in. Demo code never reads environment variables.

### Frontend Animation Management
[map.js](../static/map.js) handles D3 animations with visibility checks:
- Global `isPageVisible` flag prevents animation backlog when tab hidden
- `isWakingUp` grace period (1s) suppresses burst on tab resume
- D3 elements cleared on zoom to prevent coordinate desync
- Use `d3.easeCircleIn` for consistent easing

## Data Schema

**WebSocket message types**:
```javascript
{type: "Traffic", ...}  // Individual attack event
{type: "Stats", ...}    // Aggregate statistics (1m/1h/24h), kept for older clients
{type: "Pulse", range: "24h"|"1h"|"1m", ...}  // One time range: totals, slots, tops, details
```

**Attack event fields** (`push()` in DataServer.py):
- `src_ip`, `src_lat`, `src_long`, `src_port`, `iso_code`
- `dst_ip`, `dst_lat`, `dst_long`, `dst_port`, `dst_iso_code`
- `protocol`, `family`, `color`, `honeypot`, `event_time`, `ip_rep`
- `country`, `continent_code`, `tpot_hostname`

**Pulse**: built by `build_pulse()` in [pulse.py](../pulse.py) (keys in `PULSE_KEYS`); cadence per range in `RANGES` (overview every 15/10/4 s, lists every 60/30/10 s for 24h/1h/1m). Every value from Elasticsearch is checked before it is published.

## Environment & Dependencies

**Python setup** (use virtual environment):
```bash
source bin/activate  # Virtual env already exists
pip install -r requirements.txt
```

**Dependencies** ([requirements.txt](../requirements.txt)):
- `aiohttp` (async web server)
- `elasticsearch==9.3.0` (specific version!)
- `redis` (includes asyncio support)
- `pytz`, `tzlocal` (timezone handling)

**Frontend assets** (all local in `static/`):
- Leaflet.js, D3.js v7, Bootstrap 5
- Font Awesome, custom fonts (Inter, JetBrains Mono)
- Flagpack icons in `static/flags/`

## Common Workflows

### Local Development Setup
1. **Start Redis**: `redis-server` (port 6379)
2. **Elasticsearch**: SSH tunnel or local instance on port 64298
   ```bash
   ssh -L 64298:localhost:9200 tpot-server
   ```
3. **Data Server**: `python3 DataServer.py --redis-host 127.0.0.1 --es-url http://127.0.0.1:64298` (terminal 1)
4. **Web Server**: `python3 AttackMapServer.py --redis-url redis://127.0.0.1:6379` (terminal 2)
5. **Access**: http://localhost:64299

Without Elasticsearch and Redis: `python3 AttackMapServer.py --demo` (seeded synthetic data, never in production).

### Debugging Data Flow
- **No attacks showing**: Check DataServer.py console for Elasticsearch errors
- **WebSocket disconnects**: Check Redis connection in AttackMapServer.py
- **Protocol showing as OTHER**: Add the port to `PORT_MAP` in tpot_catalog.py
- **No Pulse arriving**: Check that `attack-map:viewers` exists in Redis and the DataServer log for `Pulse <range>: round failed`

### Theme Development
- HTML `data-theme` attribute toggles dark/light
- Map tiles auto-switch via `mapLayers` object ([map.js](../static/map.js#L37-L51))
- CSS custom properties defined in [index.css](../static/index.css)

## Performance Gotchas
- **Elasticsearch query size**: 100 events per page, at most `MAX_EVENT_PAGES_PER_POLL` pages per poll (DataServer.py)
- **Pulse load**: aggregations run only while watched; `[!] Pulse <range>: round took …` means a successful round needed more than half its cadence; failures log once per outage
- **Cache limits**: Max 10,000 events in IndexedDB ([dashboard.js](../static/dashboard.js#L14))
- **Animation throttling**: Skip D3 animations when tab hidden (prevents memory bloat)
- **Redis pubsub**: Single channel `attack-map-production`, all clients receive all events
