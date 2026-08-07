/**
 * UnionUI remote authentication relay.
 *
 * This process adds a single password gate in front of an existing UnionUI
 * WebUI. It does not replace AionCore authentication and it forwards HTTP,
 * streaming, and WebSocket traffic unchanged after the relay session is set.
 */

import http from 'node:http';
import https from 'node:https';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const COOKIE_NAME = 'unionui_relay_session';
const DEFAULT_UPSTREAM = 'http://host.docker.internal:25808';
const DEFAULT_PORT = 8080;
const DEFAULT_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const FAILURE_WINDOW_MS = 5 * 60 * 1000;
const LOCKOUT_MS = 60 * 1000;
const MAX_LOGIN_BODY_BYTES = 8 * 1024;
const MAX_SESSIONS = 1024;

function parseBoolean(value) {
  return ['1', 'true', 'yes', 'on'].includes(String(value ?? '').trim().toLowerCase());
}

function parsePort(value, fallback) {
  const port = Number.parseInt(String(value ?? ''), 10);
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : fallback;
}

function normalizeUpstream(value) {
  const url = new URL(value || DEFAULT_UPSTREAM);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('UNIONUI_UPSTREAM must use http:// or https://');
  }
  if (url.pathname !== '/' || url.search || url.hash) {
    throw new Error('UNIONUI_UPSTREAM must point to an origin without a path, query, or hash');
  }
  return url;
}

function hashPassword(password) {
  return createHash('sha256').update(password).digest();
}

function passwordsMatch(password, digest) {
  const candidate = hashPassword(password);
  return candidate.length === digest.length && timingSafeEqual(candidate, digest);
}

function parseCookies(header) {
  const cookies = new Map();
  for (const part of String(header ?? '').split(';')) {
    const separator = part.indexOf('=');
    if (separator <= 0) continue;
    cookies.set(part.slice(0, separator).trim(), part.slice(separator + 1).trim());
  }
  return cookies;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function safeReturnTo(value) {
  const candidate = String(value || '/');
  return candidate.startsWith('/') &&
    !candidate.startsWith('//') &&
    !candidate.includes('\r') &&
    !candidate.includes('\n')
    ? candidate
    : '/';
}

function clientKey(req) {
  return req.socket.remoteAddress || 'unknown';
}

function requestPath(req) {
  return new URL(req.url || '/', 'http://unionui-relay.invalid').pathname;
}

function upstreamTarget(upstream, req) {
  const target = new URL(req.url || '/', upstream);
  target.pathname = `${upstream.pathname.replace(/\/$/, '')}${target.pathname}`;
  return target;
}

function stripRelayCookie(header) {
  const remaining = String(header ?? '')
    .split(';')
    .map((part) => part.trim())
    .filter((part) => {
      const separator = part.indexOf('=');
      return separator > 0 && part.slice(0, separator).trim() !== COOKIE_NAME;
    });
  return remaining.length > 0 ? remaining.join('; ') : undefined;
}

function writeHtml(res, status, html, headers = {}) {
  res.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...headers,
  });
  res.end(html);
}

