import asyncio
import contextlib
import io
import json
import time
import unittest
from unittest.mock import AsyncMock, patch

import aiohttp
from aiohttp.test_utils import AioHTTPTestCase

from AttackMapServer import (
    ViewerBeacon,
    cleanup_background_tasks,
    fresh_pulses,
    make_webapp,
    parse_args,
    remember_pulse,
    start_background_tasks,
)


def pulse(rng="1m", every=4, **extra):
    return json.dumps({"type": "Pulse", "range": rng, "every": every, **extra})


class FakeAsyncRedis:
    def __init__(self, failures=0):
        self.failures = failures
        self.sets = []

    async def set(self, name, value, ex=None):
        if self.failures:
            self.failures -= 1
            raise ConnectionError("redis down")
        self.sets.append((name, value, ex))


async def collect_frames(ws, seconds):
    frames, deadline = [], time.monotonic() + seconds
    while (left := deadline - time.monotonic()) > 0:
        try:
            msg = await ws.receive(timeout=left)
        except asyncio.TimeoutError:
            break
        if msg.type != aiohttp.WSMsgType.TEXT:
            break
        frames.append(msg.data)
    return frames


class PulseCacheTest(unittest.TestCase):
    def test_replay_only_while_fresh(self):
        cache = {}
        remember_pulse(cache, pulse(), now=100.0)
        self.assertEqual(fresh_pulses(cache, 111.9), [pulse()])
        self.assertEqual(fresh_pulses(cache, 112.0), [])

    def test_newest_per_range_in_range_order(self):
        cache = {}
        remember_pulse(cache, pulse("1m", total=1), now=1.0)
        remember_pulse(cache, pulse("24h", 15), now=2.0)
        remember_pulse(cache, pulse("1m", total=2), now=3.0)
        self.assertEqual(fresh_pulses(cache, 4.0), [pulse("24h", 15), pulse("1m", total=2)])

    def test_foreign_or_broken_messages_are_not_cached(self):
        cache = {}
        for data in ("not json", '{"type":"Pulse"}', '{"type":"Pulse","range":"7d","every":4}',
                     '{"type":"Pulse","range":"1m","every":0}', '{"type":"Pulse","range":"1m","every":true}',
                     '{"type":"Pulse","range":["1m"],"every":4}', '{"type":"Traffic","honeypot":"Pulse"}',
                     '["Pulse"]', '{"type":"Pulse","range":"1m","every":' + '9' * 400 + '}',
                     '{"type":"Pulse","range":"1m","every":4,"x":' + '[' * 100000 + ']' * 100000 + '}'):
            remember_pulse(cache, data, now=1.0)
        self.assertEqual(cache, {})


class ViewerBeaconTest(unittest.IsolatedAsyncioTestCase):
    async def test_sets_the_key_on_connect_and_refreshes(self):
        redis, clients = FakeAsyncRedis(), [object()]
        beacon = ViewerBeacon(redis, clients, refresh=0.05)
        task = asyncio.create_task(beacon.run())
        beacon.notify()
        await asyncio.sleep(0.02)
        self.assertEqual(redis.sets[0], ("attack-map:viewers", 1, 30))
        await asyncio.sleep(0.12)
        self.assertGreaterEqual(len(redis.sets), 3)
        task.cancel()

    async def test_no_key_without_clients(self):
        redis = FakeAsyncRedis()
        beacon = ViewerBeacon(redis, [], refresh=0.05)
        task = asyncio.create_task(beacon.run())
        beacon.notify()
        await asyncio.sleep(0.12)
        self.assertEqual(redis.sets, [])
        task.cancel()

    async def test_survives_redis_errors(self):
        redis = FakeAsyncRedis(failures=2)
        beacon = ViewerBeacon(redis, [object(), object()], refresh=0.03)
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            task = asyncio.create_task(beacon.run())
            beacon.notify()
            await asyncio.sleep(0.15)
            task.cancel()
        self.assertEqual(redis.sets[0], ("attack-map:viewers", 2, 30))
        self.assertEqual(out.getvalue().splitlines(),
                         ["[ ] Viewer key: Redis unavailable (ConnectionError), retrying"])


class BackgroundTasksTest(unittest.IsolatedAsyncioTestCase):
    async def test_live_mode_starts_the_beacon_and_cleanup_cancels_every_task(self):
        client = FakeAsyncRedis()
        client.aclose = AsyncMock()

        async def idle(websockets, pulses):
            await asyncio.Event().wait()

        app = {'args': parse_args([])}
        with patch('AttackMapServer.redis.Redis.from_url', return_value=client), \
                patch('AttackMapServer.redis_subscriber', idle):
            await start_background_tasks(app)
            self.assertIsInstance(app['viewer_beacon'], ViewerBeacon)
            self.assertEqual(app['pulses'], {})
            tasks = list(app['background_tasks'])
            self.assertEqual(len(tasks), 2)
            await cleanup_background_tasks(app)
        self.assertTrue(all(t.cancelled() for t in tasks))
        client.aclose.assert_awaited_once()

    async def test_demo_mode_has_no_beacon(self):
        app = {'args': parse_args(['--demo', '--demo-rate', '0.001'])}
        with contextlib.redirect_stdout(io.StringIO()):
            await start_background_tasks(app)
            self.assertNotIn('viewer_beacon', app)
            await cleanup_background_tasks(app)


class ReplayOnConnectTest(AioHTTPTestCase):
    async def get_application(self):
        return await make_webapp(parse_args(['--demo', '--demo-rate', '0.001']))

    async def test_new_client_gets_the_fresh_cached_pulse(self):
        data = json.dumps({"type": "Pulse", "range": "1h", "every": 10})
        remember_pulse(self.app['pulses'], data, time.monotonic())
        ws = await self.client.ws_connect('/websocket')
        frames = await collect_frames(ws, seconds=1.0)
        self.assertIn(data, frames)
        await ws.close()

    async def test_stale_pulse_is_not_replayed(self):
        data = json.dumps({"type": "Pulse", "range": "1h", "every": 10})
        remember_pulse(self.app['pulses'], data, time.monotonic() - 31)
        ws = await self.client.ws_connect('/websocket')
        frames = await collect_frames(ws, seconds=0.5)
        self.assertNotIn(data, frames)
        await ws.close()


if __name__ == "__main__":
    unittest.main()
