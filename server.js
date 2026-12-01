#!/usr/bin/env node
/*
 * Trailmark collector (FR-7.1 to FR-7.3). Node built-ins only.
 *
 *   npm start        # http://localhost:4317
 *
 * Receives events from the Trailmark extension, keeps the latest 200 in
 * memory, and serves a dashboard and a manual test page. The design is in
 * Trailmark--ChromeExten's DESIGN.md: section 4 (event contract and HTTP
 * interface), section 3 (dashboard rendering), section 6 (the 415 rule).
 *
 * Security rules:
 * - Every request must have a Host header of localhost, 127.0.0.1 or [::1]
 *   on the collector's port; anything else gets 403. This blocks DNS
 *   rebinding, where another website points its own name at 127.0.0.1
 *   (Issue #11 review).
 * - No response sends CORS headers, and POST /events accepts only
 *   application/json (415 otherwise), so other websites cannot post fake
 *   events or read the event log (Issue #4).
 * - The server never builds HTML from event data. Pages are fixed files;
 *   event data is returned only as JSON (Issue #5).
 * - Pages are served with Content-Security-Policy: default-src 'self', and
 *   every response sets X-Content-Type-Options: nosniff.
 */
'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const PORT = 4317;
const MAX_EVENTS = 200;
const MAX_BODY_BYTES = 64 * 1024;
const PUBLIC_DIR = path.join(__dirname, 'public');

/** Fixed files the collector serves. Nothing else is read from disk. */
const STATIC_FILES = {
  '/': { file: 'dashboard.html', type: 'text/html; charset=utf-8' },
  '/test': { file: 'test-page.html', type: 'text/html; charset=utf-8' },
  '/dashboard.js': { file: 'dashboard.js', type: 'text/javascript; charset=utf-8' },
  '/dashboard-format.js': { file: 'dashboard-format.js', type: 'text/javascript; charset=utf-8' },
  '/styles.css': { file: 'styles.css', type: 'text/css; charset=utf-8' },
};

/** Hostnames a real request can use; the port must be the collector's own. */
const ALLOWED_HOSTNAMES = ['localhost', '127.0.0.1', '[::1]'];

const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/;

/** Media type of a Content-Type header, without parameters, lowercase ('' if missing). */
function mediaType(contentType) {
  if (typeof contentType !== 'string') {
    return '';
  }
  return contentType.split(';')[0].trim().toLowerCase();
}

function isIsoDate(value) {
  return typeof value === 'string' && ISO_DATE.test(value) && !Number.isNaN(Date.parse(value));
}

/**
 * DNS rebinding defence: true only for Host values the collector itself is
 * reached by, such as "localhost:4317". The port must match the port the
 * request arrived on, so a collector started on another port (as in the
 * tests) accepts its own port only. Letter case is ignored.
 */
function isAllowedHost(hostHeader, port) {
  if (typeof hostHeader !== 'string') {
    return false;
  }
  const value = hostHeader.trim().toLowerCase();
  return ALLOWED_HOSTNAMES.some((name) => value === `${name}:${port}`);
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.length > 0;
}

/**
 * FR-7.2: checks only the fields the collector needs. Returns a short reason
 * for a 400 response (never containing event values), or null if valid.
 */
function validateEvent(event) {
  if (event === null || typeof event !== 'object' || Array.isArray(event)) {
    return 'body must be one JSON object';
  }
  if (!isNonEmptyString(event.event)) {
    return 'missing or invalid "event"';
  }
  if (!isNonEmptyString(event.siteKey)) {
    return 'missing or invalid "siteKey"';
  }
  if (!isIsoDate(event.collectedAt)) {
    return 'missing or invalid "collectedAt" (ISO date string)';
  }
  return null;
}

function send(res, status, headers = {}, body) {
  res.writeHead(status, { 'X-Content-Type-Options': 'nosniff', ...headers });
  res.end(body);
}

function sendJson(res, status, value, headers = {}) {
  send(
    res,
    status,
    { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers },
    JSON.stringify(value)
  );
}

function sendError(res, status, reason, headers) {
  sendJson(res, status, { error: reason }, headers);
}

function serveStatic(res, entry) {
  let content;
  try {
    content = fs.readFileSync(path.join(PUBLIC_DIR, entry.file));
  } catch (error) {
    sendError(res, 500, 'page file missing');
    return;
  }
  const headers = { 'Content-Type': entry.type, 'Cache-Control': 'no-store' };
  if (entry.type.startsWith('text/html')) {
    headers['Content-Security-Policy'] = "default-src 'self'";
  }
  send(res, 200, headers, content);
}