function loginPage({ returnTo = '/', error = '', retryAfter = 0 }) {
  const retryMessage =
    retryAfter > 0 ? `Too many failed attempts. Try again in about ${Math.ceil(retryAfter / 1000)} seconds.` : '';
  const message = error || retryMessage;
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <title>UnionUI Relay</title>
    <style>
      :root { color-scheme: dark; font-family: system-ui, sans-serif; }
      body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #111827; color: #f9fafb; }
      main { width: min(92vw, 360px); padding: 28px; border: 1px solid #374151; background: #1f2937; border-radius: 10px; box-sizing: border-box; }
      h1 { margin: 0 0 8px; font-size: 24px; }
      p { color: #cbd5e1; line-height: 1.5; }
      label { display: block; margin: 18px 0 7px; color: #e5e7eb; font-size: 14px; }
      input { width: 100%; box-sizing: border-box; padding: 11px 12px; border: 1px solid #4b5563; border-radius: 6px; background: #111827; color: inherit; font: inherit; }
      button { width: 100%; margin-top: 18px; padding: 11px 12px; border: 0; border-radius: 6px; background: #60a5fa; color: #0f172a; font-weight: 700; cursor: pointer; }
      .error { padding: 10px 12px; border-radius: 6px; background: #451a03; color: #fed7aa; }
      small { display: block; margin-top: 18px; color: #94a3b8; }
    </style>
  </head>
  <body>
    <main>
      <h1>UnionUI Relay</h1>
      <p>Enter the relay password to continue to the self-hosted WebUI.</p>
      ${message ? `<p class="error">${escapeHtml(message)}</p>` : ''}
      <form method="post" action="/__unionui/login">
        <input type="hidden" name="return_to" value="${escapeHtml(safeReturnTo(returnTo))}">
        <label for="password">Relay password</label>
        <input id="password" name="password" type="password" autocomplete="current-password" required autofocus>
        <button type="submit">Continue</button>
      </form>
      <small>This gate is provided by the optional UnionUI relay image.</small>
    </main>
  </body>
</html>`;
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_LOGIN_BODY_BYTES) {
      throw new Error('request body too large');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function serializeUpgradeResponse(proxyRes) {
  const lines = [`HTTP/1.1 ${proxyRes.statusCode ?? 502} ${proxyRes.statusMessage ?? ''}`.trimEnd()];
  for (let i = 0; i < proxyRes.rawHeaders.length; i += 2) {
    lines.push(`${proxyRes.rawHeaders[i]}: ${proxyRes.rawHeaders[i + 1]}`);
  }
  return `${lines.join('\r\n')}\r\n\r\n`;
}

function createProxyHeaders(req, target) {
  const headers = {
    ...req.headers,
    host: target.host,
    'x-forwarded-host': req.headers.host || '',
    'x-forwarded-proto': 'http',
  };
  const upstreamCookie = stripRelayCookie(req.headers.cookie);
  if (upstreamCookie) {
    headers.cookie = upstreamCookie;
  } else {
    delete headers.cookie;
  }
  return headers;
}

export function createRelayServer(options = {}) {
  const configuredPassword = String(options.password ?? process.env.UNIONUI_RELAY_PASSWORD ?? '').trim();
  const generatedPassword = configuredPassword ? null : randomBytes(18).toString('base64url');
  const password = configuredPassword || generatedPassword;
  if (password.length < 8) {
    throw new Error('UNIONUI_RELAY_PASSWORD must be at least 8 characters');
  }

  const upstream = normalizeUpstream(options.upstreamUrl ?? process.env.UNIONUI_UPSTREAM ?? DEFAULT_UPSTREAM);
  const sessionTtlMs = Math.max(
    60_000,
    Number(options.sessionTtlMs ?? process.env.UNIONUI_RELAY_SESSION_TTL_MS ?? DEFAULT_SESSION_TTL_MS)
  );
  const cookieSecure =
    options.cookieSecure === undefined
      ? parseBoolean(process.env.UNIONUI_RELAY_COOKIE_SECURE)
      : Boolean(options.cookieSecure);
  const sessions = new Map();
  const failures = new Map();

  const issueSession = () => {
    const token = randomBytes(32).toString('base64url');
    sessions.set(token, Date.now() + sessionTtlMs);
    while (sessions.size > MAX_SESSIONS) {
      sessions.delete(sessions.keys().next().value);
    }
    return token;
  };

  const hasSession = (req) => {
    const token = parseCookies(req.headers.cookie).get(COOKIE_NAME);
    if (!token) return false;
    const expiresAt = sessions.get(token);
    if (!expiresAt) return false;
    if (expiresAt <= Date.now()) {
      sessions.delete(token);
      return false;
    }
    sessions.set(token, Date.now() + sessionTtlMs);
    return true;
  };

  const cookie = (token, maxAge = Math.floor(sessionTtlMs / 1000)) =>
    `${COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${cookieSecure ? '; Secure' : ''}`;

  const rateState = (req) => {
    const key = clientKey(req);
    const state = failures.get(key);
    if (!state) return { key, lockedFor: 0 };
    const now = Date.now();
    if (state.lockedUntil > now) return { key, lockedFor: state.lockedUntil - now };
    if (now - state.firstFailureAt > FAILURE_WINDOW_MS) {
      failures.delete(key);
      return { key, lockedFor: 0 };
    }
    return { key, lockedFor: 0 };
  };

  const recordFailure = (key) => {
    const now = Date.now();
    const previous = failures.get(key);
    const state =
      previous && now - previous.firstFailureAt <= FAILURE_WINDOW_MS
        ? previous
        : { firstFailureAt: now, count: 0, lockedUntil: 0 };
    state.count += 1;
    state.lockedUntil = state.count >= 5 ? now + LOCKOUT_MS : 0;
    failures.set(key, state);
    return Math.min(2000, 100 * 2 ** Math.max(0, state.count - 1));
  };

  const handleLogin = async (req, res) => {
    const rate = rateState(req);
    if (rate.lockedFor > 0) {
      writeHtml(res, 429, loginPage({ retryAfter: rate.lockedFor }), {
        'retry-after': String(Math.ceil(rate.lockedFor / 1000)),
      });
      return;
    }

    let form;
    try {
      form = new URLSearchParams(await readBody(req));
    } catch {
      writeHtml(res, 413, loginPage({ error: 'Request body is too large.' }));
      return;
    }
    const supplied = form.get('password') || '';
    const returnTo = safeReturnTo(form.get('return_to'));
    if (!passwordsMatch(supplied, hashPassword(password))) {
      const waitMs = recordFailure(rate.key);
      await delay(waitMs);
      const afterFailure = rateState(req);
      if (afterFailure.lockedFor > 0) {
        writeHtml(res, 429, loginPage({ retryAfter: afterFailure.lockedFor }), {
          'retry-after': String(Math.ceil(afterFailure.lockedFor / 1000)),
        });
        return;
      }
      writeHtml(res, 401, loginPage({ returnTo, error: 'Incorrect relay password.' }));
      return;
    }

    failures.delete(rate.key);
    res.writeHead(303, {
      location: returnTo,
      'set-cookie': cookie(issueSession()),
      'cache-control': 'no-store',
    });
    res.end();
  };

  const proxyHttp = (req, res) => {
    const target = upstreamTarget(upstream, req);
    const transport = target.protocol === 'https:' ? https : http;
    const proxyReq = transport.request(
      {
        hostname: target.hostname,
        port: target.port || (target.protocol === 'https:' ? 443 : 80),
        method: req.method,
        path: `${target.pathname}${target.search}`,
        headers: createProxyHeaders(req, target),
      },
      (proxyRes) => {
        res.writeHead(proxyRes.statusCode ?? 502, proxyRes.headers);
        proxyRes.pipe(res);
      }
    );
    proxyReq.on('error', () => {
      if (!res.headersSent) {
        res.writeHead(502, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        res.end(JSON.stringify({ error: 'UPSTREAM_UNREACHABLE' }));
      } else {
        res.destroy();
      }
    });
    req.pipe(proxyReq);
  };

  const proxyUpgrade = (req, socket, head) => {
    const target = upstreamTarget(upstream, req);
    const transport = target.protocol === 'https:' ? https : http;
    const proxyReq = transport.request({
      hostname: target.hostname,
      port: target.port || (target.protocol === 'https:' ? 443 : 80),
      method: 'GET',
      path: `${target.pathname}${target.search}`,
      headers: {
        ...createProxyHeaders(req, target),
        connection: 'Upgrade',
        upgrade: 'websocket',
      },
    });
    proxyReq.on('upgrade', (proxyRes, proxySocket, proxyHead) => {
      socket.write(serializeUpgradeResponse(proxyRes));
      if (proxyHead.length > 0) socket.write(proxyHead);
      if (head.length > 0) proxySocket.write(head);
      socket.pipe(proxySocket);
      proxySocket.pipe(socket);
      const close = () => {
        socket.destroy();
        proxySocket.destroy();
      };
      socket.once('error', close);
      proxySocket.once('error', close);
      socket.once('close', () => proxySocket.destroy());
      proxySocket.once('close', () => socket.destroy());
    });
    proxyReq.on('response', (proxyRes) => {
      socket.write(`HTTP/1.1 ${proxyRes.statusCode ?? 502} ${proxyRes.statusMessage ?? ''}\r\nConnection: close\r\n\r\n`);
      proxyRes.resume();
      socket.destroy();
    });
    proxyReq.on('error', () => socket.destroy());
    proxyReq.end();
  };

  const server = http.createServer(async (req, res) => {
    const path = requestPath(req);
    if (path === '/__unionui_health') {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ status: 'ok', upstream: upstream.origin }));
      return;
    }
    if (path === '/__unionui/login' && req.method === 'GET') {
      const returnTo = new URL(req.url || '/', 'http://unionui-relay.invalid').searchParams.get('return_to') || '/';
      writeHtml(res, 200, loginPage({ returnTo }));
      return;
    }
    if (path === '/__unionui/login' && req.method === 'POST') {
      await handleLogin(req, res);
      return;
    }
    if (path === '/__unionui/logout') {
      const token = parseCookies(req.headers.cookie).get(COOKIE_NAME);
      if (token) sessions.delete(token);
      res.writeHead(303, { location: '/__unionui/login', 'set-cookie': cookie('', 0), 'cache-control': 'no-store' });
      res.end();
      return;
    }
    if (!hasSession(req)) {
      if (req.method === 'GET' || req.method === 'HEAD') {
        writeHtml(res, 401, loginPage({ returnTo: req.url || '/' }));
      } else {
        res.writeHead(401, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        res.end(JSON.stringify({ error: 'RELAY_AUTH_REQUIRED' }));
      }
      return;
    }
    proxyHttp(req, res);
  });

  server.on('upgrade', (req, socket, head) => {
    if (!hasSession(req)) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    proxyUpgrade(req, socket, head);
  });

  return { server, password, generatedPassword, upstream };
}

async function main() {
  const port = parsePort(process.env.UNIONUI_RELAY_PORT ?? process.env.PORT, DEFAULT_PORT);
  const host = process.env.UNIONUI_RELAY_HOST || '0.0.0.0';
  const relay = createRelayServer();
  await new Promise((resolve) => relay.server.listen(port, host, resolve));
  console.log(`[unionui-relay] listening on http://${host}:${port}`);
  console.log(`[unionui-relay] upstream: ${relay.upstream.origin}`);
  if (relay.generatedPassword) {
    console.log(`[unionui-relay] generated password (shown once): ${relay.generatedPassword}`);
  } else {
    console.log('[unionui-relay] using UNIONUI_RELAY_PASSWORD from the environment');
  }
  console.log('[unionui-relay] health: /__unionui_health');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`[unionui-relay] failed to start: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
