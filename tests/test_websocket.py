# WebSocket hardening and security headers (security review 2026-09-02):
# origin check (CSWSH), connection limit, no echo, slow-consumer isolation,
# and the header middleware.
import asyncio
import json
import unittest

import aiohttp
from aiohttp.test_utils import AioHTTPTestCase

import AttackMapServer
from AttackMapServer import broadcast, make_webapp, parse_args


def demo_args():
    return parse_args(['--demo', '--demo-rate', '0.001'])


class WebSocketHardeningTest(AioHTTPTestCase):
    async def get_application(self):
        return await make_webapp(demo_args())

    def ws_headers(self, origin):
        h = {}
        if origin is not None:
            h['Origin'] = origin
        return h

    async def test_mismatching_origin_is_rejected(self):
        with self.assertRaises(aiohttp.WSServerHandshakeError) as ctx:
            await self.client.ws_connect(
                '/websocket', headers=self.ws_headers('https://evil.example'))
        self.assertEqual(ctx.exception.status, 403)

    async def test_matching_origin_is_accepted(self):
        host = self.client.host
        port = self.client.port
        ws = await self.client.ws_connect(
            '/websocket', headers=self.ws_headers(f'http://{host}:{port}'))
        self.assertFalse(ws.closed)
        await ws.close()

    async def test_missing_origin_is_accepted(self):
        # non-browser clients (curl, monitoring) carry no Origin header;
        # authentication is the reverse proxy's job
        ws = await self.client.ws_connect('/websocket')
        self.assertFalse(ws.closed)
        await ws.close()

    async def frames(self, ws, seconds):
        """Every text frame that arrives within `seconds`."""
        frames, loop = [], asyncio.get_running_loop()
        end = loop.time() + seconds
        while (left := end - loop.time()) > 0:
            try:
                msg = await ws.receive(timeout=left)
            except asyncio.TimeoutError:
                break
            if msg.type != aiohttp.WSMsgType.TEXT:
                break
            frames.append(msg.data)
        return frames

    async def test_incoming_text_is_not_echoed(self):
        # demo mode sends Pulses on connect and on its own cadence; none may be the echo
        ws = await self.client.ws_connect('/websocket')
        await ws.send_str('hello?')
        frames = await self.frames(ws, 0.5)
        self.assertNotIn('hello?', frames)
        self.assertTrue(all(json.loads(f)['type'] == 'Pulse' for f in frames))
        await ws.close()

    async def test_demo_client_receives_a_pulse_per_range_on_connect(self):
        ws = await self.client.ws_connect('/websocket')
        pulses = {}
        for f in await self.frames(ws, 2.0):
            m = json.loads(f)
            if m['type'] == 'Pulse':
                pulses[m['range']] = m
            if len(pulses) == 3:
                break
        self.assertEqual(set(pulses), {'24h', '1h', '1m'})
        self.assertTrue(all(m['demo'] is True for m in pulses.values()))
        await ws.close()

    async def test_connection_limit(self):
        old = AttackMapServer.MAX_WS_CLIENTS
        AttackMapServer.MAX_WS_CLIENTS = 2
        try:
            ws1 = await self.client.ws_connect('/websocket')
            ws2 = await self.client.ws_connect('/websocket')
            with self.assertRaises(aiohttp.WSServerHandshakeError) as ctx:
                await self.client.ws_connect('/websocket')
            self.assertEqual(ctx.exception.status, 503)
            await ws1.close()
            await ws2.close()
        finally:
            AttackMapServer.MAX_WS_CLIENTS = old

    async def test_security_headers_on_index_and_static(self):
        for path in ('/', '/static/map.js'):
            resp = await self.client.get(path)
            self.assertEqual(resp.status, 200, path)
            csp = resp.headers.get('Content-Security-Policy', '')
            self.assertIn("default-src 'self'", csp, path)
            self.assertIn("frame-ancestors 'self'", csp, path)
            self.assertEqual(resp.headers.get('X-Content-Type-Options'), 'nosniff', path)
            self.assertEqual(resp.headers.get('Referrer-Policy'), 'no-referrer', path)
            await resp.release()

    async def test_files_are_revalidated_so_sri_never_meets_a_stale_copy(self):
        # index.html pins every script by hash; a heuristically cached old
        # map.js next to a new index.html would be blocked by SRI
        for path in ('/', '/static/map.js', '/static/app.mjs'):
            resp = await self.client.get(path)
            self.assertEqual(resp.status, 200, path)
            self.assertEqual(resp.headers.get('Cache-Control'), 'no-cache', path)
            await resp.release()

    async def test_csp_header_matches_meta_tag(self):
        # the header is read from index.html at import time — no drift possible
        resp = await self.client.get('/')
        body = await resp.text()
        self.assertIn(AttackMapServer.CSP_HEADER, body)
        self.assertTrue(resp.headers['Content-Security-Policy']
                        .startswith(AttackMapServer.CSP_HEADER))


class FakeWs:
    def __init__(self, hang=False):
        self.hang = hang
        self.sent = []
        self.closed = False

    async def send_str(self, data):
        if self.hang:
            await asyncio.sleep(3600)
        self.sent.append(data)

    async def close(self):
        self.closed = True


class BroadcastTest(unittest.IsolatedAsyncioTestCase):
    async def test_slow_consumer_is_dropped_others_receive(self):
        old = AttackMapServer.WS_SEND_TIMEOUT_S
        AttackMapServer.WS_SEND_TIMEOUT_S = 0.1
        try:
            good1, slow, good2 = FakeWs(), FakeWs(hang=True), FakeWs()
            clients = [good1, slow, good2]
            await broadcast(clients, 'msg')
            self.assertEqual(good1.sent, ['msg'])
            self.assertEqual(good2.sent, ['msg'])
            self.assertNotIn(slow, clients, 'slow consumer removed')
            self.assertTrue(slow.closed)
            self.assertEqual(clients, [good1, good2])
        finally:
            AttackMapServer.WS_SEND_TIMEOUT_S = old

    async def test_broadcast_tolerates_failing_close(self):
        class Broken(FakeWs):
            async def send_str(self, data):
                raise ConnectionResetError()

            async def close(self):
                raise RuntimeError('already gone')

        clients = [Broken(), FakeWs()]
        await broadcast(clients, 'msg')
        self.assertEqual(len(clients), 1)
        self.assertEqual(clients[0].sent, ['msg'])


if __name__ == '__main__':
    unittest.main()
