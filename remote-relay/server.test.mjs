import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRelayServer } from './server.mjs';

let upstream;
let relay;
let upstreamUrl;
let relayUrl;
let lastUpstreamCookie;

before(async () => {
  upstream = http.createServer((req, res) => {
    lastUpstreamCookie = req.headers.cookie;
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ path: req.url, method: req.method }));
  });
  await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  upstreamUrl = `http://127.0.0.1:${upstream.address().port}`;

  relay = createRelayServer({ password: 'test-password', upstreamUrl });
  await new Promise((resolve) => relay.server.listen(0, '127.0.0.1', resolve));
  relayUrl = `http://127.0.0.1:${relay.server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => relay.server.close(resolve));
  await new Promise((resolve) => upstream.close(resolve));
});

test('health is public and app routes are password protected', async () => {
  const health = await fetch(`${relayUrl}/__unionui_health`);
  assert.equal(health.status, 200);
  const page = await fetch(`${relayUrl}/`);
  assert.equal(page.status, 401);
  assert.match(await page.text(), /UnionUI Relay/);
});

test('correct password creates a session and proxies the upstream', async () => {
  const login = await fetch(`${relayUrl}/__unionui/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: 'password=test-password&return_to=%2Fapi%2Fping',
    redirect: 'manual',
  });
  assert.equal(login.status, 303);
  const cookie = login.headers.get('set-cookie');
  assert.match(cookie, /unionui_relay_session=/);

  const proxied = await fetch(`${relayUrl}/api/ping`, {
    headers: { cookie: `${cookie.split(';', 1)[0]}; aionui_session=keep-me` },
  });
  assert.equal(proxied.status, 200);
  assert.deepEqual(await proxied.json(), { path: '/api/ping', method: 'GET' });
  assert.equal(lastUpstreamCookie, 'aionui_session=keep-me');
});

test('repeated wrong passwords trigger a temporary lockout', async () => {
  for (let i = 0; i < 5; i += 1) {
    const response = await fetch(`${relayUrl}/__unionui/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'password=wrong',
    });
    assert.ok(response.status === 401 || response.status === 429);
  }
  const locked = await fetch(`${relayUrl}/__unionui/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: 'password=test-password',
  });
  assert.equal(locked.status, 429);
});