/**
 * Creates the request handler and its in-memory store. Each call has its own
 * store, so tests can start a fresh collector.
 */
function createCollector({ maxEvents = MAX_EVENTS, maxBodyBytes = MAX_BODY_BYTES } = {}) {
  /** Latest events, newest first. */
  const events = [];

  function storeEvent(event) {
    events.unshift(event);
    if (events.length > maxEvents) {
      events.length = maxEvents;
    }
  }

  function handlePostEvents(req, res) {
    // Issue #4: check the type before reading the body. text/plain and form
    // posts skip the browser's CORS preflight, so they are refused here.
    if (mediaType(req.headers['content-type']) !== 'application/json') {
      req.resume();
      sendError(res, 415, 'Content-Type must be application/json', { Connection: 'close' });
      return;
    }

    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > maxBodyBytes) {
      req.resume();
      sendError(res, 413, 'body larger than 64 KB', { Connection: 'close' });
      return;
    }

    const chunks = [];
    let size = 0;
    let tooLarge = false;
    req.on('data', (chunk) => {
      if (tooLarge) {
        return;
      }
      size += chunk.length;
      if (size > maxBodyBytes) {
        tooLarge = true;
        chunks.length = 0;
        sendError(res, 413, 'body larger than 64 KB', { Connection: 'close' });
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (tooLarge) {
        return;
      }
      let event;
      try {
        event = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch (error) {
        sendError(res, 400, 'body is not valid JSON');
        return;
      }
      const problem = validateEvent(event);
      if (problem) {
        sendError(res, 400, problem);
        return;
      }
      storeEvent(event);
      send(res, 204);
    });
    req.on('error', () => {
      if (!res.headersSent) {
        sendError(res, 400, 'request could not be read');
      }
    });
  }

  function handler(req, res) {
    // Checked before anything else (Issue #11 review): a page on another
    // website that has pointed its own name at 127.0.0.1 sends its own name
    // in Host, so it is refused before any data is read or returned.
    if (!isAllowedHost(req.headers.host, req.socket.localPort)) {
      req.resume();
      sendError(res, 403, 'unexpected Host header', { Connection: 'close' });
      return;
    }

    const pathname = new URL(req.url, 'http://localhost').pathname;

    if (pathname === '/events' && req.method === 'POST') {
      handlePostEvents(req, res);
      return;
    }
    if (req.method === 'GET') {
      if (pathname === '/events') {
        sendJson(res, 200, events);
        return;
      }
      if (Object.prototype.hasOwnProperty.call(STATIC_FILES, pathname)) {
        serveStatic(res, STATIC_FILES[pathname]);
        return;
      }
    }
    req.resume();
    sendError(res, 404, 'not found');
  }

  return { handler, events };
}

/**
 * Starts the collector on 127.0.0.1 and, where available, ::1, so
 * http://localhost:4317 works whichever address "localhost" resolves to. It
 * never listens on other network interfaces.
 */
function start({ port = PORT } = {}) {
  const { handler } = createCollector();
  const hosts = ['127.0.0.1', '::1'];
  const servers = [];
  let started = 0;

  for (const host of hosts) {
    // requireHostHeader: false lets handler() answer a missing Host with 403
    // itself, the same as a wrong one.
    const server = http.createServer({ requireHostHeader: false }, handler);
    server.on('error', (error) => {
      if (host === '::1' && (error.code === 'EADDRNOTAVAIL' || error.code === 'EAFNOSUPPORT')) {
        return; // no IPv6 loopback on this computer; 127.0.0.1 is enough
      }
      if (error.code === 'EADDRINUSE') {
        console.error(`Port ${port} is already in use. Is the collector already running?`);
      } else {
        console.error(`Collector could not start on ${host}: ${error.message}`);
      }
      process.exit(1);
    });
    server.listen(port, host, () => {
      started += 1;
      if (started === 1) {
        console.log(`Trailmark collector running at http://localhost:${port}`);
        console.log(`  Dashboard: http://localhost:${port}/`);
        console.log(`  Test page: http://localhost:${port}/test`);
        console.log('Stop it with Ctrl+C.');
      }
    });
    servers.push(server);
  }
  return servers;
}

if (require.main === module) {
  start();
}

module.exports = {
  PORT,
  MAX_EVENTS,
  MAX_BODY_BYTES,
  ALLOWED_HOSTNAMES,
  mediaType,
  isAllowedHost,
  validateEvent,
  createCollector,
  start,
};
